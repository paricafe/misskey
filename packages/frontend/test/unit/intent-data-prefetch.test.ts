/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
	buildNoteIntentCacheKey,
	buildUserIntentCacheKey,
	canRunIntentDataPrefetch,
	createIntentDataPrefetchStore,
	parseIntentPrefetchTarget,
} from '@@/js/intent-data-prefetch.js';
import { createWarmupScheduler } from '@@/js/warmup-scheduler.js';

const apiMocks = vi.hoisted(() => ({
	api: vi.fn(),
}));

vi.mock('@/utility/misskey-api.js', async (importOriginal) => {
	const mod = await importOriginal<typeof import('@/utility/misskey-api.js')>();
	return {
		...mod,
		misskeyApi: (...args: unknown[]) => apiMocks.api(...args),
	};
});

import { classicIntentPrefetchStore } from '@/utility/intent-prefetch-store.js';
import {
	cancelClassicRouteDataHover,
	disposeFrontendWarmup,
	fetchClassicNoteDetailWithIntent,
	fetchClassicUserDetailWithIntent,
	prefetchClassicRouteDataOnHover,
	prefetchClassicRouteDataOnPress,
} from '@/utility/route-warmup.js';

describe('intent-data-prefetch core & Classic wiring', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		classicIntentPrefetchStore.clear();
		apiMocks.api.mockReset();
		Object.defineProperty(window.document, 'visibilityState', {
			value: 'visible',
			configurable: true,
		});
		Object.defineProperty(window.navigator, 'onLine', {
			value: true,
			configurable: true,
		});
		Object.defineProperty(window.navigator, 'connection', {
			value: { saveData: false, effectiveType: '4g' },
			configurable: true,
		});
	});

	afterEach(() => {
		disposeFrontendWarmup();
		classicIntentPrefetchStore.clear();
		vi.useRealTimers();
	});

	test('parses note and user profile targets while excluding non-profile subroutes and protocol-relative URLs', () => {
		expect(parseIntentPrefetchTarget('/notes/abc123')).toEqual({ kind: 'note', noteId: 'abc123', forceClips: false });
		expect(parseIntentPrefetchTarget('/notes/abc123/clips')).toEqual({ kind: 'note', noteId: 'abc123', forceClips: true });
		expect(parseIntentPrefetchTarget('/@alice')).toEqual({
			kind: 'user',
			rawAcct: 'alice',
			username: 'alice',
			host: null,
			tab: 'overview',
		});
		expect(parseIntentPrefetchTarget('/@bob%40remote.example/notes')).toEqual({
			kind: 'user',
			rawAcct: 'bob@remote.example',
			username: 'bob',
			host: 'remote.example',
			tab: 'notes',
		});
		expect(parseIntentPrefetchTarget('/@alice/following')).toBeNull();
		expect(parseIntentPrefetchTarget('/@alice/clips')).toBeNull();
		expect(parseIntentPrefetchTarget('/@alice%ZZ')).toBeNull();
		expect(parseIntentPrefetchTarget('/@alice%20')).toBeNull();
		expect(parseIntentPrefetchTarget('/@%20alice')).toBeNull();
		expect(parseIntentPrefetchTarget('/@@alice')).toBeNull();
		expect(parseIntentPrefetchTarget('/@alice@')).toBeNull();
		expect(parseIntentPrefetchTarget('/@alice@a@b')).toBeNull();
		expect(parseIntentPrefetchTarget('//evil.example/notes/abc')).toBeNull();
		expect(parseIntentPrefetchTarget('https://evil.example/notes/abc')).toBeNull();
	});

	test('store enforces TTL, LRU bound, delete-on-consume, and immediate rejection eviction', async () => {
		let nowMs = 1_000;
		const store = createIntentDataPrefetchStore({ ttlMs: 20_000, maxEntries: 2, now: () => nowMs });

		const fetcher = vi.fn(async () => 'payload');
		await store.prefetch('k1', fetcher);
		expect(store.size).toBe(1);
		expect(await store.consumeOrFetch('k1', fetcher)).toBe('payload');
		expect(fetcher).toHaveBeenCalledTimes(1);
		expect(store.size).toBe(0);

		const failFetcher = vi.fn(async () => {
			throw new Error('boom');
		});
		await expect(store.prefetch('k-fail', failFetcher)).rejects.toThrow('boom');
		expect(store.has('k-fail')).toBe(false);

		await store.prefetch('a', async () => 'A');
		await store.prefetch('b', async () => 'B');
		await store.prefetch('c', async () => 'C');
		expect(store.has('a')).toBe(false);
		expect(store.has('b')).toBe(true);
		expect(store.has('c')).toBe(true);

		nowMs += 20_001;
		expect(store.has('b')).toBe(false);
		expect(store.size).toBe(0);
	});

	test('hover < 120ms sends zero requests, hover >= 120ms shares one notes/detail request with mount', async () => {
		apiMocks.api.mockResolvedValue({ note: { id: 'n100' }, conversation: [], children: [], childrenPreviews: {}, hasChildrenNoteIds: [], clips: [], state: null });

		prefetchClassicRouteDataOnHover('/notes/n100');
		await vi.advanceTimersByTimeAsync(119);
		cancelClassicRouteDataHover('/notes/n100');
		await vi.advanceTimersByTimeAsync(200);
		expect(apiMocks.api).not.toHaveBeenCalled();

		prefetchClassicRouteDataOnHover('/notes/n100');
		await vi.advanceTimersByTimeAsync(120);
		expect(apiMocks.api).toHaveBeenCalledTimes(1);
		expect(apiMocks.api).toHaveBeenCalledWith('notes/detail', { noteId: 'n100' }, undefined, undefined, { silent: true });

		const consumed = await fetchClassicNoteDetailWithIntent({ noteId: 'n100' });
		expect(consumed.note.id).toBe('n100');
		expect(apiMocks.api).toHaveBeenCalledTimes(1);
	});

	test('pointerdown immediately starts users/detail and route mount joins the in-flight promise', async () => {
		const deferred = Promise.withResolvers<{ user: { id: string; host: null }; notes: []; mediaNotes: null; featuredNotes: null }>();
		apiMocks.api.mockReturnValueOnce(deferred.promise).mockResolvedValueOnce({});
		Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });

		prefetchClassicRouteDataOnPress('/@alice');
		await Promise.resolve();
		expect(apiMocks.api).toHaveBeenCalledTimes(1);
		expect(apiMocks.api).toHaveBeenCalledWith('users/detail', {
			username: 'alice',
			host: null,
			notesLimit: 10,
			filesLimit: 10,
			skipViewCount: true,
		}, undefined, undefined, { silent: true });

		const mountPromise = fetchClassicUserDetailWithIntent({
			username: 'alice',
			host: null,
			notesLimit: 10,
			filesLimit: 10,
		});
		deferred.resolve({ user: { id: 'u-alice', host: null }, notes: [], mediaNotes: null, featuredNotes: null });
		const res = await mountPromise;
		await Promise.resolve();
		expect(res.user.id).toBe('u-alice');
		expect(apiMocks.api.mock.calls.filter(call => call[0] === 'users/detail')).toHaveLength(1);
		expect(apiMocks.api).toHaveBeenCalledWith('users/show', { userId: 'u-alice' }, undefined, undefined, {
			silent: true,
			priority: 'low',
		});
	});

	test('saveData and 2g skip intent data prefetch and failed prefetch retries on mount', async () => {
		Object.defineProperty(window.navigator, 'connection', {
			value: { saveData: true, effectiveType: '4g' },
			configurable: true,
		});
		expect(canRunIntentDataPrefetch()).toBe(false);
		prefetchClassicRouteDataOnHover('/notes/n200');
		await vi.advanceTimersByTimeAsync(200);
		expect(apiMocks.api).not.toHaveBeenCalled();

		Object.defineProperty(window.navigator, 'connection', {
			value: { saveData: false, effectiveType: '4g' },
			configurable: true,
		});
		apiMocks.api
			.mockRejectedValueOnce(new Error('network'))
			.mockResolvedValueOnce({ note: { id: 'n200' } });

		prefetchClassicRouteDataOnPress('/notes/n200');
		await Promise.resolve();
		await Promise.resolve();
		expect(classicIntentPrefetchStore.has(buildNoteIntentCacheKey(null, 'n200', false))).toBe(false);

		const retried = await fetchClassicNoteDetailWithIntent({ noteId: 'n200' });
		expect(retried.note.id).toBe('n200');
		expect(apiMocks.api).toHaveBeenCalledTimes(2);
		expect(buildUserIntentCacheKey('acc', 'Alice', null, 10, 0)).not.toBe(buildUserIntentCacheKey('acc', 'Alice', null, 10, 10));
	});

	test('cancelHover cancels a queued hover task waiting behind full intent concurrency', async () => {
		const scheduler = createWarmupScheduler({ maxIntentConcurrency: 1, initialDelayMs: 0 });
		const d1 = Promise.withResolvers<void>();
		const ran: string[] = [];

		scheduler.prefetchOnHover('h1', { mode: 'repeatable', resource: 'network', run: async () => { ran.push('h1'); await d1.promise; } }, 10);
		scheduler.prefetchOnHover('h2', { mode: 'repeatable', resource: 'network', run: async () => { ran.push('h2'); } }, 20);
		await vi.advanceTimersByTimeAsync(25);
		expect(ran).toEqual(['h1']);

		scheduler.cancelHover('h2');
		d1.resolve();
		await vi.advanceTimersByTimeAsync(50);
		expect(ran).toEqual(['h1']);
		scheduler.dispose();
	});

	test('proactively prunes expired prefetch entries on scheduled timer without subsequent calls', async () => {
		const store = createIntentDataPrefetchStore({ ttlMs: 20_000, maxEntries: 16 });
		const clearSpy = vi.spyOn(globalThis, 'setTimeout');
		await store.prefetch('idle-key', async () => ({ large: 'payload' }));
		expect(clearSpy).toHaveBeenCalled();
		const scheduledDelay = clearSpy.mock.calls.at(-1)?.[1];
		expect(scheduledDelay).toBe(20_000);

		const origDateNow = Date.now;
		const baseNow = origDateNow();
		Date.now = () => baseNow + 20_001;
		try {
			await vi.advanceTimersByTimeAsync(20_001);
			expect(store.size).toBe(0);
			expect(store.has('idle-key')).toBe(false);
		} finally {
			Date.now = origDateNow;
			store.clear();
		}
	});
});
