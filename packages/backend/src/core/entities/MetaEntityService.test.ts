/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { MetaEntityService } from './MetaEntityService.js';

describe('MetaEntityService caching and invalidation', () => {
	function setup(adsList: any[]) {
		let onMessage: ((channel: string, message: string) => void) | undefined;
		const redisForSub = {
			on: vi.fn((event: string, listener: (channel: string, message: string) => void) => {
				if (event === 'message') onMessage = listener;
			}),
			off: vi.fn(),
			subscribe: vi.fn(),
		};
		const getMany = vi.fn().mockResolvedValue(adsList);
		const adsRepository = {
			createQueryBuilder: vi.fn(() => ({
				where: vi.fn().mockReturnThis(),
				getMany,
			})),
		};
		const service = new MetaEntityService(
			{
				version: '2026.11.1',
				url: 'https://example.com',
				publishTarballInsteadOfProvideRepositoryUrl: false,
				mediaProxy: 'https://example.com/proxy',
				maxFileSize: 1024,
			} as never,
			{
				name: 'Misskey',
				langs: [],
				policies: {},
				federation: 'all',
				defaultLightTheme: '{ id: "light", props: { bg: "#fff" } }',
				defaultDarkTheme: '{ id: "dark", props: { bg: "#000" } }',
			} as never,
			adsRepository as never,
			redisForSub as never,
			{ fetch: vi.fn().mockResolvedValue({ username: 'proxy' }) } as never,
		);
		return {
			service,
			getMany,
			emitAdUpdated: () => onMessage?.('misskey:internal', JSON.stringify({
				channel: 'internal',
				message: { type: 'adUpdated', body: {} },
			})),
		};
	}

	test('caches active ads across concurrent and repeated pack() calls and filters time/dayOfWeek accurately', async () => {
		const now = Date.now();
		const todayBit = 1 << new Date(now).getDay();
		const otherBit = 1 << ((new Date(now).getDay() + 1) % 7);
		const { service, getMany } = setup([
			{
				id: 'active',
				url: 'https://a.example',
				place: 'square',
				ratio: 1,
				imageUrl: 'https://a.example/img.png',
				dayOfWeek: todayBit,
				isSensitive: false,
				startsAt: new Date(now - 60_000),
				expiresAt: new Date(now + 60_000),
			},
			{
				id: 'future',
				url: 'https://b.example',
				place: 'square',
				ratio: 1,
				imageUrl: 'https://b.example/img.png',
				dayOfWeek: 0,
				isSensitive: false,
				startsAt: new Date(now + 60_000),
				expiresAt: new Date(now + 120_000),
			},
			{
				id: 'wrong-day',
				url: 'https://c.example',
				place: 'square',
				ratio: 1,
				imageUrl: 'https://c.example/img.png',
				dayOfWeek: otherBit,
				isSensitive: false,
				startsAt: new Date(now - 60_000),
				expiresAt: new Date(now + 60_000),
			},
		]);

		try {
			const [first, second] = await Promise.all([service.pack(), service.pack()]);
			const third = await service.pack();

			expect(getMany).toHaveBeenCalledTimes(1);
			expect(first.ads.map(a => a.id)).toEqual(['active']);
			expect(second.ads.map(a => a.id)).toEqual(['active']);
			expect(third.ads.map(a => a.id)).toEqual(['active']);
			expect(first.defaultLightTheme).toBe('{"id":"light","props":{"bg":"#fff"}}');
			expect(first.defaultDarkTheme).toBe('{"id":"dark","props":{"bg":"#000"}}');
		} finally {
			service.dispose();
		}
	});

	test('invalidates cached ads across workers when adUpdated internal event arrives', async () => {
		const now = Date.now();
		const { service, getMany, emitAdUpdated } = setup([
			{
				id: 'ad-1',
				url: 'https://a.example',
				place: 'square',
				ratio: 1,
				imageUrl: 'https://a.example/img.png',
				dayOfWeek: 0,
				isSensitive: false,
				startsAt: new Date(now - 60_000),
				expiresAt: new Date(now + 60_000),
			},
		]);

		try {
			await service.pack();
			expect(getMany).toHaveBeenCalledTimes(1);

			getMany.mockResolvedValueOnce([]);
			emitAdUpdated();

			const next = await service.pack();
			expect(getMany).toHaveBeenCalledTimes(2);
			expect(next.ads).toEqual([]);
		} finally {
			service.dispose();
		}
	});
});
