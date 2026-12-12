/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { cx, Fragment, h } from '../shell/h.js';
import styles from './pakki-system-icon.module.scss';
import type { CSSProperties } from 'react';

const emptyIcons = ['empty', 'notifications', 'notes', 'people', 'messages', 'saved'] as const;
const statusIcons = ['info', 'question', 'success', 'warn', 'error', 'waiting'] as const;
export const pakkiSystemIcons = [...statusIcons, ...emptyIcons, 'notFound'] as const;
export type PakkiEmptyIconType = typeof emptyIcons[number];
export type PakkiSystemIconType = typeof pakkiSystemIcons[number];

function path(d: string, className?: string) {
	return h('path', { d, className });
}

function dot(x: number, y: number, r: number, className?: string) {
	return h('circle', { cx: x, cy: y, r, className, fill: 'currentColor', stroke: 'none' });
}

function glint(x: number, y: number) {
	return h('g', { transform: `translate(${x} ${y})`, fill: 'currentColor', strokeWidth: 1.5 },
		path('M0 -8 Q1 -1 7 0 Q1 1 0 8 Q-1 1 -7 0 Q-1 -1 0 -8Z', styles.glint),
	);
}

function glyph(type: PakkiSystemIconType) {
	switch (type) {
		case 'notifications':
			return h(Fragment, null,
				h('g', { className: styles.bell },
					path('M35 20v-3a5 5 0 0 1 10 0v3'),
					h('g', { className: styles.clapper }, path('M33 61q1 7 7 7t7 -7', styles.tint)),
					path('M40 19c-11 0-18 8-18 20 0 9-6 11-6 16 0 4 5 5 24 5s24-1 24-5c0-5-6-7-6-16 0-12-7-20-18-20Z', styles.tint),
					path('M30 38q0-7 6-10', styles.highlight),
				),
				path('M10 34q1-9 8-15', styles.echo),
				glint(64, 20),
			);
		case 'notes':
			return h(Fragment, null,
				path('M20 55l-4-27q-2-11 9-13l18-3q6-1 9 2', styles.echo),
				h('g', { className: styles.sheet },
					path('M25 34q0-11 11-11h11q4 0 7 3l8 8q3 3 3 7v15q0 11-11 11H36q-11 0-11-11Z', styles.tint),
					path('M49 24v9q0 6 6 6h9'),
					path('M35 46h18M35 55h11', styles.highlight),
				),
				glint(14, 62),
			);
		case 'saved':
			return h(Fragment, null,
				h('g', { className: styles.sheet },
					path('M19 60V26q0-12 12-12h13q12 0 12 12v34q0 9-7 4l-9-7q-3-2-6 0l-9 7q-6 5-6-4Z', styles.tint),
					path('M30 26h15', styles.highlight),
				),
				glint(67, 39),
			);
		case 'people':
			return h(Fragment, null,
				h('g', { className: styles.echo },
					path('M49 21a10 10 0 1 1 3 19M55 46q13 2 14 12 0 4-6 4'),
				),
				h('g', { className: styles.rise },
					h('circle', { cx: 32, cy: 29, r: 13, className: styles.tint }),
					path('M11 60c0-8 10-13 21-13s21 5 21 13q0 5-8 5H19q-8 0-8-5Z', styles.tint),
				),
			);
		case 'messages':
			return h(Fragment, null,
				path('M26 57q5 5 17 5h8l11 6-1-10q8-5 8-16 0-8-6-13', styles.echo),
				h('g', { className: styles.rise },
					path('M11 34q0-20 23-20t23 20q0 19-23 19h-7l-12 7 2-12q-6-5-6-14Z', styles.tint),
					dot(24, 34, 2.4, styles.beat),
					dot(34, 34, 2.4, styles.beat),
					dot(44, 34, 2.4, styles.beat),
				),
			);
		case 'notFound':
			return h('g', { className: styles.lens },
				h('circle', { cx: 34, cy: 34, r: 22, className: styles.tint }),
				h('path', { d: 'M50 50l15 15', strokeWidth: 6 }),
				path('M22 34q0-8 9-12', styles.highlight),
				path('M31 38h9'),
			);
		case 'empty':
			return h(Fragment, null,
				h('g', { className: styles.rise },
					path('M12 45q0-4 2-8l8-12q3-5 9-5h18q6 0 9 5l8 12q2 4 2 8'),
					path('M12 44h15q2 0 3 3 2 5 10 5t10-5q1-3 3-3h15v9q0 11-11 11H23q-11 0-11-11Z', styles.tint),
				),
				glint(40, 32),
			);
		case 'info':
		case 'question':
			return h('g', { className: styles.rise },
				path('M10 38Q10 10 40 10t30 28q0 27-30 27h-5l-13 6q-3 1-3-2l1-10Q10 53 10 38Z', styles.tint),
				type === 'info' ? path('M40 38v13') : path('M31 31c0-11 18-11 18-1 0 8-9 7-9 14'),
				dot(40, type === 'info' ? 26 : 54, 3.3, styles.beat),
			);
		case 'warn':
			return h('g', { className: styles.rise },
				path('M31 17q9-15 18 0l21 37q7 13-8 13H18Q3 67 10 54Z', styles.tint),
				path('M40 30v13'),
				dot(40, 54, 3.3, styles.beat),
			);
		case 'error':
			return h('g', { className: styles.rise },
				path('M10 40Q10 10 40 10t30 30-30 30-30-30Z', styles.tint),
				path('M30 30l20 20', styles.mark),
				path('M50 30L30 50', styles.mark),
			);
		case 'success':
			return h('g', { className: styles.rise },
				path('M69 37q0 33-29 33-30 0-30-30t30-30q8 0 14 3', styles.tint),
				path('M27 39l11 11 29-30', styles.mark),
			);
		case 'waiting':
			return h(Fragment, null,
				h('circle', { cx: 40, cy: 40, r: 29, opacity: 0.14 }),
				h('g', { className: styles.orbit },
					path('M11 40a29 29 0 0 1 54-15'),
					dot(69, 40, 4),
				),
			);
	}
}

export function PakkiSystemIcon({
	type,
	className,
	style,
	isStatic = false,
	inline = false,
}: {
	type: PakkiSystemIconType;
	className?: string;
	style?: CSSProperties;
	isStatic?: boolean;
	inline?: boolean;
}) {
	return h('svg', {
		key: type,
		'data-pakki-system-icon': type,
		'aria-hidden': true,
		focusable: false,
		className: cx(styles.icon, inline && styles.inline, isStatic && styles.still, className),
		style,
		viewBox: '0 0 80 80',
		fill: 'none',
		stroke: 'currentColor',
		strokeWidth: inline ? 6 : statusIcons.some(icon => icon === type) ? 4.8 : 3.4,
		strokeLinecap: 'round',
		strokeLinejoin: 'round',
	}, glyph(type));
}

export function PakkiAnnouncementIcon({ icon }: { icon?: string | null }) {
	const type = icon === 'warning' ? 'warn' : icon === 'error' || icon === 'success' ? icon : 'info';
	return h(PakkiSystemIcon, { type, inline: true });
}

export function PakkiEllipsis({ isStatic = false }: { isStatic?: boolean } = {}) {
	return h('span', { className: cx(styles.ellipsis, isStatic && styles.still) },
		h('span', null, '.'),
		h('span', null, '.'),
		h('span', null, '.'),
	);
}
