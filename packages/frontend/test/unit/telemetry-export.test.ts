/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { formatTelemetryBundleMarkdown } from '@@/js/telemetry/export-format.js';

describe('telemetry diagnostics summary', () => {
	test('distinguishes unmeasured retry coverage and missing latency from zero', () => {
		const report = formatTelemetryBundleMarkdown({
			headline: { apiTotal: 2, apiRetryRatePct: null, apiRetrySampleCount: 0 },
			breakdowns: { apis: [{ endpoint: 'notes/show', total: 2, retryRatePct: null }] },
		});
		expect(report).toContain('Retry=— (n=0)');
		expect(report).toContain('p95=n/a');
		expect(report).not.toMatch(/undefined|null%/);
	});

	test('includes client recovery, server evidence, truncation and partial coverage', () => {
		const report = formatTelemetryBundleMarkdown({
			schemaVersion: 2,
			window: { from: '2026-01-01', to: '2026-01-02', range: '24h' },
			coverage: { serverVersion: '1.0.0', trendBucketHours: 1, sampleRateAtExport: 0.5, sampledPageStarts: 25, footprintPages: 3, lowConfidenceBelow: 20, missingOrPartial: ['pendingClientData'] },
			omitted: { serverErrors: 21 },
			runtime: {
				timings: { 'queue.inbox.run_ms': { p95: 500, max: 650, count: 20 } }, counters: { 'ingest.disabled': 2 }, gauges: {},
				trend: [], apis: [{ endpoint: 'notes/show', total: 23, err4xx: 4, rateLimited: 3, err5xx: 1, latency: { p95: 50 }, failureStages: { execution: 1 } }],
			},
			breakdowns: {
				websocket: { initialAttempts: 5, initialFailures: 1, initialRecovered: 1 },
				timeline: { failures: 3, cacheFallbacks: 1, manualRetryOk: 2, manualRetryFailed: 1, recovery: { p95: 500, count: 2 } },
			},
		});
		for (const expected of ['schema v2', 'pendingClientData', '"serverErrors":21', 'WebSocket initial attempts=5', 'recovery p95=500ms', 'ingest.disabled = 2', 'queue.inbox.run_ms', '"execution":1']) {
			expect(report).toContain(expected);
		}
		expect(report).not.toContain('undefined');
	});

	test('formats MB release diffs, active version summaries, and origin split when present', () => {
		const report = formatTelemetryBundleMarkdown({
			schemaVersion: 2,
			versionDiff: [{ label: 'JS Heap', stat: 'p95', unit: 'mb', previous: 128, current: 256, deltaPct: 100, regressed: true }],
			versionSummaries: [{
				version: '2026.12.1-pari.6',
				samples: { pageStarts: 12 },
				apiTotal: 100,
				apiErrorRatePct: 1,
				apiLatency: { count: 100, p95: 420 },
				apiServer: { count: 80, p95: 45 },
				lcp: { count: 40, p75: 2100, p95: 3800 },
				bootFirstNote: { count: 35, p75: 1100, p95: 2200 },
				jsHeapMb: { count: 10, p75: 128, p95: 256, lowConfidence: true },
				storageUsageMb: { count: 10, p75: 64, p95: 128, lowConfidence: true },
				uiCrashCount: 2,
				uiCrashRatePer100ApiPct: 2,
			}],
			originBreakdown: {
				hasOriginData: true,
				unattributedApiTotal: 5,
				unattributedLcpSamples: 1,
				primary: { batches: 10, pageStarts: 4, bootTtfb: { count: 4, p75: 120, p95: 250 }, bootFirstNote: { count: 4, p75: 900, p95: 1400 }, lcp: { count: 4, p75: 1800, p95: 2400 }, inp: { count: 3, p75: 80, p95: 120 }, apiLatency: { count: 20, p75: 200, p95: 400 }, apiServer: { count: 15, p75: 20, p95: 50 }, apiNetwork: { count: 15, p75: 180, p95: 350 }, apiTotal: 20, apiErrorRatePct: 0 },
				mirror: { batches: 8, pageStarts: 3, bootTtfb: { count: 3, p75: 320, p95: 500 }, bootFirstNote: { count: 3, p75: 1500, p95: 2600 }, lcp: { count: 3, p75: 3200, p95: 4200 }, inp: { count: 2, p75: 100, p95: 160 }, apiLatency: { count: 15, p75: 400, p95: 850 }, apiServer: { count: 10, p75: 25, p95: 60 }, apiNetwork: { count: 10, p75: 380, p95: 800 }, apiTotal: 15, apiErrorRatePct: 6.67 },
			},
		});
		expect(report).toContain('JS Heap (P95): 128MB -> 256MB (+100%) [REGRESSED]');
		expect(report).toContain('## Active Version Summaries');
		expect(report).toContain('2026.12.1-pari.6');
		expect(report).toContain('## Origin Split (Primary vs Mirror)');
		expect(report).toContain('primary: batches=10');
		expect(report).toContain('mirror: batches=8');
		expect(report).toContain('unattributed (legacy): apiTotal=5, lcpSamples=1');
	});
});
