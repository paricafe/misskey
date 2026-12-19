/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import * as Redis from 'ioredis';
import { DI } from '@/di-symbols.js';
import { USER_ONLINE_THRESHOLD } from '@/const.js';
import { bindThis } from '@/decorators.js';
import { LoggerService } from '@/core/LoggerService.js';
import type Logger from '@/logger.js';

export type ClientUsageBucket =
	| 'pakki:web:pc'
	| 'pakki:web:mobile'
	| 'pakki:pwa:pc'
	| 'pakki:pwa:mobile'
	| 'classic:web:pc'
	| 'classic:web:mobile'
	| 'classic:pwa:pc'
	| 'classic:pwa:mobile'
	| 'pakki:web'
	| 'pakki:pwa'
	| 'classic:web'
	| 'classic:pwa'
	| 'app';

export type ClientUiWindowStat = {
	total: number;
	pakki: number;
	classic: number;
	both: number;
};

export type ClientPlatformWindowStat = {
	total: number;
	web: number;
	pwa: number;
	app: number;
	multi: number;
	pakkiPwa: number;
};

export type ClientDeviceWindowStat = {
	total: number;
	pc: number;
	mobile: number;
	both: number;
};

export type ClientEightWayWindowStat = {
	pakkiWebPc: number;
	pakkiWebMobile: number;
	pakkiPwaPc: number;
	pakkiPwaMobile: number;
	classicWebPc: number;
	classicWebMobile: number;
	classicPwaPc: number;
	classicPwaMobile: number;
};

export type ClientUsageWindowStat = {
	ui: ClientUiWindowStat;
	platform: ClientPlatformWindowStat;
	device: ClientDeviceWindowStat;
	clients: ClientEightWayWindowStat;
};

export type ClientUsageStatsSnapshot = {
	online: ClientUsageWindowStat;
	dau: ClientUsageWindowStat;
	wau: ClientUsageWindowStat;
};

const BUCKET_ORDER: readonly ClientUsageBucket[] = [
	'pakki:web:pc',
	'pakki:web:mobile',
	'pakki:pwa:pc',
	'pakki:pwa:mobile',
	'classic:web:pc',
	'classic:web:mobile',
	'classic:pwa:pc',
	'classic:pwa:mobile',
	'pakki:web',
	'pakki:pwa',
	'classic:web',
	'classic:pwa',
	'app',
];

const REDIS_KEYS: Record<ClientUsageBucket, string> = {
	'pakki:web:pc': 'pari:clientStats:pakki:web:pc',
	'pakki:web:mobile': 'pari:clientStats:pakki:web:mobile',
	'pakki:pwa:pc': 'pari:clientStats:pakki:pwa:pc',
	'pakki:pwa:mobile': 'pari:clientStats:pakki:pwa:mobile',
	'classic:web:pc': 'pari:clientStats:classic:web:pc',
	'classic:web:mobile': 'pari:clientStats:classic:web:mobile',
	'classic:pwa:pc': 'pari:clientStats:classic:pwa:pc',
	'classic:pwa:mobile': 'pari:clientStats:classic:pwa:mobile',
	'pakki:web': 'pari:clientStats:pakki:web',
	'pakki:pwa': 'pari:clientStats:pakki:pwa',
	'classic:web': 'pari:clientStats:classic:web',
	'classic:pwa': 'pari:clientStats:classic:pwa',
	'app': 'pari:clientStats:app',
};

const HEADER_TO_BUCKET: Record<string, ClientUsageBucket> = {
	'pakki-web-pc': 'pakki:web:pc',
	'pakki-web-mobile': 'pakki:web:mobile',
	'pakki-pwa-pc': 'pakki:pwa:pc',
	'pakki-pwa-mobile': 'pakki:pwa:mobile',
	'classic-web-pc': 'classic:web:pc',
	'classic-web-mobile': 'classic:web:mobile',
	'classic-pwa-pc': 'classic:pwa:pc',
	'classic-pwa-mobile': 'classic:pwa:mobile',
	// Legacy 4-way headers kept for rolling-upgrade tabs
	'pakki-web': 'pakki:web',
	'pakki-pwa': 'pakki:pwa',
	'classic-web': 'classic:web',
	'classic-pwa': 'classic:pwa',
};

