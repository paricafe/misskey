/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useMemo, useState } from 'react';
import { pakkiApi, pakkiApiGet } from '../../../core/api-client.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../../core/host-context.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { formatPakkiNumber } from '../../../note/pakki-note-actions.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiSelect } from '../../../ui/PakkiSelect.js';
import { buildActivityHeatmap, buildRetentionChartData } from '../../community/about/chart-builders.js';
import { PakkiBarChart, PakkiMatrixHeatmap } from '../../shared/PakkiCharts.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { PakkiNumberDiff } from '../shared/PakkiNumberDiff.js';
import { buildDailyPoints } from './overview-shared.js';
import styles from './pakki-admin-overview.module.scss';
import telemetryStyles from './pakki-admin-telemetry.module.scss';
import type { PakkiHeatmapCell, PakkiLineChartSeries } from '../../shared/PakkiCharts.js';
import type { PakkiHeatmapSrc } from '../../community/about/chart-builders.js';
import type { PakkiSelectItem } from '../../../ui/PakkiSelect.js';
import type * as Misskey from 'misskey-js';

const HEATMAP_WEEKS = 25;

type ClientWindowKey = 'online' | 'dau' | 'wau';

function splitPercentages(counts: readonly number[]): number[] {
	const total = counts.reduce((sum, n) => sum + Math.max(0, n), 0);
	if (total <= 0) {
		return counts.map(() => 0);
	}
	const raw = counts.map((n) => (Math.max(0, n) / total) * 100);
	const floored = raw.map((v) => Math.floor(v));
	let remainder = 100 - floored.reduce((sum, v) => sum + v, 0);
	const order = raw
		.map((v, idx) => ({ idx, frac: v - floored[idx], count: counts[idx] }))
		.filter((item) => item.count > 0)
		.sort((a, b) => b.frac - a.frac);
	for (let i = 0; i < order.length && remainder > 0; i++) {
		floored[order[i].idx] += 1;
		remainder -= 1;
	}
	return floored;
}

function isValidClientUsageStats(raw: unknown): raw is Misskey.entities.AdminClientUsageStatsResponse {
	if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return false;
	const candidate = raw as Partial<Misskey.entities.AdminClientUsageStatsResponse>;
	return candidate.online?.ui != null && candidate.dau?.ui != null && candidate.wau?.ui != null;
}

