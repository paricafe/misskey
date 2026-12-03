/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { PakkiBridgeActions, PakkiNavItem } from './types.js';

export const PAKKI_NAV_LONG_PRESS_MS = 280;
export const PAKKI_NAV_CANCEL_MOVE_PX = 8;

export type PakkiNavDropTarget =
	| { kind: 'primary'; id: string | null; position: 'before' | 'after' }
	| { kind: 'drawer' }
	| { kind: 'mobileDrawer'; id: string; position: 'before' | 'after' }
	| null;

export type PakkiNavActiveDrag = {
	source: 'primary' | 'secondary' | 'mobileDrawer';
	item: PakkiNavItem;
	pointerX: number;
	pointerY: number;
	offsetX: number;
	offsetY: number;
	width: number;
};

export type PakkiNavDragController = {
	active: PakkiNavActiveDrag | null;
	dropTarget: PakkiNavDropTarget;
	startPress: (source: 'primary' | 'secondary' | 'mobileDrawer', item: PakkiNavItem, ev: ReactPointerEvent<HTMLElement>) => void;
	shouldSuppressClick: () => boolean;
};

type UsePakkiNavDragOptions = {
	enabled: boolean;
	drawerOpen: boolean;
	navPrimary: readonly PakkiNavItem[];
	actions: PakkiBridgeActions;
};

type PendingPress = {
	pointerId: number;
	source: 'primary' | 'secondary' | 'mobileDrawer';
	item: PakkiNavItem;
	startX: number;
	startY: number;
	offsetX: number;
	offsetY: number;
	width: number;
};

function pointInRect(x: number, y: number, rect: DOMRect): boolean {
	return rect.width > 0 && rect.height > 0 && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}

function resolveMobileDrawerDropTarget(clientX: number, clientY: number): PakkiNavDropTarget {
	const drawerEl = window.document.querySelector<HTMLElement>('[data-pakki-drawer="true"][data-pakki-drawer-open="true"]');
	if (!drawerEl || !pointInRect(clientX, clientY, drawerEl.getBoundingClientRect())) {
		return null;
	}
	const items = Array.from(drawerEl.querySelectorAll<HTMLElement>('[data-pakki-mobile-drawer-nav-id]'));
	if (items.length === 0) return null;

	for (const el of items) {
		const rect = el.getBoundingClientRect();
		if (clientY >= rect.top && clientY <= rect.bottom) {
			const id = el.getAttribute('data-pakki-mobile-drawer-nav-id');
			if (id) {
				const position: 'before' | 'after' = clientY < rect.top + rect.height / 2 ? 'before' : 'after';
				return { kind: 'mobileDrawer', id, position };
			}
		}
	}

	const first = items[0];
	const firstRect = first.getBoundingClientRect();
	if (clientY < firstRect.top) {
		const firstId = first.getAttribute('data-pakki-mobile-drawer-nav-id');
		return firstId ? { kind: 'mobileDrawer', id: firstId, position: 'before' } : null;
	}
	const last = items[items.length - 1];
	const lastId = last.getAttribute('data-pakki-mobile-drawer-nav-id');
	return lastId ? { kind: 'mobileDrawer', id: lastId, position: 'after' } : null;
}

function resolveDropTarget(
	clientX: number,
	clientY: number,
	drag: Pick<PakkiNavActiveDrag, 'source' | 'item'>,
	drawerOpen: boolean,
): PakkiNavDropTarget {
	if (drag.source === 'mobileDrawer') {
		return drawerOpen ? resolveMobileDrawerDropTarget(clientX, clientY) : null;
	}

	const navButtons = Array.from(window.document.querySelectorAll<HTMLElement>('[data-pakki-nav-id]'));
	for (const el of navButtons) {
		const rect = el.getBoundingClientRect();
		if (pointInRect(clientX, clientY, rect)) {
			const id = el.getAttribute('data-pakki-nav-id');
			if (id) {
				const position: 'before' | 'after' = clientY < rect.top + rect.height / 2 ? 'before' : 'after';
				return { kind: 'primary', id, position };
			}
		}
	}

	const navList = window.document.querySelector<HTMLElement>('[data-pakki-nav-list="true"]');
	if (navList && pointInRect(clientX, clientY, navList.getBoundingClientRect())) {
		return { kind: 'primary', id: null, position: 'after' };
	}

	if (drawerOpen && drag.source === 'primary' && drag.item.id !== 'timeline') {
		const drawerEl = window.document.querySelector<HTMLElement>('[data-pakki-drawer="true"][data-pakki-drawer-open="true"]');
		if (drawerEl && pointInRect(clientX, clientY, drawerEl.getBoundingClientRect())) {
			return { kind: 'drawer' };
		}
	}

	return null;
}

