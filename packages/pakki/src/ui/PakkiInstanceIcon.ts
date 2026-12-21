/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useId } from 'react';
import { isChristmasHatSeason, SANTA_HAT_CHIBI_SVG } from '@@/js/seasonal-logo.js';
import { cx, h } from '../shell/h.js';
import styles from './pakki-instance-icon.module.scss';
import type { CSSProperties } from 'react';

export type PakkiInstanceIconProps = {
	src?: string | null;
	alt?: string;
	className?: string;
	style?: CSSProperties;
	draggable?: boolean;
	seasonalHat?: boolean;
};

export const PakkiInstanceIcon = memo<PakkiInstanceIconProps>(({
	src,
	alt = '',
	className,
	style,
	draggable,
	seasonalHat = true,
}) => {
	const uid = useId();
	const showHat = seasonalHat && isChristmasHatSeason();
	const redGradId = `${uid}-santa-red`;
	const furGradId = `${uid}-santa-fur`;
	const pomGradId = `${uid}-santa-pom`;

	return h('span', {
		className: cx(styles.root, className),
		style,
	},
	h('img', {
		src: src || '/favicon.ico',
		alt,
		draggable,
		className: styles.img,
	}),
	showHat && h('svg', {
		className: styles.hat,
		viewBox: SANTA_HAT_CHIBI_SVG.viewBox,
		'aria-hidden': true,
	},
	h('defs', null,
		h('linearGradient', { id: redGradId, x1: '15%', y1: '10%', x2: '85%', y2: '90%' },
			h('stop', { offset: '0%', stopColor: '#ff748c' }),
			h('stop', { offset: '55%', stopColor: '#ef3e5c' }),
			h('stop', { offset: '100%', stopColor: '#c42240' }),
		),
		h('linearGradient', { id: furGradId, x1: '0%', y1: '0%', x2: '0%', y2: '100%' },
			h('stop', { offset: '0%', stopColor: '#ffffff' }),
			h('stop', { offset: '72%', stopColor: '#f7f1f6' }),
			h('stop', { offset: '100%', stopColor: '#e5dae5' }),
		),
		h('radialGradient', { id: pomGradId, cx: '35%', cy: '30%', r: '70%' },
			h('stop', { offset: '0%', stopColor: '#ffffff' }),
			h('stop', { offset: '70%', stopColor: '#f4ebf3' }),
			h('stop', { offset: '100%', stopColor: '#dfd2e0' }),
		),
	),
	h('path', {
		d: SANTA_HAT_CHIBI_SVG.crownPath,
		fill: `url(#${redGradId})`,
		stroke: SANTA_HAT_CHIBI_SVG.outlineColor,
		strokeWidth: 2,
		strokeLinejoin: 'round',
	}),
	h('path', {
		d: SANTA_HAT_CHIBI_SVG.highlightArcPath,
		fill: 'none',
		stroke: 'rgba(255,255,255,0.52)',
		strokeWidth: 3.2,
		strokeLinecap: 'round',
	}),
	h('circle', {
		cx: 51,
		cy: 18,
		r: 2,
		fill: 'rgba(255,255,255,0.55)',
	}),
	h('path', {
		d: SANTA_HAT_CHIBI_SVG.brimPath,
		fill: `url(#${furGradId})`,
		stroke: SANTA_HAT_CHIBI_SVG.outlineColor,
		strokeWidth: 2,
		strokeLinejoin: 'round',
	}),
	h('circle', {
		cx: 69,
		cy: 40,
		r: 8.8,
		fill: `url(#${pomGradId})`,
		stroke: SANTA_HAT_CHIBI_SVG.outlineColor,
		strokeWidth: 2,
	}),
	),
	);
});

PakkiInstanceIcon.displayName = 'PakkiInstanceIcon';
