/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { numberFormat } from '@@/js/intl-const.js';
import { useOptionalPakkiSnapshot } from '../core/host-context.js';
import { pakkiI18n } from '../core/runtime.js';
import { cx, h } from '../shell/h.js';
import styles from './pakki-post-form-text-counter.module.scss';

const RING_RADIUS = 10;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export type PakkiPostFormTextCounterProps = {
	textLength: number;
	maxLength?: number;
	variant?: 'menu' | 'compact';
	className?: string;
};

export function PakkiPostFormTextCounter({
	textLength,
	maxLength: maxLengthProp,
	variant = 'menu',
	className,
}: PakkiPostFormTextCounterProps) {
	const snapshot = useOptionalPakkiSnapshot();
	const maxTextLength = Math.max(1, maxLengthProp ?? snapshot?.maxNoteTextLength ?? 1000);
	const remaining = maxTextLength - textLength;
	const percentage = (textLength / maxTextLength) * 100;
	const ratio = Math.min(1, Math.max(0, textLength) / maxTextLength);
	const dashOffset = RING_CIRCUMFERENCE * (1 - ratio);

	if (variant === 'compact' && remaining > 120 && percentage < 75) return null;

	const isOver = textLength > maxTextLength;
	const isWarning = !isOver && percentage > 90;

	const ringSvg = h('svg', {
		className: styles.textCountSvg,
		width: 24,
		height: 24,
		viewBox: '0 0 24 24',
		'aria-hidden': true,
	},
	h('circle', {
		className: styles.textCountTrack,
		cx: 12,
		cy: 12,
		r: RING_RADIUS,
		fill: 'none',
		strokeWidth: 2.25,
	}),
	h('circle', {
		className: styles.textCountProgress,
		'data-pakki-counter-ring': 'progress',
		cx: 12,
		cy: 12,
		r: RING_RADIUS,
		fill: 'none',
		strokeWidth: 2.25,
		strokeLinecap: 'round',
		strokeDasharray: String(RING_CIRCUMFERENCE),
		strokeDashoffset: String(dashOffset),
		transform: 'rotate(-90 12 12)',
	}),
	);

	if (variant === 'compact') {
		return h('div', {
			className: cx(
				styles.textCountCompact,
				isOver && styles.danger,
				isWarning && styles.warning,
				className,
			),
			'data-over-limit': isOver ? 'true' : 'false',
			'data-remaining': String(remaining),
		},
		(remaining <= 120 || isOver) && h('span', { className: styles.textCountRemaining }, String(remaining)),
		ringSvg,
		);
	}

	return h('div', {
		className: cx(styles.textCountRoot, className),
		'data-over-limit': isOver ? 'true' : 'false',
		'data-remaining': String(remaining),
	},
	h('div', { className: styles.textCountLabel }, pakkiI18n.ts.textCount),
	h('div', {
		className: cx(
			styles.textCount,
			isOver && styles.danger,
			isWarning && styles.warning,
		),
	},
	ringSvg,
	h('div', null,
		h('span', { className: styles.textCountCurrent }, numberFormat.format(textLength)),
		' / ',
		numberFormat.format(maxTextLength),
		isOver && h('span', { className: styles.textCountRemaining }, `(${remaining})`),
	),
	),
	);
}
