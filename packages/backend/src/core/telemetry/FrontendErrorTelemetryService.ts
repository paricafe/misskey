/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as crypto from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import type * as Redis from 'ioredis';
import { bindThis } from '@/decorators.js';
import { DI } from '@/di-symbols.js';
import { RuntimeDiagnosticsService } from './RuntimeDiagnosticsService.js';
import {
	normalizeErrorTemplate,
	redactSensitiveText,
} from './ServerErrorTelemetryService.js';
import {
	resolveClientFilterList,
	type TelemetryQueryFilters,
} from './client-telemetry-aggregator.js';
import type {
	NormalizedCrashSample,
	TelemetryClient,
	TelemetryCrashErrorType,
	TelemetryNetClass,
	TelemetryPlatform,
	TelemetryRouteGroup,
} from './client-telemetry-schema.js';

const REDIS_PREFIX = 'pari:rum:feErr';
const INDEX_KEY = `${REDIS_PREFIX}:index`;
const META_PREFIX = `${REDIS_PREFIX}:meta:`;
const HOUR_PREFIX = `${REDIS_PREFIX}:h:`;

export const FRONTEND_ERROR_MAX_FINGERPRINTS = 150;
export const FRONTEND_ERROR_RETENTION_DAYS = 7;
const RETENTION_MS = FRONTEND_ERROR_RETENTION_DAYS * 24 * 60 * 60 * 1000;
const REDIS_TTL_SEC = (FRONTEND_ERROR_RETENTION_DAYS + 1) * 24 * 60 * 60;
const PRUNE_INTERVAL_MS = 6 * 60 * 60 * 1000;
const MAX_SAMPLES_PER_SEC = 50;

function toHourEpoch(ms: number): number {
	return Math.floor(ms / 3_600_000) * 3_600_000;
}

