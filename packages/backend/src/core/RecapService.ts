/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import type * as Redis from 'ioredis';
import { In, IsNull } from 'typeorm';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import type {
	BlockingsRepository,
	EmojisRepository,
	MutingsRepository,
	NoteReactionsRepository,
	NotesRepository,
	UserProfilesRepository,
	UsersRepository,
} from '@/models/_.js';
import type { ActiveEventTabMeta } from '@/models/Meta.js';
import type { MiLocalUser } from '@/models/User.js';
import { bindThis } from '@/decorators.js';
import { IdService } from './IdService.js';
import { MetaService } from './MetaService.js';
import { NotesChart, PerUserFollowingChart } from './chart/charts.js';
import { NoteEntityService } from './entities/NoteEntityService.js';
import { UserEntityService } from './entities/UserEntityService.js';
import {
	aggregateUserYearRecap,
	getYearChartQueryWindow,
	type RecapNoteRow,
	type RecapReactionSentRow,
	type RecapStoredPayload,
} from './recap/recap-aggregator.js';
import { buildRecapSiteCorpus, type RecapSiteCorpus } from './recap/recap-keywords.js';

const RECAP_EVENT_YEAR = 2026;
const CURRENT_YEAR_CACHE_SEC = 24 * 60 * 60;
const PAST_YEAR_CACHE_SEC = 7 * 24 * 60 * 60;
const INSTANCE_BASELINE_CACHE_MS = 6 * 60 * 60 * 1000;
const SITE_CORPUS_MEM_CACHE_MS = 6 * 60 * 60 * 1000;
const PAST_SITE_CORPUS_MEM_CACHE_MS = 24 * 60 * 60 * 1000;
const SITE_CORPUS_REDIS_TTL_SEC = 24 * 60 * 60;
const PAST_SITE_CORPUS_REDIS_TTL_SEC = 7 * 24 * 60 * 60;
const SITE_CORPUS_SCHEMA_VERSION = 4;
const SITE_CORPUS_MAX_USERS = 150;
const SITE_CORPUS_NOTES_PER_USER = 40;
const RECAP_SCHEMA_VERSION = 8;
const SCAN_PAGE_SIZE = 10_000;
const MAX_SCAN_NOTES = 100_000;
const MAX_SCAN_REACTIONS = 150_000;
const REFRESH_COOLDOWN_MS = 60 * 60 * 1000;

type CachedRecapEnvelope = {
	schemaVersion: number;
	generatedAt: string;
	cutoffAt: string | null;
	tzOffsetMinutes: number;
	payload: RecapStoredPayload;
};

function isRecapEventActive(eventTab: ActiveEventTabMeta | null | undefined): boolean {
	return Boolean(eventTab?.enabled && eventTab.id.startsWith('recap-'));
}

function recapCacheKey(userId: string, year: number, tzOffsetMinutes: number): string {
	return `pari:recap:v${RECAP_SCHEMA_VERSION}:${userId}:${year}:tz${tzOffsetMinutes}`;
}

function siteCorpusCacheKey(year: number): string {
	return `pari:recap:corpus:v${SITE_CORPUS_SCHEMA_VERSION}:${year}`;
}

export type PackedRecapAvailability = {
	enabled: boolean;
	defaultYear: number | null;
	years: number[];
	readyYears: number[];
};

export type PackedRecapShowResult = {
	status: 'pending' | 'ready' | 'failed';
	year: number;
	generatedAt: string | null;
	cutoffAt: string | null;
	canRefresh: boolean;
	recap: {
		year: number;
		isLowActivity: boolean;
		companionDays: number;
		user: {
			id: string;
			name: string;
			username: string;
			handle: string;
			avatarUrl: string | null;
			followersCount: number;
			followingCount: number;
			notesCount: number;
		};
		instance: {
			name: string;
			host: string;
			iconUrl: string | null;
			localNotes: number;
			sharePercent: number;
		};
		overview: RecapStoredPayload['overview'];
		rhythm: RecapStoredPayload['rhythm'];
		reactions: RecapStoredPayload['reactions'];
		emojiUrls: Record<string, string>;
		highlights: {
			id: string;
			createdAt: string;
			text: string;
			cw: string | null;
			url: string;
			reactionsCount: number;
			renoteCount: number;
			repliesCount: number;
		}[];
		social: {
			topPartners: {
				id: string;
				name: string;
				username: string;
				host: string | null;
				handle: string;
				avatarUrl: string | null;
				score: number;
			}[];
			followersDelta: number;
			followingDelta: number;
			source: 'notes' | 'reactions';
		};
		keywords: RecapStoredPayload['keywords'];
		achievements: RecapStoredPayload['achievements'];
		persona: RecapStoredPayload['persona'];
	} | null;
};

