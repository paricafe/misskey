/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { In } from 'typeorm';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { CacheService } from '@/core/CacheService.js';
import { isDirectMessageNote } from '@/misc/is-direct-message-note.js';
import type { Packed } from '@/misc/json-schema.js';
import { awaitAll } from '@/misc/prelude/await-all.js';
import type { FollowRequestsRepository, MiUser, NotesRepository, UsersRepository } from '@/models/_.js';
import type { MiNote } from '@/models/Note.js';
import type { MiGroupedNotification, MiNotification } from '@/models/Notification.js';
import { FilterUnionByProperty, groupedNotificationTypes } from '@/types.js';
import type { ChatEntityService } from './ChatEntityService.js';
import type { NoteEntityService } from './NoteEntityService.js';
import type { RoleEntityService } from './moderation-entities.js';
import type { UserEntityService } from './UserEntityService.js';
import { indexBy, packUsersToMap } from './entity-helpers.js';

const NOTE_REQUIRED_NOTIFICATION_TYPES = new Set([
	'note', 'mention', 'reply', 'renote', 'renote:grouped',
	'quote', 'reaction', 'reaction:grouped', 'pollEnded', 'scheduledNotePosted',
] as (typeof groupedNotificationTypes[number])[]);

@Injectable()
export class NotificationEntityService implements OnModuleInit {
	private userEntityService: UserEntityService;
	private noteEntityService: NoteEntityService;
	private roleEntityService: RoleEntityService;
	private chatEntityService: ChatEntityService;

