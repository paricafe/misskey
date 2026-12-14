/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createElement, useId, useMemo, useState } from 'react';
import { formatPakkiNumber } from '../../core/locale-format.js';
import { pakkiI18n } from '../../core/runtime.js';
import { cx, h } from '../../shell/h.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import styles from './pakki-charts.module.scss';
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react';

function svgTag(
	tag: string,
	props: Record<string, unknown> | null,
	...children: ReactNode[]
) {
	return createElement(tag, props, ...children);
}

const DEFAULT_PALETTE = [
	'var(--MI_THEME-accent)',
	'#3b82f6',
	'#10b981',
	'#f59e0b',
	'#ec4899',
	'#8b5cf6',
	'#06b6d4',
	'#ef4444',
] as const;

export type PakkiMiniChartProps = {
	src: readonly number[];
	width?: number;
	height?: number;
	color?: string;
	className?: string;
};

export function PakkiMiniChart({
	src,
	width = 50,
	height = 50,
	color = 'var(--MI_THEME-accent)',
	className,
}: PakkiMiniChartProps) {
	const gradientId = useId().replace(/:/g, '_');

	const geometry = useMemo(() => {
		const stats = [...src].reverse();
		if (stats.length === 0) {
			return { polyline: `0,${height}`, polygon: `0,${height} ${width},${height}`, headX: width, headY: height };
		}
		const peak = Math.max(...stats, 1);
		const stepX = stats.length > 1 ? width / (stats.length - 1) : 0;
		const pts = stats.map((n, i) => [
			stats.length > 1 ? i * stepX : width,
			(1 - (n / peak)) * height,
		]);
		const polyline = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
		const polygon = `0,${height} ${polyline} ${width},${height}`;
		const last = pts[pts.length - 1] ?? [width, height];
		return { polyline, polygon, headX: last[0], headY: last[1] };
	}, [height, src, width]);

	return svgTag('svg', {
		viewBox: `0 0 ${width} ${height}`,
		className: cx(styles.miniChart, className),
		'aria-hidden': true,
	},
	svgTag('defs', null,
		svgTag('linearGradient', { id: gradientId, x1: '0', x2: '0', y1: '1', y2: '0' },
			svgTag('stop', { offset: '0%', stopColor: color, stopOpacity: 0 }),
			svgTag('stop', { offset: '100%', stopColor: color, stopOpacity: 0.65 }),
		),
	),
	svgTag('polygon', { points: geometry.polygon, fill: `url(#${gradientId})`, stroke: 'none' }),
	svgTag('polyline', { points: geometry.polyline, fill: 'none', stroke: color, strokeWidth: 2 }),
	svgTag('circle', { cx: geometry.headX, cy: geometry.headY, r: 3, fill: color }),
	);
}

export type PakkiLineChartPoint = {
	label: string;
	value: number;
};

export type PakkiLineChartSeries = {
	key: string;
	label: string;
	color?: string;
	dashed?: boolean;
	area?: boolean;
	points: readonly PakkiLineChartPoint[];
};

export type PakkiLineChartProps = {
	series: readonly PakkiLineChartSeries[];
	loading?: boolean;
	height?: number;
	emptyText?: string;
	formatValue?: (value: number) => string;
	allowNegative?: boolean;
	absTickLabels?: boolean;
	hideXAxis?: boolean;
	hideLegend?: boolean;
	className?: string;
};

export type PakkiBarChartProps = {
	series: readonly PakkiLineChartSeries[];
	loading?: boolean;
	height?: number;
	emptyText?: string;
	formatValue?: (value: number) => string;
	hideLegend?: boolean;
	className?: string;
};

function defaultFormatNumber(value: number): string {
	return Number.isInteger(value) ? formatPakkiNumber(value) : value.toFixed(1);
}

