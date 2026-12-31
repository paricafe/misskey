/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { fmtRate, runtimeRows } from './diagnostic-display.js';
import type { ApiReliability, FlowDiagnostics, RuntimeDiagnostics } from './diagnostic-display.js';

type QuantileLike = {
	count?: number;
	avg?: number;
	p50?: number;
	p75?: number;
	p95?: number;
	p99?: number;
	max?: number;
	lowConfidence?: boolean;
};

type ExportBundleLike = {
	exportedAt?: string;
	schemaVersion?: number;
	coverage?: {
		serverVersion: string;
		sampleRateAtExport: number;
		sampledPageStarts: number;
		footprintPages: number;
		lowConfidenceBelow: number;
		ingest?: { accepted: number; rejected: number; total: number } | null;
		missingOrPartial: string[];
		trendBucketHours: number;
	};
	omitted?: Record<string, number>;
	interpretation?: Record<string, string>;
	runtime?: RuntimeDiagnostics | null;
	clientDiagnostics?: Record<string, { api: { total: number; failed: number; retryRatePct: number | null; retried: number; recovered: number }; apiP95Ms: number | null; counters: Record<string, number> }>;
	clientTrend?: Array<{ bucket: string; api: { total: number; failed: number }; apiP95Ms: number | null; lcpP75Ms: number | null; inpP75Ms: number | null }>;
	['window']?: { range?: string; from?: string; to?: string };
	filters?: { client?: string; platform?: string; netClass?: string; version?: string };
	versions?: { current?: string | null; previous?: string | null };
	anomalies?: Array<{ severity?: string; type?: string; metric?: string; scope?: string; detail?: string; sampleCount?: number }>;
	headline?: {
		bootFirstNote?: QuantileLike;
		lcp?: QuantileLike;
		clsX1000?: QuantileLike;
		navSwitch?: QuantileLike;
		inp?: QuantileLike;
		apiLatency?: QuantileLike;
		apiServer?: QuantileLike;
		apiNetwork?: QuantileLike;
		apiTotal?: number;
		apiErrorRatePct?: number;
		apiRetryRatePct?: number | null;
		apiRetrySampleCount?: number;
		wsFgDisconnects?: number;
		uiCrashCount?: number;
		chunkFailCount?: number;
		outboxRollbackCount?: number;
		jsHeapMb?: QuantileLike;
		storageUsageMb?: QuantileLike;
	};
	versionDiff?: Array<{
		label?: string;
		unit?: string;
		stat?: string;
		previous?: number;
		current?: number;
		deltaPct?: number | null;
		lowConfidence?: boolean;
		regressed?: boolean;
	}>;
	versionSummaries?: Array<{
		version?: string;
		samples?: {
			pageStarts?: number;
			footprintPages?: number;
			apiTotal?: number;
			lcp?: number;
			bootFirstNote?: number;
			jsHeap?: number;
			storageUsage?: number;
		};
		lcp?: QuantileLike;
		bootFirstNote?: QuantileLike;
		apiLatency?: QuantileLike;
		apiServer?: QuantileLike;
		apiNetwork?: QuantileLike;
		jsHeapMb?: QuantileLike;
		storageUsageMb?: QuantileLike;
		apiTotal?: number;
		apiErrorRatePct?: number;
		uiCrashCount?: number;
		uiCrashRatePer100ApiPct?: number | null;
		uiCrashRatePer100StartsPct?: number | null;
	}>;
	originBreakdown?: {
		hasOriginData?: boolean;
		unattributedApiTotal?: number;
		unattributedLcpSamples?: number;
		primary?: {
			batches?: number;
			pageStarts?: number;
			bootTtfb?: QuantileLike;
			bootFirstNote?: QuantileLike;
			lcp?: QuantileLike;
			inp?: QuantileLike;
			apiLatency?: QuantileLike;
			apiServer?: QuantileLike;
			apiNetwork?: QuantileLike;
			apiTotal?: number;
			apiErrorRatePct?: number;
			apiRetryRatePct?: number | null;
		};
		mirror?: {
			batches?: number;
			pageStarts?: number;
			bootTtfb?: QuantileLike;
			bootFirstNote?: QuantileLike;
			lcp?: QuantileLike;
			inp?: QuantileLike;
			apiLatency?: QuantileLike;
			apiServer?: QuantileLike;
			apiNetwork?: QuantileLike;
			apiTotal?: number;
			apiErrorRatePct?: number;
			apiRetryRatePct?: number | null;
		};
	};
	breakdowns?: FlowDiagnostics & {
		routes?: Array<{ routeGroup?: string; navSwitch?: QuantileLike; lcp?: QuantileLike; scrollRestoreAborted?: number }>;
		clsRegions?: Array<{ region?: string; summary?: QuantileLike }>;
		chunks?: { load?: QuantileLike; retryCount?: number; failCount?: number; preloadRecoveryCount?: number };
		bootAndCache?: {
			bootHangCount?: number;
			bootGateTimeoutCount?: number;
			preloadRecoveryCount?: number;
			swShellHitCount?: number;
			swShellSkewEvictCount?: number;
			swBootPrefetchHitCount?: number;
			swBootPrefetchMissCount?: number;
			swBootPrefetchFailCount?: number;
			swBootPrefetchTotalCount?: number;
			swBootPrefetchHitRatePct?: number | null;
			tlSnapshotHitCount?: number;
			tlSnapshotErrCount?: number;
		};
		interactions?: Array<{ action?: string; summary?: QuantileLike }>;
		apis?: Array<Partial<ApiReliability> & { endpoint?: string; total?: number; latency?: QuantileLike; serverMs?: QuantileLike; networkMs?: QuantileLike; failureRatePct?: number; retries?: number }>;
		crashes?: Array<{ scope?: string; count?: number }>;
		crashFingerprints?: {
			totalCount?: number;
			uniqueFingerprints?: number;
			retentionDays?: number;
			items?: Array<{
				fingerprint?: string;
				clientFamily?: string;
				client?: string;
				platform?: string;
				route?: string;
				errorType?: string;
				sampleMessage?: string;
				topFrame?: string;
				stack?: string;
				count?: number;
				lastSeen?: string;
				lastVersion?: string;
			}>;
		};
		hardwareProfile?: {
			os?: Array<{ key?: string; count?: number }>;
			browser?: Array<{ key?: string; count?: number }>;
			cpuTier?: Array<{ key?: string; count?: number }>;
			memTier?: Array<{ key?: string; count?: number }>;
		};
		serverErrors?: {
			totalCount?: number;
			fatalCount?: number;
			uniqueFingerprints?: number;
			retentionDays?: number;
			byLogger?: Array<{ logger?: string; count?: number; unique?: number }>;
			items?: Array<{
				fingerprint?: string;
				level?: string;
				logger?: string;
				errorType?: string;
				sampleMessage?: string;
				stack?: string;
				count?: number;
				lastSeen?: string;
				lastVersion?: string;
			}>;
		};
	};
};

