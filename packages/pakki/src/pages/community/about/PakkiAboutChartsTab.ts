/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { pakkiApi, pakkiApiGet } from '../../../core/api-client.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../../core/host-context.js';
import { formatPakkiNumber } from '../../../core/locale-format.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { usePakkiAccountDetails } from '../../../core/settings-context.js';
import { formatPakkiBytes } from '../../../note/note-context.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiSelect } from '../../../ui/PakkiSelect.js';
import {
	PakkiDoughnutChart,
	PakkiLineChart,
	PakkiMatrixHeatmap,
} from '../../shared/PakkiCharts.js';
import { usePakkiInstanceMeta } from '../../shared/use-pakki-instance-meta.js';
import styles from '../pakki-community.module.scss';
import {
	buildActiveUsersSeries,
	buildActivityHeatmap,
	buildApRequestSeries,
	buildDriveSeries,
	buildFederationSeries,
	buildNotesSeries,
	buildRetentionChartData,
	buildUsersSeries,
} from './chart-builders.js';
import type { PakkiSelectItem, PakkiSelectOption } from '../../../ui/PakkiSelect.js';
import type {
	PakkiDoughnutSlice,
	PakkiHeatmapCell,
	PakkiLineChartSeries,
} from '../../shared/PakkiCharts.js';
import type { PakkiAboutChartSrc, PakkiHeatmapSrc } from './chart-builders.js';
import type * as Misskey from 'misskey-js';

const CHART_LIMIT = 500;
const HEATMAP_WEEKS = 25;

