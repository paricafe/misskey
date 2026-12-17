/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { connectPakkiChannel } from '../../../core/api-client.js';
import { useOptionalPakkiBridge } from '../../../core/host-context.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { formatPakkiNumber } from '../../../note/pakki-note-actions.js';
import { PakkiTooltip } from '../../../overlays/PakkiTooltip.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiLineChart } from '../../shared/PakkiCharts.js';
import { genAdminLocalId } from '../shared/admin-format.js';
import styles from './pakki-admin-overview.module.scss';
import type { PakkiLineChartPoint, PakkiLineChartSeries } from '../../shared/PakkiCharts.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';

export type ApQueueDomain = 'deliver' | 'inbox';

export type QueueHistoryState = {
	process: number[];
	active: number[];
	delayed: number[];
	waiting: number[];
};

const EMPTY_HISTORY: QueueHistoryState = {
	process: [],
	active: [],
	delayed: [],
	waiting: [],
};

type QueueMetricKey = keyof QueueHistoryState;

const QUEUE_CHART_META: ReadonlyArray<{ key: QueueMetricKey; title: string; color: string }> = [
	{ key: 'process', get title() { return pakkiI18n.ts._pakki.adminProcess; }, color: '#00E396' },
	{ key: 'active', get title() { return pakkiI18n.ts.active; }, color: '#00BCD4' },
	{ key: 'delayed', get title() { return pakkiI18n.ts.delayed; }, color: '#E53935' },
	{ key: 'waiting', get title() { return pakkiI18n.ts._pakki.adminWaiting; }, color: '#FFB300' },
];

export function handleAdminNavigationClick(
	ev: ReactMouseEvent<HTMLAnchorElement>,
	to: string,
	navigate: ((path: string, options?: { mode?: 'peer' | 'push' | 'replace' }) => void) | undefined,
	mode?: 'peer' | 'push' | 'replace',
): void {
	if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0 || !navigate) {
		return;
	}
	ev.preventDefault();
	navigate(to, mode ? { mode } : undefined);
}

export function buildDailyPoints(
	values: readonly number[],
	now: Date = new Date(),
): PakkiLineChartPoint[] {
	const points: PakkiLineChartPoint[] = [];
	const baseY = now.getFullYear();
	const baseM = now.getMonth();
	const baseD = now.getDate();
	for (let ago = values.length - 1; ago >= 0; ago--) {
		const dt = new Date(baseY, baseM, baseD - ago);
		points.push({
			label: `${dt.getMonth() + 1}/${dt.getDate()}`,
			value: values[ago] ?? 0,
		});
	}
	return points;
}

function appendCapped(list: readonly number[], nextValue: number, maxLen: number): number[] {
	const updated = [...list, nextValue];
	return updated.length > maxLen ? updated.slice(updated.length - maxLen) : updated;
}

export type PakkiQueueStatsStreamMonitorProps = {
	domain: ApQueueDomain;
	historyLength: number;
	cardStatus?: boolean;
};