	constructor(
		private moduleRef: ModuleRef,
		@Inject(DI.notesRepository) private notesRepository: NotesRepository,
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.followRequestsRepository) private followRequestsRepository: FollowRequestsRepository,
		private cacheService: CacheService,
	) {}

	onModuleInit() {
		this.userEntityService = this.moduleRef.get('UserEntityService');
		this.noteEntityService = this.moduleRef.get('NoteEntityService');
		this.roleEntityService = this.moduleRef.get('RoleEntityService');
		this.chatEntityService = this.moduleRef.get('ChatEntityService');
	}

	async #packInternal<T extends MiNotification | MiGroupedNotification>(
		notification: T,
		meId: MiUser['id'],
		options: { checkValidNotifier?: boolean },
		hint?: { packedNotes: Map<MiNote['id'], Packed<'Note'>>; packedUsers: Map<MiUser['id'], Packed<'UserLite'>> },
	): Promise<Packed<'Notification'> | null> {
		if (options.checkValidNotifier !== false && !(await this.#isValidNotifier(notification, meId))) return null;

		const needsNote = NOTE_REQUIRED_NOTIFICATION_TYPES.has(notification.type) && 'noteId' in notification;
		const noteIfNeed = needsNote
			? (hint?.packedNotes != null
				? hint.packedNotes.get(notification.noteId)
				: await this.noteEntityService.pack(notification.noteId, { id: meId }, { detail: true }))
			: undefined;
		if (needsNote && !noteIfNeed) return null;

		const needsUser = 'notifierId' in notification;
		const userIfNeed = needsUser
			? (hint?.packedUsers != null ? hint.packedUsers.get(notification.notifierId) : this.userEntityService.pack(notification.notifierId, { id: meId }))
			: undefined;
		if (needsUser && !userIfNeed) return null;

		const createdAt = new Date(notification.createdAt).toISOString();
		const resolveUser = (userId: string) => hint?.packedUsers != null ? Promise.resolve(hint.packedUsers.get(userId)) : this.userEntityService.pack(userId, { id: meId });

		if (notification.type === 'reaction:grouped') {
			const reactions = (await Promise.all(notification.reactions.map(async r => ({ user: await resolveUser(r.userId), reaction: r.reaction }))))
				.filter((r): r is { user: Packed<'UserLite'>; reaction: string } => r.user != null);
			if (reactions.length === 0) return null;
			return awaitAll({
				id: notification.id,
				...(notification.newestId != null ? { newestId: notification.newestId } : {}),
				createdAt,
				type: notification.type,
				note: noteIfNeed,
				reactions,
			});
		}
		if (notification.type === 'renote:grouped') {
			const users = (await Promise.all(notification.userIds.map(resolveUser))).filter((x): x is Packed<'UserLite'> => x != null);
			if (users.length === 0) return null;
			return awaitAll({
				id: notification.id,
				...(notification.newestId != null ? { newestId: notification.newestId } : {}),
				createdAt,
				type: notification.type,
				note: noteIfNeed,
				users,
			});
		}

		const role = notification.type === 'roleAssigned' ? await this.roleEntityService.pack(notification.roleId) : undefined;
		if (notification.type === 'roleAssigned' && !role) return null;

		const chatRoomInvitation = notification.type === 'chatRoomInvitationReceived'
			? await this.chatEntityService.packRoomInvitation(notification.invitationId, { id: meId }).catch(() => null)
			: undefined;
		if (notification.type === 'chatRoomInvitationReceived' && !chatRoomInvitation) return null;

		return awaitAll({
			id: notification.id,
			createdAt,
			type: notification.type,
			userId: 'notifierId' in notification ? notification.notifierId : undefined,
			...(userIfNeed != null ? { user: userIfNeed } : {}),
			...(noteIfNeed != null ? { note: noteIfNeed } : {}),
			...(notification.type === 'reaction' ? { reaction: notification.reaction } : {}),
			...(notification.type === 'roleAssigned' ? { role } : {}),
			...(notification.type === 'chatRoomInvitationReceived' ? { invitation: chatRoomInvitation } : {}),
			...(notification.type === 'followRequestAccepted' ? { message: notification.message } : {}),
			...(notification.type === 'achievementEarned' ? { achievement: notification.achievement } : {}),
			...(notification.type === 'exportCompleted' ? { exportedEntity: notification.exportedEntity, fileId: notification.fileId } : {}),
			...(notification.type === 'app' ? { body: notification.customBody, header: notification.customHeader, icon: notification.customIcon } : {}),
		});
	}

	async #packManyInternal<T extends MiNotification | MiGroupedNotification>(
		notifications: T[],
		meId: MiUser['id'],
		options?: { excludeDirectMessages?: boolean },
	): Promise<T[]> {
		if (notifications.length === 0) return [];
		const filtered = await this.#filterValidNotifier(notifications, meId);
		let validNotifications = filtered.notifications;
		const usersById = filtered.usersById;

		const followRequestNotifications = validNotifications.filter((x): x is FilterUnionByProperty<T, 'type', 'receiveFollowRequest'> => x.type === 'receiveFollowRequest');
		const requesterIds = followRequestNotifications.length > 0 ? [...new Set(followRequestNotifications.map(x => x.notifierId))] : [];
		const noteIdSet = new Set<string>();
		for (const x of validNotifications) {
			if ('noteId' in x && x.noteId != null) noteIdSet.add(x.noteId);
			if (x.type === 'renote:grouped' && x.renoteNoteIds) {
				for (const rnId of x.renoteNoteIds) noteIdSet.add(rnId);
			}
		}
		const noteIds = [...noteIdSet];

		const [notes, activeReqs] = await Promise.all([
			noteIds.length > 0
				? this.notesRepository.find({ where: { id: In(noteIds) }, relations: { user: true, reply: { user: true }, renote: { user: true } } })
				: Promise.resolve([]),
			requesterIds.length > 0
				? this.followRequestsRepository.find({ where: { followeeId: meId, followerId: In(requesterIds) }, select: { followerId: true } })
				: Promise.resolve([]),
		]);
		const visibleNotes = options?.excludeDirectMessages ? notes.filter(n => !isDirectMessageNote(n)) : notes;
		const packedNotes = indexBy(await this.noteEntityService.packMany(visibleNotes, { id: meId }, { detail: true }), p => p.id);
		validNotifications = validNotifications.flatMap((x): T[] => {
			if (x.type === 'renote:grouped' && x.renoteNoteIds && x.renoteNoteIds.length === x.userIds.length) {
				const liveUserIds: string[] = [];
				const liveNoteIds: string[] = [];
				for (let idx = 0; idx < x.renoteNoteIds.length; idx++) {
					const rnId = x.renoteNoteIds[idx]!;
					if (packedNotes.has(rnId)) {
						liveNoteIds.push(rnId);
						liveUserIds.push(x.userIds[idx]!);
					}
				}
				if (liveNoteIds.length === 0) return [];
				if (liveNoteIds.length === x.renoteNoteIds.length && x.noteId === liveNoteIds[0]) return [x];
				return [{
					...x,
					noteId: liveNoteIds[0]!,
					renoteNoteIds: liveNoteIds,
					userIds: liveUserIds,
				}];
			}
			return !('noteId' in x) || packedNotes.has(x.noteId) ? [x] : [];
		});
		if (followRequestNotifications.length > 0) {
			const activeRequesterIds = new Set(activeReqs.map(r => r.followerId));
			validNotifications = validNotifications.filter(x => x.type !== 'receiveFollowRequest' || activeRequesterIds.has(x.notifierId));
		}

		const userIdSet = new Set<MiUser['id']>();
		for (const n of validNotifications) {
			if ('notifierId' in n) userIdSet.add(n.notifierId);
			if (n.type === 'reaction:grouped') for (const r of n.reactions) userIdSet.add(r.userId);
			if (n.type === 'renote:grouped') for (const uid of n.userIds) userIdSet.add(uid);
		}
		const missingUserIds = [...userIdSet].filter(id => !usersById.has(id));
		if (missingUserIds.length > 0) {
			for (const user of await this.usersRepository.find({ where: { id: In(missingUserIds) } })) usersById.set(user.id, user);
		}
		const packedUsers = await packUsersToMap(
			this.userEntityService,
			[...userIdSet].map(id => usersById.get(id)),
			{ id: meId },
		);
		return (await Promise.all(validNotifications.map(x => this.pack(x, meId, { checkValidNotifier: false }, { packedNotes, packedUsers })))).filter(x => x != null);
	}

	@bindThis
	public pack(
		src: MiNotification | MiGroupedNotification,
		meId: MiUser['id'],
		options: { checkValidNotifier?: boolean },
		hint?: { packedNotes: Map<MiNote['id'], Packed<'Note'>>; packedUsers: Map<MiUser['id'], Packed<'UserLite'>> },
	): Promise<Packed<'Notification'> | null> {
		return this.#packInternal(src, meId, options, hint);
	}

	@bindThis public packMany(notifications: MiNotification[], meId: MiUser['id'], options?: { excludeDirectMessages?: boolean }): Promise<MiNotification[]> { return this.#packManyInternal(notifications, meId, options); }
	@bindThis public packGroupedMany(notifications: MiGroupedNotification[], meId: MiUser['id'], options?: { excludeDirectMessages?: boolean }): Promise<MiGroupedNotification[]> { return this.#packManyInternal(notifications, meId, options); }

	#validateNotifier<T extends MiNotification | MiGroupedNotification>(
		notification: T,
		mutedUsers: Set<MiUser['id']>,
		mutedInstances: Set<string>,
		notifiersById: Map<MiUser['id'], MiUser>,
	): boolean {
		if (!('notifierId' in notification)) return true;
		if (mutedUsers.has(notification.notifierId)) return false;
		const notifier = notifiersById.get(notification.notifierId);
		return notifier != null && !(notifier.host && mutedInstances.has(notifier.host)) && !notifier.isSuspended;
	}

	async #isValidNotifier(notification: MiNotification | MiGroupedNotification, meId: MiUser['id']): Promise<boolean> {
		return (await this.#filterValidNotifier([notification], meId)).notifications.length === 1;
	}

	async #filterValidNotifier<T extends MiNotification | MiGroupedNotification>(
		notifications: T[],
		meId: MiUser['id'],
	): Promise<{ notifications: T[]; usersById: Map<MiUser['id'], MiUser> }> {
		const notifierIds = [...new Set(notifications.map(n => 'notifierId' in n ? n.notifierId : null).filter((x): x is string => x != null))];
		const [mutedUsers, mutedInstances, notifiers] = await Promise.all([
			this.cacheService.userMutingsCache.fetch(meId),
			this.cacheService.userProfileCache.fetch(meId).then(p => new Set(p.mutedInstances)),
			notifierIds.length > 0 ? this.usersRepository.find({ where: { id: In(notifierIds) } }) : Promise.resolve([]),
		]);
		const usersById = indexBy(notifiers, u => u.id);
		return {
			notifications: notifications.filter(n => this.#validateNotifier(n, mutedUsers, mutedInstances, usersById)),
			usersById,
		};
	}
}