export function PakkiLineChart({
	series,
	loading = false,
	height = 240,
	emptyText,
	formatValue = defaultFormatNumber,
	allowNegative = false,
	absTickLabels = false,
	hideXAxis = false,
	hideLegend = false,
	className,
}: PakkiLineChartProps) {
	const [hiddenKeys, setHiddenKeys] = useState<ReadonlySet<string>>(() => new Set());
	const [hoverIndex, setHoverIndex] = useState<number | null>(null);
	const gradientPrefix = useId().replace(/:/g, '_');

	const maxPoints = useMemo(
		() => series.reduce((acc, s) => Math.max(acc, s.points.length), 0),
		[series],
	);

	const visibleSeries = useMemo(
		() => series.filter((s) => !hiddenKeys.has(s.key)),
		[hiddenKeys, series],
	);

	const { minVal, maxVal } = useMemo(() => {
		let peak = 0;
		let trough = 0;
		for (const item of visibleSeries) {
			for (const pt of item.points) {
				if (pt.value > peak) peak = pt.value;
				if (allowNegative && pt.value < trough) trough = pt.value;
			}
		}
		if (!allowNegative) {
			return { minVal: 0, maxVal: peak > 0 ? peak : 1 };
		}
		if (peak === 0 && trough === 0) {
			return { minVal: -1, maxVal: 1 };
		}
		return { minVal: trough, maxVal: peak };
	}, [allowNegative, visibleSeries]);

	if (loading) {
		return h(PakkiLoading);
	}
	if (series.length === 0 || maxPoints === 0) {
		return h('div', { className: styles.emptyBox }, emptyText ?? pakkiI18n.ts.nothing);
	}

	const vbWidth = 640;
	const vbHeight = Math.max(120, height);
	const padLeft = 44;
	const padRight = 14;
	const padTop = 14;
	const padBottom = hideXAxis ? 10 : 26;
	const plotW = vbWidth - padLeft - padRight;
	const plotH = vbHeight - padTop - padBottom;
	const valSpan = Math.max(1e-6, maxVal - minVal);

	const xForIndex = (idx: number, total: number): number => (
		total <= 1 ? padLeft + (plotW / 2) : padLeft + ((idx / (total - 1)) * plotW)
	);
	const yForValue = (val: number): number => {
		const norm = (val - minVal) / valSpan;
		return padTop + ((1 - Math.max(0, Math.min(1, norm))) * plotH);
	};
	const zeroLineY = yForValue(0);

	const toggleSeries = (key: string) => {
		setHiddenKeys((prev) => {
			const next = new Set(prev);
			if (next.has(key)) next.delete(key);
			else next.add(key);
			return next;
		});
	};

	const handlePointerMove = (ev: ReactPointerEvent<SVGSVGElement>) => {
		const rect = ev.currentTarget.getBoundingClientRect();
		if (rect.width <= 0 || maxPoints === 0) return;
		const relX = ((ev.clientX - rect.left) / rect.width) * vbWidth;
		const ratio = Math.max(0, Math.min(1, (relX - padLeft) / plotW));
		const nextIdx = maxPoints <= 1 ? 0 : Math.round(ratio * (maxPoints - 1));
		setHoverIndex(nextIdx);
	};

	const activeIdx = hoverIndex != null ? Math.min(maxPoints - 1, Math.max(0, hoverIndex)) : null;
	const refSeries = series[0];
	const startLabel = refSeries?.points[0]?.label ?? '';
	const midLabel = refSeries?.points[Math.floor((refSeries.points.length - 1) / 2)]?.label ?? '';
	const endLabel = refSeries?.points[refSeries.points.length - 1]?.label ?? '';

	return h('div', { className: cx(styles.chartRoot, className), 'data-pakki-line-chart': 'true' },
		!hideLegend && series.length > 1 && h('div', { className: styles.legendRow },
			...series.map((s, idx) => {
				const color = s.color ?? DEFAULT_PALETTE[idx % DEFAULT_PALETTE.length];
				const hidden = hiddenKeys.has(s.key);
				return h('button', {
					key: s.key,
					type: 'button',
					className: cx(styles.legendBtn, hidden && styles.legendBtnHidden),
					'aria-pressed': !hidden,
					onClick: () => toggleSeries(s.key),
				},
				h('span', { className: styles.legendSwatch, style: { background: color } }),
				h('span', null, s.label),
				);
			}),
		),
		h('div', { className: styles.svgWrap },
			h('svg', {
				viewBox: `0 0 ${vbWidth} ${vbHeight}`,
				className: styles.lineSvg,
				role: 'img',
				onPointerMove: handlePointerMove,
				onPointerLeave: () => setHoverIndex(null),
			},
			svgTag('defs', null,
				...visibleSeries.map((s, idx) => {
					const color = s.color ?? DEFAULT_PALETTE[idx % DEFAULT_PALETTE.length];
					return svgTag('linearGradient', {
						key: s.key,
						id: `${gradientPrefix}_${idx}`,
						x1: '0',
						x2: '0',
						y1: '0',
						y2: '1',
					},
					svgTag('stop', { offset: '0%', stopColor: color, stopOpacity: 0.28 }),
					svgTag('stop', { offset: '100%', stopColor: color, stopOpacity: 0 }),
					);
				}),
			),
			...[0, 0.25, 0.5, 0.75, 1].map((step) => {
				const rawTick = minVal + (valSpan * step);
				const y = padTop + ((1 - step) * plotH);
				const tickVal = Math.round(absTickLabels ? Math.abs(rawTick) : rawTick);
				return svgTag('g', { key: `y_${step}` },
					svgTag('line', { x1: padLeft, x2: vbWidth - padRight, y1: y, y2: y, className: styles.gridLine }),
					svgTag('text', {
						x: padLeft - 6,
						y: y + 4,
						textAnchor: 'end',
						className: styles.axisText,
					}, formatValue(tickVal)),
				);
			}),
			allowNegative && svgTag('line', {
				x1: padLeft,
				x2: vbWidth - padRight,
				y1: zeroLineY,
				y2: zeroLineY,
				className: styles.zeroLine,
			}),
			!hideXAxis && startLabel && svgTag('text', { x: padLeft, y: vbHeight - 6, textAnchor: 'start', className: styles.axisText }, startLabel),
			!hideXAxis && midLabel && maxPoints > 2 && svgTag('text', { x: padLeft + (plotW / 2), y: vbHeight - 6, textAnchor: 'middle', className: styles.axisText }, midLabel),
			!hideXAxis && endLabel && maxPoints > 1 && svgTag('text', { x: vbWidth - padRight, y: vbHeight - 6, textAnchor: 'end', className: styles.axisText }, endLabel),
			...visibleSeries.map((s, idx) => {
				const color = s.color ?? DEFAULT_PALETTE[idx % DEFAULT_PALETTE.length];
				const coords = s.points.map((pt, pIdx) => ({
					x: xForIndex(pIdx, s.points.length),
					y: yForValue(pt.value),
				}));
				const linePts = coords.map((pt) => `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ');
				const baseLineY = allowNegative ? zeroLineY : padTop + plotH;
				const areaPts = coords.length > 0
					? `${coords[0]!.x.toFixed(1)},${baseLineY} ${linePts} ${coords[coords.length - 1]!.x.toFixed(1)},${baseLineY}`
					: '';
				const activeCoord = activeIdx != null ? coords[activeIdx] : undefined;
				return svgTag('g', { key: s.key },
					s.area && areaPts && svgTag('polygon', { points: areaPts, fill: `url(#${gradientPrefix}_${idx})`, stroke: 'none' }),
					linePts && svgTag('polyline', {
						points: linePts,
						fill: 'none',
						stroke: color,
						strokeWidth: 2,
						strokeLinejoin: 'round',
						strokeLinecap: 'round',
						strokeDasharray: s.dashed ? '4 4' : undefined,
					}),
					activeCoord && svgTag('circle', {
						cx: activeCoord.x,
						cy: activeCoord.y,
						r: 3.5,
						fill: color,
					}),
				);
			}),
			activeIdx != null && svgTag('line', {
				x1: xForIndex(activeIdx, maxPoints),
				x2: xForIndex(activeIdx, maxPoints),
				y1: padTop,
				y2: padTop + plotH,
				className: styles.guideLine,
			}),
			),
		),
		activeIdx != null && h('div', { className: styles.readoutCard, 'aria-live': 'polite' },
			h('span', { className: styles.readoutLabel }, refSeries?.points[activeIdx]?.label ?? ''),
			...visibleSeries.map((s, idx) => {
				const color = s.color ?? DEFAULT_PALETTE[idx % DEFAULT_PALETTE.length];
				const val = s.points[activeIdx]?.value ?? 0;
				return h('span', { key: s.key, className: styles.readoutItem },
					h('span', { className: styles.legendSwatch, style: { background: color } }),
					h('span', null, `${s.label}: ${formatValue(absTickLabels ? Math.abs(val) : val)}`),
				);
			}),
		),
	);
}

export function PakkiBarChart({
	series,
	loading = false,
	height = 220,
	emptyText,
	formatValue = defaultFormatNumber,
	hideLegend = false,
	className,
}: PakkiBarChartProps) {
	const [hiddenKeys, setHiddenKeys] = useState<ReadonlySet<string>>(() => new Set());
	const [hoverIndex, setHoverIndex] = useState<number | null>(null);

	const maxPoints = useMemo(
		() => series.reduce((acc, s) => Math.max(acc, s.points.length), 0),
		[series],
	);

	const visibleSeries = useMemo(
		() => series.filter((s) => !hiddenKeys.has(s.key)),
		[hiddenKeys, series],
	);

	const maxVal = useMemo(() => {
		let peak = 0;
		for (const item of visibleSeries) {
			for (const pt of item.points) {
				if (pt.value > peak) peak = pt.value;
			}
		}
		return peak > 0 ? peak : 1;
	}, [visibleSeries]);

	if (loading) {
		return h(PakkiLoading);
	}
	if (series.length === 0 || maxPoints === 0) {
		return h('div', { className: styles.emptyBox }, emptyText ?? pakkiI18n.ts.nothing);
	}

	const vbWidth = 640;
	const vbHeight = Math.max(140, height);
	const padLeft = 44;
	const padRight = 14;
	const padTop = 14;
	const padBottom = 26;
	const plotW = vbWidth - padLeft - padRight;
	const plotH = vbHeight - padTop - padBottom;
	const groupWidth = plotW / maxPoints;
	const seriesCount = Math.max(1, visibleSeries.length);
	const innerWidth = Math.max(4, groupWidth * 0.72);
	const barGap = seriesCount > 1 ? 2 : 0;
	const barWidth = Math.max(2, (innerWidth - ((seriesCount - 1) * barGap)) / seriesCount);

	const toggleSeries = (key: string) => {
		setHiddenKeys((prev) => {
			const next = new Set(prev);
			if (next.has(key)) next.delete(key);
			else next.add(key);
			return next;
		});
	};

	const handlePointerMove = (ev: ReactPointerEvent<SVGSVGElement>) => {
		const rect = ev.currentTarget.getBoundingClientRect();
		if (rect.width <= 0 || maxPoints === 0) return;
		const relX = ((ev.clientX - rect.left) / rect.width) * vbWidth;
		const ratio = Math.max(0, Math.min(0.9999, (relX - padLeft) / plotW));
		setHoverIndex(Math.min(maxPoints - 1, Math.max(0, Math.floor(ratio * maxPoints))));
	};

	const activeIdx = hoverIndex != null ? Math.min(maxPoints - 1, Math.max(0, hoverIndex)) : null;
	const refSeries = series[0];
	const labelStride = Math.max(1, Math.ceil(maxPoints / 7));

	return h('div', { className: cx(styles.chartRoot, className), 'data-pakki-bar-chart': 'true' },
		!hideLegend && series.length > 1 && h('div', { className: styles.legendRow },
			...series.map((s, idx) => {
				const color = s.color ?? DEFAULT_PALETTE[idx % DEFAULT_PALETTE.length];
				const hidden = hiddenKeys.has(s.key);
				return h('button', {
					key: s.key,
					type: 'button',
					className: cx(styles.legendBtn, hidden && styles.legendBtnHidden),
					'aria-pressed': !hidden,
					onClick: () => toggleSeries(s.key),
				},
				h('span', { className: styles.legendSwatch, style: { background: color } }),
				h('span', null, s.label),
				);
			}),
		),
		h('div', { className: styles.svgWrap },
			h('svg', {
				viewBox: `0 0 ${vbWidth} ${vbHeight}`,
				className: styles.lineSvg,
				role: 'img',
				onPointerMove: handlePointerMove,
				onPointerLeave: () => setHoverIndex(null),
			},
			...[0, 0.25, 0.5, 0.75, 1].map((step) => {
				const y = padTop + ((1 - step) * plotH);
				return svgTag('g', { key: `y_${step}` },
					svgTag('line', { x1: padLeft, x2: vbWidth - padRight, y1: y, y2: y, className: styles.gridLine }),
					svgTag('text', { x: padLeft - 6, y: y + 4, textAnchor: 'end', className: styles.axisText }, formatValue(Math.round(maxVal * step))),
				);
			}),
			activeIdx != null && svgTag('rect', {
				x: padLeft + (activeIdx * groupWidth),
				y: padTop,
				width: groupWidth,
				height: plotH,
				fill: 'var(--MI_THEME-accent)',
				fillOpacity: 0.08,
			}),
			...Array.from({ length: maxPoints }, (_, pointIdx) => {
				const groupStart = padLeft + (pointIdx * groupWidth) + ((groupWidth - innerWidth) / 2);
				const showLabel = pointIdx % labelStride === 0 || pointIdx === maxPoints - 1;
				return svgTag('g', { key: `grp_${pointIdx}` },
					...visibleSeries.map((s, sIdx) => {
						const color = s.color ?? DEFAULT_PALETTE[sIdx % DEFAULT_PALETTE.length];
						const rawVal = Math.max(0, s.points[pointIdx]?.value ?? 0);
						const barH = (rawVal / maxVal) * plotH;
						const x = groupStart + (sIdx * (barWidth + barGap));
						const y = padTop + (plotH - barH);
						return svgTag('rect', {
							key: s.key,
							x,
							y,
							width: barWidth,
							height: Math.max(0, barH),
							rx: Math.min(3, barWidth / 2),
							fill: color,
							fillOpacity: activeIdx === null || activeIdx === pointIdx ? 0.92 : 0.65,
						});
					}),
					showLabel && refSeries?.points[pointIdx]?.label
						? svgTag('text', {
							x: padLeft + (pointIdx * groupWidth) + (groupWidth / 2),
							y: vbHeight - 6,
							textAnchor: 'middle',
							className: styles.axisText,
						}, refSeries.points[pointIdx]!.label)
						: null,
				);
			}),
			),
		),
		activeIdx != null && h('div', { className: styles.readoutCard, 'aria-live': 'polite' },
			h('span', { className: styles.readoutLabel }, refSeries?.points[activeIdx]?.label ?? ''),
			...visibleSeries.map((s, idx) => {
				const color = s.color ?? DEFAULT_PALETTE[idx % DEFAULT_PALETTE.length];
				const val = s.points[activeIdx]?.value ?? 0;
				return h('span', { key: s.key, className: styles.readoutItem },
					h('span', { className: styles.legendSwatch, style: { background: color } }),
					h('span', null, `${s.label}: ${formatValue(val)}`),
				);
			}),
		),
	);
}

export type PakkiHeatmapCell = {
	col: number;
	row: number;
	value: number;
	max: number;
	label: string;
	formattedValue?: string;
};

export type PakkiMatrixHeatmapProps = {
	cols: readonly string[];
	rows: readonly string[];
	cells: readonly PakkiHeatmapCell[];
	loading?: boolean;
	emptyText?: string;
	color?: string;
	className?: string;
};

export function PakkiMatrixHeatmap({
	cols,
	rows,
	cells,
	loading = false,
	emptyText,
	color = 'var(--MI_THEME-accent)',
	className,
}: PakkiMatrixHeatmapProps) {
	const [activeCell, setActiveCell] = useState<PakkiHeatmapCell | null>(null);

	if (loading) {
		return h(PakkiLoading);
	}
	if (cells.length === 0 || cols.length === 0 || rows.length === 0) {
		return h('div', { className: styles.emptyBox }, emptyText ?? pakkiI18n.ts.nothing);
	}

	const maxRowLabelLen = rows.reduce((maxLen, item) => Math.max(maxLen, item.length), 0);
	const labelWidth = Math.max(48, Math.ceil(maxRowLabelLen * 7.2) + 14);
	const cellSize = 14;
	const gap = 3;
	const padTop = 18;
	const padRight = 18;
	const svgW = labelWidth + (cols.length * (cellSize + gap)) + padRight;
	const svgH = padTop + (rows.length * (cellSize + gap)) + 6;
	const minLabelStep = Math.ceil(48 / (cellSize + gap));
	const labelStride = Math.max(minLabelStep, Math.ceil(cols.length / 8));

	return h('div', { className: cx(styles.chartRoot, className), 'data-pakki-matrix-heatmap': 'true' },
		h('div', { className: styles.heatmapGridWrap },
			h('svg', {
				viewBox: `0 0 ${svgW} ${svgH}`,
				width: svgW,
				height: svgH,
				className: styles.heatmapSvg,
				role: 'img',
			},
			...rows.map((rowLabel, rowIdx) => svgTag('text', {
				key: `row_${rowIdx}`,
				x: labelWidth - 6,
				y: padTop + (rowIdx * (cellSize + gap)) + (cellSize / 2) + 3.5,
				textAnchor: 'end',
				className: styles.axisText,
			}, rowLabel)),
			...cols.map((colLabel, colIdx) => (
				colIdx % labelStride === 0
					? svgTag('text', {
						key: `col_${colIdx}`,
						x: labelWidth + (colIdx * (cellSize + gap)) + (cellSize / 2),
						y: 12,
						textAnchor: 'middle',
						className: styles.axisText,
					}, colLabel)
					: null
			)),
			...cells.map((cell) => {
				const x = labelWidth + (cell.col * (cellSize + gap));
				const y = padTop + (cell.row * (cellSize + gap));
				const ratio = cell.max > 0 ? Math.max(0, Math.min(1, cell.value / cell.max)) : 0;
				const opacity = ratio <= 0 ? 0.08 : 0.16 + (ratio * 0.84);
				return svgTag('rect', {
					key: `${cell.col}_${cell.row}`,
					x,
					y,
					width: cellSize,
					height: cellSize,
					rx: 3,
					fill: color,
					fillOpacity: opacity.toFixed(2),
					tabIndex: 0,
					className: styles.heatmapCell,
					'aria-label': `${cell.label}: ${cell.formattedValue ?? cell.value}`,
					onMouseEnter: () => setActiveCell(cell),
					onFocus: () => setActiveCell(cell),
					onClick: () => setActiveCell(cell),
				}, svgTag('title', null, `${cell.label}: ${cell.formattedValue ?? cell.value}`));
			}),
			),
		),
		h('div', { className: styles.heatmapFooter },
			h('span', null, activeCell ? `${activeCell.label}: ${activeCell.formattedValue ?? activeCell.value}` : '\u00a0'),
			h('span', { className: styles.scaleRow },
				...[0.1, 0.35, 0.65, 1].map((opacity) => h('span', {
					key: opacity,
					className: styles.scaleStep,
					style: { background: color, opacity },
				})),
			),
		),
	);
}

export type PakkiDoughnutSlice = {
	id: string;
	label: string;
	value: number;
	color?: string;
};

export type PakkiDoughnutChartProps = {
	title?: string;
	slices: readonly PakkiDoughnutSlice[];
	loading?: boolean;
	emptyText?: string;
	onSelectSlice?: (slice: PakkiDoughnutSlice) => void;
	className?: string;
};

export function PakkiDoughnutChart({
	title,
	slices,
	loading = false,
	emptyText,
	onSelectSlice,
	className,
}: PakkiDoughnutChartProps) {
	const [activeId, setActiveId] = useState<string | null>(null);

	if (loading) {
		return h(PakkiLoading);
	}
	const validSlices = slices.filter((item) => item.value > 0);
	const total = validSlices.reduce((sum, item) => sum + item.value, 0);
	if (validSlices.length === 0 || total <= 0) {
		return h('div', { className: styles.emptyBox }, emptyText ?? pakkiI18n.ts.nothing);
	}

	const radius = 64;
	const strokeWidth = 24;
	const circumference = 2 * Math.PI * radius;
	let offsetAcc = 0;

	const activeSlice = activeId ? validSlices.find((item) => item.id === activeId) ?? null : null;

	return h('div', { className: cx(styles.chartRoot, className), 'data-pakki-doughnut-chart': 'true' },
		h('div', { className: styles.doughnutWrap },
			h('div', { className: styles.doughnutVisual },
				h('svg', { viewBox: '0 0 180 180', width: 180, height: 180, role: 'img', 'aria-label': title ?? '' },
					...validSlices.map((slice, idx) => {
						const frac = slice.value / total;
						const dashLen = frac * circumference;
						const dashOffset = -offsetAcc;
						offsetAcc += dashLen;
						const color = slice.color ?? DEFAULT_PALETTE[idx % DEFAULT_PALETTE.length];
						const isActive = activeId === slice.id;
						return svgTag('circle', {
							key: slice.id,
							cx: 90,
							cy: 90,
							r: radius,
							fill: 'none',
							stroke: color,
							strokeWidth: isActive ? strokeWidth + 4 : strokeWidth,
							strokeDasharray: `${dashLen.toFixed(2)} ${circumference.toFixed(2)}`,
							strokeDashoffset: dashOffset.toFixed(2),
							transform: 'rotate(-90 90 90)',
							style: { cursor: onSelectSlice ? 'pointer' : 'default' },
							onMouseEnter: () => setActiveId(slice.id),
							onMouseLeave: () => setActiveId(null),
							onClick: () => onSelectSlice?.(slice),
						});
					}),
				),
				h('div', { className: styles.doughnutCenter },
					h('span', { className: styles.doughnutValue }, formatPakkiNumber(activeSlice?.value ?? total)),
					h('span', { className: styles.doughnutSub }, activeSlice?.label ?? title ?? ''),
				),
			),
			h('div', { className: styles.doughnutList },
				...validSlices.map((slice, idx) => {
					const color = slice.color ?? DEFAULT_PALETTE[idx % DEFAULT_PALETTE.length];
					return h('button', {
						key: slice.id,
						type: 'button',
						className: styles.doughnutRow,
						onMouseEnter: () => setActiveId(slice.id),
						onMouseLeave: () => setActiveId(null),
						onClick: () => onSelectSlice?.(slice),
					},
					h('span', { className: styles.doughnutRowName },
						h('span', { className: styles.legendSwatch, style: { background: color } }),
						h('span', null, slice.label),
					),
					h('span', { className: styles.doughnutRowCount }, formatPakkiNumber(slice.value)),
					);
				}),
			),
		),
	);
}
