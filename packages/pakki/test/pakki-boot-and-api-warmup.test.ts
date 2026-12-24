/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AsyncCache } from '@/runtime/caches.js';
import {
	getPendingPakkiForegroundApiCount,
	ingestPakkiApiPayload,
	pakkiApi,
	pakkiApiGet,
	subscribePakkiForegroundApiCount,
} from '@/runtime/api.js';
import { clearPakkiEntityStore, getPakkiNote } from '@/core/entity-store.js';
import {
	hydrateCachedCustomEmojis,
	setAccount,
} from '@/runtime/session.js';
import { clipsCache, favoritedClipsCache } from '@/host/timeline-sources.js';
import { checkRestoreBackupSuggestion } from '@/runtime/preferences.js';

function createDeferred<T>() {
	let resolve!: (value: T | PromiseLike<T>) => void;
	let reject!: (reason?: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

describe('Pakki Unit 1B API, AsyncCache, and session safety', () => {
	const originalFetch = window.fetch;

	beforeEach(() => {
		clearPakkiEntityStore();
		setAccount(null);
		window.localStorage.clear();
	});

	afterEach(() => {
		window.fetch = originalFetch;
		vi.restoreAllMocks();
	});

	it('tracks foreground API count separately from silent/low requests and defers entity ingestion when deferIngest is set', async () => {
		const counts: number[] = [];
		const unsub = subscribePakkiForegroundApiCount(() => {
			counts.push(getPendingPakkiForegroundApiCount());
		});

		const sampleNote = {
			id: 'note-deferred-1',
			createdAt: '2026-01-01T00:00:00.000Z',
			userId: 'u1',
			user: { id: 'u1', username: 'alice', name: 'Alice', host: null, avatarUrl: '', avatarBlurhash: null, isBot: false, isCat: false, emojis: {}, onlineStatus: 'unknown', badgeRoles: [] },
			text: 'hello',
			cw: null,
			visibility: 'public',
			localOnly: false,
			reactionAcceptance: null,
			renoteCount: 0,
			repliesCount: 0,
			reactions: {},
			reactionEmojis: {},
			fileIds: [],
			files: [],
			replyId: null,
			renoteId: null,
		};

		const fgDeferred = createDeferred<Response>();
		const bgDeferred = createDeferred<Response>();
		let reqIndex = 0;
		window.fetch = vi.fn().mockImplementation(() => {
			reqIndex += 1;
			return reqIndex === 1 ? fgDeferred.promise : bgDeferred.promise;
		});
		const fgPromise = pakkiApi('notes/timeline', { limit: 1 });
		expect(getPendingPakkiForegroundApiCount()).toBe(1);

		const bgPromise = pakkiApi('notes/timeline', { limit: 2 }, undefined, undefined, {
			silent: true,
			priority: 'low',
			deferIngest: true,
		});
		expect(getPendingPakkiForegroundApiCount()).toBe(1);

		fgDeferred.resolve(new Response(JSON.stringify([]), {
			status: 200,
			headers: { 'Content-Type': 'application/json' },
		}));
		bgDeferred.resolve(new Response(JSON.stringify([sampleNote]), {
			status: 200,
			headers: { 'Content-Type': 'application/json' },
		}));
		const [, bgRes] = await Promise.all([fgPromise, bgPromise]);
		expect(getPendingPakkiForegroundApiCount()).toBe(0);
		expect(counts).toEqual([1, 0]);
		expect(getPakkiNote('note-deferred-1')).toBeUndefined();

		ingestPakkiApiPayload(bgRes);
		expect(getPakkiNote('note-deferred-1')?.id).toBe('note-deferred-1');
		unsub();
	});

	it('tracks non-background pakkiApiGet calls and isolates fg vs bg/deferIngest deduplication keys', async () => {
		const emojisDeferred = createDeferred<Response>();
		const fgEmojisDeferred = createDeferred<Response>();
		const userDeferred = createDeferred<Response>();
		let emojiCalls = 0;
		const fetchSpy = vi.fn().mockImplementation((input: string | URL, init?: RequestInit) => {
			const url = String(input);
			if (url.includes('/emojis')) {
				emojiCalls += 1;
				if ((init as RequestInit & { priority?: string } | undefined)?.priority === 'auto') {
					return fgEmojisDeferred.promise;
				}
				return emojisDeferred.promise;
			}
			if (url.includes('/users/show')) return userDeferred.promise;
			return Promise.resolve(new Response(JSON.stringify([]), {
				status: 200,
				headers: { 'Content-Type': 'application/json' },
			}));
		});
		window.fetch = fetchSpy;

		const bgGet = pakkiApiGet('emojis');
		expect(getPendingPakkiForegroundApiCount()).toBe(0);

		const fgEmojiGet = pakkiApiGet('emojis', {}, undefined, { priority: 'auto' });
		expect(getPendingPakkiForegroundApiCount()).toBe(1);
		expect(emojiCalls).toBe(2);

		const fgGet = pakkiApiGet('users/show', { username: 'alice' });
		expect(getPendingPakkiForegroundApiCount()).toBe(2);

		emojisDeferred.resolve(new Response(JSON.stringify({ emojis: [] }), {
			status: 200,
			headers: { 'Content-Type': 'application/json' },
		}));
		fgEmojisDeferred.resolve(new Response(JSON.stringify({ emojis: [] }), {
			status: 200,
			headers: { 'Content-Type': 'application/json' },
		}));
		userDeferred.resolve(new Response(JSON.stringify({ id: 'u1', username: 'alice' }), {
			status: 200,
			headers: { 'Content-Type': 'application/json' },
		}));
		await Promise.all([bgGet, fgEmojiGet, fgGet]);
		expect(getPendingPakkiForegroundApiCount()).toBe(0);

		fetchSpy.mockClear();
		const fgPostDeferred = createDeferred<Response>();
		const bgPostDeferred = createDeferred<Response>();
		let postCount = 0;
		fetchSpy.mockImplementation(() => {
			postCount += 1;
			return postCount === 1 ? fgPostDeferred.promise : bgPostDeferred.promise;
		});

		const pFg = pakkiApi('notes/timeline', { limit: 5 });
		const pBg = pakkiApi('notes/timeline', { limit: 5 }, undefined, undefined, {
			silent: true,
			priority: 'low',
			deferIngest: true,
		});
		expect(fetchSpy).toHaveBeenCalledTimes(2);
		fgPostDeferred.resolve(new Response(JSON.stringify([]), {
			status: 200,
			headers: { 'Content-Type': 'application/json' },
		}));
		bgPostDeferred.resolve(new Response(JSON.stringify([]), {
			status: 200,
			headers: { 'Content-Type': 'application/json' },
		}));
		await Promise.all([pFg, pBg]);
	});

	it('discards stale in-flight AsyncCache responses after delete and resets clips caches on session change', async () => {
		const first = createDeferred<string>();
		let calls = 0;
		const cache = new AsyncCache<string>(60_000, async () => {
			calls += 1;
			return calls === 1 ? await first.promise : 'fresh';
		});

		const p1 = cache.fetch();
		cache.delete();
		const p2 = cache.fetch();
		first.resolve('stale');
		await Promise.all([p1, p2]);
		expect(await cache.fetch()).toBe('fresh');

		const clipsFirst = createDeferred<Response>();
		let clipReq = 0;
		window.fetch = vi.fn().mockImplementation(() => {
			clipReq += 1;
			if (clipReq === 1) return clipsFirst.promise;
			return Promise.resolve(new Response(JSON.stringify([{ id: 'clip-new', name: 'New' }]), {
				status: 200,
				headers: { 'Content-Type': 'application/json' },
			}));
		});
		setAccount({ id: 'a1', token: 't1', username: 'u1' } as never);
		const oldFetch = clipsCache.fetch();
		const favOld = favoritedClipsCache.fetch();
		setAccount({ id: 'a2', token: 't2', username: 'u2' } as never);
		clipsFirst.resolve(new Response(JSON.stringify([{ id: 'clip-old', name: 'Old' }]), {
			status: 200,
			headers: { 'Content-Type': 'application/json' },
		}));
		await Promise.allSettled([oldFetch, favOld]);
		const nextClips = await clipsCache.fetch();
		expect(nextClips[0]?.id).toBe('clip-new');
	});

	it('hydrates cached custom emojis from legacy storage without making a network request', async () => {
		const fetchSpy = vi.fn();
		window.fetch = fetchSpy;
		window.localStorage.setItem('emojis', JSON.stringify([{
			name: 'wave',
			url: 'https://example.com/wave.png',
			category: null,
			aliases: [],
		}]));
		const hasCached = await hydrateCachedCustomEmojis();
		expect(hasCached).toBe(true);
		expect(fetchSpy).not.toHaveBeenCalled();
	});

	it('returns false from hydrateCachedCustomEmojis when only an early realtime mutation populated memory', async () => {
		vi.resetModules();
		window.localStorage.clear();
		const session = await import('@/runtime/session.js');
		session.addCustomEmoji({
			name: 'early',
			url: 'https://example.com/early.png',
			category: null,
			aliases: [],
		});
		expect(await session.hydrateCachedCustomEmojis()).toBe(false);
	});

	it('does not hide backup restore suggestion when response json fails or times out on background check', async () => {
		setAccount({ id: 'a1', token: 't1', username: 'u1' } as never);
		const fetchSpy = vi.fn().mockResolvedValue({
			status: 200,
			ok: true,
			json: () => Promise.reject(new DOMException('Aborted', 'AbortError')),
		} as unknown as Response);
		window.fetch = fetchSpy;

		await checkRestoreBackupSuggestion('2020-01-01T00:00:00.000Z', { background: true });
		expect(fetchSpy).toHaveBeenCalledOnce();
		expect(window.localStorage.getItem('hidePreferencesRestoreSuggestion')).toBeNull();
	});
});
