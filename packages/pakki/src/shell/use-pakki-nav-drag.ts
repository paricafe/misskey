/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { consumeDismissPress } from '../ui/pakki-dismiss-press.js';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { acquirePakkiSelectionSuppression } from '../core/pakki-motion.js';
import {
	PAKKI_NAV_MORE_ID,
	computeListStride,
	computeNavDragMotion,
} from './nav-drag-motion.js';
import type { Dispatch, PointerEvent as ReactPointerEvent, SetStateAction } from 'react';
import type { PakkiBridgeActions, PakkiNavItem } from '../core/types.js';
import type {
	DragSlotRectEntry,
	PakkiNavActiveDrag,
	PakkiNavDragMotion,
	PakkiNavDragSource,
	PakkiNavDropTarget,
} from './nav-drag-motion.js';

export {
	PAKKI_NAV_CASCADE_MAX_MS,
	PAKKI_NAV_CASCADE_STEP_MS,
	PAKKI_NAV_MORE_ID,
	computeListStride,
	computeNavDragMotion,
} from './nav-drag-motion.js';
export type {
	DragSlotRectEntry,
	PakkiNavActiveDrag,
	PakkiNavDragMotion,
	PakkiNavDragSource,
	PakkiNavDropTarget,
	PakkiNavItemShift,
	PakkiNavListMotion,
	PakkiNavTrailingShift,
} from './nav-drag-motion.js';

export const PAKKI_NAV_LONG_PRESS_MS = 280;
export const PAKKI_NAV_MORE_HOVER_OPEN_MS = 420;
export const PAKKI_NAV_CANCEL_MOVE_PX = 8;
export const PAKKI_NAV_SLOT_HYSTERESIS_PX = 4;

export type PakkiNavDragController = {
	active: PakkiNavActiveDrag | null;
	dropTarget: PakkiNavDropTarget;
	motion: PakkiNavDragMotion;
	isSettling: boolean;
	moreOpen?: boolean;
	setMoreOpen?: Dispatch<SetStateAction<boolean>>;
	setGhostRef?: (node: HTMLDivElement | null) => void;
	startPress: (source: PakkiNavDragSource, item: PakkiNavItem, ev: ReactPointerEvent<HTMLElement>) => void;
	shouldSuppressClick: () => boolean;
};

type UsePakkiNavDragOptions = {
	enabled: boolean;
	drawerOpen: boolean;
	routeKey?: string;
	viewport?: string;
	navPrimary: readonly PakkiNavItem[];
	navDrawer?: readonly PakkiNavItem[];
	animate?: boolean;
	actions: PakkiBridgeActions;
};

type PendingPress = {
	pointerId: number;
	pointerType: string;
	source: PakkiNavDragSource;
	item: PakkiNavItem;
	startX: number;
	startY: number;
	offsetX: number;
	offsetY: number;
	width: number;
};

type CachedDragRects = {
	drawerRect: DOMRect | null;
	navListRect: DOMRect | null;
	primaryItems: DragSlotRectEntry[];
	drawerItems: DragSlotRectEntry[];
	moreItems: DragSlotRectEntry[];
	moreWrapperRect: DOMRect | null;
	moreHeaderRect: DOMRect | null;
	moreExpanded: boolean;
	primaryStride: number;
	drawerStride: number;
	moreStride: number;
};

function pointInRect(x: number, y: number, rect: DOMRect): boolean {
	return rect.width > 0 && rect.height > 0 && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}

function isStageAnimating(): boolean {
	const stageEl = window.document.querySelector<HTMLElement>('[data-pakki-stage="true"]');
	const anims = stageEl?.getAnimations?.();
	return anims ? anims.some((anim) => anim.playState === 'running') : false;
}

