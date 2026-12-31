/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as crypto from 'node:crypto';
import { Inject, Injectable, Optional, type OnApplicationShutdown } from '@nestjs/common';
import type * as Redis from 'ioredis';
import type { DataSource } from 'typeorm';
import type { Config } from '@/config.js';
import { bindThis } from '@/decorators.js';
import { DI } from '@/di-symbols.js';
import { classifySameOriginHostBucket, isSameOriginBrowserRequest } from '@/misc/same-origin-request.js';
import { RuntimeDiagnosticsService } from './RuntimeDiagnosticsService.js';
import { LoggerService } from '@/core/LoggerService.js';
import { MetaService } from '@/core/MetaService.js';
import type Logger from '@/logger.js';
import type {
	ClientTelemetryCounterHourlyRepository,
	ClientTelemetryHistogramHourlyRepository,
} from '@/models/_.js';
import {
	getBinBounds,
	HISTOGRAM_METRIC_SPECS,
	mergeBins,
	TELEMETRY_BUDGETS,
	validateAndNormalizeIngestPayload,
	type CounterMetricName,
	type HistogramMetricName,
	type NormalizedHistogramEntry,
	type TelemetryClient,
	type TelemetryNetClass,
	type TelemetryPlatform,
} from './client-telemetry-schema.js';
import { parseRedisHashReply, toHourEpoch } from './telemetry-redis-utils.js';
import {
	buildAiExportBundle,
	buildClientComparison,
	buildHardwareProfile,
	buildHealthHeadline,
	buildInteractionBreakdown,
	buildNetworkBreakdown,
	buildPerformanceBreakdown,
	buildVersionDiff,
	detectAnomalies,
	extractOrderedVersions,
	rangeKeyToMs,
	resolveClientFilterList,
	type CounterRowLike,
	type HistogramRowLike,
	type TelemetryQueryFilters,
	type TelemetryRangeKey,
} from './client-telemetry-aggregator.js';
import { createDiagnosticExport } from './diagnostic-export.js';
import { ServerErrorTelemetryService } from './ServerErrorTelemetryService.js';
import { FrontendErrorTelemetryService } from './FrontendErrorTelemetryService.js';

const REDIS_PREFIX = 'pari:rum';
const DIRTY_HIST_KEY = `${REDIS_PREFIX}:dirty:h`;
const DIRTY_CNT_KEY = `${REDIS_PREFIX}:dirty:c`;
const REDIS_BUCKET_TTL_SEC = 48 * 60 * 60;
const FLUSH_INTERVAL_MS = 15 * 60 * 1000;
const PRUNE_INTERVAL_MS = 6 * 60 * 60 * 1000;

const IP_RATE_LIMIT_PER_MIN = 12;
const GLOBAL_RATE_LIMIT_PER_MIN = 5000;
const MAX_ACTIVE_VERSIONS = 5;

const ORIGIN_HISTOGRAM_MAP: Partial<Record<HistogramMetricName, HistogramMetricName>> = {
	boot_ttfb_ms: 'origin_boot_ttfb_ms',
	boot_first_note_ms: 'origin_boot_first_note_ms',
	cwv_lcp_ms: 'origin_cwv_lcp_ms',
	inp_ms: 'origin_inp_ms',
	api_latency_ms: 'origin_api_latency_ms',
	api_server_ms: 'origin_api_server_ms',
	api_network_ms: 'origin_api_network_ms',
};

// Atomically read a histogram hash and delete it so concurrent workers never double-count on rollup.
// Pass the unprefixed dirty-set member via ARGV[1] because ioredis prepends keyPrefix to KEYS[*] only.
const LUA_TAKE_HIST = `
local data = redis.call('HGETALL', KEYS[1])
if #data > 0 then
  redis.call('DEL', KEYS[1])
end
redis.call('SREM', KEYS[2], ARGV[1])
return data
`;

const LUA_TAKE_CNT = `
local val = redis.call('GET', KEYS[1])
if val then
  redis.call('DEL', KEYS[1])
end
redis.call('SREM', KEYS[2], ARGV[1])
return val
`;

export type IngestResult =
	| { accepted: true; histograms: number; counters: number }
	| { accepted: false; reason: 'disabled' | 'origin_mismatch' | 'rate_limited' | 'global_limit' | 'invalid_payload' | 'storage_failure' | 'samples_dropped' };

interface ParsedRedisDimensionKey {
	kind: 'h' | 'c';
	hourEpoch: number;
	client: string;
	version: string;
	metric: string;
	scope: string;
	platform: string;
	netClass: string;
}

function buildDimKey(
	kind: 'h' | 'c',
	hourEpoch: number,
	client: string,
	version: string,
	metric: string,
	scope: string,
	platform: string,
	netClass: string,
): string {
	// Use '|' separator so scopes containing ':' (e.g. timeline:home, note:detail:TypeError) remain unambiguous.
	return `${REDIS_PREFIX}:${kind}|${hourEpoch}|${client}|${version}|${metric}|${scope}|${platform}|${netClass}`;
}

