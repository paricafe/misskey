/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import crypto from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type * as Redis from 'ioredis';
import { In } from 'typeorm';
import { DI } from '@/di-symbols.js';
import type { PariGameRecordsRepository, UsersRepository } from '@/models/_.js';
import type { MiLocalUser, MiUser } from '@/models/User.js';
import { bindThis } from '@/decorators.js';
import { IdService } from './IdService.js';
import { UserEntityService } from './entities/UserEntityService.js';

export const PARI_GAME_IDS = ['pari-dash'] as const;
export type PariGameId = typeof PARI_GAME_IDS[number];
export type PariGameRankingScope = 'weekly' | 'all';

const RUN_TOKEN_TTL_SEC = 30 * 60;
const WEEK_TZ_OFFSET_MINUTES = 8 * 60; // Asia/Shanghai (UTC+8) Monday 00:00 natural week reset

type StoredRunToken = {
	userId: string;
	gameId: PariGameId;
	startedAt: number;
};

export function getIsoWeekWindow(now: Date, tzOffsetMinutes = WEEK_TZ_OFFSET_MINUTES): { weekKey: string; weekResetAt: string } {
	const shiftedMs = now.getTime() + tzOffsetMinutes * 60_000;
	const shifted = new Date(shiftedMs);
	const y = shifted.getUTCFullYear();
	const m = shifted.getUTCMonth();
	const d = shifted.getUTCDate();

	// ISO 8601 week: Monday = 1 .. Sunday = 7; Thursday determines the ISO week-year
	const dayOfWeek = (shifted.getUTCDay() + 6) % 7; // Monday = 0 .. Sunday = 6
	const thursdayMs = Date.UTC(y, m, d - dayOfWeek + 3);
	const thursday = new Date(thursdayMs);
	const isoYear = thursday.getUTCFullYear();
	const jan4Ms = Date.UTC(isoYear, 0, 4);
	const jan4DayOfWeek = (new Date(jan4Ms).getUTCDay() + 6) % 7;
	const week1MondayMs = jan4Ms - jan4DayOfWeek * 86_400_000;
	const weekNo = Math.floor((thursdayMs - week1MondayMs) / (7 * 86_400_000)) + 1;

	const nextMondayLocalMs = Date.UTC(y, m, d - dayOfWeek + 7, 0, 0, 0);
	const nextMondayUtc = new Date(nextMondayLocalMs - tzOffsetMinutes * 60_000);

	return {
		weekKey: `${isoYear}-W${String(weekNo).padStart(2, '0')}`,
		weekResetAt: nextMondayUtc.toISOString(),
	};
}

export function validatePariDashSubmission(params: {
	score: number;
	nearMisses: number;
	durationMs: number;
	elapsedMs: number;
}): { ok: boolean; reason?: string } {
	const { score, nearMisses, durationMs, elapsedMs } = params;
	if (!Number.isInteger(score) || score < 0 || score > 500_000) {
		return { ok: false, reason: 'score_out_of_range' };
	}
	if (!Number.isInteger(nearMisses) || nearMisses < 0 || nearMisses > 10_000) {
		return { ok: false, reason: 'near_misses_out_of_range' };
	}
	if (!Number.isInteger(durationMs) || durationMs < 400 || durationMs > RUN_TOKEN_TTL_SEC * 1000) {
		return { ok: false, reason: 'duration_out_of_range' };
	}
	if (elapsedMs < 350 || durationMs > elapsedMs + 15_000) {
		return { ok: false, reason: 'elapsed_mismatch' };
	}
	const sec = Math.max(0.5, durationMs / 1000);
	const maxNearMisses = Math.ceil(sec * 3.5) + 4;
	if (nearMisses > maxNearMisses) {
		return { ok: false, reason: 'near_misses_impossible' };
	}
	// Physics upper bound: base cruise up to 92 m/s + permanent near-miss speed stack (up to +36 m/s) + 1.55x nitro bursts + bonuses
	const maxDistanceScore = Math.ceil(sec * 175 + nearMisses * 34 + 300);
	if (score > maxDistanceScore) {
		return { ok: false, reason: 'score_exceeds_physics' };
	}
	return { ok: true };
}

