/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	computeQuantileSummary,
	getBinBounds,
	HISTOGRAM_METRIC_SPECS,
	LOW_CONFIDENCE_SAMPLE_THRESHOLD,
	mergeBins,
	TELEMETRY_BUDGETS,
	TELEMETRY_CLIENTS,
	TELEMETRY_MOBILE_CLIENTS,
	TELEMETRY_ORIGIN_TYPES,
	TELEMETRY_PC_CLIENTS,
	type CounterMetricName,
	type HistogramMetricName,
	type QuantileSummary,
	type TelemetryClient,
	type TelemetryNetClass,
	type TelemetryOriginType,
	type TelemetryPlatform,
} from './client-telemetry-schema.js';
import type { ServerErrorSummary } from './ServerErrorTelemetryService.js';
import type { FrontendErrorSummary } from './FrontendErrorTelemetryService.js';

export type TelemetryRangeKey = '24h' | '7d' | '30d';
export type TelemetryClientFilter = TelemetryClient | 'all' | 'all-pc' | 'all-mobile';

export interface TelemetryQueryFilters {
	range: TelemetryRangeKey;
	client?: TelemetryClientFilter;
	platform?: TelemetryPlatform | 'all';
	netClass?: TelemetryNetClass | 'all';
	version?: string | 'all';
}

export function resolveClientFilterList(filter?: TelemetryClientFilter): readonly TelemetryClient[] | null {
	if (!filter || filter === 'all') return null;
	if (filter === 'all-pc') return TELEMETRY_PC_CLIENTS;
	if (filter === 'all-mobile') return TELEMETRY_MOBILE_CLIENTS;
	return [filter];
}

export interface HistogramRowLike {
	bucketHour: Date;
	client: string;
	version: string;
	metric: string;
	scope: string;
	platform: string;
	netClass: string;
	sampleCount: number;
	valueSum: number;
	valueMax: number;
	bins: number[];
}

export interface CounterRowLike {
	bucketHour: Date;
	client: string;
	version: string;
	metric: string;
	scope: string;
	platform: string;
	netClass: string;
	totalCount: number;
}

interface HistogramAcc {
	metric: HistogramMetricName;
	bins: number[];
	count: number;
	sum: number;
	max: number;
}

function createHistogramAcc(metric: HistogramMetricName): HistogramAcc {
	const bounds = getBinBounds(HISTOGRAM_METRIC_SPECS[metric].binKind);
	return {
		metric,
		bins: new Array<number>(bounds.length).fill(0),
		count: 0,
		sum: 0,
		max: 0,
	};
}

function addToHistogramAcc(acc: HistogramAcc, row: HistogramRowLike): void {
	acc.count += row.sampleCount;
	acc.sum += row.valueSum;
	if (row.valueMax > acc.max) acc.max = row.valueMax;
	mergeBins(acc.bins, row.bins);
}

function summarizeHistogramRows(
	rows: readonly HistogramRowLike[],
	metric: HistogramMetricName,
	predicate?: (row: HistogramRowLike) => boolean,
): QuantileSummary {
	const acc = createHistogramAcc(metric);
	for (const row of rows) {
		if (row.metric !== metric) continue;
		if (predicate && !predicate(row)) continue;
		addToHistogramAcc(acc, row);
	}
	return computeQuantileSummary(metric, acc.bins, acc.count, acc.sum, acc.max);
}

function sumCounterRows(
	rows: readonly CounterRowLike[],
	metric: CounterMetricName,
	predicate?: (row: CounterRowLike) => boolean,
): number {
	let total = 0;
	for (const row of rows) {
		if (row.metric !== metric) continue;
		if (predicate && !predicate(row)) continue;
		total += row.totalCount;
	}
	return total;
}

function roundPct(numerator: number, denominator: number): number {
	if (denominator <= 0) return 0;
	return Math.round((numerator / denominator) * 10000) / 100;
}

function computeDeltaPct(prev: number, curr: number): number | null {
	if (prev <= 0) return null;
	return Math.round(((curr - prev) / prev) * 1000) / 10;
}

export function rangeKeyToMs(range: TelemetryRangeKey): number {
	switch (range) {
		case '24h':
			return 24 * 60 * 60 * 1000;
		case '7d':
			return 7 * 24 * 60 * 60 * 1000;
		case '30d':
			return 30 * 24 * 60 * 60 * 1000;
	}
}

export function extractOrderedVersions(
	histRows: readonly HistogramRowLike[],
	cntRows: readonly CounterRowLike[],
	currentVersion?: string,
): string[] {
	const latestSeen = new Map<string, number>();
	for (const r of histRows) {
		if (!r.version || r.version === 'other') continue;
		const t = r.bucketHour.getTime();
		const prev = latestSeen.get(r.version) ?? -1;
		if (t > prev) latestSeen.set(r.version, t);
	}
	for (const r of cntRows) {
		if (!r.version || r.version === 'other') continue;
		const t = r.bucketHour.getTime();
		const prev = latestSeen.get(r.version) ?? -1;
		if (t > prev) latestSeen.set(r.version, t);
	}

	const sorted = [...latestSeen.entries()]
		.sort((a, b) => {
			if (currentVersion && a[0] === currentVersion && b[0] !== currentVersion) return -1;
			if (currentVersion && b[0] === currentVersion && a[0] !== currentVersion) return 1;
			const verCmp = b[0].localeCompare(a[0], undefined, { numeric: true });
			if (verCmp !== 0) return verCmp;
			return b[1] - a[1];
		})
		.map(([v]) => v);
	return sorted;
}

type CounterTotals = Partial<Record<CounterMetricName, number>>;

function addCounter(totals: CounterTotals, row: CounterRowLike): void {
	const key = row.metric as CounterMetricName;
	totals[key] = (totals[key] ?? 0) + row.totalCount;
}

export function sumCounters(rows: readonly CounterRowLike[], predicate?: (row: CounterRowLike) => boolean): CounterTotals {
	const totals: CounterTotals = Object.create(null);
	for (const row of rows) {
		if (!predicate || predicate(row)) addCounter(totals, row);
	}
	return totals;
}

export function apiCounts(c: CounterTotals, fallbackTotal = 0) {
	const retrySampleCount = c.api_retry_observed ?? 0;
	const total = (retrySampleCount + (c.api_total ?? 0)) || fallbackTotal;
	const firstRetryCause = {
		gateway: c.api_retry_gateway ?? 0,
		timeout: c.api_retry_timeout ?? 0,
		network: c.api_retry_network ?? 0,
		stream: c.api_retry_stream ?? 0,
	};
	const retried = Math.min(retrySampleCount, firstRetryCause.gateway + firstRetryCause.timeout + firstRetryCause.network + firstRetryCause.stream);
	const recovered = Math.min(retried, c.api_retry_recovered ?? 0);
	const err5xx = c.api_err_5xx ?? 0;
	const timeouts = c.api_timeout ?? 0;
	const invalidJson = c.api_invalid_json ?? 0;
	const failed = Math.min(total, c.api_failed ?? (err5xx + timeouts + invalidJson));
	const dedupSaved = c.api_dedup_saved ?? 0;
	return {
		total, failed, timeouts, err4xx: c.api_err_4xx ?? 0, err5xx, invalidJson,
		rateLimited: c.api_err_429 ?? 0,
		networkErrors: c.api_network_error ?? 0,
		streamErrors: c.api_stream_error ?? 0,
		retries: c.api_retry ?? 0, retrySampleCount, retried, recovered, unrecovered: retried - recovered, firstRetryCause,
		failureRatePct: roundPct(failed, total),
		retryRatePct: retrySampleCount ? roundPct(retried, retrySampleCount) : null,
		recoveryRatePct: retried ? roundPct(recovered, retried) : null,
		dedupSaved, dedupRatePct: roundPct(dedupSaved, total + dedupSaved),
	};
}

