/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { DataSource } from 'typeorm';
import { describe, expect, test, vi } from 'vitest';
import { IdService } from '@/core/IdService.js';
import { QueryService } from '@/core/QueryService.js';
import { SearchService } from '@/core/SearchService.js';
import type { MiNote, MiUser } from '@/models/_.js';

function createPgroongaHarness(allMatchIdsDesc: string[], visibleIds?: ReadonlySet<string>) {
	const idService = new IdService({ id: 'aid' } as never);
	const candidateSqlCalls: Array<{ sql: string; params: unknown[] }> = [];
	const hydrationCalls: string[][] = [];
	const pgDs = new DataSource({ type: 'postgres' });

	const parseParamBounds = (sql: string, params: unknown[]) => {
		const bounds: {
			lowerInclusive: string | null;
			lowerExclusive: string | null;
			upperInclusive: string | null;
			upperExclusive: string | null;
		} = {
			lowerInclusive: null,
			lowerExclusive: null,
			upperInclusive: null,
			upperExclusive: null,
		};
		for (const m of sql.matchAll(/(?:"note"\."id"|note\.id)\s*(>=|<=|>|<)\s*\$(\d+)/g)) {
			const op = m[1];
			const val = String(params[Number(m[2]) - 1]);
			if (op === '>=') bounds.lowerInclusive = bounds.lowerInclusive == null || val > bounds.lowerInclusive ? val : bounds.lowerInclusive;
			else if (op === '>') bounds.lowerExclusive = bounds.lowerExclusive == null || val > bounds.lowerExclusive ? val : bounds.lowerExclusive;
			else if (op === '<=') bounds.upperInclusive = bounds.upperInclusive == null || val < bounds.upperInclusive ? val : bounds.upperInclusive;
			else if (op === '<') bounds.upperExclusive = bounds.upperExclusive == null || val < bounds.upperExclusive ? val : bounds.upperExclusive;
		}
		const ctePart = sql.slice(0, sql.indexOf(') SELECT'));
		const cteLimitMatch = ctePart.match(/LIMIT\s+(\d+)/i);
		const outerPart = sql.slice(sql.indexOf(') SELECT'));
		const outerLimitMatch = outerPart.match(/LIMIT\s+(\d+)/i);
		const asc = /ORDER BY\s+"matched_note"\."id"\s+ASC/i.test(outerPart);
		const ordered = /ORDER BY/i.test(outerPart);
		return {
			...bounds,
			cteLimit: cteLimitMatch ? Number(cteLimitMatch[1]) : null,
			outerLimit: outerLimitMatch ? Number(outerLimitMatch[1]) : null,
			asc,
			ordered,
		};
	};

	const manager = {
		createQueryBuilder: () => {
			const outerQb = pgDs.createQueryBuilder();
			vi.spyOn(outerQb, 'getRawMany').mockImplementation(async () => {
				const [sql, params] = outerQb.getQueryAndParameters();
				candidateSqlCalls.push({ sql, params });
				const bounds = parseParamBounds(sql, params);
				let filtered = allMatchIdsDesc.filter(id => {
					if (bounds.lowerInclusive != null && id < bounds.lowerInclusive) return false;
					if (bounds.lowerExclusive != null && id <= bounds.lowerExclusive) return false;
					if (bounds.upperInclusive != null && id > bounds.upperInclusive) return false;
					if (bounds.upperExclusive != null && id >= bounds.upperExclusive) return false;
					return true;
				});
				if (!bounds.ordered) {
					filtered = [...filtered].reverse();
				} else if (bounds.asc) {
					filtered = [...filtered].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
				} else {
					filtered = [...filtered].sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));
				}
				if (bounds.cteLimit != null) filtered = filtered.slice(0, bounds.cteLimit);
				if (bounds.outerLimit != null) filtered = filtered.slice(0, bounds.outerLimit);
				return filtered.map(id => ({ id }));
			});
			return outerQb;
		},
	};

	const notesRepository = {
		manager,
		createQueryBuilder: (alias: string) => {
			const qb = pgDs.createQueryBuilder().select(`${alias}.id`).from('note', alias);
			const patchQb = (target: typeof qb): typeof qb => {
				vi.spyOn(target, 'innerJoinAndSelect').mockReturnValue(target);
				vi.spyOn(target, 'leftJoinAndSelect').mockReturnValue(target);
				const origClone = target.clone.bind(target);
				vi.spyOn(target, 'clone').mockImplementation(() => patchQb(origClone()));
				vi.spyOn(target, 'getMany').mockImplementation(async () => {
					const [sql, params] = target.getQueryAndParameters();
					const ids = params.filter((p): p is string => typeof p === 'string' && allMatchIdsDesc.includes(p));
					hydrationCalls.push(ids);
					const limitMatch = sql.match(/LIMIT\s+(\d+)/i);
					const lim = limitMatch ? Number(limitMatch[1]) : ids.length;
					const asc = /ORDER BY\s+note\.id\s+ASC/i.test(sql) || /ORDER BY\s+"note"\."id"\s+ASC/i.test(sql);
					const visible = ids
						.filter(id => visibleIds == null || visibleIds.has(id))
						.sort((a, b) => (a > b ? 1 : a < b ? -1 : 0) * (asc ? 1 : -1))
						.slice(0, lim);
					return visible.map(id => ({ id } as MiNote));
				});
				return target;
			};
			return patchQb(qb);
		},
	};

	const cacheService = {
		userMutingsCache: { fetch: vi.fn().mockResolvedValue(new Set<string>(['muted-1'])) },
		userBlockedCache: { fetch: vi.fn().mockResolvedValue(new Set<string>()) },
		renoteMutingsCache: { fetch: vi.fn().mockResolvedValue(new Set<string>()) },
		userProfileCache: { fetch: vi.fn().mockResolvedValue({ mutedInstances: [] }) },
		userFollowingsCache: { fetch: vi.fn().mockResolvedValue({ 'followee-1': { withReplies: true } }) },
	};

	const queryService = new QueryService(
		{} as never,
		{} as never,
		{} as never,
		{} as never,
		{} as never,
		{} as never,
		{} as never,
		{ blockedHosts: [], ugcVisibilityForVisitor: 'all' } as never,
		idService,
	);
	const spyVis = vi.spyOn(queryService, 'generateVisibilityQuery');
	const spyBase = vi.spyOn(queryService, 'generateBaseNoteFilteringQuery');

	const service = new SearchService(
		{ fulltextSearch: { provider: 'sqlPgroonga' } } as never,
		null,
		notesRepository as never,
		cacheService as never,
		queryService,
		idService,
		{ getLogger: () => ({ info: vi.fn() }) } as never,
		{ blockedHosts: [], ugcVisibilityForVisitor: 'all' } as never,
	);

	return { service, idService, candidateSqlCalls, hydrationCalls, cacheService, spyVis, spyBase };
}

