/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import {
	computeQuantileSummary,
	LATENCY_BIN_BOUNDS,
	MEMORY_BIN_BOUNDS,
	validateAndNormalizeIngestPayload,
} from './client-telemetry-schema.js';
import {
	buildAiExportBundle,
	buildClientComparison,
	buildHardwareProfile,
	buildOriginBreakdown,
	buildVersionDiff,
	buildVersionSummaries,
	extractOrderedVersions,
	resolveClientFilterList,
	type CounterRowLike,
	type HistogramRowLike,
} from './client-telemetry-aggregator.js';
import { ClientTelemetryService } from './ClientTelemetryService.js';

describe('client-telemetry-schema', () => {
	test('normalizes scopes, drops high-cardinality injection, and validates bounds', () => {
		const res = validateAndNormalizeIngestPayload({
			schemaVersion: 1,
			ctx: {
				client: 'pakki-pwa',
				version: '2026.12.0-pari.53',
				platform: 'mobile-webkit',
				netClass: 'medium',
			},
			histograms: [
				{
					name: 'api_latency_ms',
					scope: 'notes/timeline',
					bins: { '100': 2, '300': 3 },
					sum: 950,
					max: 290,
				},
				{
					name: 'api_latency_ms',
					scope: 'chat/messages/room-timeline',
					bins: { '200': 1 },
					sum: 180,
					max: 180,
				},
				{
					name: 'nav_switch_ms',
					scope: '/notes/9x8a7b6c?secret=1',
					bins: { '100': 1 },
					sum: 80,
					max: 80,
				},
				{
					name: 'unknown_metric',
					scope: 'global',
					bins: { '100': 1 },
					sum: 50,
					max: 50,
				},
			],
			counters: [
				{ name: 'ui_crash', scope: 'note:detail:TypeError', value: 2 },
				{ name: 'ui_crash', scope: '/secret/path:CustomSecretError', value: 1 },
				{ name: 'api_total', scope: 'notes/timeline', value: 5 },
			],
		});

		expect(res).not.toBeNull();
		// Legacy 4-way 'pakki-pwa' + 'mobile-webkit' maps losslessly to 'pakki-pwa-mobile'
		expect(res!.ctx.client).toBe('pakki-pwa-mobile');
		expect(res!.ctx.version).toBe('2026.12.0-pari.53');
		expect(res!.histograms).toHaveLength(3);
		expect(res!.histograms[0].scope).toBe('notes/timeline');
		expect(res!.histograms[1].scope).toBe('chat/*');
		expect(res!.histograms[2].scope).toBe('other');
		expect(res!.counters.map((c) => `${c.name}:${c.scope}`)).toEqual([
			'ui_crash:note:detail:TypeError',
			'ui_crash:other:Other',
			'api_total:notes/timeline',
		]);
	});

	test('accepts normalized version strings and rejects malformed ones', () => {
		const res = validateAndNormalizeIngestPayload({
			schemaVersion: 1,
			ctx: {
				client: 'classic-web',
				version: 'bad version!',
				platform: 'desktop-chromium',
				netClass: 'fast',
			},
			counters: [{ name: 'chunk_fail', scope: 'global', value: 1 }],
		});

		expect(res?.ctx.version).toBe('other');
		expect(res?.ctx.client).toBe('classic-web-pc');
	});

	test('accepts 8-way client tags, resource footprint histograms, and low-cardinality hardware profile counters', () => {
		const res = validateAndNormalizeIngestPayload({
			schemaVersion: 1,
			ctx: {
				client: 'pakki-web-pc',
				version: '2026.12.0-pari.54',
				platform: 'desktop-chromium',
				netClass: 'fast',
			},
			histograms: [
				{ name: 'js_heap_mb', scope: 'global', bins: { '128': 1, '256': 1 }, sum: 290, max: 180 },
				{ name: 'storage_usage_mb', scope: 'global', bins: { '64': 1 }, sum: 42, max: 42 },
			],
			counters: [
				{ name: 'env_os', scope: 'macos', value: 1 },
				{ name: 'env_os', scope: 'evil-os', value: 1 },
				{ name: 'env_browser', scope: 'chrome', value: 1 },
				{ name: 'env_cpu_tier', scope: '>8', value: 1 },
				{ name: 'env_mem_tier', scope: '>=8g', value: 1 },
			],
		});

		expect(res).not.toBeNull();
		expect(res!.ctx.client).toBe('pakki-web-pc');
		expect(res!.histograms.map((h) => h.name)).toEqual(['js_heap_mb', 'storage_usage_mb']);
		expect(res!.histograms[0].bins).toHaveLength(MEMORY_BIN_BOUNDS.length);
		expect(res!.counters.map((c) => `${c.name}:${c.scope}`)).toEqual([
			'env_os:macos',
			'env_os:other',
			'env_browser:chrome',
			'env_cpu_tier:>8',
			'env_mem_tier:>=8g',
		]);
	});

	test('estimates p50/p75/p95 accurately from fixed histogram bins', () => {
		const bins = new Array<number>(LATENCY_BIN_BOUNDS.length).fill(0);
		// 50 samples in (50..100], 30 in (100..200], 15 in (200..300], 5 in (500..800]
		bins[1] = 50;
		bins[2] = 30;
		bins[3] = 15;
		bins[5] = 5;
		const summary = computeQuantileSummary('api_latency_ms', bins, 100, 15_000, 720);
		expect(summary.count).toBe(100);
		expect(summary.lowConfidence).toBe(false);
		expect(summary.p50).toBe(100);
		expect(summary.p75).toBeGreaterThanOrEqual(150);
		expect(summary.p75).toBeLessThanOrEqual(200);
		expect(summary.p95).toBe(300);
		expect(summary.p99).toBeGreaterThanOrEqual(500);
		expect(summary.p99).toBeLessThanOrEqual(720);

		const zeroBins = new Array<number>(LATENCY_BIN_BOUNDS.length).fill(0);
		zeroBins[0] = 10;
		const zeroSummary = computeQuantileSummary('cwv_cls_x1000', zeroBins, 10, 0, 0);
		expect(zeroSummary).toMatchObject({ count: 10, avg: 0, p50: 0, p75: 0, p95: 0, p99: 0, max: 0, lowConfidence: true });
	});
});