function runTokenKey(token: string): string {
	return `pari:game:run:${token}`;
}

export type PariGameRankingEntry = {
	rank: number;
	recordId: string;
	score: number;
	nearMisses: number;
	playedAt: string;
	user: Awaited<ReturnType<UserEntityService['pack']>>;
};

export type PariGameRankingResult = {
	gameId: PariGameId;
	scope: PariGameRankingScope;
	weekKey: string;
	weekResetAt: string;
	entries: PariGameRankingEntry[];
	me: {
		bestScore: number;
		rank: number;
	} | null;
};

export type PariGameSubmitResult = {
	recordId: string | null;
	score: number;
	nearMisses: number;
	weekKey: string;
	weeklyBest: number;
	allTimeBest: number;
	weeklyRank: number | null;
	allTimeRank: number | null;
	isNewWeeklyBest: boolean;
	isNewAllTimeBest: boolean;
};

@Injectable()
export class PariGamesService {
	constructor(
		@Inject(DI.redis)
		private redis: Redis.Redis,

		@Inject(DI.pariGameRecordsRepository)
		private pariGameRecordsRepository: PariGameRecordsRepository,

		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		private idService: IdService,
		private userEntityService: UserEntityService,
	) {}

	@bindThis
	public async startRun(me: MiLocalUser, gameId: PariGameId): Promise<{ runToken: string; startedAt: string; weekKey: string; weekResetAt: string }> {
		const now = new Date();
		const runToken = crypto.randomBytes(16).toString('hex');
		const payload: StoredRunToken = {
			userId: me.id,
			gameId,
			startedAt: now.getTime(),
		};
		await this.redis.set(runTokenKey(runToken), JSON.stringify(payload), 'EX', RUN_TOKEN_TTL_SEC);
		const { weekKey, weekResetAt } = getIsoWeekWindow(now);
		return {
			runToken,
			startedAt: now.toISOString(),
			weekKey,
			weekResetAt,
		};
	}

	@bindThis
	public async submitScore(
		me: MiLocalUser,
		params: { gameId: PariGameId; runToken: string; score: number; nearMisses: number; durationMs: number },
	): Promise<{ ok: true; result: PariGameSubmitResult } | { ok: false; code: 'INVALID_TOKEN' | 'INVALID_SCORE' }> {
		const raw = await this.redis.getdel(runTokenKey(params.runToken));
		if (!raw) {
			return { ok: false, code: 'INVALID_TOKEN' };
		}

		let stored: StoredRunToken;
		try {
			stored = JSON.parse(raw) as StoredRunToken;
		} catch {
			return { ok: false, code: 'INVALID_TOKEN' };
		}

		if (stored.userId !== me.id || stored.gameId !== params.gameId) {
			return { ok: false, code: 'INVALID_TOKEN' };
		}

		const now = new Date();
		const elapsedMs = now.getTime() - stored.startedAt;
		const valid = validatePariDashSubmission({
			score: params.score,
			nearMisses: params.nearMisses,
			durationMs: params.durationMs,
			elapsedMs,
		});
		if (!valid.ok) {
			return { ok: false, code: 'INVALID_SCORE' };
		}

		const { weekKey } = getIsoWeekWindow(now);
		const [prevWeeklyBestRecord, prevAllTimeBestRecord] = await Promise.all([
			this.getUserBestRecord(me.id, params.gameId, weekKey),
			this.getUserBestRecord(me.id, params.gameId, null),
		]);
		const prevWeeklyBest = prevWeeklyBestRecord?.score ?? 0;
		const prevAllTimeBest = prevAllTimeBestRecord?.score ?? 0;

		let recordId: string | null = null;
		if (params.score > 0) {
			recordId = this.idService.gen(now.getTime());
			await this.pariGameRecordsRepository.insert({
				id: recordId,
				gameId: params.gameId,
				userId: me.id,
				score: params.score,
				nearMisses: params.nearMisses,
				durationMs: params.durationMs,
				weekKey,
				playedAt: now,
			});
		}

		const isNewWeeklyBest = params.score > 0 && params.score > prevWeeklyBest;
		const isNewAllTimeBest = params.score > 0 && params.score > prevAllTimeBest;
		const weeklyBestRecord = isNewWeeklyBest
			? { score: params.score, playedAt: now }
			: prevWeeklyBestRecord;
		const allTimeBestRecord = isNewAllTimeBest
			? { score: params.score, playedAt: now }
			: prevAllTimeBestRecord;
		const weeklyBest = weeklyBestRecord?.score ?? 0;
		const allTimeBest = allTimeBestRecord?.score ?? 0;

		const [weeklyRank, allTimeRank] = await Promise.all([
			weeklyBestRecord && weeklyBestRecord.score > 0
				? this.getUserRank(params.gameId, weekKey, me.id, weeklyBestRecord.score, weeklyBestRecord.playedAt)
				: Promise.resolve(null),
			allTimeBestRecord && allTimeBestRecord.score > 0
				? this.getUserRank(params.gameId, null, me.id, allTimeBestRecord.score, allTimeBestRecord.playedAt)
				: Promise.resolve(null),
		]);

		return {
			ok: true,
			result: {
				recordId,
				score: params.score,
				nearMisses: params.nearMisses,
				weekKey,
				weeklyBest,
				allTimeBest,
				weeklyRank,
				allTimeRank,
				isNewWeeklyBest,
				isNewAllTimeBest,
			},
		};
	}

