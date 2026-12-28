/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { setTimeout } from 'node:timers/promises';
import * as Redis from 'ioredis';
import { Inject, Injectable, OnApplicationShutdown, Optional } from '@nestjs/common';
import { ReplyError } from 'ioredis';
import { DI } from '@/di-symbols.js';
import type { MiUser } from '@/models/User.js';
import type { MiUserProfile } from '@/models/UserProfile.js';
import type { MiNotification } from '@/models/Notification.js';
import type { MiNote } from '@/models/Note.js';
import { bindThis } from '@/decorators.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { PushNotificationService } from '@/core/PushNotificationService.js';
import { NotificationEntityService } from '@/core/entities/NotificationEntityService.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { IdService } from '@/core/IdService.js';
import { CacheService } from '@/core/CacheService.js';
import type { Config } from '@/config.js';
import { UserListService } from '@/core/UserListService.js';
import type { FilterUnionByProperty } from '@/types.js';
import { trackPromise } from '@/misc/promise-tracker.js';
import { checkWordMute } from '@/misc/check-word-mute.js';
import { isDirectMessageNote } from '@/misc/is-direct-message-note.js';
import { isQuote, isRenote } from '@/misc/is-renote.js';
import { resolveEffectiveNoteVisibilityByTime, shouldHideNoteByTime } from '@/misc/should-hide-note-by-time.js';

export type CreateNotificationOptions = {
	isDirectMessage?: boolean;
	directConversationKey?: string | null;
	note?: MiNote | null;
};

type NoteOrNotificationOptions = MiNote | CreateNotificationOptions | null;

const hardWordMuteTargetNotificationTypes = new Set<MiNotification['type']>(['reply', 'mention', 'quote', 'note', 'pollEnded']);

function normalizeNotificationOptions(noteOrOptions?: NoteOrNotificationOptions): CreateNotificationOptions | undefined {
	if (noteOrOptions == null) return undefined;
	if ('id' in noteOrOptions && 'userId' in noteOrOptions) return { note: noteOrOptions };
	return noteOrOptions;
}