export function sanitizeFrontendTelemetryText(raw: string, maxLen: number): string {
	const redacted = redactSensitiveText(raw, Math.max(maxLen, 320));
	const cleaned = redacted
		.replace(/https?:\/\/[^/\s"'<>)]+(\/[^\s"'<>)]*)/gi, '$1')
		.replace(/(^|[\s(/])@[A-Za-z0-9_.-]{1,}(?:@[A-Za-z0-9.-]+)?/g, '$1@<user>')
		.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<email>')
		.replace(/\s+/g, ' ')
		.trim();
	return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
}

export function normalizeFrontendTopFrameForFingerprint(rawTopFrame: string): string {
	return sanitizeFrontendTelemetryText(rawTopFrame, 120)
		// Strip Vite/Rollup content hashes (e.g., home-Ab12Cd34.js -> home.js) and :line:col so releases merge cleanly
		.replace(/-[A-Za-z0-9_-]{6,12}(\.(?:m?js|css))\b/g, '$1')
		.replace(/:\d+(?::\d+)?\)?/g, '')
		.trim()
		.slice(0, 100);
}

export function buildFrontendErrorFingerprint(input: {
	client: TelemetryClient;
	route: TelemetryRouteGroup;
	errorType: TelemetryCrashErrorType;
	message: string;
	topFrame: string;
	stack?: string;
}): {
	fingerprint: string;
	clientFamily: 'pakki' | 'classic';
	template: string;
	sampleMessage: string;
	topFrame: string;
	stack: string;
} {
	const clientFamily: 'pakki' | 'classic' = input.client.startsWith('pakki-') ? 'pakki' : 'classic';
	const sampleMessage = sanitizeFrontendTelemetryText(input.message || input.errorType, 160);
	const template = normalizeErrorTemplate(sampleMessage);
	const topFrame = sanitizeFrontendTelemetryText(input.topFrame || '', 120);
	const frameKey = normalizeFrontendTopFrameForFingerprint(topFrame);
	const stack = input.stack
		? input.stack
			.split('\n')
			.map((l) => sanitizeFrontendTelemetryText(l, 150))
			.filter((l) => l.length > 0)
			.slice(0, 3)
			.join('\n')
			.slice(0, 480)
		: '';

	const fingerprint = crypto
		.createHash('sha1')
		.update(`${clientFamily}|${input.route}|${input.errorType}|${template}|${frameKey}`)
		.digest('hex')
		.slice(0, 12);

	return {
		fingerprint,
		clientFamily,
		template,
		sampleMessage,
		topFrame,
		stack,
	};
}

export interface FrontendErrorItem {
	fingerprint: string;
	clientFamily: 'pakki' | 'classic';
	client: string;
	platform: string;
	route: string;
	errorType: string;
	template: string;
	sampleMessage: string;
	topFrame: string;
	stack: string;
	count: number;
	firstSeen: string;
	lastSeen: string;
	lastVersion: string;
}

export interface FrontendErrorSummary {
	partial?: boolean;
	totalCount: number;
	uniqueFingerprints: number;
	retentionDays: number;
	items: FrontendErrorItem[];
}

function parseRedisHashReply(reply: unknown): Record<string, string> {
	const out: Record<string, string> = {};
	if (Array.isArray(reply)) {
		for (let i = 0; i + 1 < reply.length; i += 2) {
			out[String(reply[i])] = String(reply[i + 1]);
		}
	} else if (reply && typeof reply === 'object') {
		for (const [k, v] of Object.entries(reply as Record<string, unknown>)) {
			out[k] = String(v);
		}
	}
	return out;
}

@Injectable()
export class FrontendErrorTelemetryService {
	private rateSec = 0;
	private rateCount = 0;
	private lastPruneMs = 0;

	constructor(
		@Inject(DI.redis) private readonly redis: Redis.Redis,
		@Optional() private readonly runtimeDiagnostics?: RuntimeDiagnosticsService,
	) {}

	@bindThis
	public async ingestSamples(
		ctx: {
			client: TelemetryClient;
			version: string;
			platform: TelemetryPlatform;
			netClass?: TelemetryNetClass;
		},
		samples: readonly NormalizedCrashSample[],
		nowMs = Date.now(),
	): Promise<number> {
		if (samples.length === 0) return 0;

		const sec = Math.floor(nowMs / 1000);
		if (sec !== this.rateSec) {
			this.rateSec = sec;
			this.rateCount = 0;
		}
		const allowed = Math.max(0, MAX_SAMPLES_PER_SEC - this.rateCount);
		if (allowed < samples.length) this.runtimeDiagnostics?.count('frontend_errors.rate_limited', samples.length - allowed);
		if (allowed <= 0) return 0;

		const batch = samples.slice(0, allowed);
		this.rateCount += batch.length;

		const hourEpoch = toHourEpoch(nowMs);
		const safeVersion = (ctx.version || 'other').replace(/\|/g, '_');
		const safeNetClass = ctx.netClass ?? 'unknown';
		const dimField = `${hourEpoch}|${ctx.client}|${ctx.platform}|${safeVersion}|${safeNetClass}`;
		try {
			const pipe = this.redis.pipeline();
			for (const sample of batch) {
				const fp = buildFrontendErrorFingerprint({
					client: ctx.client,
					route: sample.route,
					errorType: sample.errorType,
					message: sample.message,
					topFrame: sample.topFrame,
					stack: sample.stack,
				});
				const metaKey = `${META_PREFIX}${fp.fingerprint}`;
				const hourKey = `${HOUR_PREFIX}${fp.fingerprint}`;

				pipe.hincrby(hourKey, dimField, sample.count);
				pipe.zadd(INDEX_KEY, 'GT', nowMs, fp.fingerprint);
				pipe.hsetnx(metaKey, 'firstSeen', String(nowMs));
				pipe.hset(metaKey, {
					clientFamily: fp.clientFamily,
					client: ctx.client,
					platform: ctx.platform,
					route: sample.route,
					errorType: sample.errorType,
					template: fp.template,
					sampleMessage: fp.sampleMessage,
					topFrame: fp.topFrame,
					...(fp.stack ? { stack: fp.stack } : {}),
					[`sample:${ctx.client}`]: JSON.stringify({
						m: fp.sampleMessage,
						f: fp.topFrame,
						s: fp.stack,
						v: safeVersion,
						p: ctx.platform,
						n: safeNetClass,
						t: nowMs,
					}),
					lastSeen: String(nowMs),
					lastVersion: safeVersion,
				});
				pipe.expire(metaKey, REDIS_TTL_SEC);
				pipe.expire(hourKey, REDIS_TTL_SEC);
			}
			pipe.expire(INDEX_KEY, REDIS_TTL_SEC);
			pipe.zremrangebyscore(INDEX_KEY, '-inf', nowMs - RETENTION_MS);
			const result = await pipe.exec();
			if (!result || result.some(([err]) => err)) throw new Error('Frontend error telemetry write failed');

			const evicted = await this.redis.zrange(INDEX_KEY, 0, -(FRONTEND_ERROR_MAX_FINGERPRINTS + 1)).catch(() => [] as string[]);
			if (evicted.length > 0) {
				const cleanPipe = this.redis.pipeline();
				cleanPipe.zrem(INDEX_KEY, ...evicted);
				for (const fp of evicted) {
					cleanPipe.del(`${META_PREFIX}${fp}`);
					cleanPipe.del(`${HOUR_PREFIX}${fp}`);
				}
				await cleanPipe.exec().catch(() => undefined);
			}

			if (nowMs - this.lastPruneMs >= PRUNE_INTERVAL_MS) {
				this.lastPruneMs = nowMs;
				await this.pruneExpiredHourFields(nowMs);
			}

			return batch.length;
		} catch {
			this.runtimeDiagnostics?.count('frontend_errors.storage_failure', batch.length);
			return 0;
		}
	}

	private async pruneExpiredHourFields(nowMs: number): Promise<void> {
		const cutoffHour = toHourEpoch(nowMs - RETENTION_MS);
		const fingerprints = await this.redis.zrange(INDEX_KEY, 0, -1).catch(() => [] as string[]);
		if (fingerprints.length === 0) return;

		const keyPipe = this.redis.pipeline();
		for (const fp of fingerprints) {
			keyPipe.hkeys(`${HOUR_PREFIX}${fp}`);
		}
		const replies = await keyPipe.exec().catch(() => null);
		if (!replies) return;

		const delPipe = this.redis.pipeline();
		let hasDeletions = false;
		for (let i = 0; i < fingerprints.length; i++) {
			const rawFields = replies[i]?.[1];
			if (!Array.isArray(rawFields)) continue;
			const expired = rawFields
				.map((f) => String(f))
				.filter((f) => {
					const h = Number(f.split('|', 1)[0]);
					return !Number.isFinite(h) || h < cutoffHour;
				});
			if (expired.length > 0) {
				delPipe.hdel(`${HOUR_PREFIX}${fingerprints[i]}`, ...expired);
				hasDeletions = true;
			}
		}
		if (hasDeletions) {
			await delPipe.exec().catch(() => undefined);
		}
	}

	@bindThis
	public async getSummary(
		filters: TelemetryQueryFilters = { range: '7d' },
		nowMs = Date.now(),
	): Promise<FrontendErrorSummary> {
		const windowMs = filters.range === '24h'
			? 24 * 60 * 60 * 1000
			: Math.min(RETENTION_MS, (filters.range === '30d' ? 30 : 7) * 24 * 60 * 60 * 1000);
		const cutoffMs = nowMs - windowMs;
		const cutoffHour = toHourEpoch(cutoffMs);
		const allowedClients = resolveClientFilterList(filters.client);
		const allowedClientSet = allowedClients ? new Set<string>(allowedClients) : null;

		let partial = false;
		const rawIndexWithScores = await this.redis
			.zrevrangebyscore(INDEX_KEY, '+inf', cutoffMs, 'WITHSCORES', 'LIMIT', 0, FRONTEND_ERROR_MAX_FINGERPRINTS)
			.catch(() => { partial = true; return [] as string[]; });

		const indexedEntries: Array<{ fp: string; score: number }> = [];
		for (let i = 0; i + 1 < rawIndexWithScores.length; i += 2) {
			indexedEntries.push({
				fp: rawIndexWithScores[i],
				score: Number(rawIndexWithScores[i + 1]) || 0,
			});
		}

		const items: FrontendErrorItem[] = [];
		if (indexedEntries.length > 0) {
			const pipe = this.redis.pipeline();
			for (const { fp } of indexedEntries) {
				pipe.hgetall(`${META_PREFIX}${fp}`);
				pipe.hgetall(`${HOUR_PREFIX}${fp}`);
			}
			const replies = await pipe.exec().catch(() => null);
			if (!replies || replies.some(([err]) => err)) partial = true;
			if (replies) {
				for (let i = 0; i < indexedEntries.length; i++) {
					const { fp, score } = indexedEntries[i];
					const meta = parseRedisHashReply(replies[i * 2]?.[1]);
					const hours = parseRedisHashReply(replies[i * 2 + 1]?.[1]);
					if (!meta.errorType && !meta.template) continue;

					let windowCount = 0;
					let topDimCount = -1;
					let matchedClient = meta.client || 'classic-web-pc';
					let matchedPlatform = meta.platform || 'desktop-other';
					let matchedVersion = meta.lastVersion || 'other';
					let latestMatchedHour = -1;

					for (const [field, cStr] of Object.entries(hours)) {
						const parts = field.split('|');
						const h = Number(parts[0]);
						const c = Number(cStr);
						if (!Number.isFinite(h) || h < cutoffHour || !Number.isFinite(c) || c <= 0) continue;

						const fClient = parts[1] || meta.client || 'classic-web-pc';
						const fPlatform = parts[2] || meta.platform || 'desktop-other';
						const fVersion = parts[3] || meta.lastVersion || 'other';
						const fNetClass = parts[4] || 'unknown';

						if (allowedClientSet && !allowedClientSet.has(fClient)) continue;
						if (filters.platform && filters.platform !== 'all' && fPlatform !== filters.platform) continue;
						if (filters.version && filters.version !== 'all' && fVersion !== filters.version) continue;
						if (filters.netClass && filters.netClass !== 'all' && fNetClass !== filters.netClass) continue;

						const cnt = Math.trunc(c);
						windowCount += cnt;
						if (cnt > topDimCount || (cnt === topDimCount && h > latestMatchedHour)) {
							topDimCount = cnt;
							matchedClient = fClient;
							matchedPlatform = fPlatform;
						}
						if (h >= latestMatchedHour) {
							latestMatchedHour = h;
							matchedVersion = fVersion;
						}
					}
					if (windowCount <= 0) continue;

					const firstSeen = Number(meta.firstSeen) || score || nowMs;
					let sampleMessage = meta.sampleMessage || '';
					let topFrame = meta.topFrame || '';
					let stack = meta.stack || '';
					let lastSeen = Math.max(Number(meta.lastSeen) || 0, score) || nowMs;
					const filteringVersion = Boolean(filters.version && filters.version !== 'all');
					const filteringPlatform = Boolean(filters.platform && filters.platform !== 'all');
					const filteringNetClass = Boolean(filters.netClass && filters.netClass !== 'all');

					const rawClientSample = meta[`sample:${matchedClient}`];
					let sampleMatched = (!filteringVersion || meta.lastVersion === matchedVersion)
						&& (!filteringPlatform || meta.platform === filters.platform)
						&& !filteringNetClass;
					if (rawClientSample) {
						try {
							const parsed = JSON.parse(rawClientSample) as { m?: string; f?: string; s?: string; v?: string; p?: string; n?: string; t?: number };
							sampleMatched = (!filteringVersion || parsed.v === matchedVersion)
								&& (!filteringPlatform || parsed.p === filters.platform)
								&& (!filteringNetClass || parsed.n === filters.netClass);
							if (sampleMatched) {
								if (typeof parsed.m === 'string') sampleMessage = parsed.m;
								if (typeof parsed.f === 'string') topFrame = parsed.f;
								if (typeof parsed.s === 'string') stack = parsed.s;
								if (typeof parsed.t === 'number' && Number.isFinite(parsed.t) && parsed.t > 0) {
									lastSeen = parsed.t;
								}
							}
						} catch {
							// Keep top-level meta sample on malformed JSON
						}
					}
					if (!sampleMatched) {
						sampleMessage = meta.template || sampleMessage;
						topFrame = '';
						stack = '';
						if (latestMatchedHour > 0) lastSeen = latestMatchedHour;
					}

					items.push({
						fingerprint: fp,
						clientFamily: meta.clientFamily === 'pakki' ? 'pakki' : 'classic',
						client: matchedClient,
						platform: matchedPlatform,
						route: meta.route || 'other',
						errorType: meta.errorType || 'Other',
						template: meta.template || '',
						sampleMessage,
						topFrame,
						stack,
						count: windowCount,
						firstSeen: new Date(firstSeen).toISOString(),
						lastSeen: new Date(lastSeen).toISOString(),
						lastVersion: matchedVersion,
					});
				}
			}
		}

		items.sort((a, b) => b.count - a.count || Date.parse(b.lastSeen) - Date.parse(a.lastSeen));
		const totalCount = items.reduce((sum, item) => sum + item.count, 0);

		return {
			...(partial ? { partial } : {}),
			totalCount,
			uniqueFingerprints: items.length,
			retentionDays: FRONTEND_ERROR_RETENTION_DAYS,
			items,
		};
	}

	@bindThis
	public async clearAll(): Promise<number> {
		const existing = await this.redis.zrange(INDEX_KEY, 0, -1);
		const pipe = this.redis.pipeline();
		pipe.del(INDEX_KEY);
		for (const fp of existing) {
			pipe.del(`${META_PREFIX}${fp}`);
			pipe.del(`${HOUR_PREFIX}${fp}`);
		}
		const results = await pipe.exec();
		if (results) {
			for (const [err] of results) {
				if (err) throw err;
			}
		}
		return existing.length;
	}
}
