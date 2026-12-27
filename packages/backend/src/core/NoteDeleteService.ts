/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Brackets, DataSource, In, IsNull, Not } from 'typeorm';
import { Injectable, Inject, Optional } from '@nestjs/common';
import * as mfm from 'mfm-js';
import type { MiUser, MiLocalUser, MiRemoteUser } from '@/models/User.js';
import { MiNote, type IMentionedRemoteUsers } from '@/models/Note.js';
import type { ChannelsRepository, InstancesRepository, MiMeta, NotesRepository, UsersRepository } from '@/models/_.js';
import { ChannelFederationService } from '@/core/ChannelFederationService.js';
import { RelayService } from '@/core/RelayService.js';
import { FederatedInstanceService } from '@/core/FederatedInstanceService.js';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import { InstanceChart, NotesChart, PerUserNotesChart } from '@/core/chart/charts.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { IdService } from '@/core/IdService.js';
import { ApRendererService } from '@/core/activitypub/ApRendererService.js';
import { ApDeliverManagerService } from '@/core/activitypub/ApDeliverManagerService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { bindThis } from '@/decorators.js';
import { SearchService } from '@/core/SearchService.js';
import { ModerationLogService } from '@/core/ModerationLogService.js';
import { isQuote, isRenote } from '@/misc/is-renote.js';
import { shouldCountRenote } from '@/misc/should-count-renote.js';
import { resolveNoteMentions } from '@/misc/resolve-note-mentions.js';
import { RemoteUserResolveService } from '@/core/RemoteUserResolveService.js';
import { ChatService } from '@/core/ChatService.js';
import { isDirectMessageNote } from '@/misc/is-direct-message-note.js';
import { runPostCommit } from '@/misc/post-commit.js';
import Logger from '@/logger.js';

const logger = new Logger('note-delete');

