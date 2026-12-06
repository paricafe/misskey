/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { cx, h } from '../shell/h.js';
import { pakkiI18n } from '../core/runtime.js';
import styles from './pakki-ui-layout.module.scss';
import type { CSSProperties } from 'react';

export type PakkiOnlineStatus = 'online' | 'active' | 'offline' | 'unknown';

export type PakkiUserOnlineIndicatorProps = {
	onlineStatus?: PakkiOnlineStatus | string | null;
	className?: string;
	style?: CSSProperties;
};

export function PakkiUserOnlineIndicator({
	onlineStatus,
	className,
	style,
}: PakkiUserOnlineIndicatorProps) {
	if (!onlineStatus || onlineStatus === 'unknown') {
		return null;
	}

	const statusClass = onlineStatus === 'online'
		? styles.onlineStatusOnline
		: onlineStatus === 'active'
			? styles.onlineStatusActive
			: styles.onlineStatusOffline;

	const title = onlineStatus === 'online'
		? pakkiI18n.ts.online
		: onlineStatus === 'active'
			? pakkiI18n.ts.active
			: pakkiI18n.ts.offline;

	return h('div', {
		className: cx(styles.onlineIndicator, statusClass, className),
		style,
		title,
		'aria-label': title,
	});
}
