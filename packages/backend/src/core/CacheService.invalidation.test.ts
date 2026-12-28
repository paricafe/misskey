/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { CacheService } from './CacheService.js';

describe('CacheService cross-worker L1 invalidation', () => {
	test('invalidates local and Redis caches on mute, renoteUnmute, unfollow, and updateUserProfile events so next fetch loads fresh DB state', async () => {
		const redisStore = new Map<string, string>();
		const redisClient = {
			get: vi.fn(async (key: string) => redisStore.get(key) ?? null),
			mget: vi.fn(async (...keys: string[]) => keys.map(k => redisStore.get(k) ?? null)),
			set: vi.fn(async (key: string, val: string) => {
				redisStore.set(key, val);
				return 'OK';
			}),
			del: vi.fn(async (key: string) => {
				redisStore.delete(key);
				return 1;
			}),
			eval: vi.fn(async (script: string, _n: number, versionKey: string, dataKey: string, ...argv: string[]) => {
				if (script.includes("redis.call('DEL', KEYS[2])")) {
					const next = Number.parseInt(redisStore.get(versionKey) ?? '0', 10) + 1;
					redisStore.set(versionKey, String(next));
					redisStore.delete(dataKey);
					return 1;
				}
				if (script.includes('if cur ~= ARGV[1]')) {
					if ((redisStore.get(versionKey) ?? '0') !== argv[0]) return 0;
					redisStore.set(dataKey, argv[1]);
					return 1;
				}
				const next = Number.parseInt(redisStore.get(versionKey) ?? '0', 10) + 1;
				redisStore.set(versionKey, String(next));
				redisStore.set(dataKey, argv[0]);
				return 1;
			}),
		};
		let onMessage: ((channel: string, message: string) => void) | undefined;
		const redisForSub = {
			on: vi.fn((event: string, listener: (channel: string, message: string) => void) => {
				if (event === 'message') onMessage = listener;
			}),
			off: vi.fn(),
			subscribe: vi.fn(),
		};

		const mutingsFind = vi.fn()
			.mockResolvedValueOnce([{ muteeId: 'target-1' }])
			.mockResolvedValueOnce([{ muteeId: 'target-1' }, { muteeId: 'target-9' }]);
		const renoteMutingsFind = vi.fn()
			.mockResolvedValueOnce([{ muteeId: 'target-2' }])
			.mockResolvedValueOnce([]);
		const followingsFind = vi.fn()
			.mockResolvedValueOnce([{ followeeId: 'target-3', withReplies: false }])
			.mockResolvedValueOnce([]);
		const profileFind = vi.fn()
			.mockResolvedValueOnce({ userId: 'u1', mutedInstances: ['old.example'] })
			.mockResolvedValueOnce({ userId: 'u1', mutedInstances: ['new.example'] });

		const service = new CacheService(
			redisClient as never,
			redisForSub as never,
			{ findOneBy: vi.fn() } as never,
			{ findOneByOrFail: profileFind } as never,
			{ find: mutingsFind } as never,
			{ find: vi.fn().mockResolvedValue([]) } as never,
			{ find: renoteMutingsFind } as never,
			{ find: followingsFind } as never,
			{} as never,
			{ isLocalUser: () => true } as never,
			{} as never,
		);

		const emit = (type: string, body: unknown) => {
			onMessage?.('misskey:internal', JSON.stringify({
				channel: 'internal',
				message: { type, body },
			}));
		};

		try {
			expect(await service.userMutingsCache.fetch('u1')).toEqual(new Set(['target-1']));
			expect(await service.renoteMutingsCache.fetch('u1')).toEqual(new Set(['target-2']));
			expect(await service.userFollowingsCache.fetch('u1')).toEqual({ 'target-3': { withReplies: false } });
			expect((await service.userProfileCache.fetch('u1')).mutedInstances).toEqual(['old.example']);

			emit('mute', { muterId: 'u1', muteeId: 'target-9' });
			emit('renoteUnmute', { muterId: 'u1', muteeId: 'target-2' });
			emit('unfollow', { followerId: 'u1', followeeId: 'target-3' });
			emit('updateUserProfile', { userId: 'u1' });

			await vi.waitFor(() => {
				expect(redisStore.has('kvcache:userMutings:u1')).toBe(false);
				expect(redisStore.has('kvcache:renoteMutings:u1')).toBe(false);
				expect(redisStore.has('kvcache:userFollowings:u1')).toBe(false);
				expect(redisStore.has('kvcache:userProfile:u1')).toBe(false);
			});

			expect(await service.userMutingsCache.fetch('u1')).toEqual(new Set(['target-1', 'target-9']));
			expect(await service.renoteMutingsCache.fetch('u1')).toEqual(new Set());
			expect(await service.userFollowingsCache.fetch('u1')).toEqual({});
			expect((await service.userProfileCache.fetch('u1')).mutedInstances).toEqual(['new.example']);

			expect(mutingsFind).toHaveBeenCalledTimes(2);
			expect(renoteMutingsFind).toHaveBeenCalledTimes(2);
			expect(followingsFind).toHaveBeenCalledTimes(2);
			expect(profileFind).toHaveBeenCalledTimes(2);
		} finally {
			service.dispose();
		}
	});

	test('localUserUpdated updates matching bounded uriPersonCache entries without infinite iteration', async () => {
		const redisClient = {
			get: vi.fn().mockResolvedValue(null),
			set: vi.fn().mockResolvedValue('OK'),
			del: vi.fn().mockResolvedValue(1),
		};
		let onMessage: ((channel: string, message: string) => void) | undefined;
		const redisForSub = {
			on: vi.fn((event: string, listener: (channel: string, message: string) => void) => {
				if (event === 'message') onMessage = listener;
			}),
			off: vi.fn(),
			subscribe: vi.fn(),
		};

		const updatedUser = { id: 'u1', name: 'Updated', token: 'tok-1', isDeleted: false };
		const usersRepo = { findOneBy: vi.fn().mockResolvedValue(updatedUser) };

		const service = new CacheService(
			redisClient as never,
			redisForSub as never,
			usersRepo as never,
			{ findOneByOrFail: vi.fn() } as never,
			{ find: vi.fn().mockResolvedValue([]) } as never,
			{ find: vi.fn().mockResolvedValue([]) } as never,
			{ find: vi.fn().mockResolvedValue([]) } as never,
			{ find: vi.fn().mockResolvedValue([]) } as never,
			{} as never,
			{ isLocalUser: () => true } as never,
			{} as never,
		);

		try {
			service.uriPersonCache.set('https://example.com/users/u1', { id: 'u1', name: 'Old' } as never);

			onMessage?.('misskey:internal', JSON.stringify({
				channel: 'internal',
				message: { type: 'localUserUpdated', body: { id: 'u1' } },
			}));
			await vi.waitFor(() => {
				expect(service.uriPersonCache.get('https://example.com/users/u1')?.name).toBe('Updated');
			});
		} finally {
			service.dispose();
		}
	});

	test('synchronously evicts auth caches on suspend/delete/token-rotation before async awaits and blocks stale localUserUpdated writebacks', async () => {
		let resolveRedisGet!: (v: string | null) => void;
		const redisGetPromise = new Promise<string | null>(res => { resolveRedisGet = res; });
		const redisClient = {
			get: vi.fn().mockReturnValue(redisGetPromise),
			set: vi.fn().mockResolvedValue('OK'),
			del: vi.fn().mockResolvedValue(1),
		};
		let onMessage: ((channel: string, message: string) => void) | undefined;
		const redisForSub = {
			on: vi.fn((event: string, listener: (channel: string, message: string) => void) => {
				if (event === 'message') onMessage = listener;
			}),
			off: vi.fn(),
			subscribe: vi.fn(),
		};

		let resolveFindUser!: (u: unknown) => void;
		const findUserPromise = new Promise(res => { resolveFindUser = res; });
		const usersRepo = { findOneBy: vi.fn().mockReturnValue(findUserPromise) };

		const service = new CacheService(
			redisClient as never,
			redisForSub as never,
			usersRepo as never,
			{ findOneByOrFail: vi.fn() } as never,
			{ find: vi.fn().mockResolvedValue([]) } as never,
			{ find: vi.fn().mockResolvedValue([]) } as never,
			{ find: vi.fn().mockResolvedValue([]) } as never,
			{ find: vi.fn().mockResolvedValue([]) } as never,
			{} as never,
			{ isLocalUser: () => true } as never,
			{} as never,
		);

		const emit = (type: string, body: unknown) => {
			onMessage?.('misskey:internal', JSON.stringify({
				channel: 'internal',
				message: { type, body },
			}));
		};

		try {
			const aliceOld = { id: 'u1', token: 'old-tok', isSuspended: false, isDeleted: false } as never;
			service.userByIdCache.set('u1', aliceOld);
			service.localUserByIdCache.set('u1', aliceOld);
			service.localUserByNativeTokenCache.set('old-tok', aliceOld);

			// 1) localUserUpdated 挂起等待 DB 返回旧快照，期间发生 userTokenRegenerated
			emit('localUserUpdated', { id: 'u1' });
			resolveRedisGet(null);
			await vi.waitFor(() => expect(usersRepo.findOneBy).toHaveBeenCalledTimes(1));

			emit('userTokenRegenerated', { id: 'u1', oldToken: 'old-tok', newToken: 'new-tok' });
			expect(service.localUserByNativeTokenCache.get('old-tok')).toBeUndefined();
			expect(service.localUserByIdCache.get('u1')).toBeUndefined();

			// 旧快照到达，不可复活 old-tok 或覆盖失效状态
			resolveFindUser(aliceOld);
			await Promise.resolve();
			await Promise.resolve();
			expect(service.localUserByNativeTokenCache.get('old-tok')).toBeUndefined();
			expect(service.localUserByIdCache.get('u1')).toBeUndefined();

			// 2) userChangeSuspendedState 在异步 profile 失效完成前即同步驱逐认证缓存
			service.localUserByNativeTokenCache.set('cur-tok', aliceOld);
			service.localUserByIdCache.set('u1', aliceOld);
			redisClient.get.mockReturnValueOnce(new Promise(() => {}));
			emit('userChangeSuspendedState', { id: 'u1', isSuspended: true });
			expect(service.localUserByNativeTokenCache.get('cur-tok')).toBeUndefined();
			expect(service.localUserByIdCache.get('u1')).toBeUndefined();

			// 3) 冷缓存并发 fetch 期间发生删号，未完成的 fetch 不可回填 isDeleted: false
			let resolveColdFetch!: (u: unknown) => void;
			const coldFetchPromise = new Promise(res => { resolveColdFetch = res; });
			const inflight = service.localUserByNativeTokenCache.fetch('cold-tok', () => coldFetchPromise as never);
			await Promise.resolve();

			redisClient.get.mockResolvedValueOnce(null);
			emit('userChangeDeletedState', { id: 'u1', isDeleted: true });
			resolveColdFetch({ id: 'u1', token: 'cold-tok', isSuspended: false, isDeleted: false });
			await inflight;
			expect(service.localUserByNativeTokenCache.get('cold-tok')).toBeUndefined();
		} finally {
			service.dispose();
		}
	});
});
