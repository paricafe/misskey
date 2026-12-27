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
	normalizeTelemetryClient,
	TELEMETRY_BUDGETS,
	TELEMETRY_CLIENTS,
	TELEMETRY_MOBILE_CLIENTS,
	TELEMETRY_PC_CLIENTS,
	type CounterMetricName,
	type HistogramMetricName,
	type QuantileSummary,
	type TelemetryClient,
	type TelemetryNetClass,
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
	apiRetryRatePct: number;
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
	const apiTotal = sumCounterRows(cntRows, 'api_total', predicate);
	const apiFailedExplicit = sumCounterRows(cntRows, 'api_failed', predicate);
	const apiFailedFallback = Math.min(
		apiTotal,
		sumCounterRows(cntRows, 'api_err_5xx', predicate)
		+ sumCounterRows(cntRows, 'api_timeout', predicate)
		+ sumCounterRows(cntRows, 'api_invalid_json', predicate),
	);
	const apiErr = apiFailedExplicit > 0 ? Math.min(apiTotal, apiFailedExplicit) : apiFailedFallback;
	const apiRetry = sumCounterRows(cntRows, 'api_retry', predicate);
	const apiTimeout = sumCounterRows(cntRows, 'api_timeout', predicate);
	const apiDedup = sumCounterRows(cntRows, 'api_dedup_saved', predicate);

	return {
		bootFirstNote: summarizeHistogramRows(histRows, 'boot_first_note_ms', predicate),
		lcp: summarizeHistogramRows(histRows, 'cwv_lcp_ms', predicate),
		clsX1000: summarizeHistogramRows(histRows, 'cwv_cls_x1000', predicate),
		navSwitch: summarizeHistogramRows(histRows, 'nav_switch_ms', predicate),
		inp: summarizeHistogramRows(histRows, 'inp_ms', predicate),
		apiLatency: summarizeHistogramRows(histRows, 'api_latency_ms', predicate),
		apiServer: summarizeHistogramRows(histRows, 'api_server_ms', predicate),
		apiNetwork: summarizeHistogramRows(histRows, 'api_network_ms', predicate),
		apiTotal,
		apiErrorRatePct: roundPct(apiErr, apiTotal),
		apiRetryRatePct: roundPct(apiRetry, apiTotal),
		apiTimeoutRatePct: roundPct(apiTimeout, apiTotal),
		apiDedupSavedRatePct: roundPct(apiDedup, apiTotal + apiDedup),
		wsFgDisconnects: sumCounterRows(cntRows, 'ws_fg_disconnect', predicate),
		wsProbeReconnects: sumCounterRows(cntRows, 'ws_probe_timeout_reconnect', predicate),
		chunkFailCount: sumCounterRows(cntRows, 'chunk_fail', predicate),
		uiCrashCount: sumCounterRows(cntRows, 'ui_crash', predicate),
		outboxRollbackCount: sumCounterRows(cntRows, 'outbox_rollback', predicate),
		jsHeapMb: summarizeHistogramRows(histRows, 'js_heap_mb', predicate),
		storageUsageMb: summarizeHistogramRows(histRows, 'storage_usage_mb', predicate),
	};
}

export interface VersionDiffItem {
	metric: string;
	label: string;
	unit: 'ms' | 'x1000' | 'pct' | 'count';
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

	const latencyItems: Array<{
		metric: string;
		label: string;
		unit: 'ms' | 'x1000';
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
	];