@Injectable()
export class RecapService {
	private inFlight = new Map<string, Promise<CachedRecapEnvelope>>();
	private baselineCache = new Map<number, { localNotes: number; cachedAt: number }>();
	private siteCorpusCache = new Map<number, { corpus: RecapSiteCorpus; cachedAt: number }>();
	private siteCorpusInFlight = new Map<number, Promise<RecapSiteCorpus | null>>();

	constructor(
		@Inject(DI.config)
		private config: Config,

		@Inject(DI.redis)
		private redis: Redis.Redis,

		@Inject(DI.notesRepository)
		private notesRepository: NotesRepository,

		@Inject(DI.noteReactionsRepository)
		private noteReactionsRepository: NoteReactionsRepository,

		@Inject(DI.userProfilesRepository)
		private userProfilesRepository: UserProfilesRepository,

		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		@Inject(DI.blockingsRepository)
		private blockingsRepository: BlockingsRepository,

		@Inject(DI.mutingsRepository)
		private mutingsRepository: MutingsRepository,

		@Inject(DI.emojisRepository)
		private emojisRepository: EmojisRepository,

		private idService: IdService,
		private metaService: MetaService,
		private notesChart: NotesChart,
		private perUserFollowingChart: PerUserFollowingChart,
		private noteEntityService: NoteEntityService,
		private userEntityService: UserEntityService,
	) {}

	private getAvailableYearsForUser(): number[] {
		return [RECAP_EVENT_YEAR];
	}

	@bindThis
	public async getAvailability(me: MiLocalUser): Promise<PackedRecapAvailability> {
		const meta = await this.metaService.fetch();
		if (!isRecapEventActive(meta.activeEventTab) || me.host != null) {
			return { enabled: false, defaultYear: null, years: [], readyYears: [] };
		}

		const years = this.getAvailableYearsForUser();
		return {
			enabled: true,
			defaultYear: RECAP_EVENT_YEAR,
			years,
			readyYears: [],
		};
	}

	@bindThis
	public async getRecap(
		me: MiLocalUser,
		opts: { year?: number; tzOffsetMinutes?: number; refresh?: boolean },
	): Promise<PackedRecapShowResult> {
		const meta = await this.metaService.fetch();
		const now = new Date();
		const availableYears = this.getAvailableYearsForUser();
		const targetYear = opts.year ?? RECAP_EVENT_YEAR;

		if (!isRecapEventActive(meta.activeEventTab) || me.host != null || !availableYears.includes(targetYear)) {
			return {
				status: 'failed',
				year: targetYear,
				generatedAt: null,
				cutoffAt: null,
				canRefresh: false,
				recap: null,
			};
		}

		const tzOffsetMinutes = Math.max(-720, Math.min(840, Math.trunc(opts.tzOffsetMinutes ?? 0)));
		const isCurrentYear = targetYear === now.getUTCFullYear();
		const cacheKey = recapCacheKey(me.id, targetYear, tzOffsetMinutes);

		let envelope: CachedRecapEnvelope | null = null;
		try {
			const raw = await this.redis.get(cacheKey);
			if (raw) {
				const parsed = JSON.parse(raw) as CachedRecapEnvelope;
				if (
					parsed.schemaVersion === RECAP_SCHEMA_VERSION
					&& parsed.tzOffsetMinutes === tzOffsetMinutes
					&& parsed.payload
				) {
					envelope = parsed;
				}
			}
		} catch {
			envelope = null;
		}

		// Enforce server-side refresh cooldown and disallow forced recomputation for past years
		if (envelope && opts.refresh) {
			const cachedAtMs = Date.parse(envelope.generatedAt);
			const allowedToRefresh = isCurrentYear && Number.isFinite(cachedAtMs) && (now.getTime() - cachedAtMs >= REFRESH_COOLDOWN_MS);
			if (allowedToRefresh) {
				envelope = null;
			}
		}

		if (!envelope) {
			const flightKey = cacheKey;
			let promise = this.inFlight.get(flightKey);
			if (!promise) {
				promise = this.computeAndCache(me, targetYear, tzOffsetMinutes, now, cacheKey, isCurrentYear)
					.finally(() => {
						this.inFlight.delete(flightKey);
					});
				this.inFlight.set(flightKey, promise);
			}
			envelope = await promise;
		}

		const generatedAtMs = Date.parse(envelope.generatedAt);
		const canRefresh = isCurrentYear && Number.isFinite(generatedAtMs) && (now.getTime() - generatedAtMs >= REFRESH_COOLDOWN_MS);
		const packed = await this.repackForViewer(me, envelope.payload, meta);

		return {
			status: 'ready',
			year: targetYear,
			generatedAt: envelope.generatedAt,
			cutoffAt: envelope.cutoffAt,
			canRefresh,
			recap: packed,
		};
	}

