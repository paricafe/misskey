/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, Optional } from '@nestjs/common';
import { DI } from '@/di-symbols.js';
import type { UsersRepository, NotesRepository, PollsRepository, PollVotesRepository } from '@/models/_.js';
import type { Config } from '@/config.js';
import { MiNote } from '@/models/Note.js';
import { MiPoll, MiPollVote } from '@/models/content-models.js';
import type { MiRemoteUser } from '@/models/User.js';
import type Logger from '@/logger.js';
import { bindThis } from '@/decorators.js';
import { getOneApId, isQuestion } from '../type.js';
import { IdService } from '@/core/IdService.js';
import { QueueService } from '@/core/QueueService.js';
import { UtilityService } from '@/core/UtilityService.js';
import { ApLoggerService } from '../ApLoggerService.js';
import { ApResolverService } from '../ApResolverService.js';
import type { Resolver } from '../ApResolverService.js';
import type { IObject } from '../type.js';

@Injectable()
export class ApQuestionService {
	private logger: Logger;

	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.notesRepository) private notesRepository: NotesRepository,
		@Inject(DI.pollsRepository) private pollsRepository: PollsRepository,
		private apResolverService: ApResolverService,
		private apLoggerService: ApLoggerService,
		private utilityService: UtilityService,
		@Optional() @Inject(DI.pollVotesRepository) private pollVotesRepository?: PollVotesRepository,
		@Optional() private queueService?: QueueService,
		@Optional() private idService?: IdService,
	) {
		this.logger = this.apLoggerService.logger;
	}

	@bindThis
	public async extractPollFromQuestion(source: string | IObject, resolver?: Resolver): Promise<{ choices: string[]; votes: number[]; multiple: boolean; expiresAt: Date | null }> {
		// eslint-disable-next-line no-param-reassign
		resolver ??= await this.apResolverService.createResolver();
		const question = await resolver.resolve(source);
		if (!isQuestion(question)) throw new Error('invalid type');

		const multiple = question.oneOf === undefined;
		if (multiple && question.anyOf === undefined) throw new Error('invalid question');

		const rawExpires = question.endTime ? new Date(question.endTime) : question.closed ? new Date(question.closed) : null;
		const expiresAt = rawExpires != null && !Number.isNaN(rawExpires.getTime()) ? rawExpires : null;
		const rawChoices = question[multiple ? 'anyOf' : 'oneOf'];
		if (rawChoices != null && !Array.isArray(rawChoices)) throw new Error('invalid apChoices: not an array');
		const validItems = (rawChoices ?? []).filter(x => x != null && typeof x.name === 'string' && x.name.length > 0);
		const choices = validItems.map(x => x.name!.slice(0, 256));
		const votes = validItems.map(x => {
			const count = x.replies?.totalItems ?? x._misskey_votes ?? 0;
			return Number.isInteger(count) && count >= 0 ? count : 0;
		});
		return { choices, votes, multiple, expiresAt };
	}

	@bindThis
	public async updateQuestion(value: string | IObject, actor?: MiRemoteUser, resolver?: Resolver): Promise<boolean> {
		const uri = typeof value === 'string' ? value : value.id;
		if (uri == null) throw new Error('uri is null');
		if (this.utilityService.isUriLocal(uri)) throw new Error('uri points local');

		const note = await this.notesRepository.findOneBy({ uri });
		const poll = note ? await this.pollsRepository.findOneBy({ noteId: note.id }) : null;
		const user = poll ? await this.usersRepository.findOneBy({ id: poll.userId }) : null;
		if (note == null || poll == null || user == null) throw new Error('Question is not registered');

		// eslint-disable-next-line no-param-reassign
		resolver ??= await this.apResolverService.createResolver();
		const question = await resolver.resolve(value);
		this.logger.debug(`fetched question: ${JSON.stringify(question, null, 2)}`);
		if (!isQuestion(question)) throw new Error('object is not a Question');

		const attribution = question.attributedTo ? getOneApId(question.attributedTo) : user.uri;
		if (attribution !== user.uri || (actor && attribution !== actor.uri)) {
			throw new Error('Refusing to ingest update for poll by different user');
		}

		const multiple = question.oneOf === undefined;
		const apChoices = multiple ? question.anyOf : question.oneOf;
		if (!Array.isArray(apChoices)) throw new Error('invalid apChoices: ' + apChoices);
		const validItems = apChoices.filter(x => x != null && typeof x.name === 'string' && x.name.length > 0);
		if (validItems.length === 0) throw new Error('invalid apChoices: empty');
		const nextChoices = validItems.map(x => x.name!.slice(0, 256));
		const rawExpires = question.endTime ? new Date(question.endTime) : question.closed ? new Date(question.closed) : null;
		const nextExpiresAt = rawExpires != null && !Number.isNaN(rawExpires.getTime()) ? rawExpires : null;
		const questionPublished = typeof question.published === 'string' ? new Date(question.published) : null;
		const hasValidQuestionPublished = questionPublished != null && !Number.isNaN(questionPublished.getTime());
		const questionUpdated = typeof question.updated === 'string' ? new Date(question.updated) : null;
		const hasValidQuestionUpdated = questionUpdated != null && !Number.isNaN(questionUpdated.getTime());

		const resolveBaselineMs = (targetNote: Pick<MiNote, 'id' | 'updatedAt'>): number | null => {
			if (targetNote.updatedAt != null) return targetNote.updatedAt.getTime();
			if (typeof targetNote.id === 'string' && typeof this.idService?.parse === 'function') {
				try {
					const parsedMs = this.idService.parse(targetNote.id).date.getTime();
					if (Number.isFinite(parsedMs) && parsedMs > 0) return parsedMs;
				} catch {
				}
			}
			if (hasValidQuestionPublished) return questionPublished.getTime();
			return null;
		};

		const evaluateAndBuildPatch = (targetNote: Pick<MiNote, 'id' | 'updatedAt'>, targetPoll: MiPoll) => {
			const baselineMs = resolveBaselineMs(targetNote);
			if (hasValidQuestionUpdated && baselineMs != null && questionUpdated.getTime() < baselineMs) {
				return null;
			}
			const choicesChanged = targetPoll.choices.length !== nextChoices.length
				|| targetPoll.choices.some((choice, idx) => choice !== nextChoices[idx]);
			const multipleChanged = targetPoll.multiple !== multiple;
			const isNewerThanCurrentEdit = hasValidQuestionUpdated
				&& (baselineMs == null || questionUpdated.getTime() > baselineMs);
			if ((choicesChanged || multipleChanged) && !isNewerThanCurrentEdit) {
				return null;
			}
			const expiresAtChanged = isNewerThanCurrentEdit
				&& (targetPoll.expiresAt?.getTime() ?? null) !== (nextExpiresAt?.getTime() ?? null);
			const nextVotes = choicesChanged || multipleChanged
				? validItems.map(item => {
					const newCount = item.replies?.totalItems ?? item._misskey_votes ?? 0;
					if (!(Number.isInteger(newCount) && newCount >= 0)) throw new Error('invalid newCount: ' + newCount);
					return newCount;
				})
				: targetPoll.choices.map((choice, idx) => {
					const matched = validItems[idx]?.name === choice ? validItems[idx] : validItems.find(ap => ap.name === choice);
					const newCount = matched?.replies?.totalItems;
					if (newCount == null || !(Number.isInteger(newCount) && newCount >= 0)) throw new Error('invalid newCount: ' + newCount);
					return newCount;
				});
			const votesChanged = targetPoll.votes.length !== nextVotes.length
				|| targetPoll.votes.some((v, idx) => v !== nextVotes[idx]);
			const changed = choicesChanged || multipleChanged || expiresAtChanged || votesChanged;
			if (!changed) return null;
			return {
				resetVotes: choicesChanged || multipleChanged,
				expiresAtChanged,
				patch: {
					...(choicesChanged ? { choices: nextChoices } : {}),
					...(multipleChanged ? { multiple } : {}),
					...(expiresAtChanged ? { expiresAt: nextExpiresAt } : {}),
					...(choicesChanged || multipleChanged || votesChanged ? { votes: nextVotes } : {}),
				},
			};
		};

		let expiresAtUpdated = false;
		if (typeof this.pollsRepository.manager?.transaction === 'function') {
			const txOutcome = await this.pollsRepository.manager.transaction(async em => {
				const noteRepo = em.getRepository(MiNote) as Partial<NotesRepository>;
				const pollRepo = em.getRepository(MiPoll);
				const latestNote = typeof noteRepo.findOne === 'function'
					? await noteRepo.findOne({ where: { id: note.id }, lock: { mode: 'pessimistic_write' } })
					: await noteRepo.findOneBy?.({ id: note.id });
				if (latestNote == null) return null;
				const lockedPoll = await pollRepo.findOne({ where: { noteId: note.id }, lock: { mode: 'pessimistic_write' } });
				if (lockedPoll == null) return null;
				const evaluated = evaluateAndBuildPatch(latestNote, lockedPoll);
				if (evaluated == null) return null;
				if (evaluated.resetVotes) {
					await em.getRepository(MiPollVote).delete({ noteId: note.id });
				}
				await pollRepo.update({ noteId: note.id }, evaluated.patch);
				return evaluated;
			});
			if (txOutcome == null) return false;
			expiresAtUpdated = txOutcome.expiresAtChanged;
		} else {
			const evaluated = evaluateAndBuildPatch(note, poll);
			if (evaluated == null) return false;
			if (evaluated.resetVotes) {
				await this.pollVotesRepository?.delete?.({ noteId: note.id });
			}
			await this.pollsRepository.update({ noteId: note.id }, evaluated.patch);
			expiresAtUpdated = evaluated.expiresAtChanged;
		}

		if (expiresAtUpdated && nextExpiresAt != null && this.queueService?.endedPollNotificationQueue) {
			const delay = Math.max(0, nextExpiresAt.getTime() - Date.now());
			const week = 3600 * 24 * 7;
			void this.queueService.endedPollNotificationQueue.add(note.id, {
				noteId: note.id,
				expiresAt: nextExpiresAt.getTime(),
			}, {
				delay,
				removeOnComplete: { age: week, count: 30 },
				removeOnFail: { age: week, count: 100 },
			}).catch(() => {});
		}
		return true;
	}
}
