/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
	downloadTelemetryBundleJson,
	formatTelemetryBundleMarkdown,
} from '@@/js/telemetry/export-format.js';
import { causeCounts, flowRows, fmtRate, runtimeRows } from '@@/js/telemetry/diagnostic-display.js';
import { pakkiApi } from '../../../core/api-client.js';
import { copyPakkiClipboardText, pakkiI18n } from '../../../core/runtime.js';
import { pakkiAlert, pakkiConfirm, pakkiSuccess } from '../../../overlays/PakkiOverlayHost.js';
import { h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import styles from './pakki-admin-telemetry.module.scss';
import type { ApiReliability, FlowDiagnostics, RuntimeDiagnostics } from '@@/js/telemetry/diagnostic-display.js';
import type { PakkiPageHeaderAction } from '../../../ui/PakkiPageHeader.js';
import type * as Misskey from 'misskey-js';

type TelemetryTabKey = 'overview' | 'versions' | 'performance' | 'interaction' | 'network' | 'server-errors';
type RangeKey = '24h' | '7d' | '30d';

const CLIENT_KEYS = [
	'pakki-web-pc',
	'pakki-web-mobile',
	'pakki-pwa-pc',
	'pakki-pwa-mobile',
	'classic-web-pc',
	'classic-web-mobile',
	'classic-pwa-pc',
	'classic-pwa-mobile',
] as const;
const CLIENT_OPTIONS = ['all', 'all-pc', 'all-mobile', ...CLIENT_KEYS] as const;
const PLATFORM_OPTIONS = [
	'all',
	'mobile-webkit',
	'mobile-chromium',
	'mobile-other',
	'desktop-chromium',
	'desktop-webkit',
	'desktop-gecko',
	'desktop-other',
] as const;
const NET_OPTIONS = ['all', 'slow', 'medium', 'fast', 'unknown'] as const;
const BASELINE_VERSION_STORAGE_KEY = 'pari:telemetry:baselineVersion';

function loadSavedBaselineVersion(): string {
	try {
		return typeof window !== 'undefined' ? (window.localStorage.getItem(BASELINE_VERSION_STORAGE_KEY) ?? '') : '';
	} catch {
		return '';
	}
}

function saveBaselineVersion(version: string): void {
	try {
		if (typeof window === 'undefined') return;
		if (version) {
			window.localStorage.setItem(BASELINE_VERSION_STORAGE_KEY, version);
		} else {
			window.localStorage.removeItem(BASELINE_VERSION_STORAGE_KEY);
		}
	} catch {
		// Ignore storage access errors
	}
}

type QuantileSummary = {
	count: number;
	avg: number;
	p50: number;
	p75: number;
	p95: number;
	p99: number;
	max: number;
	lowConfidence: boolean;
};

function fmtMs(q?: QuantileSummary, field: 'p50' | 'p75' | 'p95' = 'p75'): string {
	if (!q || q.count <= 0) return '—';
	return `${q[field]}ms`;
}

function fmtMb(q?: QuantileSummary, field: 'p50' | 'p75' | 'p95' = 'p75'): string {
	if (!q || q.count <= 0) return '—';
	return `${q[field]} MB`;
}

function fmtCls(q?: QuantileSummary): string {
	if (!q || q.count <= 0) return '—';
	return (q.p75 / 1000).toFixed(3);
}

function fmtRatioPct(q?: QuantileSummary): string {
	if (!q || q.count <= 0) return '—';
	return `${(q.p75 / 10).toFixed(1)}%`;
}

function renderSampleBadge(q?: QuantileSummary) {
	if (!q || q.count <= 0) return h('span', { className: styles.badgeMuted }, 'n=0');
	if (q.lowConfidence) {
		return h('span', { className: styles.badgeMuted }, `n=${q.count} · ${pakkiI18n.ts._telemetry.lowConfidence}`);
	}
	return h('span', null, `n=${q.count}`);
}

export function PakkiAdminTelemetryPage() {
	const t = pakkiI18n.ts._telemetry;

	const [tab, setTab] = useState<TelemetryTabKey>('overview');
	const [range, setRange] = useState<RangeKey>('7d');
	const [client, setClient] = useState<typeof CLIENT_OPTIONS[number]>('all');
	const [platform, setPlatform] = useState<typeof PLATFORM_OPTIONS[number]>('all');
	const [netClass, setNetClass] = useState<typeof NET_OPTIONS[number]>('all');

	const [overview, setOverview] = useState<Misskey.entities.AdminTelemetryOverviewResponse | null>(null);
	const [versionDiff, setVersionDiff] = useState<Misskey.entities.AdminTelemetryCompareVersionsResponse | null>(null);
	const [selectedCurrentVer, setSelectedCurrentVer] = useState('');
	const [selectedPrevVer, setSelectedPrevVer] = useState<string>(() => loadSavedBaselineVersion());
	const [breakdown, setBreakdown] = useState<Misskey.entities.AdminTelemetryBreakdownResponse | null>(null);

	const [loading, setLoading] = useState(true);
	const [exporting, setExporting] = useState(false);
	const [showOps, setShowOps] = useState(false);
	const [opsSampleRate, setOpsSampleRate] = useState('1');
	const [opsRetentionDays, setOpsRetentionDays] = useState('30');
	const [savingOps, setSavingOps] = useState(false);
	const [clearingServerErrors, setClearingServerErrors] = useState(false);
	const [clearingFrontendErrors, setClearingFrontendErrors] = useState(false);

	const metadata = useMemo(() => ({
		title: t.title,
		icon: 'ti ti-activity',
	}), [t.title]);
	usePakkiPageMetadata(metadata);

	const fetchActiveTab = useCallback(async () => {
		setLoading(true);
		try {
			const baseFilter = { range, client, platform, netClass };
			if (tab === 'overview') {
				const res = await pakkiApi<Misskey.entities.AdminTelemetryOverviewResponse>('admin/telemetry/overview', baseFilter);
				setOverview(res);
				if (res?.config) {
					setOpsSampleRate(String(res.config.sampleRate));
					setOpsRetentionDays(String(res.config.retentionDays));
				}
			} else if (tab === 'versions') {
				const res = await pakkiApi<Misskey.entities.AdminTelemetryCompareVersionsResponse>('admin/telemetry/compare-versions', {
					...baseFilter,
					...(selectedCurrentVer ? { currentVersion: selectedCurrentVer } : {}),
					...(selectedPrevVer ? { previousVersion: selectedPrevVer } : {}),
				});
				setVersionDiff(res);
			} else {
				const res = await pakkiApi<Misskey.entities.AdminTelemetryBreakdownResponse>('admin/telemetry/breakdown', {
					...baseFilter,
					tab,
				});
				setBreakdown(res);
			}
		} catch (err) {
			await pakkiAlert({
				type: 'error',
				text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
			});
		} finally {
			setLoading(false);
		}
	}, [client, netClass, platform, range, selectedCurrentVer, selectedPrevVer, tab]);

	useEffect(() => {
		void fetchActiveTab();
	}, [fetchActiveTab]);

	const handleExportJson = useCallback(async () => {
		if (exporting) return;
		setExporting(true);
		try {
			const effectiveCurrentVer = selectedCurrentVer || versionDiff?.currentVersion || undefined;
			const effectivePrevVer = selectedPrevVer || versionDiff?.previousVersion || undefined;
			const bundle = await pakkiApi<Misskey.entities.AdminTelemetryExportResponse>('admin/telemetry/export', {
				range,
				client,
				platform,
				netClass,
				...(effectiveCurrentVer ? { currentVersion: effectiveCurrentVer } : {}),
				...(effectivePrevVer ? { previousVersion: effectivePrevVer } : {}),
			});
			downloadTelemetryBundleJson(bundle, range);
		} catch (err) {
			await pakkiAlert({
				type: 'error',
				text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
			});
		} finally {
			setExporting(false);
		}
	}, [client, exporting, netClass, platform, range, selectedCurrentVer, selectedPrevVer, versionDiff?.currentVersion, versionDiff?.previousVersion]);

	const handleCopySummary = useCallback(async () => {
		if (exporting) return;
		setExporting(true);
		try {
			const effectiveCurrentVer = selectedCurrentVer || versionDiff?.currentVersion || undefined;
			const effectivePrevVer = selectedPrevVer || versionDiff?.previousVersion || undefined;
			const bundle = await pakkiApi<Misskey.entities.AdminTelemetryExportResponse>('admin/telemetry/export', {
				range,
				client,
				platform,
				netClass,
				...(effectiveCurrentVer ? { currentVersion: effectiveCurrentVer } : {}),
				...(effectivePrevVer ? { previousVersion: effectivePrevVer } : {}),
			});
			const md = formatTelemetryBundleMarkdown(bundle);
			await copyPakkiClipboardText(md);
			pakkiSuccess();
		} catch (err) {
			await pakkiAlert({
				type: 'error',
				text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
			});
		} finally {
			setExporting(false);
		}
	}, [client, exporting, netClass, platform, range, selectedCurrentVer, selectedPrevVer, versionDiff?.currentVersion, versionDiff?.previousVersion]);

	const handleSaveOps = useCallback(async () => {
		const rate = Number(opsSampleRate);
		const days = Math.trunc(Number(opsRetentionDays));
		if (!Number.isFinite(rate) || rate < 0 || rate > 1 || !Number.isFinite(days) || days < 1 || days > 90) {
			await pakkiAlert({ type: 'error', text: `${t.sampleRate} / ${t.retentionDays}` });
			return;
		}
		setSavingOps(true);
		try {
			await pakkiApi('admin/update-meta', {
				clientTelemetrySampleRate: rate,
				clientTelemetryRetentionDays: days,
			});
			pakkiSuccess();
			setShowOps(false);
			void fetchActiveTab();
		} catch (err) {
			await pakkiAlert({
				type: 'error',
				text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
			});
		} finally {
			setSavingOps(false);
		}
	}, [fetchActiveTab, opsRetentionDays, opsSampleRate, t.retentionDays, t.sampleRate]);

	const handleClearServerErrors = useCallback(async () => {
		if (clearingServerErrors) return;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: t.clearServerErrors,
		});
		if (canceled) return;
		setClearingServerErrors(true);
		try {
			await pakkiApi('admin/telemetry/clear-server-errors', {});
			pakkiSuccess();
			void fetchActiveTab();
		} catch (err) {
			await pakkiAlert({
				type: 'error',
				text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
			});
		} finally {
			setClearingServerErrors(false);
		}
	}, [clearingServerErrors, fetchActiveTab, t.clearServerErrors]);

	const handleClearFrontendErrors = useCallback(async () => {
		if (clearingFrontendErrors) return;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: t.clearFrontendErrors,
		});
		if (canceled) return;
		setClearingFrontendErrors(true);
		try {
			await pakkiApi('admin/telemetry/clear-frontend-errors', {});
			pakkiSuccess();
			void fetchActiveTab();
		} catch (err) {
			await pakkiAlert({
				type: 'error',
				text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
			});
		} finally {
			setClearingFrontendErrors(false);
		}
	}, [clearingFrontendErrors, fetchActiveTab, t.clearFrontendErrors]);

	const headerActions = useMemo<readonly PakkiPageHeaderAction[]>(() => [
		{
			icon: 'ti ti-download',
			text: t.exportBundle,
			highlighted: true,
			handler: () => { void handleExportJson(); },
		},
		{
			icon: 'ti ti-copy',
			text: t.copySummary,
			handler: () => { void handleCopySummary(); },
		},
		{
			icon: 'ti ti-adjustments',
			text: t.opsSettings,
			highlighted: showOps,
			handler: () => setShowOps((v) => !v),
		},
		{
			icon: 'ti ti-refresh',
			text: t.refresh,
			handler: () => { void fetchActiveTab(); },
		},
	], [fetchActiveTab, handleCopySummary, handleExportJson, showOps, t.copySummary, t.exportBundle, t.opsSettings, t.refresh]);

	const headerTabs = useMemo(() => [
		{ key: 'overview', title: t.tabOverview, icon: 'ti ti-dashboard' },
		{ key: 'versions', title: t.tabVersions, icon: 'ti ti-git-compare' },
		{ key: 'performance', title: t.tabPerformance, icon: 'ti ti-gauge' },
		{ key: 'interaction', title: t.tabInteraction, icon: 'ti ti-pointer' },
		{ key: 'network', title: t.tabNetwork, icon: 'ti ti-network' },
		{ key: 'server-errors', title: t.tabServerErrors, icon: 'ti ti-bug' },
	], [t]);

	const renderOverviewTab = () => {
		if (!overview) return h('div', { className: styles.empty }, t.noData);
		const hl = overview.headline;
		const cards: Array<{ label: string; value: string; meta: ReturnType<typeof h> | string; warn?: boolean }> = [
			{
				label: `${t.bootFirstNote} (P75)`,
				value: fmtMs(hl.bootFirstNote, 'p75'),
				meta: renderSampleBadge(hl.bootFirstNote),
				warn: !hl.bootFirstNote.lowConfidence && hl.bootFirstNote.p75 > overview.budgets.boot_first_note_ms_p75,
			},
			{
				label: `${t.inp} (P75)`,
				value: fmtMs(hl.inp, 'p75'),
				meta: renderSampleBadge(hl.inp),
				warn: !hl.inp.lowConfidence && hl.inp.p75 > overview.budgets.inp_ms_p75,
			},
			{
				label: `${t.apiLatency} (P95)`,
				value: fmtMs(hl.apiLatency, 'p95'),
				meta: renderSampleBadge(hl.apiLatency),
				warn: !hl.apiLatency.lowConfidence && hl.apiLatency.p95 > overview.budgets.api_latency_ms_p95,
			},
			{
				label: t.apiErrorRate,
				value: `${hl.apiErrorRatePct}%`,
				meta: `${t.apiRetryRate}: ${fmtRate(hl.apiRetryRatePct)} · n=${hl.apiRetrySampleCount}`,
				warn: hl.apiTotal >= 30 && hl.apiErrorRatePct > overview.budgets.api_error_rate_pct,
			},
			{
				label: t.wsDisconnects,
				value: String(hl.wsFgDisconnects),
				meta: `Probe reconnect: ${hl.wsProbeReconnects}`,
			},
			{
				label: t.uiCrashes,
				value: String(hl.uiCrashCount),
				meta: `${t.chunkFails}: ${hl.chunkFailCount} · ${t.outboxRollbacks}: ${hl.outboxRollbackCount}`,
				warn: hl.uiCrashCount >= 5,
			},
			{
				label: `${t.jsHeap} (P75)`,
				value: fmtMb(hl.jsHeapMb, 'p75'),
				meta: h('span', null, `P95: ${fmtMb(hl.jsHeapMb, 'p95')} · `, renderSampleBadge(hl.jsHeapMb)),
			},
			{
				label: `${t.storageUsage} (P75)`,
				value: fmtMb(hl.storageUsageMb, 'p75'),
				meta: h('span', null, `P95: ${fmtMb(hl.storageUsageMb, 'p95')} · `, renderSampleBadge(hl.storageUsageMb)),
			},
		];

		const profileGroups = [
			{ key: 'os', title: t.osFamily, rows: overview.hardwareProfile?.os ?? [] },
			{ key: 'browser', title: t.browserFamily, rows: overview.hardwareProfile?.browser ?? [] },
			{ key: 'cpu', title: t.cpuCores, rows: overview.hardwareProfile?.cpuTier ?? [] },
			{ key: 'mem', title: t.deviceMemory, rows: overview.hardwareProfile?.memTier ?? [] },
		];

		return h('div', { className: styles.root },
			h('div', { className: styles.cardGrid },
				cards.map((c) => h('div', { key: c.label, className: styles.metricCard },
					h('div', { className: styles.metricLabel }, c.label),
					h('div', { className: styles.metricValue }, c.value, c.warn ? h('span', { className: styles.badgeWarn, style: { marginLeft: '6px' } }, '!') : null),
					h('div', { className: styles.metricMeta }, c.meta),
				)),
			),
			h('div', { className: styles.section },
				h('div', { className: styles.sectionTitle }, t.tabOverview),
				h('div', { className: styles.tableWrap },
					h('table', { className: styles.table },
						h('thead', null,
							h('tr', null,
								h('th', null, t.client),
								h('th', null, `${t.bootFirstNote} P75`),
								h('th', null, 'LCP P75'),
								h('th', null, `${t.inp} P75`),
								h('th', null, `${t.apiLatency} P95`),
								h('th', null, t.apiErrorRate),
								h('th', null, `${t.jsHeap} P75`),
								h('th', null, t.wsDisconnects),
								h('th', null, t.uiCrashes),
							),
						),
						h('tbody', null,
							CLIENT_KEYS.map((ck) => {
								const row = overview.byClient[ck];
								return h('tr', { key: ck },
									h('td', null, ck),
									h('td', null, fmtMs(row.bootFirstNote, 'p75')),
									h('td', null, fmtMs(row.lcp, 'p75')),
									h('td', null, fmtMs(row.inp, 'p75')),
									h('td', null, fmtMs(row.apiLatency, 'p95')),
									h('td', null, `${row.apiErrorRatePct}% (n=${row.apiTotal})`),
									h('td', null, fmtMb(row.jsHeapMb, 'p75')),
									h('td', null, String(row.wsFgDisconnects)),
									h('td', null, String(row.uiCrashCount)),
								);
							}),
						),
					),
				),
			),
			h('div', { className: styles.section },
				h('div', { className: styles.sectionTitle }, t.hardwareProfile),
				h('div', { className: styles.profileGrid },
					profileGroups.map((group) => {
						const total = group.rows.reduce((sum, item) => sum + item.count, 0);
						return h('div', { key: group.key, className: styles.profileCard },
							h('div', { className: styles.profileTitle }, group.title),
							group.rows.length === 0
								? h('div', { className: styles.metricMeta }, t.noData)
								: h('div', { className: styles.profileList },
									group.rows.map((item) => {
										const pct = total > 0 ? Math.round((item.count / total) * 100) : 0;
										return h('div', { key: item.key, className: styles.profileRow },
											h('span', { className: styles.profileKey }, item.key),
											h('span', { className: styles.profileVal }, `${item.count} (${pct}%)`),
										);
									}),
								),
						);
					}),
				),
			),
		);
	};

	const renderVersionsTab = () => {
		if (!versionDiff) return h('div', { className: styles.empty }, t.noData);
		const effectiveCurrent = selectedCurrentVer || versionDiff.currentVersion || '';
		const autoPrevVer = versionDiff.versions.find((v) => v !== effectiveCurrent) ?? '';
		const autoPrevLabel = autoPrevVer ? `${pakkiI18n.ts.auto} (${autoPrevVer})` : pakkiI18n.ts.auto;
		const effectivePrevSelect = selectedPrevVer && versionDiff.versions.includes(selectedPrevVer) && selectedPrevVer !== effectiveCurrent
			? selectedPrevVer
			: '';
		return h('div', { className: styles.section },
			h('div', { className: styles.filters },
				h('span', { className: styles.metricLabel }, t.currentVersion),
				h('select', {
					className: styles.select,
					value: effectiveCurrent,
					onChange: (e: Event) => setSelectedCurrentVer((e.target as HTMLSelectElement).value),
				}, versionDiff.versions.map((v) => h('option', { key: v, value: v }, v))),
				h('span', { className: styles.metricLabel }, t.previousVersion),
				h('select', {
					className: styles.select,
					value: effectivePrevSelect,
					onChange: (e: Event) => {
						const next = (e.target as HTMLSelectElement).value;
						saveBaselineVersion(next);
						setSelectedPrevVer(next);
					},
				},
				h('option', { value: '' }, autoPrevLabel),
				versionDiff.versions.map((v) => h('option', { key: v, value: v }, v)),
				),
			),
			versionDiff.items.length === 0
				? h('div', { className: styles.empty }, t.noData)
				: h('div', { className: styles.tableWrap },
					h('table', { className: styles.table },
						h('thead', null,
							h('tr', null,
								h('th', null, 'Metric'),
								h('th', null, versionDiff.previousVersion ?? t.previousVersion),
								h('th', null, versionDiff.currentVersion ?? t.currentVersion),
								h('th', null, 'Delta'),
								h('th', null, 'Samples'),
								h('th', null, 'Status'),
							),
						),
						h('tbody', null,
							versionDiff.items.map((item) => h('tr', { key: item.metric },
								h('td', null, `${item.label} (${item.stat})`),
								h('td', null, `${item.previous}${item.unit === 'ms' ? 'ms' : item.unit === 'pct' ? '%' : item.unit === 'mb' ? ' MB' : ''}`),
								h('td', null, `${item.current}${item.unit === 'ms' ? 'ms' : item.unit === 'pct' ? '%' : item.unit === 'mb' ? ' MB' : ''}`),
								h('td', null, item.deltaPct == null ? '—' : `${item.deltaPct >= 0 ? '+' : ''}${item.deltaPct}%`),
								h('td', null, `${item.previousSamples} → ${item.currentSamples}`),
								h('td', null, item.regressed
									? h('span', { className: styles.badgeWarn }, t.regressed)
									: item.lowConfidence
										? h('span', { className: styles.badgeMuted }, t.lowConfidence)
										: h('span', { className: styles.badgeOk }, t.healthy)),
							)),
						),
					),
				),
		);
	};

	const renderPerformanceTab = () => {
		const perf = breakdown?.performance as {
			bootStages?: Array<{ stage: string; summary: QuantileSummary }>;
			routes?: Array<{ routeGroup: string; navSwitch: QuantileSummary; lcp: QuantileSummary; clsX1000: QuantileSummary; scrollRestore: QuantileSummary; scrollRestoreAborted: number }>;
			clsRegions?: Array<{ region: string; summary: QuantileSummary }>;
			chunks?: { load: QuantileSummary; retryCount: number; failCount: number; preloadRecoveryCount: number };
			bootAndCache?: {
				bootHangCount: number;
				bootGateTimeoutCount: number;
				preloadRecoveryCount: number;
				swShellHitCount: number;
				swShellSkewEvictCount: number;
				swBootPrefetchHitCount?: number;
				swBootPrefetchMissCount?: number;
				swBootPrefetchFailCount?: number;
				swBootPrefetchTotalCount?: number;
				swBootPrefetchHitRatePct?: number | null;
				tlSnapshotHitCount: number;
				tlSnapshotErrCount: number;
			};
		} | undefined;
		if (!perf) return h('div', { className: styles.empty }, t.noData);

		return h('div', { className: styles.root },
			h('div', { className: styles.section },
				h('div', { className: styles.sectionTitle }, t.bootStages),
				h('div', { className: styles.cardGrid },
					(perf.bootStages ?? []).map((s) => h('div', { key: s.stage, className: styles.metricCard },
						h('div', { className: styles.metricLabel }, s.stage),
						h('div', { className: styles.metricValue }, fmtMs(s.summary, 'p75')),
						h('div', { className: styles.metricMeta }, `P95: ${fmtMs(s.summary, 'p95')}`, renderSampleBadge(s.summary)),
					)),
				),
			),
			h('div', { className: styles.section },
				h('div', { className: styles.sectionTitle }, t.routePerformance),
				h('div', { className: styles.tableWrap },
					h('table', { className: styles.table },
						h('thead', null,
							h('tr', null,
								h('th', null, 'Route'),
								h('th', null, 'Nav P75 / P95'),
								h('th', null, 'LCP P75'),
								h('th', null, 'CLS P75'),
								h('th', null, 'Scroll Restore P75'),
								h('th', null, 'Restore Aborted'),
							),
						),
						h('tbody', null,
							(perf.routes ?? []).map((r) => h('tr', { key: r.routeGroup },
								h('td', null, r.routeGroup),
								h('td', null, `${fmtMs(r.navSwitch, 'p75')} / ${fmtMs(r.navSwitch, 'p95')} (n=${r.navSwitch.count})`),
								h('td', null, fmtMs(r.lcp, 'p75')),
								h('td', null, fmtCls(r.clsX1000)),
								h('td', null, fmtMs(r.scrollRestore, 'p75')),
								h('td', null, String(r.scrollRestoreAborted)),
							)),
						),
					),
				),
			),
			h('div', { className: styles.section },
				h('div', { className: styles.sectionTitle }, t.clsRegions),
				(perf.clsRegions ?? []).length === 0
					? h('div', { className: styles.empty }, t.noData)
					: h('div', { className: styles.cardGrid },
						(perf.clsRegions ?? []).map((r) => h('div', { key: r.region, className: styles.metricCard },
							h('div', { className: styles.metricLabel }, r.region),
							h('div', { className: styles.metricValue }, fmtCls(r.summary)),
							h('div', { className: styles.metricMeta }, renderSampleBadge(r.summary)),
						)),
					),
			),
			perf.chunks && h('div', { className: styles.section },
				h('div', { className: styles.sectionTitle }, 'Chunk & Preload'),
				h('div', { className: styles.metricMeta },
					`Load P75: ${fmtMs(perf.chunks.load, 'p75')} · P95: ${fmtMs(perf.chunks.load, 'p95')} · Retries: ${perf.chunks.retryCount} · Fails: ${perf.chunks.failCount} · Preload Recovery: ${perf.chunks.preloadRecoveryCount}`,
				),
			),
			perf.bootAndCache && h('div', { className: styles.section },
				h('div', { className: styles.sectionTitle }, 'P0 Boot & Cache Health'),
				h('div', { className: styles.metricMeta },
					`SW Shell Hits: ${perf.bootAndCache.swShellHitCount} · SW Skew Evicts: ${perf.bootAndCache.swShellSkewEvictCount} · SW Boot Prefetch: ${perf.bootAndCache.swBootPrefetchHitCount ?? 0} / ${perf.bootAndCache.swBootPrefetchMissCount ?? 0} / ${perf.bootAndCache.swBootPrefetchFailCount ?? 0} (${fmtRate(perf.bootAndCache.swBootPrefetchHitRatePct)}, n=${perf.bootAndCache.swBootPrefetchTotalCount ?? 0}) · TL Snapshot Hits: ${perf.bootAndCache.tlSnapshotHitCount} · TL Snapshot Errors: ${perf.bootAndCache.tlSnapshotErrCount} · Boot Gate Timeouts: ${perf.bootAndCache.bootGateTimeoutCount} · Preload Recovery: ${perf.bootAndCache.preloadRecoveryCount} · Boot Hangs (>15s): ${perf.bootAndCache.bootHangCount}`,
				),
			),
		);
	};

	const renderInteractionTab = () => {
		const inter = breakdown?.interaction as {
			actions?: Array<{ action: string; summary: QuantileSummary }>;
			byRoute?: Array<{ routeGroup: string; inp: QuantileSummary; scrollJankRatioX1000: QuantileSummary; scrollFramesDropped: number; loafOver100ms: number; loafOver250ms: number; jsHeavySharePct: number }>;
			outbox?: Array<{ kind: string; enqueued: number; retries: number; rollbacks: number; rollbackRatePct: number; commitMs: QuantileSummary }>;
			crashes?: Array<{ scope: string; routeGroup: string; errorType: string; count: number }>;
			crashFingerprints?: {
				partial?: boolean;
				totalCount: number;
				uniqueFingerprints: number;
				retentionDays: number;
				items: Array<{
					fingerprint: string;
					clientFamily: string;
					client: string;
					platform: string;
					route: string;
					errorType: string;
					sampleMessage: string;
					topFrame: string;
					stack: string;
					count: number;
					lastSeen: string;
					lastVersion: string;
				}>;
			};
		} | undefined;
		if (!inter) return h('div', { className: styles.empty }, t.noData);
		const fpItems = inter.crashFingerprints?.items ?? [];

		return h('div', { className: styles.root },
			h('div', { className: styles.section },
				h('div', { className: styles.sectionTitle }, t.actionLatency),
				(inter.actions ?? []).length === 0
					? h('div', { className: styles.empty }, t.noData)
					: h('div', { className: styles.cardGrid },
						(inter.actions ?? []).map((a) => h('div', { key: a.action, className: styles.metricCard },
							h('div', { className: styles.metricLabel }, a.action),
							h('div', { className: styles.metricValue }, fmtMs(a.summary, 'p75')),
							h('div', { className: styles.metricMeta }, `P95: ${fmtMs(a.summary, 'p95')}`, renderSampleBadge(a.summary)),
						)),
					),
			),
			h('div', { className: styles.section },
				h('div', { className: styles.sectionTitle }, t.scrollAndLoaf),
				h('div', { className: styles.tableWrap },
					h('table', { className: styles.table },
						h('thead', null,
							h('tr', null,
								h('th', null, 'Route'),
								h('th', null, 'INP P75'),
								h('th', null, 'Scroll Jank P75'),
								h('th', null, 'Dropped >50ms'),
								h('th', null, 'LoAF >100ms / >250ms'),
								h('th', null, 'JS Heavy Share'),
							),
						),
						h('tbody', null,
							(inter.byRoute ?? []).map((r) => h('tr', { key: r.routeGroup },
								h('td', null, r.routeGroup),
								h('td', null, fmtMs(r.inp, 'p75')),
								h('td', null, fmtRatioPct(r.scrollJankRatioX1000)),
								h('td', null, String(r.scrollFramesDropped)),
								h('td', null, `${r.loafOver100ms} / ${r.loafOver250ms}`),
								h('td', null, `${r.jsHeavySharePct}%`),
							)),
						),
					),
				),
			),
			h('div', { className: styles.section },
				h('div', { className: styles.sectionTitle }, t.outboxReliability),
				h('div', { className: styles.tableWrap },
					h('table', { className: styles.table },
						h('thead', null,
							h('tr', null,
								h('th', null, 'Queue'),
								h('th', null, 'Enqueued'),
								h('th', null, 'Retries'),
								h('th', null, 'Rollbacks'),
								h('th', null, 'Commit P75'),
							),
						),
						h('tbody', null,
							(inter.outbox ?? []).map((o) => h('tr', { key: o.kind },
								h('td', null, o.kind),
								h('td', null, String(o.enqueued)),
								h('td', null, String(o.retries)),
								h('td', null, `${o.rollbacks} (${o.rollbackRatePct}%)`),
								h('td', null, fmtMs(o.commitMs, 'p75')),
							)),
						),
					),
				),
			),
			h('div', { className: styles.section },
				h('div', { className: styles.sectionTitle }, t.crashBreakdown),
				(inter.crashes ?? []).length === 0
					? h('div', { className: styles.empty }, t.noData)
					: h('div', { className: styles.tableWrap },
						h('table', { className: styles.table },
							h('thead', null,
								h('tr', null,
									h('th', null, 'Route'),
									h('th', null, 'Error Type'),
									h('th', null, 'Count'),
								),
							),
							h('tbody', null,
								(inter.crashes ?? []).map((c) => h('tr', { key: c.scope },
									h('td', null, c.routeGroup),
									h('td', null, c.errorType),
									h('td', null, String(c.count)),
								)),
							),
						),
					),
			),
			h('div', { className: styles.section },
				h('div', { className: styles.sectionTitle },
					h('span', null, `${t.crashFingerprintsTitle} (${inter.crashFingerprints?.uniqueFingerprints ?? 0})`),
					h(PakkiButton, {
						disabled: clearingFrontendErrors || fpItems.length === 0,
						onClick: () => { void handleClearFrontendErrors(); },
					}, h('i', { className: 'ti ti-trash' }), ' ', t.clearFrontendErrors),
				),
				h('div', { className: styles.metricLabel }, t.crashFingerprintsHint),
				inter.crashFingerprints?.partial && h('div', { className: styles.metricLabel }, t.partialData),
				fpItems.length === 0
					? h('div', { className: styles.empty }, inter.crashFingerprints?.partial ? t.noData : t.noCrashFingerprints)
					: h('div', { className: styles.serverErrList },
						fpItems.map((item) => h('div', { key: item.fingerprint, className: styles.serverErrItem },
							h('div', { className: styles.serverErrHead },
								h('div', { className: styles.serverErrMeta },
									h('span', { className: styles.badgeMuted }, item.client),
									h('span', { className: styles.badgeMuted }, item.platform),
									h('strong', null, item.route),
									h('span', null, item.errorType),
									h('span', { className: styles.badgeMuted }, `v${item.lastVersion}`),
								),
								h('div', { className: styles.serverErrMeta },
									h('strong', null, `x${item.count}`),
									h('span', { className: styles.metricLabel }, item.lastSeen.replace('T', ' ').slice(0, 19)),
								),
							),
							h('div', { className: styles.serverErrMsg }, item.sampleMessage),
							item.topFrame && h('div', { className: styles.metricLabel }, item.topFrame),
							item.stack && h('details', null,
								h('summary', { className: styles.metricLabel, style: { cursor: 'pointer' } }, 'Stack trace'),
								h('pre', { className: styles.serverErrStack }, item.stack),
							),
						)),
					),
			),
		);
	};

	const renderNetworkTab = () => {
		const net = breakdown?.network as FlowDiagnostics & {
			apis?: Array<ApiReliability & { endpoint: string; total: number; latency: QuantileSummary; serverMs: QuantileSummary; networkMs: QuantileSummary; failureRatePct: number; dedupRatePct: number }>;
			origins?: {
				hasOriginData: boolean;
				primary: { batches: number; bootTtfb: QuantileSummary; bootFirstNote: QuantileSummary; lcp: QuantileSummary; apiLatency: QuantileSummary; apiServer: QuantileSummary; apiNetwork: QuantileSummary; apiTotal: number; apiErrorRatePct: number };
				mirror: { batches: number; bootTtfb: QuantileSummary; bootFirstNote: QuantileSummary; lcp: QuantileSummary; apiLatency: QuantileSummary; apiServer: QuantileSummary; apiNetwork: QuantileSummary; apiTotal: number; apiErrorRatePct: number };
			};
			websocket?: { connect: QuantileSummary; pongRtt: QuantileSummary; resumeRecover: QuantileSummary; fgDisconnects: number; probeTimeoutReconnects: number };
			media?: Array<{ group: string; load: QuantileSummary; fails: number; failRatePct: number }>;
			httpCacheHitRatioX1000?: QuantileSummary;
			pwaHandoff?: { duration: QuantileSummary; okCount: number; failCount: number; successRatePct: number };
		} | undefined;
		if (!net) return h('div', { className: styles.empty }, t.noData);

		return h('div', { className: styles.root },
			h('div', { className: styles.cardGrid }, flowRows(net, t).map(row =>
				h('div', { key: row.label, className: styles.metricCard },
					h('div', { className: styles.metricLabel }, row.label),
					h('div', { className: styles.metricValue }, row.value),
					row.detail && h('div', { className: styles.metricMeta }, row.detail),
				),
			)),
			h('div', { className: styles.section },
				h('div', { className: styles.sectionTitle }, t.apiBreakdown),
				h('div', { className: styles.metricLabel }, t.retryHint),
				h('div', { className: styles.tableWrap },
					h('table', { className: styles.table },
						h('thead', null,
							h('tr', null,
								h('th', null, 'Endpoint'),
								h('th', null, 'Total'),
								h('th', null, 'E2E P75 / P95'),
								h('th', null, 'Server P95'),
								h('th', null, 'Net P95'),
								h('th', null, 'Fail %'),
								h('th', null, t.apiRetryRate),
								h('th', null, t.apiRecovery),
								h('th', null, '4xx / 429 / 5xx'),
								h('th', null, t.apiTimeouts),
								h('th', null, t.apiInvalidJson),
								h('th', null, t.apiNetworkRead),
								h('th', null, t.retryCauses),
								h('th', null, 'Dedup %'),
							),
						),
						h('tbody', null,
							(net.apis ?? []).map((a) => h('tr', { key: a.endpoint },
								h('td', null, a.endpoint),
								h('td', null, String(a.total)),
								h('td', null, `${fmtMs(a.latency, 'p75')} / ${fmtMs(a.latency, 'p95')}`),
								h('td', null, fmtMs(a.serverMs, 'p95')),
								h('td', null, fmtMs(a.networkMs, 'p95')),
								h('td', null, a.total ? fmtRate(a.failureRatePct) : '—'),
								h('td', null, fmtRate(a.retryRatePct) + ' (n=' + a.retrySampleCount + ')'),
								h('td', null, fmtRate(a.recoveryRatePct)),
								h('td', null, [a.err4xx, a.rateLimited, a.err5xx].join(' / ')),
								h('td', null, a.timeouts),
								h('td', null, a.invalidJson),
								h('td', null, [a.networkErrors, a.streamErrors].join(' / ')),
								h('td', null, causeCounts(a)),
								h('td', null, `${a.dedupRatePct}%`),
							)),
						),
					),
				),
			),
			net.origins?.hasOriginData && h('div', { className: styles.section },
				h('div', { className: styles.sectionTitle }, t.originComparison),
				h('div', { className: styles.tableWrap },
					h('table', { className: styles.table },
						h('thead', null,
							h('tr', null,
								h('th', null, 'Origin'),
								h('th', null, 'Batches'),
								h('th', null, 'TTFB P75'),
								h('th', null, `${t.bootFirstNote} P75`),
								h('th', null, 'LCP P75'),
								h('th', null, `${t.apiLatency} P95`),
								h('th', null, 'Server P95'),
								h('th', null, 'Net P95'),
								h('th', null, t.apiErrorRate),
							),
						),
						h('tbody', null,
							(['primary', 'mirror'] as const).map((originKey) => {
								const row = net.origins![originKey];
								return h('tr', { key: originKey },
									h('td', null, originKey === 'primary' ? t.originPrimary : t.originMirror),
									h('td', null, String(row.batches)),
									h('td', null, fmtMs(row.bootTtfb, 'p75')),
									h('td', null, fmtMs(row.bootFirstNote, 'p75')),
									h('td', null, fmtMs(row.lcp, 'p75')),
									h('td', null, fmtMs(row.apiLatency, 'p95')),
									h('td', null, fmtMs(row.apiServer, 'p95')),
									h('td', null, fmtMs(row.apiNetwork, 'p95')),
									h('td', null, row.apiTotal ? `${row.apiErrorRatePct}% (n=${row.apiTotal})` : '—'),
								);
							}),
						),
					),
				),
			),
			net.websocket && h('div', { className: styles.section },
				h('div', { className: styles.sectionTitle }, t.wsHealth),
				h('div', { className: styles.cardGrid },
					h('div', { className: styles.metricCard },
						h('div', { className: styles.metricLabel }, 'Connect P75'),
						h('div', { className: styles.metricValue }, fmtMs(net.websocket.connect, 'p75')),
					),
					h('div', { className: styles.metricCard },
						h('div', { className: styles.metricLabel }, 'Pong RTT P75'),
						h('div', { className: styles.metricValue }, fmtMs(net.websocket.pongRtt, 'p75')),
					),
					h('div', { className: styles.metricCard },
						h('div', { className: styles.metricLabel }, 'Resume Recover P75'),
						h('div', { className: styles.metricValue }, fmtMs(net.websocket.resumeRecover, 'p75')),
					),
					h('div', { className: styles.metricCard },
						h('div', { className: styles.metricLabel }, t.wsDisconnects),
						h('div', { className: styles.metricValue }, `${net.websocket.fgDisconnects} / probe:${net.websocket.probeTimeoutReconnects}`),
					),
				),
			),
			h('div', { className: styles.section },
				h('div', { className: styles.sectionTitle }, t.mediaHealth),
				h('div', { className: styles.cardGrid },
					(net.media ?? []).map((m) => h('div', { key: m.group, className: styles.metricCard },
						h('div', { className: styles.metricLabel }, `Media: ${m.group}`),
						h('div', { className: styles.metricValue }, fmtMs(m.load, 'p75')),
						h('div', { className: styles.metricMeta }, `Fail: ${m.fails} (${m.failRatePct}%)`),
					)),
					h('div', { className: styles.metricCard },
						h('div', { className: styles.metricLabel }, 'HTTP Cache Hit P75'),
						h('div', { className: styles.metricValue }, fmtRatioPct(net.httpCacheHitRatioX1000)),
					),
					net.pwaHandoff && h('div', { className: styles.metricCard },
						h('div', { className: styles.metricLabel }, t.pwaHandoff),
						h('div', { className: styles.metricValue }, `${net.pwaHandoff.successRatePct}%`),
						h('div', { className: styles.metricMeta }, `P75: ${fmtMs(net.pwaHandoff.duration, 'p75')} (${net.pwaHandoff.okCount}/${net.pwaHandoff.okCount + net.pwaHandoff.failCount})`),
					),
				),
			),
		);
	};

	const renderServerErrorsTab = () => {
		const srv = breakdown?.serverErrors as {
			partial?: boolean;
			runtime?: RuntimeDiagnostics | null;
			totalCount?: number;
			fatalCount?: number;
			uniqueFingerprints?: number;
			byLogger?: Array<{ logger: string; count: number; unique: number }>;
			items?: Array<{
				fingerprint: string;
				level: 'error' | 'fatal';
				logger: string;
				errorType: string;
				sampleMessage: string;
				stack: string;
				count: number;
				lastSeen: string;
				lastVersion: string;
			}>;
		} | undefined;
		if (!srv) return h('div', { className: styles.empty }, t.noData);
		const items = srv.items ?? [];
		const byLogger = srv.byLogger ?? [];

		return h('div', { className: styles.root },
			h('div', { className: styles.cardGrid },
				h('div', { className: styles.metricCard },
					h('div', { className: styles.metricLabel }, t.serverErrorsTotal),
					h('div', { className: styles.metricValue }, String(srv.totalCount ?? 0)),
				),
				h('div', { className: styles.metricCard },
					h('div', { className: styles.metricLabel }, t.serverErrorsFatal),
					h('div', { className: styles.metricValue },
						String(srv.fatalCount ?? 0),
						(srv.fatalCount ?? 0) > 0 ? h('span', { className: styles.badgeWarn, style: { marginLeft: '6px' } }, '!') : null,
					),
				),
				h('div', { className: styles.metricCard },
					h('div', { className: styles.metricLabel }, t.serverErrorsUnique),
					h('div', { className: styles.metricValue }, String(srv.uniqueFingerprints ?? 0)),
				),
			),
			(srv.partial || !srv.runtime) && h('div', { className: styles.metricLabel }, t.partialData),
			srv.runtime && h('div', { className: styles.section },
				h('div', { className: styles.sectionTitle }, t.runtime),
				!srv.runtime.trend.length && h('div', { className: styles.empty }, t.noData),
				srv.runtime.apis.length > 0 && h('div', { className: styles.tableWrap, style: { maxHeight: '48vh' } },
					h('table', { className: styles.table },
						h('thead', null, h('tr', null,
							h('th', null, 'Endpoint'), h('th', null, 'Total'), h('th', null, '4xx / 429 / 5xx'),
							h('th', null, 'P95'), h('th', null, t.apiFailures),
						)),
						h('tbody', null, srv.runtime.apis.map(a =>
							h('tr', { key: a.endpoint },
								h('td', null, a.endpoint), h('td', null, a.total),
								h('td', null, [a.err4xx, a.rateLimited, a.err5xx].join(' / ')),
								h('td', null, a.latency.count ? a.latency.p95 + 'ms' : '—'),
								h('td', null, Object.entries(a.failureStages).map(([k, n]) => k + ' × ' + n).join(', ')),
							),
						)),
					),
				),
				h('details', null,
					h('summary', null, t.collectionHealth),
					runtimeRows(srv.runtime).map(row => h('div', { key: row.label, className: styles.profileRow },
						h('span', null, row.label), h('span', null, row.value),
					)),
				),
			),
			byLogger.length > 0 && h('div', { className: styles.section },
				h('div', { className: styles.sectionTitle }, t.serverErrorsByLogger),
				h('div', { className: styles.profileGrid },
					byLogger.slice(0, 12).map((row) => h('div', { key: row.logger, className: styles.profileCard },
						h('div', { className: styles.profileRow },
							h('span', { className: styles.profileKey }, row.logger),
							h('span', { className: styles.profileVal }, `${row.count} (${row.unique})`),
						),
					)),
				),
			),
			h('div', { className: styles.section },
				h('div', { className: styles.sectionTitle },
					h('span', null, t.serverErrorsTitle),
					h(PakkiButton, {
						disabled: clearingServerErrors || items.length === 0,
						onClick: () => { void handleClearServerErrors(); },
					}, h('i', { className: 'ti ti-trash' }), ' ', t.clearServerErrors),
				),
				h('div', { className: styles.metricLabel }, t.serverErrorsHint),
				items.length === 0
					? h('div', { className: styles.empty }, srv.partial ? t.noData : t.noServerErrors)
					: h('div', { className: styles.serverErrList },
						items.map((item) => h('div', { key: item.fingerprint, className: styles.serverErrItem },
							h('div', { className: styles.serverErrHead },
								h('div', { className: styles.serverErrMeta },
									h('span', { className: item.level === 'fatal' ? styles.badgeWarn : styles.badgeMuted }, item.level.toUpperCase()),
									h('strong', null, item.logger),
									h('span', null, item.errorType),
									h('span', { className: styles.badgeMuted }, `v${item.lastVersion}`),
								),
								h('div', { className: styles.serverErrMeta },
									h('strong', null, `x${item.count}`),
									h('span', { className: styles.metricLabel }, item.lastSeen.replace('T', ' ').slice(0, 19)),
								),
							),
							h('div', { className: styles.serverErrMsg }, item.sampleMessage),
							item.stack && h('details', null,
								h('summary', { className: styles.metricLabel, style: { cursor: 'pointer' } }, 'Stack trace'),
								h('pre', { className: styles.serverErrStack }, item.stack),
							),
						)),
					),
			),
		);
	};

	return h(PakkiPageWithHeader, {
		metadata,
		tabs: headerTabs,
		tab,
		actions: headerActions,
		onTabChange: (next) => setTab(next as TelemetryTabKey),
	},
	h('div', { className: styles.root, 'data-pakki-admin-telemetry': 'true' },
		h('div', { className: styles.toolbar },
			h('div', { className: styles.filters },
				h('select', {
					className: styles.select,
					value: range,
					onChange: (e: Event) => setRange((e.target as HTMLSelectElement).value as RangeKey),
				},
				h('option', { value: '24h' }, t.range24h),
				h('option', { value: '7d' }, t.range7d),
				h('option', { value: '30d' }, t.range30d),
				),
				tab !== 'server-errors' && h('select', {
					className: styles.select,
					value: client,
					onChange: (e: Event) => setClient((e.target as HTMLSelectElement).value as typeof CLIENT_OPTIONS[number]),
				}, CLIENT_OPTIONS.map((v) => h('option', { key: v, value: v },
					v === 'all'
						? `${t.client}: ${t.all}`
						: v === 'all-pc'
							? `${t.client}: ${t.allPc}`
							: v === 'all-mobile'
								? `${t.client}: ${t.allMobile}`
								: v,
				))),
				tab !== 'server-errors' && h('select', {
					className: styles.select,
					value: platform,
					onChange: (e: Event) => setPlatform((e.target as HTMLSelectElement).value as typeof PLATFORM_OPTIONS[number]),
				}, PLATFORM_OPTIONS.map((v) => h('option', { key: v, value: v }, v === 'all' ? `${t.platform}: ${t.all}` : v))),
				tab !== 'server-errors' && h('select', {
					className: styles.select,
					value: netClass,
					onChange: (e: Event) => setNetClass((e.target as HTMLSelectElement).value as typeof NET_OPTIONS[number]),
				}, NET_OPTIONS.map((v) => h('option', { key: v, value: v }, v === 'all' ? `${t.network}: ${t.all}` : v))),
			),
		),
		showOps && h('div', { className: styles.opsPanel },
			h('div', { className: styles.sectionTitle }, t.opsSettings),
			h('div', { className: styles.opsRow },
				h('div', { className: styles.opsField },
					h('label', null, t.sampleRate),
					h('input', {
						type: 'number',
						step: '0.05',
						min: '0',
						max: '1',
						value: opsSampleRate,
						onChange: (e: Event) => setOpsSampleRate((e.target as HTMLInputElement).value),
					}),
				),
				h('div', { className: styles.opsField },
					h('label', null, t.retentionDays),
					h('input', {
						type: 'number',
						step: '1',
						min: '1',
						max: '90',
						value: opsRetentionDays,
						onChange: (e: Event) => setOpsRetentionDays((e.target as HTMLInputElement).value),
					}),
				),
				h(PakkiButton, {
					primary: true,
					disabled: savingOps,
					onClick: () => { void handleSaveOps(); },
				}, pakkiI18n.ts.save),
			),
			h('div', { className: styles.metricLabel }, t.sampleRateHint),
		),
		loading
			? h(PakkiLoading)
			: tab === 'overview'
				? renderOverviewTab()
				: tab === 'versions'
					? renderVersionsTab()
					: tab === 'performance'
						? renderPerformanceTab()
						: tab === 'interaction'
							? renderInteractionTab()
							: tab === 'network'
								? renderNetworkTab()
								: renderServerErrorsTab(),
	));
}
