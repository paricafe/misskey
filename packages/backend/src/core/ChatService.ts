/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, Optional } from '@nestjs/common';
import * as Redis from 'ioredis';
import { Brackets, In, type ObjectLiteral, type SelectQueryBuilder } from 'typeorm';
import { DI } from '@/di-symbols.js';
import Logger from '@/logger.js';
import { runPostCommit } from '@/misc/post-commit.js';
import type { Config } from '@/config.js';
import { QueueService } from '@/core/QueueService.js';
import { IdService } from '@/core/IdService.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { ChatEntityService } from '@/core/entities/ChatEntityService.js';
import { ApRendererService } from '@/core/activitypub/ApRendererService.js';
import { PushNotificationService } from '@/core/PushNotificationService.js';
import { bindThis } from '@/decorators.js';
import type { ChatApprovalsRepository, ChatMessagesRepository, ChatRoomInvitationsRepository, ChatRoomMembershipsRepository, ChatRoomsRepository, MiChatMessage, MiChatRoom, MiChatRoomMembership, MiDriveFile, MiNote, MiUser, MutingsRepository, NotesRepository, UsersRepository } from '@/models/_.js';
import { UserBlockingService } from '@/core/UserBlockingService.js';
import { QueryService } from '@/core/QueryService.js';
import { RoleService } from '@/core/RoleService.js';
import { UserFollowingService } from '@/core/UserFollowingService.js';
import { MiChatRoomInvitation } from '@/models/chat-game-models.js';
import { Packed } from '@/misc/json-schema.js';
import { sqlLikeEscape } from '@/misc/sql-like-escape.js';
import { CustomEmojiService } from '@/core/CustomEmojiService.js';
import { emojiRegex } from '@/misc/emoji-regex.js';
import { ModerationLogService } from '@/core/ModerationLogService.js';
import { CacheService } from '@/core/CacheService.js';
import { getDirectMessageConversationKey, getSpecifiedOtherRecipientIds, isDirectMessageNote } from '@/misc/is-direct-message-note.js';

export class ChatMessageAccessError extends Error {}

const logger = new Logger('chat');
const MAX_ROOM_MEMBERS = 50;
const MAX_REACTIONS_PER_MESSAGE = 100;
const unreadKey = (userId: string) => `newChatMessagesExists:${userId}`;
const directUnreadKey = (userId: string) => `newDirectMessagesExists:${userId}`;
const pendingKey = (userId: string) => `pendingChatNotifications:${userId}`;
const conversationPendingKey = (userId: string, member: string) => `pendingChatNotifications:${userId}:${member}`;
const CANONICAL_PARTICIPANTS_SQL = 'ARRAY(SELECT DISTINCT pid::text FROM unnest(array_append("note"."visibleUserIds", "note"."userId")) AS pid ORDER BY pid::text)';
const isCustomEmojiRegexp = /^:([\w+-]+)(?:@\.)?:$/;
const CHAT_AVAILABILITY_MAP = {
	available: { read: true, write: true },
	readonly: { read: true, write: false },
	unavailable: { read: false, write: false },
} as const;

function normalizeEmojiString(x: string) {
	const match = emojiRegex.exec(x);
	if (!match) throw new Error('invalid emoji');
	const unicode = match[0];
	return unicode.match('\u200d') ? unicode : unicode.replace(/\ufe0f/g, '');
}

async function execChatBatch(batch: Redis.ChainableCommander) {
	const rows = await batch.exec();
	if (rows == null) throw new Error('Chat Redis transaction aborted');
	return rows.map(([error, value]) => {
		if (error) throw error;
		return value;
	});
}

