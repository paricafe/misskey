/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { EventEmitter } from 'node:events';
import { setImmediate } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { describe, expect, test, vi } from 'vitest';
import Connection from './Connection.js';

async function setup(permissions: string[] | null, authenticated = true) {
	const readAllNotification = vi.fn().mockResolvedValue(undefined);
	const connection = new Connection({} as never, { readAllNotification } as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {
		user: authenticated ? { id: 'alice' } : null,
		token: permissions ? { id: 'token', permission: permissions } : null,
	} as never);
	const socket = Object.assign(new EventEmitter(), { readyState: WebSocket.OPEN as number, bufferedAmount: 0, send: vi.fn(), terminate: vi.fn() });
	await connection.listen(new EventEmitter(), socket as never);
	return { connection, socket, readAllNotification };
}

describe('streaming connection authorization', () => {
	test.each([
		{ permissions: ['read:account'], authenticated: true, expected: false },
		{ permissions: null, authenticated: false, expected: false },
		{ permissions: null, authenticated: true, expected: true },
		{ permissions: ['read:account', 'write:notifications'], authenticated: true, expected: true },
	])('marks notifications read only with write permission: $permissions / $authenticated', async ({ permissions, authenticated, expected }) => {
		const { connection, socket, readAllNotification } = await setup(permissions, authenticated);
		try {
			socket.emit('message', Buffer.from(JSON.stringify({ type: 'readNotification' })));
			await setImmediate();
			expect(readAllNotification).toHaveBeenCalledTimes(expected ? 1 : 0);
			expect(socket.terminate).not.toHaveBeenCalled();
		} finally {
			connection.dispose();
		}
	});

	test.each([
		{ authenticated: true, following: true, mentions: [], replyUserId: null, expected: true },
		{ authenticated: true, following: false, mentions: ['alice'], replyUserId: null, expected: true },
		{ authenticated: true, following: false, mentions: [], replyUserId: 'alice', expected: true },
		{ authenticated: true, following: false, mentions: ['bob'], replyUserId: 'bob', expected: false },
		{ authenticated: false, following: false, mentions: ['alice'], replyUserId: null, expected: false },
	])('filters followers-only note updates for %o', async ({ authenticated, following, mentions, replyUserId, expected }) => {
		const { connection, socket } = await setup(null, authenticated);
		try {
			if (following) connection.following.author = { withReplies: true };
			socket.emit('message', Buffer.from(JSON.stringify({ type: 'subNote', body: { id: 'note' } })));
			await setImmediate();
			connection.subscriber.emit('noteStream:note', {
				type: 'repliesCountChanged',
				body: { id: 'note', userId: 'author', visibility: 'followers', visibleUserIds: [], mentions, replyUserId, body: { delta: 1 } },
			});
			expect(socket.send).toHaveBeenCalledTimes(expected ? 1 : 0);
		} finally {
			connection.dispose();
		}
	});

	test('emits a deleted retraction frame when a viewable note narrows out of viewer visibility without leaking already-hidden notes', async () => {
		const { connection, socket } = await setup(null, true);
		try {
			socket.emit('message', Buffer.from(JSON.stringify({ type: 'subNote', body: { id: 'note' } })));
			await setImmediate();

			connection.subscriber.emit('noteStream:note', {
				type: 'updated',
				body: {
					id: 'note',
					userId: 'author',
					visibility: 'followers',
					previousVisibility: 'followers',
					visibleUserIds: [],
					mentions: [],
					replyUserId: null,
					body: { updatedAt: '2026-04-20T00:00:00.000Z', text: 'secret', cw: null, visibility: 'followers' },
				},
			});
			await setImmediate();
			expect(socket.send).not.toHaveBeenCalled();

			connection.subscriber.emit('noteStream:note', {
				type: 'updated',
				body: {
					id: 'note',
					userId: 'author',
					visibility: 'followers',
					previousVisibility: 'public',
					visibleUserIds: [],
					mentions: [],
					replyUserId: null,
					body: { updatedAt: '2026-04-20T00:01:00.000Z', text: 'secret', cw: null, visibility: 'followers' },
				},
			});
			await setImmediate();
			expect(socket.send).toHaveBeenCalledOnce();
			const payload = JSON.parse(socket.send.mock.calls[0][0] as string);
			expect(payload).toMatchObject({
				type: 'noteUpdated',
				body: {
					id: 'note',
					type: 'deleted',
				},
			});
		} finally {
			connection.dispose();
		}
	});

	test('handles notification storage failure without an unhandled rejection', async () => {
		const { connection, socket, readAllNotification } = await setup(null);
		try {
			readAllNotification.mockRejectedValue(new Error('redis unavailable'));
			socket.emit('message', Buffer.from(JSON.stringify({ type: 'readNotification' })));
			await setImmediate();
			expect(socket.terminate).toHaveBeenCalledOnce();
		} finally {
			connection.dispose();
		}
	});

	test('drops an event that finishes packing after the socket was revoked', async () => {
		const { connection, socket } = await setup(null);
		try {
			const pending = Promise.resolve().then(() => connection.sendMessageToWs('channel', { id: 'a', type: 'note', body: { text: 'private' } }));
			socket.readyState = WebSocket.CLOSING;
			await pending;
			expect(socket.send).not.toHaveBeenCalled();
		} finally {
			connection.dispose();
		}
	});
});

