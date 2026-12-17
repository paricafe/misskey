/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createElement, useId, useMemo } from 'react';
import { cx } from '../../shell/h.js';
import styles from './pakki-mini-chart.module.scss';
import type { ReactNode } from 'react';

function svgTag(
	tag: string,
	props: Record<string, unknown> | null,
	...children: ReactNode[]
) {
	return createElement(tag, props, ...children);
}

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
