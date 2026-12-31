/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { buildAiExportBundle, type CounterRowLike } from './client-telemetry-aggregator.js';
import { ClientTelemetryService } from './ClientTelemetryService.js';
import { createDiagnosticExport, MAX_EXPORT_BYTES } from './diagnostic-export.js';
import type { ServerErrorItem, ServerErrorSummary } from './ServerErrorTelemetryService.js';

const windowEnd = new Date('2026-12-28T08:32:10Z');
const row = (metric: string, totalCount = 1, client = 'classic-web-pc'): CounterRowLike => ({
	client, metric, totalCount,
	scope: metric.startsWith('api_') ? 'notes/timeline' : 'global',
	bucketHour: new Date('2026-12-28T08:00:00Z'),
	version: '1.0.0', platform: 'desktop-chromium', netClass: 'fast',
});

function makeExport(cntRows: CounterRowLike[], serverErrors?: ServerErrorSummary) {
	const bundle = buildAiExportBundle({
		filters: { range: '24h' }, from: new Date(windowEnd.getTime() - 86400000), to: windowEnd,
		currentVersion: '1.0.0', previousVersion: null, histRows: [], cntRows, serverErrors,
	});
	return createDiagnosticExport(bundle, {
		cntRows, histRows: [], serverVersion: '1.0.0', retentionDays: 30, sampleRate: 0.25,
		pendingDataPartial: false, runtime: null,
	});
}