export interface TelemetryHealthHeadline {
	bootFirstNote: QuantileSummary;
	lcp: QuantileSummary;
	clsX1000: QuantileSummary;
	navSwitch: QuantileSummary;
	inp: QuantileSummary;
	apiLatency: QuantileSummary;
	apiServer: QuantileSummary;
	apiNetwork: QuantileSummary;
	apiTotal: number;
	apiErrorRatePct: number;
	apiRetryRatePct: number | null;
	apiRetrySampleCount: number;
	apiTimeoutRatePct: number;
	apiDedupSavedRatePct: number;
	wsFgDisconnects: number;
	wsProbeReconnects: number;
	chunkFailCount: number;
	uiCrashCount: number;
	outboxRollbackCount: number;
	jsHeapMb: QuantileSummary;
	storageUsageMb: QuantileSummary;
}

export function buildHealthHeadline(
	histRows: readonly HistogramRowLike[],
	cntRows: readonly CounterRowLike[],
	predicate?: (row: { client: string; version: string; platform: string; netClass: string }) => boolean,
): TelemetryHealthHeadline {
	const totals = sumCounters(cntRows, predicate);
	const api = apiCounts(totals);

	return {
		bootFirstNote: summarizeHistogramRows(histRows, 'boot_first_note_ms', predicate),
		lcp: summarizeHistogramRows(histRows, 'cwv_lcp_ms', predicate),
		clsX1000: summarizeHistogramRows(histRows, 'cwv_cls_x1000', predicate),
		navSwitch: summarizeHistogramRows(histRows, 'nav_switch_ms', predicate),
		inp: summarizeHistogramRows(histRows, 'inp_ms', predicate),
		apiLatency: summarizeHistogramRows(histRows, 'api_latency_ms', predicate),
		apiServer: summarizeHistogramRows(histRows, 'api_server_ms', predicate),
		apiNetwork: summarizeHistogramRows(histRows, 'api_network_ms', predicate),
		apiTotal: api.total,
		apiErrorRatePct: api.failureRatePct,
		apiRetryRatePct: api.retryRatePct,
		apiRetrySampleCount: api.retrySampleCount,
		apiTimeoutRatePct: roundPct(api.timeouts, api.total),
		apiDedupSavedRatePct: api.dedupRatePct,
		wsFgDisconnects: totals.ws_fg_disconnect ?? 0,
		wsProbeReconnects: totals.ws_probe_timeout_reconnect ?? 0,
		chunkFailCount: totals.chunk_fail ?? 0,
		uiCrashCount: totals.ui_crash ?? 0,
		outboxRollbackCount: totals.outbox_rollback ?? 0,
		jsHeapMb: summarizeHistogramRows(histRows, 'js_heap_mb', predicate),
		storageUsageMb: summarizeHistogramRows(histRows, 'storage_usage_mb', predicate),
	};
}

export interface VersionDiffItem {
	metric: string;
	label: string;
	unit: 'ms' | 'x1000' | 'pct' | 'count' | 'mb';
	stat: 'p75' | 'p95' | 'rate' | 'count';
	previous: number;
	current: number;
	deltaPct: number | null;
	previousSamples: number;
	currentSamples: number;
	lowConfidence: boolean;
	regressed: boolean;
}