export function OverviewStats() {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const [stats, setStats] = useState<Misskey.entities.StatsResponse | null>(null);
	const [onlineUsersCount, setOnlineUsersCount] = useState(0);
	const [clientStats, setClientStats] = useState<Misskey.entities.AdminClientUsageStatsResponse | null>(null);
	const [telemetrySummary, setTelemetrySummary] = useState<Misskey.entities.AdminTelemetrySummaryResponse | null>(null);
	const [clientWindow, setClientWindow] = useState<ClientWindowKey>('dau');
	const [usersDiff, setUsersDiff] = useState<number | null>(null);
	const [notesDiff, setNotesDiff] = useState<number | null>(null);
	const [fetchedEmojisCount, setFetchedEmojisCount] = useState<number>(0);
	const [fetching, setFetching] = useState(true);
	const [error, setError] = useState(false);

	useEffect(() => {
		let cancelled = false;
		setFetching(true);
		setError(false);

		void (async () => {
			try {
				const [_stats, onlineRes, _clientStats, _telemetrySummary] = await Promise.all([
					pakkiApiGet<Misskey.entities.StatsResponse>('stats'),
					pakkiApiGet<{ count?: number }>('get-online-users-count'),
					pakkiApi<Misskey.entities.AdminClientUsageStatsResponse>('admin/client-usage-stats', {}).catch(() => null),
					pakkiApi<Misskey.entities.AdminTelemetrySummaryResponse>('admin/telemetry/summary', { range: '24h' }).catch(() => null),
				]);
				if (cancelled) return;
				setStats(_stats);
				setOnlineUsersCount(typeof onlineRes?.count === 'number' ? onlineRes.count : 0);
				setClientStats(isValidClientUsageStats(_clientStats) ? _clientStats : null);
				setTelemetrySummary(_telemetrySummary);
				setFetching(false);

				void pakkiApiGet<Misskey.entities.ChartsUsersResponse>('charts/users', { limit: 2, span: 'day' })
					.then((chart) => {
						if (!cancelled && chart?.local?.total?.[1] != null) {
							setUsersDiff(_stats.originalUsersCount - chart.local.total[1]);
						}
					})
					.catch(() => {});

				void pakkiApiGet<Misskey.entities.ChartsNotesResponse>('charts/notes', { limit: 2, span: 'day' })
					.then((chart) => {
						if (!cancelled && chart?.local?.total?.[1] != null) {
							setNotesDiff(_stats.originalNotesCount - chart.local.total[1]);
						}
					})
					.catch(() => {});
			} catch {
				if (!cancelled) {
					setError(true);
					setFetching(false);
				}
			}
		})();

		if (snapshot?.customEmojisCount == null) {
			void pakkiApiGet<{ emojis?: Misskey.entities.EmojiSimple[] }>('emojis', {})
				.then((res) => {
					if (!cancelled) {
						setFetchedEmojisCount(Array.isArray(res?.emojis) ? res.emojis.length : 0);
					}
				})
				.catch(() => {});
		}

		return () => {
			cancelled = true;
		};
	}, [snapshot?.customEmojisCount]);

	if (fetching) {
		return h(PakkiLoading);
	}
	if (error || stats == null) {
		return h(PakkiResult, { type: 'error' });
	}

	const emojisCount = snapshot?.customEmojisCount ?? fetchedEmojisCount;

	const cards = [
		{
			key: 'users',
			cls: styles.statUsers,
			icon: 'ti ti-users',
			value: stats.originalUsersCount,
			diff: usersDiff,
			label: pakkiI18n.ts.users,
		},
		{
			key: 'notes',
			cls: styles.statNotes,
			icon: 'ti ti-pencil',
			value: stats.originalNotesCount,
			diff: notesDiff,
			label: pakkiI18n.ts.notes,
		},
		{
			key: 'instances',
			cls: styles.statInstances,
			icon: 'ti ti-planet',
			value: stats.instances,
			diff: null,
			label: pakkiI18n.ts.instances,
		},
		{
			key: 'emojis',
			cls: styles.statEmojis,
			icon: 'ti ti-icons',
			value: emojisCount,
			diff: null,
			label: pakkiI18n.ts.customEmojis,
		},
		{
			key: 'online',
			cls: styles.statOnline,
			icon: 'ti ti-access-point',
			value: onlineUsersCount,
			diff: null,
			label: pakkiI18n.ts.online,
		},
	];

	const activeClientWindow = clientStats?.[clientWindow] ?? null;
	const uiPcts = activeClientWindow
		? splitPercentages([activeClientWindow.ui.pakki, activeClientWindow.ui.classic])
		: [0, 0];
	const platPcts = activeClientWindow
		? splitPercentages([activeClientWindow.platform.web, activeClientWindow.platform.pwa, activeClientWindow.platform.app])
		: [0, 0, 0];
	const devicePcts = activeClientWindow?.device
		? splitPercentages([activeClientWindow.device.pc, activeClientWindow.device.mobile])
		: [0, 0];
	const clientBreakdownCells = activeClientWindow?.clients
		? [
			{ key: 'pakkiWebPc', label: `${pakkiI18n.ts.pakki} ${pakkiI18n.ts._pakki.adminPlatformWeb} ${pakkiI18n.ts._telemetry.devicePc}`, value: activeClientWindow.clients.pakkiWebPc },
			{ key: 'pakkiWebMobile', label: `${pakkiI18n.ts.pakki} ${pakkiI18n.ts._pakki.adminPlatformWeb} ${pakkiI18n.ts._telemetry.deviceMobile}`, value: activeClientWindow.clients.pakkiWebMobile },
			{ key: 'pakkiPwaPc', label: `${pakkiI18n.ts.pakki} ${pakkiI18n.ts._pakki.adminPlatformPwa} ${pakkiI18n.ts._telemetry.devicePc}`, value: activeClientWindow.clients.pakkiPwaPc },
			{ key: 'pakkiPwaMobile', label: `${pakkiI18n.ts.pakki} ${pakkiI18n.ts._pakki.adminPlatformPwa} ${pakkiI18n.ts._telemetry.deviceMobile}`, value: activeClientWindow.clients.pakkiPwaMobile },
			{ key: 'classicWebPc', label: `Classic ${pakkiI18n.ts._pakki.adminPlatformWeb} ${pakkiI18n.ts._telemetry.devicePc}`, value: activeClientWindow.clients.classicWebPc },
			{ key: 'classicWebMobile', label: `Classic ${pakkiI18n.ts._pakki.adminPlatformWeb} ${pakkiI18n.ts._telemetry.deviceMobile}`, value: activeClientWindow.clients.classicWebMobile },
			{ key: 'classicPwaPc', label: `Classic ${pakkiI18n.ts._pakki.adminPlatformPwa} ${pakkiI18n.ts._telemetry.devicePc}`, value: activeClientWindow.clients.classicPwaPc },
			{ key: 'classicPwaMobile', label: `Classic ${pakkiI18n.ts._pakki.adminPlatformPwa} ${pakkiI18n.ts._telemetry.deviceMobile}`, value: activeClientWindow.clients.classicPwaMobile },
		]
		: [];
	const windowTabs: readonly { key: ClientWindowKey; label: string }[] = [
		{ key: 'online', label: pakkiI18n.ts._pakki.adminWindow10m },
		{ key: 'dau', label: pakkiI18n.ts._pakki.adminWindow24h },
		{ key: 'wau', label: pakkiI18n.ts._pakki.adminWindow7d },
	];

	return h('div', { className: styles.statsContainer },
		h('div', { className: styles.statsGrid, 'data-pakki-overview-stats': 'true' },
			cards.map((card) => h('div', {
				key: card.key,
				className: cx('_panel', styles.statCard, card.cls),
			},
			h('div', { className: styles.statIcon },
				h('i', { className: card.icon, 'aria-hidden': true }),
			),
			h('div', { className: styles.statBody },
				h('div', { className: styles.statValue },
					h('span', null, formatPakkiNumber(card.value)),
					card.diff != null && h('span', { className: styles.statDiff },
						h(PakkiNumberDiff, { value: card.diff, title: pakkiI18n.ts.dayOverDayChanges }),
					),
				),
				h('div', { className: styles.statLabel }, card.label),
			),
			)),
		),
		activeClientWindow != null && h('div', {
			className: cx('_panel', styles.clientCard),
			'data-pakki-client-usage-stats': 'true',
		},
		h('div', { className: styles.clientHead },
			h('div', { className: styles.clientTitle },
				h('span', { className: styles.clientIcon },
					h('i', { className: 'ti ti-layout-board-split', 'aria-hidden': true }),
				),
				h('span', null, pakkiI18n.ts._pakki.adminClientDistribution),
			),
			h('div', { className: styles.windowTabs, role: 'tablist' },
				windowTabs.map((tab) => h('button', {
					key: tab.key,
					type: 'button',
					role: 'tab',
					'aria-selected': clientWindow === tab.key,
					'data-client-window': tab.key,
					className: cx('_button', styles.windowTab, clientWindow === tab.key && styles.windowTabActive),
					onClick: () => setClientWindow(tab.key),
				}, tab.label)),
			),
		),
		h('div', { className: styles.dimBlock },
			h('div', { className: styles.dimHeader },
				h('span', { className: styles.dimLabel }, pakkiI18n.ts._pakki.adminUiEdition),
				h('span', { className: styles.dimSub }, formatPakkiNumber(activeClientWindow.ui.total)),
			),
			h('div', { className: styles.ratioTrack },
				h('div', { className: cx(styles.segBar, styles.barPakki), style: { width: `${uiPcts[0]}%` } }),
				h('div', { className: cx(styles.segBar, styles.barClassic), style: { width: `${uiPcts[1]}%` } }),
			),
			h('div', { className: styles.legendRow },
				h('div', { className: styles.legendItems },
					h('span', { className: styles.legItem },
						h('span', { className: cx(styles.dot, styles.barPakki) }),
						h('span', { className: styles.legName }, pakkiI18n.ts.pakki),
						h('span', { className: styles.legVal }, formatPakkiNumber(activeClientWindow.ui.pakki)),
						h('span', { className: styles.legPct }, `(${uiPcts[0]}%)`),
					),
					h('span', { className: styles.legItem },
						h('span', { className: cx(styles.dot, styles.barClassic) }),
						h('span', { className: styles.legName }, pakkiI18n.ts._pakki.adminClassicVue),
						h('span', { className: styles.legVal }, formatPakkiNumber(activeClientWindow.ui.classic)),
						h('span', { className: styles.legPct }, `(${uiPcts[1]}%)`),
					),
				),
				h('span', { className: styles.pillHint }, `${pakkiI18n.ts._pakki.adminDualUiUsers} ${activeClientWindow.ui.both}`),
			),
		),
		h('div', { className: styles.dimBlock },
			h('div', { className: styles.dimHeader },
				h('span', { className: styles.dimLabel }, pakkiI18n.ts._pakki.adminAccessPlatform),
				h('span', { className: styles.dimSub }, formatPakkiNumber(activeClientWindow.platform.total)),
			),
			h('div', { className: styles.ratioTrack },
				h('div', { className: cx(styles.segBar, styles.barWeb), style: { width: `${platPcts[0]}%` } }),
				h('div', { className: cx(styles.segBar, styles.barPwa), style: { width: `${platPcts[1]}%` } }),
				h('div', { className: cx(styles.segBar, styles.barApp), style: { width: `${platPcts[2]}%` } }),
			),
			h('div', { className: styles.legendRow },
				h('div', { className: styles.legendItems },
					h('span', { className: styles.legItem },
						h('span', { className: cx(styles.dot, styles.barWeb) }),
						h('span', { className: styles.legName }, pakkiI18n.ts._pakki.adminPlatformWeb),
						h('span', { className: styles.legVal }, formatPakkiNumber(activeClientWindow.platform.web)),
						h('span', { className: styles.legPct }, `(${platPcts[0]}%)`),
					),
					h('span', { className: styles.legItem },
						h('span', { className: cx(styles.dot, styles.barPwa) }),
						h('span', { className: styles.legName }, pakkiI18n.ts._pakki.adminPlatformPwa),
						h('span', { className: styles.legVal }, formatPakkiNumber(activeClientWindow.platform.pwa)),
						h('span', { className: styles.legPct }, `(${platPcts[1]}%)`),
					),
					h('span', { className: styles.legItem },
						h('span', { className: cx(styles.dot, styles.barApp) }),
						h('span', { className: styles.legName }, pakkiI18n.ts._pakki.adminPlatformApp),
						h('span', { className: styles.legVal }, formatPakkiNumber(activeClientWindow.platform.app)),
						h('span', { className: styles.legPct }, `(${platPcts[2]}%)`),
					),
				),
				h('span', { className: styles.pillHint }, `${pakkiI18n.ts._pakki.adminPakkiInPwa} ${activeClientWindow.platform.pakkiPwa}/${activeClientWindow.platform.pwa}`),
			),
		),
		activeClientWindow.device != null && h('div', { className: styles.dimBlock },
			h('div', { className: styles.dimHeader },
				h('span', { className: styles.dimLabel }, pakkiI18n.ts._telemetry.deviceFormFactor),
				h('span', { className: styles.dimSub }, formatPakkiNumber(activeClientWindow.device.total)),
			),
			h('div', { className: styles.ratioTrack },
				h('div', { className: cx(styles.segBar, styles.barPc), style: { width: `${devicePcts[0]}%` } }),
				h('div', { className: cx(styles.segBar, styles.barMobile), style: { width: `${devicePcts[1]}%` } }),
			),
			h('div', { className: styles.legendRow },
				h('div', { className: styles.legendItems },
					h('span', { className: styles.legItem },
						h('span', { className: cx(styles.dot, styles.barPc) }),
						h('span', { className: styles.legName }, pakkiI18n.ts._telemetry.devicePc),
						h('span', { className: styles.legVal }, formatPakkiNumber(activeClientWindow.device.pc)),
						h('span', { className: styles.legPct }, `(${devicePcts[0]}%)`),
					),
					h('span', { className: styles.legItem },
						h('span', { className: cx(styles.dot, styles.barMobile) }),
						h('span', { className: styles.legName }, pakkiI18n.ts._telemetry.deviceMobile),
						h('span', { className: styles.legVal }, formatPakkiNumber(activeClientWindow.device.mobile)),
						h('span', { className: styles.legPct }, `(${devicePcts[1]}%)`),
					),
				),
				h('span', { className: styles.pillHint }, `${pakkiI18n.ts._telemetry.dualDeviceUsers} ${activeClientWindow.device.both}`),
			),
		),
		clientBreakdownCells.length > 0 && h('div', { className: styles.clientMatrix },
			clientBreakdownCells.map((cell) => h('div', { key: cell.key, className: styles.clientMatrixCell },
				h('span', { className: styles.clientMatrixLabel }, cell.label),
				h('span', { className: styles.clientMatrixVal }, formatPakkiNumber(cell.value)),
			)),
		),
		h('div', { className: styles.footnoteRow },
			h('span', null, pakkiI18n.ts._pakki.adminClientStatsFootnote),
		),
		),
		telemetrySummary?.headline != null && h('div', { className: telemetryStyles.summaryCard },
			h('div', { className: telemetryStyles.summaryHeader },
				h('div', { className: telemetryStyles.summaryTitle },
					h('i', { className: 'ti ti-activity' }),
					h('span', null, pakkiI18n.ts._telemetry.summaryTitle),
					telemetrySummary.regressedCount > 0
						? h('span', { className: telemetryStyles.badgeWarn }, pakkiI18n.tsx._telemetry.regressedCount({ count: telemetrySummary.regressedCount }))
						: h('span', { className: telemetryStyles.badgeOk }, pakkiI18n.ts._telemetry.healthy),
				),
				h('a', {
					href: '/admin/telemetry',
					className: '_link',
					style: { fontSize: '12px' },
					onClick: (ev: MouseEvent) => {
						if (bridge?.actions?.navigate) {
							ev.preventDefault();
							bridge.actions.navigate('/admin/telemetry');
						}
					},
				}, pakkiI18n.ts._telemetry.openDashboard, ' →'),
			),
			h('div', { className: telemetryStyles.summaryGrid },
				h('div', { className: telemetryStyles.summaryCell },
					h('span', { className: telemetryStyles.summaryCellLabel }, `${pakkiI18n.ts._telemetry.bootFirstNote} P75`),
					h('span', { className: telemetryStyles.summaryCellValue }, telemetrySummary.headline.bootFirstNote.count > 0 ? `${telemetrySummary.headline.bootFirstNote.p75}ms` : '—'),
				),
				h('div', { className: telemetryStyles.summaryCell },
					h('span', { className: telemetryStyles.summaryCellLabel }, `${pakkiI18n.ts._telemetry.inp} P75`),
					h('span', { className: telemetryStyles.summaryCellValue }, telemetrySummary.headline.inp.count > 0 ? `${telemetrySummary.headline.inp.p75}ms` : '—'),
				),
				h('div', { className: telemetryStyles.summaryCell },
					h('span', { className: telemetryStyles.summaryCellLabel }, `${pakkiI18n.ts._telemetry.apiLatency} P95`),
					h('span', { className: telemetryStyles.summaryCellValue }, telemetrySummary.headline.apiLatency.count > 0 ? `${telemetrySummary.headline.apiLatency.p95}ms` : '—'),
				),
				h('div', { className: telemetryStyles.summaryCell },
					h('span', { className: telemetryStyles.summaryCellLabel }, pakkiI18n.ts._telemetry.apiErrorRate),
					h('span', { className: telemetryStyles.summaryCellValue }, `${telemetrySummary.headline.apiErrorRatePct}%`),
				),
			),
		),
	);
}

