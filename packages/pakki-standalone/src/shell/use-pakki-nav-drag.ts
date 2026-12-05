/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { PakkiBridgeActions, PakkiNavItem } from '@/core/types.js';
import { acquirePakkiSelectionSuppression } from '@/core/motion.js';
import {
	PAKKI_NAV_CANCEL_MOVE_PX,
	PAKKI_NAV_LONG_PRESS_MS,
	captureDragRects,
	isSameDropTarget,
	resolveDropTarget,
	type CachedDragRects,
	type PakkiNavActiveDrag,
	type PakkiNavDropTarget,
} from '@/shell/nav-drag-targets.js';

export type { PakkiNavActiveDrag, PakkiNavDropTarget } from '@/shell/nav-drag-targets.js';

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
	routeKey?: string;
	viewport?: string;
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

export function usePakkiNavDrag({
	enabled,
	drawerOpen,
	routeKey,
	viewport,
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
	const clickCleanupTimerRef = useRef<number | null>(null);
	const prevUserSelectRef = useRef<string | null>(null);
	const releaseSelectSuppressRef = useRef<(() => void) | null>(null);
	const drawerScrollLockRef = useRef<{ el: HTMLElement; prevOverflowY: string } | null>(null);
	const touchPreventRef = useRef<(() => void) | null>(null);
	const cleanupWindowListenersRef = useRef<(() => void) | null>(null);

	const latestRef = useRef({ enabled, drawerOpen, navPrimary, actions });
	latestRef.current = { enabled, drawerOpen, navPrimary, actions };

	const setGhostRef = useCallback((node: HTMLDivElement | null) => {
		ghostElRef.current = node;
	}, []);

	const clearSwallowClick = useCallback(() => {
		swallowClickCleanupRef.current?.();
		swallowClickCleanupRef.current = null;
		suppressClickUntilRef.current = 0;
	}, []);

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
		releaseSelectSuppressRef.current?.();
		releaseSelectSuppressRef.current = null;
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
		releaseSelectSuppressRef.current = acquirePakkiSelectionSuppression();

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
			if (pendingRef.current || activeRef.current) {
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
				dropTargetRef.current,
			);
			if (!isSameDropTarget(dropTargetRef.current, nextTarget)) {
				dropTargetRef.current = nextTarget;
				setDropTarget(nextTarget);
			}
		};

		const onContainerScroll = () => {
			const cur = activeRef.current;
			if (!cur) return;
			const nextRects = captureDragRects();
			cachedRectsRef.current = nextRects;
			const nextTarget = resolveDropTarget(
				cur.pointerX,
				cur.pointerY,
				cur,
				latestRef.current.drawerOpen,
				nextRects,
				dropTargetRef.current,
			);
			if (!isSameDropTarget(dropTargetRef.current, nextTarget)) {
				dropTargetRef.current = nextTarget;
				setDropTarget(nextTarget);
			}
		};

		const onWindowBlur = () => {
			resetDrag(false);
		};

		const onPointerUp = (upEv: PointerEvent) => {
			if (upEv.pointerId !== pending.pointerId) return;
			resetDrag(true);
		};

		const onPointerCancel = (cancelEv: PointerEvent) => {
			if (cancelEv.pointerId !== pending.pointerId) return;
			resetDrag(false);
		};

		const drawerScrollEl = window.document.querySelector<HTMLElement>('[data-pakki-drawer="true"]');
		const navScrollEl = window.document.querySelector<HTMLElement>('[data-pakki-nav-list="true"]')?.parentElement ?? null;

		window.addEventListener('pointermove', onPointerMove);
		window.addEventListener('pointerup', onPointerUp);
		window.addEventListener('pointercancel', onPointerCancel);
		window.addEventListener('contextmenu', preventContextMenu, true);
		window.addEventListener('blur', onWindowBlur);
		drawerScrollEl?.addEventListener('scroll', onContainerScroll, { passive: true });
		navScrollEl?.addEventListener('scroll', onContainerScroll, { passive: true });

		cleanupWindowListenersRef.current = () => {
			window.removeEventListener('pointermove', onPointerMove);
			window.removeEventListener('pointerup', onPointerUp);
			window.removeEventListener('pointercancel', onPointerCancel);
			window.removeEventListener('contextmenu', preventContextMenu, true);
			window.removeEventListener('blur', onWindowBlur);
			drawerScrollEl?.removeEventListener('scroll', onContainerScroll);
			navScrollEl?.removeEventListener('scroll', onContainerScroll);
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
				null,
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
		resetDrag(false);
	}, [resetDrag, routeKey, viewport]);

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
