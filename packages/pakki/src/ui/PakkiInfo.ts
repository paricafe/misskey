/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { PakkiSystemIcon } from '../overlays/PakkiSystemIcon.js';
import { cx, h } from '../shell/h.js';
import styles from './pakki-ui-form.module.scss';
import type { CSSProperties, ReactNode } from 'react';

export type PakkiInfoProps = {
	warn?: boolean;
	closable?: boolean;
	onClose?: () => void;
	children?: ReactNode;
	className?: string;
	style?: CSSProperties;
};

export function PakkiInfo({
	warn = false,
	closable = false,
	onClose,
	children,
	className,
	style,
}: PakkiInfoProps) {
	return h('div', {
		className: cx('_selectable', styles.infoRoot, warn && styles.infoWarn, className),
		style,
	},
	h(PakkiSystemIcon, { type: warn ? 'warn' : 'info', inline: true, className: styles.infoIcon }),
	h('div', { className: styles.infoBody }, children),
	closable && h('button', {
		type: 'button',
		className: cx('_button', styles.infoCloseBtn),
		onClick: () => onClose?.(),
	}, h('i', { className: 'ti ti-x' })),
	);
}