	const items: VersionDiffItem[] = latencyItems.map((entry) => {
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
		{ metric: 'api_retry_rate', label: 'API Retry Rate', prevVal: prev.apiRetryRatePct, currVal: curr.apiRetryRatePct, prevSamples: prev.apiTotal, currSamples: curr.apiTotal },
	];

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

	const bootAndCache = {
		bootHangCount: sumCounterRows(cntRows, 'boot_hang'),
		bootGateTimeoutCount: sumCounterRows(cntRows, 'boot_gate_timeout'),
		preloadRecoveryCount: sumCounterRows(cntRows, 'preload_recovery'),
		swShellHitCount: sumCounterRows(cntRows, 'sw_shell_hit'),
		swShellSkewEvictCount: sumCounterRows(cntRows, 'sw_shell_skew_evict'),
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
		.sort((a, b) => b.count - a.count)
		.slice(0, 30);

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
	const totalMap = groupCounterByScope(cntRows, 'api_total');
	const failedMap = groupCounterByScope(cntRows, 'api_failed');
	const retryMap = groupCounterByScope(cntRows, 'api_retry');
	const timeoutMap = groupCounterByScope(cntRows, 'api_timeout');
	const err4xxMap = groupCounterByScope(cntRows, 'api_err_4xx');
	const err5xxMap = groupCounterByScope(cntRows, 'api_err_5xx');
	const invalidJsonMap = groupCounterByScope(cntRows, 'api_invalid_json');
	const dedupMap = groupCounterByScope(cntRows, 'api_dedup_saved');

	const endpointKeys = new Set<string>([
		...latMap.keys(),
		...totalMap.keys(),
		...failedMap.keys(),
		...retryMap.keys(),
		...timeoutMap.keys(),
		...err5xxMap.keys(),
	]);

	const apis = [...endpointKeys].map((endpoint) => {
		const total = totalMap.get(endpoint) ?? latMap.get(endpoint)?.count ?? 0;
		const retries = retryMap.get(endpoint) ?? 0;
		const timeouts = timeoutMap.get(endpoint) ?? 0;
		const err4xx = err4xxMap.get(endpoint) ?? 0;
		const err5xx = err5xxMap.get(endpoint) ?? 0;
		const invalidJson = invalidJsonMap.get(endpoint) ?? 0;
		const dedupSaved = dedupMap.get(endpoint) ?? 0;
		const explicitFailed = failedMap.get(endpoint) ?? 0;
		const failedCount = explicitFailed > 0
			? Math.min(total, explicitFailed)
			: Math.min(total, err5xx + timeouts + invalidJson);
		return {
			endpoint,
			total,
			latency: latMap.get(endpoint) ?? computeQuantileSummary('api_latency_ms', [], 0, 0, 0),
			serverMs: srvMap.get(endpoint) ?? computeQuantileSummary('api_server_ms', [], 0, 0, 0),
			networkMs: netMap.get(endpoint) ?? computeQuantileSummary('api_network_ms', [], 0, 0, 0),
			retries,
			timeouts,
			err4xx,
			err5xx,
			invalidJson,
			dedupSaved,
			failureRatePct: roundPct(failedCount, total),
			retryRatePct: roundPct(retries, total),
			dedupRatePct: roundPct(dedupSaved, total + dedupSaved),
		};
	}).sort((a, b) => b.latency.p95 - a.latency.p95 || b.total - a.total);

	const websocket = {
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
		websocket,
		media,
		httpCacheHitRatioX1000,
		pwaHandoff,
	};
}

export function buildEnvironmentMatrix(
	histRows: readonly HistogramRowLike[],
	cntRows: readonly CounterRowLike[],
) {
	const pairKeys = new Set<string>();
	for (const r of histRows) pairKeys.add(`${r.platform}|${r.netClass}`);
	for (const r of cntRows) pairKeys.add(`${r.platform}|${r.netClass}`);

	return [...pairKeys].map((key) => {
		const [platform, netClass] = key.split('|');
		const pred = (r: { platform: string; netClass: string }) => r.platform === platform && r.netClass === netClass;
		return {
			platform,
			netClass,
			bootFirstNote: summarizeHistogramRows(histRows, 'boot_first_note_ms', pred),
			inp: summarizeHistogramRows(histRows, 'inp_ms', pred),
			scrollJankRatioX1000: summarizeHistogramRows(histRows, 'scroll_jank_ratio_x1000', pred),
			apiLatency: summarizeHistogramRows(histRows, 'api_latency_ms', pred),
			apiTotal: sumCounterRows(cntRows, 'api_total', pred),
			uiCrashes: sumCounterRows(cntRows, 'ui_crash', pred),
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
		out.push({
			severity: 'high',
			type: 'version_regression',
			metric: diff.metric,
			scope: 'release_diff',
			detail: `${diff.label} regressed from ${diff.previous} to ${diff.current} (${diff.deltaPct != null ? `+${diff.deltaPct}%` : 'new'})`,
			currentValue: diff.current,
			referenceValue: diff.previous,
			sampleCount: diff.currentSamples,
		});
	}

	for (const api of network.apis.slice(0, 10)) {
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

	return out.slice(0, 30);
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
	const matchesClient = (target: TelemetryClient) => (r: { client: string; platform: string }) =>
		(normalizeTelemetryClient(r.client, r.platform) ?? r.client) === target;
	return {
		'pakki-web-pc': buildHealthHeadline(histRows, cntRows, matchesClient('pakki-web-pc')),
		'pakki-web-mobile': buildHealthHeadline(histRows, cntRows, matchesClient('pakki-web-mobile')),
		'pakki-pwa-pc': buildHealthHeadline(histRows, cntRows, matchesClient('pakki-pwa-pc')),
		'pakki-pwa-mobile': buildHealthHeadline(histRows, cntRows, matchesClient('pakki-pwa-mobile')),
		'classic-web-pc': buildHealthHeadline(histRows, cntRows, matchesClient('classic-web-pc')),
		'classic-web-mobile': buildHealthHeadline(histRows, cntRows, matchesClient('classic-web-mobile')),
		'classic-pwa-pc': buildHealthHeadline(histRows, cntRows, matchesClient('classic-pwa-pc')),
		'classic-pwa-mobile': buildHealthHeadline(histRows, cntRows, matchesClient('classic-pwa-mobile')),
	};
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
	const performance = buildPerformanceBreakdown(params.histRows, params.cntRows);
	const interaction = buildInteractionBreakdown(params.histRows, params.cntRows);
	const network = buildNetworkBreakdown(params.histRows, params.cntRows);
	const hardwareProfile = buildHardwareProfile(params.cntRows);
	const environmentMatrix = buildEnvironmentMatrix(params.histRows, params.cntRows).slice(0, 30);
	const anomalies = detectAnomalies(headline, versionDiff, network, interaction, performance.bootAndCache);
	if (params.serverErrors) {
		for (const item of params.serverErrors.items.slice(0, 5)) {
			if (item.level === 'fatal' || item.count >= 10) {
				anomalies.push({
					severity: item.level === 'fatal' || item.count >= 50 ? 'high' : 'medium',
					type: 'crash_spike',
					metric: 'server_error',
					scope: `${item.logger}:${item.errorType}`,
					detail: `[${item.level}] ${item.logger} ${item.errorType}: ${item.sampleMessage} (${item.count}x)`,
					currentValue: item.count,
					referenceValue: 0,
					sampleCount: item.count,
				});
			}
		}
	}

	return {
		schemaVersion: 1,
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
		anomalies: anomalies.slice(0, 35),
		headline,
		overviewByClient,
		versionDiff,
		breakdowns: {
			bootStages: performance.bootStages,
			webVitals: performance.webVitals,
			routes: performance.routes.slice(0, 30),
			clsRegions: performance.clsRegions.slice(0, 10),
			chunks: performance.chunks,
			bootAndCache: performance.bootAndCache,
			interactions: interaction.actions,
			interactionByRoute: interaction.byRoute.slice(0, 30),
			outbox: interaction.outbox,
			crashes: interaction.crashes.slice(0, 30),
			...(params.crashFingerprints ? {
				crashFingerprints: {
					...params.crashFingerprints,
					items: params.crashFingerprints.items.slice(0, 20),
				},
			} : {}),
			apis: network.apis.slice(0, 30),
			websocket: network.websocket,
			media: network.media,
			httpCacheHitRatioX1000: network.httpCacheHitRatioX1000,
			pwaHandoff: network.pwaHandoff,
			hardwareProfile,
			...(params.serverErrors ? {
				serverErrors: {
					...params.serverErrors,
					items: params.serverErrors.items.slice(0, 20),
				},
			} : {}),
		},
		environmentMatrix,
	};
}

export { TELEMETRY_CLIENTS };
