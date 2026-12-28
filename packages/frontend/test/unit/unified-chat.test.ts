/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { misskeyApi } from '@/utility/misskey-api.js';
import {
	beginFederatedDmReadAll,
	fetchUnifiedChatHistory,
	getDirectMessageOtherIds,
	handleReadAllDirectMessagesEvent,
	isFederatedDmRead,
	markAllFederatedDmRead,
	markFederatedDmRead,
	markFederatedDmUnread,
	noteToUnifiedMessage,
} from '@/utility/unified-chat.js';

vi.mock('@/utility/misskey-api.js', () => ({ misskeyApi: vi.fn() }));

const makeUser = (id: string) => ({
	id,
	username: id,
	name: id,
	host: null,
	avatarUrl: '',
	avatarBlurhash: null,
	avatarDecorations: [],
	isBot: false,
	isCat: false,
	emojis: {},
	onlineStatus: 'unknown',
	badgeRoles: [],
}) as never;

describe('fetchUnifiedChatHistory', () => {
	const me = makeUser('me');
	const api = vi.mocked(misskeyApi);
	const users = [{ id: 'a', fromUserId: 'bob', fromUser: makeUser('bob'), toUserId: 'me', isRead: true, createdAt: '2026-01-01T00:00:00Z' }];
	const rooms = [{ id: 'b', fromUserId: 'bob', fromUser: makeUser('bob'), toRoomId: 'room', isRead: false, createdAt: '2026-01-02T00:00:00Z' }];
	const notes = [{
		id: 'c', userId: 'eve', user: makeUser('eve'), visibility: 'specified', visibleUserIds: ['me'],
		createdAt: '2026-01-03T00:00:00Z', text: 'hello', reactions: {}, files: [],
	}];

	test('merges all three sources with one request and preserves read states', async () => {
		api.mockReset().mockResolvedValueOnce({ users, rooms, notes } as never);
		expect(await fetchUnifiedChatHistory(me, true)).toMatchObject([
			{ key: 'user:eve' },
			{ key: 'room:room', isRead: false },
			{ key: 'user:bob', isRead: true },
		]);
		expect(api).toHaveBeenCalledExactlyOnceWith('chat/history-combined', { limit: 50 });
	});

	test('keeps successful sources on partial failure and only reads notes when local chat is disabled', async () => {
		api.mockReset().mockResolvedValueOnce({ users, rooms: null, notes } as never).mockResolvedValueOnce(notes as never);
		expect(await fetchUnifiedChatHistory(me, true)).toMatchObject([{ key: 'user:eve' }, { key: 'user:bob' }]);
		expect(await fetchUnifiedChatHistory(me, false)).toMatchObject([{ key: 'user:eve' }]);
		expect(api).toHaveBeenCalledTimes(2);
		expect(api).toHaveBeenLastCalledWith('notes/direct-messages', { history: true, limit: 50 });
	});

	test.each([{ status: 404, code: 'NO_SUCH_USER' }, { status: 429, code: 'RATE_LIMIT_EXCEEDED' }])('does not fan out on %j', async error => {
		api.mockReset().mockRejectedValueOnce(error);
		expect(await fetchUnifiedChatHistory(me, true)).toEqual([]);
		expect(api).toHaveBeenCalledOnce();
	});

	test('preserves direct notes if the token lacks permission to read local chat', async () => {
		api.mockReset().mockRejectedValueOnce({ status: 403, code: 'PERMISSION_DENIED' }).mockResolvedValueOnce(notes as never);
		expect(await fetchUnifiedChatHistory(me, true)).toMatchObject([{ key: 'user:eve' }]);
		expect(api.mock.calls.map(([name]) => name)).toEqual(['chat/history-combined', 'notes/direct-messages']);
	});

	test('uses legacy requests on old servers without reprobing each poll', async () => {
		api.mockReset().mockRejectedValueOnce({ status: 404, code: 'UNKNOWN_API_ENDPOINT' });
		for (let i = 0; i < 2; i++) {
			api.mockResolvedValueOnce(users as never).mockRejectedValueOnce(new Error()).mockResolvedValueOnce(notes as never);
			expect(await fetchUnifiedChatHistory(me, true)).toMatchObject([{ key: 'user:eve' }, { key: 'user:bob' }]);
		}
		expect(api.mock.calls.map(([name]) => name)).toEqual([
			'chat/history-combined',
			'chat/history', 'chat/history', 'notes/direct-messages',
			'chat/history', 'chat/history', 'notes/direct-messages',
		]);
	});
});

