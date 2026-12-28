/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { beforeEach, describe, expect, test, vi } from 'vitest';
import {
	MAX_STORED_HASHTAGS,
	buildPostFormDraftKey,
	deleteLocalDraft,
	readLocalDraft,
	readStoredDrafts,
	saveLocalDraft,
	saveRecentHashtags,
	type StoredDraftEntryData,
} from '@/utility/post-form-draft-storage.js';
import {
	buildChatConversationDraftKey,
	buildChatDraftStorageKey,
	deleteChatMessageDraft,
	readChatMessageDraft,
	saveChatMessageDraft,
} from '@/utility/chat-draft-storage.js';

function makeDraftData(text: string): StoredDraftEntryData {
	return {
		text,
		useCw: false,
		cw: null,
		visibility: 'public',
		localOnly: false,
		files: [],
		poll: null,
		quoteId: null,
		reactionAcceptance: null,
		scheduledAt: null,
	};
}

describe('post-form-draft-storage', () => {
	beforeEach(() => {
		window.localStorage.clear();
		vi.restoreAllMocks();
	});

	test('preserves all existing user drafts beyond 24 entries while stripping nested file user/folder blobs', () => {
		for (let i = 0; i < 30; i++) {
			const ts = new Date(1_700_000_000_000 + i * 1000).toISOString();
			const res = saveLocalDraft(`reply:note-${i}`, {
				...makeDraftData(`draft ${i}`),
				files: [{
					id: `file-${i}`,
					name: 'pic.png',
					user: { id: 'u1', username: 'alice' },
					folder: { id: 'f1', name: 'photos' },
				} as never],
			}, ts);
			expect(res).toEqual({ ok: true, quotaExceeded: false });
		}

		const stored = readStoredDrafts();
		expect(Object.keys(stored)).toHaveLength(30);
		expect(readLocalDraft('reply:note-0')?.data.text).toBe('draft 0');
		const latest = readLocalDraft('reply:note-29');
		expect(latest?.data.text).toBe('draft 29');
		expect(latest?.data.files[0]?.user).toBeNull();
		expect(latest?.data.files[0]?.folder).toBeNull();
	});

	test('evicts expendable caches to save a new draft without pruning existing drafts', () => {
		window.localStorage.setItem('mk_widget_notifs_v2:u1', 'x'.repeat(2500));
		window.localStorage.setItem('idbfallback::emojis', 'y'.repeat(2500));
		for (let i = 0; i < 4; i++) {
			saveLocalDraft(`reply:old-${i}`, makeDraftData(`saved-${i}`), new Date(1_700_000_000_000 + i * 1000).toISOString());
		}

		const rawSetItem = window.localStorage.setItem.bind(window.localStorage);
		vi.spyOn(window.localStorage, 'setItem').mockImplementation((key: string, value: string) => {
			let used = 0;
			for (let i = 0; i < window.localStorage.length; i++) {
				const k = window.localStorage.key(i)!;
				if (k === key) continue;
				used += (window.localStorage.getItem(k) ?? '').length;
			}
			if (used + value.length > 2000) {
				throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
			}
			rawSetItem(key, value);
		});

		const res = saveLocalDraft('note:me', makeDraftData('active important draft'), '2026-12-27T00:00:00.000Z');
		expect(res).toEqual({ ok: true, quotaExceeded: false });
		expect(window.localStorage.getItem('mk_widget_notifs_v2:u1')).toBeNull();
		expect(window.localStorage.getItem('idbfallback::emojis')).toBeNull();
		for (let i = 0; i < 4; i++) {
			expect(readLocalDraft(`reply:old-${i}`)?.data.text).toBe(`saved-${i}`);
		}
		expect(readLocalDraft('note:me')?.data.text).toBe('active important draft');
	});

	test('returns quotaExceeded=true and preserves all previously saved drafts when quota remains insufficient', () => {
		for (let i = 0; i < 5; i++) {
			saveLocalDraft(`reply:keep-${i}`, makeDraftData('z'.repeat(250)), new Date(1_700_000_000_000 + i * 1000).toISOString());
		}
		const snapshotBefore = window.localStorage.getItem('drafts');
		expect(snapshotBefore).not.toBeNull();

		const rawSetItem = window.localStorage.setItem.bind(window.localStorage);
		vi.spyOn(window.localStorage, 'setItem').mockImplementation((key: string, value: string) => {
			if (value.length > 900) {
				throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
			}
			rawSetItem(key, value);
		});

		const res = saveLocalDraft('note:me', makeDraftData('new draft under tight quota'));
		expect(res).toEqual({ ok: false, quotaExceeded: true });
		expect(window.localStorage.getItem('drafts')).toBe(snapshotBefore);
		for (let i = 0; i < 5; i++) {
			expect(readLocalDraft(`reply:keep-${i}`)?.data.text).toBe('z'.repeat(250));
		}
		expect(readLocalDraft('note:me')).toBeUndefined();
		expect(() => deleteLocalDraft('note:me')).not.toThrow();
	});

	test('caps recent hashtags history and tolerates corrupted JSON', () => {
		window.localStorage.setItem('hashtags', '{corrupted');
		const tags = Array.from({ length: MAX_STORED_HASHTAGS + 15 }, (_, i) => `tag${i}`);
		saveRecentHashtags(tags);

		const saved = JSON.parse(window.localStorage.getItem('hashtags') ?? '[]') as string[];
		expect(saved).toHaveLength(MAX_STORED_HASHTAGS);
		expect(saved[0]).toBe('tag0');
	});

	test('isolates reply, quote-renote, channel, and note post-form drafts per viewer account without reading unattributed keys', () => {
		saveLocalDraft('reply:note-shared', makeDraftData('legacy unattributed reply'));
		saveLocalDraft('renote:note-shared', makeDraftData('legacy unattributed quote'));

		const replyKeyA = buildPostFormDraftKey({ userId: 'acc-a', replyId: 'note-shared' });
		const replyKeyB = buildPostFormDraftKey({ userId: 'acc-b', replyId: 'note-shared' });
		const renoteKeyA = buildPostFormDraftKey({ userId: 'acc-a', renoteId: 'note-shared' });
		const renoteKeyB = buildPostFormDraftKey({ userId: 'acc-b', renoteId: 'note-shared' });
		const channelKeyA = buildPostFormDraftKey({ userId: 'acc-a', channelId: 'ch-1' });
		const noteKeyA = buildPostFormDraftKey({ userId: 'acc-a' });

		expect(replyKeyA).toBe('reply:note-shared:acc-a');
		expect(replyKeyB).toBe('reply:note-shared:acc-b');
		expect(renoteKeyA).toBe('renote:note-shared:acc-a');
		expect(renoteKeyB).toBe('renote:note-shared:acc-b');
		expect(channelKeyA).toBe('channel:ch-1note:acc-a');
		expect(noteKeyA).toBe('note:acc-a');

		expect(readLocalDraft(replyKeyB)).toBeUndefined();
		expect(readLocalDraft(renoteKeyB)).toBeUndefined();

		saveLocalDraft(replyKeyA, makeDraftData('secret reply from A'));
		saveLocalDraft(renoteKeyA, makeDraftData('secret quote from A'));
		expect(readLocalDraft(replyKeyB)).toBeUndefined();
		expect(readLocalDraft(renoteKeyB)).toBeUndefined();

		saveLocalDraft(replyKeyB, makeDraftData('independent reply from B'));
		expect(readLocalDraft(replyKeyA)?.data.text).toBe('secret reply from A');
		expect(readLocalDraft(replyKeyB)?.data.text).toBe('independent reply from B');
	});

	test('isolates chat drafts per viewer account, compacts DriveFile metadata, and deletes empty entries', () => {
		const userConvKey = buildChatConversationDraftKey({ userId: 'peer-1' });
		const roomConvKey = buildChatConversationDraftKey({ roomId: 'room-9' });
		const groupConvKey = buildChatConversationDraftKey({ directPeerIds: ['u-z', 'u-a'] });

		expect(userConvKey).toBe('user:peer-1');
		expect(roomConvKey).toBe('room:room-9');
		expect(groupConvKey).toBe('direct:u-a,u-z');

		window.localStorage.setItem('chatMessageDrafts', JSON.stringify({
			[userConvKey]: { updatedAt: '2026-12-01T00:00:00.000Z', data: { text: 'legacy leak', file: null } },
		}));

		saveChatMessageDraft('acc-a', userConvKey, {
			text: 'private dm from A',
			file: {
				id: 'df-1',
				name: 'secret.png',
				user: { id: 'acc-a', username: 'alice' },
				folder: { id: 'fld-1', name: 'private' },
			} as never,
		});

		expect(readChatMessageDraft('acc-b', userConvKey)).toBeUndefined();
		const draftA = readChatMessageDraft('acc-a', userConvKey);
		expect(draftA?.text).toBe('private dm from A');
		expect(draftA?.file?.id).toBe('df-1');
		expect(draftA?.file?.user).toBeNull();
		expect(draftA?.file?.folder).toBeNull();

		saveChatMessageDraft('acc-b', userConvKey, { text: 'hello from B', file: null });
		expect(readChatMessageDraft('acc-a', userConvKey)?.text).toBe('private dm from A');
		expect(readChatMessageDraft('acc-b', userConvKey)?.text).toBe('hello from B');

		saveChatMessageDraft('acc-a', userConvKey, { text: '', file: null });
		expect(readChatMessageDraft('acc-a', userConvKey)).toBeUndefined();
		expect(JSON.parse(window.localStorage.getItem(buildChatDraftStorageKey('acc-a')) ?? '{}')).toEqual({});

		deleteChatMessageDraft('acc-b', userConvKey);
		expect(readChatMessageDraft('acc-b', userConvKey)).toBeUndefined();
	});
});
