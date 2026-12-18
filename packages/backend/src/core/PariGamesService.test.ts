/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { getIsoWeekWindow, PariGamesService, validatePariDashSubmission } from './PariGamesService.js';

describe('getIsoWeekWindow (UTC+8 Monday 00:00 natural week)', () => {
	test('switches week exactly at Monday 00:00 Asia/Shanghai', () => {
		// Sunday 2026-12-20 23:59:59+08:00 === 2026-12-20T15:59:59Z
		const sunEnd = getIsoWeekWindow(new Date('2026-12-20T15:59:59Z'));
		// Monday 2026-12-21 00:00:00+08:00 === 2026-12-20T16:00:00Z
		const monStart = getIsoWeekWindow(new Date('2026-12-20T16:00:00Z'));

		expect(sunEnd.weekKey).toBe('2026-W51');
		expect(sunEnd.weekResetAt).toBe('2026-12-20T16:00:00.000Z');
		expect(monStart.weekKey).toBe('2026-W52');
		expect(monStart.weekResetAt).toBe('2026-12-27T16:00:00.000Z');
	});

	test('handles ISO year transition around Jan 1 accurately', () => {
		// 2026-12-31 is Thursday -> ISO week 2026-W53; 2027-01-01 (Friday) stays in 2026-W53
		const thu = getIsoWeekWindow(new Date('2026-12-31T04:00:00Z'));
		const fri = getIsoWeekWindow(new Date('2027-01-01T04:00:00Z'));
		const nextMon = getIsoWeekWindow(new Date('2027-01-04T04:00:00Z'));

		expect(thu.weekKey).toBe('2026-W53');
		expect(fri.weekKey).toBe('2026-W53');
		expect(nextMon.weekKey).toBe('2027-W01');
	});
});

describe('validatePariDashSubmission', () => {
	test('accepts realistic runs including near-miss and nitro ram bonuses', () => {
		expect(validatePariDashSubmission({
			score: 1850,
			nearMisses: 12,
			durationMs: 36_000,
			elapsedMs: 37_200,
		})).toEqual({ ok: true });

		expect(validatePariDashSubmission({
			score: 3600,
			nearMisses: 18,
			durationMs: 42_000,
			elapsedMs: 43_000,
		})).toEqual({ ok: true });
	});

	test('rejects impossible speed, forged near misses, and elapsed mismatch', () => {
		expect(validatePariDashSubmission({
			score: 99_999,
			nearMisses: 0,
			durationMs: 5_000,
			elapsedMs: 5_500,
		}).ok).toBe(false);

		expect(validatePariDashSubmission({
			score: 1200,
			nearMisses: 200,
			durationMs: 10_000,
			elapsedMs: 10_500,
		}).ok).toBe(false);

		expect(validatePariDashSubmission({
			score: 500,
			nearMisses: 1,
			durationMs: 60_000,
			elapsedMs: 10_000,
		}).ok).toBe(false);
	});
});

describe('PariGamesService tie-breaking rank consistency', () => {
	test('uses the same (score DESC, playedAt ASC, userId ASC) rule for leaderboard rows and personal summary', async () => {
		const t1 = new Date('2026-12-18T10:00:00.000Z');
		const t2 = new Date('2026-12-18T10:05:00.000Z');
		const bestRows = [
			{ id: 'r1', userId: 'alice', score: 500, nearMisses: 2, playedAt: t1 },
			{ id: 'r2', userId: 'bob', score: 500, nearMisses: 1, playedAt: t2 },
		];
		const query = vi.fn(async (sql: string, params: unknown[]) => {
			if (sql.includes('COUNT(*)::int AS ahead')) {
				const offset = sql.includes('weekKey') ? 2 : 1;
				const score = params[offset] as number;
				const playedAt = params[offset + 1] as Date;
				const userId = params[offset + 2] as string;
				const ahead = bestRows.filter((r) =>
					r.score > score
					|| (r.score === score && (r.playedAt.getTime() < playedAt.getTime()
						|| (r.playedAt.getTime() === playedAt.getTime() && r.userId < userId))),
				).length;
				return [{ ahead }];
			}
			return bestRows;
		});
		const qb = {
			select: vi.fn().mockReturnThis(),
			addSelect: vi.fn().mockReturnThis(),
			where: vi.fn().mockReturnThis(),
			andWhere: vi.fn().mockReturnThis(),
			orderBy: vi.fn().mockReturnThis(),
			addOrderBy: vi.fn().mockReturnThis(),
			limit: vi.fn().mockReturnThis(),
			getRawOne: vi.fn().mockResolvedValue({ score: 500, playedAt: t2 }),
		};
		const service = new PariGamesService(
			{} as never,
			{ query, createQueryBuilder: vi.fn(() => qb) } as never,
			{ findBy: vi.fn().mockResolvedValue([{ id: 'alice' }, { id: 'bob' }]) } as never,
			{} as never,
			{ packMany: vi.fn().mockResolvedValue([{ id: 'alice', username: 'alice' }, { id: 'bob', username: 'bob' }]) } as never,
		);

		for (const scope of ['weekly', 'all'] as const) {
			const result = await service.getRanking({ id: 'bob' } as never, { gameId: 'pari-dash', scope, limit: 10 });
			expect(result.entries.map((e) => [e.user.id, e.score, e.rank])).toEqual([
				['alice', 500, 1],
				['bob', 500, 2],
			]);
			expect(result.me).toEqual({ bestScore: 500, rank: 2 });
		}
	});
});
