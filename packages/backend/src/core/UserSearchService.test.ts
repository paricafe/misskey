/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { Brackets } from 'typeorm';
import { UserSearchService } from './UserSearchService.js';

function createQueryBuilderRecorder() {
	const clauses: Array<{ clause: string; params?: Record<string, unknown> }> = [];
	const qb = {
		select: vi.fn().mockReturnThis(),
		where: vi.fn((clause: unknown, params?: Record<string, unknown>) => {
			if (clause instanceof Brackets) {
				clause.whereFactory(qb as never);
			} else if (typeof clause === 'string') {
				clauses.push({ clause, params });
			}
			return qb;
		}),
		orWhere: vi.fn((clause: string, params?: Record<string, unknown>) => {
			clauses.push({ clause, params });
			return qb;
		}),
		andWhere: vi.fn((clause: unknown, params?: Record<string, unknown>) => {
			if (clause instanceof Brackets) {
				clause.whereFactory(qb as never);
			} else if (typeof clause === 'string') {
				clauses.push({ clause, params });
			}
			return qb;
		}),
		setParameters: vi.fn().mockReturnThis(),
		orderBy: vi.fn().mockReturnThis(),
		addOrderBy: vi.fn().mockReturnThis(),
		limit: vi.fn().mockReturnThis(),
		offset: vi.fn().mockReturnThis(),
		getQuery: vi.fn(() => 'SELECT prof.userId FROM user_profile prof'),
		getParameters: vi.fn(() => ({})),
		getMany: vi.fn().mockResolvedValue([]),
		getCount: vi.fn().mockResolvedValue(0),
	};
	return { qb, clauses };
}

function createService(provider?: 'sqlLike' | 'sqlPgroonga' | 'meilisearch') {
	const userQbs: Array<ReturnType<typeof createQueryBuilderRecorder>> = [];
	const profQbs: Array<ReturnType<typeof createQueryBuilderRecorder>> = [];
	const usersRepository = {
		createQueryBuilder: vi.fn(() => {
			const rec = createQueryBuilderRecorder();
			userQbs.push(rec);
			return rec.qb;
		}),
	};
	const userProfilesRepository = {
		createQueryBuilder: vi.fn(() => {
			const rec = createQueryBuilderRecorder();
			profQbs.push(rec);
			return rec.qb;
		}),
	};
	const service = new UserSearchService(
		(provider ? { fulltextSearch: { provider } } : {}) as never,
		usersRepository as never,
		userProfilesRepository as never,
		{} as never,
		{} as never,
		{ validateLocalUsername: (v: string) => /^\w{1,20}$/.test(v) } as never,
	);
	return { service, userQbs, profQbs };
}

