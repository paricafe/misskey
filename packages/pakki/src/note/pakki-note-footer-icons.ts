/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { shouldAnimatePakki } from '../core/pakki-motion.js';
import { h } from '../shell/h.js';
import styles from './pakki-note.module.scss';
import type { PointerEvent, ReactNode } from 'react';

export function playFooterIcon(ev: PointerEvent<HTMLButtonElement>): void {
	const button = ev.currentTarget;
	if (button.disabled || ev.pointerType === 'touch' || !window.matchMedia?.('(hover: hover) and (pointer: fine)').matches) return;
	if (window.document.body.dataset.pakkiAnimate === 'false' || !shouldAnimatePakki()) return;
	for (const part of button.querySelectorAll<SVGAnimationElement>('svg [begin="indefinite"]')) {
		part.beginElement?.();
	}
}

const once = { begin: 'indefinite', restart: 'whenNotActive' };

function icon(...parts: ReactNode[]) {
	return h('svg', {
		viewBox: '0 0 24 24', width: '1.28em', height: '1.28em',
		fill: 'none', stroke: 'currentColor', strokeWidth: 2,
		strokeLinecap: 'round', strokeLinejoin: 'round',
		'aria-hidden': true, focusable: false, pointerEvents: 'none', overflow: 'visible',
	}, ...parts);
}

const reply = 'M9 6L4 11L9 16 M4 11H15C21 11 21 19 15 19';
export const replyIcon = icon(
	h('path', { d: reply }, h('animate', {
		...once, attributeName: 'd', dur: '420ms', keyTimes: '0;.35;.65;1',
		values: [reply, 'M11 6L6 11L11 16 M6 11H15C21 11 21 19 15 19',
			'M8 6L3 11L8 16 M3 11H15C21 11 21 19 15 19', reply].join(';'),
	})),
);

// Both tips and the dashed shaft follow the same loop, half a turn apart.
const orbit = 'M0 0a3 3 0 0 1 3 3v6a3 3 0 0 1 -3 3h-10a3 3 0 0 1 -3 -3v-6a3 3 0 0 1 3 -3Z';
const turn = { ...once, dur: '860ms', calcMode: 'spline', keyTimes: '0;1', keySplines: '0.38 0 0.22 1' };
const tip = h('path', { d: 'M0 0H3 M0 -3L3 0L0 3' },
	h('animateMotion', { ...turn, path: orbit, rotate: 'auto', keyPoints: '0;1' }));

export const renoteIcon = icon(
	h('g', { transform: 'translate(17 6)' },
		h('path', { d: orbit, pathLength: 100, strokeDasharray: '35 15', strokeDashoffset: 35 },
			h('animate', { ...turn, attributeName: 'stroke-dashoffset', from: 35, to: -65 })),
		tip,
	),
	h('g', { transform: 'rotate(180 12 12) translate(17 6)' }, tip),
);

function quoteMark(x: number, values: string) {
	return h('g', { transform: `translate(${x} 0)` },
		h('rect', { y: 5, width: 6, height: 6, rx: 1, fill: 'currentColor', fillOpacity: 0 },
			h('animate', { ...once, attributeName: 'fill-opacity', dur: '500ms', values })),
		h('path', { d: 'M6 10V12A6 6 0 0 1 0 18' }),
	);
}

export const quoteIcon = icon(quoteMark(4, '0;.85;0;0;0'), quoteMark(14, '0;0;0;.85;0'));

function heart(filled: boolean) {
	const outline = 'M12 21L4.5 13C-2 5 8 0 12 7C16 0 26 5 19.5 13Z';
	const beat = 'M12 21L5.5 13C0 7 8 2 12 9C16 2 24 7 18.5 13Z';
	return icon(h('path', { d: outline, className: filled ? styles.pakkiHeartFilled : undefined, fill: filled ? 'currentColor' : 'none' },
		h('animate', {
			...once, attributeName: 'd', dur: '340ms', keyTimes: '0;.36;1',
			calcMode: 'spline', keySplines: '0.35 0 0.65 1;0.22 0.75 0.28 1',
			values: [outline, beat, outline].join(';'),
		})));
}

export const heartIcon = heart(false);
export const likedIcon = heart(true);

export const reactionPickerIcon = icon(
	h('path', { d: 'M21 12A9 9 0 1 0 12 21 M9 10h.01 M9 15Q12 17.5 15 15' }),
	h('path', { d: 'M15 10h.01' },
		h('animate', { ...once, attributeName: 'd', values: 'M15 10h.01;M14 10h2;M15 10h.01', dur: '320ms' })),
	h('path', { d: 'M16 19H22 M19 16V22' },
		h('animateTransform', { ...turn, dur: '460ms', attributeName: 'transform', type: 'rotate', from: '0 19 19', to: '90 19 19' })),
);