export function PakkiQueueStatsStreamMonitor({
	domain,
	historyLength,
	cardStatus = false,
}: PakkiQueueStatsStreamMonitorProps) {
	const [counts, setCounts] = useState({
		activeSincePrevTick: 0,
		active: 0,
		delayed: 0,
		waiting: 0,
	});
	const [history, setHistory] = useState<QueueHistoryState>(EMPTY_HISTORY);

	useEffect(() => {
		setCounts({ activeSincePrevTick: 0, active: 0, delayed: 0, waiting: 0 });
		setHistory(EMPTY_HISTORY);

		let connection: ReturnType<typeof connectPakkiChannel> | null = null;
		const onStats = (payload: unknown) => {
			if (!payload || typeof payload !== 'object') return;
			const stats = payload as Misskey.entities.QueueStats;
			const domainStats = stats[domain];
			if (!domainStats) return;

			setCounts({
				activeSincePrevTick: domainStats.activeSincePrevTick,
				active: domainStats.active,
				delayed: domainStats.delayed,
				waiting: domainStats.waiting,
			});
			setHistory((prev) => ({
				process: appendCapped(prev.process, domainStats.activeSincePrevTick, historyLength),
				active: appendCapped(prev.active, domainStats.active, historyLength),
				delayed: appendCapped(prev.delayed, domainStats.delayed, historyLength),
				waiting: appendCapped(prev.waiting, domainStats.waiting, historyLength),
			}));
		};

		const onStatsLog = (payload: unknown) => {
			if (!Array.isArray(payload)) return;
			const statsLog = payload as Misskey.entities.QueueStatsLog;
			const process: number[] = [];
			const active: number[] = [];
			const delayed: number[] = [];
			const waiting: number[] = [];
			for (const entry of [...statsLog].reverse()) {
				const domainStats = entry?.[domain];
				if (!domainStats) continue;
				process.push(domainStats.activeSincePrevTick);
				active.push(domainStats.active);
				delayed.push(domainStats.delayed);
				waiting.push(domainStats.waiting);
			}
			setHistory({
				process: process.slice(-historyLength),
				active: active.slice(-historyLength),
				delayed: delayed.slice(-historyLength),
				waiting: waiting.slice(-historyLength),
			});
		};

		try {
			connection = connectPakkiChannel('queueStats');
			connection.on('stats', onStats);
			connection.on('statsLog', onStatsLog);
			connection.send('requestLog', {
				id: genAdminLocalId(),
				length: historyLength,
			});
		} catch {
		}

		return () => {
			connection?.off('stats', onStats);
			connection?.off('statsLog', onStatsLog);
			connection?.dispose();
		};
	}, [domain, historyLength]);

	const statusItems = [
		{ label: pakkiI18n.ts._pakki.adminProcess, value: counts.activeSincePrevTick },
		{ label: pakkiI18n.ts.active, value: counts.active },
		{ label: pakkiI18n.ts._pakki.adminWaiting, value: counts.waiting },
		{ label: pakkiI18n.ts.delayed, value: counts.delayed },
	];

	return h('div', { className: styles.queueMonitorRoot, 'data-pakki-queue-monitor': domain },
		cardStatus
			? h('div', { className: styles.fedQueueStatus },
				statusItems.map((item) => h('div', {
					key: item.label,
					className: cx('_panel', styles.fedQueueStatusItem),
				},
				h('div', { className: styles.queueStatusLabel }, item.label),
				h('div', { className: styles.queueStatusValue }, formatPakkiNumber(item.value)),
				)),
			)
			: h('div', { className: styles.queueStatusBar },
				statusItems.map((item) => h('div', {
					key: item.label,
					className: styles.queueStatusCell,
				},
				h('div', { className: styles.queueStatusLabel }, item.label),
				h('div', { className: styles.queueStatusValue }, formatPakkiNumber(item.value)),
				)),
			),
		h('div', { className: styles.queueChartsGrid },
			QUEUE_CHART_META.map((meta) => {
				const values = history[meta.key];
				const series: PakkiLineChartSeries[] = values.length > 0
					? [{
						key: meta.key,
						label: meta.title,
						color: meta.color,
						area: true,
						points: values.map((v, idx) => ({ label: String(idx + 1), value: v })),
					}]
					: [];

				return h('div', { key: meta.key, className: styles.queueChartCard },
					h('div', { className: styles.queueChartTitle }, meta.title),
					h(PakkiLineChart, {
						series,
						height: 150,
						hideXAxis: true,
						hideLegend: true,
					}),
				);
			}),
		),
	);
}

export type PakkiQueueMetricsChartProps = {
	completed: readonly number[];
	failed: readonly number[];
	height?: number;
};

export function PakkiQueueMetricsChart({
	completed,
	failed,
	height = 180,
}: PakkiQueueMetricsChartProps) {
	const series = useMemo<PakkiLineChartSeries[]>(() => {
		const maxLen = Math.max(completed.length, failed.length);
		if (maxLen === 0) return [];
		return [
			{
				key: 'completed',
				label: pakkiI18n.ts.done,
				color: '#4caf50',
				area: true,
				points: completed.map((value, idx) => ({ label: String(idx + 1), value })),
			},
			{
				key: 'failed',
				label: pakkiI18n.ts._pakki.adminFailed,
				color: '#ff0000',
				area: true,
				points: failed.map((value, idx) => ({ label: String(idx + 1), value })),
			},
		];
	}, [completed, failed]);

	return h(PakkiLineChart, {
		series,
		height,
		hideXAxis: true,
		hideLegend: true,
	});
}

export type PakkiHoverTooltipLinkProps = {
	href: string;
	tooltipText: string;
	className?: string;
	children?: ReactNode;
};

export function PakkiHoverTooltipLink({
	href,
	tooltipText,
	className,
	children,
}: PakkiHoverTooltipLinkProps) {
	const bridge = useOptionalPakkiBridge();
	const anchorRef = useRef<HTMLAnchorElement | null>(null);
	const [tipShowing, setTipShowing] = useState(false);
	const [tipRendered, setTipRendered] = useState(false);

	const showTooltip = useCallback(() => {
		setTipRendered(true);
		setTipShowing(true);
	}, []);

	const hideTooltip = useCallback(() => {
		setTipShowing(false);
	}, []);

	return h('a', {
		ref: anchorRef,
		href,
		className: cx(styles.instanceLink, className),
		onMouseEnter: showTooltip,
		onMouseLeave: hideTooltip,
		onFocus: showTooltip,
		onBlur: hideTooltip,
		onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => {
			setTipShowing(false);
			handleAdminNavigationClick(ev, href, bridge?.actions.navigate);
		},
	},
	children,
	tipRendered && anchorRef.current && h(PakkiTooltip, {
		showing: tipShowing,
		anchorElement: anchorRef.current,
		text: tooltipText,
		onClosed: () => setTipRendered(false),
	}),
	);
}
