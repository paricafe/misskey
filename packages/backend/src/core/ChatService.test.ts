/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { logManager } from '@/logging/logging-runtime.js';
import type { MiChatRoom } from '@/models/chat-game-models.js';
import { ChatService } from './ChatService.js';

function createService() {
	const sets = new Map<string, Set<string>>();
	const sadd = (key: string, member: string) => {
		const members = sets.get(key) ?? new Set<string>();
		sets.set(key, members.add(member));
	};
	const isMember = (key: string, member: string) => Number(sets.get(key)?.has(member) ?? false);
	const expire = vi.fn();

	function batch() {
		const commands: (() => unknown)[] = [];
		return {
			sadd(key: string, member: string) { commands.push(() => sadd(key, member)); return this; },
			srem(key: string, member: string) { commands.push(() => Number(sets.get(key)?.delete(member) ?? false)); return this; },
			sismember(key: string, member: string) { commands.push(() => isMember(key, member)); return this; },
			scard(key: string) { commands.push(() => sets.get(key)?.size ?? 0); return this; },
			expire(key: string, seconds: number) { commands.push(() => expire(key, seconds)); return this; },
			del(...keys: string[]) { commands.push(() => keys.forEach(key => sets.delete(key))); return this; },
			exec: vi.fn(async () => commands.map(run => [null, run()])),
		};
	}

	const redisClient = {
		sadd,
		sismember: vi.fn(async (key: string, member: string) => isMember(key, member)),
		smembers: vi.fn(async (key: string) => [...(sets.get(key) ?? [])]),
		scard: (key: string) => sets.get(key)?.size ?? 0,
		smismember: vi.fn(async (key: string, members: string[]) => members.map(member => isMember(key, member))),
		del: vi.fn(async (...keys: string[]) => { for (const key of keys) sets.delete(key); }),
		pipeline: vi.fn(batch),
		multi: vi.fn(batch),
	};
	const publishMainStream = vi.fn();
	const publishChatRoomStream = vi.fn();
	const pushNotification = vi.fn();
	const packMessageDetailed = vi.fn(async ({ id }: { id: string }) => ({ id }));
	let seq = 0;
	const service = Object.create(ChatService.prototype) as ChatService;
	Object.assign(service, {
		redisClient,
		idService: { gen: () => `m${++seq}` },
		chatRoomMembershipsRepository: {
			findBy: async () => [{ userId: 'alice' }, { userId: 'bob' }, { userId: 'muted', isMuted: true }],
		},
		chatMessagesRepository: { insertOne: async (message: unknown) => message },
		chatEntityService: { packMessageLiteForRoom: async (msg: unknown) => msg, packMessageDetailed },
		globalEventService: { publishChatRoomStream, publishMainStream },
		pushNotificationService: { pushNotification },
	});
	const send = (id = 'chat') => service.createMessageToRoom({ id: 'owner', host: null }, { id, ownerId: 'owner' } as MiChatRoom, { text: 'hello' });
	return { service, send, sets, redisClient, expire, publishChatRoomStream, publishMainStream, pushNotification, packMessageDetailed };
}