describe('noteToUnifiedMessage', () => {
	test('does not attribute peer reactions on group DMs to me', () => {
		const me = makeUser('me');
		const bob = makeUser('bob');
		const eve = makeUser('eve');
		const note = {
			id: 'group-dm-1',
			userId: 'me',
			user: me,
			createdAt: '2026-01-01T00:00:00.000Z',
			text: '@bob @eve hello',
			visibility: 'specified',
			visibleUserIds: ['bob', 'eve'],
			reactions: { '👍': 1, '🎉': 2 },
			myReaction: '🎉',
			files: [],
		} as never;

		const message = noteToUnifiedMessage(note, me, new Map([['bob', bob], ['eve', eve]]));
		const thumbsUp = message.reactions.filter(r => r.reaction === '👍');
		const party = message.reactions.filter(r => r.reaction === '🎉');

		expect(thumbsUp).toHaveLength(1);
		expect(thumbsUp[0].user.id).not.toBe('me');
		expect(party.some(r => r.user.id === 'me')).toBe(true);
		expect(party.some(r => r.user.id !== 'me')).toBe(true);
	});

	test('getDirectMessageOtherIds excludes channel-scoped specified notes', () => {
		expect(getDirectMessageOtherIds({
			visibility: 'specified',
			userId: 'bob',
			visibleUserIds: ['me'],
			channelId: 'ch-1',
		}, 'me')).toEqual([]);
		expect(getDirectMessageOtherIds({
			visibility: 'specified',
			userId: 'bob',
			visibleUserIds: ['me'],
			channelId: null,
		}, 'me')).toEqual(['bob']);
	});

	test('markFederatedDmRead and markAllFederatedDmRead clear shared Pakki federatedDmUnreadOverrides entries', () => {
		window.localStorage.setItem('federatedDmUnreadOverrides:me-sync', JSON.stringify({
			bob: { receivedAt: 2000, createdAt: 1500 },
			eve: { receivedAt: 4000, createdAt: 3500 },
		}));
		markFederatedDmRead('me-sync', 'bob', 1500);
		expect(JSON.parse(window.localStorage.getItem('federatedDmUnreadOverrides:me-sync') ?? '{}')).toEqual({
			eve: { receivedAt: 4000, createdAt: 3500 },
		});

		markAllFederatedDmRead('me-sync', 5000);
		expect(window.localStorage.getItem('federatedDmUnreadOverrides:me-sync')).toBeNull();
	});

	test('isFederatedDmRead honors delayed DM unread overrides and mid-flight read-all races', () => {
		const viewerId = 'me-classic-delayed';
		markAllFederatedDmRead(viewerId, 1000);
		expect(isFederatedDmRead(viewerId, 'remote-1', 900)).toBe(true);

		markFederatedDmUnread(viewerId, 'remote-1', 900, 1200);
		expect(isFederatedDmRead(viewerId, 'remote-1', 800)).toBe(true);
		expect(isFederatedDmRead(viewerId, 'remote-1', 900)).toBe(false);

		markFederatedDmRead(viewerId, 'remote-1', 900);
		expect(isFederatedDmRead(viewerId, 'remote-1', 900)).toBe(true);

		const tracker = beginFederatedDmReadAll(viewerId, 2000);
		markFederatedDmUnread(viewerId, 'remote-2', 1950, 2010);
		expect(tracker.finish(true, 2020).hasIncoming).toBe(true);
		expect(handleReadAllDirectMessagesEvent(viewerId, 2030)).toBe(false);
		expect(isFederatedDmRead(viewerId, 'remote-2', 1950)).toBe(false);
		expect(isFederatedDmRead(viewerId, 'remote-old', 1950)).toBe(true);

		expect(handleReadAllDirectMessagesEvent(viewerId, 2500)).toBe(true);
		expect(isFederatedDmRead(viewerId, 'remote-2', 1950)).toBe(true);
	});
});