describe('SearchService sqlPgroonga adaptive probe and NoteFilterContext', () => {
	test('finishes zero-hit searches in 2 candidate queries instead of 8 windows and reuses NoteFilterContext without fetching renoteMutings', async () => {
		const { service, candidateSqlCalls, hydrationCalls, cacheService, spyVis, spyBase } = createPgroongaHarness([]);
		const me = { id: 'viewer-1' } as MiUser;

		const res = await service.searchNote('nonexistent-term', me, {}, { limit: 10 });

		expect(res).toEqual([]);
		expect(candidateSqlCalls).toHaveLength(2);
		expect(hydrationCalls).toHaveLength(0);
		expect(cacheService.renoteMutingsCache.fetch).not.toHaveBeenCalled();
		expect(spyVis).toHaveBeenCalledWith(expect.anything(), me, { followingUserIds: ['followee-1'] });
		expect(spyBase).toHaveBeenCalledWith(expect.anything(), me, {
			filterContext: expect.objectContaining({
				mutedUserIds: new Set(['muted-1']),
				followingUserIds: ['followee-1'],
			}),
		});
	});

	test('collects sparse older history in one bounded probe query after first window without expanding 6+ windows', async () => {
		const idService = new IdService({ id: 'aid' } as never);
		const now = Date.now();
		const idsDesc = [
			idService.gen(now - 30 * 86400_000),
			idService.gen(now - 180 * 86400_000),
			idService.gen(now - 600 * 86400_000),
		];
		const { service, candidateSqlCalls } = createPgroongaHarness(idsDesc);

		const res = await service.searchNote('rare-old-term', null, {}, { limit: 10 });

		expect(res.map(n => n.id)).toEqual(idsDesc);
		expect(candidateSqlCalls).toHaveLength(2);
	});

	test('falls back to progressive windows preserving exact newest-first order when remaining history exceeds batchSize', async () => {
		const idService = new IdService({ id: 'aid' } as never);
		const now = Date.now();
		const idsDesc = Array.from({ length: 120 }, (_, i) => idService.gen(now - (2 + i) * 86400_000));
		const { service, candidateSqlCalls } = createPgroongaHarness(idsDesc);

		const res = await service.searchNote('frequent-historical-term', null, {}, { limit: 5 });

		expect(res.map(n => n.id)).toEqual(idsDesc.slice(0, 5));
		expect(candidateSqlCalls.length).toBeGreaterThan(2);
	});

	test('short-circuits blank queries and hidden visitor UGC without touching SQL', async () => {
		const { service, candidateSqlCalls, hydrationCalls } = createPgroongaHarness([]);
		expect(await service.searchNote('   ', null, {}, { limit: 10 })).toEqual([]);
		expect(candidateSqlCalls).toHaveLength(0);
		expect(hydrationCalls).toHaveLength(0);

		const idService = new IdService({ id: 'aid' } as never);
		const hiddenMeta = { blockedHosts: [], ugcVisibilityForVisitor: 'none' };
		const hiddenService = new SearchService(
			{ fulltextSearch: { provider: 'sqlPgroonga' } } as never,
			null,
			{ manager: { createQueryBuilder: vi.fn() }, createQueryBuilder: vi.fn() } as never,
			{} as never,
			new QueryService({} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, hiddenMeta as never, idService),
			idService,
			{ getLogger: () => ({ info: vi.fn() }) } as never,
			hiddenMeta as never,
		);
		expect(await hiddenService.searchNote('hello', null, {}, { limit: 10 })).toEqual([]);
	});

	test('pushes visitor local-only predicate and excludeDirectMessages into the PGroonga CTE', async () => {
		const idService = new IdService({ id: 'aid' } as never);
		const localMeta = { blockedHosts: [], ugcVisibilityForVisitor: 'local' };
		const { service, candidateSqlCalls } = createPgroongaHarness([]);
		(service as unknown as { meta: typeof localMeta }).meta = localMeta;

		await service.searchNote('hello', null, { excludeDirectMessages: true }, { limit: 10 });

		expect(candidateSqlCalls.length).toBeGreaterThan(0);
		const cteSql = candidateSqlCalls[0]!.sql;
		expect(cteSql).toMatch(/(?:"note"|note)\.(?:"userHost"|userHost)\s+IS\s+NULL/i);
		expect(cteSql).toMatch(/(?:"note"|note)\.(?:"visibility"|visibility)\s*!=/i);
	});
});