describe('AI telemetry export', () => {
	test('separates attempts, logical requests and legacy clients across time buckets', () => {
		const bundle = makeExport([
			row('api_retry_observed'), row('api_retry', 2), row('api_retry_timeout'), row('api_retry_recovered'),
			{ ...row('api_total', 3, 'pakki-pwa-pc'), bucketHour: new Date('2026-12-28T06:00:00Z') },
			row('api_err_4xx'), row('api_err_429'), row('api_failed'), row('api_err_5xx'), row('api_invalid_json'),
			row('tl_sync_fail'), row('tl_cache_fallback'), row('tl_retry_ok'), row('ws_initial_attempt', 3),
			row('upload_fail'), row('upload_network'), row('upload_cancel'), row('perf_sampled'),
		]);
		expect(bundle.schemaVersion).toBe(2);
		expect(bundle.headline).toMatchObject({ apiTotal: 4, apiErrorRatePct: 25, apiRetryRatePct: 100, apiRetrySampleCount: 1 });
		expect(bundle.breakdowns.apis[0]).toMatchObject({
			retries: 2, retried: 1, recovered: 1, recoveryRatePct: 100, failed: 1,
			firstRetryCause: { timeout: 1 }, err4xx: 1, rateLimited: 1, err5xx: 1, invalidJson: 1,
		});
		expect(bundle.clientTrend.map(r => r.bucket)).toEqual(['2026-12-28T06:00:00.000Z', '2026-12-28T08:00:00.000Z']);
		expect(bundle.clientTrend[1]).toMatchObject({ apiP95Ms: null, observedHours: 1 });
		expect(bundle.clientDiagnostics['pakki-pwa-pc'].api.retryRatePct).toBeNull();
		expect(bundle.clientDiagnostics['classic-web-pc'].api.retryRatePct).toBe(100);
		expect(bundle.apiByClient).toMatchObject([
			{ client: 'classic-web-pc', endpoint: 'notes/timeline', retried: 1 },
			{ client: 'pakki-pwa-pc', endpoint: 'notes/timeline', retryRatePct: null },
		]);
		expect(bundle.coverage.missingOrPartial).toContain('retryDetailsForSomeRequests');
		expect(bundle.coverage.footprintPages).toBe(1);
		expect(bundle.breakdowns.timeline).toMatchObject({ failures: 1, cacheFallbacks: 1, manualRetryOk: 1 });
		expect(bundle.breakdowns.uploads).toMatchObject({ failed: 1, networkErrors: 1, cancelled: 1 });
		expect(bundle.breakdowns.websocket.initialAttempts).toBe(3);
	});

	test('redacts error details and counts omitted entries by encoded byte size', () => {
		const item: ServerErrorItem = {
			fingerprint: '123abc', level: 'fatal', logger: 'api alice@example.test', errorType: 'Error',
			stack: 'at foo (https://example.test/abc?token=secret123)\n' + '测试'.repeat(380),
			template: 'alice@example.test 127.0.0.1 2001:db8::dead:beef /notes/abcdef123456', sampleMessage: 'user @alice body=private-data',
			firstSeen: windowEnd.toISOString(), lastSeen: windowEnd.toISOString(), count: 12, lastVersion: '1.0.0',
		};
		const size = 320;
		const bundle = makeExport([], {
			items: Array.from({ length: size }, (_, i) => ({ ...item, fingerprint: String(i) })),
			totalCount: size * item.count, uniqueFingerprints: size, fatalCount: size * item.count, byLogger: [{ logger: item.logger, count: size * item.count, unique: size }], retentionDays: 7, partial: true,
		});
		const encoded = JSON.stringify(bundle);
		expect(Buffer.byteLength(encoded)).toBeLessThanOrEqual(MAX_EXPORT_BYTES);
		expect(encoded).not.toMatch(/example\.test|alice|secret123|private-data|127\.0\.0\.1|dead:beef|abcdef123456/);
		expect(bundle.truncated).toBe(true);
		expect(bundle.coverage.missingOrPartial).toEqual(expect.arrayContaining(['runtime', 'serverErrors', 'clientData']));
		expect(bundle.omitted.serverErrors + bundle.breakdowns.serverErrors!.items.length).toBe(size);
		expect(bundle.breakdowns.serverErrors!.items[0].fingerprint).toBe('0');
	});

	test('retains stored data when a pending read fails and filters the client version without corrupting release comparisons', async () => {
		const repo = (rows: CounterRowLike[]) => ({
			createQueryBuilder: () => ({ where: () => ({ getMany: async () => rows }) }),
		});
		const rows = [row('api_retry_observed', 3), { ...row('api_total', 12), version: '0.9.0' }];
		const count = vi.fn();
		const failing = vi.fn().mockRejectedValue(new Error('offline'));
		const service = new ClientTelemetryService(
			{ version: '1.0.0' } as never,
			{
				smembers: failing,
				pipeline: () => ({ incr: vi.fn(), expire: vi.fn(), exec: async () => [[new Error('storage error'), null]] }),
			} as never,
			{} as never, repo([]) as never, repo(rows) as never,
			{ fetch: async () => ({}) } as never, { getLogger: () => ({}) } as never,
			undefined, undefined, { count, getSummary: failing } as never,
		);
		const result = await service.ingest({});
		expect(result).toEqual({ accepted: false, reason: 'storage_failure' });
		expect(count).toHaveBeenCalledWith('ingest.redis_failure');
		const bundle = await service.exportAiBundle({ range: '7d', version: '1.0.0' });
		expect(bundle.headline.apiTotal).toBe(3);
		expect(bundle.versions).toEqual({ current: '1.0.0', previous: '0.9.0' });
		expect(bundle.versionDiff.find(d => d.metric === 'api_retry_rate')).toBeUndefined();
		expect(bundle.coverage.missingOrPartial).toEqual(expect.arrayContaining(['runtime', 'pendingClientData']));
	});

	test('excludes internal origin_* counters from top-level counters and bounds versionSummaries inside MAX_EXPORT_BYTES', () => {
		const bundle = makeExport([
			row('api_total', 5),
			{ ...row('origin_batches', 2), scope: 'mirror' },
			{ ...row('origin_api_total', 5), scope: 'mirror' },
		]);
		expect(bundle.schemaVersion).toBe(2);
		expect(bundle.counters).not.toHaveProperty('origin_batches');
		expect(bundle.counters).not.toHaveProperty('origin_api_total');
		expect(bundle.originBreakdown.hasOriginData).toBe(true);
		expect(bundle.originBreakdown.mirror).toMatchObject({ batches: 2, apiTotal: 5 });
		expect(bundle.versionSummaries).toHaveLength(1);
		expect(bundle.versionSummaries[0].version).toBe('1.0.0');
	});
});