export const CLIENT_STATS_THROTTLE_MS = 5 * 60 * 1000;
const MAX_THROTTLE_ENTRIES = 10_000;
const PRUNE_INTERVAL_MS = 60 * 60 * 1000;
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export const CLIENT_WINDOW_ONLINE_MS = USER_ONLINE_THRESHOLD;
export const CLIENT_WINDOW_DAU_MS = 24 * 60 * 60 * 1000;
export const CLIENT_WINDOW_WAU_MS = 7 * 24 * 60 * 60 * 1000;

type UserBucketTimestamps = {
	pakkiWebPc: number;
	pakkiWebMobile: number;
	pakkiPwaPc: number;
	pakkiPwaMobile: number;
	classicWebPc: number;
	classicWebMobile: number;
	classicPwaPc: number;
	classicPwaMobile: number;
	legacyPakkiWeb: number;
	legacyPakkiPwa: number;
	legacyClassicWeb: number;
	legacyClassicPwa: number;
	app: number;
};

function createEmptyWindowStat(): ClientUsageWindowStat {
	return {
		ui: {
			total: 0,
			pakki: 0,
			classic: 0,
			both: 0,
		},
		platform: {
			total: 0,
			web: 0,
			pwa: 0,
			app: 0,
			multi: 0,
			pakkiPwa: 0,
		},
		device: {
			total: 0,
			pc: 0,
			mobile: 0,
			both: 0,
		},
		clients: {
			pakkiWebPc: 0,
			pakkiWebMobile: 0,
			pakkiPwaPc: 0,
			pakkiPwaMobile: 0,
			classicWebPc: 0,
			classicWebMobile: 0,
			classicPwaPc: 0,
			classicPwaMobile: 0,
		},
	};
}

function accumulateWindow(records: Iterable<UserBucketTimestamps>, cutoffMs: number): ClientUsageWindowStat {
	const out = createEmptyWindowStat();

	for (const rec of records) {
		const pakkiWebAt = Math.max(rec.pakkiWebPc, rec.pakkiWebMobile, rec.legacyPakkiWeb);
		const pakkiPwaAt = Math.max(rec.pakkiPwaPc, rec.pakkiPwaMobile, rec.legacyPakkiPwa);
		const classicWebAt = Math.max(rec.classicWebPc, rec.classicWebMobile, rec.legacyClassicWeb);
		const classicPwaAt = Math.max(rec.classicPwaPc, rec.classicPwaMobile, rec.legacyClassicPwa);

		const pakkiAt = Math.max(pakkiWebAt, pakkiPwaAt);
		const classicAt = Math.max(classicWebAt, classicPwaAt);
		const hasPakki = pakkiAt >= cutoffMs;
		const hasClassic = classicAt >= cutoffMs;

		if (hasPakki || hasClassic) {
			out.ui.total += 1;
			if (hasPakki && hasClassic) {
				out.ui.both += 1;
			}
			if (pakkiAt >= classicAt) {
				out.ui.pakki += 1;
			} else {
				out.ui.classic += 1;
			}
		}

		const webAt = Math.max(pakkiWebAt, classicWebAt);
		const pwaAt = Math.max(pakkiPwaAt, classicPwaAt);
		const appAt = rec.app;

		const hasWeb = webAt >= cutoffMs;
		const hasPwa = pwaAt >= cutoffMs;
		const hasApp = appAt >= cutoffMs;
		const activeKinds = (hasWeb ? 1 : 0) + (hasPwa ? 1 : 0) + (hasApp ? 1 : 0);

		if (activeKinds > 0) {
			out.platform.total += 1;
			if (activeKinds >= 2) {
				out.platform.multi += 1;
			}

			const activeWebAt = hasWeb ? webAt : -1;
			const activePwaAt = hasPwa ? pwaAt : -1;
			const activeAppAt = hasApp ? appAt : -1;

			if (activePwaAt >= activeWebAt && activePwaAt >= activeAppAt) {
				out.platform.pwa += 1;
				if (pakkiPwaAt >= classicPwaAt && pakkiPwaAt >= cutoffMs) {
					out.platform.pakkiPwa += 1;
				}
			} else if (activeWebAt >= activeAppAt) {
				out.platform.web += 1;
			} else {
				out.platform.app += 1;
			}
		}

		// Device form factor (PC vs mobile/tablet) & 8-way primary breakdown for web/PWA users with form-factor tags
		const pcAt = Math.max(rec.pakkiWebPc, rec.pakkiPwaPc, rec.classicWebPc, rec.classicPwaPc);
		const mobileAt = Math.max(rec.pakkiWebMobile, rec.pakkiPwaMobile, rec.classicWebMobile, rec.classicPwaMobile);
		const hasPc = pcAt >= cutoffMs;
		const hasMobile = mobileAt >= cutoffMs;

		if (hasPc || hasMobile) {
			out.device.total += 1;
			if (hasPc && hasMobile) {
				out.device.both += 1;
			}
			if (mobileAt > pcAt) {
				out.device.mobile += 1;
			} else {
				out.device.pc += 1;
			}

			const candidates: ReadonlyArray<[keyof ClientEightWayWindowStat, number]> = [
				['pakkiPwaMobile', rec.pakkiPwaMobile],
				['pakkiPwaPc', rec.pakkiPwaPc],
				['pakkiWebMobile', rec.pakkiWebMobile],
				['pakkiWebPc', rec.pakkiWebPc],
				['classicPwaMobile', rec.classicPwaMobile],
				['classicPwaPc', rec.classicPwaPc],
				['classicWebMobile', rec.classicWebMobile],
				['classicWebPc', rec.classicWebPc],
			];
			let bestKey: keyof ClientEightWayWindowStat | null = null;
			let bestTs = -1;
			for (const [k, ts] of candidates) {
				if (ts >= cutoffMs && ts > bestTs) {
					bestTs = ts;
					bestKey = k;
				}
			}
			if (bestKey) {
				out.clients[bestKey] += 1;
			}
		}
	}

	return out;
}