export function buildVersionDiff(
	histRows: readonly HistogramRowLike[],
	cntRows: readonly CounterRowLike[],
	currentVersion: string | null,
	previousVersion: string | null,
): VersionDiffItem[] {
	if (!currentVersion || !previousVersion) return [];

	const curr = buildHealthHeadline(histRows, cntRows, (r) => r.version === currentVersion);
	const prev = buildHealthHeadline(histRows, cntRows, (r) => r.version === previousVersion);

	const quantileItems: Array<{
		metric: string;
		label: string;
		unit: 'ms' | 'x1000' | 'mb';
		stat: 'p75' | 'p95';
		prevSummary: QuantileSummary;
		currSummary: QuantileSummary;
		thresholdPct: number;
		minDeltaAbs: number;
	}> = [
		{ metric: 'boot_first_note_ms', label: 'Boot First Note', unit: 'ms', stat: 'p75', prevSummary: prev.bootFirstNote, currSummary: curr.bootFirstNote, thresholdPct: 15, minDeltaAbs: 100 },
		{ metric: 'cwv_lcp_ms', label: 'LCP', unit: 'ms', stat: 'p75', prevSummary: prev.lcp, currSummary: curr.lcp, thresholdPct: 15, minDeltaAbs: 100 },
		{ metric: 'cwv_cls_x1000', label: 'CLS (x1000)', unit: 'x1000', stat: 'p75', prevSummary: prev.clsX1000, currSummary: curr.clsX1000, thresholdPct: 20, minDeltaAbs: 15 },
		{ metric: 'nav_switch_ms', label: 'Soft Navigation', unit: 'ms', stat: 'p75', prevSummary: prev.navSwitch, currSummary: curr.navSwitch, thresholdPct: 15, minDeltaAbs: 25 },
		{ metric: 'inp_ms', label: 'INP', unit: 'ms', stat: 'p75', prevSummary: prev.inp, currSummary: curr.inp, thresholdPct: 15, minDeltaAbs: 16 },
		{ metric: 'api_latency_ms', label: 'API Latency', unit: 'ms', stat: 'p95', prevSummary: prev.apiLatency, currSummary: curr.apiLatency, thresholdPct: 15, minDeltaAbs: 25 },
		{ metric: 'api_server_ms', label: 'API Server Time', unit: 'ms', stat: 'p95', prevSummary: prev.apiServer, currSummary: curr.apiServer, thresholdPct: 15, minDeltaAbs: 25 },
		{ metric: 'js_heap_mb', label: 'JS Heap', unit: 'mb', stat: 'p75', prevSummary: prev.jsHeapMb, currSummary: curr.jsHeapMb, thresholdPct: 20, minDeltaAbs: 16 },
		{ metric: 'js_heap_mb_p95', label: 'JS Heap', unit: 'mb', stat: 'p95', prevSummary: prev.jsHeapMb, currSummary: curr.jsHeapMb, thresholdPct: 20, minDeltaAbs: 32 },
		{ metric: 'storage_usage_mb', label: 'Storage Usage', unit: 'mb', stat: 'p75', prevSummary: prev.storageUsageMb, currSummary: curr.storageUsageMb, thresholdPct: 25, minDeltaAbs: 16 },
		{ metric: 'storage_usage_mb_p95', label: 'Storage Usage', unit: 'mb', stat: 'p95', prevSummary: prev.storageUsageMb, currSummary: curr.storageUsageMb, thresholdPct: 25, minDeltaAbs: 32 },
	];

	const items: VersionDiffItem[] = quantileItems.map((entry) => {
		const prevVal = entry.stat === 'p95' ? entry.prevSummary.p95 : entry.prevSummary.p75;
		const currVal = entry.stat === 'p95' ? entry.currSummary.p95 : entry.currSummary.p75;
		const deltaPct = computeDeltaPct(prevVal, currVal);
		const deltaAbs = currVal - prevVal;
		const lowConfidence = entry.prevSummary.count < LOW_CONFIDENCE_SAMPLE_THRESHOLD
			|| entry.currSummary.count < LOW_CONFIDENCE_SAMPLE_THRESHOLD;
		return {
			metric: entry.metric,
			label: entry.label,
			unit: entry.unit,
			stat: entry.stat,
			previous: prevVal,
			current: currVal,
			deltaPct,
			previousSamples: entry.prevSummary.count,
			currentSamples: entry.currSummary.count,
			lowConfidence,
			regressed: !lowConfidence && deltaPct !== null && deltaPct >= entry.thresholdPct && deltaAbs >= entry.minDeltaAbs,
		};
	});

	const rateItems: Array<{
		metric: string;
		label: string;
		prevVal: number;
		currVal: number;
		prevSamples: number;
		currSamples: number;
	}> = [
		{ metric: 'api_error_rate', label: 'API Failure Rate', prevVal: prev.apiErrorRatePct, currVal: curr.apiErrorRatePct, prevSamples: prev.apiTotal, currSamples: curr.apiTotal },
	];
	if (prev.apiRetryRatePct !== null && curr.apiRetryRatePct !== null) {
		rateItems.push({
			metric: 'api_retry_rate', label: 'API Retry Rate', prevVal: prev.apiRetryRatePct, currVal: curr.apiRetryRatePct,
			prevSamples: prev.apiRetrySampleCount, currSamples: curr.apiRetrySampleCount,
		});
	}

	for (const entry of rateItems) {
		const deltaPct = computeDeltaPct(entry.prevVal, entry.currVal);
		const lowConfidence = entry.prevSamples < LOW_CONFIDENCE_SAMPLE_THRESHOLD
			|| entry.currSamples < LOW_CONFIDENCE_SAMPLE_THRESHOLD;
		const zeroBaselineRegressed = entry.prevVal === 0 && entry.currVal >= 0.5;
		const relativeRegressed = entry.currVal >= 0.5 && deltaPct !== null && deltaPct >= 50;
		items.push({
			metric: entry.metric,
			label: entry.label,
			unit: 'pct',
			stat: 'rate',
			previous: entry.prevVal,
			current: entry.currVal,
			deltaPct,
			previousSamples: entry.prevSamples,
			currentSamples: entry.currSamples,
			lowConfidence,
			regressed: !lowConfidence && (zeroBaselineRegressed || relativeRegressed),
		});
	}

	// Normalize crash comparison by API request volume when available so uneven release durations don't cause false spikes
	if (prev.apiTotal >= LOW_CONFIDENCE_SAMPLE_THRESHOLD && curr.apiTotal >= LOW_CONFIDENCE_SAMPLE_THRESHOLD) {
		const prevRate = roundPct(prev.uiCrashCount, prev.apiTotal);
		const currRate = roundPct(curr.uiCrashCount, curr.apiTotal);
		const deltaPct = computeDeltaPct(prevRate, currRate);
		const zeroBaselineRegressed = prevRate === 0 && curr.uiCrashCount >= 5 && currRate >= 0.5;
		const relativeRegressed = curr.uiCrashCount >= 5 && currRate >= 0.5 && deltaPct !== null && deltaPct >= 50;
		items.push({
			metric: 'ui_crash',
			label: 'UI Crash Rate (/100 API)',
			unit: 'pct',
			stat: 'rate',
			previous: prevRate,
			current: currRate,
			deltaPct,
			previousSamples: prev.apiTotal,
			currentSamples: curr.apiTotal,
			lowConfidence: false,
			regressed: zeroBaselineRegressed || relativeRegressed,
		});
	} else {
		items.push({
			metric: 'ui_crash',
			label: 'UI Crashes',
			unit: 'count',
			stat: 'count',
			previous: prev.uiCrashCount,
			current: curr.uiCrashCount,
			deltaPct: computeDeltaPct(prev.uiCrashCount, curr.uiCrashCount),
			previousSamples: prev.uiCrashCount,
			currentSamples: curr.uiCrashCount,
			lowConfidence: prev.apiTotal < LOW_CONFIDENCE_SAMPLE_THRESHOLD || curr.apiTotal < LOW_CONFIDENCE_SAMPLE_THRESHOLD,
			regressed: curr.uiCrashCount >= 5 && (prev.uiCrashCount === 0 || curr.uiCrashCount >= prev.uiCrashCount * 1.5),
		});
	}

	return items;
}

function groupHistogramByScope(
	rows: readonly HistogramRowLike[],
	metric: HistogramMetricName,
): Map<string, QuantileSummary> {
	const map = new Map<string, HistogramAcc>();
	for (const row of rows) {
		if (row.metric !== metric) continue;
		let acc = map.get(row.scope);
		if (!acc) {
			acc = createHistogramAcc(metric);
			map.set(row.scope, acc);
		}
		addToHistogramAcc(acc, row);
	}
	const out = new Map<string, QuantileSummary>();
	for (const [scope, acc] of map) {
		out.set(scope, computeQuantileSummary(metric, acc.bins, acc.count, acc.sum, acc.max));
	}
	return out;
}

function groupCounterByScope(
	rows: readonly CounterRowLike[],
	metric: CounterMetricName,
): Map<string, number> {
	const map = new Map<string, number>();
	for (const row of rows) {
		if (row.metric !== metric) continue;
		map.set(row.scope, (map.get(row.scope) ?? 0) + row.totalCount);
	}
	return map;
}