export function usePakkiNavDrag({
	enabled,
	drawerOpen,
	navPrimary,
	actions,
}: UsePakkiNavDragOptions): PakkiNavDragController {
	const [active, setActive] = useState<PakkiNavActiveDrag | null>(null);
	const [dropTarget, setDropTarget] = useState<PakkiNavDropTarget>(null);

	const pendingRef = useRef<PendingPress | null>(null);
	const activeRef = useRef<PakkiNavActiveDrag | null>(null);
	const dropTargetRef = useRef<PakkiNavDropTarget>(null);
	const pressTimerRef = useRef<number | null>(null);
	const suppressClickUntilRef = useRef(0);
	const swallowClickCleanupRef = useRef<(() => void) | null>(null);

	const clearSwallowClick = useCallback(() => {
		swallowClickCleanupRef.current?.();
		swallowClickCleanupRef.current = null;
		suppressClickUntilRef.current = 0;
	}, []);
	const clickCleanupTimerRef = useRef<number | null>(null);
	const prevUserSelectRef = useRef<string | null>(null);
	const drawerScrollLockRef = useRef<{ el: HTMLElement; prevOverflowY: string } | null>(null);
	const touchPreventRef = useRef<(() => void) | null>(null);

	const latestRef = useRef({ enabled, drawerOpen, navPrimary, actions });
	latestRef.current = { enabled, drawerOpen, navPrimary, actions };

	const clearTimer = useCallback(() => {
		if (pressTimerRef.current != null) {
			window.clearTimeout(pressTimerRef.current);
			pressTimerRef.current = null;
		}
	}, []);

	const restoreUserSelect = useCallback(() => {
		if (prevUserSelectRef.current !== null) {
			window.document.body.style.userSelect = prevUserSelectRef.current;
			prevUserSelectRef.current = null;
		}
		if (drawerScrollLockRef.current) {
			drawerScrollLockRef.current.el.style.overflowY = drawerScrollLockRef.current.prevOverflowY;
			drawerScrollLockRef.current = null;
		}
		touchPreventRef.current?.();
		touchPreventRef.current = null;
	}, []);

	const blockNextWindowClick = useCallback(() => {
		clearSwallowClick();
		suppressClickUntilRef.current = Date.now() + 80;
		const swallowClick = (ev: MouseEvent) => {
			ev.preventDefault();
			ev.stopPropagation();
			clearSwallowClick();
		};
		window.addEventListener('click', swallowClick, true);
		const timerId = window.setTimeout(() => {
			clearSwallowClick();
		}, 80);
		clickCleanupTimerRef.current = timerId;
		swallowClickCleanupRef.current = () => {
			window.removeEventListener('click', swallowClick, true);
			window.clearTimeout(timerId);
			if (clickCleanupTimerRef.current === timerId) {
				clickCleanupTimerRef.current = null;
			}
		};
	}, [clearSwallowClick]);

	const cleanupWindowListenersRef = useRef<(() => void) | null>(null);

	const resetDrag = useCallback((commit: boolean) => {
		clearTimer();
		cleanupWindowListenersRef.current?.();
		cleanupWindowListenersRef.current = null;
		restoreUserSelect();

		const currentActive = activeRef.current;
		const currentTarget = dropTargetRef.current;

		pendingRef.current = null;
		activeRef.current = null;
		dropTargetRef.current = null;
		setActive(null);
		setDropTarget(null);

		if (!currentActive) return;
		blockNextWindowClick();

		if (!commit || !currentTarget) return;
		const { actions: currentActions, navPrimary: currentPrimary } = latestRef.current;
		if (currentTarget.kind === 'primary') {
			if (currentActive.source === 'primary') {
				if (currentTarget.id) {
					if (currentTarget.id !== currentActive.item.id) {
						currentActions.reorderNavPrimary(currentActive.item.id, currentTarget.id, currentTarget.position);
					}
				} else {
					const lastItem = currentPrimary[currentPrimary.length - 1];
					if (lastItem && lastItem.id !== currentActive.item.id) {
						currentActions.reorderNavPrimary(currentActive.item.id, lastItem.id, 'after');
					}
				}
			} else {
				currentActions.addNavPrimaryItem(currentActive.item.id, currentTarget.id, currentTarget.position);
			}
			return;
		}

		if (currentTarget.kind === 'mobileDrawer') {
			if (currentActive.source === 'mobileDrawer' && currentTarget.id !== currentActive.item.id) {
				currentActions.reorderMobileDrawerNav(currentActive.item.id, currentTarget.id, currentTarget.position);
			}
			return;
		}

		if (currentActive.source === 'primary' && currentActive.item.id !== 'timeline') {
			currentActions.removeNavPrimaryItem(currentActive.item.id);
		}
	}, [blockNextWindowClick, clearTimer, restoreUserSelect]);

	const startPress = useCallback((source: 'primary' | 'secondary' | 'mobileDrawer', item: PakkiNavItem, ev: ReactPointerEvent<HTMLElement>) => {
		if (!latestRef.current.enabled) return;
		if (ev.pointerType === 'mouse' && ev.button !== 0) return;

		resetDrag(false);

		const rect = ev.currentTarget.getBoundingClientRect();
		const pending: PendingPress = {
			pointerId: ev.pointerId,
			source,
			item,
			startX: ev.clientX,
			startY: ev.clientY,
			offsetX: ev.clientX - rect.left,
			offsetY: ev.clientY - rect.top,
			width: Math.max(48, Math.round(rect.width)),
		};
		pendingRef.current = pending;

		const preventContextMenu = (menuEv: MouseEvent) => {
			if (activeRef.current) {
				menuEv.preventDefault();
			}
		};

		const onPointerMove = (moveEv: PointerEvent) => {
			if (moveEv.pointerId !== pending.pointerId) return;

			if (!activeRef.current) {
				const dist = Math.hypot(moveEv.clientX - pending.startX, moveEv.clientY - pending.startY);
				if (dist > PAKKI_NAV_CANCEL_MOVE_PX) {
					resetDrag(false);
				}
				return;
			}

			const updated: PakkiNavActiveDrag = {
				...activeRef.current,
				pointerX: moveEv.clientX,
				pointerY: moveEv.clientY,
			};
			activeRef.current = updated;
			setActive(updated);

			const nextTarget = resolveDropTarget(
				moveEv.clientX,
				moveEv.clientY,
				updated,
				latestRef.current.drawerOpen,
			);
			dropTargetRef.current = nextTarget;
			setDropTarget(nextTarget);
		};

		const onPointerUp = (upEv: PointerEvent) => {
			if (upEv.pointerId !== pending.pointerId) return;
			resetDrag(true);
		};

		const onPointerCancel = (cancelEv: PointerEvent) => {
			if (cancelEv.pointerId !== pending.pointerId) return;
			resetDrag(false);
		};

		window.addEventListener('pointermove', onPointerMove);
		window.addEventListener('pointerup', onPointerUp);
		window.addEventListener('pointercancel', onPointerCancel);
		window.addEventListener('contextmenu', preventContextMenu, true);

		cleanupWindowListenersRef.current = () => {
			window.removeEventListener('pointermove', onPointerMove);
			window.removeEventListener('pointerup', onPointerUp);
			window.removeEventListener('pointercancel', onPointerCancel);
			window.removeEventListener('contextmenu', preventContextMenu, true);
		};

		pressTimerRef.current = window.setTimeout(() => {
			pressTimerRef.current = null;
			const currentPending = pendingRef.current;
			if (!currentPending || !latestRef.current.enabled) return;

			prevUserSelectRef.current = window.document.body.style.userSelect;
			window.document.body.style.userSelect = 'none';

			if (currentPending.source === 'mobileDrawer') {
				const drawerEl = window.document.querySelector<HTMLElement>('[data-pakki-drawer="true"]');
				if (drawerEl) {
					drawerScrollLockRef.current = {
						el: drawerEl,
						prevOverflowY: drawerEl.style.overflowY,
					};
					drawerEl.style.overflowY = 'hidden';
				}
				const preventTouchScroll = (touchEv: TouchEvent) => {
					if (activeRef.current) {
						touchEv.preventDefault();
					}
				};
				window.addEventListener('touchmove', preventTouchScroll, { passive: false });
				touchPreventRef.current = () => {
					window.removeEventListener('touchmove', preventTouchScroll);
				};
			}

			const initialActive: PakkiNavActiveDrag = {
				source: currentPending.source,
				item: currentPending.item,
				pointerX: currentPending.startX,
				pointerY: currentPending.startY,
				offsetX: currentPending.offsetX,
				offsetY: currentPending.offsetY,
				width: currentPending.width,
			};
			activeRef.current = initialActive;
			setActive(initialActive);

			const initialTarget = resolveDropTarget(
				initialActive.pointerX,
				initialActive.pointerY,
				initialActive,
				latestRef.current.drawerOpen,
			);
			dropTargetRef.current = initialTarget;
			setDropTarget(initialTarget);
		}, PAKKI_NAV_LONG_PRESS_MS);
	}, [resetDrag]);

	const shouldSuppressClick = useCallback(() => {
		return Boolean(activeRef.current) || Date.now() < suppressClickUntilRef.current;
	}, []);

	useEffect(() => {
		if (!enabled) {
			resetDrag(false);
		}
	}, [enabled, resetDrag]);

	useEffect(() => {
		return () => {
			resetDrag(false);
			clearSwallowClick();
		};
	}, [clearSwallowClick, resetDrag]);

	return {
		active,
		dropTarget,
		startPress,
		shouldSuppressClick,
	};
}
