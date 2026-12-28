/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, type BeforeApplicationShutdown } from '@nestjs/common';
import type * as Redis from 'ioredis';
import type { Pool } from 'pg';
import type { DataSource } from 'typeorm';
import type { PostgresDriver } from 'typeorm/driver/postgres/PostgresDriver.js';
import { DI } from '@/di-symbols.js';
import Logger from '@/logger.js';
import { rangeKeyToMs, type TelemetryRangeKey } from './client-telemetry-aggregator.js';

const HOUR = 3_600_000;
const RETENTION_DAYS = 30;
const READ_BATCH_HOURS = 4;
const FLUSH_INTERVAL_MS = 60_000;
const SAMPLE_INTERVAL_MS = 250;
const BOUNDS = [0.5, 1, 2, 5, 10, 20, 50, 100, 200, 300, 500, 800, 1200, 2000, 3000, 5000, 8000, 15000, 30000, 60000, Infinity];
const BIN_KEYS = BOUNDS.map((_, i) => `b${i}`);
const STAGES = ['authentication', 'access', 'execution', 'response', 'upload'] as const;
export type ApiFailureStage = typeof STAGES[number];
type Values = Record<string, number>;
type Bucket = Map<string, Values>;

const MERGE_BUCKET = `
for i = 2, #ARGV, 2 do
  local key = ARGV[i]
  local raw = redis.call('HGET', KEYS[1], key)
  local update = ARGV[i + 1]
  if raw then
    local prev = cjson.decode(raw)
    for k, v in pairs(cjson.decode(update)) do
      if k == 'max' then prev[k] = math.max(prev[k] or 0, v)
      else prev[k] = (prev[k] or 0) + v end
    end
    update = cjson.encode(prev)
  end
  redis.call('HSET', KEYS[1], key, update)
end
redis.call('EXPIRE', KEYS[1], ARGV[1])
return 1
`;

function getValues(bucket: Bucket, key: string): Values {
	let values = bucket.get(key);
	if (values == null) {
		values = {};
		bucket.set(key, values);
	}
	return values;
}

function add(values: Values, key: string, delta = 1): void {
	values[key] = (values[key] ?? 0) + delta;
}

function sample(values: Values, value: number, timed: boolean): void {
	if (!Number.isFinite(value)) return;
	const n = Math.max(0, value);
	add(values, 'count');
	add(values, 'sum', n);
	values.max = Math.max(values.max ?? 0, n);
	if (timed) {
		let i = 0;
		while (n > BOUNDS[i]) i++;
		add(values, BIN_KEYS[i]);
	}
}

function merge(target: Values, source: Values): void {
	for (const key of Object.keys(source)) {
		if (key === 'max') target.max = Math.max(target.max ?? 0, source.max);
		else add(target, key, source[key]);
	}
}

function round(n: number): number {
	return Math.round(n * 100) / 100;
}

function gauge(values: Values) {
	return { count: values.count ?? 0, avg: values.count ? round(values.sum / values.count) : 0, max: round(values.max ?? 0) };
}

function timing(values: Values) {
	function quantile(q: number) {
		const rank = Math.ceil(values.count * q);
		let cumulative = 0;
		for (let i = 0; i < BOUNDS.length; i++) {
			cumulative += values[BIN_KEYS[i]] ?? 0;
			if (cumulative >= rank) return round(Math.min(BOUNDS[i], values.max));
		}
		return 0;
	}

	return { ...gauge(values), p50: quantile(0.50), p95: quantile(0.95), p99: quantile(0.99) };
}

function apiCounts(values: Values) {
	const { count: total = 0, err4xx = 0, err5xx = 0, rateLimited = 0 } = values;
	return { total, success: total - err4xx - err5xx, err4xx, err5xx, rateLimited };
}

function summarize(bucket: Bucket) {
	const counters = bucket.get('counters') ?? {};
	const gauges: Record<string, ReturnType<typeof gauge>> = {};
	const timings: Record<string, ReturnType<typeof timing>> = {};
	for (const [name, values] of bucket) {
		if (name.startsWith('g:')) gauges[name.slice(2)] = gauge(values);
		if (name.startsWith('t:')) timings[name.slice(2)] = timing(values);
	}
	return { counters, gauges, timings };
}

