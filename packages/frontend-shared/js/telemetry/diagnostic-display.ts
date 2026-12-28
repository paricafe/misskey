/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type ApiReliability = {
	retrySampleCount: number;
	retryRatePct: number | null;
	retried: number;
	recovered: number;
	recoveryRatePct: number | null;
	firstRetryCause: { gateway: number; timeout: number; network: number; stream: number };
	err4xx: number;
	err5xx: number;
	rateLimited: number;
	timeouts: number;
	invalidJson: number;
	networkErrors: number;
	streamErrors: number;
};

type Duration = { count: number; p95: number };
export type FlowDiagnostics = {
	api?: ApiReliability;
	timeline?: { failures: number; cacheFallbacks: number; manualRetryOk: number; manualRetryFailed: number; recovery: Duration };
	uploads?: { ok: number; failed: number; stalled: number; cancelled: number; networkErrors: number; err4xx: number; err5xx: number; duration: Duration };
	websocket?: { initialAttempts?: number; initialFailures?: number; initialRecovered?: number };
};

export type RuntimeDiagnostics = {
	counters: Record<string, number>;
	timings: Record<string, Duration & { avg: number; max: number }>;
	gauges: Record<string, { count: number; avg: number; max: number }>;
	apis: Array<{ endpoint: string; total: number; err4xx: number; err5xx: number; rateLimited: number; latency: Duration; failureStages: Record<string, number> }>;
	trend: Array<{ bucket: string; total: number; err5xx: number; rateLimited: number; apiP95Ms: number | null }>;
};

export function fmtRate(value: number | null | undefined): string {
	return value == null ? '—' : value + '%';
}

export function causeCounts(api: ApiReliability): string {
	const cause = api.firstRetryCause;
	return cause && api.retrySampleCount ? [cause.gateway, cause.timeout, cause.network, cause.stream].join(' / ') : '—';
}

export function flowRows(net: FlowDiagnostics, t: Record<'timelineHealth' | 'manualRetry' | 'recoveryTime' | 'wsInitial' | 'uploadHealth' | 'retryCauses' | 'apiRecovery', string>) {
	const rows: { label: string; value: string; detail?: string }[] = [];
	const { timeline, uploads, websocket, api } = net;
	if (api) {
		rows.push({ label: t.apiRecovery, value: fmtRate(api.recoveryRatePct), detail: api.retried ? api.recovered + ' / ' + api.retried : undefined });
		rows.push({ label: t.retryCauses, value: causeCounts(api) });
	}
	if (timeline) {
		rows.push({
			label: t.timelineHealth, value: [timeline.failures, timeline.cacheFallbacks].join(' / '),
			detail: timeline.recovery.count ? t.recoveryTime + ' P95 ' + timeline.recovery.p95 + 'ms (n=' + timeline.recovery.count + ')' : undefined,
		});
		rows.push({ label: t.manualRetry, value: [timeline.manualRetryOk, timeline.manualRetryFailed].join(' / ') });
	}
	if (websocket?.initialAttempts != null) {
		rows.push({ label: t.wsInitial, value: [websocket.initialAttempts, websocket.initialFailures, websocket.initialRecovered].join(' / ') });
	}
	if (uploads) {
		rows.push({
			label: t.uploadHealth, value: [uploads.ok, uploads.failed, uploads.stalled, uploads.cancelled].join(' / '),
			detail: uploads.duration.count ? 'P95 ' + uploads.duration.p95 + 'ms (n=' + uploads.duration.count + ')' : undefined,
		});
	}
	return rows;
}

export function runtimeRows(runtime: RuntimeDiagnostics | null | undefined) {
	if (!runtime) return [];
	const rows = Object.entries(runtime.timings).map(([label, q]) => ({ label, value: 'P95 ' + q.p95 + 'ms · max ' + q.max + 'ms · n=' + q.count }));
	for (const [label, q] of Object.entries(runtime.gauges)) rows.push({ label, value: 'avg ' + q.avg + ' · max ' + q.max + ' · n=' + q.count });
	for (const [label, count] of Object.entries(runtime.counters).sort(([a], [b]) => a.localeCompare(b))) rows.push({ label, value: String(count) });
	return rows;
}
