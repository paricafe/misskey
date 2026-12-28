/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { CustomEmojiService } from './CustomEmojiService.js';

describe('CustomEmojiService local catalog snapshot and cross-worker invalidation', () => {
	function createService(redisStore: Map<string, string>, emojis: any[]) {
		let onMessage: ((channel: string, message: string) => void) | undefined;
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
		const redisForSub = {
			on: vi.fn((event: string, listener: (channel: string, message: string) => void) => {
				if (event === 'message') onMessage = listener;
			}),
			off: vi.fn(),
			subscribe: vi.fn(),
		};
		const emojisRepository = {
			find: vi.fn(async () => emojis),
			findOneBy: vi.fn(async (where: { id?: string }) => emojis.find(e => e.id === where.id) ?? null),
			findOneByOrFail: vi.fn(async ({ id }: { id: string }) => emojis.find(e => e.id === id)),
			update: vi.fn().mockResolvedValue(undefined),
		};
		const emojiEntityService = {
			packSimpleMany: vi.fn(async (list: any[]) => list.map(e => ({
				name: e.name,
				category: e.category,
				url: e.publicUrl,
				aliases: e.aliases ?? [],
			}))),
			packDetailed: vi.fn(async (e: any) => e),
		};
		const globalEventService = {
			publishInternalEvent: vi.fn(),
			publishBroadcastStream: vi.fn(),
		};

		const service = new CustomEmojiService(
			redisClient as never,
			redisForSub as never,
			emojisRepository as never,
			{ isSelfHost: () => false, toPunyNullable: (h: string | null) => h } as never,
			{} as never,
			emojiEntityService as never,
			{ log: vi.fn() } as never,
			globalEventService as never,
		);

		return {
			service,
			emojisRepository,
			emojiEntityService,
			globalEventService,
			emitLocalEmojisUpdated: () => onMessage?.('misskey:internal', JSON.stringify({
				channel: 'internal',
				message: { type: 'localEmojisUpdated', body: {} },
			})),
		};
	}

	test('sorts local emojis matching LOWER(category) ASC NULLS LAST, LOWER(name) ASC and caches snapshot + ETag', async () => {
		const redisStore = new Map<string, string>();
		const { service, emojisRepository, emojiEntityService } = createService(redisStore, [
			{ id: '1', name: 'zeta', category: null, publicUrl: 'https://e/zeta.png', aliases: [] },
			{ id: '2', name: 'Beta', category: 'animals', publicUrl: 'https://e/beta.png', aliases: [] },
			{ id: '3', name: 'alpha', category: 'Animals', publicUrl: 'https://e/alpha.png', aliases: [] },
			{ id: '4', name: 'aaa', category: null, publicUrl: 'https://e/aaa.png', aliases: [] },
		]);

		try {
			const first = await service.getPublicLocalEmojisSnapshot();
			const second = await service.getPublicLocalEmojisSnapshot();

			expect(first.emojis.map(e => e.name)).toEqual(['alpha', 'Beta', 'aaa', 'zeta']);
			expect(first.etag).toMatch(/^W\/"[A-Za-z0-9_-]+"$/);
			expect(second).toBe(first);
			expect(emojisRepository.find).toHaveBeenCalledTimes(1);
			expect(emojiEntityService.packSimpleMany).toHaveBeenCalledTimes(1);
		} finally {
			service.dispose();
		}
	});

	test('cross-worker localEmojisUpdated clears L1 cache so worker B reads updated rules from Redis', async () => {
		const redisStore = new Map<string, string>();
		const dbEmojis: Array<{
			id: string;
			name: string;
			category: string;
			publicUrl: string;
			roleIdsThatCanBeUsedThisEmojiAsReaction: string[];
			aliases: string[];
		}> = [
			{ id: 'e1', name: 'blob', category: 'cat', publicUrl: 'https://e/blob.png', roleIdsThatCanBeUsedThisEmojiAsReaction: [], aliases: [] },
		];
		const workerA = createService(redisStore, dbEmojis);
		const workerB = createService(redisStore, dbEmojis);

		try {
			const snapB1 = await workerB.service.getPublicLocalEmojisSnapshot();
			expect((await workerB.service.localEmojisCache.fetch()).get('blob')?.roleIdsThatCanBeUsedThisEmojiAsReaction).toEqual([]);

			dbEmojis[0] = {
				...dbEmojis[0],
				publicUrl: 'https://e/blob-v2.png',
				roleIdsThatCanBeUsedThisEmojiAsReaction: ['role-1'],
			};
			await workerA.service.update({
				id: 'e1',
				name: 'blob',
				category: 'cat',
				aliases: [],
				license: null,
				isSensitive: false,
				localOnly: false,
				originalUrl: 'https://e/blob-v2.png',
				publicUrl: 'https://e/blob-v2.png',
				fileType: 'image/png',
				roleIdsThatCanBeUsedThisEmojiAsReaction: ['role-1'],
			});

			expect(workerA.globalEventService.publishInternalEvent).toHaveBeenCalledWith('localEmojisUpdated', {});

			workerB.emitLocalEmojisUpdated();

			const updatedLocal = await workerB.service.localEmojisCache.fetch();
			expect(updatedLocal.get('blob')?.roleIdsThatCanBeUsedThisEmojiAsReaction).toEqual(['role-1']);
			const snapB2 = await workerB.service.getPublicLocalEmojisSnapshot();
			expect(snapB2.etag).not.toBe(snapB1.etag);
			expect(workerB.emojisRepository.find).toHaveBeenCalledTimes(2);
		} finally {
			workerA.service.dispose();
			workerB.service.dispose();
		}
	});
});
