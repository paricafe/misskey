/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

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
		apiRetryRatePct?: number;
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
		previous?: number;
		current?: number;
		deltaPct?: number | null;
		lowConfidence?: boolean;
		regressed?: boolean;
	}>;
	breakdowns?: {
		routes?: Array<{ routeGroup?: string; navSwitch?: QuantileLike; lcp?: QuantileLike; scrollRestoreAborted?: number }>;
		clsRegions?: Array<{ region?: string; summary?: QuantileLike }>;
		chunks?: { load?: QuantileLike; retryCount?: number; failCount?: number; preloadRecoveryCount?: number };
		bootAndCache?: {
			bootHangCount?: number;
			bootGateTimeoutCount?: number;
			preloadRecoveryCount?: number;
			swShellHitCount?: number;
			swShellSkewEvictCount?: number;
			tlSnapshotHitCount?: number;
			tlSnapshotErrCount?: number;
		};
		interactions?: Array<{ action?: string; summary?: QuantileLike }>;
		apis?: Array<{ endpoint?: string; total?: number; latency?: QuantileLike; serverMs?: QuantileLike; networkMs?: QuantileLike; failureRatePct?: number; retryRatePct?: number }>;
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
	return `p75=${q.p75}${unit}, p95=${q.p95}${unit}, n=${q.count}${suffix}`;
}

export function downloadTelemetryBundleJson(bundle: unknown, range = '7d'): void {
	if (typeof window === 'undefined' || typeof window.document === 'undefined') return;
	const json = JSON.stringify(bundle, null, 2);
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

	const h = b.headline;
	if (h) {
		lines.push('## Headline');
		lines.push(`- Boot First Note: ${fmtQ(h.bootFirstNote)}`);
		lines.push(`- LCP: ${fmtQ(h.lcp)} | CLS(x1000): ${fmtQ(h.clsX1000, '')}`);
		lines.push(`- Soft Nav: ${fmtQ(h.navSwitch)} | INP: ${fmtQ(h.inp)}`);
		lines.push(`- API Latency: ${fmtQ(h.apiLatency)} (server ${fmtQ(h.apiServer)}, net ${fmtQ(h.apiNetwork)})`);
		lines.push(`- API Total=${h.apiTotal ?? 0}, Fail=${h.apiErrorRatePct ?? 0}%, Retry=${h.apiRetryRatePct ?? 0}%`);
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
			lines.push(`- ${d.label}: ${d.previous} -> ${d.current} (${delta})${flag}`);
		}
		lines.push('');
	}

	const apis = b.breakdowns?.apis ?? [];
	if (apis.length > 0) {
		lines.push('## Top Slow / Error APIs');
		for (const api of apis.slice(0, 10)) {
			lines.push(`- \`${api.endpoint}\`: p95=${api.latency?.p95 ?? 0}ms (srv=${api.serverMs?.p95 ?? 0}ms, net=${api.networkMs?.p95 ?? 0}ms), fail=${api.failureRatePct ?? 0}%, retry=${api.retryRatePct ?? 0}%, n=${api.total ?? 0}`);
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