function redisKey(hour: number): string {
	return `pari:runtime:v1:${hour}`;
}

@Injectable()
export class RuntimeDiagnosticsService implements BeforeApplicationShutdown {
	private readonly logger = new Logger('runtimeDiagnostics');
	private readonly pending = new Map<number, Bucket>();
	private flushTask: Promise<void> | null = null;
	private flushTimer?: NodeJS.Timeout;
	private sampleTimer?: NodeJS.Timeout;

	constructor(
		@Inject(DI.redis) private redis: Redis.Redis,
		@Inject(DI.db) private db: DataSource,
	) {}

	private bucket(): Bucket {
		const hour = Math.floor(Date.now() / HOUR) * HOUR;
		let bucket = this.pending.get(hour);
		if (bucket == null) {
			bucket = new Map();
			if (this.pending.size >= 2) {
				this.pending.delete(this.pending.keys().next().value!);
				add(getValues(bucket, 'counters'), 'runtime.evicted_hours');
			}
			this.pending.set(hour, bucket);
		}
		return bucket;
	}

	public count(name: string, delta = 1): void {
		add(getValues(this.bucket(), 'counters'), name, delta);
	}

	public recordTiming(name: string, ms: number): void {
		sample(getValues(this.bucket(), `t:${name}`), ms, true);
	}

	public recordGauge(name: string, value: number): void {
		sample(getValues(this.bucket(), `g:${name}`), value, false);
	}

	public recordApi(endpoint: string, status: number, ms: number): void {
		const values = getValues(this.bucket(), `a:${endpoint}`);
		sample(values, ms, true);
		if (status >= 500) add(values, 'err5xx');
		else if (status >= 400) {
			add(values, 'err4xx');
			if (status === 429) add(values, 'rateLimited');
		}
	}

	public recordApiFailure(endpoint: string, stage: ApiFailureStage): boolean {
		const values = getValues(this.bucket(), `a:${endpoint}`);
		add(values, stage);
		this.count(`api.failure.${stage}`);
		return values[stage] === 1;
	}

	public start(): void {
		if (this.flushTimer != null) return;
		const driver = this.db.driver as PostgresDriver;
		const pools = [driver.master, ...driver.slaves] as Pool[];
		let previous = performance.now();
		this.sampleTimer = setInterval(() => {
			const now = performance.now();
			this.recordTiming('event_loop.lag_ms', now - previous - SAMPLE_INTERVAL_MS);
			previous = now;
			let waiters = 0, busy = 0;
			for (const pool of pools) {
				waiters += pool.waitingCount;
				busy += pool.totalCount - pool.idleCount;
			}
			this.recordGauge('db.pool_waiters', waiters);
			this.recordGauge('db.pool_in_use', busy);
		}, SAMPLE_INTERVAL_MS);
		this.sampleTimer.unref();
		this.flushTimer = setInterval(() => { void this.flush(); }, FLUSH_INTERVAL_MS);
		this.flushTimer.unref();
	}

	public async flush(): Promise<void> {
		if (this.flushTask) return this.flushTask;
		if (this.pending.size === 0) return;
		if (this.redis.status !== 'ready') {
			this.count('runtime.flush_deferred');
			this.warnUnavailable(this.pending);
			return;
		}
		const snapshot = new Map(this.pending);
		this.pending.clear();
		const started = performance.now();
		this.flushTask = this.persist(snapshot).then(() => {
			this.recordTiming('redis.flush_ms', performance.now() - started);
		}, () => {
			this.count('runtime.flush_failure');
			this.warnUnavailable(snapshot);
		}).finally(() => { this.flushTask = null; });
		return this.flushTask;
	}

	private warnUnavailable(snapshot: Map<number, Bucket>): void {
		const counters: Values = {};
		const api: Values = {};
		for (const bucket of snapshot.values()) {
			merge(counters, bucket.get('counters') ?? {});
			for (const [name, values] of bucket) if (name.startsWith('a:')) merge(api, values);
		}
		this.logger.warn({
			eventName: 'runtime.diagnostics.unavailable',
			message: 'Runtime diagnostics write unavailable. Counts may overlap subsequent batches.',
			attributes: { counters, ...apiCounts(api) },
		});
	}