	private async computeAndCache(
		me: MiLocalUser,
		year: number,
		tzOffsetMinutes: number,
		now: Date,
		cacheKey: string,
		isCurrentYear: boolean,
	): Promise<CachedRecapEnvelope> {
		// Expand query range by ±1 day to guarantee all timezone-shifted local-year boundaries are included
		const startUtc = Date.UTC(year, 0, 1, 0, 0, 0) - 86_400_000;
		const endUtc = Math.min(now.getTime() + 60_000, Date.UTC(year + 1, 0, 1, 0, 0, 0) + 86_400_000);
		const sinceId = this.idService.gen(Math.max(1, startUtc));
		const untilId = this.idService.gen(Math.max(startUtc + 1, endUtc));

		const [profile, rawNotes, rawReactions, instanceLocalNotes, followDelta, siteCorpus, prevYearCorpus] = await Promise.all([
			this.userProfilesRepository.findOneBy({ userId: me.id }),
			this.fetchUserNotesInRange(me.id, sinceId, untilId),
			this.fetchUserReactionsInRange(me.id, sinceId, untilId),
			this.getInstanceLocalNotesForYear(year, now),
			this.getFollowingDeltaForYear(me.id, year, now),
			this.getSiteCorpusForYear(year, now, !isCurrentYear),
			this.getSiteCorpusForYear(year - 1, now, true),
		]);

		let userCreatedAt = now;
		try {
			userCreatedAt = this.idService.parse(me.id).date;
		} catch {
			userCreatedAt = now;
		}

		const notes: RecapNoteRow[] = rawNotes.map((n) => ({
			id: n.id,
			createdAt: this.idService.parse(n.id).date,
			text: n.text,
			cw: n.cw,
			visibility: n.visibility,
			replyId: n.replyId,
			replyUserId: n.replyUserId,
			replyUserHost: n.replyUserHost,
			renoteId: n.renoteId,
			renoteUserId: n.renoteUserId,
			renoteUserHost: n.renoteUserHost,
			mentions: n.mentions,
			tags: n.tags,
			emojis: n.emojis,
			attachedFileTypes: n.attachedFileTypes,
			reactions: n.reactions,
			renoteCount: n.renoteCount,
			repliesCount: n.repliesCount,
			clippedCount: n.clippedCount,
			hasPoll: n.hasPoll,
		}));

		const reactionsSent: RecapReactionSentRow[] = rawReactions.map((r) => ({
			id: r.id,
			createdAt: this.idService.parse(r.id).date,
			reaction: r.reaction,
			targetUserId: r.note && r.note.visibility !== 'specified' ? r.note.userId : null,
		}));

		const payload = aggregateUserYearRecap({
			year,
			tzOffsetMinutes,
			userId: me.id,
			userCreatedAt,
			now,
			notes,
			reactionsSent,
			loggedInDates: profile?.loggedInDates ?? [],
			achievements: profile?.achievements ?? [],
			followersDelta: followDelta.followersDelta,
			followingDelta: followDelta.followingDelta,
			instanceLocalNotes,
			siteCorpus,
			prevYearCorpus,
		});

		const envelope: CachedRecapEnvelope = {
			schemaVersion: RECAP_SCHEMA_VERSION,
			generatedAt: now.toISOString(),
			cutoffAt: isCurrentYear ? now.toISOString() : null,
			tzOffsetMinutes,
			payload,
		};

		const ttlSec = isCurrentYear ? CURRENT_YEAR_CACHE_SEC : PAST_YEAR_CACHE_SEC;
		try {
			await this.redis.set(cacheKey, JSON.stringify(envelope), 'EX', ttlSec);
		} catch {
			// Cache write failure is non-fatal; computed result is still returned.
		}

		return envelope;
	}