	@bindThis
	public async getRanking(
		me: MiUser | null | undefined,
		params: { gameId: PariGameId; scope: PariGameRankingScope; limit: number },
	): Promise<PariGameRankingResult> {
		const now = new Date();
		const { weekKey, weekResetAt } = getIsoWeekWindow(now);
		const filterWeekKey = params.scope === 'weekly' ? weekKey : null;
		const limit = Math.max(1, Math.min(50, params.limit));

		const rows = await this.pariGameRecordsRepository.query(
			filterWeekKey
				? `SELECT best.id, best."userId", best.score, best."nearMisses", best."playedAt"
					FROM (
						SELECT DISTINCT ON (r."userId") r.id, r."userId", r.score, r."nearMisses", r."playedAt"
						FROM "pari_game_record" r
						INNER JOIN "user" u ON u.id = r."userId"
						WHERE r."gameId" = $1
							AND r."weekKey" = $2
							AND u."isSuspended" = FALSE
							AND u."isDeleted" = FALSE
						ORDER BY r."userId", r.score DESC, r."playedAt" ASC
					) best
					ORDER BY best.score DESC, best."playedAt" ASC, best."userId" ASC
					LIMIT $3`
				: `SELECT best.id, best."userId", best.score, best."nearMisses", best."playedAt"
					FROM (
						SELECT DISTINCT ON (r."userId") r.id, r."userId", r.score, r."nearMisses", r."playedAt"
						FROM "pari_game_record" r
						INNER JOIN "user" u ON u.id = r."userId"
						WHERE r."gameId" = $1
							AND u."isSuspended" = FALSE
							AND u."isDeleted" = FALSE
						ORDER BY r."userId", r.score DESC, r."playedAt" ASC
					) best
					ORDER BY best.score DESC, best."playedAt" ASC, best."userId" ASC
					LIMIT $2`,
			filterWeekKey ? [params.gameId, filterWeekKey, limit] : [params.gameId, limit],
		) as { id: string; userId: string; score: number; nearMisses: number; playedAt: Date | string }[];

		const userIds = rows.map((r) => r.userId);
		const users = userIds.length > 0
			? await this.usersRepository.findBy({ id: In(userIds) })
			: [];
		const packedUsers = users.length > 0
			? await this.userEntityService.packMany(users, me ?? null, { schema: 'UserLite' })
			: [];
		const userMap = new Map(packedUsers.map((u) => [u.id, u]));

		const entries: PariGameRankingEntry[] = [];
		for (const row of rows) {
			const user = userMap.get(row.userId);
			if (!user) continue;
			entries.push({
				rank: entries.length + 1,
				recordId: row.id,
				score: Number(row.score),
				nearMisses: Number(row.nearMisses),
				playedAt: row.playedAt instanceof Date ? row.playedAt.toISOString() : new Date(row.playedAt).toISOString(),
				user,
			});
		}

		let mySummary: { bestScore: number; rank: number } | null = null;
		if (me) {
			const bestRecord = await this.getUserBestRecord(me.id, params.gameId, filterWeekKey);
			if (bestRecord && bestRecord.score > 0) {
				const rank = await this.getUserRank(params.gameId, filterWeekKey, me.id, bestRecord.score, bestRecord.playedAt);
				mySummary = { bestScore: bestRecord.score, rank };
			}
		}

		return {
			gameId: params.gameId,
			scope: params.scope,
			weekKey,
			weekResetAt,
			entries,
			me: mySummary,
		};
	}