describe('client-telemetry-aggregator', () => {
	test('detects version regressions and builds AI export bundle', () => {
		const now = new Date('2026-12-19T12:00:00Z');
		const fastBins = new Array<number>(LATENCY_BIN_BOUNDS.length).fill(0);
		fastBins[2] = 40; // <= 200ms
		const slowBins = new Array<number>(LATENCY_BIN_BOUNDS.length).fill(0);
		slowBins[5] = 40; // <= 800ms

		const histRows: HistogramRowLike[] = [
			{
				bucketHour: now,
				client: 'pakki-pwa-mobile',
				version: '2026.12.0-pari.52',
				metric: 'boot_first_note_ms',
				scope: 'timeline:home',
				platform: 'mobile-webkit',
				netClass: 'medium',
				sampleCount: 40,
				valueSum: 6400,
				valueMax: 200,
				bins: fastBins,
			},
			{
				bucketHour: now,
				client: 'pakki-pwa-mobile',
				version: '2026.12.0-pari.53',
				metric: 'boot_first_note_ms',
				scope: 'timeline:home',
				platform: 'mobile-webkit',
				netClass: 'medium',
				sampleCount: 40,
				valueSum: 28000,
				valueMax: 780,
				bins: slowBins,
			},
		];

		const cntRows: CounterRowLike[] = [
			{
				bucketHour: now,
				client: 'pakki-pwa-mobile',
				version: '2026.12.0-pari.53',
				metric: 'ui_crash',
				scope: 'note:detail:TypeError',
				platform: 'mobile-webkit',
				netClass: 'medium',
				totalCount: 6,
			},
			{
				bucketHour: now,
				client: 'pakki-pwa-mobile',
				version: '2026.12.0-pari.53',
				metric: 'env_os',
				scope: 'ios',
				platform: 'mobile-webkit',
				netClass: 'medium',
				totalCount: 12,
			},
		];

		const diff = buildVersionDiff(histRows, cntRows, '2026.12.0-pari.53', '2026.12.0-pari.52');
		const bootDiff = diff.find((d) => d.metric === 'boot_first_note_ms');
		expect(bootDiff?.regressed).toBe(true);
		expect(bootDiff?.lowConfidence).toBe(false);

		const bundle = buildAiExportBundle({
			filters: { range: '7d', version: '2026.12.0-pari.53' },
			from: new Date('2026-12-12T12:00:00Z'),
			to: now,
			currentVersion: '2026.12.0-pari.53',
			previousVersion: '2026.12.0-pari.52',
			histRows: histRows.filter((r) => r.version === '2026.12.0-pari.53'),
			cntRows,
			allVersionHistRows: histRows,
			allVersionCntRows: cntRows,
		});

		expect(bundle.anomalies.some((a) => a.type === 'version_regression' && a.metric === 'boot_first_note_ms')).toBe(true);
		expect(bundle.anomalies.some((a) => a.type === 'crash_spike' && a.scope === 'note:detail:TypeError')).toBe(true);
		expect(bundle.breakdowns.hardwareProfile.os).toEqual([{ key: 'ios', count: 12 }]);
		expect(buildHardwareProfile(cntRows).os).toEqual([{ key: 'ios', count: 12 }]);
		expect(resolveClientFilterList('all-pc')).toEqual(['pakki-web-pc', 'pakki-pwa-pc', 'classic-web-pc', 'classic-pwa-pc']);
		expect(resolveClientFilterList('all-mobile')).toEqual(['pakki-web-mobile', 'pakki-pwa-mobile', 'classic-web-mobile', 'classic-pwa-mobile']);
		expect(resolveClientFilterList('pakki-pwa-mobile')).toEqual(['pakki-pwa-mobile']);
	});

	test('detects zero-baseline API error regression and uses mutually exclusive api_failed counter', () => {
		const now = new Date('2026-12-19T12:00:00Z');
		const cntRows: CounterRowLike[] = [
			// Baseline version: 1000 requests, 0% failure
			{
				bucketHour: now, client: 'pakki-web-pc', version: '2026.12.0-pari.52',
				metric: 'api_total', scope: 'notes/timeline', platform: 'desktop-chromium', netClass: 'fast', totalCount: 1000,
			},
			// Current version: 1000 requests, 100 failed (502 HTML emitted both err_5xx and invalid_json, but api_failed is 100)
			{
				bucketHour: now, client: 'pakki-web-pc', version: '2026.12.0-pari.53',
				metric: 'api_total', scope: 'notes/timeline', platform: 'desktop-chromium', netClass: 'fast', totalCount: 1000,
			},
			{
				bucketHour: now, client: 'pakki-web-pc', version: '2026.12.0-pari.53',
				metric: 'api_failed', scope: 'notes/timeline', platform: 'desktop-chromium', netClass: 'fast', totalCount: 100,
			},
			{
				bucketHour: now, client: 'pakki-web-pc', version: '2026.12.0-pari.53',
				metric: 'api_err_5xx', scope: 'notes/timeline', platform: 'desktop-chromium', netClass: 'fast', totalCount: 100,
			},
			{
				bucketHour: now, client: 'pakki-web-pc', version: '2026.12.0-pari.53',
				metric: 'api_invalid_json', scope: 'notes/timeline', platform: 'desktop-chromium', netClass: 'fast', totalCount: 100,
			},
		];

		const diff = buildVersionDiff([], cntRows, '2026.12.0-pari.53', '2026.12.0-pari.52');
		const errDiff = diff.find((d) => d.metric === 'api_error_rate');
		expect(errDiff?.previous).toBe(0);
		expect(errDiff?.current).toBe(10);
		expect(errDiff?.regressed).toBe(true);

		// Crash diff normalized by API volume avoids false regression when current version has much higher traffic
		const crashDiff = buildVersionDiff([], [
			{ bucketHour: now, client: 'classic-web-pc', version: '2026.12.0-pari.55', metric: 'api_total', scope: 'notes/timeline', platform: 'desktop-chromium', netClass: 'fast', totalCount: 500 },
			{ bucketHour: now, client: 'classic-web-pc', version: '2026.12.0-pari.55', metric: 'ui_crash', scope: 'timeline:home:TypeError', platform: 'desktop-chromium', netClass: 'fast', totalCount: 10 },
			{ bucketHour: now, client: 'classic-web-pc', version: '2026.12.0-pari.56', metric: 'api_total', scope: 'notes/timeline', platform: 'desktop-chromium', netClass: 'fast', totalCount: 5000 },
			{ bucketHour: now, client: 'classic-web-pc', version: '2026.12.0-pari.56', metric: 'ui_crash', scope: 'timeline:home:TypeError', platform: 'desktop-chromium', netClass: 'fast', totalCount: 50 },
		], '2026.12.0-pari.56', '2026.12.0-pari.55').find((d) => d.metric === 'ui_crash');
		expect(crashDiff?.unit).toBe('pct');
		expect(crashDiff?.previous).toBe(2);
		expect(crashDiff?.current).toBe(1);
		expect(crashDiff?.regressed).toBe(false);

		const byClient = buildClientComparison([], [
			...cntRows,
			{
				bucketHour: now, client: 'pakki-pwa-mobile', version: '2026.12.0-pari.52',
				metric: 'api_total', scope: 'notes/timeline', platform: 'mobile-webkit', netClass: 'medium', totalCount: 50,
			},
		]);
		expect(byClient['pakki-web-pc'].apiTotal).toBe(2000);
		expect(byClient['pakki-pwa-mobile'].apiTotal).toBe(50);
		expect(byClient['pakki-pwa-pc'].apiTotal).toBe(0);

		// Version ordering prefers semver descending so a stale old tab reporting in the latest hour does not hijack baseline
		const ordered = extractOrderedVersions([], [
			{ bucketHour: new Date('2026-12-20T08:00:00Z'), client: 'classic-web-pc', version: '2026.12.0-pari.54', metric: 'api_total', scope: 'i', platform: 'desktop-chromium', netClass: 'fast', totalCount: 1 },
			{ bucketHour: new Date('2026-12-20T07:00:00Z'), client: 'classic-web-pc', version: '2026.12.0-pari.56', metric: 'api_total', scope: 'i', platform: 'desktop-chromium', netClass: 'fast', totalCount: 100 },
			{ bucketHour: new Date('2026-12-20T08:00:00Z'), client: 'classic-web-pc', version: '2026.12.0-pari.57', metric: 'api_total', scope: 'i', platform: 'desktop-chromium', netClass: 'fast', totalCount: 50 },
		], '2026.12.0-pari.57');
		expect(ordered).toEqual(['2026.12.0-pari.57', '2026.12.0-pari.56', '2026.12.0-pari.54']);
	});
});