	private async getSiteCorpusForYear(year: number, now: Date, isPastYear: boolean): Promise<RecapSiteCorpus | null> {
		const memTtlMs = isPastYear ? PAST_SITE_CORPUS_MEM_CACHE_MS : SITE_CORPUS_MEM_CACHE_MS;
		const mem = this.siteCorpusCache.get(year);
		if (mem && now.getTime() - mem.cachedAt < memTtlMs) {
			return mem.corpus;
		}

		const existing = this.siteCorpusInFlight.get(year);
		if (existing) return existing;

		const promise = (async (): Promise<RecapSiteCorpus | null> => {
			const redisKey = siteCorpusCacheKey(year);
			try {
				const raw = await this.redis.get(redisKey);
				if (raw) {
					const parsed = JSON.parse(raw) as RecapSiteCorpus;
					if (parsed && typeof parsed.totalUsers === 'number' && parsed.tokenUsers && typeof parsed.tokenUsers === 'object') {
						this.siteCorpusCache.set(year, { corpus: parsed, cachedAt: now.getTime() });
						return parsed;
					}
				}
			} catch {
				// Fall through to DB sampling on cache read error
			}

			try {
				const startUtc = Date.UTC(year, 0, 1, 0, 0, 0);
				const endUtc = Math.min(now.getTime() + 60_000, Date.UTC(year + 1, 0, 1, 0, 0, 0));
				const sinceId = this.idService.gen(Math.max(1, startUtc));
				const untilId = this.idService.gen(Math.max(startUtc + 1, endUtc));

				const rows = await this.notesRepository.query(
					`SELECT u.id AS "userId", n.text, n.tags
					FROM (
						SELECT id
						FROM "user"
						WHERE host IS NULL
							AND "isSuspended" = FALSE
							AND "isDeleted" = FALSE
							AND "isBot" = FALSE
							AND "notesCount" >= 5
						ORDER BY "lastActiveDate" DESC NULLS LAST, "notesCount" DESC
						LIMIT $3
					) u
					CROSS JOIN LATERAL (
						SELECT text, tags
						FROM note
						WHERE "userId" = u.id
							AND id >= $1
							AND id < $2
							AND visibility = 'public'
							AND text IS NOT NULL
						ORDER BY id DESC
						LIMIT $4
					) n`,
					[sinceId, untilId, SITE_CORPUS_MAX_USERS, SITE_CORPUS_NOTES_PER_USER],
				) as { userId: string; text: string | null; tags: string[] | null }[];

				const corpus = buildRecapSiteCorpus(rows);
				this.siteCorpusCache.set(year, { corpus, cachedAt: now.getTime() });
				try {
					const redisTtlSec = isPastYear ? PAST_SITE_CORPUS_REDIS_TTL_SEC : SITE_CORPUS_REDIS_TTL_SEC;
					await this.redis.set(redisKey, JSON.stringify(corpus), 'EX', redisTtlSec);
				} catch {
					// Non-fatal
				}
				return corpus;
			} catch {
				return null;
			}
		})().finally(() => {
			this.siteCorpusInFlight.delete(year);
		});

		this.siteCorpusInFlight.set(year, promise);
		return promise;
	}

	private async fetchUserNotesInRange(userId: string, sinceId: string, untilId: string) {
		const collected: Awaited<ReturnType<NotesRepository['find']>> = [];
		let cursorId = untilId;
		while (collected.length < MAX_SCAN_NOTES) {
			const remaining = MAX_SCAN_NOTES - collected.length;
			const take = Math.min(SCAN_PAGE_SIZE, remaining);
			const batch = await this.notesRepository.createQueryBuilder('note')
				.select([
					'note.id',
					'note.text',
					'note.cw',
					'note.visibility',
					'note.replyId',
					'note.replyUserId',
					'note.replyUserHost',
					'note.renoteId',
					'note.renoteUserId',
					'note.renoteUserHost',
					'note.mentions',
					'note.tags',
					'note.emojis',
					'note.attachedFileTypes',
					'note.reactions',
					'note.renoteCount',
					'note.repliesCount',
					'note.clippedCount',
					'note.hasPoll',
				])
				.where('note.userId = :userId', { userId })
				.andWhere('note.id >= :sinceId', { sinceId })
				.andWhere('note.id < :cursorId', { cursorId })
				.andWhere('note.visibility != :specified', { specified: 'specified' })
				.orderBy('note.id', 'DESC')
				.limit(take)
				.getMany();
			if (batch.length === 0) break;
			collected.push(...batch);
			if (batch.length < take) break;
			cursorId = batch[batch.length - 1]!.id;
		}
		return collected;
	}