export function buildPerformanceBreakdown(
	histRows: readonly HistogramRowLike[],
	cntRows: readonly CounterRowLike[],
) {
	const bootStages = [
		{ stage: 'ttfb', metric: 'boot_ttfb_ms', summary: summarizeHistogramRows(histRows, 'boot_ttfb_ms') },
		{ stage: 'css_ready', metric: 'boot_css_ready_ms', summary: summarizeHistogramRows(histRows, 'boot_css_ready_ms') },
		{ stage: 'app_mount', metric: 'boot_app_mount_ms', summary: summarizeHistogramRows(histRows, 'boot_app_mount_ms') },
		{ stage: 'splash_dismiss', metric: 'boot_splash_dismiss_ms', summary: summarizeHistogramRows(histRows, 'boot_splash_dismiss_ms') },
		{ stage: 'first_note', metric: 'boot_first_note_ms', summary: summarizeHistogramRows(histRows, 'boot_first_note_ms') },
	];

	const navMap = groupHistogramByScope(histRows, 'nav_switch_ms');
	const navChunkMap = groupHistogramByScope(histRows, 'nav_chunk_ms');
	const lcpMap = groupHistogramByScope(histRows, 'cwv_lcp_ms');
	const clsMap = groupHistogramByScope(histRows, 'cwv_cls_x1000');
	const scrollRestoreMap = groupHistogramByScope(histRows, 'scroll_restore_ms');
	const scrollAbortMap = groupCounterByScope(cntRows, 'scroll_restore_aborted');

	const routeKeys = new Set<string>([
		...navMap.keys(),
		...navChunkMap.keys(),
		...lcpMap.keys(),
		...clsMap.keys(),
		...scrollRestoreMap.keys(),
		...scrollAbortMap.keys(),
	]);

	const routes = [...routeKeys].map((routeGroup) => ({
		routeGroup,
		navSwitch: navMap.get(routeGroup) ?? computeQuantileSummary('nav_switch_ms', [], 0, 0, 0),
		navChunk: navChunkMap.get(routeGroup) ?? computeQuantileSummary('nav_chunk_ms', [], 0, 0, 0),
		lcp: lcpMap.get(routeGroup) ?? computeQuantileSummary('cwv_lcp_ms', [], 0, 0, 0),
		clsX1000: clsMap.get(routeGroup) ?? computeQuantileSummary('cwv_cls_x1000', [], 0, 0, 0),
		scrollRestore: scrollRestoreMap.get(routeGroup) ?? computeQuantileSummary('scroll_restore_ms', [], 0, 0, 0),
		scrollRestoreAborted: scrollAbortMap.get(routeGroup) ?? 0,
	})).sort((a, b) => (b.navSwitch.p75 || b.lcp.p75) - (a.navSwitch.p75 || a.lcp.p75));

	const clsRegions = [...groupHistogramByScope(histRows, 'cls_region_shift_x1000').entries()]
		.map(([region, summary]) => ({ region, summary }))
		.sort((a, b) => b.summary.p75 - a.summary.p75);

	const chunks = {
		load: summarizeHistogramRows(histRows, 'chunk_load_ms'),
		retryCount: sumCounterRows(cntRows, 'chunk_retry'),
		failCount: sumCounterRows(cntRows, 'chunk_fail'),
		preloadRecoveryCount: sumCounterRows(cntRows, 'preload_recovery'),
	};

	const swBootPrefetchHitCount = sumCounterRows(cntRows, 'sw_boot_prefetch_hit');
	const swBootPrefetchMissCount = sumCounterRows(cntRows, 'sw_boot_prefetch_miss');
	const swBootPrefetchFailCount = sumCounterRows(cntRows, 'sw_boot_prefetch_fail');
	const swBootPrefetchTotalCount = swBootPrefetchHitCount + swBootPrefetchMissCount + swBootPrefetchFailCount;

	const bootAndCache = {
		bootHangCount: sumCounterRows(cntRows, 'boot_hang'),
		bootGateTimeoutCount: sumCounterRows(cntRows, 'boot_gate_timeout'),
		preloadRecoveryCount: sumCounterRows(cntRows, 'preload_recovery'),
		swShellHitCount: sumCounterRows(cntRows, 'sw_shell_hit'),
		swShellSkewEvictCount: sumCounterRows(cntRows, 'sw_shell_skew_evict'),
		swBootPrefetchHitCount,
		swBootPrefetchMissCount,
		swBootPrefetchFailCount,
		swBootPrefetchTotalCount,
		swBootPrefetchHitRatePct: swBootPrefetchTotalCount > 0 ? roundPct(swBootPrefetchHitCount, swBootPrefetchTotalCount) : null,
		tlSnapshotHitCount: sumCounterRows(cntRows, 'tl_snapshot_hit'),
		tlSnapshotErrCount: sumCounterRows(cntRows, 'tl_snapshot_err'),
	};

	return {
		bootStages,
		webVitals: {
			fcp: summarizeHistogramRows(histRows, 'cwv_fcp_ms'),
			lcp: summarizeHistogramRows(histRows, 'cwv_lcp_ms'),
			clsX1000: summarizeHistogramRows(histRows, 'cwv_cls_x1000'),
		},
		routes,
		clsRegions,
		chunks,
		bootAndCache,
	};
}

export function buildInteractionBreakdown(
	histRows: readonly HistogramRowLike[],
	cntRows: readonly CounterRowLike[],
) {
	const actions = [...groupHistogramByScope(histRows, 'action_inp_ms').entries()]
		.map(([action, summary]) => ({ action, summary }))
		.sort((a, b) => b.summary.p75 - a.summary.p75);

	const inpByRouteMap = groupHistogramByScope(histRows, 'inp_ms');
	const blockingMap = groupHistogramByScope(histRows, 'blocking_ms_per_min');
	const scrollJankMap = groupHistogramByScope(histRows, 'scroll_jank_ratio_x1000');
	const loaf100Map = groupCounterByScope(cntRows, 'loaf_over_100ms');
	const loaf250Map = groupCounterByScope(cntRows, 'loaf_over_250ms');
	const loafJsMap = groupCounterByScope(cntRows, 'loaf_js_heavy');
	const loafRenderMap = groupCounterByScope(cntRows, 'loaf_render_heavy');
	const droppedMap = groupCounterByScope(cntRows, 'scroll_frames_dropped');

	const routeKeys = new Set<string>([
		...inpByRouteMap.keys(),
		...blockingMap.keys(),
		...scrollJankMap.keys(),
		...loaf100Map.keys(),
		...loaf250Map.keys(),
		...loafJsMap.keys(),
		...loafRenderMap.keys(),
		...droppedMap.keys(),
	]);

	const byRoute = [...routeKeys].map((routeGroup) => {
		const jsHeavy = loafJsMap.get(routeGroup) ?? 0;
		const renderHeavy = loafRenderMap.get(routeGroup) ?? 0;
		const attrTotal = jsHeavy + renderHeavy;
		return {
			routeGroup,
			inp: inpByRouteMap.get(routeGroup) ?? computeQuantileSummary('inp_ms', [], 0, 0, 0),
			blockingMsPerMin: blockingMap.get(routeGroup) ?? computeQuantileSummary('blocking_ms_per_min', [], 0, 0, 0),
			scrollJankRatioX1000: scrollJankMap.get(routeGroup) ?? computeQuantileSummary('scroll_jank_ratio_x1000', [], 0, 0, 0),
			scrollFramesDropped: droppedMap.get(routeGroup) ?? 0,
			loafOver100ms: loaf100Map.get(routeGroup) ?? 0,
			loafOver250ms: loaf250Map.get(routeGroup) ?? 0,
			loafJsHeavy: jsHeavy,
			loafRenderHeavy: renderHeavy,
			jsHeavySharePct: roundPct(jsHeavy, attrTotal),
		};
	}).sort((a, b) => (b.inp.p75 || b.scrollJankRatioX1000.p75) - (a.inp.p75 || a.scrollJankRatioX1000.p75));

	const outboxKinds = ['reaction', 'intent'] as const;
	const outboxCommitMap = groupHistogramByScope(histRows, 'outbox_commit_ms');
	const outboxEnqueueMap = groupCounterByScope(cntRows, 'outbox_enqueue');
	const outboxRetryMap = groupCounterByScope(cntRows, 'outbox_retry');
	const outboxRollbackMap = groupCounterByScope(cntRows, 'outbox_rollback');

	const outbox = outboxKinds.map((kind) => {
		const enqueued = outboxEnqueueMap.get(kind) ?? 0;
		const retries = outboxRetryMap.get(kind) ?? 0;
		const rollbacks = outboxRollbackMap.get(kind) ?? 0;
		return {
			kind,
			enqueued,
			retries,
			rollbacks,
			rollbackRatePct: roundPct(rollbacks, enqueued),
			commitMs: outboxCommitMap.get(kind) ?? computeQuantileSummary('outbox_commit_ms', [], 0, 0, 0),
		};
	});

	const crashes = [...groupCounterByScope(cntRows, 'ui_crash').entries()]
		.map(([scope, count]) => {
			const idx = scope.lastIndexOf(':');
			return {
				scope,
				routeGroup: idx > 0 ? scope.slice(0, idx) : 'other',
				errorType: idx > 0 ? scope.slice(idx + 1) : 'Other',
				count,
			};
		})
		.sort((a, b) => b.count - a.count);

	return {
		actions,
		byRoute,
		outbox,
		crashes,
	};
}