function captureDragRects(): CachedDragRects {
	const drawerEl = window.document.querySelector<HTMLElement>('[data-pakki-drawer="true"][data-pakki-drawer-open="true"]');
	const navListEl = window.document.querySelector<HTMLElement>('[data-pakki-nav-list="true"]');
	const primaryItems = Array.from(window.document.querySelectorAll<HTMLElement>('[data-pakki-nav-id]'))
		.map((el) => ({ id: el.getAttribute('data-pakki-nav-id') ?? '', rect: el.getBoundingClientRect() }))
		.filter((entry) => entry.id.length > 0);
	const drawerItems = drawerEl
		? Array.from(drawerEl.querySelectorAll<HTMLElement>('[data-pakki-drawer-nav-id]'))
			.map((el) => ({ id: el.getAttribute('data-pakki-drawer-nav-id') ?? '', rect: el.getBoundingClientRect() }))
			.filter((entry) => entry.id.length > 0)
		: [];
	const moreWrapperEl = drawerEl?.querySelector<HTMLElement>('[data-pakki-drawer-more="true"]') ?? null;
	const moreHeaderEl = drawerEl?.querySelector<HTMLElement>('[data-pakki-drawer-more-header="true"]') ?? null;
	const moreExpanded = moreWrapperEl?.getAttribute('data-pakki-drawer-more-open') === 'true';
	const moreItems = drawerEl && moreExpanded
		? Array.from(drawerEl.querySelectorAll<HTMLElement>('[data-pakki-more-nav-id]'))
			.map((el) => ({ id: el.getAttribute('data-pakki-more-nav-id') ?? '', rect: el.getBoundingClientRect() }))
			.filter((entry) => entry.id.length > 0)
		: [];
	const moreHeaderRect = moreHeaderEl ? moreHeaderEl.getBoundingClientRect() : null;
	const drawerStride = computeListStride(drawerItems, moreHeaderRect?.height);
	const moreStride = moreItems.length > 0 ? computeListStride(moreItems, moreHeaderRect?.height) : drawerStride;
	return {
		drawerRect: drawerEl ? drawerEl.getBoundingClientRect() : null,
		navListRect: navListEl ? navListEl.getBoundingClientRect() : null,
		primaryItems,
		drawerItems,
		moreItems,
		moreWrapperRect: moreWrapperEl ? moreWrapperEl.getBoundingClientRect() : null,
		moreHeaderRect,
		moreExpanded,
		primaryStride: computeListStride(primaryItems),
		drawerStride,
		moreStride,
	};
}

function isSameDropTarget(a: PakkiNavDropTarget, b: PakkiNavDropTarget): boolean {
	if (a === b) return true;
	if (!a || !b || a.kind !== b.kind) return false;
	if (a.kind === 'drawerRemove' || a.kind === 'moreInto') return true;
	if (
		(a.kind === 'primary' && b.kind === 'primary')
		|| (a.kind === 'drawer' && b.kind === 'drawer')
		|| (a.kind === 'more' && b.kind === 'more')
	) {
		return a.id === b.id && a.position === b.position && a.slotIndex === b.slotIndex;
	}
	return false;
}

export function resolveGapFreeSlotTarget<Kind extends 'primary' | 'drawer' | 'more'>(opts: {
	kind: Kind;
	clientY: number;
	items: readonly DragSlotRectEntry[];
	dragSource: PakkiNavDragSource;
	dragItemId: string;
	prevSlotIndex: number | null;
}): { kind: Kind; id: string; position: 'before' | 'after'; slotIndex: number } | null {
	const { kind, clientY, items, dragSource, dragItemId, prevSlotIndex } = opts;
	const n = items.length;
	if (n === 0) return null;

	const midpoints = items.map((entry) => entry.rect.top + entry.rect.height / 2);
	let slot = n;
	for (let i = 0; i < n; i++) {
		if (clientY < midpoints[i]) {
			slot = i;
			break;
		}
	}

	if (prevSlotIndex != null && prevSlotIndex >= 0 && prevSlotIndex <= n) {
		slot = prevSlotIndex;
		while (slot > 0 && clientY < midpoints[slot - 1] - PAKKI_NAV_SLOT_HYSTERESIS_PX) {
			slot--;
		}
		while (slot < n && clientY > midpoints[slot] + PAKKI_NAV_SLOT_HYSTERESIS_PX) {
			slot++;
		}
	}

	if (dragSource === kind) {
		const dragIdx = items.findIndex((entry) => entry.id === dragItemId);
		if (dragIdx >= 0 && (slot === dragIdx || slot === dragIdx + 1)) {
			return null;
		}
	}

	if (slot < n) {
		return {
			kind,
			id: items[slot].id,
			position: 'before',
			slotIndex: slot,
		};
	}

	return {
		kind,
		id: items[n - 1].id,
		position: 'after',
		slotIndex: n,
	};
}