	private async fetchUserReactionsInRange(userId: string, sinceId: string, untilId: string) {
		const collected: Awaited<ReturnType<NoteReactionsRepository['find']>> = [];
		let cursorId = untilId;
		while (collected.length < MAX_SCAN_REACTIONS) {
			const remaining = MAX_SCAN_REACTIONS - collected.length;
			const take = Math.min(SCAN_PAGE_SIZE, remaining);
			const batch = await this.noteReactionsRepository.createQueryBuilder('reaction')
				.select(['reaction.id', 'reaction.reaction', 'reaction.noteId'])
				.leftJoin('reaction.note', 'note')
				.addSelect(['note.userId', 'note.visibility'])
				.where('reaction.userId = :userId', { userId })
				.andWhere('reaction.id >= :sinceId', { sinceId })
				.andWhere('reaction.id < :cursorId', { cursorId })
				.orderBy('reaction.id', 'DESC')
				.limit(take)
				.getMany();
			if (batch.length === 0) break;
			collected.push(...batch);
			if (batch.length < take) break;
			cursorId = batch[batch.length - 1]!.id;
		}
		return collected;
	}

	private async getInstanceLocalNotesForYear(year: number, now: Date): Promise<number> {
		const cached = this.baselineCache.get(year);
		if (cached && now.getTime() - cached.cachedAt < INSTANCE_BASELINE_CACHE_MS) {
			return cached.localNotes;
		}
		try {
			const { cursor, amount, exactDays } = getYearChartQueryWindow(year, now);
			const chart = await this.notesChart.getChart('day', amount, cursor);
			const inc = (chart?.local?.inc ?? []).slice(0, exactDays);
			const total = inc.reduce((sum: number, v: number) => sum + (Number.isFinite(v) ? v : 0), 0);
			this.baselineCache.set(year, { localNotes: total, cachedAt: now.getTime() });
			return total;
		} catch {
			return 0;
		}
	}