export function buildNetworkBreakdown(
	histRows: readonly HistogramRowLike[],
	cntRows: readonly CounterRowLike[],
) {
	const latMap = groupHistogramByScope(histRows, 'api_latency_ms');
	const srvMap = groupHistogramByScope(histRows, 'api_server_ms');
	const netMap = groupHistogramByScope(histRows, 'api_network_ms');
	const byEndpoint = new Map<string, CounterTotals>();
	const totals = sumCounters(cntRows);
	for (const row of cntRows) {
		if (!row.metric.startsWith('api_')) continue;
		let current = byEndpoint.get(row.scope);
		if (!current) {
			current = {};
			byEndpoint.set(row.scope, current);
		}
		addCounter(current, row);
	}
	const endpointKeys = new Set([...latMap.keys(), ...srvMap.keys(), ...netMap.keys(), ...byEndpoint.keys()]);
	const apis = [...endpointKeys].map(endpoint => ({
		endpoint,
		...apiCounts(byEndpoint.get(endpoint) ?? {}, latMap.get(endpoint)?.count),
		latency: latMap.get(endpoint) ?? computeQuantileSummary('api_latency_ms', [], 0, 0, 0),
		serverMs: srvMap.get(endpoint) ?? computeQuantileSummary('api_server_ms', [], 0, 0, 0),
		networkMs: netMap.get(endpoint) ?? computeQuantileSummary('api_network_ms', [], 0, 0, 0),
	})).sort((a, b) => b.latency.p95 - a.latency.p95 || b.total - a.total);

	const timeline = {
		failures: totals.tl_sync_fail ?? 0,
		cacheFallbacks: totals.tl_cache_fallback ?? 0,
		manualRetryOk: totals.tl_retry_ok ?? 0,
		manualRetryFailed: totals.tl_retry_fail ?? 0,
		recovery: summarizeHistogramRows(histRows, 'tl_sync_recover_ms'),
	};
	const uploads = {
		ok: totals.upload_ok ?? 0, failed: totals.upload_fail ?? 0, stalled: totals.upload_stall ?? 0, cancelled: totals.upload_cancel ?? 0,
		networkErrors: totals.upload_network ?? 0, err4xx: totals.upload_4xx ?? 0, err5xx: totals.upload_5xx ?? 0,
		duration: summarizeHistogramRows(histRows, 'upload_duration_ms'),
	};

	const websocket = {
		initialAttempts: totals.ws_initial_attempt ?? 0,
		initialFailures: totals.ws_initial_fail ?? 0,
		initialRecovered: totals.ws_initial_recovered ?? 0,
		connect: summarizeHistogramRows(histRows, 'ws_connect_ms'),
		pongRtt: summarizeHistogramRows(histRows, 'ws_pong_rtt_ms'),
		resumeRecover: summarizeHistogramRows(histRows, 'ws_resume_recover_ms'),
		fgDisconnects: sumCounterRows(cntRows, 'ws_fg_disconnect'),
		probeTimeoutReconnects: sumCounterRows(cntRows, 'ws_probe_timeout_reconnect'),
	};

	const mediaLoadMap = groupHistogramByScope(histRows, 'media_load_ms');
	const mediaFailMap = groupCounterByScope(cntRows, 'media_fail');
	const mediaGroups = ['drive', 'proxy', 'emoji'] as const;
	const media = mediaGroups.map((group) => {
		const load = mediaLoadMap.get(group) ?? computeQuantileSummary('media_load_ms', [], 0, 0, 0);
		const fails = mediaFailMap.get(group) ?? 0;
		return {
			group,
			load,
			fails,
			failRatePct: roundPct(fails, load.count + fails),
		};
	});

	const httpCacheHitRatioX1000 = summarizeHistogramRows(histRows, 'http_cache_hit_ratio_x1000');

	const pwaOk = sumCounterRows(cntRows, 'pwa_handoff_ok');
	const pwaFail = sumCounterRows(cntRows, 'pwa_handoff_fail');
	const pwaHandoff = {
		duration: summarizeHistogramRows(histRows, 'pwa_handoff_ms'),
		okCount: pwaOk,
		failCount: pwaFail,
		successRatePct: roundPct(pwaOk, pwaOk + pwaFail),
	};

	return {
		apis,
		api: apiCounts(totals),
		origins: buildOriginBreakdown(histRows, cntRows),
		timeline,
		uploads,
		websocket,
		media,
		httpCacheHitRatioX1000,
		pwaHandoff,
	};
}

export const MAX_ACTIVE_VERSION_SUMMARIES = 6;

export interface OriginSliceSummary {
	originType: TelemetryOriginType;
	batches: number;
	pageStarts: number;
	bootTtfb: QuantileSummary;
	bootFirstNote: QuantileSummary;
	lcp: QuantileSummary;
	inp: QuantileSummary;
	apiLatency: QuantileSummary;
	apiServer: QuantileSummary;
	apiNetwork: QuantileSummary;
	apiTotal: number;
	apiFailed: number;
	apiTimeouts: number;
	apiErrorRatePct: number;
	apiRetrySampleCount: number;
	apiRetried: number;
	apiRetryRatePct: number | null;
	tlSyncFailCount: number;
}

export interface TelemetryOriginBreakdown {
	hasOriginData: boolean;
	unattributedApiTotal: number;
	unattributedLcpSamples: number;
	primary: OriginSliceSummary;
	mirror: OriginSliceSummary;
}

function buildOriginSlice(
	histRows: readonly HistogramRowLike[],
	cntRows: readonly CounterRowLike[],
	originType: TelemetryOriginType,
): OriginSliceSummary {
	const match = (r: { scope: string }) => r.scope === originType;
	const batches = sumCounterRows(cntRows, 'origin_batches', match);
	const pageStarts = sumCounterRows(cntRows, 'origin_page_starts', match);
	const apiTotal = sumCounterRows(cntRows, 'origin_api_total', match);
	const apiFailed = sumCounterRows(cntRows, 'origin_api_failed', match);
	const apiTimeouts = sumCounterRows(cntRows, 'origin_api_timeout', match);
	const apiRetrySampleCount = sumCounterRows(cntRows, 'origin_api_retry_obs', match);
	const apiRetried = Math.min(apiRetrySampleCount, sumCounterRows(cntRows, 'origin_api_retried', match));
	const tlSyncFailCount = sumCounterRows(cntRows, 'origin_tl_sync_fail', match);
	return {
		originType,
		batches,
		pageStarts,
		bootTtfb: summarizeHistogramRows(histRows, 'origin_boot_ttfb_ms', match),
		bootFirstNote: summarizeHistogramRows(histRows, 'origin_boot_first_note_ms', match),
		lcp: summarizeHistogramRows(histRows, 'origin_cwv_lcp_ms', match),
		inp: summarizeHistogramRows(histRows, 'origin_inp_ms', match),
		apiLatency: summarizeHistogramRows(histRows, 'origin_api_latency_ms', match),
		apiServer: summarizeHistogramRows(histRows, 'origin_api_server_ms', match),
		apiNetwork: summarizeHistogramRows(histRows, 'origin_api_network_ms', match),
		apiTotal,
		apiFailed,
		apiTimeouts,
		apiErrorRatePct: roundPct(apiFailed, apiTotal),
		apiRetrySampleCount,
		apiRetried,
		apiRetryRatePct: apiRetrySampleCount > 0 ? roundPct(apiRetried, apiRetrySampleCount) : null,
		tlSyncFailCount,
	};
}

