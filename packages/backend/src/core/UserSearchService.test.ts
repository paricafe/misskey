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
		limit: vi.fn().mockReturnThis(),
		offset: vi.fn().mockReturnThis(),
		getQuery: vi.fn(() => 'SELECT prof.userId FROM user_profile prof'),
		getParameters: vi.fn(() => ({})),
		getMany: vi.fn().mockResolvedValue([]),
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
});
