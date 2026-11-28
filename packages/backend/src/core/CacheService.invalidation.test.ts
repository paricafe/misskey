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
			set: vi.fn(async (key: string, val: string) => {
				redisStore.set(key, val);
				return 'OK';
			}),
			del: vi.fn(async (key: string) => {
				redisStore.delete(key);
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
});