function hasSliceData(slice: OriginSliceSummary): boolean {
	return slice.batches > 0
		|| slice.pageStarts > 0
		|| slice.apiTotal > 0
		|| slice.bootTtfb.count > 0
		|| slice.bootFirstNote.count > 0
		|| slice.lcp.count > 0
		|| slice.inp.count > 0
		|| slice.apiLatency.count > 0
		|| slice.apiServer.count > 0
		|| slice.apiNetwork.count > 0
		|| slice.tlSyncFailCount > 0;
}

export function buildOriginBreakdown(
	histRows: readonly HistogramRowLike[],
	cntRows: readonly CounterRowLike[],
): TelemetryOriginBreakdown {
	const primary = buildOriginSlice(histRows, cntRows, 'primary');
	const mirror = buildOriginSlice(histRows, cntRows, 'mirror');
	const overallTotals = sumCounters(cntRows, (r) => !r.metric.startsWith('origin_'));
	const overallApiTotal = apiCounts(overallTotals).total;
	const overallLcpCount = summarizeHistogramRows(histRows, 'cwv_lcp_ms').count;
	return {
		hasOriginData: hasSliceData(primary) || hasSliceData(mirror),
		unattributedApiTotal: Math.max(0, overallApiTotal - (primary.apiTotal + mirror.apiTotal)),
		unattributedLcpSamples: Math.max(0, overallLcpCount - (primary.lcp.count + mirror.lcp.count)),
		primary,
		mirror,
	};
}

export interface VersionOriginSnapshot {
	batches: number;
	lcpP75Ms: number | null;
	bootFirstNoteP75Ms: number | null;
	apiLatencyP95Ms: number | null;
	apiServerP95Ms: number | null;
	apiNetworkP95Ms: number | null;
	apiTotal: number;
	apiErrorRatePct: number;
}

export interface VersionSummaryItem {
	version: string;
	firstBucket: string | null;
	lastBucket: string | null;
	samples: {
		pageStarts: number;
		footprintPages: number;
		apiTotal: number;
		lcp: number;
		bootFirstNote: number;
		jsHeap: number;
		storageUsage: number;
	};
	lcp: QuantileSummary;
	bootFirstNote: QuantileSummary;
	apiLatency: QuantileSummary;
	apiServer: QuantileSummary;
	apiNetwork: QuantileSummary;
	inp: QuantileSummary;
	clsX1000: QuantileSummary;
	jsHeapMb: QuantileSummary;
	storageUsageMb: QuantileSummary;
	apiTotal: number;
	apiErrorRatePct: number;
	apiRetryRatePct: number | null;
	uiCrashCount: number;
	uiCrashRatePer100ApiPct: number | null;
	uiCrashRatePer100StartsPct: number | null;
	byOrigin: Record<TelemetryOriginType, VersionOriginSnapshot> | null;
}

function toVersionOriginSnapshot(slice: OriginSliceSummary): VersionOriginSnapshot {
	return {
		batches: slice.batches,
		lcpP75Ms: slice.lcp.count > 0 ? slice.lcp.p75 : null,
		bootFirstNoteP75Ms: slice.bootFirstNote.count > 0 ? slice.bootFirstNote.p75 : null,
		apiLatencyP95Ms: slice.apiLatency.count > 0 ? slice.apiLatency.p95 : null,
		apiServerP95Ms: slice.apiServer.count > 0 ? slice.apiServer.p95 : null,
		apiNetworkP95Ms: slice.apiNetwork.count > 0 ? slice.apiNetwork.p95 : null,
		apiTotal: slice.apiTotal,
		apiErrorRatePct: slice.apiErrorRatePct,
	};
}

export function buildVersionSummaries(
	histRows: readonly HistogramRowLike[],
	cntRows: readonly CounterRowLike[],
	opts: {
		currentVersion?: string | null;
		previousVersion?: string | null;
		limit?: number;
	} = {},
): VersionSummaryItem[] {
	const limit = Math.max(1, opts.limit ?? MAX_ACTIVE_VERSION_SUMMARIES);
	const ordered = extractOrderedVersions(histRows, cntRows, opts.currentVersion ?? undefined);
	if (ordered.length === 0) return [];

	const histByVer = new Map<string, HistogramRowLike[]>();
	for (const r of histRows) {
		if (!r.version || r.version === 'other') continue;
		const list = histByVer.get(r.version);
		if (list) list.push(r);
		else histByVer.set(r.version, [r]);
	}
	const cntByVer = new Map<string, CounterRowLike[]>();
	for (const r of cntRows) {
		if (!r.version || r.version === 'other') continue;
		const list = cntByVer.get(r.version);
		if (list) list.push(r);
		else cntByVer.set(r.version, [r]);
	}

	const orderIndex = new Map(ordered.map((v, i) => [v, i]));
	let selectedVersions = ordered;
	if (ordered.length > limit) {
		const picked = new Set<string>();
		for (const pinned of [opts.currentVersion, opts.previousVersion]) {
			if (pinned && orderIndex.has(pinned) && picked.size < limit) {
				picked.add(pinned);
			}
		}
		const scored = ordered
			.filter((v) => !picked.has(v))
			.map((v) => {
				const vHist = histByVer.get(v) ?? [];
				const vCnt = cntByVer.get(v) ?? [];
				const headline = buildHealthHeadline(vHist, vCnt);
				let histSampleTotal = 0;
				for (const r of vHist) {
					if (!r.metric.startsWith('origin_')) histSampleTotal += r.sampleCount;
				}
				let counterEventTotal = 0;
				for (const r of vCnt) {
					if (!r.metric.startsWith('origin_')) counterEventTotal += r.totalCount;
				}
				const score = headline.apiTotal
					+ headline.lcp.count
					+ headline.bootFirstNote.count
					+ headline.jsHeapMb.count
					+ histSampleTotal
					+ counterEventTotal;
				return { version: v, score, idx: orderIndex.get(v) ?? Number.MAX_SAFE_INTEGER };
			})
			.sort((a, b) => b.score - a.score || a.idx - b.idx);
		for (const item of scored) {
			if (picked.size >= limit) break;
			picked.add(item.version);
		}
		selectedVersions = ordered.filter((v) => picked.has(v));
	}

	return selectedVersions.map((version) => {
		const vHist = histByVer.get(version) ?? [];
		const vCnt = cntByVer.get(version) ?? [];
		const headline = buildHealthHeadline(vHist, vCnt);
		const totals = sumCounters(vCnt, (r) => !r.metric.startsWith('origin_'));
		const pageStarts = totals.env_os ?? 0;
		const footprintPages = totals.perf_sampled ?? 0;
		let minTime = Number.POSITIVE_INFINITY;
		let maxTime = Number.NEGATIVE_INFINITY;
		for (const r of vHist) {
			const t = r.bucketHour.getTime();
			if (t < minTime) minTime = t;
			if (t > maxTime) maxTime = t;
		}
		for (const r of vCnt) {
			const t = r.bucketHour.getTime();
			if (t < minTime) minTime = t;
			if (t > maxTime) maxTime = t;
		}
		const origins = buildOriginBreakdown(vHist, vCnt);
		const byOrigin = origins.hasOriginData
			? Object.fromEntries(TELEMETRY_ORIGIN_TYPES.map((originType) => [
				originType,
				toVersionOriginSnapshot(origins[originType]),
			])) as Record<TelemetryOriginType, VersionOriginSnapshot>
			: null;

		return {
			version,
			firstBucket: Number.isFinite(minTime) ? new Date(minTime).toISOString() : null,
			lastBucket: Number.isFinite(maxTime) ? new Date(maxTime).toISOString() : null,
			samples: {
				pageStarts,
				footprintPages,
				apiTotal: headline.apiTotal,
				lcp: headline.lcp.count,
				bootFirstNote: headline.bootFirstNote.count,
				jsHeap: headline.jsHeapMb.count,
				storageUsage: headline.storageUsageMb.count,
			},
			lcp: headline.lcp,
			bootFirstNote: headline.bootFirstNote,
			apiLatency: headline.apiLatency,
			apiServer: headline.apiServer,
			apiNetwork: headline.apiNetwork,
			inp: headline.inp,
			clsX1000: headline.clsX1000,
			jsHeapMb: headline.jsHeapMb,
			storageUsageMb: headline.storageUsageMb,
			apiTotal: headline.apiTotal,
			apiErrorRatePct: headline.apiErrorRatePct,
			apiRetryRatePct: headline.apiRetryRatePct,
			uiCrashCount: headline.uiCrashCount,
			uiCrashRatePer100ApiPct: headline.apiTotal > 0 ? roundPct(headline.uiCrashCount, headline.apiTotal) : null,
			uiCrashRatePer100StartsPct: pageStarts > 0 ? roundPct(headline.uiCrashCount, pageStarts) : null,
			byOrigin,
		};
	});
}

