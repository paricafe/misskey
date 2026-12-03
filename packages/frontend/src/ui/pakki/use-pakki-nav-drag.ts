/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
	setGhostRef?: (node: HTMLDivElement | null) => void;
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

type CachedRectEntry = {
	id: string;
	rect: DOMRect;
};

type CachedDragRects = {
	drawerRect: DOMRect | null;
	navListRect: DOMRect | null;
	primaryItems: CachedRectEntry[];
	mobileDrawerItems: CachedRectEntry[];
};

function pointInRect(x: number, y: number, rect: DOMRect): boolean {
	return rect.width > 0 && rect.height > 0 && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}

function captureDragRects(): CachedDragRects {
	const drawerEl = window.document.querySelector<HTMLElement>('[data-pakki-drawer="true"][data-pakki-drawer-open="true"]');
	const navListEl = window.document.querySelector<HTMLElement>('[data-pakki-nav-list="true"]');
	const primaryItems = Array.from(window.document.querySelectorAll<HTMLElement>('[data-pakki-nav-id]'))
		.map((el) => ({ id: el.getAttribute('data-pakki-nav-id') ?? '', rect: el.getBoundingClientRect() }))
		.filter((entry) => entry.id.length > 0);
	const mobileDrawerItems = drawerEl
		? Array.from(drawerEl.querySelectorAll<HTMLElement>('[data-pakki-mobile-drawer-nav-id]'))
			.map((el) => ({ id: el.getAttribute('data-pakki-mobile-drawer-nav-id') ?? '', rect: el.getBoundingClientRect() }))
			.filter((entry) => entry.id.length > 0)
		: [];
	return {
		drawerRect: drawerEl ? drawerEl.getBoundingClientRect() : null,
		navListRect: navListEl ? navListEl.getBoundingClientRect() : null,
		primaryItems,
		mobileDrawerItems,
	};
}

function isSameDropTarget(a: PakkiNavDropTarget, b: PakkiNavDropTarget): boolean {
	if (a === b) return true;
	if (!a || !b || a.kind !== b.kind) return false;
	if (a.kind === 'drawer') return true;
	if (a.kind === 'primary' && b.kind === 'primary') {
		return a.id === b.id && a.position === b.position;
	}
	if (a.kind === 'mobileDrawer' && b.kind === 'mobileDrawer') {
		return a.id === b.id && a.position === b.position;
	}
	return false;
}

function resolveMobileDrawerDropTarget(clientX: number, clientY: number, rects: CachedDragRects): PakkiNavDropTarget {
	if (!rects.drawerRect || !pointInRect(clientX, clientY, rects.drawerRect) || rects.mobileDrawerItems.length === 0) {
		return null;
	}

	for (const entry of rects.mobileDrawerItems) {
		if (clientY >= entry.rect.top && clientY <= entry.rect.bottom) {
			const position: 'before' | 'after' = clientY < entry.rect.top + entry.rect.height / 2 ? 'before' : 'after';
			return { kind: 'mobileDrawer', id: entry.id, position };
		}
	}

	const first = rects.mobileDrawerItems[0];
	if (clientY < first.rect.top) {
		return { kind: 'mobileDrawer', id: first.id, position: 'before' };
	}
	const last = rects.mobileDrawerItems[rects.mobileDrawerItems.length - 1];
	return { kind: 'mobileDrawer', id: last.id, position: 'after' };
}

function resolveDropTarget(
	clientX: number,
	clientY: number,
	drag: Pick<PakkiNavActiveDrag, 'source' | 'item'>,
	drawerOpen: boolean,
	rects: CachedDragRects,
): PakkiNavDropTarget {
	if (drag.source === 'mobileDrawer') {
		return drawerOpen ? resolveMobileDrawerDropTarget(clientX, clientY, rects) : null;
	}

	for (const entry of rects.primaryItems) {
		if (pointInRect(clientX, clientY, entry.rect)) {
			const position: 'before' | 'after' = clientY < entry.rect.top + entry.rect.height / 2 ? 'before' : 'after';
			return { kind: 'primary', id: entry.id, position };
		}
	}

	if (rects.navListRect && pointInRect(clientX, clientY, rects.navListRect)) {
		return { kind: 'primary', id: null, position: 'after' };
	}

	if (drawerOpen && drag.source === 'primary' && drag.item.id !== 'timeline') {
		if (rects.drawerRect && pointInRect(clientX, clientY, rects.drawerRect)) {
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
	const cachedRectsRef = useRef<CachedDragRects | null>(null);
	const ghostElRef = useRef<HTMLDivElement | null>(null);
	const ghostRafRef = useRef<number | null>(null);
	const pressTimerRef = useRef<number | null>(null);
	const suppressClickUntilRef = useRef(0);
	const swallowClickCleanupRef = useRef<(() => void) | null>(null);

	const setGhostRef = useCallback((node: HTMLDivElement | null) => {
		ghostElRef.current = node;
	}, []);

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
		if (ghostRafRef.current != null) {
			window.cancelAnimationFrame(ghostRafRef.current);
			ghostRafRef.current = null;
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
		cachedRectsRef.current = null;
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

			activeRef.current.pointerX = moveEv.clientX;
			activeRef.current.pointerY = moveEv.clientY;
			if (ghostRafRef.current == null) {
				ghostRafRef.current = window.requestAnimationFrame(() => {
					ghostRafRef.current = null;
					const cur = activeRef.current;
					const ghost = ghostElRef.current;
					if (!cur || !ghost) return;
					ghost.style.transform = `translate3d(${Math.round(cur.pointerX - cur.offsetX)}px, ${Math.round(cur.pointerY - cur.offsetY)}px, 0)`;
				});
			}

			const rects = cachedRectsRef.current ?? captureDragRects();
			cachedRectsRef.current = rects;
			const nextTarget = resolveDropTarget(
				moveEv.clientX,
				moveEv.clientY,
				activeRef.current,
				latestRef.current.drawerOpen,
				rects,
			);
			if (!isSameDropTarget(dropTargetRef.current, nextTarget)) {
				dropTargetRef.current = nextTarget;
				setDropTarget(nextTarget);
			}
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
			const rects = captureDragRects();
			cachedRectsRef.current = rects;
			activeRef.current = initialActive;
			setActive(initialActive);

			const initialTarget = resolveDropTarget(
				initialActive.pointerX,
				initialActive.pointerY,
				initialActive,
				latestRef.current.drawerOpen,
				rects,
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

	return useMemo(() => ({
		active,
		dropTarget,
		setGhostRef,
		startPress,
		shouldSuppressClick,
	}), [active, dropTarget, setGhostRef, shouldSuppressClick, startPress]);
}