export function classifyClientBucket(
	hasAppToken: boolean,
	rawHeader: string | string[] | undefined,
): ClientUsageBucket | null {
	if (hasAppToken) {
		return 'app';
	}
	const single = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
	if (typeof single !== 'string') {
		return null;
	}
	const normalized = single.trim().toLowerCase();
	return Object.hasOwn(HEADER_TO_BUCKET, normalized) ? HEADER_TO_BUCKET[normalized] : null;
}

@Injectable()
export class ClientUsageStatsService {
	private readonly logger: Logger;
	private readonly lastRecordedByUserBucket = new Map<string, number>();
	private lastPrunedAt = 0;

	constructor(
		@Inject(DI.redis) private readonly redisClient: Redis.Redis,
		loggerService: LoggerService,
	) {
		this.logger = loggerService.getLogger('clientStats', 'cyan');
	}

	@bindThis
	public recordRequest(
		user: { id: string; host?: string | null; isBot?: boolean },
		hasAppToken: boolean,
		rawHeader: string | string[] | undefined,
		nowMs = Date.now(),
	): void {
		if (!user.id || user.host != null || user.isBot === true) {
			return;
		}

		const bucket = classifyClientBucket(hasAppToken, rawHeader);
		if (bucket == null) {
			return;
		}

		const throttleKey = `${user.id}:${bucket}`;
		const prevAt = this.lastRecordedByUserBucket.get(throttleKey);
		if (prevAt !== undefined && nowMs - prevAt < CLIENT_STATS_THROTTLE_MS) {
			return;
		}

		if (this.lastRecordedByUserBucket.has(throttleKey)) {
			this.lastRecordedByUserBucket.delete(throttleKey);
		} else if (this.lastRecordedByUserBucket.size >= MAX_THROTTLE_ENTRIES) {
			const oldest = this.lastRecordedByUserBucket.keys().next();
			if (!oldest.done) {
				this.lastRecordedByUserBucket.delete(oldest.value);
			}
		}
		this.lastRecordedByUserBucket.set(throttleKey, nowMs);

		const shouldPrune = nowMs - this.lastPrunedAt >= PRUNE_INTERVAL_MS;
		if (shouldPrune) {
			this.lastPrunedAt = nowMs;
		}

		const pipeline = this.redisClient.pipeline();
		pipeline.zadd(REDIS_KEYS[bucket], nowMs, user.id);
		if (shouldPrune) {
			const expireBefore = nowMs - RETENTION_MS;
			for (const b of BUCKET_ORDER) {
				pipeline.zremrangebyscore(REDIS_KEYS[b], '-inf', expireBefore);
			}
		}

		void pipeline.exec().then((results) => {
			const firstErr = results?.find(([err]) => err != null)?.[0];
			if (firstErr) {
				if (this.lastRecordedByUserBucket.get(throttleKey) === nowMs) {
					this.lastRecordedByUserBucket.delete(throttleKey);
				}
				this.logger.warn(`Failed to persist client usage stats: ${firstErr.message}`);
			}
		}, (err: unknown) => {
			if (this.lastRecordedByUserBucket.get(throttleKey) === nowMs) {
				this.lastRecordedByUserBucket.delete(throttleKey);
			}
			this.logger.warn(`Failed to execute client usage stats pipeline: ${err instanceof Error ? err.message : String(err)}`);
		});
	}

