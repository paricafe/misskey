/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { cx, h } from '../../shell/h.js';
import styles from './pakki-pages-shared.module.scss';
import type { CSSProperties } from 'react';

export type PakkiDateSeparatorProps = {
	prevText: string;
	nextText: string;
	className?: string;
	style?: CSSProperties;
};

export function PakkiDateSeparator({
	prevText,
	nextText,
	className,
	style,
}: PakkiDateSeparatorProps) {
	return h('div', {
		className: cx(styles.dateSeparator, className),
		style,
		'data-pakki-date-separator': 'true',
	},
	h('span', { className: styles.dateSeparatorPart },
		h('i', { className: 'ti ti-chevron-up', 'aria-hidden': true }),
		prevText,
	),
	h('span', { className: styles.dateSeparatorDivider, 'aria-hidden': true }),
	h('span', { className: styles.dateSeparatorPart },
		nextText,
		h('i', { className: 'ti ti-chevron-down', 'aria-hidden': true }),
	),
	);
}
