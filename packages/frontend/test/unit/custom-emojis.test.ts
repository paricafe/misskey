/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { beforeEach, describe, expect, test, vi } from 'vitest';
import { computed, nextTick } from 'vue';
import type * as Misskey from 'misskey-js';

const mocks = vi.hoisted(() => ({
	cache: undefined as unknown,
	lastFetchedAt: 0,
	etag: undefined as string | undefined,
	fetch: vi.fn(),
	fetchConditional: vi.fn(),
	set: vi.fn(),
	del: vi.fn(),
}));

vi.mock('@/utility/idb-proxy.js', () => ({
	get: async (key: string) => {
		if (key === 'emojis') return mocks.cache;
		if (key === 'emojisEtag') return mocks.etag;
		return mocks.lastFetchedAt;
	},
	set: mocks.set,
	del: mocks.del,
}));
vi.mock('@/utility/misskey-api.js', () => ({
	misskeyApi: mocks.fetch,
	misskeyApiGet: mocks.fetch,
	misskeyApiGetConditional: mocks.fetchConditional,
}));

function emoji(url: string): Misskey.entities.EmojiSimple {
	return { name: 'test', aliases: [], category: null, url };
}

beforeEach(() => {
	vi.resetModules();
	mocks.cache = undefined;
	mocks.lastFetchedAt = 0;
	mocks.etag = undefined;
	mocks.fetch.mockReset();
	mocks.fetchConditional.mockReset();
	mocks.fetchConditional.mockImplementation((...args: unknown[]) =>
		Promise.resolve(mocks.fetch(...args)).then((data) => ({ notModified: false, data, etag: 'W/"etag-1"' })),
	);
	mocks.set.mockReset();
	mocks.del.mockReset();
	mocks.del.mockResolvedValue(undefined);
});

