/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { EventEmitter } from 'node:events';
import { describe, expect, test, vi } from 'vitest';
import { ChannelFollowingService } from './ChannelFollowingService.js';
import { ChannelMutingService } from './ChannelMutingService.js';

function createSharedInfra() {
	const redisStore = new Map<string, string>();
	const redisClient = {
		get: vi.fn(async (k: string) => redisStore.get(k) ?? null),
		set: vi.fn(async (k: string, v: string) => { redisStore.set(k, v); return 'OK'; }),
		del: vi.fn(async (k: string) => Number(redisStore.delete(k))),
		incr: vi.fn(async (k: string) => {
			const next = Number.parseInt(redisStore.get(k) ?? '0', 10) + 1;
			redisStore.set(k, String(next));
			return next;
		}),
		mget: vi.fn(async (...keys: string[]) => keys.map(k => redisStore.get(k) ?? null)),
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

	const bus = new EventEmitter();
	const createSub = () => Object.assign(new EventEmitter(), {
		subscribe: vi.fn(async () => 1),
		unsubscribe: vi.fn(async () => 0),
	});

	const forwardToSubs = (subs: ReturnType<typeof createSub>[]) => ({
		publishInternalEvent: vi.fn((type: string, body: unknown) => {
			for (const sub of subs) {
				sub.emit('message', 'local.example', JSON.stringify({ channel: 'internal', message: { type, body } }));
			}
		}),
	});

	return { redisClient, createSub, forwardToSubs, bus };
}

describe('ChannelMutingService & ChannelFollowingService cache invalidation', () => {
	test('ChannelMutingService.mute and unmute invalidate cache synchronously for immediate reads', async () => {
		const { redisClient, createSub, forwardToSubs } = createSharedInfra();
		const sub = createSub();
		const rows: Array<{ id: string; userId: string; channelId: string; expiresAt: Date | null }> = [];
		let idSeq = 0;
		const channelMutingRepository = {
			find: vi.fn(async () => rows),
			insert: vi.fn(async (row: { id: string; userId: string; channelId: string; expiresAt?: Date | null }) => {
				rows.push({ id: row.id, userId: row.userId, channelId: row.channelId, expiresAt: row.expiresAt ?? null });
			}),
			delete: vi.fn(async (where: { userId?: string; channelId?: string }) => {
				for (let i = rows.length - 1; i >= 0; i--) {
					if (rows[i].userId === where.userId && rows[i].channelId === where.channelId) rows.splice(i, 1);
				}
			}),
		};
		const svc = new ChannelMutingService(
			redisClient as never,
			sub as never,
			{} as never,
			channelMutingRepository as never,
			{ gen: () => `cm-${++idSeq}` } as never,
			forwardToSubs([sub]) as never,
		);

		try {
			expect([...await svc.mutingChannelsCache.fetch('u1')]).toEqual([]);

			await svc.mute({ requestUserId: 'u1', targetChannelId: 'ch1' });
			expect([...await svc.mutingChannelsCache.fetch('u1')]).toEqual(['ch1']);
			await expect(svc.isMuted({ requestUserId: 'u1', targetChannelId: 'ch1' })).resolves.toBe(true);

			await svc.unmute({ requestUserId: 'u1', targetChannelId: 'ch1' });
			expect([...await svc.mutingChannelsCache.fetch('u1')]).toEqual([]);
			await expect(svc.isMuted({ requestUserId: 'u1', targetChannelId: 'ch1' })).resolves.toBe(false);
		} finally {
			svc.dispose();
		}
	});

	test('ChannelFollowingService.follow and unfollow invalidate cache synchronously for immediate reads', async () => {
		const { redisClient, createSub, forwardToSubs } = createSharedInfra();
		const sub = createSub();
		const rows: Array<{ id: string; followerId: string; followeeId: string }> = [];
		let idSeq = 0;
		const channelFollowingsRepository = {
			find: vi.fn(async () => rows),
			insert: vi.fn(async (row: { id: string; followerId: string; followeeId: string }) => {
				rows.push(row);
			}),
			delete: vi.fn(async (where: { followerId: string; followeeId: string }) => {
				for (let i = rows.length - 1; i >= 0; i--) {
					if (rows[i].followerId === where.followerId && rows[i].followeeId === where.followeeId) rows.splice(i, 1);
				}
			}),
		};
		const svc = new ChannelFollowingService(
			redisClient as never,
			sub as never,
			{} as never,
			channelFollowingsRepository as never,
			{ gen: () => `cf-${++idSeq}` } as never,
			forwardToSubs([sub]) as never,
		);

		try {
			expect([...await svc.userFollowingChannelsCache.fetch('u1')]).toEqual([]);

			await svc.follow({ id: 'u1' } as never, { id: 'ch1' } as never);
			expect([...await svc.userFollowingChannelsCache.fetch('u1')]).toEqual(['ch1']);

			await svc.unfollow({ id: 'u1' } as never, { id: 'ch1' } as never);
			expect([...await svc.userFollowingChannelsCache.fetch('u1')]).toEqual([]);
		} finally {
			svc.dispose();
		}
	});

	test('ChannelMutingService.eraseExpiredMutings clears Redis and broadcasts unmuteChannel to invalidate web worker L1', async () => {
		const { redisClient, createSub, forwardToSubs } = createSharedInfra();
		const queueSub = createSub();
		const webSub = createSub();
		const rows = [
			{ id: 'exp-1', userId: 'u1', channelId: 'ch-expired', expiresAt: new Date(Date.now() - 60_000) },
		];
		const channelMutingRepository = {
			find: vi.fn(async () => rows),
			createQueryBuilder: vi.fn(() => ({
				where: vi.fn().mockReturnThis(),
				getMany: vi.fn(async () => [...rows]),
			})),
			delete: vi.fn(async () => {
				rows.length = 0;
			}),
		};
		const globalEventService = forwardToSubs([queueSub, webSub]);
		const queueSvc = new ChannelMutingService(
			redisClient as never,
			queueSub as never,
			{} as never,
			channelMutingRepository as never,
			{ gen: () => 'unused' } as never,
			globalEventService as never,
		);
		const webSvc = new ChannelMutingService(
			redisClient as never,
			webSub as never,
			{} as never,
			channelMutingRepository as never,
			{ gen: () => 'unused' } as never,
			globalEventService as never,
		);

		try {
			expect([...await webSvc.mutingChannelsCache.fetch('u1')]).toEqual(['ch-expired']);

			await queueSvc.eraseExpiredMutings();
			await new Promise(resolve => setTimeout(resolve, 10));

			expect(globalEventService.publishInternalEvent).toHaveBeenCalledWith('unmuteChannel', {
				userId: 'u1',
				channelId: 'ch-expired',
			});
			expect([...await webSvc.mutingChannelsCache.fetch('u1')]).toEqual([]);
		} finally {
			queueSvc.dispose();
			webSvc.dispose();
		}
	});
});
