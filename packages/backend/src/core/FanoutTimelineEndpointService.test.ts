/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { FanoutTimelineEndpointService } from './FanoutTimelineEndpointService.js';

function createHarness(opts: {
	getMulti: () => Promise<string[][]>;
	userMutingsFetch: () => Promise<Set<string>>;
}) {
	const dbFallback = vi.fn(async () => [{ id: 'db-note-1' } as never]);
	const cacheService = {
		userMutingsCache: { fetch: vi.fn(opts.userMutingsFetch) },
		renoteMutingsCache: { fetch: vi.fn(async () => new Set<string>()) },
		userBlockedCache: { fetch: vi.fn(async () => new Set<string>()) },
		userProfileCache: { fetch: vi.fn(async () => ({ mutedInstances: [] })) },
	};
	const channelMutingService = {
		mutingChannelsCache: { fetch: vi.fn(async () => new Set<string>()) },
	};
	const fanoutTimelineService = {
		getMulti: vi.fn(opts.getMulti),
	};

	const svc = new FanoutTimelineEndpointService(
		{} as never,
		{ blockedHosts: [], ugcVisibilityForVisitor: 'all' } as never,
		{} as never,
		cacheService as never,
		fanoutTimelineService as never,
		{} as never,
		channelMutingService as never,
	);

	return { svc, dbFallback };
}

describe('FanoutTimelineEndpointService.getMiNotes', () => {
	test('falls back to DB without unhandledRejection when filter cache rejects', async () => {
		const unhandled: unknown[] = [];
		const onUnhandled = (reason: unknown) => {
			unhandled.push(reason);
		};
		process.on('unhandledRejection', onUnhandled);
		try {
			const { svc, dbFallback } = createHarness({
				getMulti: async () => [[]],
				userMutingsFetch: async () => {
					await Promise.resolve();
					throw new Error('redis-cache-unavailable');
				},
			});

			const notes = await svc.getMiNotes({
				untilId: null,
				sinceId: null,
				limit: 10,
				allowPartial: false,
				me: { id: 'viewer-1' },
				useDbFallback: true,
				redisTimelines: ['homeTimeline:viewer-1'],
				excludePureRenotes: false,
				dbFallback,
			});

			await new Promise(resolve => setTimeout(resolve, 20));

			expect(dbFallback).toHaveBeenCalledOnce();
			expect(notes).toEqual([{ id: 'db-note-1' }]);
			expect(unhandled).toEqual([]);
		} finally {
			process.off('unhandledRejection', onUnhandled);
		}
	});

	test('propagates getMulti rejection without unhandledRejection when filter cache also rejects', async () => {
		const unhandled: unknown[] = [];
		const onUnhandled = (reason: unknown) => {
			unhandled.push(reason);
		};
		process.on('unhandledRejection', onUnhandled);
		try {
			const { svc, dbFallback } = createHarness({
				getMulti: async () => {
					await new Promise(resolve => setTimeout(resolve, 5));
					throw new Error('fanout-redis-failed');
				},
				userMutingsFetch: async () => {
					throw new Error('filter-cache-failed');
				},
			});

			await expect(svc.getMiNotes({
				untilId: null,
				sinceId: null,
				limit: 10,
				allowPartial: false,
				me: { id: 'viewer-1' },
				useDbFallback: true,
				redisTimelines: ['homeTimeline:viewer-1'],
				excludePureRenotes: false,
				dbFallback,
			})).rejects.toThrow('fanout-redis-failed');

			await new Promise(resolve => setTimeout(resolve, 20));

			expect(dbFallback).not.toHaveBeenCalled();
			expect(unhandled).toEqual([]);
		} finally {
			process.off('unhandledRejection', onUnhandled);
		}
	});

	test('propagates filter cache error when Redis fanout list is non-empty', async () => {
		const { svc, dbFallback } = createHarness({
			getMulti: async () => [['note-1']],
			userMutingsFetch: async () => {
				throw new Error('filter-cache-failed');
			},
		});

		await expect(svc.getMiNotes({
			untilId: null,
			sinceId: null,
			limit: 10,
			allowPartial: false,
			me: { id: 'viewer-1' },
			useDbFallback: true,
			redisTimelines: ['homeTimeline:viewer-1'],
			excludePureRenotes: false,
			dbFallback,
		})).rejects.toThrow('filter-cache-failed');

		expect(dbFallback).not.toHaveBeenCalled();
	});
});