export function OverviewActiveUsers() {
	const [series, setSeries] = useState<PakkiLineChartSeries[]>([]);
	const [fetching, setFetching] = useState(true);

	useEffect(() => {
		let cancelled = false;
		setFetching(true);

		void pakkiApiGet<Misskey.entities.ChartsActiveUsersResponse>('charts/active-users', {
			limit: 7,
			span: 'day',
		}).then((raw) => {
			if (cancelled || !raw) return;
			const now = new Date();
			setSeries([
				{
					key: 'read',
					label: pakkiI18n.ts._pakki.adminRead,
					color: '#3498db',
					points: buildDailyPoints(Array.isArray(raw.read) ? raw.read : [], now),
				},
				{
					key: 'write',
					label: pakkiI18n.ts._pakki.adminWrite,
					color: '#2ecc71',
					points: buildDailyPoints(Array.isArray(raw.write) ? raw.write : [], now),
				},
			]);
			setFetching(false);
		}).catch(() => {
			if (!cancelled) {
				setSeries([]);
				setFetching(false);
			}
		});

		return () => {
			cancelled = true;
		};
	}, []);

	return h('div', { className: cx('_panel', styles.widgetPanel), 'data-pakki-overview-active-users': 'true' },
		h(PakkiBarChart, {
			series,
			loading: fetching,
			hideLegend: true,
		}),
	);
}