describe('ClientTelemetryService', () => {
	test('enforces sampleRate=0 disable, origin check, rate limits, activeVersions LRU, and keyPrefix-safe flush', async () => {
		const pipeOps: Array<{ op: string; args: unknown[] }> = [];
		let rlCounter = 0;
		const dirtySet = new Set<string>();
		const keyPrefix = 'example.test:';
		const kvStore = new Map<string, string>();
		const makePipe = () => {
			const ops: Array<{ op: string; args: unknown[] }> = [];
			const p: any = {
				incr: (...args: unknown[]) => { ops.push({ op: 'incr', args }); return p; },
				incrby: (...args: unknown[]) => { ops.push({ op: 'incrby', args }); return p; },
				hincrby: (...args: unknown[]) => { ops.push({ op: 'hincrby', args }); return p; },
				expire: (...args: unknown[]) => { ops.push({ op: 'expire', args }); return p; },
				sadd: (...args: unknown[]) => { ops.push({ op: 'sadd', args }); return p; },
				eval: (...args: unknown[]) => { ops.push({ op: 'eval', args }); return p; },
				exec: async () => {
					pipeOps.push(...ops);
					if (ops[0]?.op === 'incr') {
						rlCounter += 1;
						return [
							[null, rlCounter],
							[null, 1],
							[null, rlCounter],
							[null, 1],
						];
					}
					for (const op of ops) {
						if (op.op === 'incrby') {
							const k = `${keyPrefix}${String(op.args[0])}`;
							kvStore.set(k, String(Number(kvStore.get(k) ?? '0') + Number(op.args[1])));
						} else if (op.op === 'sadd') {
							// ioredis does NOT prefix set members
							for (const member of op.args.slice(1)) dirtySet.add(String(member));
						}
					}
					return ops.map(() => [null, 'OK']);
				},
			};
			return p;
		};

		const evalCalls: unknown[][] = [];
		const dbQuery = vi.fn(async (_sql: string, _params?: unknown[]) => []);
		const meta = { clientTelemetrySampleRate: 1.0, clientTelemetryRetentionDays: 30 };
		const service = new ClientTelemetryService(
			{ url: 'https://example.test', version: '2026.12.0-pari.53' } as never,
			{
				pipeline: makePipe,
				smembers: async (setKey: string) => (setKey.endsWith(':c') ? [...dirtySet] : []),
				srem: async (_setKey: string, member: string) => { dirtySet.delete(member); return 1; },
				eval: async (_script: string, numKeys: number, ...args: string[]) => {
					evalCalls.push([numKeys, ...args]);
					const prefixedKey = `${keyPrefix}${args[0]}`;
					const memberArg = args[2];
					const val = kvStore.get(prefixedKey) ?? null;
					kvStore.delete(prefixedKey);
					dirtySet.delete(memberArg);
					return val;
				},
			} as never,
			{ query: dbQuery } as never,
			{} as never,
			{} as never,
			{ fetch: async () => meta } as never,
			{ getLogger: () => ({ warn: vi.fn(), info: vi.fn() }) } as never,
		);

		const mismatch = await service.ingest({ schemaVersion: 1 }, { origin: 'https://evil.test' });
		expect(mismatch).toEqual({ accepted: false, reason: 'origin_mismatch' });

		// Invalid payload must not pollute activeVersions
		const invalid = await service.ingest({
			schemaVersion: 1,
			ctx: { client: 'pakki-web', version: '2026.12.0-pari.99', platform: 'desktop-chromium', netClass: 'fast' },
			counters: [],
		}, { ip: '127.0.0.1', origin: 'https://example.test' });
		expect(invalid).toEqual({ accepted: false, reason: 'invalid_payload' });

		const ok = await service.ingest({
			schemaVersion: 1,
			ctx: {
				client: 'pakki-web',
				version: '2026.12.0-pari.53',
				platform: 'desktop-chromium',
				netClass: 'fast',
			},
			retryDetails: true,
			counters: [{ name: 'api_total', scope: 'notes/timeline', value: 4, retry: { network: 1, recovered: 1 } }],
		}, { ip: '127.0.0.1', origin: 'https://example.test' });

		expect(ok).toEqual({ accepted: true, histograms: 0, counters: 3 });
		expect(dirtySet.size).toBe(7);
		expect(pipeOps.filter(op => op.op === 'sadd')).toHaveLength(1);

		const flushed = await service.flushRedisToDb();
		expect(flushed).toEqual({ histogramsFlushed: 0, countersFlushed: 7 });
		expect(dirtySet.size).toBe(0);
		expect(evalCalls[0]?.[3]).toBe(evalCalls[0]?.[1]);
		expect(dbQuery).toHaveBeenCalledTimes(7);
		const flushedOriginMetrics = dbQuery.mock.calls
			.map((call) => call[1] as unknown[])
			.filter((params) => String(params[3]).startsWith('origin_'))
			.map((params) => `${String(params[3])}:${String(params[4])}:${String(params[7])}`)
			.sort();
		expect(flushedOriginMetrics).toEqual([
			'origin_api_retried:primary:1',
			'origin_api_retry_obs:primary:4',
			'origin_api_total:primary:4',
			'origin_batches:primary:1',
		]);

		meta.clientTelemetrySampleRate = 0;
		const disabled = await service.ingest({ schemaVersion: 1 }, { origin: 'https://example.test' });
		expect(disabled).toEqual({ accepted: false, reason: 'disabled' });
	});

	test('caps distinct persisted version dimensions per hour bucket at MAX_ACTIVE_VERSIONS', async () => {
		const persistedVersions = new Set<string>();
		const makePipe = () => {
			const ops: Array<{ op: string; args: unknown[] }> = [];
			const p: any = {
				incr: (...args: unknown[]) => { ops.push({ op: 'incr', args }); return p; },
				incrby: (...args: unknown[]) => { ops.push({ op: 'incrby', args }); return p; },
				expire: (...args: unknown[]) => { ops.push({ op: 'expire', args }); return p; },
				sadd: (...args: unknown[]) => { ops.push({ op: 'sadd', args }); return p; },
				exec: async () => {
					if (ops[0]?.op === 'incr') {
						return [[null, 1], [null, 1], [null, 1], [null, 1]];
					}
					for (const op of ops) {
						if (op.op === 'incrby') {
							const parts = String(op.args[0]).split('|');
							if (parts[3]) persistedVersions.add(parts[3]);
						}
					}
					return ops.map(() => [null, 'OK']);
				},
			};
			return p;
		};

		const service = new ClientTelemetryService(
			{ url: 'https://example.test', version: '2026.12.0-pari.53' } as never,
			{ pipeline: makePipe } as never,
			{ query: vi.fn() } as never,
			{} as never,
			{} as never,
			{ fetch: async () => ({ clientTelemetrySampleRate: 1.0, clientTelemetryRetentionDays: 30 }) } as never,
			{ getLogger: () => ({ warn: vi.fn(), info: vi.fn() }) } as never,
		);

		const nowMs = Date.parse('2026-12-19T12:10:00Z');
		// Send 10 distinct semver versions within the same hour
		for (let i = 45; i < 55; i++) {
			await service.ingest({
				schemaVersion: 1,
				ctx: {
					client: 'pakki-web',
					version: `2026.12.0-pari.${i}`,
					platform: 'desktop-chromium',
					netClass: 'fast',
				},
				counters: [{ name: 'api_total', scope: 'notes/timeline', value: 1 }],
			}, { ip: `10.0.0.${i}`, origin: 'https://example.test', nowMs });
		}

		// At most 5 distinct named versions (pinned current + 4 others) plus 'other' fallback
		const namedVersions = [...persistedVersions].filter((v) => v !== 'other');
		expect(namedVersions.length).toBeLessThanOrEqual(5);
		expect(namedVersions).toContain('2026.12.0-pari.53');
		expect(persistedVersions.has('other')).toBe(true);
	});

	test('getOverview SQL client filters include legacy 4-way DB rows and normalize them into 8-way buckets', async () => {
		const whereCalls: Array<{ sql: string; params?: Record<string, unknown> }> = [];
		const makeRepo = (rows: unknown[]) => ({
			createQueryBuilder: () => {
				const qb: any = {
					where: () => qb,
					andWhere: (sql: string, params?: Record<string, unknown>) => {
						whereCalls.push({ sql, params });
						return qb;
					},
					getMany: async () => rows,
				};
				return qb;
			},
		});

		const now = new Date();
		const service = new ClientTelemetryService(
			{ url: 'https://example.test', version: '2026.12.0-pari.55' } as never,
			{ smembers: async () => [] } as never,
			{ query: vi.fn() } as never,
			makeRepo([]) as never,
			makeRepo([
				{
					bucketHour: now,
					client: 'pakki-pwa',
					version: '2026.12.0-pari.54',
					metric: 'api_total',
					scope: 'notes/timeline',
					platform: 'mobile-webkit',
					netClass: 'medium',
					totalCount: 25,
				},
			]) as never,
			{ fetch: async () => ({ clientTelemetrySampleRate: 1.0, clientTelemetryRetentionDays: 30 }) } as never,
			{ getLogger: () => ({ warn: vi.fn(), info: vi.fn() }) } as never,
		);

		const overviewMobile = await service.getOverview({ range: '7d', client: 'all-mobile' });
		expect(overviewMobile.byClient['pakki-pwa-mobile'].apiTotal).toBe(0);
		expect(whereCalls.some((c) => c.sql.includes('client IN (:...clients)') && !c.sql.includes('legacyClients'))).toBe(true);

		whereCalls.length = 0;
		await service.getOverview({ range: '7d', client: 'classic-web-pc' });
		expect(whereCalls.some((c) => c.sql.includes('client = :client') && c.params?.client === 'classic-web-pc')).toBe(true);
	});

	test('accepts P0 boot and cache health counters and surfaces boot_hang anomaly', () => {
		const parsed = validateAndNormalizeIngestPayload({
			schemaVersion: 1,
			ctx: {
				client: 'classic-web-pc',
				version: '2026.12.0-pari.68',
				platform: 'desktop-chromium',
				netClass: 'slow',
			},
			counters: [
				{ name: 'boot_hang', scope: 'global', value: 1 },
				{ name: 'boot_gate_timeout', scope: 'global', value: 2 },
				{ name: 'sw_shell_hit', scope: 'global', value: 3 },
				{ name: 'sw_shell_skew_evict', scope: 'global', value: 1 },
				{ name: 'tl_snapshot_hit', scope: 'global', value: 4 },
				{ name: 'tl_snapshot_err', scope: 'global', value: 5 },
			],
		});
		expect(parsed).not.toBeNull();
		expect(parsed!.counters.map((c) => c.name)).toEqual([
			'boot_hang',
			'boot_gate_timeout',
			'sw_shell_hit',
			'sw_shell_skew_evict',
			'tl_snapshot_hit',
			'tl_snapshot_err',
		]);

		const now = new Date();
		const bundle = buildAiExportBundle({
			filters: { range: '24h' },
			from: new Date(now.getTime() - 3600_000),
			to: now,
			currentVersion: '2026.12.0-pari.68',
			previousVersion: null,
			histRows: [],
			cntRows: parsed!.counters.map((c) => ({
				bucketHour: now,
				client: 'classic-web-pc',
				version: '2026.12.0-pari.68',
				platform: 'desktop-chromium',
				netClass: 'slow',
				metric: c.name,
				scope: c.scope,
				totalCount: c.value,
			})),
		});
		expect(bundle.breakdowns.bootAndCache).toEqual({
			bootHangCount: 1,
			bootGateTimeoutCount: 2,
			preloadRecoveryCount: 0,
			swShellHitCount: 3,
			swShellSkewEvictCount: 1,
			swBootPrefetchHitCount: 0,
			swBootPrefetchMissCount: 0,
			swBootPrefetchFailCount: 0,
			swBootPrefetchTotalCount: 0,
			swBootPrefetchHitRatePct: null,
			tlSnapshotHitCount: 4,
			tlSnapshotErrCount: 5,
		});
		const prefetchIngest = validateAndNormalizeIngestPayload({
			schemaVersion: 1,
			ctx: {
				client: 'classic-web-pc',
				version: '2026.12.1-pari.8',
				platform: 'desktop-chromium',
				netClass: 'fast',
			},
			counters: [
				{ name: 'sw_boot_prefetch_hit', scope: 'global', value: 3 },
				{ name: 'sw_boot_prefetch_miss', scope: 'global', value: 1 },
				{ name: 'sw_boot_prefetch_fail', scope: 'global', value: 1 },
			],
		});
		expect(prefetchIngest?.counters.map((c) => `${c.name}:${c.value}`)).toEqual([
			'sw_boot_prefetch_hit:3',
			'sw_boot_prefetch_miss:1',
			'sw_boot_prefetch_fail:1',
		]);
		const prefetchBundle = buildAiExportBundle({
			filters: { range: '24h' },
			from: new Date(now.getTime() - 3600_000),
			to: now,
			currentVersion: '2026.12.1-pari.8',
			previousVersion: null,
			histRows: [],
			cntRows: prefetchIngest!.counters.map((c) => ({
				bucketHour: now,
				client: 'classic-web-pc',
				version: '2026.12.1-pari.8',
				platform: 'desktop-chromium',
				netClass: 'fast',
				metric: c.name,
				scope: c.scope,
				totalCount: c.value,
			})),
		});
		expect(prefetchBundle.breakdowns.bootAndCache).toMatchObject({
			swBootPrefetchHitCount: 3,
			swBootPrefetchMissCount: 1,
			swBootPrefetchFailCount: 1,
			swBootPrefetchTotalCount: 5,
			swBootPrefetchHitRatePct: 60,
		});
		expect(bundle.anomalies.some((a) => a.metric === 'boot_hang')).toBe(false);
		expect(bundle.anomalies.some((a) => a.metric === 'tl_snapshot_err' && a.severity === 'medium')).toBe(true);

		const spikedBundle = buildAiExportBundle({
			filters: { range: '24h' },
			from: new Date(now.getTime() - 3600_000),
			to: now,
			currentVersion: '2026.12.0-pari.68',
			previousVersion: null,
			histRows: [],
			cntRows: [{
				bucketHour: now,
				client: 'classic-web-pc',
				version: '2026.12.0-pari.68',
				platform: 'desktop-chromium',
				netClass: 'slow',
				metric: 'boot_hang',
				scope: 'global',
				totalCount: 3,
			}],
		});
		expect(spikedBundle.anomalies.some((a) => a.metric === 'boot_hang' && a.severity === 'high')).toBe(true);

		const detailIngest = validateAndNormalizeIngestPayload({
			schemaVersion: 1,
			ctx: { client: 'classic-web-pc', version: '2026.12.0-pari.77', platform: 'desktop-chromium', netClass: 'fast' },
			counters: [
				{ name: 'api_total', scope: 'notes/detail', value: 10 },
				{ name: 'api_total', scope: 'users/detail', value: 8 },
			],
		});
		expect(detailIngest?.counters.map((c) => c.scope)).toEqual(['notes/detail', 'users/detail']);

		const prevServerBins = new Array<number>(LATENCY_BIN_BOUNDS.length).fill(0);
		prevServerBins[0] = 93;
		prevServerBins[1] = 7;
		const currServerBins = new Array<number>(LATENCY_BIN_BOUNDS.length).fill(0);
		currServerBins[0] = 85;
		currServerBins[1] = 15;
		const jitterDiff = buildVersionDiff([
			{
				bucketHour: now, client: 'classic-web-pc', version: '2026.12.0-pari.74',
				metric: 'api_server_ms', scope: 'notes/timeline', platform: 'desktop-chromium', netClass: 'fast',
				sampleCount: 100, valueSum: 3600, valueMax: 85, bins: prevServerBins,
			},
			{
				bucketHour: now, client: 'classic-web-pc', version: '2026.12.0-pari.75',
				metric: 'api_server_ms', scope: 'notes/timeline', platform: 'desktop-chromium', netClass: 'fast',
				sampleCount: 100, valueSum: 4100, valueMax: 95, bins: currServerBins,
			},
		], [], '2026.12.0-pari.75', '2026.12.0-pari.74');
		const serverDiff = jitterDiff.find((d) => d.metric === 'api_server_ms');
		expect(serverDiff?.deltaPct).toBeGreaterThanOrEqual(15);
		expect(serverDiff?.regressed).toBe(false);
	});

	test('allows same-origin mirror ingest via Sec-Fetch-Site and safe fallback while blocking cross-site and malformed hosts', async () => {
		const runtimeCounts: string[] = [];
		const makePipe = () => {
			const ops: Array<{ op: string }> = [];
			const p: any = {
				incr: () => { ops.push({ op: 'incr' }); return p; },
				incrby: () => { ops.push({ op: 'incrby' }); return p; },
				expire: () => { ops.push({ op: 'expire' }); return p; },
				sadd: () => { ops.push({ op: 'sadd' }); return p; },
				exec: async () => ops[0]?.op === 'incr'
					? [[null, 1], [null, 1], [null, 1], [null, 1]]
					: ops.map(() => [null, 'OK']),
			};
			return p;
		};
		const service = new ClientTelemetryService(
			{ url: 'https://pari.cafe', version: '2026.12.0-pari.78' } as never,
			{ pipeline: makePipe } as never,
			{ query: vi.fn() } as never,
			{} as never,
			{} as never,
			{ fetch: async () => ({ clientTelemetrySampleRate: 1.0, clientTelemetryRetentionDays: 30 }) } as never,
			{ getLogger: () => ({ warn: vi.fn(), info: vi.fn() }) } as never,
			undefined,
			undefined,
			{ count: (name: string) => runtimeCounts.push(name) } as never,
		);
		const validBody = {
			schemaVersion: 1,
			ctx: { client: 'classic-web-pc', version: '2026.12.0-pari.78', platform: 'desktop-chromium', netClass: 'fast' },
			counters: [{ name: 'api_total', scope: 'notes/timeline', value: 1 }],
		};

		const primary = await service.ingest(validBody, {
			ip: '10.0.0.1',
			secFetchSite: 'same-origin',
			origin: 'https://pari.cafe',
			host: 'pari.cafe',
			protocol: 'https',
		});
		expect(primary.accepted).toBe(true);

		const mirror = await service.ingest(validBody, {
			ip: '10.0.0.2',
			secFetchSite: 'same-origin',
			origin: 'https://pari.icu',
			host: 'pari.icu',
			protocol: 'https',
		});
		expect(mirror.accepted).toBe(true);

		const crossSite = await service.ingest(validBody, {
			ip: '10.0.0.3',
			secFetchSite: 'cross-site',
			origin: 'https://pari.cafe',
			host: 'pari.cafe',
			protocol: 'https',
		});
		expect(crossSite).toEqual({ accepted: false, reason: 'origin_mismatch' });

		const sameSite = await service.ingest(validBody, {
			ip: '10.0.0.4',
			secFetchSite: 'same-site',
			origin: 'https://pari.icu',
			host: 'pari.icu',
			protocol: 'https',
		});
		expect(sameSite).toEqual({ accepted: false, reason: 'origin_mismatch' });

		const fallbackConfig = await service.ingest(validBody, {
			ip: '10.0.0.5',
			origin: 'https://pari.cafe',
			host: 'pari.icu',
			protocol: 'https',
		});
		expect(fallbackConfig.accepted).toBe(true);

		const fallbackHost = await service.ingest(validBody, {
			ip: '10.0.0.6',
			origin: 'https://pari.icu',
			host: 'pari.icu',
			protocol: 'https',
		});
		expect(fallbackHost.accepted).toBe(true);

		const fallbackForwardedHost = await service.ingest(validBody, {
			ip: '10.0.0.7',
			referer: 'https://pari.icu/timeline',
			forwardedHost: 'pari.icu, edge.proxy.internal',
			protocol: 'https',
		});
		expect(fallbackForwardedHost.accepted).toBe(true);

		const fallbackProtoMismatch = await service.ingest(validBody, {
			ip: '10.0.0.8',
			origin: 'http://pari.icu',
			host: 'pari.icu',
			protocol: 'https',
		});
		expect(fallbackProtoMismatch).toEqual({ accepted: false, reason: 'origin_mismatch' });

		const fallbackCrossOrigin = await service.ingest(validBody, {
			ip: '10.0.0.9',
			origin: 'https://evil.example',
			host: 'pari.icu',
			protocol: 'https',
		});
		expect(fallbackCrossOrigin).toEqual({ accepted: false, reason: 'origin_mismatch' });

		const fallbackWildcard = await service.ingest(validBody, {
			ip: '10.0.0.10',
			origin: 'https://evil.pari.icu',
			forwardedHost: '*.pari.icu',
			protocol: 'https',
		});
		expect(fallbackWildcard).toEqual({ accepted: false, reason: 'origin_mismatch' });

		const fallbackBadHost = await service.ingest(validBody, {
			ip: '10.0.0.11',
			origin: 'https://evil.com',
			forwardedHost: 'evil.com/path',
			protocol: 'https',
		});
		expect(fallbackBadHost).toEqual({ accepted: false, reason: 'origin_mismatch' });

		const fallbackNullOrigin = await service.ingest(validBody, {
			ip: '10.0.0.12',
			origin: 'null',
			host: 'pari.cafe',
			protocol: 'https',
		});
		expect(fallbackNullOrigin).toEqual({ accepted: false, reason: 'origin_mismatch' });

		expect(runtimeCounts).toEqual([
			'ingest.accepted.primary',
			'ingest.accepted.mirror',
			'ingest.accepted.primary',
			'ingest.accepted.mirror',
			'ingest.accepted.mirror',
		]);
	});

	test('drops client-spoofed server-only origin metrics on ingest validation', () => {
		const res = validateAndNormalizeIngestPayload({
			schemaVersion: 1,
			ctx: { client: 'classic-web-pc', version: '2026.12.1-pari.8', platform: 'desktop-chromium', netClass: 'fast' },
			histograms: [
				{ name: 'origin_cwv_lcp_ms', scope: 'mirror', bins: { '500': 10 }, sum: 5000, max: 500 },
				{ name: 'cwv_lcp_ms', scope: 'timeline:home', bins: { '1200': 1 }, sum: 1000, max: 1000 },
			],
			counters: [
				{ name: 'origin_batches', scope: 'mirror', value: 1 },
				{ name: 'api_total', scope: 'notes/timeline', value: 2 },
			],
		});
		expect(res).not.toBeNull();
		expect(res!.histograms.map((h) => h.name)).toEqual(['cwv_lcp_ms']);
		expect(res!.counters.map((c) => c.name)).toEqual(['api_total']);
		expect(res!.droppedEntries).toBe(2);
	});

	test('compares js_heap_mb and storage_usage_mb P75/P95 in buildVersionDiff and builds Top-6 active versionSummaries', () => {
		const now = new Date('2026-12-31T06:00:00Z');
		const memBins = (idx: number, count = 40) => {
			const bins = new Array<number>(MEMORY_BIN_BOUNDS.length).fill(0);
			bins[idx] = count;
			return bins;
		};
		const latBins = (idx: number, count = 40) => {
			const bins = new Array<number>(LATENCY_BIN_BOUNDS.length).fill(0);
			bins[idx] = count;
			return bins;
		};
		const makeHist = (version: string, metric: string, scope: string, bins: number[], count: number, sum: number, max: number): HistogramRowLike => ({
			bucketHour: now, client: 'classic-web-pc', version, metric, scope, platform: 'desktop-chromium', netClass: 'fast',
			sampleCount: count, valueSum: sum, valueMax: max, bins,
		});
		const makeCnt = (version: string, metric: string, scope: string, totalCount: number): CounterRowLike => ({
			bucketHour: now, client: 'classic-web-pc', version, metric, scope, platform: 'desktop-chromium', netClass: 'fast', totalCount,
		});

		const histRows: HistogramRowLike[] = [
			makeHist('2026.12.1-pari.3', 'js_heap_mb', 'global', memBins(3), 40, 4000, 128),
			makeHist('2026.12.1-pari.8', 'js_heap_mb', 'global', memBins(5), 40, 14000, 384),
			makeHist('2026.12.1-pari.3', 'storage_usage_mb', 'global', memBins(2), 40, 2000, 64),
			makeHist('2026.12.1-pari.8', 'storage_usage_mb', 'global', memBins(4), 40, 8000, 256),
			makeHist('2026.12.1-pari.6', 'cwv_lcp_ms', 'timeline:home', latBins(6), 50, 50000, 1200),
			makeHist('2026.12.1-pari.6', 'js_heap_mb', 'global', memBins(4), 40, 9000, 256),
			makeHist('2026.12.1-pari.6', 'origin_cwv_lcp_ms', 'mirror', latBins(7), 20, 32000, 1900),
		];
		const cntRows: CounterRowLike[] = [
			makeCnt('2026.12.1-pari.3', 'api_total', 'notes/timeline', 500),
			makeCnt('2026.12.1-pari.8', 'api_total', 'notes/timeline', 600),
			makeCnt('2026.12.1-pari.6', 'api_total', 'notes/timeline', 450),
			makeCnt('2026.12.1-pari.6', 'env_os', 'macos', 100),
			makeCnt('2026.12.1-pari.6', 'ui_crash', 'timeline:home:TypeError', 3),
			makeCnt('2026.12.1-pari.6', 'origin_batches', 'mirror', 12),
			makeCnt('2026.12.1-pari.6', 'origin_api_total', 'mirror', 200),
			makeCnt('2026.12.1-pari.7', 'api_total', 'notes/timeline', 300),
			makeCnt('2026.12.1-pari.5', 'api_total', 'notes/timeline', 250),
			makeCnt('2026.12.1-pari.4', 'api_total', 'notes/timeline', 200),
			makeCnt('2026.12.1-pari.2', 'api_total', 'notes/timeline', 10),
			makeCnt('2026.12.1-pari.1', 'api_total', 'notes/timeline', 5),
		];

		const diff = buildVersionDiff(histRows, cntRows, '2026.12.1-pari.8', '2026.12.1-pari.3');
		for (const metric of ['js_heap_mb', 'js_heap_mb_p95', 'storage_usage_mb', 'storage_usage_mb_p95']) {
			const item = diff.find((d) => d.metric === metric);
			expect(item).toMatchObject({ unit: 'mb', regressed: true, lowConfidence: false });
		}

		const bundle = buildAiExportBundle({
			filters: { range: '7d' },
			from: new Date(now.getTime() - 7 * 86_400_000),
			to: now,
			currentVersion: '2026.12.1-pari.8',
			previousVersion: '2026.12.1-pari.3',
			histRows,
			cntRows,
		});
		expect(bundle.schemaVersion).toBe(2);
		expect(bundle.anomalies.some((a) => a.metric === 'js_heap_mb' && a.detail.includes('MB'))).toBe(true);
		expect(bundle.versionSummaries).toHaveLength(6);
		const summaryVersions = bundle.versionSummaries.map((v) => v.version);
		expect(summaryVersions).toContain('2026.12.1-pari.8');
		expect(summaryVersions).toContain('2026.12.1-pari.3');
		expect(summaryVersions).toContain('2026.12.1-pari.6');
		expect(summaryVersions).not.toContain('2026.12.1-pari.1');
		expect(summaryVersions).not.toContain('2026.12.1-pari.2');
		const pari6 = bundle.versionSummaries.find((v) => v.version === '2026.12.1-pari.6')!;
		expect(pari6.samples).toMatchObject({ pageStarts: 100, apiTotal: 450, lcp: 50, jsHeap: 40 });
		expect(pari6.uiCrashRatePer100ApiPct).toBe(0.67);
		expect(pari6.uiCrashRatePer100StartsPct).toBe(3);
		expect(pari6.byOrigin?.mirror).toMatchObject({ batches: 12, apiTotal: 200 });
		expect(bundle.versionSummaries.find((v) => v.version === '2026.12.1-pari.8')!.byOrigin).toBeNull();
		expect(buildVersionSummaries([], []).length).toBe(0);
	});

	test('aggregates primary and mirror origin metrics safely with legacy rows lacking origin data', async () => {
		const recordedKeys: string[] = [];
		const makePipe = () => {
			const ops: Array<{ op: string; args: unknown[] }> = [];
			const p: any = {
				incr: (...args: unknown[]) => { ops.push({ op: 'incr', args }); return p; },
				incrby: (...args: unknown[]) => { ops.push({ op: 'incrby', args }); recordedKeys.push(String(args[0])); return p; },
				hincrby: (...args: unknown[]) => { ops.push({ op: 'hincrby', args }); recordedKeys.push(String(args[0])); return p; },
				expire: (...args: unknown[]) => { ops.push({ op: 'expire', args }); return p; },
				sadd: (...args: unknown[]) => { ops.push({ op: 'sadd', args }); return p; },
				eval: (...args: unknown[]) => { ops.push({ op: 'eval', args }); return p; },
				exec: async () => ops[0]?.op === 'incr'
					? [[null, 1], [null, 1], [null, 1], [null, 1]]
					: ops.map(() => [null, 'OK']),
			};
			return p;
		};
		const service = new ClientTelemetryService(
			{ url: 'https://pari.cafe', version: '2026.12.1-pari.8' } as never,
			{ pipeline: makePipe } as never,
			{ query: vi.fn() } as never,
			{} as never,
			{} as never,
			{ fetch: async () => ({ clientTelemetrySampleRate: 1.0, clientTelemetryRetentionDays: 30 }) } as never,
			{ getLogger: () => ({ warn: vi.fn(), info: vi.fn() }) } as never,
		);

		await service.ingest({
			schemaVersion: 1,
			ctx: { client: 'classic-web-pc', version: '2026.12.1-pari.8', platform: 'desktop-chromium', netClass: 'medium' },
			histograms: [
				{ name: 'api_latency_ms', scope: 'notes/timeline', bins: { '200': 2 }, sum: 300, max: 180 },
				{ name: 'api_latency_ms', scope: 'users/show', bins: { '300': 1 }, sum: 250, max: 250 },
				{ name: 'cwv_lcp_ms', scope: 'timeline:home', bins: { '2000': 1 }, sum: 1800, max: 1800 },
			],
			counters: [
				{ name: 'env_os', scope: 'macos', value: 1 },
				{ name: 'api_total', scope: 'notes/timeline', value: 3 },
				{ name: 'tl_sync_fail', scope: 'global', value: 1 },
			],
		}, { ip: '10.0.1.1', forwardedHost: 'pari.icu, edge.local', protocol: 'https' });

		const mirrorLatencyKeys = [...new Set(recordedKeys.filter((k) => k.includes('|origin_api_latency_ms|mirror|')))];
		expect(mirrorLatencyKeys).toHaveLength(1);
		expect(recordedKeys.some((k) => k.includes('|origin_cwv_lcp_ms|mirror|'))).toBe(true);
		expect(recordedKeys.some((k) => k.includes('|origin_batches|mirror|'))).toBe(true);
		expect(recordedKeys.some((k) => k.includes('|origin_page_starts|mirror|'))).toBe(true);
		expect(recordedKeys.some((k) => k.includes('|origin_api_total|mirror|'))).toBe(true);
		expect(recordedKeys.some((k) => k.includes('|origin_tl_sync_fail|mirror|'))).toBe(true);

		const now = new Date('2026-12-31T06:00:00Z');
		const legacyOnly = buildOriginBreakdown([], [
			{ bucketHour: now, client: 'classic-web-pc', version: '2026.12.1-pari.3', metric: 'api_total', scope: 'notes/timeline', platform: 'desktop-chromium', netClass: 'fast', totalCount: 50 },
		]);
		expect(legacyOnly.hasOriginData).toBe(false);
		expect(legacyOnly.unattributedApiTotal).toBe(50);

		const mixed = buildOriginBreakdown([
			{ bucketHour: now, client: 'classic-web-pc', version: '2026.12.1-pari.8', metric: 'cwv_lcp_ms', scope: 'timeline:home', platform: 'desktop-chromium', netClass: 'fast', sampleCount: 3, valueSum: 6000, valueMax: 2500, bins: new Array(LATENCY_BIN_BOUNDS.length).fill(0).map((_, i) => (i === 7 ? 3 : 0)) },
			{ bucketHour: now, client: 'classic-web-pc', version: '2026.12.1-pari.8', metric: 'origin_cwv_lcp_ms', scope: 'primary', platform: 'desktop-chromium', netClass: 'fast', sampleCount: 1, valueSum: 1500, valueMax: 1500, bins: new Array(LATENCY_BIN_BOUNDS.length).fill(0).map((_, i) => (i === 7 ? 1 : 0)) },
		], [
			{ bucketHour: now, client: 'classic-web-pc', version: '2026.12.1-pari.8', metric: 'api_total', scope: 'notes/timeline', platform: 'desktop-chromium', netClass: 'fast', totalCount: 10 },
			{ bucketHour: now, client: 'classic-web-pc', version: '2026.12.1-pari.8', metric: 'origin_api_total', scope: 'primary', platform: 'desktop-chromium', netClass: 'fast', totalCount: 6 },
			{ bucketHour: now, client: 'classic-web-pc', version: '2026.12.1-pari.8', metric: 'origin_batches', scope: 'primary', platform: 'desktop-chromium', netClass: 'fast', totalCount: 2 },
		]);
		expect(mixed.hasOriginData).toBe(true);
		expect(mixed.unattributedApiTotal).toBe(4);
		expect(mixed.unattributedLcpSamples).toBe(2);
		expect(mixed.primary.batches).toBe(2);
		expect(mixed.mirror.batches).toBe(0);
	});
});