describe('UserSearchService.search fulltext provider dispatch', () => {
	test.each([undefined, 'sqlLike', 'meilisearch'] as const)('uses ILIKE with escaped wildcards when provider is %s', async (provider) => {
		const { service, userQbs, profQbs } = createService(provider);
		await service.search('100%_test\\x', null, { limit: 10 });

		expect(userQbs[0]?.clauses).toContainEqual({
			clause: 'user.name ILIKE :query',
			params: { query: '%100\\%\\_test\\\\x%' },
		});
		expect(profQbs[0]?.clauses).toContainEqual({
			clause: 'prof.description ILIKE :query',
			params: { query: '%100\\%\\_test\\\\x%' },
		});
		expect(userQbs[0]?.clauses.some(c => c.clause.includes('&@'))).toBe(false);
		expect(profQbs[0]?.clauses.some(c => c.clause.includes('&@'))).toBe(false);
	});

	test('uses PGroonga &@ operator only when provider is sqlPgroonga', async () => {
		const { service, userQbs, profQbs } = createService('sqlPgroonga');
		await service.search('alice', null, { limit: 10 });

		expect(userQbs[0]?.clauses).toContainEqual({
			clause: 'user.name &@ :query',
			params: { query: 'alice' },
		});
		expect(profQbs[0]?.clauses).toContainEqual({
			clause: 'prof.description &@ :query',
			params: { query: 'alice' },
		});
	});

	test('deduplicates name matches and fetches only remaining quota from descriptions on first page', async () => {
		const userQbs: Array<ReturnType<typeof createQueryBuilderRecorder>> = [];
		const profQbs: Array<ReturnType<typeof createQueryBuilderRecorder>> = [];
		const nameHits = Array.from({ length: 9 }, (_, i) => ({ id: `n${i + 1}` }));
		const descHits = [{ id: 'b1' }];
		const usersRepository = {
			createQueryBuilder: vi.fn(() => {
				const rec = createQueryBuilderRecorder();
				rec.qb.getMany.mockResolvedValue(userQbs.length === 0 ? nameHits : descHits);
				userQbs.push(rec);
				return rec.qb;
			}),
		};
		const userProfilesRepository = {
			createQueryBuilder: vi.fn(() => {
				const rec = createQueryBuilderRecorder();
				profQbs.push(rec);
				return rec.qb;
			}),
		};
		const cacheService = {
			userMutingsCache: { fetch: vi.fn().mockResolvedValue(new Set<string>()) },
		};
		const mutingsRepository = { createQueryBuilder: vi.fn() };
		const service = new UserSearchService(
			{ fulltextSearch: { provider: 'sqlPgroonga' } } as never,
			usersRepository as never,
			userProfilesRepository as never,
			{} as never,
			mutingsRepository as never,
			{ validateLocalUsername: (v: string) => /^\w{1,20}$/.test(v) } as never,
			cacheService as never,
		);

		const res = await service.search('alice', 'viewer', { limit: 10, offset: 0 });

		expect(res).toHaveLength(10);
		expect(res.map(u => u.id)).toEqual([...nameHits.map(u => u.id), 'b1']);
		expect(userQbs[1]?.qb.limit).toHaveBeenCalledWith(1);
		expect(userQbs[1]?.qb.offset).toHaveBeenCalledWith(0);
		expect(userQbs[1]?.clauses).toContainEqual({
			clause: 'user.id NOT IN (:...matchedNameUserIds)',
			params: { matchedNameUserIds: nameHits.map(u => u.id) },
		});
		expect(mutingsRepository.createQueryBuilder).not.toHaveBeenCalled();
	});

	test('shifts description offset by total name matches on subsequent pages without skipping entries', async () => {
		const userQbs: Array<ReturnType<typeof createQueryBuilderRecorder>> = [];
		const usersRepository = {
			createQueryBuilder: vi.fn(() => {
				const rec = createQueryBuilderRecorder();
				if (userQbs.length === 0) {
					rec.qb.getMany.mockResolvedValue([]);
				} else if (userQbs.length === 1) {
					rec.qb.getCount.mockResolvedValue(9);
				} else if (userQbs.length === 2) {
					rec.qb.getMany.mockResolvedValue([{ id: 'b2' }, { id: 'b3' }]);
				} else {
					rec.qb.getQuery.mockReturnValue('SELECT name_match.id FROM "user" name_match');
				}
				userQbs.push(rec);
				return rec.qb;
			}),
		};
		const userProfilesRepository = {
			createQueryBuilder: vi.fn(() => createQueryBuilderRecorder().qb),
		};
		const service = new UserSearchService(
			{ fulltextSearch: { provider: 'sqlPgroonga' } } as never,
			usersRepository as never,
			userProfilesRepository as never,
			{} as never,
			{} as never,
			{ validateLocalUsername: (v: string) => /^\w{1,20}$/.test(v) } as never,
		);

		const res = await service.search('alice', null, { limit: 10, offset: 10 });

		expect(res.map(u => u.id)).toEqual(['b2', 'b3']);
		expect(userQbs[2]?.qb.limit).toHaveBeenCalledWith(10);
		expect(userQbs[2]?.qb.offset).toHaveBeenCalledWith(1);
		expect(userQbs[2]?.clauses.some(c => c.clause.includes('user.id NOT IN (SELECT name_match.id'))).toBe(true);
	});
});