	private async persist(snapshot: Map<number, Bucket>): Promise<void> {
		const pipe = this.redis.pipeline();
		for (const [hour, bucket] of snapshot) {
			const args: string[] = [];
			for (const [name, values] of bucket) {
				args.push(name, JSON.stringify(values));
				if (args.length === 64) {
					pipe.eval(MERGE_BUCKET, 1, redisKey(hour), RETENTION_DAYS * 86400, ...args);
					args.length = 0;
				}
			}
			if (args.length) pipe.eval(MERGE_BUCKET, 1, redisKey(hour), RETENTION_DAYS * 86400, ...args);
		}
		const replies = await pipe.exec();
		if (!replies || replies.some(([err]) => err)) throw new Error('Runtime diagnostics write failed');
	}

	public async getSummary(range: TelemetryRangeKey) {
		const to = Date.now();
		const last = Math.floor(to / HOUR) * HOUR;
		const first = last - rangeKeyToMs(range) + HOUR;
		const step = range === '24h' ? HOUR : 24 * HOUR;
		const totals: Bucket = new Map();
		const windows = new Map<number, { metrics: Bucket; api: Values; observedHours: number }>();
		if (this.redis.status !== 'ready') throw new Error('Redis unavailable');
		await this.flushTask;
		for (let start = first; start <= last; start += READ_BATCH_HOURS * HOUR) {
			const pipe = this.redis.pipeline();
			for (let i = 0; i < READ_BATCH_HOURS && start + i * HOUR <= last; i++) pipe.hgetall(redisKey(start + i * HOUR));
			const replies = await pipe.exec();
			if (!replies) throw new Error('Runtime diagnostics unavailable');
			for (const [i, [err, raw]] of replies.entries()) {
				if (err) throw err;
				const fields = Object.entries(raw as Record<string, string>);
				if (fields.length === 0) continue;
				const bucket = first + Math.floor((start + i * HOUR - first) / step) * step;
				let windowMetrics = windows.get(bucket);
				if (!windowMetrics) {
					windowMetrics = { metrics: new Map(), api: {}, observedHours: 0 };
					windows.set(bucket, windowMetrics);
				}
				windowMetrics.observedHours++;
				for (const [name, body] of fields) {
					const values = JSON.parse(body) as Values;
					merge(getValues(totals, name), values);
					merge(name.startsWith('a:') ? windowMetrics.api : getValues(windowMetrics.metrics, name), values);
				}
			}
		}
		const trend = [...windows].map(([bucket, { api, metrics, observedHours }]) => ({
			bucket: new Date(bucket).toISOString(), observedHours,
			...apiCounts(api), apiP95Ms: api.count ? timing(api).p95 : null,
			...summarize(metrics),
		}));
		const api: Values = {};
		const apis = [];
		for (const [name, values] of totals) {
			if (!name.startsWith('a:')) continue;
			merge(api, values);
			apis.push({
				endpoint: name.slice(2), ...apiCounts(values), latency: timing(values),
				failureStages: Object.fromEntries(STAGES.filter(s => values[s]).map(s => [s, values[s]])),
			});
		}
		apis.sort((a, b) => b.err5xx - a.err5xx || b.rateLimited - a.rateLimited || b.total - a.total);
		return {
			from: new Date(first).toISOString(), to: new Date(to).toISOString(), retentionDays: RETENTION_DAYS,
			flushIntervalSeconds: FLUSH_INTERVAL_MS / 1000, trendBucketHours: step / HOUR, sampleIntervalMs: SAMPLE_INTERVAL_MS,
			...summarize(totals), api: { ...apiCounts(api), latency: timing(api) }, apis, trend,
		};
	}

	public async beforeApplicationShutdown(): Promise<void> {
		clearInterval(this.flushTimer);
		clearInterval(this.sampleTimer);
		if (!this.flushTimer) return;
		this.flushTimer = undefined;
		await this.flushTask;
		await this.flush();
	}
}
