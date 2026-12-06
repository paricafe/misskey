/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ReactNode } from 'react';
import { useOptionalPakkiSnapshot } from '../core/host-context.js';
import { shouldAnimatePakki } from '../core/pakki-motion.js';
import { cx, h } from '../shell/h.js';
import { PakkiMenu } from './PakkiMenu.js';
import type { PakkiMenuItemInput } from './PakkiMenu.js';
import { PakkiModal } from './PakkiModal.js';
import type { PakkiModalHandle } from './PakkiModal.js';
import { claimPakkiZIndex } from './overlay-stack.js';
import styles from './pakki-overlays.module.scss';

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
	const [manualShowing, setManualShowing] = useState(true);
	const [hiding, setHiding] = useState(false);
	const [drawerStack, setDrawerStack] = useState<readonly PakkiMenuItemInput[] | null>(null);

	const handleClose = useCallback(() => {
		if (!manualShowing) return;
		onClosing?.();
		setManualShowing(false);
		modalRef.current?.close();
	}, [manualShowing, onClosing]);

	const handleHide = useCallback(() => {
		setManualShowing(false);
		setHiding(true);
		modalRef.current?.close();
	}, []);

	const handleModalClosed = useCallback(() => {
		if (hiding) return;
		onClosed?.();
	}, [hiding, onClosed]);

	const handleMenuClose = useCallback(() => {
		if (hiding) {
			setHiding(false);
			setDrawerStack(null);
			onClosed?.();
			return;
		}
		handleClose();
	}, [handleClose, hiding, onClosed]);

	return h('div', null,
		h(PakkiModal, {
			ref: modalRef,
			manualShowing,
			zPriority: 'high',
			anchorElement,
			returnFocusTo,
			isTouchUsing,
			isSmartphone,
			transparentBg: true,
			onClick: handleClose,
			onClose: () => {
				if (!hiding) onClosing?.();
			},
			onClosed: handleModalClosed,
			renderContent: ({ maxHeight, type }) => h(PakkiMenu, {
				items,
				align,
				width,
				maxHeight,
				asDrawer: type === 'drawer',
				isTouchUsing,
				debugDisablePredictionCone,
				debugShowPredictionCone,
				onClose: handleMenuClose,
				onHide: handleHide,
				onOpenDrawerSubmenu: (subItems) => {
					setDrawerStack(subItems);
				},
			}),
		}),
		drawerStack && h(PakkiPopupMenu, {
			items: drawerStack,
			isTouchUsing,
			isSmartphone,
			debugDisablePredictionCone,
			debugShowPredictionCone,
			onClosed: () => {
				setDrawerStack(null);
				setHiding(false);
				onClosed?.();
			},
		}),
	);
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
		let left = x + 1;
		let top = y + 1;
		if (left + el.offsetWidth > window.innerWidth - 16) {
			left = window.innerWidth - 16 - el.offsetWidth;
		}
		if (top + el.offsetHeight > window.innerHeight - 16) {
			top = window.innerHeight - 16 - el.offsetHeight;
		}
		if (left < 0) left = 0;
		if (top < 0) top = 0;
		setPos((prev) => (prev.left === left && prev.top === top ? prev : { left, top }));
	}, [x, y]);

	useEffect(() => {
		if (!animated) {
			setEntered(true);
			return undefined;
		}
		const rafId = window.requestAnimationFrame(() => setEntered(true));
		return () => window.cancelAnimationFrame(rafId);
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
		const timer = window.setTimeout(() => onClosedRef.current?.(), animated ? 300 : 0);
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