describe('ChatService unread state', () => {
	afterEach(() => { vi.useRealTimers(); });

	test('separates chat unread from direct message unread and clears each without touching another account', async () => {
		const { service, redisClient, sets, publishMainStream } = createService();
		sets.set('newChatMessagesExists:alice', new Set(['user:bob', 'room:chat', 'invite:other']));
		sets.set('newChatMessagesExists:bob', new Set(['user:alice']));
		await service.markDirectMessageUnread('alice', 'fed:bob', 'n1');
		await service.markDirectMessageUnread('alice', 'fedGroup:alice,bob,carol', 'n2');
		expect(sets.get('newChatMessagesExists:alice')?.size).toBe(3);
		expect(sets.get('newDirectMessagesExists:alice')?.size).toBe(2);
		expect(await service.getUserReadStateMap('alice', [])).toEqual({});
		expect(redisClient.smismember).not.toHaveBeenCalled();
		expect(await service.getUserReadStateMap('alice', ['bob', 'chat'])).toEqual({ bob: false, chat: true });
		expect(await service.getRoomReadStateMap('alice', ['chat', 'bob'])).toEqual({ chat: false, bob: true });
		await service.readAllChatMessages('alice');
		expect(redisClient.del).toHaveBeenCalledTimes(1);
		expect(await service.getUserReadStateMap('alice', ['bob'])).toEqual({ bob: true });
		expect(await service.getRoomReadStateMap('alice', ['chat'])).toEqual({ chat: true });
		expect(await service.hasUnreadMessages('alice')).toBe(false);
		expect(await service.hasUnreadDirectMessages('alice')).toBe(true);
		expect(await service.hasUnreadMessages('bob')).toBe(true);
		expect(publishMainStream.mock.calls).toEqual([['alice', 'readAllChatMessages']]);

		publishMainStream.mockClear();
		await service.readAllChatMessages('alice', true);
		expect(await service.hasUnreadDirectMessages('alice')).toBe(false);
		expect(publishMainStream.mock.calls).toEqual([
			['alice', 'readAllChatMessages'],
			['alice', 'readAllDirectMessages'],
		]);
	});

	test.each(['room', 'all'])('does not revive a delayed notification after reading %s and receiving another message', async scope => {
		vi.useFakeTimers();
		const { service, send, expire, publishMainStream, pushNotification, sets } = createService();
		await send();
		expect(expire).toHaveBeenCalledWith('pendingChatNotifications:alice', 60);
		expect(await service.hasUnreadMessages('muted')).toBe(false);
		expect(await service.hasUnreadMessages('owner')).toBe(false);
		await vi.advanceTimersByTimeAsync(1000);
		if (scope === 'room') await service.readRoomChatMessage('alice', 'chat');
		else await service.readAllChatMessages('alice');
		expect(publishMainStream.mock.calls).toEqual([['alice', 'readAllChatMessages']]);
		publishMainStream.mockClear();
		await send();
		await vi.advanceTimersByTimeAsync(2000);
		expect(publishMainStream.mock.calls).toEqual([['bob', 'newChatMessage', { id: 'm1' }]]);
		expect(await service.getRoomReadStateMap('alice', ['chat'])).toEqual({ chat: false });
		await vi.advanceTimersByTimeAsync(1000);
		expect(publishMainStream.mock.calls.slice(1)).toEqual([
			['alice', 'newChatMessage', { id: 'm2' }],
			['bob', 'newChatMessage', { id: 'm2' }],
		]);
		expect(pushNotification.mock.calls).toEqual(publishMainStream.mock.calls);
		expect(sets.get('pendingChatNotifications:alice')?.size).toBe(0);
	});

	test.each(['room', 'all'])('honors reading %s during packing', async scope => {
		vi.useFakeTimers();
		const { service, send, packMessageDetailed, publishMainStream, pushNotification } = createService();
		await send();
		await service.readRoomChatMessage('bob', 'chat');
		publishMainStream.mockClear();
		packMessageDetailed.mockImplementationOnce(async message => {
			if (scope === 'room') await service.readRoomChatMessage('alice', 'chat');
			else await service.readAllChatMessages('alice');
			return message;
		});
		await vi.advanceTimersByTimeAsync(3000);
		expect(packMessageDetailed).toHaveBeenCalledOnce();
		expect(publishMainStream.mock.calls).toEqual([['alice', 'readAllChatMessages']]);
		expect(pushNotification).not.toHaveBeenCalled();
	});

	test('reading one room cancels all its pending messages without affecting another room or reader', async () => {
		vi.useFakeTimers();
		const { service, send, publishMainStream, pushNotification } = createService();
		await send();
		await send();
		await send('other');
		await service.readRoomChatMessage('alice', 'chat');
		await vi.advanceTimersByTimeAsync(3000);
		expect(await service.getRoomReadStateMap('alice', ['chat', 'other'])).toEqual({ chat: true, other: false });
		expect(publishMainStream.mock.calls.filter(([id]) => id === 'alice')).toEqual([['alice', 'newChatMessage', { id: 'm3' }]]);
		expect(publishMainStream.mock.calls.filter(([id]) => id === 'bob')).toHaveLength(3);
		expect(pushNotification.mock.calls).toEqual(publishMainStream.mock.calls);
	});

	test('propagates Redis failures instead of treating a failed read as success', async () => {
		const { service, redisClient } = createService();
		const error = new Error('unavailable');
		redisClient.del.mockRejectedValueOnce(error);
		await expect(service.readAllChatMessages('alice')).rejects.toBe(error);
		redisClient.smismember.mockRejectedValueOnce(error);
		await expect(service.getRoomReadStateMap('alice', ['chat'])).rejects.toBe(error);
		const batch = redisClient.multi();
		batch.exec.mockResolvedValueOnce([[error, null]]);
		redisClient.multi.mockReturnValueOnce(batch);
		await expect(service.readRoomChatMessage('alice', 'chat')).rejects.toBe(error);
	});

	test('reports post-commit failures without rejecting a persisted message or dropping its live stream', async () => {
		vi.useFakeTimers();
		const { redisClient, send, publishChatRoomStream, packMessageDetailed } = createService();
		const log = vi.spyOn(logManager, 'write').mockImplementation(() => {});
		const error = new Error('unavailable');
		const tx = redisClient.multi();
		tx.exec.mockResolvedValueOnce([[error, null]]);
		redisClient.multi.mockReturnValueOnce(tx);
		await expect(send()).resolves.toMatchObject({ id: 'm1' });
		expect(publishChatRoomStream).toHaveBeenCalledWith('chat', 'message', expect.objectContaining({ id: 'm1' }));
		expect(log).toHaveBeenCalledWith(expect.objectContaining({ level: 'error', error }));
		log.mockClear();
		packMessageDetailed.mockRejectedValueOnce(error);
		await send();
		await vi.advanceTimersByTimeAsync(3000);
		expect(log).toHaveBeenCalledWith(expect.objectContaining({ level: 'error', error }));
	});

	test('reconciles stale unread markers separately for chat and direct messages (migrating legacy fed entries out of chat)', async () => {
		const { service, sets } = createService();
		sets.set('newChatMessagesExists:alice', new Set([
			'user:mutedUser',
			'user:blockedUser',
			'user:deletedUser',
			'user:activeUser',
			'room:deletedRoom',
			'room:emptyRoom',
			'room:activeRoom',
			'invite:staleInvite',
			'invite:activeInvite',
			'fed:legacyActiveFed',
			'fed:legacyStaleFed',
			'legacy-corrupt-entry',
		]));
		sets.set('newDirectMessagesExists:alice', new Set([
			'fed:mutedUser',
			'fed:deletedFedUser',
			'fed:activeFedUser',
			'fedGroup:alice,bob,carol',
			'fedGroup:alice,dave,erin',
			'legacy-corrupt-entry',
		]));

		const makeQueryBuilder = (rawRows: unknown[], oneResult: unknown = null) => {
			const qb = {
				select: vi.fn().mockReturnThis(),
				where: vi.fn().mockReturnThis(),
				andWhere: vi.fn().mockReturnThis(),
				limit: vi.fn().mockReturnThis(),
				getRawMany: vi.fn(async () => rawRows),
				getOne: vi.fn(async () => oneResult),
			};
			return qb;
		};

		const chatMsgQbCalls: unknown[][] = [
			[{ fromUserId: 'activeUser' }],
			[{ toRoomId: 'activeRoom' }],
		];
		const noteQbQueue = [
			makeQueryBuilder([{ userId: 'activeFedUser' }, { userId: 'legacyActiveFed' }]),
			makeQueryBuilder([], { id: 'dm-group-note' }),
			makeQueryBuilder([], null),
		];

		Object.assign(service, {
			roleService: { getUserPolicies: vi.fn(async () => ({ chatAvailability: 'available' })) },
			cacheService: {
				userMutingsCache: { fetch: vi.fn(async () => new Set(['mutedUser'])) },
				userBlockingCache: { fetch: vi.fn(async () => new Set(['blockedUser'])) },
			},
			queryService: { generateMutedNoteThreadQuery: vi.fn() },
			chatMessagesRepository: {
				createQueryBuilder: vi.fn(() => makeQueryBuilder(chatMsgQbCalls.shift() ?? [])),
			},
			chatRoomMembershipsRepository: {
				find: vi.fn(async () => [{ roomId: 'emptyRoom' }, { roomId: 'activeRoom' }]),
			},
			chatRoomsRepository: {
				find: vi.fn(async () => []),
			},
			chatRoomInvitationsRepository: {
				find: vi.fn(async () => [{ roomId: 'activeInvite' }]),
			},
			notesRepository: {
				createQueryBuilder: vi.fn(() => noteQbQueue.shift() ?? makeQueryBuilder([])),
			},
		});

		expect(await service.hasUnreadMessages('alice')).toBe(true);
		expect([...(sets.get('newChatMessagesExists:alice') ?? [])].sort()).toEqual([
			'invite:activeInvite',
			'room:activeRoom',
			'user:activeUser',
		]);
		expect(await service.hasUnreadDirectMessages('alice')).toBe(true);
		expect([...(sets.get('newDirectMessagesExists:alice') ?? [])].sort()).toEqual([
			'fed:activeFedUser',
			'fed:legacyActiveFed',
			'fedGroup:alice,bob,carol',
		]);
	});

	test('migrates legacy-only direct message unread entries idempotently and supports reading directly after upgrade', async () => {
		const { service, sets, publishMainStream } = createService();
		sets.set('newChatMessagesExists:alice', new Set(['fed:bob', 'fedGroup:alice,bob,carol']));

		const [hasChat, hasDirect] = await Promise.all([
			service.hasUnreadMessages('alice'),
			service.hasUnreadDirectMessages('alice'),
		]);
		expect(hasChat).toBe(false);
		expect(hasDirect).toBe(true);
		expect(sets.get('newChatMessagesExists:alice')?.size).toBe(0);
		expect([...(sets.get('newDirectMessagesExists:alice') ?? [])].sort()).toEqual([
			'fed:bob',
			'fedGroup:alice,bob,carol',
		]);

		// Reading a legacy-only unread marker directly before any hasUnread check also migrates and emits readAllDirectMessages
		sets.clear();
		sets.set('newChatMessagesExists:alice', new Set(['fed:bob']));
		publishMainStream.mockClear();
		await service.readDirectMessage('alice', 'fed:bob');
		expect(sets.get('newChatMessagesExists:alice')?.size ?? 0).toBe(0);
		expect(sets.get('newDirectMessagesExists:alice')?.size ?? 0).toBe(0);
		expect(publishMainStream).toHaveBeenCalledWith('alice', 'readAllDirectMessages');

		// Calling readAllChatMessages(false) as the very first action after upgrade migrates legacy DM entries instead of deleting them
		sets.clear();
		sets.set('newChatMessagesExists:alice', new Set(['user:carol', 'fed:bob', 'fedGroup:alice,bob,carol']));
		publishMainStream.mockClear();
		await service.readAllChatMessages('alice', false);
		expect(sets.get('newChatMessagesExists:alice')?.size ?? 0).toBe(0);
		expect([...(sets.get('newDirectMessagesExists:alice') ?? [])].sort()).toEqual([
			'fed:bob',
			'fedGroup:alice,bob,carol',
		]);
		expect(publishMainStream.mock.calls).toEqual([['alice', 'readAllChatMessages']]);
	});

	test('clears local chat unread markers when chatAvailability is unavailable while preserving valid federated DM unread separately', async () => {
		const { service, sets } = createService();
		sets.set('newChatMessagesExists:alice', new Set(['user:bob', 'room:r1', 'invite:r2']));
		sets.set('newDirectMessagesExists:alice', new Set(['fed:remote']));
		Object.assign(service, {
			roleService: { getUserPolicies: vi.fn(async () => ({ chatAvailability: 'unavailable' })) },
			cacheService: {
				userMutingsCache: { fetch: vi.fn(async () => new Set<string>()) },
				userBlockingCache: { fetch: vi.fn(async () => new Set<string>()) },
			},
			queryService: { generateMutedNoteThreadQuery: vi.fn() },
			notesRepository: {
				createQueryBuilder: vi.fn(() => ({
					select: vi.fn().mockReturnThis(),
					where: vi.fn().mockReturnThis(),
					andWhere: vi.fn().mockReturnThis(),
					getRawMany: vi.fn(async () => [{ userId: 'remote' }]),
				})),
			},
		});

		expect(await service.hasUnreadMessages('alice')).toBe(false);
		expect(sets.get('newChatMessagesExists:alice')?.size).toBe(0);
		expect(await service.hasUnreadDirectMessages('alice')).toBe(true);
		expect([...(sets.get('newDirectMessagesExists:alice') ?? [])]).toEqual(['fed:remote']);
	});

	test('clears relationship and invitation unread markers and notifies when each bucket is cleared', async () => {
		const { service, sets, publishMainStream } = createService();
		sets.set('newChatMessagesExists:alice', new Set(['user:bob', 'invite:r1']));
		sets.set('newDirectMessagesExists:alice', new Set(['fed:bob']));

		await service.clearUserRelationshipUnread('alice', 'bob');
		expect([...(sets.get('newChatMessagesExists:alice') ?? [])]).toEqual(['invite:r1']);
		expect(sets.get('newDirectMessagesExists:alice')?.size).toBe(0);
		expect(publishMainStream).toHaveBeenCalledWith('alice', 'readAllDirectMessages');
		expect(publishMainStream).not.toHaveBeenCalledWith('alice', 'readAllChatMessages');

		await service.clearRoomInvitationUnread('alice', ['r1']);
		expect(sets.get('newChatMessagesExists:alice')?.size).toBe(0);
		expect(publishMainStream).toHaveBeenCalledWith('alice', 'readAllChatMessages');
	});

	test('reconciles deleted direct message unread when no remaining visible note exists in that conversation', async () => {
		const { service, sets, publishMainStream } = createService();
		sets.set('newDirectMessagesExists:alice', new Set(['fed:bob']));
		Object.assign(service, {
			queryService: { generateMutedNoteThreadQuery: vi.fn() },
			notesRepository: {
				createQueryBuilder: vi.fn(() => ({
					select: vi.fn().mockReturnThis(),
					where: vi.fn().mockReturnThis(),
					andWhere: vi.fn().mockReturnThis(),
					limit: vi.fn().mockReturnThis(),
					getOne: vi.fn(async () => null),
				})),
			},
		});

		await service.reconcileDeletedDirectMessage({
			id: 'n1',
			userId: 'bob',
			visibility: 'specified',
			visibleUserIds: ['alice'],
			channelId: null,
		});
		expect(sets.get('newDirectMessagesExists:alice')?.size).toBe(0);
		expect(publishMainStream).toHaveBeenCalledWith('alice', 'readAllDirectMessages');
	});

	test('getUnreadFlags reads each unread Redis set once and migrates legacy direct entries without extra smembers calls', async () => {
		const { service, sets, redisClient } = createService();
		sets.set('newChatMessagesExists:alice', new Set(['room:chat', 'fed:bob']));
		sets.set('newDirectMessagesExists:alice', new Set());

		const flags = await service.getUnreadFlags('alice');
		expect(flags).toEqual({
			hasUnreadChatMessages: true,
			hasUnreadDirectMessages: true,
		});
		expect(redisClient.smembers).toHaveBeenCalledTimes(2);
		expect([...(sets.get('newChatMessagesExists:alice') ?? [])]).toEqual(['room:chat']);
		expect([...(sets.get('newDirectMessagesExists:alice') ?? [])]).toEqual(['fed:bob']);
	});
});
