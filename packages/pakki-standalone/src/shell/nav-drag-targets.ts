/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { PakkiNavItem } from '@/core/types.js';

export const PAKKI_NAV_LONG_PRESS_MS = 280;
export const PAKKI_NAV_CANCEL_MOVE_PX = 8;
export const PAKKI_NAV_SLOT_HYSTERESIS_PX = 4;

export type DragSlotRectEntry = {
	id: string;
	rect: Pick<DOMRect, 'top' | 'bottom' | 'left' | 'right' | 'width' | 'height'>;
};

export type PakkiNavDropTarget =
	| { kind: 'primary'; id: string; position: 'before' | 'after'; slotIndex: number; indicatorY: number }
	| { kind: 'drawer' }
	| { kind: 'mobileDrawer'; id: string; position: 'before' | 'after'; slotIndex: number; indicatorY: number }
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

export type CachedDragRects = {
	drawerRect: DOMRect | null;
	navListRect: DOMRect | null;
	mobileDrawerListRect: DOMRect | null;
	primaryItems: DragSlotRectEntry[];
	mobileDrawerItems: DragSlotRectEntry[];
};

function pointInRect(x: number, y: number, rect: DOMRect): boolean {
	return rect.width > 0 && rect.height > 0 && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}

export function captureDragRects(): CachedDragRects {
	const drawerEl = window.document.querySelector<HTMLElement>('[data-pakki-drawer="true"][data-pakki-drawer-open="true"]');
	const navListEl = window.document.querySelector<HTMLElement>('[data-pakki-nav-list="true"]');
	const mobileDrawerListEl = drawerEl?.querySelector<HTMLElement>('[data-pakki-mobile-drawer-list="true"]') ?? null;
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
		mobileDrawerListRect: mobileDrawerListEl ? mobileDrawerListEl.getBoundingClientRect() : null,
		primaryItems,
		mobileDrawerItems,
	};
}

export function isSameDropTarget(a: PakkiNavDropTarget, b: PakkiNavDropTarget): boolean {
	if (a === b) return true;
	if (!a || !b || a.kind !== b.kind) return false;
	if (a.kind === 'drawer') return true;
	if ((a.kind === 'primary' && b.kind === 'primary') || (a.kind === 'mobileDrawer' && b.kind === 'mobileDrawer')) {
		return a.id === b.id && a.position === b.position && a.slotIndex === b.slotIndex && Math.abs(a.indicatorY - b.indicatorY) < 0.5;
	}
	return false;
}

export function resolveGapFreeSlotTarget<Kind extends 'primary' | 'mobileDrawer'>(opts: {
	kind: Kind;
	clientY: number;
	items: readonly DragSlotRectEntry[];
	listTop: number;
	dragSource: 'primary' | 'secondary' | 'mobileDrawer';
	dragItemId: string;
	prevSlotIndex: number | null;
}): { kind: Kind; id: string; position: 'before' | 'after'; slotIndex: number; indicatorY: number } | null {
	const { kind, clientY, items, listTop, dragSource, dragItemId, prevSlotIndex } = opts;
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

	const indicatorY = slot === 0
		? items[0].rect.top - listTop - 1
		: slot < n
			? (items[slot - 1].rect.bottom + items[slot].rect.top) / 2 - listTop - 1
			: items[n - 1].rect.bottom - listTop + 1;

	if (slot < n) {
		return {
			kind,
			id: items[slot].id,
			position: 'before',
			slotIndex: slot,
			indicatorY,
		};
	}

	return {
		kind,
		id: items[n - 1].id,
		position: 'after',
		slotIndex: n,
		indicatorY,
	};
}

export function resolveDropTarget(
	clientX: number,
	clientY: number,
	drag: Pick<PakkiNavActiveDrag, 'source' | 'item'>,
	drawerOpen: boolean,
	rects: CachedDragRects,
	prevTarget: PakkiNavDropTarget,
): PakkiNavDropTarget {
	if (drag.source === 'mobileDrawer') {
		if (!drawerOpen || !rects.drawerRect || !pointInRect(clientX, clientY, rects.drawerRect)) {
			return null;
		}
		const listTop = rects.mobileDrawerListRect?.top ?? rects.mobileDrawerItems[0]?.rect.top ?? 0;
		const prevSlot = prevTarget?.kind === 'mobileDrawer' ? prevTarget.slotIndex : null;
		return resolveGapFreeSlotTarget({
			kind: 'mobileDrawer',
			clientY,
			items: rects.mobileDrawerItems,
			listTop,
			dragSource: drag.source,
			dragItemId: drag.item.id,
			prevSlotIndex: prevSlot,
		});
	}

	const primaryRect = rects.navListRect;
	if (
		primaryRect
		&& clientX >= primaryRect.left
		&& clientX <= primaryRect.right
		&& clientY >= primaryRect.top - 12
		&& clientY <= primaryRect.bottom + 16
	) {
		const prevSlot = prevTarget?.kind === 'primary' ? prevTarget.slotIndex : null;
		return resolveGapFreeSlotTarget({
			kind: 'primary',
			clientY,
			items: rects.primaryItems,
			listTop: primaryRect.top,
			dragSource: drag.source,
			dragItemId: drag.item.id,
			prevSlotIndex: prevSlot,
		});
	}

	if (drawerOpen && drag.source === 'primary' && drag.item.id !== 'timeline') {
		if (rects.drawerRect && pointInRect(clientX, clientY, rects.drawerRect)) {
			return { kind: 'drawer' };
		}
	}

	return null;
}
