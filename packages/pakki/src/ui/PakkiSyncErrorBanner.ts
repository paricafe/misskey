/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { pakkiI18n } from '../core/runtime.js';
import { PakkiSystemIcon } from '../overlays/PakkiSystemIcon.js';
import { cx, h } from '../shell/h.js';
import { PakkiButton } from './PakkiButton.js';
import styles from './pakki-ui-form.module.scss';
import type { ApiSyncErrorKind } from '@@/js/network.js';
import type { CSSProperties } from 'react';

export type PakkiSyncErrorBannerProps = {
	kind: ApiSyncErrorKind;
	retrying?: boolean;
	showRetry?: boolean;
	onRetry?: () => void;
	className?: string;
	style?: CSSProperties;
};

export function PakkiSyncErrorBanner({
	kind,
	retrying = false,
	showRetry = true,
	onRetry,
	className,
	style,
}: PakkiSyncErrorBannerProps) {
	const messageText = kind === 'offline'
		? pakkiI18n.ts._offlineScreen.header
		: kind === 'server'
			? pakkiI18n.ts.serverIsDead
			: pakkiI18n.ts.somethingHappened;

	return h('div', {
		role: 'alert',
		'data-testid': 'pakki-sync-error-banner',
		'data-telemetry-region': 'banner',
		'data-pakki-sync-error': kind,
		className: cx('_selectable', styles.infoRoot, styles.infoWarn, styles.syncErrorBanner, className),
		style,
	},
	h(PakkiSystemIcon, {
		type: 'warn',
		inline: true,
		className: cx(styles.infoIcon, styles.syncErrorIcon),
	}),
	h('span', { className: styles.infoBody }, messageText),
	showRetry && onRetry && h(PakkiButton, {
		small: true,
		primary: true,
		rounded: true,
		inline: true,
		wait: retrying,
		className: styles.syncErrorRetry,
		onClick: onRetry,
	}, pakkiI18n.ts.retry),
	);
}
