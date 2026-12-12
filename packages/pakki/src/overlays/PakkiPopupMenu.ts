/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useOptionalPakkiSnapshot } from '../core/host-context.js';
import { schedulePakkiEnterFrame, shouldAnimatePakki } from '../core/pakki-motion.js';
import { cx, h } from '../shell/h.js';
import { PakkiMenu } from './PakkiMenu.js';
import { PakkiModal } from './PakkiModal.js';
import { claimPakkiZIndex } from './overlay-stack.js';
import styles from './pakki-overlays.module.scss';
import type { PakkiModalHandle } from './PakkiModal.js';
import type { PakkiMenuItemInput } from './PakkiMenu.js';
import type { ReactNode } from 'react';

export type PakkiPopupMenuProps = {
	items: readonly PakkiMenuItemInput[];
	align?: 'center' | 'left' | 'right' | string;
	width?: number;
	anchorElement?: HTMLElement | null;
	returnFocusTo?: HTMLElement | null;
	isTouchUsing?: boolean;
	isSmartphone?: boolean;
	debugDisablePredictionCone?: boolean;
	debugShowPredictionCone?: boolean;
	onClosing?: () => void;
	onClosed?: () => void;
};

export function PakkiPopupMenu({
	items,
	align,
	width,
	anchorElement = null,
	returnFocusTo = null,
	isTouchUsing,
	isSmartphone,
	debugDisablePredictionCone,
	debugShowPredictionCone,
	onClosing,
	onClosed,
}: PakkiPopupMenuProps): ReactNode {
	const modalRef = useRef<PakkiModalHandle | null>(null);
	const closing = useRef(false);

	const handleClose = useCallback(() => {
		if (closing.current) return;
		closing.current = true;
		modalRef.current?.close();
	}, []);

	return h(PakkiModal, {
		ref: modalRef,
		zPriority: 'high',
		anchorElement,
		returnFocusTo,
		isTouchUsing,
		isSmartphone,
		transparentBg: true,
		onClick: handleClose,
		onEsc: handleClose,
		onClose: onClosing,
		onClosed,
		renderContent: ({ maxHeight, type }) => h(PakkiMenu, {
			items,
			align,
			width,
			maxHeight,
			asDrawer: type === 'drawer',
			isTouchUsing: isSmartphone || isTouchUsing,
			debugDisablePredictionCone,
			debugShowPredictionCone,
			onClose: handleClose,
		}),
	});
}

export type PakkiContextMenuProps = {
	items: readonly PakkiMenuItemInput[];
	x: number;
	y: number;
	portal?: boolean;
	onClosed?: () => void;
};

export function PakkiContextMenu({
	items,
	x,
	y,
	portal = true,
	onClosed,
}: PakkiContextMenuProps) {
	const snapshot = useOptionalPakkiSnapshot();
	const animated = snapshot ? snapshot.animation : shouldAnimatePakki();
	const rootRef = useRef<HTMLDivElement | null>(null);
	const onClosedRef = useRef(onClosed);
	onClosedRef.current = onClosed;
	const [zIndex] = useState(() => claimPakkiZIndex('high'));
	const [showing, setShowing] = useState(true);
	const [entered, setEntered] = useState(!animated);
	const [pos, setPos] = useState<{ left: number; top: number }>({
		left: x + 1,
		top: y + 1,
	});

	const close = useCallback(() => {
		setShowing(false);
	}, []);

	useLayoutEffect(() => {
		if (!rootRef.current || typeof window === 'undefined') return;
		const el = rootRef.current;
		const align = () => {
			const left = Math.max(0, Math.min(x + 1, window.innerWidth - 16 - el.offsetWidth));
			const top = Math.max(0, Math.min(y + 1, window.innerHeight - 16 - el.offsetHeight));
			setPos((prev) => (prev.left === left && prev.top === top ? prev : { left, top }));
		};
		align();
		const observer = typeof window.ResizeObserver === 'function' ? new window.ResizeObserver(align) : null;
		observer?.observe(el);
		window.addEventListener('resize', align);
		return () => {
			window.removeEventListener('resize', align);
			observer?.disconnect();
		};
	}, [x, y]);

	useEffect(() => {
		if (!animated) {
			setEntered(true);
			return undefined;
		}
		return schedulePakkiEnterFrame(() => setEntered(true));
	}, [animated]);

	useEffect(() => {
		if (typeof window === 'undefined') return;
		const onMouseDown = (ev: MouseEvent) => {
			if (!rootRef.current) return;
			const target = ev.target as Node | null;
			if (target && !rootRef.current.contains(target)) {
				close();
			}
		};
		window.document.body.addEventListener('mousedown', onMouseDown);
		return () => window.document.body.removeEventListener('mousedown', onMouseDown);
	}, [close]);

	useEffect(() => {
		if (showing) return;
		const timer = window.setTimeout(() => onClosedRef.current?.(), animated ? 120 : 0);
		return () => window.clearTimeout(timer);
	}, [animated, showing]);

	const node = h('div', {
		ref: rootRef,
		className: cx(
			styles.contextMenuRoot,
			(!showing || !entered) && styles.contextMenuHidden,
		),
		style: {
			zIndex,
			left: `${pos.left}px`,
			top: `${pos.top}px`,
		},
	},
	h(PakkiMenu, {
		items,
		onClose: () => close(),
	}),
	);

	if (portal && typeof window !== 'undefined' && window.document?.body) {
		return createPortal(node, window.document.body);
	}
	return node;
}
