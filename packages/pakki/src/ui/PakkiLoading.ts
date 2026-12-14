/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { PakkiSystemIcon } from '../overlays/PakkiSystemIcon.js';
import { cx, h } from '../shell/h.js';
import styles from './pakki-ui-form.module.scss';
import type { CSSProperties } from 'react';

export type PakkiLoadingProps = {
	isStatic?: boolean;
	reserveResult?: boolean;
	inline?: boolean;
	colored?: boolean;
	mini?: boolean;
	em?: boolean;
	className?: string;
	style?: CSSProperties;
};

export function PakkiLoading({
	isStatic = false,
	reserveResult = false,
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
			reserveResult && styles.loadingResult,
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
		h(PakkiSystemIcon, { type: 'waiting', className: styles.loadingSvg, isStatic }),
	),
	);
}