export function buildEnvironmentMatrix(
	histRows: readonly HistogramRowLike[],
	cntRows: readonly CounterRowLike[],
) {
	const key = (row: { platform: string; netClass: string }) => `${row.platform}|${row.netClass}`;
	const hist = Map.groupBy(histRows, key);
	const cnt = Map.groupBy(cntRows, key);
	return [...new Set([...hist.keys(), ...cnt.keys()])].map(pair => {
		const [platform, netClass] = pair.split('|');
		const rows = hist.get(pair) ?? [];
		const totals = sumCounters(cnt.get(pair) ?? []);
		return {
			platform,
			netClass,
			bootFirstNote: summarizeHistogramRows(rows, 'boot_first_note_ms'),
			inp: summarizeHistogramRows(rows, 'inp_ms'),
			scrollJankRatioX1000: summarizeHistogramRows(rows, 'scroll_jank_ratio_x1000'),
			apiLatency: summarizeHistogramRows(rows, 'api_latency_ms'),
			apiTotal: (totals.api_total ?? 0) + (totals.api_retry_observed ?? 0),
			uiCrashes: totals.ui_crash ?? 0,
		};
	}).sort((a, b) => (b.apiTotal + b.inp.count) - (a.apiTotal + a.inp.count));
}

export interface TelemetryAnomaly {
	severity: 'high' | 'medium';
	type: 'budget_exceeded' | 'version_regression' | 'crash_spike';
	metric: string;
	scope: string;
	detail: string;
	currentValue: number;
	referenceValue: number;
	sampleCount: number;
}

export function detectAnomalies(
	headline: TelemetryHealthHeadline,
	versionDiff: readonly VersionDiffItem[],
	network: ReturnType<typeof buildNetworkBreakdown>,
	interaction: ReturnType<typeof buildInteractionBreakdown>,
	bootAndCache?: { bootHangCount: number; tlSnapshotErrCount: number },
): TelemetryAnomaly[] {
	const out: TelemetryAnomaly[] = [];

	if (!headline.bootFirstNote.lowConfidence && headline.bootFirstNote.p75 > TELEMETRY_BUDGETS.boot_first_note_ms_p75) {
		out.push({
			severity: 'high',
			type: 'budget_exceeded',
			metric: 'boot_first_note_ms',
			scope: 'global',
			detail: `Boot First Note P75 (${headline.bootFirstNote.p75}ms) exceeds budget (${TELEMETRY_BUDGETS.boot_first_note_ms_p75}ms)`,
			currentValue: headline.bootFirstNote.p75,
			referenceValue: TELEMETRY_BUDGETS.boot_first_note_ms_p75,
			sampleCount: headline.bootFirstNote.count,
		});
	}
	if (!headline.inp.lowConfidence && headline.inp.p75 > TELEMETRY_BUDGETS.inp_ms_p75) {
		out.push({
			severity: 'high',
			type: 'budget_exceeded',
			metric: 'inp_ms',
			scope: 'global',
			detail: `INP P75 (${headline.inp.p75}ms) exceeds good threshold (${TELEMETRY_BUDGETS.inp_ms_p75}ms)`,
			currentValue: headline.inp.p75,
			referenceValue: TELEMETRY_BUDGETS.inp_ms_p75,
			sampleCount: headline.inp.count,
		});
	}
	if (!headline.apiLatency.lowConfidence && headline.apiLatency.p95 > TELEMETRY_BUDGETS.api_latency_ms_p95) {
		out.push({
			severity: 'medium',
			type: 'budget_exceeded',
			metric: 'api_latency_ms',
			scope: 'global',
			detail: `API latency P95 (${headline.apiLatency.p95}ms) exceeds budget (${TELEMETRY_BUDGETS.api_latency_ms_p95}ms)`,
			currentValue: headline.apiLatency.p95,
			referenceValue: TELEMETRY_BUDGETS.api_latency_ms_p95,
			sampleCount: headline.apiLatency.count,
		});
	}

	for (const diff of versionDiff) {
		if (!diff.regressed) continue;
		const suffix = diff.unit === 'mb' ? 'MB' : diff.unit === 'ms' ? 'ms' : diff.unit === 'pct' ? '%' : '';
		const statLabel = diff.unit === 'mb' ? ` (${diff.stat.toUpperCase()})` : '';
		out.push({
			severity: 'high',
			type: 'version_regression',
			metric: diff.metric,
			scope: 'release_diff',
			detail: `${diff.label}${statLabel} regressed from ${diff.previous}${suffix} to ${diff.current}${suffix} (${diff.deltaPct != null ? `+${diff.deltaPct}%` : 'new'})`,
			currentValue: diff.current,
			referenceValue: diff.previous,
			sampleCount: diff.currentSamples,
		});
	}

	for (const api of network.apis) {
		if (api.total >= LOW_CONFIDENCE_SAMPLE_THRESHOLD && api.failureRatePct > TELEMETRY_BUDGETS.api_error_rate_pct) {
			out.push({
				severity: 'high', type: 'budget_exceeded', metric: 'api_error_rate', scope: api.endpoint,
				detail: api.endpoint + ' failed ' + api.failed + '/' + api.total + ' requests',
				currentValue: api.failureRatePct, referenceValue: TELEMETRY_BUDGETS.api_error_rate_pct, sampleCount: api.total,
			});
		}
		if (api.retryRatePct !== null && api.retrySampleCount >= LOW_CONFIDENCE_SAMPLE_THRESHOLD && api.retryRatePct > TELEMETRY_BUDGETS.api_retry_rate_pct) {
			out.push({
				severity: 'medium', type: 'budget_exceeded', metric: 'api_retry_rate', scope: api.endpoint,
				detail: api.endpoint + ' retried ' + api.retried + '/' + api.retrySampleCount + ' requests, recovered ' + api.recovered,
				currentValue: api.retryRatePct, referenceValue: TELEMETRY_BUDGETS.api_retry_rate_pct, sampleCount: api.retrySampleCount,
			});
		}
		if (!api.latency.lowConfidence && api.latency.p95 > TELEMETRY_BUDGETS.api_latency_ms_p95 * 1.5) {
			out.push({
				severity: 'medium',
				type: 'budget_exceeded',
				metric: 'api_latency_ms',
				scope: api.endpoint,
				detail: `Endpoint ${api.endpoint} P95=${api.latency.p95}ms (server P95=${api.serverMs.p95}ms, network P95=${api.networkMs.p95}ms)`,
				currentValue: api.latency.p95,
				referenceValue: TELEMETRY_BUDGETS.api_latency_ms_p95,
				sampleCount: api.latency.count,
			});
		}
	}

	for (const action of interaction.actions) {
		if (!action.summary.lowConfidence && action.summary.p75 > TELEMETRY_BUDGETS.inp_ms_p75) {
			out.push({
				severity: 'medium',
				type: 'budget_exceeded',
				metric: 'action_inp_ms',
				scope: action.action,
				detail: `Action ${action.action} INP P75=${action.summary.p75}ms`,
				currentValue: action.summary.p75,
				referenceValue: TELEMETRY_BUDGETS.inp_ms_p75,
				sampleCount: action.summary.count,
			});
		}
	}

	for (const crash of interaction.crashes.slice(0, 5)) {
		if (crash.count >= 5) {
			out.push({
				severity: 'high',
				type: 'crash_spike',
				metric: 'ui_crash',
				scope: crash.scope,
				detail: `${crash.scope} occurred ${crash.count} times`,
				currentValue: crash.count,
				referenceValue: 0,
				sampleCount: crash.count,
			});
		}
	}

	if (bootAndCache && bootAndCache.bootHangCount >= 3) {
		out.push({
			severity: 'high',
			type: 'crash_spike',
			metric: 'boot_hang',
			scope: 'global',
			detail: `Pre-mount boot hang (>15s) occurred ${bootAndCache.bootHangCount} times`,
			currentValue: bootAndCache.bootHangCount,
			referenceValue: 0,
			sampleCount: bootAndCache.bootHangCount,
		});
	}

	if (bootAndCache && bootAndCache.tlSnapshotErrCount >= 5) {
		out.push({
			severity: 'medium',
			type: 'crash_spike',
			metric: 'tl_snapshot_err',
			scope: 'global',
			detail: `Timeline snapshot errors occurred ${bootAndCache.tlSnapshotErrCount} times`,
			currentValue: bootAndCache.tlSnapshotErrCount,
			referenceValue: 0,
			sampleCount: bootAndCache.tlSnapshotErrCount,
		});
	}

	return out;
}

