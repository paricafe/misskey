/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { AccountMoveService } from './AccountMoveService.js';

function createHarness(rowsInDb: Array<{ id: string; muterId: string; muteeId: string; expiresAt: Date | null }>) {
	let idSeq = 0;
	const mutingsRepository = {
		findBy: vi.fn(async (where: unknown) => {
			if (Array.isArray(where)) {
				const targetId = (where[0] as { muteeId: string }).muteeId;
				return rowsInDb.filter(r => r.muteeId === targetId);
			}
			const w = where as { muteeId?: string };
			return rowsInDb.filter(r => (w.muteeId ? r.muteeId === w.muteeId : true));
		}),
		insert: vi.fn(async (rows: typeof rowsInDb) => {
			rowsInDb.push(...rows);
		}),
	};
	const cacheService = {
		userMutingsCache: {
			delete: vi.fn(async () => {}),
		},
	};
	const globalEventService = {
		publishInternalEvent: vi.fn(),
	};

	const svc = new AccountMoveService(
		{} as never,
		{} as never,
		{} as never,
		{} as never,
		mutingsRepository as never,
		{} as never,
		{} as never,
		{ gen: () => `new-${++idSeq}` } as never,
		{} as never,
		{} as never,
		{} as never,
		globalEventService as never,
		{} as never,
		{} as never,
		{} as never,
		{} as never,
		{} as never,
		{} as never,
		{} as never,
		{} as never,
		{} as never,
		cacheService as never,
	);

	return { svc, mutingsRepository, cacheService, globalEventService };
}

describe('AccountMoveService.copyMutings', () => {
	test('invalidates userMutingsCache and publishes mute internal events for copied muters', async () => {
		const rows = [
			{ id: 'm1', muterId: 'alice', muteeId: 'src-user', expiresAt: null },
			{ id: 'm2', muterId: 'bob', muteeId: 'src-user', expiresAt: null },
		];
		const { svc, mutingsRepository, cacheService, globalEventService } = createHarness(rows);

		await svc.copyMutings({ id: 'src-user' }, { id: 'dst-user' });

		expect(mutingsRepository.insert).toHaveBeenCalledTimes(1);
		expect(cacheService.userMutingsCache.delete).toHaveBeenCalledTimes(2);
		expect(cacheService.userMutingsCache.delete).toHaveBeenCalledWith('alice');
		expect(cacheService.userMutingsCache.delete).toHaveBeenCalledWith('bob');
		expect(globalEventService.publishInternalEvent).toHaveBeenCalledWith('mute', { muterId: 'alice', muteeId: 'dst-user' });
		expect(globalEventService.publishInternalEvent).toHaveBeenCalledWith('mute', { muterId: 'bob', muteeId: 'dst-user' });
	});

	test('skips insert, cache invalidation, and events when all muters already mute dst', async () => {
		const rows = [
			{ id: 'm1', muterId: 'alice', muteeId: 'src-user', expiresAt: null },
			{ id: 'm2', muterId: 'alice', muteeId: 'dst-user', expiresAt: null },
		];
		const { svc, mutingsRepository, cacheService, globalEventService } = createHarness(rows);

		await svc.copyMutings({ id: 'src-user' }, { id: 'dst-user' });

		expect(mutingsRepository.insert).not.toHaveBeenCalled();
		expect(cacheService.userMutingsCache.delete).not.toHaveBeenCalled();
		expect(globalEventService.publishInternalEvent).not.toHaveBeenCalled();
	});
});
