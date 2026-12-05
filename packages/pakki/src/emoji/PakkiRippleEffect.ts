/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { claimPakkiZIndex } from '../overlays/overlay-stack.js';
import { h } from '../shell/h.js';
import styles from './pakki-effects.module.scss';

export type PakkiRippleEffectProps = {
	x: number;
	y: number;
	particle?: boolean;
	onEnd?: () => void;
};

type RippleParticle = {
	size: number;
	xA: number;
	yA: number;
	xB: number;
	yB: number;
	color: string;
};

const PARTICLE_ORIGIN = 64;
const PARTICLE_COLORS = ['#FF1493', '#00FFFF', '#FFE202'] as const;

export function PakkiRippleEffect({
	x,
	y,
	particle = true,
	onEnd,
}: PakkiRippleEffectProps) {
	const [zIndex] = useState(() => claimPakkiZIndex('high'));
	const onEndRef = useRef(onEnd);
	onEndRef.current = onEnd;

	const particles = useMemo<RippleParticle[]>(() => {
		if (!particle) return [];
		const list: RippleParticle[] = [];
		for (let i = 0; i < 12; i++) {
			const angle = Math.random() * (Math.PI * 2);
			const pos = Math.random() * 16;
			const velocity = 16 + (Math.random() * 48);
			list.push({
				size: 4 + (Math.random() * 8),
				xA: PARTICLE_ORIGIN + (Math.sin(angle) * pos),
				yA: PARTICLE_ORIGIN + (Math.cos(angle) * pos),
				xB: PARTICLE_ORIGIN + (Math.sin(angle) * (pos + velocity)),
				yB: PARTICLE_ORIGIN + (Math.cos(angle) * (pos + velocity)),
				color: PARTICLE_COLORS[Math.floor(Math.random() * PARTICLE_COLORS.length)]!,
			});
		}
		return list;
	}, [particle]);

	useEffect(() => {
		const timer = window.setTimeout(() => {
			onEndRef.current?.();
		}, 1100);
		return () => {
			window.clearTimeout(timer);
		};
	}, []);

	return h('div', {
		className: styles.rippleRoot,
		style: {
			zIndex,
			top: `${y - 64}px`,
			left: `${x - 64}px`,
		},
	},
	h('svg', {
		width: 128,
		height: 128,
		viewBox: '0 0 128 128',
		xmlns: 'http://www.w3.org/2000/svg',
	},
	h('circle', {
		fill: 'none',
		cx: 64,
		cy: 64,
		style: { stroke: 'var(--MI_THEME-accent)' },
	},
	h('animate', {
		attributeName: 'r',
		begin: '0s',
		dur: '0.5s',
		values: '4; 32',
		calcMode: 'spline',
		keyTimes: '0; 1',
		keySplines: '0.165, 0.84, 0.44, 1',
		repeatCount: '1',
	}),
	h('animate', {
		attributeName: 'stroke-width',
		begin: '0s',
		dur: '0.5s',
		values: '16; 0',
		calcMode: 'spline',
		keyTimes: '0; 1',
		keySplines: '0.3, 0.61, 0.355, 1',
		repeatCount: '1',
	}),
	),
	h('g', { fill: 'none', fillRule: 'evenodd' },
		particles.map((item, idx) => h('circle', {
			key: idx,
			fill: item.color,
			style: { stroke: 'var(--MI_THEME-accent)' },
		},
		h('animate', {
			attributeName: 'r',
			begin: '0s',
			dur: '0.8s',
			values: `${item.size}; 0`,
			calcMode: 'spline',
			keyTimes: '0; 1',
			keySplines: '0.165, 0.84, 0.44, 1',
			repeatCount: '1',
		}),
		h('animate', {
			attributeName: 'cx',
			begin: '0s',
			dur: '0.8s',
			values: `${item.xA}; ${item.xB}`,
			calcMode: 'spline',
			keyTimes: '0; 1',
			keySplines: '0.3, 0.61, 0.355, 1',
			repeatCount: '1',
		}),
		h('animate', {
			attributeName: 'cy',
			begin: '0s',
			dur: '0.8s',
			values: `${item.yA}; ${item.yB}`,
			calcMode: 'spline',
			keyTimes: '0; 1',
			keySplines: '0.3, 0.61, 0.355, 1',
			repeatCount: '1',
		}),
		)),
	),
	),
	);
}