@Injectable()
export class ChatService {
	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.redis) private redisClient: Redis.Redis,
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.chatMessagesRepository) private chatMessagesRepository: ChatMessagesRepository,
		@Inject(DI.chatApprovalsRepository) private chatApprovalsRepository: ChatApprovalsRepository,
		@Inject(DI.chatRoomsRepository) private chatRoomsRepository: ChatRoomsRepository,
		@Inject(DI.chatRoomInvitationsRepository) private chatRoomInvitationsRepository: ChatRoomInvitationsRepository,
		@Inject(DI.chatRoomMembershipsRepository) private chatRoomMembershipsRepository: ChatRoomMembershipsRepository,
		@Inject(DI.mutingsRepository) private mutingsRepository: MutingsRepository,
		private userEntityService: UserEntityService,
		private chatEntityService: ChatEntityService,
		private idService: IdService,
		private globalEventService: GlobalEventService,
		private apRendererService: ApRendererService,
		private queueService: QueueService,
		private pushNotificationService: PushNotificationService,
		private userBlockingService: UserBlockingService,
		private queryService: QueryService,
		private roleService: RoleService,
		private userFollowingService: UserFollowingService,
		private customEmojiService: CustomEmojiService,
		private moderationLogService: ModerationLogService,
		@Optional() @Inject(DI.notesRepository) private notesRepository?: NotesRepository,
		@Optional() private cacheService?: CacheService,
	) {}

	private apply1on1Where(qb: SelectQueryBuilder<MiChatMessage>, meId: MiUser['id'], otherId: MiUser['id']) {
		return qb.andWhere(new Brackets(b => {
			b.where(new Brackets(q => q.where('message.fromUserId = :meId').andWhere('message.toUserId = :otherId')))
				.orWhere(new Brackets(q => q.where('message.fromUserId = :otherId').andWhere('message.toUserId = :meId')));
		})).setParameter('meId', meId).setParameter('otherId', otherId);
	}

	private async queueChatNotifications(readerIds: string[], member: string, message: MiChatMessage, recipient?: MiUser) {
		if (readerIds.length === 0) return;
		const notify = async () => {
			const check = this.redisClient.pipeline();
			for (const id of readerIds) check.sismember(unreadKey(id), member);
			const unread = await execChatBatch(check);
			const packed = unread.includes(1) ? await this.chatEntityService.packMessageDetailed(message, recipient) : null;
			// A read can occur during packing. Claim both markers atomically so a later message cannot revive this one.
			const claim = this.redisClient.multi();
			for (const id of readerIds) {
				claim.srem(pendingKey(id), message.id);
				claim.srem(conversationPendingKey(id, member), message.id);
			}
			const pending = await execChatBatch(claim);
			if (!packed) return;
			await Promise.all(readerIds.map(async (id, i) => {
				if (pending[2 * i] !== 1 || pending[2 * i + 1] !== 1) return;
				this.globalEventService.publishMainStream(id, 'newChatMessage', packed);
				await this.pushNotificationService.pushNotification(id, 'newChatMessage', packed);
			}));
		};

		await runPostCommit(logger, `mark chat message ${message.id} unread`, async () => {
			const batch = this.redisClient.multi();
			for (const id of readerIds) {
				batch.sadd(unreadKey(id), member);
				for (const key of [pendingKey(id), conversationPendingKey(id, member)]) {
					batch.sadd(key, message.id);
					batch.expire(key, 60);
				}
			}
			await execChatBatch(batch);
			setTimeout(() => void runPostCommit(logger, `notify chat message ${message.id}`, notify), 3000);
		});
	}

	private async removeUnreadMembers(
		userId: MiUser['id'],
		entries: { member: string; legacyKey?: string }[],
		notifyWhenCleared = true,
		setKey = unreadKey(userId),
		clearEvent: 'readAllChatMessages' | 'readAllDirectMessages' = 'readAllChatMessages',
	): Promise<void> {
		if (entries.length === 0) return;
		const tx = this.redisClient.multi();
		const sremIndices: number[] = [];
		let cmdIndex = 0;
		for (const entry of entries) {
			const keysToDel: string[] = [];
			if (entry.legacyKey) keysToDel.push(entry.legacyKey);
			if (clearEvent === 'readAllChatMessages') keysToDel.push(conversationPendingKey(userId, entry.member));
			if (keysToDel.length > 0) {
				tx.del(...keysToDel);
				cmdIndex++;
			}
			tx.srem(setKey, entry.member);
			sremIndices.push(cmdIndex);
			cmdIndex++;
		}
		if (notifyWhenCleared) {
			tx.scard(setKey);
		}
		const results = await execChatBatch(tx);
		if (!notifyWhenCleared) return;
		const removedAny = sremIndices.some(idx => Number(results[idx]) > 0);
		const remaining = Number(results[results.length - 1]);
		if (removedAny && remaining === 0) {
			this.globalEventService.publishMainStream(userId, clearEvent);
		}
	}

	private async clearUnreadMarker(userId: MiUser['id'], legacyKey: string, setMember: string) {
		await this.removeUnreadMembers(userId, [{ member: setMember, legacyKey }]);
	}

	private async getReadStateMap(type: 'room' | 'user', userId: MiUser['id'], ids: string[]): Promise<Record<string, boolean>> {
		if (ids.length === 0) return {};
		const unread = await this.redisClient.smismember(unreadKey(userId), ids.map(id => `${type}:${id}`));
		return Object.fromEntries(ids.map((id, i) => [id, unread[i] === 0]));
	}

	private async getRoomMembersWithOwner(room: MiChatRoom) {
		const memberships = await this.chatRoomMembershipsRepository.findBy({ roomId: room.id });
		return memberships.map(m => ({ userId: m.userId, isMuted: m.isMuted })).concat({ userId: room.ownerId, isMuted: false });
	}

	private paginate<T extends ObjectLiteral>(qb: SelectQueryBuilder<T>, limit: number, sinceId?: string | null, untilId?: string | null) {
		return this.queryService.makePaginationQuery(qb, sinceId, untilId).take(limit).getMany();
	}

	@bindThis
	public async getChatAvailability(userId: MiUser['id']): Promise<{ read: boolean; write: boolean }> {
		const policies = await this.roleService.getUserPolicies(userId);
		const entry = CHAT_AVAILABILITY_MAP[policies.chatAvailability];
		if (!entry) throw new Error('invalid chat availability (unreachable)');
		return { ...entry };
	}

	@bindThis
	public async checkChatAvailability(userId: MiUser['id'], permission: 'read' | 'write') {
		if ((await this.getChatAvailability(userId))[permission] === false) {
			throw new Error('ROLE_PERMISSION_DENIED');
		}
	}

	@bindThis
	public async createMessageToUser(
		fromUser: { id: MiUser['id']; host: MiUser['host'] },
		toUser: MiUser,
		params: { text?: string | null; file?: MiDriveFile | null; uri?: string | null },
	): Promise<Packed<'ChatMessageLiteFor1on1'>> {
		if (fromUser.id === toUser.id) throw new Error('yourself');

		const approvals = await this.chatApprovalsRepository.createQueryBuilder('approval')
			.where(new Brackets(qb => qb.where('approval.userId = :fromUserId', { fromUserId: fromUser.id }).andWhere('approval.otherId = :toUserId', { toUserId: toUser.id })))
			.orWhere(new Brackets(qb => qb.where('approval.userId = :toUserId', { toUserId: toUser.id }).andWhere('approval.otherId = :fromUserId', { fromUserId: fromUser.id })))
			.take(2)
			.getMany();

		const otherApprovedMe = approvals.some(a => a.userId === toUser.id);
		const iApprovedOther = approvals.some(a => a.userId === fromUser.id);

		if (!otherApprovedMe) {
			if (toUser.chatScope === 'none') throw new Error('recipient is cannot chat (none)');
			if (toUser.chatScope === 'followers' && !(await this.userFollowingService.isFollowing(fromUser.id, toUser.id))) throw new Error('recipient is cannot chat (followers)');
			if (toUser.chatScope === 'following' && !(await this.userFollowingService.isFollowing(toUser.id, fromUser.id))) throw new Error('recipient is cannot chat (following)');
			if (toUser.chatScope === 'mutual' && !(await this.userFollowingService.isMutual(fromUser.id, toUser.id))) throw new Error('recipient is cannot chat (mutual)');
		}
		if (!(await this.getChatAvailability(toUser.id)).write) throw new Error('recipient is cannot chat (policy)');
		if (await this.userBlockingService.checkBlocked(toUser.id, fromUser.id)) throw new Error('blocked');

		const message = {
			id: this.idService.gen(), fromUserId: fromUser.id, toUserId: toUser.id,
			text: params.text ? params.text.trim() : null, fileId: params.file ? params.file.id : null,
			reads: [], uri: params.uri ?? null,
		} satisfies Partial<MiChatMessage>;

		const inserted = await this.chatMessagesRepository.insertOne(message);
		if (!iApprovedOther) {
			this.chatApprovalsRepository.insertOne({ id: this.idService.gen(), userId: fromUser.id, otherId: toUser.id });
		}

		const packedMessage = await this.chatEntityService.packMessageLiteFor1on1(inserted);
		const toIsLocal = this.userEntityService.isLocalUser(toUser);
		if (toIsLocal) await this.queueChatNotifications([toUser.id], `user:${fromUser.id}`, inserted, toUser);
		if (this.userEntityService.isLocalUser(fromUser)) this.globalEventService.publishChatUserStream(fromUser.id, toUser.id, 'message', packedMessage);
		if (toIsLocal) {
			this.globalEventService.publishChatUserStream(toUser.id, fromUser.id, 'message', packedMessage);
		}
		return packedMessage;
	}

	@bindThis
	public async createMessageToRoom(
		fromUser: { id: MiUser['id']; host: MiUser['host'] },
		toRoom: MiChatRoom,
		params: { text?: string | null; file?: MiDriveFile | null; uri?: string | null },
	): Promise<Packed<'ChatMessageLiteForRoom'>> {
		const memberships = await this.getRoomMembersWithOwner(toRoom);
		if (!memberships.some(m => m.userId === fromUser.id)) throw new Error('you are not a member of the room');
		const recipients = memberships.filter(m => m.userId !== fromUser.id && !m.isMuted).map(m => m.userId);

		const message = {
			id: this.idService.gen(), fromUserId: fromUser.id, toRoomId: toRoom.id,
			text: params.text ? params.text.trim() : null, fileId: params.file ? params.file.id : null,
			reads: [], uri: params.uri ?? null,
		} satisfies Partial<MiChatMessage>;

		const inserted = await this.chatMessagesRepository.insertOne(message);
		const packedMessage = await this.chatEntityService.packMessageLiteForRoom(inserted);
		await this.queueChatNotifications(recipients, `room:${toRoom.id}`, inserted);
		this.globalEventService.publishChatRoomStream(toRoom.id, 'message', packedMessage);

		return packedMessage;
	}

	@bindThis public async readUserChatMessage(readerId: MiUser['id'], senderId: MiUser['id']): Promise<void> { await this.clearUnreadMarker(readerId, `newUserChatMessageExists:${readerId}:${senderId}`, `user:${senderId}`); }
	@bindThis public async readRoomChatMessage(readerId: MiUser['id'], roomId: MiChatRoom['id']): Promise<void> { await this.clearUnreadMarker(readerId, `newRoomChatMessageExists:${readerId}:${roomId}`, `room:${roomId}`); }
	@bindThis public async readAllChatMessages(readerId: MiUser['id'], includeDirectMessages = false): Promise<void> {
		if (includeDirectMessages) {
			await this.redisClient.del(unreadKey(readerId), pendingKey(readerId), directUnreadKey(readerId));
			this.globalEventService.publishMainStream(readerId, 'readAllChatMessages');
			this.globalEventService.publishMainStream(readerId, 'readAllDirectMessages');
		} else {
			await this.migrateLegacyDirectUnreadMembers(readerId);
			await this.redisClient.del(unreadKey(readerId), pendingKey(readerId));
			this.globalEventService.publishMainStream(readerId, 'readAllChatMessages');
		}
	}
	@bindThis public async markDirectMessageUnread(recipientId: MiUser['id'], conversationKey: string, _noteId: MiNote['id']): Promise<void> { await this.redisClient.sadd(directUnreadKey(recipientId), conversationKey); }
	@bindThis public async readDirectMessage(readerId: MiUser['id'], conversationKey: string): Promise<void> {
		await this.migrateLegacyDirectUnreadMembers(readerId);
		await this.removeUnreadMembers(
			readerId,
			[{ member: conversationKey, legacyKey: `newDirectMessageExists:${readerId}:${conversationKey}` }],
			true,
			directUnreadKey(readerId),
			'readAllDirectMessages',
		);
	}

	@bindThis
	public async clearUserRelationshipUnread(userId: MiUser['id'], otherId: MiUser['id']): Promise<void> {
		await this.migrateLegacyDirectUnreadMembers(userId);
		await Promise.all([
			this.removeUnreadMembers(userId, [
				{ member: `user:${otherId}`, legacyKey: `newUserChatMessageExists:${userId}:${otherId}` },
			]),
			this.removeUnreadMembers(
				userId,
				[{ member: `fed:${otherId}`, legacyKey: `newDirectMessageExists:${userId}:fed:${otherId}` }],
				true,
				directUnreadKey(userId),
				'readAllDirectMessages',
			),
		]);
	}

	@bindThis
	public async clearRoomInvitationUnread(userId: MiUser['id'], roomIds: MiChatRoom['id'][]): Promise<void> {
		if (roomIds.length === 0) return;
		await this.removeUnreadMembers(userId, roomIds.map(roomId => ({
			member: `invite:${roomId}`,
			legacyKey: `newChatRoomInvitationExists:${userId}:${roomId}`,
		})));
	}

	@bindThis
	public async reconcileDeletedDirectMessage(note: Pick<MiNote, 'id' | 'userId' | 'visibility' | 'visibleUserIds' | 'channelId'>): Promise<void> {
		if (!this.notesRepository || !isDirectMessageNote(note)) return;
		const recipientIds = getSpecifiedOtherRecipientIds(note);
		for (const recipientId of recipientIds) {
			const key = getDirectMessageConversationKey(note, recipientId);
			if (!key) continue;
			await this.migrateLegacyDirectUnreadMembers(recipientId);
			const isMarkedUnread = await this.redisClient.sismember(directUnreadKey(recipientId), key);
			if (isMarkedUnread !== 1) continue;
			const stillHasUnread = await this.hasValidDirectMessageForKey(recipientId, key);
			if (!stillHasUnread) {
				await this.readDirectMessage(recipientId, key);
			}
		}
	}

	@bindThis public findMessageById(messageId: MiChatMessage['id']) { return this.chatMessagesRepository.findOneBy({ id: messageId }); }
	@bindThis public findMyMessageById(userId: MiUser['id'], messageId: MiChatMessage['id']) { return this.chatMessagesRepository.findOneBy({ id: messageId, fromUserId: userId }); }

	@bindThis
	public async hasPermissionToViewRoomTimeline(meId: MiUser['id'], room: MiChatRoom) {
		return (await this.isRoomMember(room, meId)) || (await this.roleService.isModerator({ id: meId }));
	}

	@bindThis
	public async deleteMessage(message: MiChatMessage) {
		await this.chatMessagesRepository.delete(message.id);
		if (message.toUserId) {
			const [fromUser, toUser] = await Promise.all([
				this.usersRepository.findOneByOrFail({ id: message.fromUserId }),
				this.usersRepository.findOneByOrFail({ id: message.toUserId }),
			]);
			if (this.userEntityService.isLocalUser(fromUser)) this.globalEventService.publishChatUserStream(message.fromUserId, message.toUserId, 'deleted', message.id);
			if (this.userEntityService.isLocalUser(toUser)) {
				this.globalEventService.publishChatUserStream(message.toUserId, message.fromUserId, 'deleted', message.id);
				await runPostCommit(logger, `reconcile deleted 1on1 chat message ${message.id}`, async () => {
					const remaining = await this.chatMessagesRepository.existsBy({
						fromUserId: message.fromUserId,
						toUserId: message.toUserId!,
					});
					if (!remaining) {
						await this.readUserChatMessage(message.toUserId!, message.fromUserId);
					}
				});
			}
		} else if (message.toRoomId) {
			this.globalEventService.publishChatRoomStream(message.toRoomId, 'deleted', message.id);
			const roomId = message.toRoomId;
			await runPostCommit(logger, `reconcile deleted room chat message ${message.id}`, async () => {
				const remaining = await this.chatMessagesRepository.existsBy({ toRoomId: roomId });
				if (remaining) return;
				const room = await this.chatRoomsRepository.findOneBy({ id: roomId });
				if (!room) return;
				const members = await this.getRoomMembersWithOwner(room);
				await Promise.all(members.map(m => this.readRoomChatMessage(m.userId, roomId)));
			});
		}
	}

	@bindThis
	public async userTimeline(meId: MiUser['id'], otherId: MiUser['id'], limit: number, sinceId?: MiChatMessage['id'] | null, untilId?: MiChatMessage['id'] | null) {
		const q = this.apply1on1Where(this.queryService.makePaginationQuery(this.chatMessagesRepository.createQueryBuilder('message'), sinceId, untilId), meId, otherId);
		return await q.take(limit).getMany();
	}

	@bindThis
	public async roomTimeline(roomId: MiChatRoom['id'], limit: number, sinceId?: MiChatMessage['id'] | null, untilId?: MiChatMessage['id'] | null) {
		return await this.queryService.makePaginationQuery(this.chatMessagesRepository.createQueryBuilder('message'), sinceId, untilId)
			.andWhere('message.toRoomId = :roomId', { roomId })
			.leftJoinAndSelect('message.file', 'file')
			.leftJoinAndSelect('message.fromUser', 'fromUser')
			.take(limit)
			.getMany();
	}

	@bindThis
	public async userHistory(meId: MiUser['id'], limit: number): Promise<MiChatMessage[]> {
		const history: MiChatMessage[] = [];
		const mutingQuery = this.mutingsRepository.createQueryBuilder('muting').select('muting.muteeId').where('muting.muterId = :muterId', { muterId: meId });

		for (let i = 0; i < limit; i++) {
			const found = history.map(m => (m.fromUserId === meId) ? m.toUserId! : m.fromUserId!);
			const q = this.chatMessagesRepository.createQueryBuilder('message')
				.orderBy('message.id', 'DESC')
				.where(new Brackets(qb => qb.where('message.fromUserId = :meId', { meId }).orWhere('message.toUserId = :meId', { meId })))
				.andWhere('message.toRoomId IS NULL')
				.andWhere(`message.fromUserId NOT IN (${mutingQuery.getQuery()})`)
				.andWhere(`message.toUserId NOT IN (${mutingQuery.getQuery()})`);
			if (found.length > 0) {
				q.andWhere('message.fromUserId NOT IN (:...found)', { found });
				q.andWhere('message.toUserId NOT IN (:...found)', { found });
			}
			q.setParameters(mutingQuery.getParameters());
			const msg = await q.limit(1).getOne();
			if (!msg) break;
			history.push(msg);
		}
		return history;
	}

	@bindThis
	public async roomHistory(meId: MiUser['id'], limit: number): Promise<MiChatMessage[]> {
		const [memberRoomIds, ownedRoomIds] = await Promise.all([
			this.chatRoomMembershipsRepository.findBy({ userId: meId }).then(xs => xs.map(x => x.roomId)),
			this.chatRoomsRepository.findBy({ ownerId: meId }).then(xs => xs.map(x => x.id)),
		]);
		const roomIds = memberRoomIds.concat(ownedRoomIds);
		if (roomIds.length === 0) return [];

		const history: MiChatMessage[] = [];
		for (let i = 0; i < limit; i++) {
			const found = history.map(m => m.toRoomId!);
			const q = this.chatMessagesRepository.createQueryBuilder('message').orderBy('message.id', 'DESC').where('message.toRoomId IN (:...roomIds)', { roomIds });
			if (found.length > 0) q.andWhere('message.toRoomId NOT IN (:...found)', { found });
			const msg = await q.limit(1).getOne();
			if (!msg) break;
			history.push(msg);
		}
		return history;
	}

	@bindThis public getUserReadStateMap(userId: MiUser['id'], otherIds: MiUser['id'][]) { return this.getReadStateMap('user', userId, otherIds); }
	@bindThis public getRoomReadStateMap(userId: MiUser['id'], roomIds: MiChatRoom['id'][]) { return this.getReadStateMap('room', userId, roomIds); }

	private async hasValidDirectMessageForKey(userId: MiUser['id'], key: string, excludedSenderIds: string[] = []): Promise<boolean> {
		if (!this.notesRepository) return true;
		if (key.startsWith('fed:')) {
			const otherId = key.slice('fed:'.length);
			if (!otherId || excludedSenderIds.includes(otherId)) return false;
			const qb = this.notesRepository.createQueryBuilder('note')
				.select('note.id')
				.where('note.visibility = \'specified\'')
				.andWhere('note.channelId IS NULL')
				.andWhere('note.userId = :otherId', { otherId })
				.andWhere(':meIdAsList <@ note.visibleUserIds', { meIdAsList: [userId] })
				.andWhere('cardinality(array_remove(array_remove(note.visibleUserIds, note.userId), :meId)) = 0', { meId: userId });
			this.queryService?.generateMutedNoteThreadQuery(qb, { id: userId });
			return (await qb.limit(1).getOne()) != null;
		}
		if (key.startsWith('fedGroup:')) {
			const participantIds = key.slice('fedGroup:'.length).split(',').filter(Boolean);
			if (participantIds.length < 3 || !participantIds.includes(userId)) return false;
			const qb = this.notesRepository.createQueryBuilder('note')
				.select('note.id')
				.where('note.visibility = \'specified\'')
				.andWhere('note.channelId IS NULL')
				.andWhere('note.userId != :meId', { meId: userId })
				.andWhere(':meIdAsList <@ note.visibleUserIds', { meIdAsList: [userId] })
				.andWhere(`${CANONICAL_PARTICIPANTS_SQL} = :canonicalIds`, { canonicalIds: participantIds });
			if (excludedSenderIds.length > 0) {
				qb.andWhere('note.userId NOT IN (:...excludedSenderIds)', { excludedSenderIds });
			}
			this.queryService?.generateMutedNoteThreadQuery(qb, { id: userId });
			return (await qb.limit(1).getOne()) != null;
		}
		return false;
	}

	private async findStaleChatUnreadMembers(userId: MiUser['id'], members: string[]): Promise<string[]> {
		const stale: string[] = [];
		const userMembers: { member: string; otherId: string }[] = [];
		const roomMembers: { member: string; roomId: string }[] = [];
		const inviteMembers: { member: string; roomId: string }[] = [];

		for (const member of members) {
			if (member.startsWith('user:')) {
				const otherId = member.slice('user:'.length);
				if (otherId) userMembers.push({ member, otherId });
				else stale.push(member);
			} else if (member.startsWith('room:')) {
				const roomId = member.slice('room:'.length);
				if (roomId) roomMembers.push({ member, roomId });
				else stale.push(member);
			} else if (member.startsWith('invite:')) {
				const roomId = member.slice('invite:'.length);
				if (roomId) inviteMembers.push({ member, roomId });
				else stale.push(member);
			} else {
				stale.push(member);
			}
		}

		if (this.roleService && (userMembers.length > 0 || roomMembers.length > 0 || inviteMembers.length > 0)) {
			const availability = await this.getChatAvailability(userId);
			if (!availability.read) {
				for (const item of userMembers) stale.push(item.member);
				for (const item of roomMembers) stale.push(item.member);
				for (const item of inviteMembers) stale.push(item.member);
				userMembers.length = 0;
				roomMembers.length = 0;
				inviteMembers.length = 0;
			}
		}

		let mutedIds = new Set<string>();
		let blockingIds = new Set<string>();
		if (this.cacheService && userMembers.length > 0) {
			const [muted, blocking] = await Promise.all([
				this.cacheService.userMutingsCache.fetch(userId),
				this.cacheService.userBlockingCache.fetch(userId),
			]);
			mutedIds = muted;
			blockingIds = blocking;
		}

		if (userMembers.length > 0 && typeof this.chatMessagesRepository?.createQueryBuilder === 'function') {
			const activeCandidates: { member: string; otherId: string }[] = [];
			for (const item of userMembers) {
				if (mutedIds.has(item.otherId) || blockingIds.has(item.otherId)) {
					stale.push(item.member);
				} else {
					activeCandidates.push(item);
				}
			}
			if (activeCandidates.length > 0) {
				const rows = await this.chatMessagesRepository.createQueryBuilder('message')
					.select('DISTINCT message.fromUserId', 'fromUserId')
					.where('message.toUserId = :userId', { userId })
					.andWhere('message.toRoomId IS NULL')
					.andWhere('message.fromUserId IN (:...fromUserIds)', { fromUserIds: activeCandidates.map(x => x.otherId) })
					.getRawMany<{ fromUserId: string }>();
				const validSenders = new Set(rows.map(r => r.fromUserId));
				for (const item of activeCandidates) {
					if (!validSenders.has(item.otherId)) stale.push(item.member);
				}
			}
		}

		if (roomMembers.length > 0
			&& typeof this.chatRoomMembershipsRepository?.find === 'function'
			&& typeof this.chatRoomsRepository?.find === 'function'
			&& typeof this.chatMessagesRepository?.createQueryBuilder === 'function') {
			const candidateRoomIds = roomMembers.map(x => x.roomId);
			const [memberships, ownedRooms] = await Promise.all([
				this.chatRoomMembershipsRepository.find({ select: { roomId: true }, where: { userId, roomId: In(candidateRoomIds) } }),
				this.chatRoomsRepository.find({ select: { id: true }, where: { ownerId: userId, id: In(candidateRoomIds) } }),
			]);
			const accessibleRoomIds = [...new Set([...memberships.map(m => m.roomId), ...ownedRooms.map(r => r.id)])];
			const activeRooms = new Set<string>();
			if (accessibleRoomIds.length > 0) {
				const rows = await this.chatMessagesRepository.createQueryBuilder('message')
					.select('DISTINCT message.toRoomId', 'toRoomId')
					.where('message.toRoomId IN (:...roomIds)', { roomIds: accessibleRoomIds })
					.getRawMany<{ toRoomId: string }>();
				for (const row of rows) {
					if (row.toRoomId) activeRooms.add(row.toRoomId);
				}
			}
			for (const item of roomMembers) {
				if (!activeRooms.has(item.roomId)) stale.push(item.member);
			}
		}

		if (inviteMembers.length > 0 && typeof this.chatRoomInvitationsRepository?.find === 'function') {
			const invites = await this.chatRoomInvitationsRepository.find({
				select: { roomId: true },
				where: { userId, roomId: In(inviteMembers.map(x => x.roomId)), ignored: false },
			});
			const validInviteRooms = new Set(invites.map(i => i.roomId));
			for (const item of inviteMembers) {
				if (!validInviteRooms.has(item.roomId)) stale.push(item.member);
			}
		}

		return stale;
	}

	private async findStaleDirectUnreadMembers(userId: MiUser['id'], members: string[]): Promise<string[]> {
		const stale: string[] = [];
		const fedMembers: { member: string; otherId: string }[] = [];
		const fedGroupMembers: { member: string; participantIds: string[] }[] = [];

		for (const member of members) {
			if (member.startsWith('fed:')) {
				const otherId = member.slice('fed:'.length);
				if (otherId) fedMembers.push({ member, otherId });
				else stale.push(member);
			} else if (member.startsWith('fedGroup:')) {
				const participantIds = member.slice('fedGroup:'.length).split(',').filter(Boolean);
				if (participantIds.length >= 3 && participantIds.includes(userId)) {
					fedGroupMembers.push({ member, participantIds });
				} else {
					stale.push(member);
				}
			} else {
				stale.push(member);
			}
		}

		let mutedIds = new Set<string>();
		let blockingIds = new Set<string>();
		if (this.cacheService && (fedMembers.length > 0 || fedGroupMembers.length > 0)) {
			const [muted, blocking] = await Promise.all([
				this.cacheService.userMutingsCache.fetch(userId),
				this.cacheService.userBlockingCache.fetch(userId),
			]);
			mutedIds = muted;
			blockingIds = blocking;
		}
		const excludedSenderIds = [...new Set([...mutedIds, ...blockingIds])];

		if (fedMembers.length > 0 && this.notesRepository) {
			const activeFedCandidates: { member: string; otherId: string }[] = [];
			for (const item of fedMembers) {
				if (mutedIds.has(item.otherId) || blockingIds.has(item.otherId)) {
					stale.push(item.member);
				} else {
					activeFedCandidates.push(item);
				}
			}
			if (activeFedCandidates.length > 0) {
				const qb = this.notesRepository.createQueryBuilder('note')
					.select('DISTINCT note.userId', 'userId')
					.where('note.visibility = \'specified\'')
					.andWhere('note.channelId IS NULL')
					.andWhere('note.userId IN (:...senderIds)', { senderIds: activeFedCandidates.map(x => x.otherId) })
					.andWhere(':meIdAsList <@ note.visibleUserIds', { meIdAsList: [userId] })
					.andWhere('cardinality(array_remove(array_remove(note.visibleUserIds, note.userId), :meId)) = 0', { meId: userId });
				this.queryService?.generateMutedNoteThreadQuery(qb, { id: userId });
				const rows = await qb.getRawMany<{ userId: string }>();
				const validSenders = new Set(rows.map(r => r.userId));
				for (const item of activeFedCandidates) {
					if (!validSenders.has(item.otherId)) stale.push(item.member);
				}
			}
		}

		if (fedGroupMembers.length > 0 && this.notesRepository) {
			for (const item of fedGroupMembers) {
				const exists = await this.hasValidDirectMessageForKey(userId, item.member, excludedSenderIds);
				if (!exists) stale.push(item.member);
			}
		}

		return stale;
	}

	private isLegacyDirectUnreadMember(member: string): boolean {
		return member.startsWith('fed:') || member.startsWith('fedGroup:');
	}

	private isValidDirectUnreadMember(userId: MiUser['id'], member: string): boolean {
		if (member.startsWith('fed:')) {
			return member.length > 'fed:'.length;
		}
		if (member.startsWith('fedGroup:')) {
			const participantIds = member.slice('fedGroup:'.length).split(',').filter(Boolean);
			return participantIds.length >= 3 && participantIds.includes(userId);
		}
		return false;
	}

	private async migrateLegacyDirectUnreadMembers(userId: MiUser['id'], chatMembers?: string[]): Promise<void> {
		if (typeof this.redisClient.smembers !== 'function') return;
		const members = chatMembers ?? await this.redisClient.smembers(unreadKey(userId));
		const legacyDirect = members.filter(m => this.isLegacyDirectUnreadMember(m));
		if (legacyDirect.length === 0) return;
		const validDirect = legacyDirect.filter(m => this.isValidDirectUnreadMember(userId, m));
		const tx = this.redisClient.multi();
		for (const member of validDirect) tx.sadd(directUnreadKey(userId), member);
		for (const member of legacyDirect) tx.srem(unreadKey(userId), member);
		await execChatBatch(tx);
	}

	private async hasActiveChatUnreadFromMembers(userId: MiUser['id'], chatMembers: string[]): Promise<boolean> {
		if (chatMembers.length === 0) return false;
		const stale = await this.findStaleChatUnreadMembers(userId, chatMembers);
		if (stale.length > 0) {
			await this.removeUnreadMembers(userId, stale.map(member => ({ member })), false);
		}
		return chatMembers.length > stale.length;
	}

	private async hasActiveDirectUnreadFromMembers(userId: MiUser['id'], directMembers: string[]): Promise<boolean> {
		if (directMembers.length === 0) return false;
		const stale = await this.findStaleDirectUnreadMembers(userId, directMembers);
		if (stale.length > 0) {
			await this.removeUnreadMembers(userId, stale.map(member => ({ member })), false, directUnreadKey(userId), 'readAllDirectMessages');
		}
		return directMembers.length > stale.length;
	}

	@bindThis
	public async hasUnreadMessages(userId: MiUser['id']) {
		if (typeof this.redisClient.smembers !== 'function') {
			return (await this.redisClient.scard(unreadKey(userId))) > 0;
		}
		const members = await this.redisClient.smembers(unreadKey(userId));
		if (members.length === 0) return false;
		const hasLegacyDirect = members.some(m => this.isLegacyDirectUnreadMember(m));
		if (hasLegacyDirect) {
			await this.migrateLegacyDirectUnreadMembers(userId, members);
		}
		const chatMembers = hasLegacyDirect ? members.filter(m => !this.isLegacyDirectUnreadMember(m)) : members;
		return await this.hasActiveChatUnreadFromMembers(userId, chatMembers);
	}

	@bindThis
	public async hasUnreadDirectMessages(userId: MiUser['id']) {
		if (typeof this.redisClient.smembers !== 'function') {
			return (await this.redisClient.scard(directUnreadKey(userId))) > 0;
		}
		await this.migrateLegacyDirectUnreadMembers(userId);
		const members = await this.redisClient.smembers(directUnreadKey(userId));
		return await this.hasActiveDirectUnreadFromMembers(userId, members);
	}

	@bindThis
	public async getUnreadFlags(userId: MiUser['id']): Promise<{ hasUnreadChatMessages: boolean; hasUnreadDirectMessages: boolean }> {
		if (typeof this.redisClient.smembers !== 'function') {
			const [chatCount, directCount] = await Promise.all([
				this.redisClient.scard(unreadKey(userId)),
				this.redisClient.scard(directUnreadKey(userId)),
			]);
			return {
				hasUnreadChatMessages: chatCount > 0,
				hasUnreadDirectMessages: directCount > 0,
			};
		}
		const [rawChatMembers, rawDirectMembers] = await Promise.all([
			this.redisClient.smembers(unreadKey(userId)),
			this.redisClient.smembers(directUnreadKey(userId)),
		]);
		const hasLegacyDirect = rawChatMembers.some(m => this.isLegacyDirectUnreadMember(m));
		let chatMembers = rawChatMembers;
		let directMembers = rawDirectMembers;
		if (hasLegacyDirect) {
			await this.migrateLegacyDirectUnreadMembers(userId, rawChatMembers);
			chatMembers = rawChatMembers.filter(m => !this.isLegacyDirectUnreadMember(m));
			const migratedDirect = rawChatMembers.filter(m => this.isValidDirectUnreadMember(userId, m));
			if (migratedDirect.length > 0) {
				directMembers = [...new Set([...rawDirectMembers, ...migratedDirect])];
			}
		}
		const [hasUnreadChatMessages, hasUnreadDirectMessages] = await Promise.all([
			this.hasActiveChatUnreadFromMembers(userId, chatMembers),
			this.hasActiveDirectUnreadFromMembers(userId, directMembers),
		]);
		return { hasUnreadChatMessages, hasUnreadDirectMessages };
	}

	@bindThis
	public async createRoom(owner: MiUser, params: Partial<{ name: string; description: string }>) {
		return await this.chatRoomsRepository.insertOne({ id: this.idService.gen(), name: params.name, description: params.description, ownerId: owner.id } satisfies Partial<MiChatRoom>);
	}

	@bindThis
	public async hasPermissionToViewRoomInfo(meId: MiUser['id'], room: MiChatRoom) {
		if (room.ownerId === meId) return true;
		if (await this.isRoomMember(room, meId)) return true;
		if (await this.chatRoomInvitationsRepository.findOneBy({ roomId: room.id, userId: meId })) return true;
		return await this.roleService.isModerator({ id: meId });
	}

	@bindThis
	public async hasPermissionToDeleteRoom(meId: MiUser['id'], room: MiChatRoom) {
		return room.ownerId === meId || await this.roleService.isModerator({ id: meId });
	}

	@bindThis
	public async deleteRoom(room: MiChatRoom, deleter?: MiUser) {
		const [memberships, invitations] = await Promise.all([
			this.getRoomMembersWithOwner(room),
			this.chatRoomInvitationsRepository.findBy({ roomId: room.id }),
		]);
		const p = this.redisClient.multi();
		for (const m of memberships) {
			p.del(`newRoomChatMessageExists:${m.userId}:${room.id}`, conversationPendingKey(m.userId, `room:${room.id}`));
			p.srem(unreadKey(m.userId), `room:${room.id}`);
		}
		for (const inv of invitations) {
			p.del(`newChatRoomInvitationExists:${inv.userId}:${room.id}`);
			p.srem(unreadKey(inv.userId), `invite:${room.id}`);
		}
		await execChatBatch(p);
		await this.chatRoomsRepository.delete(room.id);
		if (deleter && await this.roleService.isModerator(deleter)) {
			this.moderationLogService.log(deleter, 'deleteChatRoom', { roomId: room.id, room });
		}
	}

	@bindThis public findMyRoomById(ownerId: MiUser['id'], roomId: MiChatRoom['id']) { return this.chatRoomsRepository.findOneBy({ id: roomId, ownerId }); }
	@bindThis public findRoomById(roomId: MiChatRoom['id']) { return this.chatRoomsRepository.findOne({ where: { id: roomId }, relations: { owner: true } }); }
	@bindThis public async isRoomMember(room: MiChatRoom, userId: MiUser['id']) { return room.ownerId === userId || (await this.chatRoomMembershipsRepository.findOneBy({ roomId: room.id, userId })) != null; }

	@bindThis
	public async createRoomInvitation(inviterId: MiUser['id'], roomId: MiChatRoom['id'], inviteeId: MiUser['id']) {
		if (inviterId === inviteeId) throw new Error('yourself');
		const room = await this.chatRoomsRepository.findOneByOrFail({ id: roomId, ownerId: inviterId });
		if (await this.isRoomMember(room, inviteeId)) throw new Error('already member');
		if (await this.chatRoomInvitationsRepository.findOneBy({ roomId, userId: inviteeId })) throw new Error('already invited');
		if ((await this.chatRoomMembershipsRepository.countBy({ roomId })) >= MAX_ROOM_MEMBERS) throw new Error('room is full');

		const [blocked, blocking] = await Promise.all([
			this.userBlockingService.checkBlocked(inviteeId, inviterId),
			this.userBlockingService.checkBlocked(inviterId, inviteeId),
		]);
		if (blocked) throw new Error('blocked');
		if (blocking) throw new Error('blocking');

		const created = await this.chatRoomInvitationsRepository.insertOne({ id: this.idService.gen(), roomId: room.id, userId: inviteeId } satisfies Partial<MiChatRoomInvitation>);
		await runPostCommit(logger, `mark chat invitation ${created.id} unread`, () => this.redisClient.sadd(unreadKey(inviteeId), `invite:${room.id}`));
		this.globalEventService.publishMainStream(inviteeId, 'chatRoomInvitationReceived', await this.chatEntityService.packRoomInvitation(created, { id: inviteeId }));
		return created;
	}

	@bindThis public getSentRoomInvitationsWithPagination(roomId: MiChatRoom['id'], limit: number, sinceId?: MiChatRoomInvitation['id'] | null, untilId?: MiChatRoomInvitation['id'] | null) { return this.paginate(this.chatRoomInvitationsRepository.createQueryBuilder('invitation').andWhere('invitation.roomId = :roomId', { roomId }), limit, sinceId, untilId); }
	@bindThis public getOwnedRoomsWithPagination(ownerId: MiUser['id'], limit: number, sinceId?: MiChatRoom['id'] | null, untilId?: MiChatRoom['id'] | null) { return this.paginate(this.chatRoomsRepository.createQueryBuilder('room').andWhere('room.ownerId = :ownerId', { ownerId }), limit, sinceId, untilId); }
	@bindThis public getReceivedRoomInvitationsWithPagination(userId: MiUser['id'], limit: number, sinceId?: MiChatRoomInvitation['id'] | null, untilId?: MiChatRoomInvitation['id'] | null) { return this.paginate(this.chatRoomInvitationsRepository.createQueryBuilder('invitation').andWhere('invitation.userId = :userId', { userId }).andWhere('invitation.ignored = FALSE'), limit, sinceId, untilId); }

	@bindThis
	public async joinToRoom(userId: MiUser['id'], roomId: MiChatRoom['id']) {
		const invitation = await this.chatRoomInvitationsRepository.findOneByOrFail({ roomId, userId });
		if ((await this.chatRoomMembershipsRepository.countBy({ roomId })) >= MAX_ROOM_MEMBERS) throw new Error('room is full');
		await this.chatRoomMembershipsRepository.insertOne({ id: this.idService.gen(), roomId, userId } satisfies Partial<MiChatRoomMembership>);
		await this.chatRoomInvitationsRepository.delete(invitation.id);
		await this.clearUnreadMarker(userId, `newChatRoomInvitationExists:${userId}:${roomId}`, `invite:${roomId}`);
	}

	@bindThis
	public async ignoreRoomInvitation(userId: MiUser['id'], roomId: MiChatRoom['id']) {
		const invitation = await this.chatRoomInvitationsRepository.findOneByOrFail({ roomId, userId });
		await this.chatRoomInvitationsRepository.update(invitation.id, { ignored: true });
		await this.clearUnreadMarker(userId, `newChatRoomInvitationExists:${userId}:${roomId}`, `invite:${roomId}`);
	}

	@bindThis
	public async leaveRoom(userId: MiUser['id'], roomId: MiChatRoom['id']) {
		const membership = await this.chatRoomMembershipsRepository.findOneByOrFail({ roomId, userId });
		await this.chatRoomMembershipsRepository.delete(membership.id);
		await this.globalEventService.publishInternalEvent('chatRoomMemberLeft', { roomId, userId });
		await this.clearUnreadMarker(userId, `newRoomChatMessageExists:${userId}:${roomId}`, `room:${roomId}`);
	}

	@bindThis
	public async muteRoom(userId: MiUser['id'], roomId: MiChatRoom['id'], mute: boolean) {
		const membership = await this.chatRoomMembershipsRepository.findOneByOrFail({ roomId, userId });
		await this.chatRoomMembershipsRepository.update(membership.id, { isMuted: mute });
	}

	@bindThis
	public async updateRoom(room: MiChatRoom, params: { name?: string; description?: string }): Promise<MiChatRoom> {
		return this.chatRoomsRepository.createQueryBuilder().update().set(params).where('id = :id', { id: room.id }).returning('*').execute().then(r => r.raw[0]);
	}

	@bindThis public getRoomMembershipsWithPagination(roomId: MiChatRoom['id'], limit: number, sinceId?: MiChatRoomMembership['id'] | null, untilId?: MiChatRoomMembership['id'] | null) { return this.paginate(this.chatRoomMembershipsRepository.createQueryBuilder('membership').andWhere('membership.roomId = :roomId', { roomId }), limit, sinceId, untilId); }

	@bindThis
	public async searchMessages(meId: MiUser['id'], query: string, limit: number, params: { userId?: MiUser['id'] | null; roomId?: MiChatRoom['id'] | null }) {
		const q = this.chatMessagesRepository.createQueryBuilder('message');
		if (params.userId) {
			this.apply1on1Where(q, meId, params.userId);
		} else if (params.roomId) {
			q.where('message.toRoomId = :roomId', { roomId: params.roomId });
		} else {
			const membershipsQuery = this.chatRoomMembershipsRepository.createQueryBuilder('membership').select('membership.roomId').where('membership.userId = :meId', { meId });
			const ownedRoomsQuery = this.chatRoomsRepository.createQueryBuilder('room').select('room.id').where('room.ownerId = :meId', { meId });
			q.andWhere(new Brackets(qb => qb
				.where('message.fromUserId = :meId')
				.orWhere('message.toUserId = :meId')
				.orWhere(`message.toRoomId IN (${membershipsQuery.getQuery()})`)
				.orWhere(`message.toRoomId IN (${ownedRoomsQuery.getQuery()})`)));
			q.setParameters(membershipsQuery.getParameters());
			q.setParameters(ownedRoomsQuery.getParameters());
		}
		return await q.andWhere('LOWER(message.text) LIKE :q', { q: `%${sqlLikeEscape(query.toLowerCase())}%` })
			.leftJoinAndSelect('message.file', 'file')
			.leftJoinAndSelect('message.fromUser', 'fromUser')
			.leftJoinAndSelect('message.toUser', 'toUser')
			.leftJoinAndSelect('message.toRoom', 'toRoom')
			.leftJoinAndSelect('toRoom.owner', 'toRoomOwner')
			.orderBy('message.id', 'DESC')
			.limit(limit)
			.getMany();
	}

	private async parseChatReaction(reaction_: string, verifyLocalEmoji: boolean): Promise<string> {
		const custom = reaction_.match(isCustomEmojiRegexp);
		if (custom == null) return normalizeEmojiString(reaction_);
		if (verifyLocalEmoji && (await this.customEmojiService.localEmojisCache.fetch()).get(custom[1]) == null) {
			throw new Error('no such emoji');
		}
		return `:${custom[1]}:`;
	}

	private async publishReactionEvent(room: MiChatRoom | null, message: MiChatMessage, userId: MiUser['id'], type: 'react' | 'unreact', reaction: string): Promise<void> {
		if (room) {
			this.globalEventService.publishChatRoomStream(room.id, type, { messageId: message.id, user: await this.userEntityService.pack(userId), reaction });
		} else {
			this.globalEventService.publishChatUserStream(message.fromUserId, message.toUserId!, type, { messageId: message.id, reaction });
			this.globalEventService.publishChatUserStream(message.toUserId!, message.fromUserId, type, { messageId: message.id, reaction });
		}
	}

	@bindThis
	public async react(messageId: MiChatMessage['id'], userId: MiUser['id'], reaction_: string) {
		const reaction = await this.parseChatReaction(reaction_, true);
		const message = await this.chatMessagesRepository.findOneBy({ id: messageId });
		if (message == null) throw new ChatMessageAccessError('no such message');
		if (message.fromUserId === userId) throw new ChatMessageAccessError('cannot react to own message');
		if (message.toRoomId === null && message.toUserId !== userId) throw new ChatMessageAccessError('cannot react to others message');

		const room = message.toRoomId ? await this.chatRoomsRepository.findOneByOrFail({ id: message.toRoomId }) : null;
		if (room && !(await this.isRoomMember(room, userId))) throw new ChatMessageAccessError('cannot react to others message');
		if (message.reactions.length >= MAX_REACTIONS_PER_MESSAGE) throw new Error('too many reactions');

		await this.chatMessagesRepository.createQueryBuilder().update()
			.set({ reactions: () => 'array_append("reactions", :pair)' })
			.where('id = :id', { id: message.id })
			.setParameter('pair', `${userId}/${reaction}`)
			.execute();
		await this.publishReactionEvent(room, message, userId, 'react', reaction);
	}

	@bindThis
	public async unreact(messageId: MiChatMessage['id'], userId: MiUser['id'], reaction_: string) {
		const reaction = await this.parseChatReaction(reaction_, false);
		const message = await this.chatMessagesRepository.findOneBy({ id: messageId });
		if (message == null) throw new ChatMessageAccessError('no such message');

		const room = message.toRoomId ? await this.chatRoomsRepository.findOneByOrFail({ id: message.toRoomId }) : null;
		if (room ? !(await this.isRoomMember(room, userId)) : (message.fromUserId !== userId && message.toUserId !== userId)) {
			throw new ChatMessageAccessError('cannot unreact to others message');
		}

		await this.chatMessagesRepository.createQueryBuilder().update()
			.set({ reactions: () => 'array_remove("reactions", :pair)' })
			.where('id = :id', { id: message.id })
			.setParameter('pair', `${userId}/${reaction}`)
			.execute();
		await this.publishReactionEvent(room, message, userId, 'unreact', reaction);
	}

	@bindThis public getMyMemberships(userId: MiUser['id'], limit: number, sinceId?: MiChatRoomMembership['id'] | null, untilId?: MiChatRoomMembership['id'] | null) { return this.paginate(this.chatRoomMembershipsRepository.createQueryBuilder('membership').andWhere('membership.userId = :userId', { userId }), limit, sinceId, untilId); }
}
