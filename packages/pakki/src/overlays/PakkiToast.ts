/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useOptionalPakkiSnapshot } from '../core/host-context.js';
import { pakkiI18n } from '../core/runtime.js';
import { schedulePakkiEnterFrame, shouldAnimatePakki } from '../core/pakki-motion.js';
import { cx, h } from '../shell/h.js';
import { PakkiButton } from '../ui/PakkiButton.js';
import { claimPakkiZIndex } from './overlay-stack.js';
import { PakkiSystemIcon } from './PakkiSystemIcon.js';
import styles from './pakki-popups-banners.module.scss';
import type { ReactNode } from 'react';

export type PakkiToastProps = {
	message: string;
	durationMs?: number;
	portal?: boolean;
	onClosed?: () => void;
};

export function PakkiToast({
	message,
	durationMs = 4000,
	portal = true,
	onClosed,
}: PakkiToastProps) {
	const snapshot = useOptionalPakkiSnapshot();
	const animated = snapshot ? snapshot.animation : shouldAnimatePakki();
	const [zIndex] = useState(() => claimPakkiZIndex('high'));
	const [showing, setShowing] = useState(true);
	const [entered, setEntered] = useState(!animated);
	const onClosedRef = useRef(onClosed);
	onClosedRef.current = onClosed;

	useEffect(() => {
		if (!animated) {
			setEntered(true);
			return undefined;
		}
		return schedulePakkiEnterFrame(() => setEntered(true));
	}, [animated]);

	useEffect(() => {
		const hideTimer = window.setTimeout(() => setShowing(false), durationMs);
		return () => window.clearTimeout(hideTimer);
	}, [durationMs]);

	useEffect(() => {
		if (showing) return undefined;
		const closeTimer = window.setTimeout(() => onClosedRef.current?.(), animated ? 240 : 0);
		return () => window.clearTimeout(closeTimer);
	}, [animated, showing]);

	const node = h('div', {
		role: 'status',
		className: cx('_acrylic', styles.toastRoot, (!showing || !entered) && styles.toastHidden),
		style: { zIndex },
	}, h('div', { className: styles.toastBody }, message));
	if (portal && typeof window !== 'undefined' && window.document?.body) {
		return createPortal(node, window.document.body);
	}
	return node;
}

export type PakkiNotificationToastItem = {
	id: string;
	title?: ReactNode;
	body?: ReactNode;
	content?: ReactNode;
};

export type PakkiNotificationPosition = 'leftTop' | 'rightTop' | 'leftBottom' | 'rightBottom' | 'close';

export function PakkiNotificationToastStack({
	items,
	position = 'rightTop',
	stackAxis = 'vertical',
	clickable = true,
	portal = true,
	onClickItem,
}: {
	items: readonly PakkiNotificationToastItem[];
	position?: PakkiNotificationPosition;
	stackAxis?: 'vertical' | 'horizontal';
	clickable?: boolean;
	portal?: boolean;
	onClickItem?: (item: PakkiNotificationToastItem) => void;
}) {
	if (position === 'close' || items.length === 0) {
		return null;
	}

	const posClass = position === 'leftTop'
		? styles.notifLeftTop
		: position === 'leftBottom'
			? styles.notifLeftBottom
			: position === 'rightBottom'
				? styles.notifRightBottom
				: styles.notifRightTop;

	const node = h('div', {
		className: cx(
			styles.notifStack,
			posClass,
			stackAxis === 'horizontal' ? styles.notifHorizontal : styles.notifVertical,
		),
	},
	items.map((item) => h('div', {
		key: item.id,
		className: cx('_acrylic', styles.notifCard),
		style: { pointerEvents: clickable ? 'auto' : 'none' },
		onClick: clickable && onClickItem ? () => onClickItem(item) : undefined,
	}, item.content ?? [
		item.title && h('div', { key: 't', style: { fontWeight: 'bold' } }, item.title),
		item.body && h('div', { key: 'b' }, item.body),
	])),
	);
	if (portal && typeof window !== 'undefined' && window.document?.body) {
		return createPortal(node, window.document.body);
	}
	return node;
}

export function PakkiStreamDisconnectToast({
	showing,
	portal = true,
	onReload,
	onDismiss,
}: {
	showing: boolean;
	portal?: boolean;
	onReload: () => void;
	onDismiss: () => void;
}) {
	const [zIndex] = useState(() => claimPakkiZIndex('high'));
	if (!showing) return null;

	const node = h('div', {
		role: 'status',
		className: cx('_panel', '_shadow', styles.streamDisconnectToast),
		style: { zIndex },
		onClick: onDismiss,
	},
	h('div', null, h(PakkiSystemIcon, { type: 'warn', inline: true }), ' ', pakkiI18n.ts.disconnectedFromServer),
	h('div', { className: styles.streamDisconnectActions },
		h(PakkiButton, {
			primary: true,
			small: true,
			inline: true,
			onClick: (ev) => {
				ev.stopPropagation();
				onReload();
			},
		}, pakkiI18n.ts.reload),
		h(PakkiButton, {
			small: true,
			inline: true,
			onClick: (ev) => {
				ev.stopPropagation();
				onDismiss();
			},
		}, pakkiI18n.ts.doNothing),
	),
	);
	if (portal && typeof window !== 'undefined' && window.document?.body) {
		return createPortal(node, window.document.body);
	}
	return node;
}
