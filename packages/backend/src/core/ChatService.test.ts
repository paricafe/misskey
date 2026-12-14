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
			expire(key: string, seconds: number) { commands.push(() => expire(key, seconds)); return this; },
			del(...keys: string[]) { commands.push(() => keys.forEach(key => sets.delete(key))); return this; },
			exec: vi.fn(async () => commands.map(run => [null, run()])),
		};
	}

	const redisClient = {
		sadd,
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

	test('uses the account set for both history types and clears all notification kinds without touching another account', async () => {
		const { service, redisClient, sets } = createService();
		sets.set('newChatMessagesExists:alice', new Set(['user:bob', 'room:chat', 'invite:other']));
		sets.set('newChatMessagesExists:bob', new Set(['user:alice']));
		await service.markDirectMessageUnread('alice', 'fed:bob', 'n1');
		await service.markDirectMessageUnread('alice', 'fedGroup:alice,bob,carol', 'n2');
		expect(sets.get('newChatMessagesExists:alice')?.size).toBe(5);
		expect(await service.getUserReadStateMap('alice', [])).toEqual({});
		expect(redisClient.smismember).not.toHaveBeenCalled();
		expect(await service.getUserReadStateMap('alice', ['bob', 'chat'])).toEqual({ bob: false, chat: true });
		expect(await service.getRoomReadStateMap('alice', ['chat', 'bob'])).toEqual({ chat: false, bob: true });
		await service.readAllChatMessages('alice');
		expect(redisClient.del).toHaveBeenCalledTimes(1);
		expect(await service.getUserReadStateMap('alice', ['bob'])).toEqual({ bob: true });
		expect(await service.getRoomReadStateMap('alice', ['chat'])).toEqual({ chat: true });
		expect(await service.hasUnreadMessages('alice')).toBe(false);
		expect(await service.hasUnreadMessages('bob')).toBe(true);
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
		packMessageDetailed.mockImplementationOnce(async message => {
			if (scope === 'room') await service.readRoomChatMessage('alice', 'chat');
			else await service.readAllChatMessages('alice');
			return message;
		});
		await vi.advanceTimersByTimeAsync(3000);
		expect(packMessageDetailed).toHaveBeenCalledOnce();
		expect(publishMainStream).not.toHaveBeenCalled();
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
});
