/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { MemoryKVCache, MemorySingleCache, RedisKVCache, RedisSingleCache } from './cache.js';

describe('MemoryKVCache', () => {
	test('evicts LRU entry in O(1) without calling full-table gc() on every bounded set()', () => {
		const cache = new MemoryKVCache<number>(60_000, 2);
		const gcSpy = vi.spyOn(cache, 'gc');
		try {
			cache.set('a', 1);
			cache.set('b', 2);
			expect(cache.get('a')).toBe(1);
			cache.set('c', 3);

			expect(gcSpy).not.toHaveBeenCalled();
			expect(cache.get('b')).toBeUndefined();
			expect(cache.get('a')).toBe(1);
			expect(cache.get('c')).toBe(3);
		} finally {
			cache.dispose();
		}
	});
});

describe('MemorySingleCache', () => {
	test('coalesces concurrent fetches into one fetcher invocation', async () => {
		const cache = new MemorySingleCache<string>(60_000);
		let resolveFetch!: (value: string) => void;
		const fetcher = vi.fn(() => new Promise<string>(resolve => {
			resolveFetch = resolve;
		}));

		const p1 = cache.fetch(fetcher);
		const p2 = cache.fetch(fetcher);
		await Promise.resolve();

		expect(fetcher).toHaveBeenCalledTimes(1);
		resolveFetch('fresh');

		await expect(Promise.all([p1, p2])).resolves.toEqual(['fresh', 'fresh']);
		expect(cache.get()).toBe('fresh');
	});

	test('discards stale in-flight fetch results invalidated by delete()', async () => {
		const cache = new MemorySingleCache<string>(60_000);
		let resolveOld!: (value: string) => void;
		const oldFetcher = vi.fn(() => new Promise<string>(resolve => {
			resolveOld = resolve;
		}));

		const inFlight = cache.fetch(oldFetcher);
		await Promise.resolve();
		cache.delete();
		resolveOld('stale');

		await expect(inFlight).resolves.toBe('stale');
		expect(cache.get()).toBeUndefined();

		const freshValue = await cache.fetch(async () => 'new');
		expect(freshValue).toBe('new');
		expect(cache.get()).toBe('new');
	});
});

describe('RedisKVCache and RedisSingleCache two-worker invalidation', () => {
	function createRedisMock() {
		const store = new Map<string, string>();
		return {
			store,
			client: {
				get: vi.fn(async (key: string) => store.get(key) ?? null),
				mget: vi.fn(async (...keys: string[]) => keys.map(key => store.get(key) ?? null)),
				set: vi.fn(async (key: string, val: string) => {
					store.set(key, val);
					return 'OK';
				}),
				del: vi.fn(async (key: string) => {
					store.delete(key);
					return 1;
				}),
				eval: vi.fn(async (script: string, _numKeys: number, versionKey: string, dataKey: string, arg1: string, arg2?: string) => {
					if (script.includes('local cur =')) {
						const cur = store.get(versionKey) ?? '0';
						if (cur !== arg1) return 0;
						store.set(dataKey, arg2 ?? '');
						return 1;
					}
					const nextVer = String((Number.parseInt(store.get(versionKey) ?? '0', 10) || 0) + 1);
					store.set(versionKey, nextVer);
					if (script.includes("redis.call('DEL'")) {
						store.delete(dataKey);
					} else {
						store.set(dataKey, arg1);
					}
					return 1;
				}),
			},
		};
	}

	test('RedisKVCache delete-on-mutation + delete-on-event prevents stale reader writeback across two workers', async () => {
		const { client } = createRedisMock();
		let dbState: Record<string, { withReplies: boolean }> = { target: { withReplies: true } };
		let resolveSlowRead!: (val: Record<string, { withReplies: boolean }>) => void;

		const workerAFetcher = vi.fn()
			.mockImplementationOnce(() => new Promise<Record<string, { withReplies: boolean }>>(resolve => {
				resolveSlowRead = resolve;
			}))
			.mockImplementation(async () => ({ ...dbState }));
		const workerBFetcher = vi.fn(async () => ({ ...dbState }));

		const workerA = new RedisKVCache<Record<string, { withReplies: boolean }>>(client as never, 'userFollowings', {
			lifetime: 60_000,
			memoryCacheLifetime: 60_000,
			memoryCacheLimit: 100,
			fetcher: workerAFetcher,
			toRedisConverter: v => JSON.stringify(v),
			fromRedisConverter: v => JSON.parse(v),
		});
		const workerB = new RedisKVCache<Record<string, { withReplies: boolean }>>(client as never, 'userFollowings', {
			lifetime: 60_000,
			memoryCacheLifetime: 60_000,
			memoryCacheLimit: 100,
			fetcher: workerBFetcher,
			toRedisConverter: v => JSON.stringify(v),
			fromRedisConverter: v => JSON.parse(v),
		});

		try {
			const slowRead = workerA.fetch('u1');
			await vi.waitFor(() => {
				expect(workerAFetcher).toHaveBeenCalledTimes(1);
			});

			dbState = {};
			await workerB.delete('u1');
			await workerB.delete('u1');

			resolveSlowRead({ target: { withReplies: true } });
			await slowRead;

			await expect(workerB.fetch('u1')).resolves.toEqual({});

			await workerA.delete('u1');
			await expect(workerA.fetch('u1')).resolves.toEqual({});
			await expect(workerB.fetch('u1')).resolves.toEqual({});
		} finally {
			workerA.dispose();
			workerB.dispose();
		}
	});

	test('RedisSingleCache delete-on-mutation + delete-on-event prevents stale reader writeback across two workers', async () => {
		const { client } = createRedisMock();
		let dbRules = [{ name: 'blob', roles: [] as string[] }];
		let resolveSlowRead!: (val: Array<{ name: string; roles: string[] }>) => void;

		const workerAFetcher = vi.fn()
			.mockImplementationOnce(() => new Promise<Array<{ name: string; roles: string[] }>>(resolve => {
				resolveSlowRead = resolve;
			}))
			.mockImplementation(async () => dbRules);
		const workerBFetcher = vi.fn(async () => dbRules);

		const workerA = new RedisSingleCache<Array<{ name: string; roles: string[] }>>(client as never, 'localEmojis', {
			lifetime: 60_000,
			memoryCacheLifetime: 60_000,
			fetcher: workerAFetcher,
			toRedisConverter: v => JSON.stringify(v),
			fromRedisConverter: v => JSON.parse(v),
		});
		const workerB = new RedisSingleCache<Array<{ name: string; roles: string[] }>>(client as never, 'localEmojis', {
			lifetime: 60_000,
			memoryCacheLifetime: 60_000,
			fetcher: workerBFetcher,
			toRedisConverter: v => JSON.stringify(v),
			fromRedisConverter: v => JSON.parse(v),
		});

		const slowRead = workerA.fetch();
		await vi.waitFor(() => {
			expect(workerAFetcher).toHaveBeenCalledTimes(1);
		});

		dbRules = [{ name: 'blob', roles: ['admin'] }];
		await workerB.delete();
		await workerB.delete();

		resolveSlowRead([{ name: 'blob', roles: [] }]);
		await slowRead;

		await expect(workerB.fetch()).resolves.toEqual([{ name: 'blob', roles: ['admin'] }]);

		await workerA.delete();
		await expect(workerA.fetch()).resolves.toEqual([{ name: 'blob', roles: ['admin'] }]);
		await expect(workerB.fetch()).resolves.toEqual([{ name: 'blob', roles: ['admin'] }]);
	});
});