export function OverviewHeatmap() {
	const [src, setSrc] = useState<PakkiHeatmapSrc>('active-users');
	const [heatmap, setHeatmap] = useState<{ cols: string[]; rows: string[]; cells: PakkiHeatmapCell[] }>({
		cols: [],
		rows: [],
		cells: [],
	});
	const [fetching, setFetching] = useState(true);

	const srcItems = useMemo<readonly PakkiSelectItem<PakkiHeatmapSrc>[]>(() => [
		{ label: pakkiI18n.ts._charts.activeUsers, value: 'active-users' },
		{ label: pakkiI18n.ts.notes, value: 'notes' },
		{ label: pakkiI18n.ts._pakki.apRequestsInboxReceived, value: 'ap-requests-inbox-received' },
		{ label: pakkiI18n.ts._pakki.apRequestsDeliverSucceeded, value: 'ap-requests-deliver-succeeded' },
		{ label: pakkiI18n.ts._pakki.apRequestsDeliverFailed, value: 'ap-requests-deliver-failed' },
	], []);

	useEffect(() => {
		let cancelled = false;
		setFetching(true);
		const limit = 7 * HEATMAP_WEEKS;

		const load = async (): Promise<number[]> => {
			if (src === 'active-users') {
				const raw = await pakkiApiGet<Misskey.entities.ChartsActiveUsersResponse>('charts/active-users', { limit, span: 'day' });
				return Array.isArray(raw?.readWrite) ? raw.readWrite : [];
			}
			if (src === 'notes') {
				const raw = await pakkiApi<Misskey.entities.ChartsNotesResponse>('charts/notes', { limit, span: 'day' });
				return Array.isArray(raw?.local?.inc) ? raw.local.inc : [];
			}
			const raw = await pakkiApi<Misskey.entities.ChartsApRequestResponse>('charts/ap-request', { limit, span: 'day' });
			if (src === 'ap-requests-inbox-received') return Array.isArray(raw?.inboxReceived) ? raw.inboxReceived : [];
			if (src === 'ap-requests-deliver-succeeded') return Array.isArray(raw?.deliverSucceeded) ? raw.deliverSucceeded : [];
			return Array.isArray(raw?.deliverFailed) ? raw.deliverFailed : [];
		};

		void load().then((values) => {
			if (!cancelled) {
				setHeatmap(buildActivityHeatmap(values));
				setFetching(false);
			}
		}).catch(() => {
			if (!cancelled) {
				setHeatmap({ cols: [], rows: [], cells: [] });
				setFetching(false);
			}
		});

		return () => {
			cancelled = true;
		};
	}, [src]);

	return h('div', { className: cx('_panel', styles.widgetPanel), 'data-pakki-overview-heatmap': 'true' },
		h('div', { className: styles.selectRow },
			h(PakkiSelect<PakkiHeatmapSrc>, {
				value: src,
				items: srcItems,
				small: true,
				ariaLabel: pakkiI18n.ts._pakki.adminHeatmapSource,
				onChange: setSrc,
			}),
		),
		h(PakkiMatrixHeatmap, {
			cols: heatmap.cols,
			rows: heatmap.rows,
			cells: heatmap.cells,
			loading: fetching,
		}),
	);
}

export function OverviewRetention() {
	const [heatmap, setHeatmap] = useState<{ cols: string[]; rows: string[]; cells: PakkiHeatmapCell[] }>({
		cols: [],
		rows: [],
		cells: [],
	});
	const [fetching, setFetching] = useState(true);

	useEffect(() => {
		let cancelled = false;
		setFetching(true);

		void pakkiApi<Misskey.entities.RetentionResponse>('retention', {})
			.then((raw) => {
				if (cancelled) return;
				const parsed = buildRetentionChartData(Array.isArray(raw) ? raw : []);
				setHeatmap(parsed.heatmap);
				setFetching(false);
			})
			.catch(() => {
				if (!cancelled) {
					setHeatmap({ cols: [], rows: [], cells: [] });
					setFetching(false);
				}
			});

		return () => {
			cancelled = true;
		};
	}, []);

	return h('div', { className: cx('_panel', styles.widgetPanel), 'data-pakki-overview-retention': 'true' },
		h(PakkiMatrixHeatmap, {
			cols: heatmap.cols,
			rows: heatmap.rows,
			cells: heatmap.cells,
			loading: fetching,
		}),
	);
}