export function PakkiAboutChartsTab() {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const account = usePakkiAccountDetails();
	const { meta } = usePakkiInstanceMeta();

	const isAdmin = Boolean(account?.isAdmin || snapshot?.user?.isAdmin);
	const isModerator = isAdmin || Boolean(account?.isModerator || snapshot?.user?.isModerator);
	const federationMode = snapshot?.federation ?? meta?.federation ?? 'all';
	const shouldShowFederation = federationMode !== 'none' || isModerator;

	const [chartSrc, setChartSrc] = useState<PakkiAboutChartSrc>('active-users');
	const [chartSpan, setChartSpan] = useState<'hour' | 'day'>('hour');
	const [lineSeries, setLineSeries] = useState<PakkiLineChartSeries[]>([]);
	const [lineLoading, setLineLoading] = useState(true);

	const [heatmapSrc, setHeatmapSrc] = useState<PakkiHeatmapSrc>('active-users');
	const [heatmapData, setHeatmapData] = useState<{ cols: string[]; rows: string[]; cells: PakkiHeatmapCell[] }>({
		cols: [],
		rows: [],
		cells: [],
	});
	const [heatmapLoading, setHeatmapLoading] = useState(true);

	const [retentionData, setRetentionData] = useState<{
		heatmap: { cols: string[]; rows: string[]; cells: PakkiHeatmapCell[] };
		lineSeries: PakkiLineChartSeries[];
	}>({
		heatmap: { cols: [], rows: [], cells: [] },
		lineSeries: [],
	});
	const [retentionLoading, setRetentionLoading] = useState(true);

	const [subSlices, setSubSlices] = useState<PakkiDoughnutSlice[]>([]);
	const [pubSlices, setPubSlices] = useState<PakkiDoughnutSlice[]>([]);
	const [fedLoading, setFedLoading] = useState(shouldShowFederation);

	const chartSpanItems = useMemo<readonly PakkiSelectItem<'hour' | 'day'>[]>(() => [
		{ value: 'hour', label: pakkiI18n.ts.perHour },
		{ value: 'day', label: pakkiI18n.ts.perDay },
	], []);

	const chartSrcItems = useMemo<readonly PakkiSelectItem<PakkiAboutChartSrc>[]>(() => {
		const items: PakkiSelectItem<PakkiAboutChartSrc>[] = [];
		if (shouldShowFederation) {
			items.push({
				type: 'group',
				label: pakkiI18n.ts.federation,
				items: [
					{ value: 'federation', label: pakkiI18n.ts._charts.federation },
					{ value: 'ap-request', label: pakkiI18n.ts._charts.apRequest },
				],
			});
		}
		items.push({
			type: 'group',
			label: pakkiI18n.ts.users,
			items: [
				{ value: 'users', label: pakkiI18n.ts._charts.usersIncDec },
				{ value: 'users-total', label: pakkiI18n.ts._charts.usersTotal },
				{ value: 'active-users', label: pakkiI18n.ts._charts.activeUsers },
			],
		});
		const notesItems: PakkiSelectOption<PakkiAboutChartSrc>[] = [
			{ value: 'notes', label: pakkiI18n.ts._charts.notesIncDec },
			{ value: 'local-notes', label: pakkiI18n.ts._charts.localNotesIncDec },
			...(shouldShowFederation ? [{ value: 'remote-notes' as const, label: pakkiI18n.ts._charts.remoteNotesIncDec }] : []),
			{ value: 'notes-total', label: pakkiI18n.ts._charts.notesTotal },
		];
		items.push({
			type: 'group',
			label: pakkiI18n.ts.notes,
			items: notesItems,
		});
		items.push({
			type: 'group',
			label: pakkiI18n.ts.drive,
			items: [
				{ value: 'drive-files', label: pakkiI18n.ts._charts.filesIncDec },
				{ value: 'drive', label: pakkiI18n.ts._charts.storageUsageIncDec },
			],
		});
		return items;
	}, [shouldShowFederation]);

	const heatmapItems = useMemo<readonly PakkiSelectItem<PakkiHeatmapSrc>[]>(() => [
		{ value: 'active-users', label: pakkiI18n.ts._charts.activeUsers },
		{ value: 'notes', label: pakkiI18n.ts.notes },
		...(shouldShowFederation
			? [
				{ value: 'ap-requests-inbox-received' as const, label: pakkiI18n.ts._pakki.apRequestsInboxReceived },
				{ value: 'ap-requests-deliver-succeeded' as const, label: pakkiI18n.ts._pakki.apRequestsDeliverSucceeded },
				{ value: 'ap-requests-deliver-failed' as const, label: pakkiI18n.ts._pakki.apRequestsDeliverFailed },
			]
			: []),
	], [shouldShowFederation]);

	useEffect(() => {
		let cancelled = false;
		setLineLoading(true);
		const params = { limit: CHART_LIMIT, span: chartSpan };

		const run = async () => {
			switch (chartSrc) {
				case 'federation':
					return buildFederationSeries(
						await pakkiApiGet<Misskey.entities.ChartsFederationResponse>('charts/federation', params),
						chartSpan,
					);
				case 'ap-request':
					return buildApRequestSeries(
						await pakkiApiGet<Misskey.entities.ChartsApRequestResponse>('charts/ap-request', params),
						chartSpan,
					);
				case 'users':
					return buildUsersSeries(
						await pakkiApiGet<Misskey.entities.ChartsUsersResponse>('charts/users', params),
						false,
						chartSpan,
					);
				case 'users-total':
					return buildUsersSeries(
						await pakkiApiGet<Misskey.entities.ChartsUsersResponse>('charts/users', params),
						true,
						chartSpan,
					);
				case 'active-users':
					return buildActiveUsersSeries(
						await pakkiApiGet<Misskey.entities.ChartsActiveUsersResponse>('charts/active-users', params),
						chartSpan,
					);
				case 'notes':
					return buildNotesSeries(
						await pakkiApiGet<Misskey.entities.ChartsNotesResponse>('charts/notes', params),
						'combined',
						chartSpan,
					);
				case 'local-notes':
					return buildNotesSeries(
						await pakkiApiGet<Misskey.entities.ChartsNotesResponse>('charts/notes', params),
						'local',
						chartSpan,
					);
				case 'remote-notes':
					return buildNotesSeries(
						await pakkiApiGet<Misskey.entities.ChartsNotesResponse>('charts/notes', params),
						'remote',
						chartSpan,
					);
				case 'notes-total':
					return buildNotesSeries(
						await pakkiApiGet<Misskey.entities.ChartsNotesResponse>('charts/notes', params),
						'total',
						chartSpan,
					);
				case 'drive':
				case 'drive-files':
					return buildDriveSeries(
						await pakkiApiGet<Misskey.entities.ChartsDriveResponse>('charts/drive', params),
						chartSrc,
						chartSpan,
					);
			}
		};

		void run()
			.then((series) => {
				if (!cancelled) {
					setLineSeries(series);
					setLineLoading(false);
				}
			})
			.catch(() => {
				if (!cancelled) {
					setLineSeries([]);
					setLineLoading(false);
				}
			});

		return () => {
			cancelled = true;
		};
	}, [chartSpan, chartSrc]);

	useEffect(() => {
		let cancelled = false;
		setHeatmapLoading(true);
		const limit = 7 * HEATMAP_WEEKS;

		const run = async (): Promise<number[]> => {
			if (heatmapSrc === 'active-users') {
				const raw = await pakkiApiGet<Misskey.entities.ChartsActiveUsersResponse>('charts/active-users', { limit, span: 'day' });
				return raw.readWrite;
			}
			if (heatmapSrc === 'notes') {
				const raw = await pakkiApi<Misskey.entities.ChartsNotesResponse>('charts/notes', { limit, span: 'day' });
				return raw.local.inc;
			}
			const raw = await pakkiApi<Misskey.entities.ChartsApRequestResponse>('charts/ap-request', { limit, span: 'day' });
			if (heatmapSrc === 'ap-requests-inbox-received') return raw.inboxReceived;
			if (heatmapSrc === 'ap-requests-deliver-succeeded') return raw.deliverSucceeded;
			return raw.deliverFailed;
		};

		void run()
			.then((values) => {
				if (!cancelled) {
					setHeatmapData(buildActivityHeatmap(values));
					setHeatmapLoading(false);
				}
			})
			.catch(() => {
				if (!cancelled) {
					setHeatmapData({ cols: [], rows: [], cells: [] });
					setHeatmapLoading(false);
				}
			});

		return () => {
			cancelled = true;
		};
	}, [heatmapSrc]);

	useEffect(() => {
		let cancelled = false;
		setRetentionLoading(true);
		void pakkiApi<Misskey.entities.RetentionResponse>('retention', {})
			.then((raw) => {
				if (!cancelled) {
					setRetentionData(buildRetentionChartData(Array.isArray(raw) ? raw : []));
					setRetentionLoading(false);
				}
			})
			.catch(() => {
				if (!cancelled) {
					setRetentionLoading(false);
				}
			});
		return () => {
			cancelled = true;
		};
	}, []);

	useEffect(() => {
		if (!shouldShowFederation) {
			setFedLoading(false);
			setSubSlices([]);
			setPubSlices([]);
			return;
		}
		let cancelled = false;
		setFedLoading(true);
		void pakkiApiGet<Misskey.entities.FederationStatsResponse>('federation/stats', { limit: 30 })
			.then((fedStats) => {
				if (cancelled) return;
				const subs: PakkiDoughnutSlice[] = fedStats.topSubInstances.map((x) => ({
					id: x.host,
					label: x.host,
					value: x.followersCount,
					color: x.themeColor ?? '#888888',
				}));
				subs.push({
					id: '__other__',
					label: `(${pakkiI18n.ts.other})`,
					value: fedStats.otherFollowersCount,
					color: '#80808080',
				});
				const pubs: PakkiDoughnutSlice[] = fedStats.topPubInstances.map((x) => ({
					id: x.host,
					label: x.host,
					value: x.followingCount,
					color: x.themeColor ?? '#888888',
				}));
				pubs.push({
					id: '__other__',
					label: `(${pakkiI18n.ts.other})`,
					value: fedStats.otherFollowingCount,
					color: '#80808080',
				});
				setSubSlices(subs);
				setPubSlices(pubs);
				setFedLoading(false);
			})
			.catch(() => {
				if (!cancelled) {
					setFedLoading(false);
				}
			});
		return () => {
			cancelled = true;
		};
	}, [shouldShowFederation]);

	const handleSelectInstanceSlice = useCallback((slice: PakkiDoughnutSlice) => {
		if (slice.id === '__other__') return;
		bridge?.actions.navigate(`/instance-info/${encodeURIComponent(slice.id)}`, { mode: 'peer' });
	}, [bridge]);

	const formatLineValue = useCallback((val: number) => (
		chartSrc === 'drive' ? formatPakkiBytes(val * 1000, 1) : formatPakkiNumber(val)
	), [chartSrc]);

	return h('div', { className: '_gaps', 'data-pakki-about-tab': 'charts' },
		h(PakkiFolder, { defaultOpen: true, label: pakkiI18n.ts.charts },
			h('div', { className: styles.chartControls },
				h('div', { className: styles.chartControlGrow },
					h(PakkiSelect<PakkiAboutChartSrc>, {
						value: chartSrc,
						items: chartSrcItems,
						onChange: setChartSrc,
					}),
				),
				h(PakkiSelect<'hour' | 'day'>, {
					value: chartSpan,
					items: chartSpanItems,
					onChange: setChartSpan,
				}),
			),
			h('div', { className: cx('_panel', styles.chartPanel) },
				h(PakkiLineChart, {
					series: lineSeries,
					loading: lineLoading,
					formatValue: formatLineValue,
				}),
			),
		),
		h(PakkiFolder, { defaultOpen: true, label: pakkiI18n.ts._pakki.activeUsersHeatmap },
			h('div', { style: { marginBottom: '12px' } },
				h(PakkiSelect<PakkiHeatmapSrc>, {
					value: heatmapSrc,
					items: heatmapItems,
					onChange: setHeatmapSrc,
				}),
			),
			h('div', { className: cx('_panel', styles.chartPanel) },
				h(PakkiMatrixHeatmap, {
					cols: heatmapData.cols,
					rows: heatmapData.rows,
					cells: heatmapData.cells,
					loading: heatmapLoading,
				}),
			),
		),
		h(PakkiFolder, { defaultOpen: true, label: pakkiI18n.ts._pakki.retentionRate },
			h('div', { className: '_gaps' },
				h('div', { className: cx('_panel', styles.chartPanel) },
					h(PakkiMatrixHeatmap, {
						cols: retentionData.heatmap.cols,
						rows: retentionData.heatmap.rows,
						cells: retentionData.heatmap.cells,
						loading: retentionLoading,
					}),
				),
				h('div', { className: cx('_panel', styles.chartPanel) },
					h(PakkiLineChart, {
						series: retentionData.lineSeries,
						loading: retentionLoading,
						formatValue: (v) => `${Math.round(v)}%`,
					}),
				),
			),
		),
		shouldShowFederation && h(PakkiFolder, { defaultOpen: true, label: pakkiI18n.ts.federation },
			h('div', { className: styles.piesGrid },
				h('div', { className: styles.pieCard },
					h('div', { className: styles.pieTitle }, pakkiI18n.ts._pakki.federationSub),
					h(PakkiDoughnutChart, {
						title: pakkiI18n.ts._pakki.federationSub,
						slices: subSlices,
						loading: fedLoading,
						onSelectSlice: handleSelectInstanceSlice,
					}),
				),
				h('div', { className: styles.pieCard },
					h('div', { className: styles.pieTitle }, pakkiI18n.ts._pakki.federationPub),
					h(PakkiDoughnutChart, {
						title: pakkiI18n.ts._pakki.federationPub,
						slices: pubSlices,
						loading: fedLoading,
						onSelectSlice: handleSelectInstanceSlice,
					}),
				),
			),
		),
	);
}
