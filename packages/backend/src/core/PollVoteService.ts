/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { DI } from '@/di-symbols.js';
import type { NotesRepository, PollVotesRepository, UsersRepository } from '@/models/_.js';
import { MiPoll, MiPollVote } from '@/models/content-models.js';
import { MiNote } from '@/models/Note.js';
import { MiFollowing } from '@/models/social-models.js';
import type { MiLocalUser, MiRemoteUser, MiUser } from '@/models/User.js';
import { bindThis } from '@/decorators.js';
import { ApiError } from '@/server/api/error.js';
import { ApRendererService } from '@/core/activitypub/ApRendererService.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { IdService } from '@/core/IdService.js';
import { PollService } from '@/core/PollService.js';
import { QueueService } from '@/core/QueueService.js';
import { UserBlockingService } from '@/core/UserBlockingService.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';

export const pollVoteErrors = {
	noSuchNote: { message: 'No such note.', code: 'NO_SUCH_NOTE', id: 'ecafbd2e-c283-4d6d-aecb-1a0a33b75396' },
	noPoll: { message: 'The note does not attach a poll.', code: 'NO_POLL', id: '5f979967-52d9-4314-a911-1c673727f92f' },
	invalidChoice: { message: 'Choice ID is invalid.', code: 'INVALID_CHOICE', id: 'e0cc9a04-f2e8-41e4-a5f1-4127293260cc' },
	alreadyVoted: { message: 'You have already voted.', code: 'ALREADY_VOTED', id: '0963fc77-efac-419b-9424-b391608dc6d8' },
	alreadyExpired: { message: 'The poll is already expired.', code: 'ALREADY_EXPIRED', id: '1022a357-b085-4054-9083-8f8de358337e' },
	youHaveBeenBlocked: { message: 'You cannot vote this poll because you have been blocked by this user.', code: 'YOU_HAVE_BEEN_BLOCKED', id: '85a5377e-b1e9-4617-b0b9-5bea73331e49' },
} as const;

