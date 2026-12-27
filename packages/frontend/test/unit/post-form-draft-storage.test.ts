/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { beforeEach, describe, expect, test, vi } from 'vitest';
import {
	MAX_STORED_DRAFTS,
	MAX_STORED_HASHTAGS,
	deleteLocalDraft,
	readLocalDraft,
	readStoredDrafts,
	saveLocalDraft,
	saveRecentHashtags,
	type StoredDraftEntryData,
} from '@/utility/post-form-draft-storage.js';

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

	test('caps stored drafts to MAX_STORED_DRAFTS and strips nested file user/folder blobs', () => {
		for (let i = 0; i < MAX_STORED_DRAFTS + 6; i++) {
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
		expect(Object.keys(stored)).toHaveLength(MAX_STORED_DRAFTS);
		expect(readLocalDraft('reply:note-0')).toBeUndefined();
		const latest = readLocalDraft(`reply:note-${MAX_STORED_DRAFTS + 5}`);
		expect(latest?.data.text).toBe(`draft ${MAX_STORED_DRAFTS + 5}`);
		expect(latest?.data.files[0]?.user).toBeNull();
		expect(latest?.data.files[0]?.folder).toBeNull();
	});

	test('evicts expendable caches and prunes older drafts when localStorage hits QuotaExceededError', () => {
		window.localStorage.setItem('mk_widget_notifs_v1:u1', 'x'.repeat(2000));
		window.localStorage.setItem('idbfallback::emojis', 'y'.repeat(2000));
		for (let i = 0; i < 10; i++) {
			saveLocalDraft(`reply:old-${i}`, makeDraftData('z'.repeat(300)), new Date(1_700_000_000_000 + i * 1000).toISOString());
		}

		const rawSetItem = window.localStorage.setItem.bind(window.localStorage);
		vi.spyOn(window.localStorage, 'setItem').mockImplementation((key: string, value: string) => {
			let used = 0;
			for (let i = 0; i < window.localStorage.length; i++) {
				const k = window.localStorage.key(i)!;
				if (k === key) continue;
				used += (window.localStorage.getItem(k) ?? '').length;
			}
			if (used + value.length > 900) {
				throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
			}
			rawSetItem(key, value);
		});

		const res = saveLocalDraft('note:me', makeDraftData('active important draft'), '2026-12-27T00:00:00.000Z');
		expect(res).toEqual({ ok: true, quotaExceeded: false });
		expect(window.localStorage.getItem('mk_widget_notifs_v1:u1')).toBeNull();
		expect(window.localStorage.getItem('idbfallback::emojis')).toBeNull();
		expect(readLocalDraft('note:me')?.data.text).toBe('active important draft');
	});

	test('returns quotaExceeded=true without throwing when even the single active draft cannot fit', () => {
		vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
			throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
		});

		const res = saveLocalDraft('note:me', makeDraftData('huge draft'));
		expect(res).toEqual({ ok: false, quotaExceeded: true });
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
});