@Injectable()
export class NotificationService implements OnApplicationShutdown {
	#shutdownController = new AbortController();

	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.redis) private redisClient: Redis.Redis,
		private notificationEntityService: NotificationEntityService,
		private idService: IdService,
		private globalEventService: GlobalEventService,
		private pushNotificationService: PushNotificationService,
		private cacheService: CacheService,
		private userListService: UserListService,
		@Optional() private noteEntityService?: NoteEntityService,
	) {}

	@bindThis
	public async readAllNotification(userId: MiUser['id'], force = false) {
		const latestReadNotificationId = await this.redisClient.get(`latestReadNotification:${userId}`);
		const latestNotificationId = (await this.redisClient.xrevrange(`notificationTimeline:${userId}`, '+', '-', 'COUNT', 1))[0]?.[0];
		if (latestNotificationId == null) return;
		this.redisClient.set(`latestReadNotification:${userId}`, latestNotificationId);
		if (force || latestReadNotificationId == null || latestReadNotificationId < latestNotificationId) {
			this.globalEventService.publishMainStream(userId, 'readAllNotifications');
			this.pushNotificationService.pushNotification(userId, 'readAllNotifications', undefined);
		}
	}

	@bindThis
	public createNotification<T extends MiNotification['type']>(
		notifieeId: MiUser['id'],
		type: T,
		data: Omit<FilterUnionByProperty<MiNotification, 'type', T>, 'type' | 'id' | 'createdAt' | 'notifierId'>,
		notifierId?: MiUser['id'] | null,
		noteOrOptions?: NoteOrNotificationOptions,
	) {
		trackPromise(this.#createNotificationInternal(notifieeId, type, data, notifierId, normalizeNotificationOptions(noteOrOptions)));
	}

	private async matchesReceiveFilter(
		notifieeId: MiUser['id'],
		notifierId: MiUser['id'],
		recieveConfig: MiUserProfile['notificationRecieveConfig'][MiNotification['type']] | undefined,
	): Promise<boolean> {
		if (notifieeId === notifierId || (await this.cacheService.userMutingsCache.fetch(notifieeId)).has(notifierId)) return false;
		const isFollowing = () => this.cacheService.userFollowingsCache.fetch(notifieeId).then(f => Object.hasOwn(f, notifierId));
		const isFollower = () => this.cacheService.userFollowingsCache.fetch(notifierId).then(f => Object.hasOwn(f, notifieeId));
		switch (recieveConfig?.type) {
			case 'following': return isFollowing();
			case 'follower': return isFollower();
			case 'mutualFollow': return Promise.all([isFollowing(), isFollower()]).then(([a, b]) => a && b);
			case 'followingOrFollower': return Promise.all([isFollowing(), isFollower()]).then(([a, b]) => a || b);
			case 'list': return this.userListService.membersCache.fetch(recieveConfig.userListId).then(m => m.has(notifierId));
			default: return true;
		}
	}

	async #createNotificationInternal<T extends MiNotification['type']>(
		notifieeId: MiUser['id'],
		type: T,
		data: Omit<FilterUnionByProperty<MiNotification, 'type', T>, 'type' | 'id' | 'createdAt' | 'notifierId'>,
		notifierId?: MiUser['id'] | null,
		options?: CreateNotificationOptions,
	): Promise<MiNotification | null> {
		const profile = await this.cacheService.userProfileCache.fetch(notifieeId);
		const recieveConfig = (profile.notificationRecieveConfig as MiUserProfile['notificationRecieveConfig'] | undefined)?.[type];
		if (recieveConfig?.type === 'never') return null;
		if (notifierId && !(await this.matchesReceiveFilter(notifieeId, notifierId, recieveConfig))) return null;

		const note = options?.note ?? null;
		if (note != null && hardWordMuteTargetNotificationTypes.has(type) && (profile.hardMutedWords?.length ?? 0) > 0) {
			if (await this.isNoteHardMuted(note, notifieeId, profile.hardMutedWords)) {
				return null;
			}
		}

		const isDirectMessage = options?.isDirectMessage ?? (note != null ? isDirectMessageNote(note) : false);
		const directConversationKey = isDirectMessage ? (options?.directConversationKey ?? null) : null;
		const createdAt = new Date();
		let notification: FilterUnionByProperty<MiNotification, 'type', T>;
		let redisId: string;
		for (;;) {
			notification = { id: this.idService.gen(), createdAt, type, ...(notifierId ? { notifierId } : {}), ...data } as unknown as FilterUnionByProperty<MiNotification, 'type', T>;
			const storedPayload = isDirectMessage
				? { ...notification, isDirectMessage: true }
				: ('noteId' in notification ? { ...notification, isDirectMessage: false } : notification);
			try {
				redisId = (await this.redisClient.xadd(
					`notificationTimeline:${notifieeId}`, 'MAXLEN', '~', this.config.perUserNotificationsMaxCount.toString(),
					this.toXListId(notification.id), 'data', JSON.stringify(storedPayload)))!;
				break;
			} catch (e) { if (!(e instanceof ReplyError)) throw e; }
		}

		const packed = await this.notificationEntityService.pack(notification, notifieeId, {});
		if (packed == null) return null;
		this.globalEventService.publishMainStream(notifieeId, 'notification', packed);

		setTimeout(notification.type === 'test' ? 0 : 2000, 'unread notification', { signal: this.#shutdownController.signal }).then(async () => {
			if (directConversationKey && typeof this.redisClient.sismember === 'function') {
				const stillUnread = await this.redisClient.sismember(`newDirectMessagesExists:${notifieeId}`, directConversationKey);
				if (stillUnread !== 1) return;
			} else {
				const latestRead = await this.redisClient.get(`latestReadNotification:${notifieeId}`);
				if (latestRead && latestRead >= redisId) return;
			}
			this.globalEventService.publishMainStream(notifieeId, 'unreadNotification', packed);
			const pushPayload = isDirectMessage && 'note' in packed && packed.note
				? {
					...packed,
					note: {
						...packed.note,
						text: null,
						cw: null,
						files: [],
						fileIds: [],
						poll: null,
						replyId: null,
						reply: null,
						renoteId: null,
						renote: null,
						threadRoot: undefined,
					},
				}
				: packed;
			this.pushNotificationService.pushNotification(notifieeId, 'notification', pushPayload);
		}, () => {});
		return notification;
	}

	@bindThis
	private async isNoteHardMuted(
		note: MiNote,
		notifieeId: MiUser['id'],
		hardMutedWords: (string[] | string)[],
	): Promise<boolean> {
		const appearNote = isRenote(note) && !isQuote(note) && note.renote != null ? note.renote : note;
		if (appearNote.userId === notifieeId) return false;

		const notesToCheck = [appearNote, appearNote.reply, appearNote.renote].filter((x): x is MiNote => x != null);
		for (const n of notesToCheck) {
			if (!await checkWordMute(n, { id: notifieeId }, hardMutedWords)) continue;
			if (await this.isNoteContentVisibleFor(n, notifieeId)) return true;
		}

		return false;
	}

	@bindThis
	private async isNoteContentVisibleFor(note: MiNote, userId: MiUser['id']): Promise<boolean> {
		if (note.userId === userId) return true;

		const author = await this.cacheService.findUserById(note.userId);
		const createdAt = this.idService.parse(note.id).date;

		if (shouldHideNoteByTime(author.makeNotesHiddenBefore, createdAt)) return false;

		const visibility = resolveEffectiveNoteVisibilityByTime(note.visibility, author.makeNotesFollowersOnlyBefore, createdAt);

		return this.noteEntityService ? await this.noteEntityService.isVisibleForMe({ ...note, visibility }, userId) : true;
	}

	@bindThis
	public async flushAllNotifications(userId: MiUser['id']) {
		await Promise.all([this.redisClient.del(`notificationTimeline:${userId}`), this.redisClient.del(`latestReadNotification:${userId}`)]);
		this.globalEventService.publishMainStream(userId, 'notificationFlushed');
	}

	@bindThis
	public dispose(): void { this.#shutdownController.abort(); }

	private toXListId(id: string): string {
		const { date, additional } = this.idService.parseFull(id);
		return `${date}-${BigInt.asUintN(64, additional)}`;
	}

	@bindThis
	public async getNotifications(
		userId: MiUser['id'],
		{ sinceId, untilId, limit = 20, includeTypes, excludeTypes }: {
			sinceId?: string; untilId?: string; limit?: number;
			includeTypes?: (MiNotification['type'] | string)[]; excludeTypes?: (MiNotification['type'] | string)[];
		},
	): Promise<MiNotification[]> {
		if (limit <= 0) return [];
		let sinceTime = sinceId ? this.toXListId(sinceId) : null;
		let untilTime = untilId ? this.toXListId(untilId) : null;
		const includeSet = includeTypes?.length ? new Set(includeTypes) : null;
		const excludeSet = includeSet == null && excludeTypes?.length ? new Set(excludeTypes) : null;
		const hasFilter = includeSet != null || excludeSet != null;
		const scanCount = hasFilter ? Math.max(limit, 64) : limit;
		const collected: MiNotification[] = [];

		for (;;) {
			const res = (sinceTime && !untilTime)
				? await this.redisClient.xrange(`notificationTimeline:${userId}`, `(${sinceTime}`, '+', 'COUNT', scanCount)
				: await this.redisClient.xrevrange(`notificationTimeline:${userId}`, untilTime ? `(${untilTime}` : '+', sinceTime ? `(${sinceTime}` : '-', 'COUNT', scanCount);
			if (res.length === 0) break;

			for (const entry of res) {
				const n = JSON.parse(entry[1][1]) as MiNotification;
				if (includeSet ? !includeSet.has(n.type) : excludeSet?.has(n.type)) continue;
				collected.push(n);
				if (collected.length >= limit) return collected;
			}
			if (!hasFilter || res.length < scanCount) break;
			if (sinceId && !untilId) sinceTime = res[res.length - 1][0];
			else untilTime = res[res.length - 1][0];
		}
		return collected;
	}

	@bindThis
	public onApplicationShutdown(): void { this.dispose(); }
}