export function buildHardwareProfile(cntRows: readonly CounterRowLike[]) {
	const toList = (metric: CounterMetricName) =>
		[...groupCounterByScope(cntRows, metric).entries()]
			.map(([key, count]) => ({ key, count }))
			.sort((a, b) => b.count - a.count);

	return {
		os: toList('env_os'),
		browser: toList('env_browser'),
		cpuTier: toList('env_cpu_tier'),
		memTier: toList('env_mem_tier'),
	};
}

export function buildClientComparison(
	histRows: readonly HistogramRowLike[],
	cntRows: readonly CounterRowLike[],
): Record<TelemetryClient, TelemetryHealthHeadline> {
	const hist = Map.groupBy(histRows, (r) => r.client);
	const cnt = Map.groupBy(cntRows, (r) => r.client);
	return Object.fromEntries(TELEMETRY_CLIENTS.map(client => [
		client, buildHealthHeadline(hist.get(client) ?? [], cnt.get(client) ?? []),
	])) as Record<TelemetryClient, TelemetryHealthHeadline>;
}

export function buildAiExportBundle(params: {
	filters: TelemetryQueryFilters;
	from: Date;
	to: Date;
	currentVersion: string | null;
	previousVersion: string | null;
	histRows: readonly HistogramRowLike[];
	cntRows: readonly CounterRowLike[];
	allVersionHistRows?: readonly HistogramRowLike[];
	allVersionCntRows?: readonly CounterRowLike[];
	serverErrors?: ServerErrorSummary;
	crashFingerprints?: FrontendErrorSummary;
}) {
	const headline = buildHealthHeadline(params.histRows, params.cntRows);
	const overviewByClient = buildClientComparison(params.histRows, params.cntRows);
	const versionDiff = buildVersionDiff(
		params.allVersionHistRows ?? params.histRows,
		params.allVersionCntRows ?? params.cntRows,
		params.currentVersion,
		params.previousVersion,
	);
	const versionSummaries = buildVersionSummaries(
		params.allVersionHistRows ?? params.histRows,
		params.allVersionCntRows ?? params.cntRows,
		{ currentVersion: params.currentVersion, previousVersion: params.previousVersion },
	);
	const originBreakdown = buildOriginBreakdown(params.histRows, params.cntRows);
	const performance = buildPerformanceBreakdown(params.histRows, params.cntRows);
	const interaction = buildInteractionBreakdown(params.histRows, params.cntRows);
	const network = buildNetworkBreakdown(params.histRows, params.cntRows);
	const hardwareProfile = buildHardwareProfile(params.cntRows);
	const environmentMatrix = buildEnvironmentMatrix(params.histRows, params.cntRows);
	const anomalies = detectAnomalies(headline, versionDiff, network, interaction, performance.bootAndCache);
	if (params.serverErrors) {
		for (const item of params.serverErrors.items.slice(0, 5)) {
			if (item.level === 'fatal' || item.count >= 10) {
				anomalies.push({
					severity: item.level === 'fatal' || item.count >= 50 ? 'high' : 'medium',
					type: 'crash_spike',
					metric: 'server_error',
					scope: `${item.logger}:${item.errorType}`,
					detail: `[${item.level}] ${item.logger} ${item.errorType} (${item.count}x)`,
					currentValue: item.count,
					referenceValue: 0,
					sampleCount: item.count,
				});
			}
		}
	}

	return {
		schemaVersion: 2,
		exportedAt: new Date().toISOString(),
		window: {
			range: params.filters.range,
			from: params.from.toISOString(),
			to: params.to.toISOString(),
		},
		filters: {
			client: params.filters.client ?? 'all',
			platform: params.filters.platform ?? 'all',
			netClass: params.filters.netClass ?? 'all',
			version: params.filters.version ?? 'all',
		},
		versions: {
			current: params.currentVersion,
			previous: params.previousVersion,
		},
		budgets: TELEMETRY_BUDGETS,
		anomalies: anomalies.sort((a, b) => Number(b.severity === 'high') - Number(a.severity === 'high') || b.sampleCount - a.sampleCount),
		headline,
		overviewByClient,
		versionDiff,
		versionSummaries,
		originBreakdown,
		breakdowns: {
			bootStages: performance.bootStages,
			webVitals: performance.webVitals,
			routes: performance.routes,
			clsRegions: performance.clsRegions,
			chunks: performance.chunks,
			bootAndCache: performance.bootAndCache,
			interactions: interaction.actions,
			interactionByRoute: interaction.byRoute,
			outbox: interaction.outbox,
			crashes: interaction.crashes,
			crashFingerprints: params.crashFingerprints,
			apis: network.apis,
			api: network.api,
			origins: network.origins,
			timeline: network.timeline,
			uploads: network.uploads,
			websocket: network.websocket,
			media: network.media,
			httpCacheHitRatioX1000: network.httpCacheHitRatioX1000,
			pwaHandoff: network.pwaHandoff,
			hardwareProfile,
			serverErrors: params.serverErrors,
		},
		environmentMatrix,
	};
}

export { TELEMETRY_CLIENTS };