describe('streaming connection heartbeat ping/pong', () => {
	test("replies with 'pong' to 'ping' and does not terminate", async () => {
		const { connection, socket } = await setup(null, false);
		try {
			socket.emit('message', Buffer.from('ping'));
			await setImmediate();
			expect(socket.send).toHaveBeenCalledWith('pong');
			expect(socket.terminate).not.toHaveBeenCalled();
		} finally {
			connection.dispose();
		}
	});

	test("ignores legacy 'h' heartbeat without replying or terminating", async () => {
		const { connection, socket } = await setup(null, false);
		try {
			socket.emit('message', Buffer.from('h'));
			await setImmediate();
			expect(socket.send).not.toHaveBeenCalled();
			expect(socket.terminate).not.toHaveBeenCalled();
		} finally {
			connection.dispose();
		}
	});

	test("does not reply to 'ping' when socket is not OPEN", async () => {
		const { connection, socket } = await setup(null, false);
		try {
			socket.readyState = WebSocket.CLOSING;
			socket.emit('message', Buffer.from('ping'));
			await setImmediate();
			expect(socket.send).not.toHaveBeenCalled();
		} finally {
			connection.dispose();
		}
	});
});

describe('Connection userMutedInstances Set reuse', () => {
	test('reuses the Set reference when mutedInstances is unchanged and updates it on changes', async () => {
		let currentMuted = ['a.example', 'b.example'];
		const connection = Object.create(Connection.prototype) as Connection;
		Object.assign(connection, {
			user: { id: 'u1' },
			cacheService: {
				userProfileCache: { fetch: vi.fn(async () => ({ mutedInstances: currentMuted })) },
				userFollowingsCache: { fetch: vi.fn().mockResolvedValue({}) },
				userMutingsCache: { fetch: vi.fn().mockResolvedValue(new Set()) },
				userBlockedCache: { fetch: vi.fn().mockResolvedValue(new Set()) },
				renoteMutingsCache: { fetch: vi.fn().mockResolvedValue(new Set()) },
			},
			channelFollowingService: {
				userFollowingChannelsCache: { fetch: vi.fn().mockResolvedValue(new Set()) },
			},
			channelMutingService: {
				mutingChannelsCache: { fetch: vi.fn().mockResolvedValue(new Set()) },
			},
		});

		await connection.fetch();
		const firstSet = connection.userMutedInstances;
		expect([...firstSet]).toEqual(['a.example', 'b.example']);

		await connection.fetch();
		expect(connection.userMutedInstances).toBe(firstSet);

		currentMuted = ['a.example', 'b.example'];
		await connection.fetch();
		expect(connection.userMutedInstances).toBe(firstSet);

		currentMuted = ['a.example', 'c.example'];
		await connection.fetch();
		expect(connection.userMutedInstances).not.toBe(firstSet);
		expect([...connection.userMutedInstances]).toEqual(['a.example', 'c.example']);
	});

	test('immediately suppresses subscribed note stream events on blockingCreated without waiting for periodic refresh', async () => {
		const { connection, socket } = await setup(null, true);
		try {
			connection.following.author = { withReplies: true };
			socket.emit('message', Buffer.from(JSON.stringify({ type: 'subNote', body: { id: 'note-b' } })));
			await setImmediate();

			connection.subscriber.emit('blocking:alice', {
				type: 'blockingCreated',
				body: { blockerId: 'author', blockeeId: 'alice' },
			});
			connection.subscriber.emit('noteStream:note-b', {
				type: 'updated',
				body: {
					id: 'note-b',
					userId: 'author',
					visibility: 'followers',
					visibleUserIds: [],
					mentions: [],
					replyUserId: null,
					body: { updatedAt: '2026-04-20T00:02:00.000Z', text: 'blocked edit', cw: null, visibility: 'followers' },
				},
			});
			await setImmediate();
			expect(socket.send).not.toHaveBeenCalled();

			connection.subscriber.emit('blocking:alice', {
				type: 'blockingDeleted',
				body: { blockerId: 'author', blockeeId: 'alice' },
			});
			connection.subscriber.emit('noteStream:note-b', {
				type: 'updated',
				body: {
					id: 'note-b',
					userId: 'author',
					visibility: 'public',
					visibleUserIds: [],
					mentions: [],
					replyUserId: null,
					body: { updatedAt: '2026-04-20T00:03:00.000Z', text: 'unblocked public edit', cw: null, visibility: 'public' },
				},
			});
			await setImmediate();
			expect(socket.send).toHaveBeenCalledOnce();
		} finally {
			connection.dispose();
		}
	});
});
