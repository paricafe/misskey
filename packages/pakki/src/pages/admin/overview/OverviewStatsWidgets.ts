/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useMemo, useState } from 'react';
import { pakkiApi, pakkiApiGet } from '../../../core/api-client.js';
import { useOptionalPakkiSnapshot } from '../../../core/host-context.js';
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
import type { PakkiHeatmapCell, PakkiLineChartSeries } from '../../shared/PakkiCharts.js';
import type { PakkiHeatmapSrc } from '../../community/about/chart-builders.js';
import type { PakkiSelectItem } from '../../../ui/PakkiSelect.js';
import type * as Misskey from 'misskey-js';

const HEATMAP_WEEKS = 25;

export function OverviewStats() {
	const snapshot = useOptionalPakkiSnapshot();
	const [stats, setStats] = useState<Misskey.entities.StatsResponse | null>(null);
	const [onlineUsersCount, setOnlineUsersCount] = useState(0);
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
				const [_stats, onlineRes] = await Promise.all([
					pakkiApi<Misskey.entities.StatsResponse>('stats', {}),
					pakkiApiGet<{ count?: number }>('get-online-users-count'),
				]);
				if (cancelled) return;
				setStats(_stats);
				setOnlineUsersCount(typeof onlineRes?.count === 'number' ? onlineRes.count : 0);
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

	return h('div', { className: styles.statsGrid, 'data-pakki-overview-stats': 'true' },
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
	);
}

export function OverviewActiveUsers() {
	const [series, setSeries] = useState<PakkiLineChartSeries[]>([]);
	const [fetching, setFetching] = useState(true);

	useEffect(() => {
		let cancelled = false;
		setFetching(true);

		void pakkiApi<Misskey.entities.ChartsActiveUsersResponse>('charts/active-users', {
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
				const raw = await pakkiApi<Misskey.entities.ChartsActiveUsersResponse>('charts/active-users', { limit, span: 'day' });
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