function resolveDropTarget(
	clientX: number,
	clientY: number,
	drag: Pick<PakkiNavActiveDrag, 'source' | 'item'>,
	drawerOpen: boolean,
	rects: CachedDragRects,
	prevTarget: PakkiNavDropTarget,
): PakkiNavDropTarget {
	const primaryRect = rects.navListRect;
	if (
		drag.item.id !== PAKKI_NAV_MORE_ID
		&& primaryRect
		&& primaryRect.width > 0
		&& primaryRect.height > 0
		&& clientX >= primaryRect.left - 8
		&& clientX <= primaryRect.right + 8
		&& clientY >= primaryRect.top - 12
		&& clientY <= primaryRect.bottom + 16
	) {
		const prevSlot = prevTarget?.kind === 'primary' ? prevTarget.slotIndex : null;
		return resolveGapFreeSlotTarget({
			kind: 'primary',
			clientY,
			items: rects.primaryItems,
			dragSource: drag.source,
			dragItemId: drag.item.id,
			prevSlotIndex: prevSlot,
		});
	}

	if (drawerOpen && rects.drawerRect && pointInRect(clientX, clientY, rects.drawerRect)) {
		const canMoveInDrawer = drag.source === 'drawer' || drag.source === 'more'
			|| (drag.source === 'primary' && drag.item.id !== 'timeline');
		if (!canMoveInDrawer) return null;

		if (drag.item.id !== PAKKI_NAV_MORE_ID && rects.moreHeaderRect && rects.moreHeaderRect.height > 0) {
			const headerRect = rects.moreHeaderRect;
			if (!rects.moreExpanded) {
				const hysteresis = prevTarget?.kind === 'moreInto' ? 3 : 0;
				const intoTop = headerRect.top + headerRect.height * 0.24 - hysteresis;
				const intoBottom = headerRect.bottom - headerRect.height * 0.24 + hysteresis;
				if (clientY >= intoTop && clientY <= intoBottom) {
					return { kind: 'moreInto' };
				}
			} else if (rects.moreWrapperRect) {
				const intoTop = headerRect.top + headerRect.height * 0.28;
				const intoBottom = rects.moreWrapperRect.bottom + 4;
				if (clientY >= intoTop && clientY <= intoBottom) {
					if (rects.moreItems.length === 0) {
						return { kind: 'moreInto' };
					}
					const prevMoreSlot = prevTarget?.kind === 'more' ? prevTarget.slotIndex : null;
					return resolveGapFreeSlotTarget({
						kind: 'more',
						clientY,
						items: rects.moreItems,
						dragSource: drag.source,
						dragItemId: drag.item.id,
						prevSlotIndex: prevMoreSlot,
					});
				}
			}
		}

		if (rects.drawerItems.length > 0) {
			const prevSlot = prevTarget?.kind === 'drawer' ? prevTarget.slotIndex : null;
			return resolveGapFreeSlotTarget({
				kind: 'drawer',
				clientY,
				items: rects.drawerItems,
				dragSource: drag.source,
				dragItemId: drag.item.id,
				prevSlotIndex: prevSlot,
			});
		}
		if (drag.source === 'primary') {
			return { kind: 'drawerRemove' };
		}
	}

	return null;
}