	private async getUserBestRecord(
		userId: string,
		gameId: PariGameId,
		weekKey: string | null,
	): Promise<{ score: number; playedAt: Date } | null> {
		const qb = this.pariGameRecordsRepository.createQueryBuilder('r')
			.select('r.score', 'score')
			.addSelect('r.playedAt', 'playedAt')
			.where('r.userId = :userId', { userId })
			.andWhere('r.gameId = :gameId', { gameId });
		if (weekKey) {
			qb.andWhere('r.weekKey = :weekKey', { weekKey });
		}
		const row = await qb
			.orderBy('r.score', 'DESC')
			.addOrderBy('r.playedAt', 'ASC')
			.limit(1)
			.getRawOne<{ score: string | number; playedAt: Date | string }>();
		if (!row) return null;
		const score = Number(row.score);
		const playedAt = row.playedAt instanceof Date ? row.playedAt : new Date(row.playedAt);
		return { score, playedAt };
	}

	private async getUserRank(
		gameId: PariGameId,
		weekKey: string | null,
		userId: string,
		bestScore: number,
		bestPlayedAt: Date,
	): Promise<number> {
		const rows = await this.pariGameRecordsRepository.query(
			weekKey
				? `SELECT COUNT(*)::int AS ahead
					FROM (
						SELECT DISTINCT ON (r."userId") r."userId", r.score, r."playedAt"
						FROM "pari_game_record" r
						INNER JOIN "user" u ON u.id = r."userId"
						WHERE r."gameId" = $1
							AND r."weekKey" = $2
							AND u."isSuspended" = FALSE
							AND u."isDeleted" = FALSE
						ORDER BY r."userId", r.score DESC, r."playedAt" ASC
					) best
					WHERE best.score > $3
						OR (best.score = $3 AND (best."playedAt" < $4 OR (best."playedAt" = $4 AND best."userId" < $5)))`
				: `SELECT COUNT(*)::int AS ahead
					FROM (
						SELECT DISTINCT ON (r."userId") r."userId", r.score, r."playedAt"
						FROM "pari_game_record" r
						INNER JOIN "user" u ON u.id = r."userId"
						WHERE r."gameId" = $1
							AND u."isSuspended" = FALSE
							AND u."isDeleted" = FALSE
						ORDER BY r."userId", r.score DESC, r."playedAt" ASC
					) best
					WHERE best.score > $2
						OR (best.score = $2 AND (best."playedAt" < $3 OR (best."playedAt" = $3 AND best."userId" < $4)))`,
			weekKey
				? [gameId, weekKey, bestScore, bestPlayedAt, userId]
				: [gameId, bestScore, bestPlayedAt, userId],
		) as { ahead: number }[];
		return (rows[0]?.ahead ?? 0) + 1;
	}
}