@Injectable()
export class PollVoteService {
	constructor(
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.notesRepository) private notesRepository: NotesRepository,
		@Inject(DI.pollVotesRepository) private pollVotesRepository: PollVotesRepository,
		private idService: IdService,
		private queueService: QueueService,
		private pollService: PollService,
		private apRendererService: ApRendererService,
		private globalEventService: GlobalEventService,
		private userBlockingService: UserBlockingService,
		private noteEntityService: NoteEntityService,
	) {}

	private async isLockedNoteVisibleForVoter(
		manager: Pick<EntityManager, 'getRepository'>,
		note: MiNote,
		me: MiUser,
	): Promise<boolean> {
		if (note.visibility === 'specified') {
			return me.id === note.userId || (Array.isArray(note.visibleUserIds) && note.visibleUserIds.includes(me.id));
		}
		if (note.visibility === 'followers') {
			if (
				me.id === note.userId
				|| (note.replyUserId != null && me.id === note.replyUserId)
				|| Boolean(note.mentions?.includes(me.id))
			) {
				return true;
			}
			if (note.userHost != null && me.host != null) {
				return true;
			}
			let txFollowingsRepo: { exists?: (opts: { where: { followeeId: string; followerId: string } }) => Promise<boolean> } | null = null;
			try {
				txFollowingsRepo = manager.getRepository(MiFollowing) as { exists?: (opts: { where: { followeeId: string; followerId: string } }) => Promise<boolean> };
			} catch {
				txFollowingsRepo = null;
			}
			if (txFollowingsRepo != null && typeof txFollowingsRepo.exists === 'function') {
				return await txFollowingsRepo.exists({ where: { followeeId: note.userId, followerId: me.id } });
			}
			return await this.noteEntityService.isVisibleForMe(note, me.id);
		}
		return true;
	}

	private resolveNoteCreatedAtIso(noteId: MiNote['id']): string | undefined {
		if (typeof noteId !== 'string' || typeof this.idService?.parse !== 'function') return undefined;
		try {
			const parsed = this.idService.parse(noteId).date;
			return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString();
		} catch {
			return undefined;
		}
	}

	private async prepareStreamNote(committedNote: MiNote, fallbackUser: MiUser | null | undefined): Promise<MiNote & { createdAt?: string }> {
		const createdAt = this.resolveNoteCreatedAtIso(committedNote.id);
		let author = committedNote.user ?? fallbackUser ?? null;
		if (author == null && typeof this.usersRepository?.findOne === 'function') {
			author = await this.usersRepository.findOne({
				where: { id: committedNote.userId },
				select: {
					id: true,
					requireSigninToViewContents: true,
					makeNotesFollowersOnlyBefore: true,
					makeNotesHiddenBefore: true,
				},
			});
		}
		return {
			...committedNote,
			...(createdAt != null ? { createdAt } : {}),
			...(author != null ? { user: author } : {}),
		};
	}

	@bindThis
	public async vote(
		noteId: MiNote['id'],
		choices: number[],
		me: MiUser,
		expectedChoiceTexts?: readonly string[],
	): Promise<void> {
		const uniqueChoices = [...new Set(choices)];
		const note = typeof this.notesRepository.findOne === 'function'
			? await this.notesRepository.findOne({ where: { id: noteId }, relations: { user: true } })
			: await this.notesRepository.findOneBy({ id: noteId });
		if (note == null || !await this.noteEntityService.isVisibleForMe(note, me.id)) {
			throw new ApiError(pollVoteErrors.noSuchNote);
		}
		if (!note.hasPoll) throw new ApiError(pollVoteErrors.noPoll);
		if (note.userId !== me.id && await this.userBlockingService.checkBlocked(note.userId, me.id)) {
			throw new ApiError(pollVoteErrors.youHaveBeenBlocked);
		}

		const result = await this.pollVotesRepository.manager.transaction(async manager => {
			const pollsRepo = manager.getRepository(MiPoll);
			const pollVotesRepo = manager.getRepository(MiPollVote);
			await pollsRepo.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [JSON.stringify([note.id, me.id])]);

			let txNotesRepo: Partial<NotesRepository> | null = null;
			try {
				txNotesRepo = manager.getRepository(MiNote) as Partial<NotesRepository>;
			} catch {
				txNotesRepo = null;
			}
			let lockedNote: MiNote | null = null;
			if (txNotesRepo != null) {
				lockedNote = typeof txNotesRepo.findOne === 'function'
					? await txNotesRepo.findOne({ where: { id: note.id }, lock: { mode: 'pessimistic_write' } })
					: (await txNotesRepo.findOneBy?.({ id: note.id }) ?? null);
				if (lockedNote == null) {
					throw new ApiError(pollVoteErrors.noSuchNote);
				}
				if (!lockedNote.hasPoll) {
					throw new ApiError(pollVoteErrors.noPoll);
				}
			}

			const poll = typeof pollsRepo.findOne === 'function'
				? await pollsRepo.findOne({ where: { noteId: note.id }, lock: { mode: 'pessimistic_write' } })
				: await pollsRepo.findOneByOrFail({ noteId: note.id });
			if (poll == null) throw new ApiError(pollVoteErrors.noPoll);
			const visibilityMismatch = poll.noteVisibility != null && note.visibility != null && poll.noteVisibility !== note.visibility;
			const needsLockedAudienceRecheck = lockedNote != null
				|| visibilityMismatch
				|| note.visibility === 'followers'
				|| note.visibility === 'specified';
			const effectiveNote = lockedNote ?? (
				needsLockedAudienceRecheck && txNotesRepo != null && typeof txNotesRepo.findOneBy === 'function'
					? await txNotesRepo.findOneBy({ id: note.id })
					: null
			);
			if (needsLockedAudienceRecheck && lockedNote != null && effectiveNote == null) {
				throw new ApiError(pollVoteErrors.noSuchNote);
			}
			if (
				effectiveNote != null
				&& (
					effectiveNote.visibility !== note.visibility
					|| effectiveNote.visibility === 'followers'
					|| effectiveNote.visibility === 'specified'
				)
			) {
				if (!await this.isLockedNoteVisibleForVoter(manager, effectiveNote, me)) {
					throw new ApiError(pollVoteErrors.noSuchNote);
				}
			}
			const createdAt = new Date();
			const existingVotes = await pollVotesRepo.findBy({ noteId: note.id, userId: me.id });
			if (poll.expiresAt && poll.expiresAt <= createdAt) throw new ApiError(pollVoteErrors.alreadyExpired);
			if (
				uniqueChoices.length === 0 ||
				uniqueChoices.length !== choices.length ||
				(!poll.multiple && uniqueChoices.length > 1) ||
				uniqueChoices.some(choice => poll.choices[choice] == null) ||
				(expectedChoiceTexts !== undefined && (
					expectedChoiceTexts.length !== choices.length ||
					choices.some((choice, idx) => poll.choices[choice] !== expectedChoiceTexts[idx])
				))
			) {
				throw new ApiError(pollVoteErrors.invalidChoice);
			}
			if ((!poll.multiple && existingVotes.length > 0) || existingVotes.some(vote => uniqueChoices.includes(vote.choice))) {
				throw new ApiError(pollVoteErrors.alreadyVoted);
			}

			const votes = uniqueChoices.map(choice => ({ id: this.idService.gen(createdAt.getTime()), noteId: note.id, userId: me.id, choice }));
			await pollVotesRepo.insert(votes);
			for (const choice of uniqueChoices) {
				await pollsRepo.query('UPDATE poll SET votes[$1] = votes[$1] + 1 WHERE "noteId" = $2', [choice + 1, note.id]);
			}
			return { poll, votes: votes as MiPollVote[], note: effectiveNote ?? note };
		});

		const committedNote = result.note;
		const streamNote = await this.prepareStreamNote(committedNote, note.user);
		for (const vote of result.votes) {
			this.globalEventService.publishNoteStream(streamNote, 'pollVoted', { choice: vote.choice, userId: me.id });
		}
		if (me.host == null && committedNote.userHost != null) {
			const pollOwner = await this.usersRepository.findOneByOrFail({ id: committedNote.userId }) as MiRemoteUser;
			for (const vote of result.votes) {
				this.queueService.deliver(
					me as MiLocalUser,
					this.apRendererService.addContext(await this.apRendererService.renderVote(me as MiLocalUser, vote, committedNote, result.poll, pollOwner)),
					pollOwner.inbox,
					false,
				);
			}
		}
		this.pollService.deliverQuestionUpdate(note.id);
	}
}