export function usePakkiNavDrag({
	enabled,
	drawerOpen,
	routeKey,
	viewport,
	navPrimary,
	navDrawer = [],
	animate = true,
	actions,
}: UsePakkiNavDragOptions): PakkiNavDragController {
	const [active, setActive] = useState<PakkiNavActiveDrag | null>(null);
	const [dropTarget, setDropTarget] = useState<PakkiNavDropTarget>(null);
	const [isSettling, setIsSettling] = useState(false);
	const [moreOpen, setMoreOpen] = useState(false);

	const pendingRef = useRef<PendingPress | null>(null);
	const activeRef = useRef<PakkiNavActiveDrag | null>(null);
	const dropTargetRef = useRef<PakkiNavDropTarget>(null);
	const moreOpenRef = useRef(moreOpen);
	moreOpenRef.current = moreOpen;
	const cachedRectsRef = useRef<CachedDragRects | null>(null);
	const primaryStrideRef = useRef(44);
	const drawerStrideRef = useRef(38);
	const moreStrideRef = useRef(38);
	const ghostElRef = useRef<HTMLDivElement | null>(null);
	const ghostRafRef = useRef<number | null>(null);
	const settleRaf1Ref = useRef<number | null>(null);
	const settleRaf2Ref = useRef<number | null>(null);
	const pressTimerRef = useRef<number | null>(null);
	const moreHoverOpenTimerRef = useRef<number | null>(null);
	const moreSettleMeasureTimerRef = useRef<number | null>(null);
	const prevUserSelectRef = useRef<string | null>(null);
	const releaseSelectSuppressRef = useRef<(() => void) | null>(null);
	const drawerScrollLockRef = useRef<{ el: HTMLElement; prevOverflowY: string } | null>(null);
	const touchPreventRef = useRef<(() => void) | null>(null);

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
	const prevMotionOffsetsRef = useRef<{
		primary: Record<string, number>;
		drawer: Record<string, number>;
		more: Record<string, number>;
		primaryTrailing: number;
		drawerTrailing: number;
		moreTrailing: number;
	}>({
		primary: {},
		drawer: {},
		more: {},
		primaryTrailing: 0,
		drawerTrailing: 0,
		moreTrailing: 0,
	});

	const setGhostRef = useCallback((node: HTMLDivElement | null) => {
		ghostElRef.current = node;
	}, []);

	const latestRef = useRef({ enabled, drawerOpen, navPrimary, actions });
	latestRef.current = { enabled, drawerOpen, navPrimary, actions };

	const clearTimer = useCallback(() => {
		if (pressTimerRef.current != null) {
			window.clearTimeout(pressTimerRef.current);
			pressTimerRef.current = null;
		}
		if (moreHoverOpenTimerRef.current != null) {
			window.clearTimeout(moreHoverOpenTimerRef.current);
			moreHoverOpenTimerRef.current = null;
		}
		if (moreSettleMeasureTimerRef.current != null) {
			window.clearTimeout(moreSettleMeasureTimerRef.current);
			moreSettleMeasureTimerRef.current = null;
		}
		if (ghostRafRef.current != null) {
			window.cancelAnimationFrame(ghostRafRef.current);
			ghostRafRef.current = null;
		}
	}, []);

	const cancelSettle = useCallback(() => {
		if (settleRaf1Ref.current != null) {
			window.cancelAnimationFrame(settleRaf1Ref.current);
			settleRaf1Ref.current = null;
		}
		if (settleRaf2Ref.current != null) {
			window.cancelAnimationFrame(settleRaf2Ref.current);
			settleRaf2Ref.current = null;
		}
	}, []);

	const releasePress = useRef<(() => void) | null>(null);
	const cleanupWindowListenersRef = useRef<(() => void) | null>(null);

	const resetDrag = useCallback((commit: boolean) => {
		clearTimer();
		cleanupWindowListenersRef.current?.();
		cleanupWindowListenersRef.current = null;
		restoreUserSelect();

		const currentActive = activeRef.current;
		const currentTarget = dropTargetRef.current;
		const willCommitTarget = Boolean(currentActive && commit && currentTarget != null);

		if (willCommitTarget) {
			cancelSettle();
			setIsSettling(true);
			settleRaf1Ref.current = window.requestAnimationFrame(() => {
				settleRaf1Ref.current = null;
				settleRaf2Ref.current = window.requestAnimationFrame(() => {
					settleRaf2Ref.current = null;
					setIsSettling(false);
				});
			});
		}

		pendingRef.current = null;
		activeRef.current = null;
		dropTargetRef.current = null;
		cachedRectsRef.current = null;
		setActive(null);
		setDropTarget(null);

		if (!currentActive) return;

		if (!commit || !currentTarget) return;
		const { actions: currentActions, navPrimary: currentPrimary } = latestRef.current;
		if (currentTarget.kind === 'primary') {
			if (currentActive.item.id === PAKKI_NAV_MORE_ID) return;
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

		if (currentTarget.kind === 'drawer') {
			if ((currentActive.source === 'drawer' || currentActive.source === 'more') && currentTarget.id !== currentActive.item.id) {
				currentActions.reorderDrawerNav(currentActive.item.id, currentTarget.id, currentTarget.position);
			} else if (currentActive.source === 'primary' && currentActive.item.id !== 'timeline') {
				currentActions.removeNavPrimaryItem(currentActive.item.id, currentTarget.id, currentTarget.position);
			}
			return;
		}

		if (currentTarget.kind === 'more') {
			if (currentActive.item.id !== PAKKI_NAV_MORE_ID && currentActive.item.id !== 'timeline' && currentTarget.id !== currentActive.item.id) {
				currentActions.moveNavToMore?.(
					currentActive.item.id,
					currentTarget.id,
					currentTarget.position,
					currentActive.source === 'primary',
				);
			}
			return;
		}

		if (currentTarget.kind === 'moreInto') {
			if (currentActive.item.id !== PAKKI_NAV_MORE_ID && currentActive.item.id !== 'timeline' && currentActive.source !== 'more') {
				currentActions.moveNavToMore?.(
					currentActive.item.id,
					null,
					'after',
					currentActive.source === 'primary',
				);
			}
			return;
		}

		if (currentTarget.kind === 'drawerRemove' && currentActive.source === 'primary' && currentActive.item.id !== 'timeline') {
			currentActions.removeNavPrimaryItem(currentActive.item.id);
		}
	}, [cancelSettle, clearTimer, restoreUserSelect]);

	const activateDrag = useCallback((currentPending: PendingPress, pointerX: number, pointerY: number) => {
		if (activeRef.current || !latestRef.current.enabled) return;
		if (pressTimerRef.current != null) {
			window.clearTimeout(pressTimerRef.current);
			pressTimerRef.current = null;
		}
		pendingRef.current = null;

		prevUserSelectRef.current = window.document.body.style.userSelect;
		window.document.body.style.userSelect = 'none';

		if (currentPending.source === 'drawer' || currentPending.source === 'more') {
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

		if (currentPending.source === 'drawer' && currentPending.item.id === PAKKI_NAV_MORE_ID && moreOpenRef.current) {
			flushSync(() => {
				moreOpenRef.current = false;
				setMoreOpen(false);
			});
		}

		const initialActive: PakkiNavActiveDrag = {
			source: currentPending.source,
			item: currentPending.item,
			pointerX,
			pointerY,
			offsetX: currentPending.offsetX,
			offsetY: currentPending.offsetY,
			width: currentPending.width,
		};
		const rects = captureDragRects();
		cachedRectsRef.current = rects;
		primaryStrideRef.current = rects.primaryStride;
		drawerStrideRef.current = rects.drawerStride;
		moreStrideRef.current = rects.moreStride;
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
		if (currentPending.pointerType === 'touch') latestRef.current.actions.triggerHaptic?.('hold');
	}, []);

	const startPress = useCallback((source: PakkiNavDragSource, item: PakkiNavItem, ev: ReactPointerEvent<HTMLElement>) => {
		if (!latestRef.current.enabled) return;
		if (ev.pointerType === 'mouse' && ev.button !== 0) return;

		cancelSettle();
		setIsSettling(false);
		resetDrag(false);
		releaseSelectSuppressRef.current = acquirePakkiSelectionSuppression();

		const rect = ev.currentTarget.getBoundingClientRect();
		const pending: PendingPress = {
			pointerId: ev.pointerId,
			pointerType: ev.pointerType,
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
					if (pending.pointerType === 'touch') {
						resetDrag(false);
					} else {
						activateDrag(pending, moveEv.clientX, moveEv.clientY);
					}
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

			const rects = isStageAnimating() || !cachedRectsRef.current
				? captureDragRects()
				: cachedRectsRef.current;
			cachedRectsRef.current = rects;
			primaryStrideRef.current = rects.primaryStride;
			drawerStrideRef.current = rects.drawerStride;
			moreStrideRef.current = rects.moreStride;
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
				if (nextTarget && pending.pointerType === 'touch') latestRef.current.actions.triggerHaptic?.('step');
			}
		};

		const refreshRectsAndTarget = () => {
			const cur = activeRef.current;
			if (!cur) return;
			const nextRects = captureDragRects();
			cachedRectsRef.current = nextRects;
			primaryStrideRef.current = nextRects.primaryStride;
			drawerStrideRef.current = nextRects.drawerStride;
			moreStrideRef.current = nextRects.moreStride;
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
			if (activeRef.current) releasePress.current = consumeDismissPress(upEv, ['click']);
			resetDrag(true);
		};

		const onPointerCancel = (cancelEv: PointerEvent) => {
			if (cancelEv.pointerId !== pending.pointerId) return;
			resetDrag(false);
		};

		const drawerScrollEl = window.document.querySelector<HTMLElement>('[data-pakki-drawer="true"]');
		const navScrollEl = window.document.querySelector<HTMLElement>('[data-pakki-nav-list="true"]')?.parentElement ?? null;
		const stageEl = window.document.querySelector<HTMLElement>('[data-pakki-stage="true"]');

		window.addEventListener('pointermove', onPointerMove);
		window.addEventListener('pointerup', onPointerUp);
		window.addEventListener('pointercancel', onPointerCancel);
		window.addEventListener('contextmenu', preventContextMenu, true);
		window.addEventListener('blur', onWindowBlur);
		window.addEventListener('resize', refreshRectsAndTarget, { passive: true });
		drawerScrollEl?.addEventListener('scroll', refreshRectsAndTarget, { passive: true });
		navScrollEl?.addEventListener('scroll', refreshRectsAndTarget, { passive: true });
		stageEl?.addEventListener('transitionend', refreshRectsAndTarget);

		cleanupWindowListenersRef.current = () => {
			window.removeEventListener('pointermove', onPointerMove);
			window.removeEventListener('pointerup', onPointerUp);
			window.removeEventListener('pointercancel', onPointerCancel);
			window.removeEventListener('contextmenu', preventContextMenu, true);
			window.removeEventListener('blur', onWindowBlur);
			window.removeEventListener('resize', refreshRectsAndTarget);
			drawerScrollEl?.removeEventListener('scroll', refreshRectsAndTarget);
			navScrollEl?.removeEventListener('scroll', refreshRectsAndTarget);
			stageEl?.removeEventListener('transitionend', refreshRectsAndTarget);
		};

		pressTimerRef.current = window.setTimeout(() => {
			pressTimerRef.current = null;
			const currentPending = pendingRef.current;
			if (!currentPending) return;
			activateDrag(currentPending, currentPending.startX, currentPending.startY);
		}, PAKKI_NAV_LONG_PRESS_MS);
	}, [activateDrag, cancelSettle, resetDrag]);

	const shouldSuppressClick = useCallback(() => {
		return Boolean(activeRef.current);
	}, []);

	useEffect(() => {
		if (moreHoverOpenTimerRef.current != null) {
			window.clearTimeout(moreHoverOpenTimerRef.current);
			moreHoverOpenTimerRef.current = null;
		}
		if (
			!active
			|| active.item.id === PAKKI_NAV_MORE_ID
			|| moreOpen
			|| dropTarget?.kind !== 'moreInto'
		) {
			return;
		}
		moreHoverOpenTimerRef.current = window.setTimeout(() => {
			moreHoverOpenTimerRef.current = null;
			if (!activeRef.current || moreOpenRef.current || dropTargetRef.current?.kind !== 'moreInto') return;
			flushSync(() => {
				moreOpenRef.current = true;
				setMoreOpen(true);
			});
			const syncMeasuredRects = () => {
				const cur = activeRef.current;
				if (!cur) return;
				const nextRects = captureDragRects();
				cachedRectsRef.current = nextRects;
				primaryStrideRef.current = nextRects.primaryStride;
				drawerStrideRef.current = nextRects.drawerStride;
				moreStrideRef.current = nextRects.moreStride;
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
			syncMeasuredRects();
			moreSettleMeasureTimerRef.current = window.setTimeout(() => {
				moreSettleMeasureTimerRef.current = null;
				syncMeasuredRects();
			}, 240);
		}, PAKKI_NAV_MORE_HOVER_OPEN_MS);
		return () => {
			if (moreHoverOpenTimerRef.current != null) {
				window.clearTimeout(moreHoverOpenTimerRef.current);
				moreHoverOpenTimerRef.current = null;
			}
		};
	}, [active, dropTarget, moreOpen]);

	const primaryIds = useMemo(() => navPrimary.map((item) => item.id), [navPrimary]);
	const drawerIds = useMemo(() => navDrawer.map((item) => item.id), [navDrawer]);
	const moreIds = useMemo(() => {
		const moreEntry = navDrawer.find((item) => item.id === PAKKI_NAV_MORE_ID);
		return (moreEntry?.children ?? []).map((child) => child.id);
	}, [navDrawer]);

	const activeKey = active ? `${active.source}:${active.item.id}` : null;
	const motion = useMemo(() => computeNavDragMotion({
		active: activeKey ? active : null,
		dropTarget,
		primaryIds,
		drawerIds,
		moreIds,
		primaryStride: primaryStrideRef.current,
		drawerStride: drawerStrideRef.current,
		moreStride: moreStrideRef.current,
		moreExpanded: moreOpen,
		prevPrimaryOffsets: prevMotionOffsetsRef.current.primary,
		prevDrawerOffsets: prevMotionOffsetsRef.current.drawer,
		prevMoreOffsets: prevMotionOffsetsRef.current.more,
		prevPrimaryTrailingOffset: prevMotionOffsetsRef.current.primaryTrailing,
		prevDrawerTrailingOffset: prevMotionOffsetsRef.current.drawerTrailing,
		prevMoreTrailingOffset: prevMotionOffsetsRef.current.moreTrailing,
		animate,
	}), [active, activeKey, animate, drawerIds, dropTarget, moreIds, moreOpen, primaryIds]);

	useLayoutEffect(() => {
		const primary: Record<string, number> = {};
		for (const id of Object.keys(motion.primary.shifts)) {
			primary[id] = motion.primary.shifts[id].offsetY;
		}
		const drawer: Record<string, number> = {};
		for (const id of Object.keys(motion.drawer.shifts)) {
			drawer[id] = motion.drawer.shifts[id].offsetY;
		}
		const more: Record<string, number> = {};
		if (motion.more) {
			for (const id of Object.keys(motion.more.shifts)) {
				more[id] = motion.more.shifts[id].offsetY;
			}
		}
		prevMotionOffsetsRef.current = {
			primary,
			drawer,
			more,
			primaryTrailing: motion.primary.trailingShift.offsetY,
			drawerTrailing: motion.drawer.trailingShift.offsetY,
			moreTrailing: motion.more?.trailingShift.offsetY ?? 0,
		};
	}, [motion]);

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
			cancelSettle();
			resetDrag(false);
			releasePress.current?.();
		};
	}, [cancelSettle, resetDrag]);

	return useMemo(() => ({
		active,
		dropTarget,
		motion,
		isSettling,
		moreOpen,
		setMoreOpen,
		setGhostRef,
		startPress,
		shouldSuppressClick,
	}), [active, dropTarget, isSettling, moreOpen, motion, setGhostRef, shouldSuppressClick, startPress]);
}
