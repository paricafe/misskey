/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect } from 'react';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../core/host-context.js';
import { isPakkiDrawerOpen } from '../core/pakki-motion.js';
import { pakkiI18n } from '../core/runtime.js';
import { PakkiNotificationToastStack, PakkiStreamDisconnectToast } from '../overlays/PakkiToast.js';
import { h } from '../shell/h.js';
import styles from './pakki-components.module.scss';
import type { PakkiNotificationPosition, PakkiNotificationToastItem } from '../overlays/PakkiToast.js';

export type PakkiGlobalChromeProps = {
	notifications?: readonly PakkiNotificationToastItem[];
	notificationPosition?: PakkiNotificationPosition;
	notificationStackAxis?: 'vertical' | 'horizontal';
	notificationClickable?: boolean;
	onClickNotification?: (item: PakkiNotificationToastItem) => void;
	streamDisconnected?: boolean;
	onReloadStream?: () => void;
	onDismissStreamDisconnected?: () => void;
	isDevBuild?: boolean;
	isBot?: boolean;
	isSafeMode?: boolean;
	onExitSafeMode?: () => void;
	onToggleTheme?: () => void;
};

function isEditableKeyboardTarget(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	const tag = target.tagName;
	return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

export function PakkiGlobalChrome({
	notifications = [],
	notificationPosition = 'close',
	notificationStackAxis = 'vertical',
	notificationClickable = true,
	onClickNotification,
	streamDisconnected = false,
	onReloadStream,
	onDismissStreamDisconnected,
	isDevBuild = false,
	isBot = false,
	isSafeMode = false,
	onExitSafeMode,
	onToggleTheme,
}: PakkiGlobalChromeProps) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();

	useEffect(() => {
		const onKeydown = (ev: globalThis.KeyboardEvent) => {
			if (ev.defaultPrevented || ev.metaKey || ev.ctrlKey || ev.altKey) return;
			if (isEditableKeyboardTarget(ev.target)) return;
			const key = ev.key.toLowerCase();
			if (key === 'p' && snapshot?.user && !isPakkiDrawerOpen()) {
				ev.preventDefault();
				void bridge?.actions.openCompose();
			} else if (key === 'd') {
				ev.preventDefault();
				if (ev.repeat) return;
				if (onToggleTheme) {
					onToggleTheme();
				} else {
					void bridge?.actions.toggleDarkMode();
				}
			}
		};
		window.addEventListener('keydown', onKeydown);
		return () => window.removeEventListener('keydown', onKeydown);
	}, [bridge, onToggleTheme, snapshot?.user]);

	return h('div', { className: styles.globalChromeRoot, 'data-pakki-global-chrome': 'true' },
		notifications.length > 0 && h(PakkiNotificationToastStack, {
			items: notifications,
			position: notificationPosition,
			stackAxis: notificationStackAxis,
			clickable: notificationClickable,
			onClickItem: onClickNotification,
		}),
		h(PakkiStreamDisconnectToast, {
			showing: streamDisconnected,
			onReload: onReloadStream ?? (() => {
				if (typeof window !== 'undefined') window.location.reload();
			}),
			onDismiss: onDismissStreamDisconnected ?? (() => {}),
		}),
		(isDevBuild || isBot || isSafeMode) && h('div', { className: styles.statusTickers },
			isDevBuild && h('div', { className: styles.statusTickerItem }, 'DEV BUILD'),
			isBot && h('div', { className: styles.statusTickerItem }, pakkiI18n.ts.loggedInAsBot),
			isSafeMode && h('div', { className: styles.statusTickerItem },
				h('span', null, pakkiI18n.ts.safeModeEnabled),
				onExitSafeMode && h('button', {
					type: 'button',
					className: '_textButton',
					style: { pointerEvents: 'all', marginLeft: '6px' },
					onClick: onExitSafeMode,
				}, pakkiI18n.ts.turnItOff),
			),
		),
	);
}
