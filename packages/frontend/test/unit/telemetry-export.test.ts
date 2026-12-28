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
});
