/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import Fastify from 'fastify';
import { describe, expect, test, vi } from 'vitest';
import { ApiServerService } from './ApiServerService.js';

describe('ApiServerService MiAuth check endpoint', () => {
	test('claims a MiAuth session atomically so concurrent checks issue the token at most once', async () => {
		let fetched = false;
		const accessTokensRepository = {
			findOneBy: vi.fn().mockImplementation(async () => ({
				id: 'tok-1',
				session: 'sess-1',
				token: 'secret-native-token',
				userId: 'alice',
				fetched,
			})),
			update: vi.fn().mockImplementation(async (criteria: { id: string; fetched: boolean }) => {
				if (criteria.id === 'tok-1' && criteria.fetched === false && !fetched) {
					fetched = true;
					return { affected: 1 };
				}
				return { affected: 0 };
			}),
		};
		const userEntityService = {
			pack: vi.fn().mockResolvedValue({ id: 'alice', username: 'alice' }),
		};
		const service = new ApiServerService(
			{ get: vi.fn().mockReturnValue({ exec: vi.fn() }) } as never,
			{ maxFileSize: 1024 } as never,
			{} as never,
			accessTokensRepository as never,
			userEntityService as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
		);
		const app = Fastify();
		app.register(service.createServer, { prefix: '/api' });
		await app.ready();

		try {
			const [first, second] = await Promise.all([
				app.inject({ method: 'POST', url: '/api/miauth/sess-1/check' }),
				app.inject({ method: 'POST', url: '/api/miauth/sess-1/check' }),
			]);
			const bodies = [first.json(), second.json()];
			expect(bodies.filter(item => item.ok === true)).toHaveLength(1);
			expect(bodies.filter(item => item.ok === false)).toHaveLength(1);
			expect(bodies.find(item => item.ok === true)?.token).toBe('secret-native-token');
			expect(accessTokensRepository.update).toHaveBeenCalledWith({ id: 'tok-1', fetched: false }, { fetched: true });
		} finally {
			await app.close();
		}
	});
});