	private async getFollowingDeltaForYear(userId: string, year: number, now: Date): Promise<{ followersDelta: number; followingDelta: number }> {
		try {
			const { cursor, amount, exactDays } = getYearChartQueryWindow(year, now);
			const chart = await this.perUserFollowingChart.getChart('day', amount, cursor, userId);
			const sumArr = (arr?: number[]) => (arr ?? []).slice(0, exactDays).reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);
			const followersDelta = sumArr(chart?.local?.followers?.inc) + sumArr(chart?.remote?.followers?.inc)
				- sumArr(chart?.local?.followers?.dec) - sumArr(chart?.remote?.followers?.dec);
			const followingDelta = sumArr(chart?.local?.followings?.inc) + sumArr(chart?.remote?.followings?.inc)
				- sumArr(chart?.local?.followings?.dec) - sumArr(chart?.remote?.followings?.dec);
			return { followersDelta, followingDelta };
		} catch {
			return { followersDelta: 0, followingDelta: 0 };
		}
	}

	private async repackForViewer(
		me: MiLocalUser,
		payload: RecapStoredPayload,
		meta: { name: string | null; iconUrl: string | null },
	): Promise<NonNullable<PackedRecapShowResult['recap']>> {
		const [packedMe, blockings, blockedBy, mutings] = await Promise.all([
			this.userEntityService.pack(me, me, { schema: 'UserLite' }),
			this.blockingsRepository.find({ where: { blockerId: me.id }, select: { blockeeId: true } }),
			this.blockingsRepository.find({ where: { blockeeId: me.id }, select: { blockerId: true } }),
			this.mutingsRepository.find({ where: { muterId: me.id }, select: { muteeId: true } }),
		]);

		const excludedUserIds = new Set<string>([
			me.id,
			...blockings.map((b) => b.blockeeId),
			...blockedBy.map((b) => b.blockerId),
			...mutings.map((m) => m.muteeId),
		]);

		// Re-pack top highlight notes (strictly public/home and still existing)
		const candidateNoteIds = payload.highlights.topNoteIds;
		let highlights: NonNullable<PackedRecapShowResult['recap']>['highlights'] = [];
		if (candidateNoteIds.length > 0) {
			const noteEntities = await this.notesRepository.findBy({ id: In(candidateNoteIds) });
			const validNotes = noteEntities.filter((n) => n.userId === me.id && (n.visibility === 'public' || n.visibility === 'home'));
			const packedNotes = await this.noteEntityService.packMany(validNotes, me, { detail: false });
			const packedById = new Map(packedNotes.map((n) => [n.id, n]));
			highlights = candidateNoteIds
				.map((id) => packedById.get(id))
				.filter((n): n is NonNullable<typeof n> => n != null && Boolean(n.text))
				.slice(0, 3)
				.map((n) => {
					const reactionsCount = Object.values(n.reactions ?? {}).reduce((a, b) => a + b, 0);
					return {
						id: n.id,
						createdAt: n.createdAt,
						text: n.text ?? '',
						cw: n.cw ?? null,
						url: `${this.config.url}/notes/${n.id}`,
						reactionsCount,
						renoteCount: n.renoteCount,
						repliesCount: n.repliesCount,
					};
				});
		}

		// Re-pack top social partners (strictly exclude self and filter blocked/muted/suspended in real time)
		const eligiblePartners = payload.social.topPartners.filter((p) => p.userId !== me.id && !excludedUserIds.has(p.userId));
		let topPartners: NonNullable<PackedRecapShowResult['recap']>['social']['topPartners'] = [];
		if (eligiblePartners.length > 0) {
			const partnerIds = eligiblePartners.map((p) => p.userId);
			const users = await this.usersRepository.findBy({ id: In(partnerIds) });
			const activeUsers = users.filter((u) => u.id !== me.id && !u.isSuspended && !u.isDeleted);
			const packedUsers = await this.userEntityService.packMany(activeUsers, me, { schema: 'UserLite' });
			const userMap = new Map(packedUsers.map((u) => [u.id, u]));
			topPartners = eligiblePartners
				.map((p) => {
					const u = userMap.get(p.userId);
					if (!u) return null;
					const host = u.host ?? this.config.host;
					return {
						id: u.id,
						name: u.name || u.username,
						username: u.username,
						host: u.host,
						handle: `@${u.username}@${host}`,
						avatarUrl: u.avatarUrl,
						score: p.score,
					};
				})
				.filter((x): x is NonNullable<typeof x> => x != null)
				.slice(0, 16);
		}

		// Resolve local custom emoji URLs used in top reactions & highlight texts
		const emojiNames = new Set<string>();
		const collectEmojiName = (token: string) => {
			const m = token.match(/^:([a-zA-Z0-9_+-]+)(?:@(\.))?:$/);
			if (m?.[1]) emojiNames.add(m[1]);
		};
		for (const item of payload.reactions.topReceived) collectEmojiName(item.reaction);
		for (const item of payload.reactions.topSent) collectEmojiName(item.reaction);
		for (const item of payload.reactions.topTextEmojis) emojiNames.add(item.name);
		for (const hl of highlights) {
			for (const m of hl.text.matchAll(/:([a-zA-Z0-9_+-]+):/g)) {
				if (m[1]) emojiNames.add(m[1]);
			}
		}

		const emojiUrls: Record<string, string> = {};
		if (emojiNames.size > 0) {
			const emojis = await this.emojisRepository.find({
				where: { name: In([...emojiNames]), host: IsNull() },
				select: { name: true, publicUrl: true, originalUrl: true },
			});
			for (const e of emojis) {
				const url = e.publicUrl || e.originalUrl;
				if (url) emojiUrls[e.name] = url;
			}
		}

		return {
			year: payload.year,
			isLowActivity: payload.isLowActivity,
			companionDays: payload.companionDays,
			user: {
				id: packedMe.id,
				name: packedMe.name || packedMe.username,
				username: packedMe.username,
				handle: `@${packedMe.username}@${this.config.host}`,
				avatarUrl: packedMe.avatarUrl,
				followersCount: me.followersCount,
				followingCount: me.followingCount,
				notesCount: me.notesCount,
			},
			instance: {
				name: meta.name || this.config.host,
				host: this.config.host,
				iconUrl: meta.iconUrl,
				localNotes: payload.overview.instanceLocalNotes,
				sharePercent: payload.overview.instanceSharePercent,
			},
			overview: payload.overview,
			rhythm: payload.rhythm,
			reactions: payload.reactions,
			emojiUrls,
			highlights,
			social: {
				topPartners,
				followersDelta: payload.social.followersDelta,
				followingDelta: payload.social.followingDelta,
				source: payload.social.source,
			},
			keywords: payload.keywords,
			achievements: payload.achievements,
			persona: payload.persona,
		};
	}
}