@Injectable()
export class NoteDeleteService {
	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.db) private db: DataSource,
		@Inject(DI.meta) private meta: MiMeta,
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.notesRepository) private notesRepository: NotesRepository,
		@Inject(DI.instancesRepository) private instancesRepository: InstancesRepository,
		private userEntityService: UserEntityService,
		private globalEventService: GlobalEventService,
		private relayService: RelayService,
		private federatedInstanceService: FederatedInstanceService,
		private apRendererService: ApRendererService,
		private apDeliverManagerService: ApDeliverManagerService,
		private searchService: SearchService,
		private moderationLogService: ModerationLogService,
		private notesChart: NotesChart,
		private perUserNotesChart: PerUserNotesChart,
		private instanceChart: InstanceChart,
		private remoteUserResolveService: RemoteUserResolveService,
		@Optional() @Inject(DI.channelsRepository) private channelsRepository?: ChannelsRepository,
		@Optional() private channelFederationService?: ChannelFederationService,
		@Optional() private chatService?: ChatService,
		@Optional() private idService?: IdService,
	) {}

	private async prepareStreamNote(
		target: MiNote,
		fallbackUser?: Partial<MiUser> | null,
	): Promise<MiNote & { createdAt?: string }> {
		let createdAt = (target as MiNote & { createdAt?: string }).createdAt;
		if (createdAt == null && typeof target.id === 'string' && typeof this.idService?.parse === 'function') {
			try {
				const parsed = this.idService.parse(target.id).date;
				if (!Number.isNaN(parsed.getTime())) {
					createdAt = parsed.toISOString();
				}
			} catch {
			}
		}
		const candidateFallback = fallbackUser && (
			fallbackUser.requireSigninToViewContents !== undefined
			|| fallbackUser.makeNotesFollowersOnlyBefore !== undefined
			|| fallbackUser.makeNotesHiddenBefore !== undefined
		) ? (fallbackUser as MiUser) : null;
		let author = target.user ?? candidateFallback;
		if (author == null && typeof this.usersRepository?.findOne === 'function') {
			author = await this.usersRepository.findOne({
				where: { id: target.userId },
				select: {
					id: true,
					requireSigninToViewContents: true,
					makeNotesFollowersOnlyBefore: true,
					makeNotesHiddenBefore: true,
				},
			});
		}
		return {
			...target,
			...(createdAt != null ? { createdAt } : {}),
			...(author != null ? { user: author } : {}),
		};
	}

	async delete(user: Pick<MiUser, 'id' | 'uri' | 'host' | 'isBot'>, note: MiNote, quiet = false, deleter?: MiUser) {
		const deletedAt = new Date();
		const relatedIds = [...new Set([note.replyId, note.renoteId].filter((id): id is MiNote['id'] => id != null))];
		const relatedNotes = relatedIds.length === 0
			? []
			: typeof this.notesRepository.find === 'function'
				? await this.notesRepository.find({ where: { id: In(relatedIds) }, relations: { user: true } })
				: await this.notesRepository.findBy({ id: In(relatedIds) });
		const replyTarget = note.replyId == null ? null : relatedNotes.find(t => t.id === note.replyId) ?? null;
		const renoteTarget = note.renoteId == null ? null : relatedNotes.find(t => t.id === note.renoteId) ?? null;

		const mutation = await this.deleteNoteAndUpdateCounters(user, note, replyTarget, renoteTarget);
		if (!mutation.deleted) return;
		const priorUser = note.user;
		note = mutation.deletedNote!;
		if (note.user == null && priorUser != null) {
			note.user = priorUser;
		}

		const preparedRelated = new Map<MiNote['id'], MiNote & { createdAt?: string }>();
		const getPreparedRelated = async (target: MiNote) => {
			let prepared = preparedRelated.get(target.id);
			if (!prepared) {
				prepared = await this.prepareStreamNote(target);
				preparedRelated.set(target.id, prepared);
			}
			return prepared;
		};

		if (replyTarget != null && mutation.replyCountChanged) {
			this.globalEventService.publishNoteStream(await getPreparedRelated(replyTarget), 'repliesCountChanged', { delta: -1 });
		}
		if (renoteTarget != null && mutation.renoteCountChanged) {
			this.globalEventService.publishNoteStream(await getPreparedRelated(renoteTarget), 'renoteCountChanged', { delta: -1 });
		}
		for (const targetId of mutation.childTargetIds) {
			const target = relatedNotes.find(r => r.id === targetId);
			if (target != null) {
				this.globalEventService.publishNoteStream(await getPreparedRelated(target), 'childrenChanged', { action: 'removed', childId: note.id });
			}
		}

		if (!quiet) {
			this.globalEventService.publishNoteStream(await this.prepareStreamNote(note, user), 'deleted', { deletedAt });
			if (this.userEntityService.isLocalUser(user) && !note.localOnly) {
				const renote = isRenote(note) && !isQuote(note) ? await this.notesRepository.findOneBy({ id: note.renoteId }) : null;
				const content = this.apRendererService.addContext(renote
					? this.apRendererService.renderUndo(this.apRendererService.renderAnnounce(renote.uri ?? `${this.config.url}/notes/${renote.id}`, note), user)
					: this.apRendererService.renderDelete(this.apRendererService.renderTombstone(`${this.config.url}/notes/${note.id}`), user));
				void this.deliverToConcerned(user, note, content);
			}
			if (note.channelId && !note.localOnly && ['public', 'home'].includes(note.visibility) && (!isRenote(note) || isQuote(note)) && this.channelsRepository && this.channelFederationService) {
				void this.channelsRepository.findOneBy({ id: note.channelId }).then(async channel => {
					if (channel?.federationEnabled) await this.channelFederationService!.undoAnnounceNote(channel, note, user);
				}).catch(() => {});
			}
			this.notesChart.update(note, false);
			if (this.meta.enableChartsForRemoteUser || user.host == null) this.perUserNotesChart.update(user, note, false);
			if (this.meta.enableStatsForFederatedInstances && this.userEntityService.isRemoteUser(user)) {
				void this.federatedInstanceService.fetchOrRegister(user.host).then(i => {
					this.instancesRepository.decrement({ id: i.id }, 'notesCount', 1);
					if (this.meta.enableChartsForFederatedInstances) this.instanceChart.updateNote(i.host, note, false);
				});
			}
		}

		this.searchService.unindexNote(note);
		if (this.chatService && isDirectMessageNote(note)) {
			await runPostCommit(logger, `reconcile deleted direct message ${note.id}`,
				() => this.chatService!.reconcileDeletedDirectMessage(note));
		}
		if (deleter && note.userId !== deleter.id) {
			const author = await this.usersRepository.findOneByOrFail({ id: note.userId });
			this.moderationLogService.log(deleter, 'deleteNote', { noteId: note.id, noteUserId: note.userId, noteUserUsername: author.username, noteUserHost: author.host, note });
		}
	}

	@bindThis
	private async deleteNoteAndUpdateCounters(user: Pick<MiUser, 'id' | 'isBot'>, note: MiNote, replyTarget: MiNote | null, renoteTarget: MiNote | null) {
		const notDeleted = { deleted: false, deletedNote: null, replyCountChanged: false, renoteCountChanged: false, childTargetIds: [] as MiNote['id'][] };
		return this.db.transaction(async em => {
			const snapshot = await em.findOne(MiNote, { where: { id: note.id, userId: user.id }, select: { id: true, text: true, cw: true, mentions: true, mentionedRemoteUsers: true, history: true }, lock: { mode: 'pessimistic_write' } });
			if (snapshot == null || (await em.delete(MiNote, { id: note.id, userId: user.id })).affected !== 1) return notDeleted;

			let replyCountChanged = false, renoteCountChanged = false;
			const childTargetIds = new Set<MiNote['id']>();
			if (replyTarget != null) {
				replyCountChanged = (await em.decrement(MiNote, { id: replyTarget.id }, 'repliesCount', 1)).affected === 1;
				if (replyCountChanged) childTargetIds.add(replyTarget.id);
			}
			if (renoteTarget != null) {
				let renoteTargetExists = false;
				if (shouldCountRenote(renoteTarget, user)) {
					renoteCountChanged = (await em.decrement(MiNote, { id: renoteTarget.id }, 'renoteCount', 1)).affected === 1;
					renoteTargetExists = renoteCountChanged;
				} else if (isRenote(note) && isQuote(note)) renoteTargetExists = await em.existsBy(MiNote, { id: renoteTarget.id });
				if (renoteTargetExists && isRenote(note) && isQuote(note)) childTargetIds.add(renoteTarget.id);
			}
			return {
				deleted: true,
				deletedNote: { ...note, text: snapshot.text, cw: snapshot.cw, mentions: snapshot.mentions, mentionedRemoteUsers: snapshot.mentionedRemoteUsers, history: snapshot.history },
				replyCountChanged, renoteCountChanged, childTargetIds: [...childTargetIds],
			};
		});
	}

	@bindThis
	private async getMentionedRemoteUsers(note: MiNote) {
		const where: any[] = [];
		const uris = (JSON.parse(note.mentionedRemoteUsers) as IMentionedRemoteUsers).map(x => x.uri);
		if (uris.length > 0) where.push({ uri: In(uris) });
		const history = note.history ?? [];
		const legacyRevisions = history.filter(r => r.mentions == null);
		const tokens = (legacyRevisions.length > 0 ? [note, ...legacyRevisions] : []).flatMap(r => [r.text, r.cw].flatMap(t => t ? mfm.parse(t) : []));
		const resolved = await resolveNoteMentions(note.userHost, tokens, this.remoteUserResolveService.resolveUser);
		const mentionIds = [...new Set([...note.mentions, ...history.flatMap(r => r.mentions ?? []), ...resolved.map(u => u.id)])];
		if (mentionIds.length > 0) where.push({ id: In(mentionIds), host: Not(IsNull()) });
		if (note.renoteUserId) where.push({ id: note.renoteUserId });
		return where.length === 0 ? [] : await this.usersRepository.find({ where }) as MiRemoteUser[];
	}

	@bindThis
	private async getRenotedOrRepliedRemoteUsers(note: MiNote) {
		const notes = await this.notesRepository.createQueryBuilder('note').leftJoinAndSelect('note.user', 'user')
			.where(new Brackets(qb => qb.orWhere('note.renoteId = :renoteId', { renoteId: note.id }).orWhere('note.replyId = :replyId', { replyId: note.id })))
			.andWhere({ userHost: Not(IsNull()) }).getMany() as (MiNote & { user: MiRemoteUser })[];
		return notes.map(({ user }) => user);
	}

	@bindThis
	private async deliverToConcerned(user: { id: MiLocalUser['id']; host: null }, note: MiNote, content: any) {
		const dm = this.apDeliverManagerService.createDeliverManager(user, content);
		if (note.channelId == null || note.visibility === 'public') {
			dm.addFollowersRecipe();
		}
		if (note.channelId != null && (note.visibility === 'public' || note.visibility === 'home') && this.channelFederationService) {
			dm.addInboxes(await this.channelFederationService.collectFederatedChannelInboxes(note.channelId));
		}
		for (const u of [...await this.getMentionedRemoteUsers(note), ...await this.getRenotedOrRepliedRemoteUsers(note)]) {
			dm.addDirectRecipe(u);
		}
		if (note.visibility === 'public') {
			this.relayService.deliverToRelays(user, content);
		}
		await dm.execute();
	}
}