describe('custom emoji bootstrap', () => {
	test('renders cached emojis immediately and updates reactive lookups after refresh', async () => {
		mocks.cache = [emoji('https://example.com/old.png')];
		const response = Promise.withResolvers<{ emojis: Misskey.entities.EmojiSimple[] }>();
		mocks.fetch.mockReturnValue(response.promise);
		const { customEmojis, customEmojisMap, customEmojisReady, fetchCustomEmojisForBoot } = await import('@/custom-emojis.js');
		await customEmojisReady;
		const url = computed(() => customEmojisMap.get('test')?.url);
		await fetchCustomEmojisForBoot();
		expect(mocks.fetch).toHaveBeenCalledOnce();
		expect(url.value).toBe('https://example.com/old.png');

		response.resolve({ emojis: [emoji('https://example.com/new.png')] });
		await response.promise;
		await nextTick();
		await nextTick();
		expect(url.value).toBe('https://example.com/new.png');
		expect(customEmojis.value).toEqual([emoji('https://example.com/new.png')]);
		expect(mocks.set).toHaveBeenCalledWith('emojis', customEmojis.value);
	});

	test('refreshing the catalog notifies only lookups of changed emojis', async () => {
		const other = (url: string) => ({ ...emoji(url), name: 'other' });
		const removed = { ...emoji('https://example.com/removed.png'), name: 'removed' };
		mocks.cache = [emoji('https://example.com/same.png'), other('https://example.com/old.png'), removed];
		const { customEmojis, customEmojisMap, customEmojisReady } = await import('@/custom-emojis.js');
		await customEmojisReady;
		const reads = { test: 0, other: 0, removed: 0 };
		const lookups = (Object.keys(reads) as Array<keyof typeof reads>).map(name => computed(() => {
			reads[name]++;
			return customEmojisMap.has(name) ? customEmojisMap.get(name)!.url : null;
		}));
		lookups.forEach(lookup => lookup.value);

		customEmojis.value = [emoji('https://example.com/same.png'), other('https://example.com/new.png')];
		await nextTick();
		expect(lookups.map(lookup => lookup.value)).toEqual(['https://example.com/same.png', 'https://example.com/new.png', null]);
		expect(reads).toEqual({ test: 1, other: 2, removed: 2 });
	});

	test('treats an empty cached catalog as usable', async () => {
		mocks.cache = [];
		mocks.fetch.mockReturnValue(new Promise(() => {}));
		const { customEmojisReady, fetchCustomEmojisForBoot } = await import('@/custom-emojis.js');
		await customEmojisReady;
		await expect(fetchCustomEmojisForBoot()).resolves.toBeUndefined();
	});

	test.each([undefined, {}])('starts without waiting for the initial catalog when cache is %s', async (cache) => {
		mocks.cache = cache;
		const response = Promise.withResolvers<{ emojis: Misskey.entities.EmojiSimple[] }>();
		mocks.fetch.mockReturnValue(response.promise);
		const { customEmojis, customEmojisMap, customEmojisReady, fetchCustomEmojisForBoot } = await import('@/custom-emojis.js');
		await customEmojisReady;
		await expect(fetchCustomEmojisForBoot()).resolves.toBeUndefined();
		expect(mocks.fetch).toHaveBeenCalledOnce();
		expect(customEmojisMap.has('test')).toBe(false);
		response.resolve({ emojis: [emoji('https://example.com/new.png')] });
		await response.promise;
		await nextTick();
		await nextTick();
		expect(customEmojis.value).toEqual([emoji('https://example.com/new.png')]);
		expect(customEmojisMap.get('test')?.url).toBe('https://example.com/new.png');
	});

	test('allows startup when fetching the initial catalog fails', async () => {
		mocks.fetch.mockRejectedValue(new Error('offline'));
		const { customEmojisReady, fetchCustomEmojisForBoot } = await import('@/custom-emojis.js');
		await customEmojisReady;
		await expect(fetchCustomEmojisForBoot()).resolves.toBeUndefined();
	});

	test('schedules refresh through warmup callback with hasCachedCatalog reflecting authoritative cache state', async () => {
		mocks.cache = [emoji('https://example.com/cached.png')];
		const cachedFetch = Promise.withResolvers<{ emojis: Misskey.entities.EmojiSimple[] }>();
		mocks.fetch.mockReturnValue(cachedFetch.promise);
		const scheduleWarmup = vi.fn((run: () => Promise<void>, _options: { hasCachedCatalog: boolean }) => {
			void run();
		});
		const { customEmojisReady, fetchCustomEmojisForBoot } = await import('@/custom-emojis.js');
		await customEmojisReady;
		await fetchCustomEmojisForBoot(scheduleWarmup);
		expect(scheduleWarmup).toHaveBeenCalledOnce();
		expect(scheduleWarmup).toHaveBeenCalledWith(expect.any(Function), { hasCachedCatalog: true });
		cachedFetch.resolve({ emojis: [emoji('https://example.com/refreshed.png')] });
		await cachedFetch.promise;

		vi.resetModules();
		mocks.cache = [];
		const emptyFetch = Promise.withResolvers<{ emojis: Misskey.entities.EmojiSimple[] }>();
		mocks.fetch.mockClear().mockReturnValue(emptyFetch.promise);
		const emptySchedule = vi.fn((run: () => Promise<void>, _options: { hasCachedCatalog: boolean }) => {
			void run();
		});
		const freshMod = await import('@/custom-emojis.js');
		await freshMod.customEmojisReady;
		await freshMod.fetchCustomEmojisForBoot(emptySchedule);
		expect(emptySchedule).toHaveBeenCalledOnce();
		expect(emptySchedule).toHaveBeenCalledWith(expect.any(Function), { hasCachedCatalog: false });
		await vi.waitFor(() => {
			expect(mocks.fetch).toHaveBeenCalledOnce();
		});
		emptyFetch.resolve({ emojis: [emoji('https://example.com/first.png')] });
		await emptyFetch.promise;
	});

	test('retains cached emojis when background refresh fails', async () => {
		mocks.cache = [emoji('https://example.com/old.png')];
		mocks.fetch.mockRejectedValue(new Error('offline'));
		const { customEmojis, customEmojisReady, fetchCustomEmojisForBoot } = await import('@/custom-emojis.js');
		await customEmojisReady;
		await fetchCustomEmojisForBoot();
		await nextTick();
		expect(customEmojis.value).toEqual(mocks.cache);
	});

	test('replays realtime emoji mutations that arrive while full refresh is in flight', async () => {
		let resolveFetch!: (value: { emojis: Misskey.entities.EmojiSimple[] }) => void;
		mocks.fetch.mockImplementationOnce(() => new Promise(resolve => { resolveFetch = resolve; }));
		const { addCustomEmoji, customEmojis, customEmojisReady, fetchCustomEmojis } = await import('@/custom-emojis.js');
		await customEmojisReady;
		const pending = fetchCustomEmojis();
		await nextTick();
		const added = { ...emoji('https://example.com/added.png'), name: 'added' };
		addCustomEmoji(added);
		resolveFetch({ emojis: [emoji('https://example.com/snapshot.png')] });
		await pending;
		expect(customEmojis.value.map(x => x.name)).toEqual(['added', 'test']);
	});

	test('skips JSON.stringify for unchanged references, invalidates cached tags, and indexes categories', async () => {
		const a = { name: 'alpha', aliases: ['tagA'], category: 'cat/sub', url: 'https://example.com/a.png' };
		const b = { name: 'beta', aliases: ['tagB'], category: null, url: 'https://example.com/b.png' };
		mocks.cache = [a, b];
		const { addCustomEmoji, customEmojiFolderRoot, customEmojiNamesByCategory, customEmojisReady, getCustomEmojiTags } = await import('@/custom-emojis.js');
		await customEmojisReady;
		expect(customEmojiNamesByCategory.value.get('cat/sub')).toEqual([':alpha:']);
		expect(customEmojiNamesByCategory.value.get('')).toEqual([':beta:']);
		expect(customEmojiFolderRoot.value.children.map(c => c.value)).toEqual(['cat', '']);
		expect(getCustomEmojiTags()).toEqual(['tagA', 'tagB']);

		const stringifySpy = vi.spyOn(JSON, 'stringify');
		try {
			addCustomEmoji({ name: 'gamma', aliases: ['tagC'], category: 'cat/sub', url: 'https://example.com/g.png' });
			await nextTick();
			expect(stringifySpy).not.toHaveBeenCalled();
			expect(customEmojiNamesByCategory.value.get('cat/sub')).toEqual([':gamma:', ':alpha:']);
			expect(getCustomEmojiTags()).toEqual(['tagC', 'tagA', 'tagB']);
		} finally {
			stringifySpy.mockRestore();
		}
	});

	test('replays mutations that occur before cached emojis finish hydrating', async () => {
		const a = { name: 'cached', aliases: [], category: null, url: 'https://example.com/cached.png' };
		const b = { name: 'added-early', aliases: [], category: null, url: 'https://example.com/early.png' };
		mocks.cache = [a];
		const { addCustomEmoji, customEmojis, customEmojisReady } = await import('@/custom-emojis.js');
		addCustomEmoji(b);
		await customEmojisReady;
		expect(customEmojis.value.map(x => x.name)).toEqual(['added-early', 'cached']);
	});

	test('skips JSON/IDB rewrite and renews timestamp when conditional GET returns 304 Not Modified', async () => {
		const cached = [emoji('https://example.com/cached.png')];
		mocks.cache = cached;
		mocks.lastFetchedAt = Date.now() - 1000 * 60 * 60 * 7;
		mocks.etag = 'W/"same-etag"';
		mocks.fetchConditional.mockResolvedValueOnce({ notModified: true, etag: 'W/"same-etag"' });

		const { customEmojis, customEmojisReady, fetchCustomEmojis } = await import('@/custom-emojis.js');
		await customEmojisReady;
		await fetchCustomEmojis();

		expect(mocks.fetchConditional).toHaveBeenCalledWith('emojis', {}, 'W/"same-etag"');
		expect(customEmojis.value).toEqual(cached);
		expect(mocks.set).toHaveBeenCalledWith('lastEmojisFetchedAt', expect.any(Number));
		expect(mocks.set).not.toHaveBeenCalledWith('emojis', expect.anything());
	});

	test.each([undefined, []])('schedules uncached full catalog fetch via warmup when early realtime mutation arrives with cache %s and fresh timestamp', async (cache) => {
		mocks.cache = cache;
		mocks.lastFetchedAt = Date.now();
		mocks.etag = 'W/"stale-etag"';
		const response = Promise.withResolvers<{ emojis: Misskey.entities.EmojiSimple[] }>();
		mocks.fetch.mockReturnValueOnce(response.promise);
		const scheduleWarmup = vi.fn((run: () => Promise<void>, _options: { hasCachedCatalog: boolean }) => {
			void run();
		});

		const { addCustomEmoji, customEmojis, customEmojisReady, fetchCustomEmojisForBoot } = await import('@/custom-emojis.js');
		await customEmojisReady;
		addCustomEmoji({ ...emoji('https://example.com/early.png'), name: 'early' });
		await fetchCustomEmojisForBoot(scheduleWarmup);

		expect(scheduleWarmup).toHaveBeenCalledOnce();
		expect(scheduleWarmup).toHaveBeenCalledWith(expect.any(Function), { hasCachedCatalog: false });
		await vi.waitFor(() => {
			expect(mocks.fetchConditional).toHaveBeenCalledWith('emojis', {}, null);
		});
		response.resolve({ emojis: [emoji('https://example.com/server.png')] });
		await vi.waitFor(() => {
			expect(customEmojis.value.map(x => x.name)).toEqual(['test']);
		});
	});

	test('preserves stored ETag and persists merged catalog when mutation arrives before non-empty hydration', async () => {
		mocks.cache = [{ name: 'cached', aliases: [], category: null, url: 'https://example.com/cached.png' }];
		mocks.etag = 'W/"old-etag"';
		mocks.lastFetchedAt = Date.now() - 1000 * 60 * 60 * 7;
		const { addCustomEmoji, customEmojis, customEmojisReady, fetchCustomEmojis } = await import('@/custom-emojis.js');
		addCustomEmoji({ name: 'early', aliases: [], category: null, url: 'https://example.com/early.png' });
		await customEmojisReady;

		expect(customEmojis.value.map(x => x.name)).toEqual(['early', 'cached']);
		expect(mocks.del).not.toHaveBeenCalledWith('emojisEtag');
		expect(mocks.set).toHaveBeenCalledWith('emojis', customEmojis.value);

		mocks.fetchConditional.mockResolvedValueOnce({ notModified: true, etag: 'W/"old-etag"' });
		await fetchCustomEmojis();
		expect(mocks.fetchConditional).toHaveBeenCalledWith('emojis', {}, 'W/"old-etag"');
	});

	test('preserves ETag across add, update, and remove WS mutations and clears it when emptied or IDB write fails', async () => {
		const alpha = { name: 'alpha', aliases: [], category: null, url: 'https://example.com/alpha.png' };
		const beta = { name: 'beta', aliases: [], category: null, url: 'https://example.com/beta.png' };
		mocks.cache = [alpha, beta];
		mocks.etag = 'W/"etag-v1"';
		mocks.lastFetchedAt = Date.now() - 1000 * 60 * 60 * 7;
		const { addCustomEmoji, updateCustomEmojis, removeCustomEmojis, customEmojis, customEmojisReady, fetchCustomEmojis } = await import('@/custom-emojis.js');
		await customEmojisReady;

		addCustomEmoji({ name: 'gamma', aliases: [], category: null, url: 'https://example.com/gamma.png' });
		updateCustomEmojis([{ name: 'alpha', aliases: ['a'], category: null, url: 'https://example.com/alpha-2.png' }]);
		removeCustomEmojis([beta]);
		await Promise.resolve();
		expect(customEmojis.value.map(x => x.name)).toEqual(['gamma', 'alpha']);
		expect(customEmojis.value.find(x => x.name === 'alpha')?.url).toBe('https://example.com/alpha-2.png');
		expect(mocks.del).not.toHaveBeenCalledWith('emojisEtag');

		mocks.fetchConditional.mockResolvedValueOnce({
			notModified: false,
			data: { emojis: [alpha, beta] },
			etag: 'W/"etag-v2"',
		});
		await fetchCustomEmojis();
		expect(mocks.fetchConditional).toHaveBeenCalledWith('emojis', {}, 'W/"etag-v1"');
		expect(mocks.set).toHaveBeenCalledWith('emojisEtag', 'W/"etag-v2"');

		removeCustomEmojis([alpha, beta]);
		await Promise.resolve();
		expect(customEmojis.value).toEqual([]);
		expect(mocks.del).toHaveBeenCalledWith('emojisEtag');

		mocks.del.mockClear();
		mocks.set.mockRejectedValueOnce(new Error('QuotaExceededError'));
		addCustomEmoji(alpha);
		await vi.waitFor(() => {
			expect(mocks.del).toHaveBeenCalledWith('emojisEtag');
		});
	});

	test('cancels queued boot warmup and deduplicates immediate foreground catalog fetch when opening emoji UI cold', async () => {
		mocks.cache = [];
		const cancelBoot = vi.fn();
		const deferred = Promise.withResolvers<{ notModified: false; data: { emojis: Misskey.entities.EmojiSimple[] }; etag: string }>();
		mocks.fetchConditional.mockReturnValueOnce(deferred.promise);
		const scheduleWarmup = vi.fn((_run: () => Promise<void>, _options: { hasCachedCatalog: boolean }) => cancelBoot);

		const { customEmojis, customEmojisReady, ensureCustomEmojisCatalog, fetchCustomEmojisForBoot } = await import('@/custom-emojis.js');
		await customEmojisReady;
		await fetchCustomEmojisForBoot(scheduleWarmup);
		expect(scheduleWarmup).toHaveBeenCalledWith(expect.any(Function), { hasCachedCatalog: false });

		const req1 = ensureCustomEmojisCatalog();
		const req2 = ensureCustomEmojisCatalog();
		await vi.waitFor(() => {
			expect(mocks.fetchConditional).toHaveBeenCalledTimes(1);
		});
		expect(cancelBoot).toHaveBeenCalledOnce();
		expect(mocks.fetchConditional).toHaveBeenCalledWith('emojis', {}, null, { priority: 'auto' });

		deferred.resolve({ notModified: false, data: { emojis: [emoji('https://example.com/fg.png')] }, etag: 'W/"fg-etag"' });
		await Promise.all([req1, req2]);
		expect(customEmojis.value).toEqual([emoji('https://example.com/fg.png')]);
	});

	test('skips repeated foreground catalog fetches after an authoritative empty catalog response within TTL', async () => {
		mocks.cache = [];
		mocks.fetchConditional.mockResolvedValueOnce({ notModified: false, data: { emojis: [] }, etag: 'W/"empty-etag"' });

		const { customEmojis, customEmojisReady, ensureCustomEmojisCatalog } = await import('@/custom-emojis.js');
		await customEmojisReady;
		await ensureCustomEmojisCatalog();
		expect(customEmojis.value).toEqual([]);
		expect(mocks.fetchConditional).toHaveBeenCalledTimes(1);

		await ensureCustomEmojisCatalog();
		expect(mocks.fetchConditional).toHaveBeenCalledTimes(1);
	});
});