function parseDimKey(key: string): ParsedRedisDimensionKey | null {
	const prefix = `${REDIS_PREFIX}:`;
	if (!key.startsWith(prefix)) return null;
	const parts = key.slice(prefix.length).split('|');
	if (parts.length !== 8) return null;
	const [kind, hourStr, client, version, metric, scope, platform, netClass] = parts;
	if (kind !== 'h' && kind !== 'c') return null;
	const hourEpoch = Number(hourStr);
	if (!Number.isFinite(hourEpoch) || hourEpoch <= 0) return null;
	return { kind, hourEpoch, client, version, metric, scope, platform, netClass };
}

@Injectable()
export class ClientTelemetryService implements OnApplicationShutdown {
	private readonly logger: Logger;
	private flushTimer: NodeJS.Timeout | null = null;
	private pruneTimer: NodeJS.Timeout | null = null;
	private flushing = false;
	private dailySaltDay = '';
	private dailySalt = crypto.randomBytes(32);
	private readonly hourlyAcceptedVersions = new Map<number, Set<string>>();

	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.redis) private redis: Redis.Redis,
		@Inject(DI.db) private db: DataSource,
		@Inject(DI.clientTelemetryHistogramHourlyRepository)
		private histRepo: ClientTelemetryHistogramHourlyRepository,
		@Inject(DI.clientTelemetryCounterHourlyRepository)
		private cntRepo: ClientTelemetryCounterHourlyRepository,
		private metaService: MetaService,
		loggerService: LoggerService,
		@Optional() private serverErrorTelemetryService?: ServerErrorTelemetryService,
		@Optional() private frontendErrorTelemetryService?: FrontendErrorTelemetryService,
		@Optional() private readonly runtimeDiagnostics?: RuntimeDiagnosticsService,
	) {
		this.logger = loggerService.getLogger('clientTelemetry', 'cyan');
	}

	private getDailySalt(nowMs: number): Buffer {
		const day = new Date(nowMs).toISOString().slice(0, 10);
		if (day !== this.dailySaltDay) {
			this.dailySaltDay = day;
			this.dailySalt = crypto.randomBytes(32);
		}
		return this.dailySalt;
	}

	private hashIpAnonymous(ip: string, nowMs: number): string {
		return crypto
			.createHmac('sha256', this.getDailySalt(nowMs))
			.update(ip)
			.digest('base64url')
			.slice(0, 22);
	}

	private isOriginAllowed(opts: {
		origin?: string;
		referer?: string;
		secFetchSite?: string | string[];
		host?: string | string[];
		forwardedHost?: string | string[];
		protocol?: string;
	}): boolean {
		return isSameOriginBrowserRequest({
			configUrl: this.config.url,
			secFetchSite: opts.secFetchSite,
			origin: opts.origin,
			referer: opts.referer,
			host: opts.host,
			forwardedHost: opts.forwardedHost,
			protocol: opts.protocol,
		});
	}

	private recordAndResolveVersion(candidateVersion: string, hourEpoch: number): string {
		const pinnedCurrent = typeof this.config.version === 'string' && this.config.version.length > 0
			? this.config.version
			: null;
		if (candidateVersion === 'other') return 'other';
		if (candidateVersion === pinnedCurrent) return candidateVersion;
		if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(candidateVersion)) {
			return 'other';
		}

		// Cap distinct persisted version dimensions per hour bucket (pinnedCurrent + up to MAX_ACTIVE_VERSIONS - 1 others)
		// so malformed/flooded versions cannot explode Redis/PG cardinality while still rotating cleanly every hour.
		let accepted = this.hourlyAcceptedVersions.get(hourEpoch);
		if (!accepted) {
			// Retain only recent 2 hour windows in memory
			for (const h of this.hourlyAcceptedVersions.keys()) {
				if (h < hourEpoch - 3_600_000) this.hourlyAcceptedVersions.delete(h);
			}
			accepted = new Set<string>();
			if (pinnedCurrent) accepted.add(pinnedCurrent);
			this.hourlyAcceptedVersions.set(hourEpoch, accepted);
		}
		if (accepted.has(candidateVersion)) {
			return candidateVersion;
		}
		if (accepted.size < MAX_ACTIVE_VERSIONS) {
			accepted.add(candidateVersion);
			return candidateVersion;
		}
		return 'other';
	}

	@bindThis
	public async ingest(
		rawBody: unknown,
		opts: {
			ip?: string;
			origin?: string;
			referer?: string;
			secFetchSite?: string | string[];
			host?: string | string[];
			forwardedHost?: string | string[];
			protocol?: string;
			nowMs?: number;
		} = {},
	): Promise<IngestResult> {
		const nowMs = opts.nowMs ?? Date.now();
		const meta = await this.metaService.fetch();
		if ((meta.clientTelemetrySampleRate ?? 1.0) <= 0) {
			return { accepted: false, reason: 'disabled' };
		}

		if (!this.isOriginAllowed(opts)) {
			return { accepted: false, reason: 'origin_mismatch' };
		}

		const minuteBucket = Math.floor(nowMs / 60_000);
		try {
			const globalKey = `${REDIS_PREFIX}:rl:global:${minuteBucket}`;
			const ipHash = opts.ip ? this.hashIpAnonymous(opts.ip, nowMs) : null;
			const ipKey = ipHash ? `${REDIS_PREFIX}:rl:ip:${minuteBucket}:${ipHash}` : null;

			const rlPipe = this.redis.pipeline();
			rlPipe.incr(globalKey);
			rlPipe.expire(globalKey, 120);
			if (ipKey) {
				rlPipe.incr(ipKey);
				rlPipe.expire(ipKey, 120);
			}
			const rlRes = await rlPipe.exec();
			if (!rlRes || rlRes.some(([err]) => err)) throw new Error('Rate-limit pipeline failed');
			const globalCount = Number(rlRes?.[0]?.[1] ?? 0);
			if (globalCount > GLOBAL_RATE_LIMIT_PER_MIN) {
				return { accepted: false, reason: 'global_limit' };
			}
			if (ipKey) {
				const ipCount = Number(rlRes?.[2]?.[1] ?? 0);
				if (ipCount > IP_RATE_LIMIT_PER_MIN) {
					return { accepted: false, reason: 'rate_limited' };
				}
			}
		} catch {
			this.runtimeDiagnostics?.count('ingest.redis_failure');
			return { accepted: false, reason: 'storage_failure' };
		}

		const batch = validateAndNormalizeIngestPayload(rawBody);
		if (!batch) {
			return { accepted: false, reason: 'invalid_payload' };
		}

		if (batch.droppedEntries) this.runtimeDiagnostics?.count('ingest.dropped_entries', batch.droppedEntries);
		if (batch.droppedRetryRequests) this.runtimeDiagnostics?.count('ingest.dropped_retry_requests', batch.droppedRetryRequests);
		const hourEpoch = toHourEpoch(nowMs);
		batch.ctx.version = this.recordAndResolveVersion(batch.ctx.version, hourEpoch);
		const hostBucket = classifySameOriginHostBucket({
			configUrl: this.config.url,
			origin: opts.origin,
			referer: opts.referer,
			host: typeof opts.host === 'string' ? opts.host : undefined,
			forwardedHost: opts.forwardedHost,
		});
		const pipe = this.redis.pipeline();
		const histogramKeys: string[] = [];
		const counterKeys: string[] = [];

		const writeHistogram = (h: NormalizedHistogramEntry) => {
			const key = buildDimKey(
				'h',
				hourEpoch,
				batch.ctx.client,
				batch.ctx.version,
				h.name,
				h.scope,
				batch.ctx.platform,
				batch.ctx.netClass,
			);
			pipe.hincrby(key, 'cnt', h.count);
			pipe.hincrby(key, 'sum', h.sum);
			for (let i = 0; i < h.bins.length; i++) {
				if (h.bins[i] > 0) {
					pipe.hincrby(key, `b${i}`, h.bins[i]);
				}
			}
			if (h.max > 0) {
				pipe.eval(
					`local cur = tonumber(redis.call('HGET', KEYS[1], 'max') or '0'); if tonumber(ARGV[1]) > cur then redis.call('HSET', KEYS[1], 'max', ARGV[1]) end`,
					1,
					key,
					String(h.max),
				);
			}
			pipe.expire(key, REDIS_BUCKET_TTL_SEC);
			histogramKeys.push(key);
		};

		const writeCounter = (name: CounterMetricName, scope: string, value: number) => {
			const key = buildDimKey(
				'c',
				hourEpoch,
				batch.ctx.client,
				batch.ctx.version,
				name,
				scope,
				batch.ctx.platform,
				batch.ctx.netClass,
			);
			pipe.incrby(key, value);
			pipe.expire(key, REDIS_BUCKET_TTL_SEC);
			counterKeys.push(key);
		};

		const originHistograms = hostBucket ? new Map<HistogramMetricName, NormalizedHistogramEntry>() : null;
		for (const h of batch.histograms) {
			writeHistogram(h);
			if (hostBucket && originHistograms) {
				const mapped = ORIGIN_HISTOGRAM_MAP[h.name];
				if (mapped) {
					const existing = originHistograms.get(mapped);
					if (existing) {
						mergeBins(existing.bins, h.bins);
						existing.count += h.count;
						existing.sum += h.sum;
						if (h.max > existing.max) existing.max = h.max;
					} else {
						originHistograms.set(mapped, {
							name: mapped,
							scope: hostBucket,
							bins: [...h.bins],
							count: h.count,
							sum: h.sum,
							max: h.max,
						});
					}
				}
			}
		}

		const originCounters = hostBucket ? new Map<CounterMetricName, number>() : null;
		const addOriginCounter = (name: CounterMetricName, value: number) => {
			if (!originCounters || value <= 0) return;
			originCounters.set(name, (originCounters.get(name) ?? 0) + value);
		};

		for (const c of batch.counters) {
			writeCounter(c.name, c.scope, c.value);
			if (hostBucket) {
				if (c.name === 'env_os') addOriginCounter('origin_page_starts', c.value);
				else if (c.name === 'api_total') addOriginCounter('origin_api_total', c.value);
				else if (c.name === 'api_retry_observed') {
					addOriginCounter('origin_api_total', c.value);
					addOriginCounter('origin_api_retry_obs', c.value);
				} else if (c.name === 'api_failed') addOriginCounter('origin_api_failed', c.value);
				else if (c.name === 'api_timeout') addOriginCounter('origin_api_timeout', c.value);
				else if (
					c.name === 'api_retry_gateway'
					|| c.name === 'api_retry_timeout'
					|| c.name === 'api_retry_network'
					|| c.name === 'api_retry_stream'
				) {
					addOriginCounter('origin_api_retried', c.value);
				} else if (c.name === 'tl_sync_fail') addOriginCounter('origin_tl_sync_fail', c.value);
			}
		}

		if (hostBucket && (batch.histograms.length > 0 || batch.counters.length > 0)) {
			addOriginCounter('origin_batches', 1);
			if (originHistograms) {
				for (const h of originHistograms.values()) {
					writeHistogram(h);
				}
			}
			if (originCounters) {
				for (const [name, value] of originCounters) {
					writeCounter(name, hostBucket, value);
				}
			}
		}

		if (histogramKeys.length) {
			pipe.sadd(DIRTY_HIST_KEY, ...histogramKeys);
			pipe.expire(DIRTY_HIST_KEY, REDIS_BUCKET_TTL_SEC);
		}
		if (counterKeys.length) {
			pipe.sadd(DIRTY_CNT_KEY, ...counterKeys);
			pipe.expire(DIRTY_CNT_KEY, REDIS_BUCKET_TTL_SEC);
		}

		if (batch.histograms.length > 0 || batch.counters.length > 0) {
			const replies = await pipe.exec().catch(() => null);
			if (!replies || replies.some(([err]) => err)) {
				this.runtimeDiagnostics?.count('ingest.redis_failure');
				return { accepted: false, reason: 'storage_failure' };
			}
		}
		if (batch.crashSamples.length > 0) {
			const accepted = await this.frontendErrorTelemetryService?.ingestSamples(batch.ctx, batch.crashSamples);
			if (!accepted) return { accepted: false, reason: 'samples_dropped' };
		}

		if (hostBucket) {
			this.runtimeDiagnostics?.count(`ingest.accepted.${hostBucket}`);
		}

		return {
			accepted: true,
			histograms: batch.histograms.length,
			counters: batch.counters.length,
		};
	}

	@bindThis
	public async flushRedisToDb(): Promise<{ histogramsFlushed: number; countersFlushed: number }> {
		if (this.flushing) return { histogramsFlushed: 0, countersFlushed: 0 };
		this.flushing = true;
		let histogramsFlushed = 0;
		let countersFlushed = 0;

		try {
			const dirtyHistKeys = await this.redis.smembers(DIRTY_HIST_KEY);
			for (const key of dirtyHistKeys) {
				const parsed = parseDimKey(key);
				if (!parsed || parsed.kind !== 'h' || !Object.hasOwn(HISTOGRAM_METRIC_SPECS, parsed.metric)) {
					await this.redis.srem(DIRTY_HIST_KEY, key);
					continue;
				}
				const reply = await this.redis.eval(LUA_TAKE_HIST, 2, key, DIRTY_HIST_KEY, key);
				const hash = parseRedisHashReply(reply);
				const count = Number(hash.cnt ?? 0);
				if (!Number.isFinite(count) || count <= 0) continue;

				const sum = Number(hash.sum ?? 0);
				const max = Number(hash.max ?? 0);
				const binLen = getBinBounds(HISTOGRAM_METRIC_SPECS[parsed.metric as HistogramMetricName].binKind).length;
				const bins = new Array<number>(binLen).fill(0);
				for (let i = 0; i < binLen; i++) {
					const v = Number(hash[`b${i}`] ?? 0);
					if (Number.isFinite(v) && v > 0) bins[i] = Math.trunc(v);
				}

				try {
					await this.db.query(
						`INSERT INTO "client_telemetry_histogram_hourly"
							("bucketHour", "client", "version", "metric", "scope", "platform", "netClass", "sampleCount", "valueSum", "valueMax", "bins")
						VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
						ON CONFLICT ("bucketHour", "client", "version", "metric", "scope", "platform", "netClass")
						DO UPDATE SET
							"sampleCount" = "client_telemetry_histogram_hourly"."sampleCount" + EXCLUDED."sampleCount",
							"valueSum" = "client_telemetry_histogram_hourly"."valueSum" + EXCLUDED."valueSum",
							"valueMax" = GREATEST("client_telemetry_histogram_hourly"."valueMax", EXCLUDED."valueMax"),
							"bins" = (
								SELECT ARRAY(
									SELECT COALESCE("client_telemetry_histogram_hourly"."bins"[i], 0) + COALESCE(EXCLUDED."bins"[i], 0)
									FROM generate_subscripts(EXCLUDED."bins", 1) AS s(i)
									ORDER BY i
								)
							)`,
						[
							new Date(parsed.hourEpoch),
							parsed.client,
							parsed.version,
							parsed.metric,
							parsed.scope,
							parsed.platform,
							parsed.netClass,
							Math.trunc(count),
							Math.trunc(sum),
							Math.trunc(max),
							bins,
						],
					);
					histogramsFlushed += 1;
				} catch (err) {
					this.runtimeDiagnostics?.count('ingest.rollup_failure');
					this.logger.warn(`Failed to upsert histogram bucket ${key}, restoring to Redis: ${String(err)}`);
					const restore = this.redis.pipeline();
					restore.hincrby(key, 'cnt', Math.trunc(count));
					restore.hincrby(key, 'sum', Math.trunc(sum));
					for (let i = 0; i < bins.length; i++) {
						if (bins[i] > 0) restore.hincrby(key, `b${i}`, bins[i]);
					}
					if (max > 0) {
						restore.eval(
							`local cur = tonumber(redis.call('HGET', KEYS[1], 'max') or '0'); if tonumber(ARGV[1]) > cur then redis.call('HSET', KEYS[1], 'max', ARGV[1]) end`,
							1,
							key,
							String(Math.trunc(max)),
						);
					}
					restore.expire(key, REDIS_BUCKET_TTL_SEC);
					restore.sadd(DIRTY_HIST_KEY, key);
					const restored = await restore.exec().catch(() => null);
					if (!restored || restored.some(([err]) => err)) this.runtimeDiagnostics?.count('ingest.restore_failure');
				}
			}

			const dirtyCntKeys = await this.redis.smembers(DIRTY_CNT_KEY);
			for (const key of dirtyCntKeys) {
				const parsed = parseDimKey(key);
				if (!parsed || parsed.kind !== 'c') {
					await this.redis.srem(DIRTY_CNT_KEY, key);
					continue;
				}
				const rawVal = await this.redis.eval(LUA_TAKE_CNT, 2, key, DIRTY_CNT_KEY, key);
				const count = Number(rawVal ?? 0);
				if (!Number.isFinite(count) || count <= 0) continue;

				try {
					await this.db.query(
						`INSERT INTO "client_telemetry_counter_hourly"
							("bucketHour", "client", "version", "metric", "scope", "platform", "netClass", "totalCount")
						VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
						ON CONFLICT ("bucketHour", "client", "version", "metric", "scope", "platform", "netClass")
						DO UPDATE SET
							"totalCount" = "client_telemetry_counter_hourly"."totalCount" + EXCLUDED."totalCount"`,
						[
							new Date(parsed.hourEpoch),
							parsed.client,
							parsed.version,
							parsed.metric,
							parsed.scope,
							parsed.platform,
							parsed.netClass,
							Math.trunc(count),
						],
					);
					countersFlushed += 1;
				} catch (err) {
					this.runtimeDiagnostics?.count('ingest.rollup_failure');
					this.logger.warn(`Failed to upsert counter bucket ${key}, restoring to Redis: ${String(err)}`);
					const restore = this.redis.pipeline();
					restore.incrby(key, Math.trunc(count));
					restore.expire(key, REDIS_BUCKET_TTL_SEC);
					restore.sadd(DIRTY_CNT_KEY, key);
					const restored = await restore.exec().catch(() => null);
					if (!restored || restored.some(([err]) => err)) this.runtimeDiagnostics?.count('ingest.restore_failure');
				}
			}
		} catch (err) {
			this.runtimeDiagnostics?.count('ingest.rollup_failure');
			throw err;
		} finally {
			if (histogramsFlushed) this.runtimeDiagnostics?.count('ingest.persisted_histograms', histogramsFlushed);
			if (countersFlushed) this.runtimeDiagnostics?.count('ingest.persisted_counters', countersFlushed);
			this.flushing = false;
		}

		return { histogramsFlushed, countersFlushed };
	}

	@bindThis
	public async pruneExpired(): Promise<void> {
		const meta = await this.metaService.fetch();
		const retentionDays = Math.min(90, Math.max(1, meta.clientTelemetryRetentionDays ?? 30));
		const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
		await Promise.all([
			this.db.query(`DELETE FROM "client_telemetry_histogram_hourly" WHERE "bucketHour" < $1`, [cutoff]),
			this.db.query(`DELETE FROM "client_telemetry_counter_hourly" WHERE "bucketHour" < $1`, [cutoff]),
		]);
	}

	@bindThis
	public start(): void {
		if (this.flushTimer != null) return;
		this.flushTimer = setInterval(() => {
			void this.flushRedisToDb().catch((err) => this.logger.warn(`Rollup tick failed: ${String(err)}`));
		}, FLUSH_INTERVAL_MS);
		this.pruneTimer = setInterval(() => {
			void this.pruneExpired().catch((err) => this.logger.warn(`Prune tick failed: ${String(err)}`));
		}, PRUNE_INTERVAL_MS);
	}

	@bindThis
	public async dispose(): Promise<void> {
		if (this.flushTimer) {
			clearInterval(this.flushTimer);
			this.flushTimer = null;
		}
		if (this.pruneTimer) {
			clearInterval(this.pruneTimer);
			this.pruneTimer = null;
		}
		if (process.env.NODE_ENV !== 'test') {
			await this.flushRedisToDb().catch((err) => this.logger.warn(`Shutdown rollup failed: ${String(err)}`));
		}
	}

	@bindThis
	public async onApplicationShutdown(_signal?: string): Promise<void> {
		await this.dispose();
	}

	private matchesFilters(
		row: { bucketHour: Date; client: string; version: string; platform: string; netClass: string },
		fromMs: number,
		filters: TelemetryQueryFilters,
		ignoreVersion = false,
	): boolean {
		if (row.bucketHour.getTime() < fromMs) return false;
		const clientList = resolveClientFilterList(filters.client);
		if (clientList && !clientList.includes(row.client as TelemetryClient)) return false;
		if (filters.platform && filters.platform !== 'all' && row.platform !== filters.platform) return false;
		if (filters.netClass && filters.netClass !== 'all' && row.netClass !== filters.netClass) return false;
		if (!ignoreVersion && filters.version && filters.version !== 'all' && row.version !== filters.version) return false;
		return true;
	}

	private applyClientSqlFilter(
		qb: { andWhere: (sql: string, params?: Record<string, unknown>) => unknown },
		alias: 'h' | 'c',
		filter?: TelemetryQueryFilters['client'],
	): void {
		const clientList = resolveClientFilterList(filter);
		if (!clientList) return;
		if (clientList.length === 1) {
			qb.andWhere(`${alias}.client = :client`, { client: clientList[0] });
			return;
		}
		qb.andWhere(`${alias}.client IN (:...clients)`, { clients: [...clientList] });
	}

	private async loadCombinedRows(
		filters: TelemetryQueryFilters,
		opts: { ignoreVersion?: boolean } = {},
	): Promise<{ from: Date; to: Date; pendingDataPartial: boolean; histRows: HistogramRowLike[]; cntRows: CounterRowLike[] }> {
		const to = new Date();
		const fromMs = to.getTime() - rangeKeyToMs(filters.range);
		const from = new Date(fromMs);

		const histQb = this.histRepo.createQueryBuilder('h').where('h.bucketHour >= :from', { from });
		const cntQb = this.cntRepo.createQueryBuilder('c').where('c.bucketHour >= :from', { from });

		this.applyClientSqlFilter(histQb, 'h', filters.client);
		this.applyClientSqlFilter(cntQb, 'c', filters.client);
		if (filters.platform && filters.platform !== 'all') {
			histQb.andWhere('h.platform = :platform', { platform: filters.platform });
			cntQb.andWhere('c.platform = :platform', { platform: filters.platform });
		}
		if (filters.netClass && filters.netClass !== 'all') {
			histQb.andWhere('h.netClass = :netClass', { netClass: filters.netClass });
			cntQb.andWhere('c.netClass = :netClass', { netClass: filters.netClass });
		}
		if (!opts.ignoreVersion && filters.version && filters.version !== 'all') {
			histQb.andWhere('h.version = :version', { version: filters.version });
			cntQb.andWhere('c.version = :version', { version: filters.version });
		}

		let pendingDataPartial = false;
		const [dbHist, dbCnt, dirtyHistKeys, dirtyCntKeys] = await Promise.all([
			histQb.getMany(),
			cntQb.getMany(),
			this.redis.smembers(DIRTY_HIST_KEY).catch(() => { pendingDataPartial = true; return [] as string[]; }),
			this.redis.smembers(DIRTY_CNT_KEY).catch(() => { pendingDataPartial = true; return [] as string[]; }),
		]);

		const histRows: HistogramRowLike[] = dbHist.map((r) => ({
			bucketHour: r.bucketHour instanceof Date ? r.bucketHour : new Date(r.bucketHour),
			client: r.client,
			version: r.version,
			metric: r.metric,
			scope: r.scope,
			platform: r.platform,
			netClass: r.netClass,
			sampleCount: Number(r.sampleCount),
			valueSum: Number(r.valueSum),
			valueMax: Number(r.valueMax),
			bins: Array.isArray(r.bins) ? r.bins.map((v) => Number(v) || 0) : [],
		}));

		const cntRows: CounterRowLike[] = dbCnt.map((r) => ({
			bucketHour: r.bucketHour instanceof Date ? r.bucketHour : new Date(r.bucketHour),
			client: r.client,
			version: r.version,
			metric: r.metric,
			scope: r.scope,
			platform: r.platform,
			netClass: r.netClass,
			totalCount: Number(r.totalCount),
		}));

		// Merge unflushed real-time deltas from Redis
		if (dirtyHistKeys.length > 0) {
			const matching: ParsedRedisDimensionKey[] = [];
			const matchingKeys: string[] = [];
			for (const key of dirtyHistKeys) {
				const parsed = parseDimKey(key);
				if (!parsed || parsed.kind !== 'h' || !Object.hasOwn(HISTOGRAM_METRIC_SPECS, parsed.metric)) continue;
				if (!this.matchesFilters({ ...parsed, bucketHour: new Date(parsed.hourEpoch) }, fromMs, filters, opts.ignoreVersion)) continue;
				matching.push(parsed);
				matchingKeys.push(key);
			}
			if (matchingKeys.length > 0) {
				const pipe = this.redis.pipeline();
				for (const key of matchingKeys) pipe.hgetall(key);
				const replies = await pipe.exec().catch(() => null);
				if (!replies || replies.some(([err]) => err)) pendingDataPartial = true;
				if (replies) {
					for (let i = 0; i < matching.length; i++) {
						const parsed = matching[i];
						const hash = parseRedisHashReply(replies[i]?.[1]);
						const count = Number(hash.cnt ?? 0);
						if (!Number.isFinite(count) || count <= 0) continue;
						const binLen = getBinBounds(HISTOGRAM_METRIC_SPECS[parsed.metric as HistogramMetricName].binKind).length;
						const bins = new Array<number>(binLen).fill(0);
						for (let b = 0; b < binLen; b++) {
							const v = Number(hash[`b${b}`] ?? 0);
							if (Number.isFinite(v) && v > 0) bins[b] = Math.trunc(v);
						}
						histRows.push({
							bucketHour: new Date(parsed.hourEpoch),
							client: parsed.client,
							version: parsed.version,
							metric: parsed.metric,
							scope: parsed.scope,
							platform: parsed.platform,
							netClass: parsed.netClass,
							sampleCount: Math.trunc(count),
							valueSum: Math.trunc(Number(hash.sum ?? 0)),
							valueMax: Math.trunc(Number(hash.max ?? 0)),
							bins,
						});
					}
				}
			}
		}

		if (dirtyCntKeys.length > 0) {
			const matching: ParsedRedisDimensionKey[] = [];
			const matchingKeys: string[] = [];
			for (const key of dirtyCntKeys) {
				const parsed = parseDimKey(key);
				if (!parsed || parsed.kind !== 'c') continue;
				if (!this.matchesFilters({ ...parsed, bucketHour: new Date(parsed.hourEpoch) }, fromMs, filters, opts.ignoreVersion)) continue;
				matching.push(parsed);
				matchingKeys.push(key);
			}
			if (matchingKeys.length > 0) {
				const pipe = this.redis.pipeline();
				for (const key of matchingKeys) pipe.get(key);
				const replies = await pipe.exec().catch(() => null);
				if (!replies || replies.some(([err]) => err)) pendingDataPartial = true;
				if (replies) {
					for (let i = 0; i < matching.length; i++) {
						const parsed = matching[i];
						const count = Number(replies[i]?.[1] ?? 0);
						if (!Number.isFinite(count) || count <= 0) continue;
						cntRows.push({
							bucketHour: new Date(parsed.hourEpoch),
							client: parsed.client,
							version: parsed.version,
							metric: parsed.metric,
							scope: parsed.scope,
							platform: parsed.platform,
							netClass: parsed.netClass,
							totalCount: Math.trunc(count),
						});
					}
				}
			}
		}

		return { from, to, pendingDataPartial, histRows, cntRows };
	}

	@bindThis
	public async getSummary(range: TelemetryRangeKey = '24h') {
		const { histRows, cntRows } = await this.loadCombinedRows({ range }, { ignoreVersion: true });
		const versions = extractOrderedVersions(histRows, cntRows, this.config.version);
		const currentVersion = versions[0] ?? this.config.version ?? null;
		const previousVersion = versions[1] ?? null;
		const headline = buildHealthHeadline(histRows, cntRows);
		const versionDiff = buildVersionDiff(histRows, cntRows, currentVersion, previousVersion);
		const regressedCount = versionDiff.filter((d) => d.regressed).length;
		const meta = await this.metaService.fetch();

		return {
			range,
			sampleRate: meta.clientTelemetrySampleRate ?? 1.0,
			currentVersion,
			previousVersion,
			headline,
			regressedCount,
			budgets: TELEMETRY_BUDGETS,
		};
	}

	@bindThis
	public async getOverview(filters: TelemetryQueryFilters) {
		const { from, to, histRows, cntRows } = await this.loadCombinedRows(filters);
		const versions = extractOrderedVersions(histRows, cntRows, this.config.version);
		const headline = buildHealthHeadline(histRows, cntRows);
		const byClient = buildClientComparison(histRows, cntRows);
		const hardwareProfile = buildHardwareProfile(cntRows);
		const meta = await this.metaService.fetch();

		return {
			range: filters.range,
			from: from.toISOString(),
			to: to.toISOString(),
			versions,
			currentVersion: versions[0] ?? this.config.version ?? null,
			config: {
				sampleRate: meta.clientTelemetrySampleRate ?? 1.0,
				retentionDays: meta.clientTelemetryRetentionDays ?? 30,
			},
			budgets: TELEMETRY_BUDGETS,
			headline,
			byClient,
			hardwareProfile,
		};
	}

	@bindThis
	public async compareVersions(
		filters: Omit<TelemetryQueryFilters, 'version'> & {
			currentVersion?: string;
			previousVersion?: string;
		},
	) {
		const { from, to, histRows, cntRows } = await this.loadCombinedRows(filters, { ignoreVersion: true });
		const versions = extractOrderedVersions(histRows, cntRows, this.config.version);
		const currentVersion = (filters.currentVersion && (versions.length === 0 || versions.includes(filters.currentVersion))
			? filters.currentVersion
			: null)
			|| versions[0]
			|| this.config.version
			|| null;
		const previousVersion = (filters.previousVersion && versions.includes(filters.previousVersion) && filters.previousVersion !== currentVersion
			? filters.previousVersion
			: null)
			|| versions.find((v) => v !== currentVersion)
			|| null;
		const items = buildVersionDiff(histRows, cntRows, currentVersion, previousVersion);

		return {
			range: filters.range,
			from: from.toISOString(),
			to: to.toISOString(),
			versions,
			currentVersion,
			previousVersion,
			items,
		};
	}

	@bindThis
	public async getBreakdown(
		tab: 'performance' | 'interaction' | 'network' | 'server-errors',
		filters: TelemetryQueryFilters,
	) {
		if (tab === 'server-errors') {
			const to = new Date();
			const from = new Date(to.getTime() - rangeKeyToMs(filters.range));
			const runtime = await this.runtimeDiagnostics?.getSummary(filters.range).catch(() => null);
			const serverErrors = this.serverErrorTelemetryService
				? await this.serverErrorTelemetryService.getSummary(filters.range)
				: { totalCount: 0, fatalCount: 0, uniqueFingerprints: 0, retentionDays: 7, byLogger: [], items: [] };
			return {
				tab,
				range: filters.range,
				from: from.toISOString(),
				to: to.toISOString(),
				serverErrors: { ...serverErrors, runtime },
			};
		}

		const { from, to, histRows, cntRows } = await this.loadCombinedRows(filters);
		const meta = {
			tab,
			range: filters.range,
			from: from.toISOString(),
			to: to.toISOString(),
		};

		if (tab === 'performance') {
			return { ...meta, performance: buildPerformanceBreakdown(histRows, cntRows) };
		}
		if (tab === 'interaction') {
			const crashFingerprints = this.frontendErrorTelemetryService
				? await this.frontendErrorTelemetryService.getSummary(filters).catch(() => undefined)
				: undefined;
			return {
				...meta,
				interaction: {
					...buildInteractionBreakdown(histRows, cntRows),
					...(crashFingerprints ? { crashFingerprints } : {}),
				},
			};
		}
		return { ...meta, network: buildNetworkBreakdown(histRows, cntRows) };
	}

	@bindThis
	public async clearServerErrors(): Promise<{ cleared: number }> {
		const cleared = this.serverErrorTelemetryService
			? await this.serverErrorTelemetryService.clearAll()
			: 0;
		return { cleared };
	}

	@bindThis
	public async clearFrontendErrors(): Promise<{ cleared: number }> {
		const cleared = this.frontendErrorTelemetryService
			? await this.frontendErrorTelemetryService.clearAll()
			: 0;
		return { cleared };
	}

	@bindThis
	public async exportAiBundle(
		filters: TelemetryQueryFilters & {
			currentVersion?: string;
			previousVersion?: string;
		},
	) {
		const [{ from, to, pendingDataPartial, histRows, cntRows }, serverErrors, crashFingerprints, runtime, meta] = await Promise.all([
			this.loadCombinedRows(filters, { ignoreVersion: true }),
			this.serverErrorTelemetryService?.getSummary(filters.range).catch(() => undefined),
			this.frontendErrorTelemetryService?.getSummary(filters).catch(() => undefined),
			this.runtimeDiagnostics?.getSummary(filters.range).catch(() => null),
			this.metaService.fetch(),
		]);
		const versions = extractOrderedVersions(histRows, cntRows, this.config.version);
		const currentVersion = (filters.currentVersion && (versions.length === 0 || versions.includes(filters.currentVersion))
			? filters.currentVersion
			: null)
			|| (filters.version && filters.version !== 'all' ? filters.version : null)
			|| versions[0]
			|| this.config.version
			|| null;
		const previousVersion = (filters.previousVersion && versions.includes(filters.previousVersion) && filters.previousVersion !== currentVersion
			? filters.previousVersion
			: null)
			|| versions.find((v) => v !== currentVersion)
			|| null;

		const filteredHist = filters.version && filters.version !== 'all'
			? histRows.filter((r) => r.version === filters.version)
			: histRows;
		const filteredCnt = filters.version && filters.version !== 'all'
			? cntRows.filter((r) => r.version === filters.version)
			: cntRows;

		const bundle = buildAiExportBundle({
			filters,
			from,
			to,
			currentVersion,
			previousVersion,
			histRows: filteredHist,
			cntRows: filteredCnt,
			allVersionHistRows: histRows,
			allVersionCntRows: cntRows,
			serverErrors,
			crashFingerprints,
		});

		return createDiagnosticExport(bundle, {
			runtime: runtime ?? null, pendingDataPartial,
			sampleRate: meta.clientTelemetrySampleRate ?? 1,
			retentionDays: meta.clientTelemetryRetentionDays ?? 30,
			serverVersion: this.config.version,
			histRows: filteredHist, cntRows: filteredCnt,
		});
	}
}
