/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { CSSProperties } from 'react';
import { cx, h } from '../shell/h.js';
import styles from './pakki-ui-form.module.scss';

export type PakkiLoadingProps = {
	isStatic?: boolean;
	inline?: boolean;
	colored?: boolean;
	mini?: boolean;
	em?: boolean;
	className?: string;
	style?: CSSProperties;
};

export function PakkiLoading({
	isStatic = false,
	inline = false,
	colored = true,
	mini = false,
	em = false,
	className,
	style,
}: PakkiLoadingProps) {
	return h('div', {
		className: cx(
			styles.loadingRoot,
			inline && styles.loadingInline,
			colored && styles.loadingColored,
			mini && styles.loadingMini,
			em && styles.loadingEm,
			className,
		),
		style,
		role: 'status',
		'aria-live': 'polite',
	},
	h('div', { className: styles.loadingContainer },
		h('svg', {
			className: cx(styles.loadingSvg, isStatic && styles.loadingStatic),
			viewBox: '0 0 24 24',
			fill: 'none',
			'aria-hidden': true,
		},
		h('circle', { className: styles.loadingTrack, cx: 12, cy: 12, r: 9.25 }),
		h('circle', { className: styles.loadingArc, cx: 12, cy: 12, r: 9.25 }),
		),
	),
	);
}