function fmtQ(q?: QuantileLike, unit = 'ms'): string {
	if (!q || !q.count) return 'n/a';
	const suffix = q.lowConfidence ? ' (low-n)' : '';
	return `${q.p75 != null ? 'p75=' + q.p75 + unit + ', ' : ''}p95=${q.p95}${unit}, n=${q.count}${suffix}`;
}

export function downloadTelemetryBundleJson(bundle: unknown, range = '7d'): void {
	if (typeof window === 'undefined' || typeof window.document === 'undefined') return;
	const json = JSON.stringify(bundle);
	const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
	const url = URL.createObjectURL(blob);
	const dateTag = new Date().toISOString().slice(0, 10).replace(/-/g, '');
	const a = window.document.createElement('a');
	a.href = url;
	a.download = `pari-telemetry-bundle-${dateTag}-${range}.json`;
	window.document.body.appendChild(a);
	a.click();
	a.remove();
	window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function formatTelemetryBundleMarkdown(rawBundle: unknown): string {
	const b = (rawBundle ?? {}) as ExportBundleLike;
	const lines: string[] = [];
	const rangeLabel = b['window']?.range ?? '7d';
	lines.push(`# Telemetry Diagnostic Bundle (${rangeLabel})`);
	lines.push(`- Exported: ${b.exportedAt ?? new Date().toISOString()}`);
	lines.push(`- Versions: current=${b.versions?.current ?? 'n/a'}, previous=${b.versions?.previous ?? 'n/a'}`);
	lines.push(`- Filters: client=${b.filters?.client ?? 'all'}, platform=${b.filters?.platform ?? 'all'}, net=${b.filters?.netClass ?? 'all'}, version=${b.filters?.version ?? 'all'}`);
	lines.push('');

	const coverage = b.coverage;
	if (coverage) {
		lines.push(`## Coverage (schema v${b.schemaVersion}, server ${coverage.serverVersion})`);
		lines.push(`- ${b.window?.from} – ${b.window?.to} UTC | ${coverage.trendBucketHours}h buckets`);
		lines.push(`- Sample rate at export ${coverage.sampleRateAtExport} | page starts ${coverage.sampledPageStarts} | footprint samples ${coverage.footprintPages} | low-n < ${coverage.lowConfidenceBelow}`);
		if (coverage.ingest) lines.push(`- Observed batches ${coverage.ingest.total} | accepted ${coverage.ingest.accepted} | rejected or incomplete ${coverage.ingest.rejected}`);
		if (coverage.missingOrPartial.length) lines.push(`- Missing or partial data — ${coverage.missingOrPartial.join(', ')}`);
		if (b.omitted && Object.keys(b.omitted).length) lines.push(`- Omitted entries — ${JSON.stringify(b.omitted)}`);
		for (const note of Object.values(b.interpretation ?? {})) lines.push(`- ${note}`);
		lines.push('');
	}

	const h = b.headline;
	if (h) {
		lines.push('## Headline');
		lines.push(`- Boot First Note: ${fmtQ(h.bootFirstNote)}`);
		lines.push(`- LCP: ${fmtQ(h.lcp)} | CLS(x1000): ${fmtQ(h.clsX1000, '')}`);
		lines.push(`- Soft Nav: ${fmtQ(h.navSwitch)} | INP: ${fmtQ(h.inp)}`);
		lines.push(`- API Latency: ${fmtQ(h.apiLatency)} (server ${fmtQ(h.apiServer)}, net ${fmtQ(h.apiNetwork)})`);
		lines.push(`- API Total=${h.apiTotal ?? 0}, Fail=${h.apiTotal ? fmtRate(h.apiErrorRatePct) : 'n/a'}, Retry=${fmtRate(h.apiRetryRatePct)} (n=${h.apiRetrySampleCount ?? 'n/a'})`);
		lines.push(`- Reliability: WS fgDrops=${h.wsFgDisconnects ?? 0}, ChunkFails=${h.chunkFailCount ?? 0}, OutboxRollbacks=${h.outboxRollbackCount ?? 0}, Crashes=${h.uiCrashCount ?? 0}`);
		if (h.jsHeapMb?.count || h.storageUsageMb?.count) {
			lines.push(`- Client Footprint: JS Heap ${fmtQ(h.jsHeapMb, 'MB')} | Storage ${fmtQ(h.storageUsageMb, 'MB')}`);
		}
		lines.push('');
	}

	if (b.anomalies && b.anomalies.length > 0) {
		lines.push('## Detected Anomalies');
		for (const a of b.anomalies.slice(0, 15)) {
			lines.push(`- [${a.severity ?? 'medium'}] (${a.type ?? 'issue'}) ${a.detail ?? `${a.metric}:${a.scope}`} (n=${a.sampleCount ?? 0})`);
		}
		lines.push('');
	}

	if (b.versionDiff && b.versionDiff.length > 0) {
		lines.push('## Release Diff');
		for (const d of b.versionDiff) {
			const flag = d.regressed ? ' [REGRESSED]' : (d.lowConfidence ? ' [low-n]' : '');
			const delta = d.deltaPct != null ? `${d.deltaPct >= 0 ? '+' : ''}${d.deltaPct}%` : 'n/a';
			const suffix = d.unit === 'mb' ? 'MB' : d.unit === 'ms' ? 'ms' : d.unit === 'pct' ? '%' : '';
			const statLabel = d.stat && d.unit === 'mb' ? ` (${d.stat.toUpperCase()})` : '';
			lines.push(`- ${d.label}${statLabel}: ${d.previous}${suffix} -> ${d.current}${suffix} (${delta})${flag}`);
		}
		lines.push('');
	}

	if (b.versionSummaries && b.versionSummaries.length > 0) {
		lines.push('## Active Version Summaries');
		for (const v of b.versionSummaries) {
			const crashRate = v.uiCrashRatePer100ApiPct != null ? `${v.uiCrashRatePer100ApiPct}%/100API` : 'n/a';
			lines.push(`- ${v.version}: starts=${v.samples?.pageStarts ?? 0}, api=${v.apiTotal ?? 0} (fail=${fmtRate(v.apiErrorRatePct)}, p95=${v.apiLatency?.count ? v.apiLatency.p95 + 'ms' : 'n/a'}, srvP95=${v.apiServer?.count ? v.apiServer.p95 + 'ms' : 'n/a'}), LCP=${fmtQ(v.lcp)}, bootFirstNote=${fmtQ(v.bootFirstNote)}, jsHeap=${fmtQ(v.jsHeapMb, 'MB')}, storage=${fmtQ(v.storageUsageMb, 'MB')}, crashes=${v.uiCrashCount ?? 0} (${crashRate})`);
		}
		lines.push('');
	}

	if (b.originBreakdown?.hasOriginData) {
		lines.push('## Origin Split (Primary vs Mirror)');
		for (const key of ['primary', 'mirror'] as const) {
			const s = b.originBreakdown[key];
			if (!s) continue;
			lines.push(`- ${key}: batches=${s.batches ?? 0}, starts=${s.pageStarts ?? 0}, TTFB=${fmtQ(s.bootTtfb)}, bootFirstNote=${fmtQ(s.bootFirstNote)}, LCP=${fmtQ(s.lcp)}, INP=${fmtQ(s.inp)}, API=${fmtQ(s.apiLatency)} (srv=${fmtQ(s.apiServer)}, net=${fmtQ(s.apiNetwork)}), apiTotal=${s.apiTotal ?? 0}, fail=${s.apiTotal ? fmtRate(s.apiErrorRatePct) : 'n/a'}`);
		}
		if ((b.originBreakdown.unattributedApiTotal ?? 0) > 0 || (b.originBreakdown.unattributedLcpSamples ?? 0) > 0) {
			lines.push(`- unattributed (legacy): apiTotal=${b.originBreakdown.unattributedApiTotal ?? 0}, lcpSamples=${b.originBreakdown.unattributedLcpSamples ?? 0}`);
		}
		lines.push('');
	}

	const { api, timeline, uploads, websocket } = b.breakdowns ?? {};
	if (api || timeline || uploads) {
		lines.push('## Client reliability');
		if (api) lines.push(`- API 4xx=${api.err4xx}, 429=${api.rateLimited}, 5xx=${api.err5xx}, timeouts=${api.timeouts}, invalidJSON=${api.invalidJson}, network=${api.networkErrors}, stream=${api.streamErrors}`,
			`- First retry causes ${JSON.stringify(api.firstRetryCause)}, recovered=${api.recovered}/${api.retried} (${fmtRate(api.recoveryRatePct)})`);
		if (timeline) lines.push(`- Timeline failures=${timeline.failures}, cache fallback=${timeline.cacheFallbacks}, manual retry ok=${timeline.manualRetryOk}, failed=${timeline.manualRetryFailed}, recovery ${fmtQ(timeline.recovery)}`);
		if (uploads) lines.push(`- Uploads ok=${uploads.ok}, failed=${uploads.failed} (network=${uploads.networkErrors}, 4xx=${uploads.err4xx}, 5xx=${uploads.err5xx}), stalled=${uploads.stalled}, cancelled=${uploads.cancelled}, duration ${fmtQ(uploads.duration)}`);
		if (websocket?.initialAttempts != null) lines.push(`- WebSocket initial attempts=${websocket.initialAttempts}, failed=${websocket.initialFailures}, recovered=${websocket.initialRecovered}`);
		lines.push('');
	}

	if (b.clientDiagnostics && Object.keys(b.clientDiagnostics).length) {
		lines.push('## Client comparison');
		for (const [client, row] of Object.entries(b.clientDiagnostics)) {
			lines.push(`- ${client} API failed=${row.api.failed}/${row.api.total}, p95(ms)=${row.apiP95Ms ?? 'n/a'}, retry=${fmtRate(row.api.retryRatePct)}, recovered=${row.api.recovered}/${row.api.retried}, crashes=${row.counters.ui_crash ?? 0}, timeline failures=${row.counters.tl_sync_fail ?? 0}`);
		}
		lines.push('');
	}

	if (b.clientTrend?.length) {
		lines.push('## Client trend (UTC, ms)');
		for (const row of b.clientTrend) {
			lines.push(`- ${row.bucket} API failed=${row.api.failed}/${row.api.total}, p95=${row.apiP95Ms ?? 'n/a'}, LCP p75=${row.lcpP75Ms ?? 'n/a'}, INP p75=${row.inpP75Ms ?? 'n/a'}`);
		}
		lines.push('');
	}

	if (b.runtime) {
		lines.push('## Server runtime (instance-wide)');
		for (const row of runtimeRows(b.runtime)) lines.push(`- ${row.label} = ${row.value}`);
		for (const row of b.runtime.trend) {
			lines.push(`- ${row.bucket} API n=${row.total}, 5xx=${row.err5xx}, 429=${row.rateLimited}, p95(ms)=${row.apiP95Ms ?? 'n/a'}`);
		}
		for (const row of b.runtime.apis.slice(0, 15)) {
			lines.push(`- ${row.endpoint} n=${row.total}, 4xx=${row.err4xx}, 429=${row.rateLimited}, 5xx=${row.err5xx}, p95=${row.latency.p95}ms, stages=${JSON.stringify(row.failureStages)}`);
		}
		lines.push('');
	}

	const apis = b.breakdowns?.apis ?? [];
	if (apis.length > 0) {
		lines.push('## Top Slow / Error APIs');
		for (const row of apis.slice(0, 15)) {
			const p95 = (q?: QuantileLike) => q?.count ? q.p95 + 'ms' : 'n/a';
			lines.push(`- \`${row.endpoint}\` p95=${p95(row.latency)} (srv=${p95(row.serverMs)}, net=${p95(row.networkMs)}), fail=${row.total ? fmtRate(row.failureRatePct) : 'n/a'}, retry=${fmtRate(row.retryRatePct)}, n=${row.total ?? 0}`);
			if (row.firstRetryCause) lines.push(`  - 4xx=${row.err4xx}, 429=${row.rateLimited}, 5xx=${row.err5xx}, timeouts=${row.timeouts}, invalidJSON=${row.invalidJson}, network=${row.networkErrors}, stream=${row.streamErrors}, attempts=${row.retries}, causes=${JSON.stringify(row.firstRetryCause)}, recovered=${row.recovered}/${row.retried}`);
		}
		lines.push('');
	}

	const interactions = b.breakdowns?.interactions ?? [];
	if (interactions.length > 0) {
		lines.push('## Key Actions INP');
		for (const act of interactions) {
			lines.push(`- \`${act.action}\`: ${fmtQ(act.summary)}`);
		}
		lines.push('');
	}

	const bootAndCache = b.breakdowns?.bootAndCache;
	if (bootAndCache) {
		lines.push('## P0 Boot & Cache Health');
		lines.push(`- SW Shell: hits=${bootAndCache.swShellHitCount ?? 0}, skewEvicts=${bootAndCache.swShellSkewEvictCount ?? 0}`);
		const prefetchDenom = bootAndCache.swBootPrefetchTotalCount
			?? ((bootAndCache.swBootPrefetchHitCount ?? 0) + (bootAndCache.swBootPrefetchMissCount ?? 0) + (bootAndCache.swBootPrefetchFailCount ?? 0));
		lines.push(`- SW Boot Prefetch: hits=${bootAndCache.swBootPrefetchHitCount ?? 0}, misses=${bootAndCache.swBootPrefetchMissCount ?? 0}, fails=${bootAndCache.swBootPrefetchFailCount ?? 0} (hitRate=${fmtRate(bootAndCache.swBootPrefetchHitRatePct)}, denom=${prefetchDenom})`);
		lines.push(`- Timeline Snapshots: hits=${bootAndCache.tlSnapshotHitCount ?? 0}, errors=${bootAndCache.tlSnapshotErrCount ?? 0}`);
		lines.push(`- Boot: gateTimeouts=${bootAndCache.bootGateTimeoutCount ?? 0}, preloadRecovery=${bootAndCache.preloadRecoveryCount ?? 0}, hangs(>15s)=${bootAndCache.bootHangCount ?? 0}`);
		lines.push('');
	}

	const clsRegions = b.breakdowns?.clsRegions ?? [];
	if (clsRegions.length > 0) {
		lines.push('## CLS Shift Regions');
		for (const r of clsRegions.slice(0, 6)) {
			lines.push(`- \`${r.region}\`: ${fmtQ(r.summary, '')}`);
		}
		lines.push('');
	}

	const crashes = b.breakdowns?.crashes ?? [];
	if (crashes.length > 0) {
		lines.push('## Top Crashes');
		for (const c of crashes.slice(0, 10)) {
			lines.push(`- \`${c.scope}\`: ${c.count}`);
		}
		lines.push('');
	}

	const hw = b.breakdowns?.hardwareProfile;
	if (hw) {
		const fmtDist = (arr?: Array<{ key?: string; count?: number }>) =>
			(arr ?? []).filter((x) => (x.count ?? 0) > 0).map((x) => `${x.key}=${x.count}`).join(', ') || 'n/a';
		lines.push('## Client Environment & Hardware Profile');
		lines.push(`- OS: ${fmtDist(hw.os)}`);
		lines.push(`- Browser: ${fmtDist(hw.browser)}`);
		lines.push(`- CPU Cores: ${fmtDist(hw.cpuTier)}`);
		lines.push(`- Device Memory: ${fmtDist(hw.memTier)}`);
		lines.push('');
	}

	const feErr = b.breakdowns?.crashFingerprints;
	if (feErr && (feErr.totalCount ?? 0) > 0) {
		lines.push(`## Frontend Crash Fingerprints (total=${feErr.totalCount ?? 0}, unique=${feErr.uniqueFingerprints ?? 0}, retention=${feErr.retentionDays ?? 7}d)`);
		for (const item of (feErr.items ?? []).slice(0, 15)) {
			lines.push(`- [${item.clientFamily ?? 'ui'}/${item.client ?? 'unknown'}/${item.platform ?? 'unknown'}] \`${item.route ?? 'other'}\` ${item.errorType ?? 'Other'} x${item.count ?? 0} (${item.lastVersion ?? 'unknown'}): ${item.sampleMessage ?? ''}${item.topFrame ? ` | ${item.topFrame}` : ''}`);
		}
		lines.push('');
	}

	const srvErr = b.breakdowns?.serverErrors;
	if (srvErr && (srvErr.totalCount ?? 0) > 0) {
		lines.push(`## Server Container Errors (total=${srvErr.totalCount ?? 0}, fatal=${srvErr.fatalCount ?? 0}, unique=${srvErr.uniqueFingerprints ?? 0}, retention=${srvErr.retentionDays ?? 7}d)`);
		const byLogger = (srvErr.byLogger ?? []).slice(0, 8).map((x) => `${x.logger}=${x.count}`).join(', ');
		if (byLogger) lines.push(`- By Logger: ${byLogger}`);
		for (const item of (srvErr.items ?? []).slice(0, 15)) {
			const topLine = item.stack ? item.stack.split('\n')[0] : '';
			lines.push(`- [${item.level ?? 'error'}] \`${item.logger ?? 'root'}\` ${item.errorType ?? 'Error'} x${item.count ?? 0} (${item.lastVersion ?? 'unknown'}): ${item.sampleMessage ?? ''}${topLine ? ` | ${topLine}` : ''}`);
		}
		lines.push('');
	}

	return lines.join('\n');
}