describe('Classic chat room.form idempotency', () => {
	test('reuses Idempotency-Key across manual retries of a failed chat send and rotates on edit or after success', async () => {
		vi.doMock('@/i.js', () => ({
			$i: { id: 'me-chat', username: 'me', host: null, policies: { chatAvailability: 'available' } },
			ensureSignin: () => ({ id: 'me-chat', username: 'me', host: null, policies: { chatAvailability: 'available' } }),
		}));
		vi.doMock('@/os.js', () => ({ alert: vi.fn(), launchUploader: vi.fn() }));
		vi.doMock('@/preferences.js', () => ({ prefer: { s: { 'chat.sendOnEnter': true } } }));
		vi.doMock('@/utility/autocomplete.js', () => ({ Autocomplete: class { detach() {} } }));
		vi.doMock('@/utility/drive.js', () => ({ selectFile: vi.fn() }));
		vi.doMock('@/utility/emoji-picker.js', () => ({ emojiPicker: { show: vi.fn() } }));

		const { cleanup, fireEvent, render, waitFor } = await import('@testing-library/vue');
		const { misskeyApi } = await import('@/utility/misskey-api.js');
		const { default: RoomForm } = await import('@/pages/chat/room.form.vue');

		let attempt = 0;
		vi.mocked(misskeyApi).mockReset();
		vi.mocked(misskeyApi).mockImplementation(async (endpoint) => {
			if (endpoint !== 'chat/messages/create-to-user') return {} as never;
			attempt += 1;
			if (attempt === 1 || attempt === 3) {
				throw new Error('Request timed out');
			}
			return { id: `msg-${attempt}` } as never;
		});

		try {
			const peer = makeUser('peer-local');
			const view = render(RoomForm, {
				props: { user: peer },
				global: { stubs: { MkLoading: true } },
			});
			const textarea = view.container.querySelector('textarea')!;
			const sendBtn = view.container.querySelectorAll('footer button')[2] as HTMLButtonElement;

			await fireEvent.update(textarea, 'weak net dm');
			await fireEvent.click(sendBtn);
			await waitFor(() => expect(sendBtn.disabled).toBe(false));

			await fireEvent.click(sendBtn);
			await waitFor(() => expect(textarea.value).toBe(''));

			await fireEvent.update(textarea, 'weak net dm');
			await fireEvent.click(sendBtn);
			await waitFor(() => expect(sendBtn.disabled).toBe(false));

			await fireEvent.update(textarea, 'weak net dm edited');
			await fireEvent.click(sendBtn);
			await waitFor(() => expect(textarea.value).toBe(''));

			const calls = vi.mocked(misskeyApi).mock.calls.filter(([ep]) => ep === 'chat/messages/create-to-user');
			expect(calls).toHaveLength(4);
			const keys = calls.map((call) => (call[4] as { idempotencyKey?: string } | undefined)?.idempotencyKey);
			expect(keys[0]).toEqual(expect.any(String));
			expect(keys[1]).toBe(keys[0]);
			expect(keys[2]).toEqual(expect.any(String));
			expect(keys[2]).not.toBe(keys[0]);
			expect(keys[3]).toEqual(expect.any(String));
			expect(keys[3]).not.toBe(keys[2]);
		} finally {
			cleanup();
		}
	});

	test('freezes original replyId and Idempotency-Key when retrying a federated DM after an incoming peer message updates latestDirectNoteId', async () => {
		vi.doMock('@/i.js', () => ({
			$i: { id: 'me-chat', username: 'me', host: null, policies: { chatAvailability: 'available' } },
			ensureSignin: () => ({ id: 'me-chat', username: 'me', host: null, policies: { chatAvailability: 'available' } }),
		}));
		vi.doMock('@/os.js', () => ({ alert: vi.fn(), launchUploader: vi.fn() }));
		vi.doMock('@/preferences.js', () => ({ prefer: { s: { 'chat.sendOnEnter': true } } }));
		vi.doMock('@/utility/autocomplete.js', () => ({ Autocomplete: class { detach() {} } }));
		vi.doMock('@/utility/drive.js', () => ({ selectFile: vi.fn() }));
		vi.doMock('@/utility/emoji-picker.js', () => ({ emojiPicker: { show: vi.fn() } }));

		const { cleanup, fireEvent, render, waitFor } = await import('@testing-library/vue');
		const { misskeyApi } = await import('@/utility/misskey-api.js');
		const { default: RoomForm } = await import('@/pages/chat/room.form.vue');

		const remotePeer = { ...(makeUser('peer-remote') as Record<string, unknown>), username: 'bob', host: 'remote.example' } as never;
		let attempt = 0;
		vi.mocked(misskeyApi).mockReset();
		vi.mocked(misskeyApi).mockImplementation(async (endpoint, data) => {
			if (endpoint !== 'notes/create') return {} as never;
			attempt += 1;
			if (attempt === 1) {
				throw new Error('Request timed out');
			}
			return {
				createdNote: {
					id: 'dm-created-1',
					userId: 'me-chat',
					user: makeUser('me-chat'),
					createdAt: '2026-03-15T12:00:00.000Z',
					text: (data as { text?: string }).text ?? '',
					visibility: 'specified',
					visibleUserIds: ['peer-remote'],
					reactions: {},
					files: [],
				},
			} as never;
		});

		try {
			const view = render(RoomForm, {
				props: { user: remotePeer, latestDirectNoteId: 'peer-note-A' },
				global: { stubs: { MkLoading: true } },
			});
			const textarea = view.container.querySelector('textarea')!;
			const sendBtn = view.container.querySelectorAll('footer button')[2] as HTMLButtonElement;

			await fireEvent.update(textarea, 'federated hello');
			await fireEvent.click(sendBtn);
			await waitFor(() => expect(sendBtn.disabled).toBe(false));

			await view.rerender({ user: remotePeer, latestDirectNoteId: 'peer-note-B' });

			await fireEvent.click(sendBtn);
			await waitFor(() => expect(textarea.value).toBe(''));

			const calls = vi.mocked(misskeyApi).mock.calls.filter(([ep]) => ep === 'notes/create');
			expect(calls).toHaveLength(2);
			expect((calls[0][1] as { replyId?: string }).replyId).toBe('peer-note-A');
			expect((calls[1][1] as { replyId?: string }).replyId).toBe('peer-note-A');
			const key1 = (calls[0][4] as { idempotencyKey?: string } | undefined)?.idempotencyKey;
			const key2 = (calls[1][4] as { idempotencyKey?: string } | undefined)?.idempotencyKey;
			expect(key1).toEqual(expect.any(String));
			expect(key2).toBe(key1);
		} finally {
			cleanup();
		}
	});

	test('chunks users/show requests into batches of 100 when resolving >100 direct note peers', async () => {
		const { misskeyApi } = await import('@/utility/misskey-api.js');
		const { resolveDirectNotePeers } = await import('@/utility/unified-chat.js');
		vi.mocked(misskeyApi).mockReset();
		vi.mocked(misskeyApi).mockImplementation(async (endpoint, data) => {
			if (endpoint !== 'users/show') return [] as never;
			const ids = (data as { userIds: string[] }).userIds;
			expect(ids.length).toBeLessThanOrEqual(100);
			return ids.map(id => makeUser(id)) as never;
		});

		const peerIds = Array.from({ length: 135 }, (_, idx) => `peer-${idx}`);
		const notes = Array.from({ length: 7 }, (_, groupIdx) => ({
			id: `dm-group-${groupIdx}`,
			createdAt: '2026-03-15T12:00:00.000Z',
			userId: 'me-chat',
			user: makeUser('me-chat'),
			text: 'group hello',
			visibility: 'specified',
			visibleUserIds: peerIds.slice(groupIdx * 20, (groupIdx + 1) * 20),
			files: [],
			reactions: {},
		})) as never;

		const resolved = await resolveDirectNotePeers(notes, 'me-chat');
		const showCalls = vi.mocked(misskeyApi).mock.calls.filter(([ep]) => ep === 'users/show');
		expect(showCalls).toHaveLength(2);
		expect((showCalls[0][1] as { userIds: string[] }).userIds).toHaveLength(100);
		expect((showCalls[1][1] as { userIds: string[] }).userIds).toHaveLength(35);
		expect(resolved.size).toBe(136);
		expect(resolved.get('peer-134')?.id).toBe('peer-134');
	});
});
