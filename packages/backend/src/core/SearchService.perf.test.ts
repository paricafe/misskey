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
					const inMatch = sql.match(/IN\s*\(([^)]+)\)/i);
					const ids = inMatch
						? [...inMatch[1]!.matchAll(/\$(\d+)/g)].map(m => String(params[Number(m[1]) - 1]))
						: params.filter((p): p is string => typeof p === 'string' && allMatchIdsDesc.includes(p));
					hydrationCalls.push(ids);
					const bounds = parseParamBounds(sql, params);
					const limitMatch = sql.match(/LIMIT\s+(\d+)/i);
					const lim = limitMatch ? Number(limitMatch[1]) : ids.length;
					const asc = /ORDER BY\s+note\.id\s+ASC/i.test(sql) || /ORDER BY\s+"note"\."id"\s+ASC/i.test(sql);
					const visible = ids
						.filter(id => {
							if (visibleIds != null && !visibleIds.has(id)) return false;
							if (bounds.lowerInclusive != null && id < bounds.lowerInclusive) return false;
							if (bounds.lowerExclusive != null && id <= bounds.lowerExclusive) return false;
							if (bounds.upperInclusive != null && id > bounds.upperInclusive) return false;
							if (bounds.upperExclusive != null && id >= bounds.upperExclusive) return false;
							return true;
						})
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

	test('keeps CTEs free of ORDER BY and LIMIT and bounds ordered sorts to at most one day', async () => {
		const idService = new IdService({ id: 'aid' } as never);
		const now = Date.now();
		const dayMs = 86400_000;
		const idsDesc: string[] = [
			idService.gen(now - 2 * 3600_000),
			idService.gen(now - 5 * 3600_000),
		];
		for (let i = 0; i < 450; i++) {
			idsDesc.push(idService.gen(now - (400 * dayMs) - Math.floor((i * 30 * dayMs) / 450)));
		}
		idsDesc.sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));
		const { service, candidateSqlCalls } = createPgroongaHarness(idsDesc);

		const collected: string[] = [];
		let untilId: string | undefined;
		for (let page = 0; page < 4; page++) {
			const res = await service.searchNote('2025', null, {}, { limit: 10, ...(untilId ? { untilId } : {}) });
			collected.push(...res.map(n => n.id));
			untilId = res[res.length - 1]?.id;
		}

		expect(collected).toEqual(idsDesc.slice(0, 40));
		expect(new Set(collected).size).toBe(40);
		expect(candidateSqlCalls.length).toBeGreaterThan(0);

		for (const { sql, params } of candidateSqlCalls) {
			const ctePart = sql.slice(0, sql.indexOf(') SELECT'));
			const outerPart = sql.slice(sql.indexOf(') SELECT'));
			expect(ctePart).not.toMatch(/\bORDER BY\b|\bLIMIT\b/i);
			if (/\bORDER BY\b/i.test(outerPart)) {
				const lowers: string[] = [];
				const uppers: string[] = [];
				for (const m of ctePart.matchAll(/(?:"note"\."id"|note\.id)\s*(>=|<=|>|<)\s*\$(\d+)/g)) {
					const val = String(params[Number(m[2]) - 1]);
					if (m[1] === '>=' || m[1] === '>') lowers.push(val);
					if (m[1] === '<=' || m[1] === '<') uppers.push(val);
				}
				const lower = lowers.sort().at(-1) ?? null;
				const upper = uppers.sort()[0] ?? null;
				if (lower != null && upper != null) {
					const spanMs = idService.parse(upper).date.getTime() - idService.parse(lower).date.getTime();
					expect(spanMs).toBeLessThanOrEqual(dayMs + 1000);
				} else {
					expect(lower).not.toBeNull();
					expect(now - idService.parse(lower!).date.getTime()).toBeLessThanOrEqual(dayMs + 5000);
				}
			}
		}
	});

	test('skips open-ended probe when the first day window already reaches batchSize and refills invisible candidates', async () => {
		const idService = new IdService({ id: 'aid' } as never);
		const now = Date.now();
		const visibleOld = [
			idService.gen(now - 3 * 86400_000),
			idService.gen(now - 3 * 86400_000 - 10_000),
		];
		const invisibleRecent = Array.from({ length: 105 }, (_, i) => idService.gen(now - (i + 1) * 60_000));
		const allIdsDesc = [...invisibleRecent, ...visibleOld].sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));
		const { service, candidateSqlCalls } = createPgroongaHarness(allIdsDesc, new Set(visibleOld));

		const res = await service.searchNote('hot-term', null, {}, { limit: 2 });

		expect(res.map(n => n.id)).toEqual(visibleOld);
		const hasOpenEndedProbe = candidateSqlCalls.some(({ sql }) => {
			const ctePart = sql.slice(0, sql.indexOf(') SELECT'));
			const outerPart = sql.slice(sql.indexOf(') SELECT'));
			return !/\bORDER BY\b/i.test(outerPart) && !/>=/.test(ctePart) && /< \$/.test(ctePart);
		});
		expect(hasOpenEndedProbe).toBe(false);
	});

	test('preserves bounded sinceId/untilId, same-millisecond sinceId, range bounds, and ascending pagination across gaps', async () => {
		const idService = new IdService({ id: 'aid' } as never);
		const now = Date.now();
		const dayMs = 86400_000;
		const baseTime = now - 500 * dayMs;
		const sameMsCandidates = [idService.gen(baseTime), idService.gen(baseTime), idService.gen(baseTime)].sort();
		const sinceId = sameMsCandidates[0]!;
		const sameMsNewer = sameMsCandidates.slice(1);
		const cluster = Array.from({ length: 140 }, (_, i) => idService.gen(baseTime + 200 * dayMs + i * 3600_000));
		const upper = idService.gen(baseTime + 400 * dayMs);
		const allIdsDesc = [...sameMsCandidates, ...cluster, upper].sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));
		const { service, candidateSqlCalls } = createPgroongaHarness(allIdsDesc);

		const bounded = await service.searchNote('term', null, {}, { limit: 5, sinceId, untilId: upper });
		expect(bounded.map(n => n.id)).toEqual([...cluster].reverse().slice(0, 5));

		const sameMsOnly = await service.searchNote(
			'term',
			null,
			{ rangeStartAt: baseTime, rangeEndAt: baseTime + 1000 },
			{ limit: 10, sinceId, untilId: cluster[0]! },
		);
		expect(sameMsOnly.map(n => n.id)).toEqual([...sameMsNewer].reverse());

		candidateSqlCalls.length = 0;
		const asc = await service.searchNote('term', null, {}, { limit: 5, sinceId });
		expect(asc.map(n => n.id)).toEqual([...sameMsNewer, ...cluster.slice(0, 3)]);
		for (const { sql } of candidateSqlCalls) {
			const ctePart = sql.slice(0, sql.indexOf(') SELECT'));
			expect(ctePart).not.toMatch(/\bORDER BY\b|\bLIMIT\b/i);
		}
		const hasOpenEndedAscProbe = candidateSqlCalls.some(({ sql }) => {
			const ctePart = sql.slice(0, sql.indexOf(') SELECT'));
			const outerPart = sql.slice(sql.indexOf(') SELECT'));
			return !/\bORDER BY\b/i.test(outerPart) && !/<=/.test(ctePart) && /> \$/.test(ctePart);
		});
		expect(hasOpenEndedAscProbe).toBe(false);
	});
});