	@bindThis
	public async getStats(nowMs = Date.now()): Promise<ClientUsageStatsSnapshot> {
		const wauCutoff = nowMs - CLIENT_WINDOW_WAU_MS;
		const dauCutoff = nowMs - CLIENT_WINDOW_DAU_MS;
		const onlineCutoff = nowMs - CLIENT_WINDOW_ONLINE_MS;

		const pipeline = this.redisClient.pipeline();
		for (const bucket of BUCKET_ORDER) {
			pipeline.zrangebyscore(REDIS_KEYS[bucket], wauCutoff, '+inf', 'WITHSCORES');
		}

		const results = await pipeline.exec();
		if (!results) {
			return {
				online: createEmptyWindowStat(),
				dau: createEmptyWindowStat(),
				wau: createEmptyWindowStat(),
			};
		}

		const byUser = new Map<string, UserBucketTimestamps>();

		for (let idx = 0; idx < BUCKET_ORDER.length; idx++) {
			const entry = results[idx];
			if (!entry) continue;
			const [err, raw] = entry;
			if (err) throw err;
			if (!Array.isArray(raw)) continue;

			const bucket = BUCKET_ORDER[idx];
			for (let i = 0; i + 1 < raw.length; i += 2) {
				const userId = String(raw[i]);
				const score = Number(raw[i + 1]);
				if (!userId || !Number.isFinite(score) || score <= 0) continue;

				let rec = byUser.get(userId);
				if (!rec) {
					rec = {
						pakkiWebPc: 0,
						pakkiWebMobile: 0,
						pakkiPwaPc: 0,
						pakkiPwaMobile: 0,
						classicWebPc: 0,
						classicWebMobile: 0,
						classicPwaPc: 0,
						classicPwaMobile: 0,
						legacyPakkiWeb: 0,
						legacyPakkiPwa: 0,
						legacyClassicWeb: 0,
						legacyClassicPwa: 0,
						app: 0,
					};
					byUser.set(userId, rec);
				}

				switch (bucket) {
					case 'pakki:web:pc':
						if (score > rec.pakkiWebPc) rec.pakkiWebPc = score;
						break;
					case 'pakki:web:mobile':
						if (score > rec.pakkiWebMobile) rec.pakkiWebMobile = score;
						break;
					case 'pakki:pwa:pc':
						if (score > rec.pakkiPwaPc) rec.pakkiPwaPc = score;
						break;
					case 'pakki:pwa:mobile':
						if (score > rec.pakkiPwaMobile) rec.pakkiPwaMobile = score;
						break;
					case 'classic:web:pc':
						if (score > rec.classicWebPc) rec.classicWebPc = score;
						break;
					case 'classic:web:mobile':
						if (score > rec.classicWebMobile) rec.classicWebMobile = score;
						break;
					case 'classic:pwa:pc':
						if (score > rec.classicPwaPc) rec.classicPwaPc = score;
						break;
					case 'classic:pwa:mobile':
						if (score > rec.classicPwaMobile) rec.classicPwaMobile = score;
						break;
					case 'pakki:web':
						if (score > rec.legacyPakkiWeb) rec.legacyPakkiWeb = score;
						break;
					case 'pakki:pwa':
						if (score > rec.legacyPakkiPwa) rec.legacyPakkiPwa = score;
						break;
					case 'classic:web':
						if (score > rec.legacyClassicWeb) rec.legacyClassicWeb = score;
						break;
					case 'classic:pwa':
						if (score > rec.legacyClassicPwa) rec.legacyClassicPwa = score;
						break;
					case 'app':
						if (score > rec.app) rec.app = score;
						break;
				}
			}
		}

		const records = Array.from(byUser.values());
		return {
			online: accumulateWindow(records, onlineCutoff),
			dau: accumulateWindow(records, dauCutoff),
			wau: accumulateWindow(records, wauCutoff),
		};
	}
}
