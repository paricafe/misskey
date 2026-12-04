/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useMemo, useState, type ReactElement } from 'react';
import s from './instance.module.scss';
import { i18n } from '@/core/i18n.js';
import { pk } from '@/core/pakki-copy.js';
import { Button, Spinner } from '@/ui/index.js';

export type ChartSeries = {
	id: string;
	label: string;
	color: string;
	values: number[];
};

export type ChartSpan = 'day' | 'hour';

type SvgChartProps = {
	title: string;
	series: ChartSeries[];
	span: ChartSpan;
	onChangeSpan?: (span: ChartSpan) => void;
	loading?: boolean;
};

const WIDTH = 680;
const HEIGHT = 220;
const PAD_L = 48;
const PAD_R = 16;
const PAD_T = 16;
const PAD_B = 28;

function formatCompact(n: number): string {
	if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
	if (Math.abs(n) >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
	return String(Math.round(n));
}

function buildBucketLabel(indexFromEnd: number, span: ChartSpan): string {
	const now = new Date();
	if (span === 'hour') {
		const dt = new Date(now.getTime() - indexFromEnd * 3600_000);
		return `${String(dt.getMonth() + 1).padStart(2, '0')}/${String(dt.getDate()).padStart(2, '0')} ${String(dt.getHours()).padStart(2, '0')}:00`;
	}
	const dt = new Date(now.getTime() - indexFromEnd * 86_400_000);
	return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

export function reverseSeries(values: number[] | undefined): number[] {
	if (!Array.isArray(values)) return [];
	return [...values].reverse();
}

export function SvgChart({ title, series, span, onChangeSpan, loading }: SvgChartProps): ReactElement {
	const [hiddenIds, setHiddenIds] = useState<Record<string, boolean>>({});
	const [hoverIdx, setHoverIdx] = useState<number | null>(null);

	const visibleSeries = useMemo(
		() => series.filter((item) => !hiddenIds[item.id] && item.values.length > 0),
		[series, hiddenIds],
	);

	const pointCount = useMemo(
		() => visibleSeries.reduce((acc, item) => Math.max(acc, item.values.length), 0),
		[visibleSeries],
	);

	const { minY, maxY } = useMemo(() => {
		let min = 0;
		let max = 1;
		for (const item of visibleSeries) {
			for (const val of item.values) {
				if (val < min) min = val;
				if (val > max) max = val;
			}
		}
		if (max === min) max = min + 1;
		return { minY: min, maxY: max };
	}, [visibleSeries]);

	const innerW = WIDTH - PAD_L - PAD_R;
	const innerH = HEIGHT - PAD_T - PAD_B;

	function toX(idx: number): number {
		if (pointCount <= 1) return PAD_L + innerW / 2;
		return PAD_L + (idx / (pointCount - 1)) * innerW;
	}

	function toY(val: number): number {
		const ratio = (val - minY) / (maxY - minY);
		return PAD_T + innerH - ratio * innerH;
	}

	function toggleSeries(id: string): void {
		setHiddenIds((prev) => ({ ...prev, [id]: !prev[id] }));
	}

	const ticks = [0, 0.25, 0.5, 0.75, 1];
	const clampedHoverIdx = hoverIdx !== null && pointCount > 0 ? Math.min(pointCount - 1, Math.max(0, hoverIdx)) : null;

	return (
		<div className={s.chartCard}>
			<div className={s.chartHead}>
				<h3 className={s.chartTitle}>{title}</h3>
				{onChangeSpan ? (
					<div className={s.toolbar}>
						<Button size="sm" variant={span === 'day' ? 'primary' : 'default'} pill onClick={() => onChangeSpan('day')}>
							{i18n.ts.perDay}
						</Button>
						<Button size="sm" variant={span === 'hour' ? 'primary' : 'default'} pill onClick={() => onChangeSpan('hour')}>
							{i18n.ts.perHour}
						</Button>
					</div>
				) : null}
			</div>

			{loading ? (
				<Spinner />
			) : pointCount === 0 ? (
				<div className={s.muted}>{pk('暂无图表数据。', 'No chart data available.', 'チャートデータがありません。')}</div>
			) : (
				<div className={s.chartCanvasWrap}>
					<svg
						viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
						className={s.chartSvg}
						onMouseMove={(ev) => {
							const rect = ev.currentTarget.getBoundingClientRect();
							if (rect.width <= 0) return;
							const relX = ((ev.clientX - rect.left) / rect.width) * WIDTH;
							const ratio = Math.min(1, Math.max(0, (relX - PAD_L) / innerW));
							setHoverIdx(Math.round(ratio * Math.max(0, pointCount - 1)));
						}}
						onMouseLeave={() => setHoverIdx(null)}
					>
						{ticks.map((t) => {
							const y = PAD_T + innerH * (1 - t);
							const val = minY + (maxY - minY) * t;
							return (
								<g key={t}>
									<line
										x1={PAD_L}
										y1={y}
										x2={WIDTH - PAD_R}
										y2={y}
										stroke="currentColor"
										strokeOpacity={0.14}
										strokeDasharray="3 3"
									/>
									<text x={PAD_L - 6} y={y + 4} textAnchor="end" fontSize="10" fill="currentColor" opacity={0.62}>
										{formatCompact(val)}
									</text>
								</g>
							);
						})}

						{visibleSeries.map((item) => {
							const pts = item.values.map((v, idx) => `${toX(idx).toFixed(1)},${toY(v).toFixed(1)}`).join(' ');
							const firstX = toX(0).toFixed(1);
							const lastX = toX(item.values.length - 1).toFixed(1);
							const baseY = (PAD_T + innerH).toFixed(1);
							const areaPts = `${firstX},${baseY} ${pts} ${lastX},${baseY}`;
							return (
								<g key={item.id}>
									<polygon points={areaPts} fill={item.color} fillOpacity={0.1} />
									<polyline fill="none" stroke={item.color} strokeWidth={2.2} strokeLinejoin="round" points={pts} />
									{clampedHoverIdx !== null && item.values[clampedHoverIdx] !== undefined ? (
										<circle
											cx={toX(clampedHoverIdx)}
											cy={toY(item.values[clampedHoverIdx])}
											r={4.2}
											fill={item.color}
											stroke="#ffffff"
											strokeWidth={1.5}
										/>
									) : null}
								</g>
							);
						})}

						{clampedHoverIdx !== null ? (
							<line
								x1={toX(clampedHoverIdx)}
								y1={PAD_T}
								x2={toX(clampedHoverIdx)}
								y2={PAD_T + innerH}
								stroke="currentColor"
								strokeOpacity={0.38}
								strokeWidth={1}
							/>
						) : null}

						<text x={PAD_L} y={HEIGHT - 6} fontSize="10" fill="currentColor" opacity={0.6}>
							{buildBucketLabel(pointCount - 1, span)}
						</text>
						<text x={WIDTH - PAD_R} y={HEIGHT - 6} textAnchor="end" fontSize="10" fill="currentColor" opacity={0.6}>
							{buildBucketLabel(0, span)}
						</text>
					</svg>

					{clampedHoverIdx !== null ? (
						<div
							className={s.chartTooltip}
							style={{
								left: clampedHoverIdx > pointCount / 2 ? '16px' : undefined,
								right: clampedHoverIdx <= pointCount / 2 ? '16px' : undefined,
							}}
						>
							<div style={{ fontWeight: 700, marginBottom: '4px' }}>
								{buildBucketLabel(pointCount - 1 - clampedHoverIdx, span)}
							</div>
							{visibleSeries.map((item) => (
								<div key={item.id} style={{ display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
									<span style={{ color: item.color }}>{item.label}</span>
									<strong>{(item.values[clampedHoverIdx] ?? 0).toLocaleString()}</strong>
								</div>
							))}
						</div>
					) : null}
				</div>
			)}

			<div className={s.legendRow}>
				{series.map((item) => (
					<button
						key={item.id}
						type="button"
						className={s.legendBtn}
						style={{ opacity: hiddenIds[item.id] ? 0.45 : 1 }}
						onClick={() => toggleSeries(item.id)}
					>
						<span className={s.legendDot} style={{ backgroundColor: item.color }} />
						<span>{item.label}</span>
					</button>
				))}
			</div>
		</div>
	);
}
