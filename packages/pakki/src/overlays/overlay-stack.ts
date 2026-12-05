/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { PAKKI_LAYER_BANDS } from '../core/pakki-layers.js';

export type PakkiZPriority = 'veryLow' | 'low' | 'middle' | 'high';

const Z_BASE: Record<PakkiZPriority, number> = {
	veryLow: PAKKI_LAYER_BANDS.modalVeryLow,
	low: PAKKI_LAYER_BANDS.modalLow,
	middle: PAKKI_LAYER_BANDS.modalMiddle,
	high: PAKKI_LAYER_BANDS.modalHigh,
};

let zOffsets: Record<PakkiZPriority, number> = {
	veryLow: 0,
	low: 0,
	middle: 0,
	high: 0,
};

export function claimPakkiZIndex(priority: PakkiZPriority = 'low'): number {
	zOffsets[priority] += 100;
	return Z_BASE[priority] + zOffsets[priority];
}

export function resetPakkiZIndexesForTest(): void {
	zOffsets = {
		veryLow: 0,
		low: 0,
		middle: 0,
		high: 0,
	};
}

export function isEditableKeyboardTarget(target: EventTarget | null): boolean {
	if (!target || typeof window === 'undefined') return false;
	const el = target as HTMLElement;
	const tag = el.tagName?.toUpperCase();
	if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
		return true;
	}
	return Boolean(el.isContentEditable || el.getAttribute?.('contenteditable') === 'true');
}

type TrapEntry = {
	rootEl: HTMLElement;
	siblingEls: HTMLElement[];
	returnFocusTo: HTMLElement | null;
};

const activeTraps = new Set<TrapEntry>();

function getComputedZIndex(el: HTMLElement): number {
	const raw = window.getComputedStyle(el).zIndex;
	const parsed = Number.parseInt(raw, 10);
	return Number.isNaN(parsed) ? 0 : parsed;
}

function collectTrapSiblings(rootEl: HTMLElement): HTMLElement[] {
	const siblings: HTMLElement[] = [];
	let current: HTMLElement | null = rootEl;
	while (current && current.parentElement && current !== window.document.body) {
		for (const child of Array.from(current.parentElement.children)) {
			if (
				child instanceof HTMLElement
				&& child !== current
				&& child.tagName !== 'SCRIPT'
				&& child.tagName !== 'STYLE'
			) {
				siblings.push(child);
			}
		}
		current = current.parentElement;
	}
	return siblings;
}

function applyInertToTopTrap(): void {
	if (typeof window === 'undefined') return;
	for (const trap of activeTraps) {
		for (const el of trap.siblingEls) {
			el.inert = false;
		}
	}
	if (activeTraps.size === 0) return;

	const sorted = Array.from(activeTraps).sort(
		(a, b) => getComputedZIndex(b.rootEl) - getComputedZIndex(a.rootEl),
	);
	const top = sorted[0];
	if (!top) return;
	for (const el of top.siblingEls) {
		el.inert = true;
	}
}

export function isTopPakkiFocusTrap(rootEl: HTMLElement | null): boolean {
	if (typeof window === 'undefined' || !rootEl || activeTraps.size === 0) {
		return true;
	}
	const sorted = Array.from(activeTraps).sort(
		(a, b) => getComputedZIndex(b.rootEl) - getComputedZIndex(a.rootEl),
	);
	return sorted[0]?.rootEl === rootEl;
}

export function acquirePakkiFocusTrap(
	rootEl: HTMLElement,
	options?: {
		returnFocusTo?: HTMLElement | null;
		hasInteractionWithOtherFocusTrappedEls?: boolean;
	},
): () => void {
	if (typeof window === 'undefined' || options?.hasInteractionWithOtherFocusTrappedEls) {
		return () => {};
	}

	const entry: TrapEntry = {
		rootEl,
		siblingEls: collectTrapSiblings(rootEl),
		returnFocusTo: options?.returnFocusTo ?? (window.document.activeElement instanceof HTMLElement ? window.document.activeElement : null),
	};
	activeTraps.add(entry);
	applyInertToTopTrap();

	return () => {
		for (const el of entry.siblingEls) {
			el.inert = false;
		}
		activeTraps.delete(entry);
		if (entry.returnFocusTo && entry.returnFocusTo.isConnected) {
			for (const remaining of activeTraps) {
				if (
					!remaining.returnFocusTo
					|| remaining.returnFocusTo === window.document.body
					|| !remaining.returnFocusTo.isConnected
					|| entry.rootEl.contains(remaining.returnFocusTo)
				) {
					remaining.returnFocusTo = entry.returnFocusTo;
				}
			}
		}
		applyInertToTopTrap();
		if (entry.returnFocusTo && entry.returnFocusTo.isConnected && !entry.returnFocusTo.inert) {
			entry.returnFocusTo.focus({ preventScroll: true });
		}
	};
}

let scrollLockCount = 0;
let prevBodyOverflow: string | null = null;

export function lockPakkiBodyScroll(): () => void {
	if (typeof window === 'undefined' || !window.document?.body) {
		return () => {};
	}
	const body = window.document.body;
	const computedOverflow = window.getComputedStyle(body).overflowY;
	if (scrollLockCount === 0) {
		prevBodyOverflow = body.style.overflow;
		if (computedOverflow !== 'clip' && computedOverflow !== 'hidden') {
			body.style.overflow = 'hidden';
		}
	}
	scrollLockCount += 1;

	let released = false;
	return () => {
		if (released) return;
		released = true;
		scrollLockCount = Math.max(0, scrollLockCount - 1);
		if (scrollLockCount === 0 && prevBodyOverflow !== null) {
			body.style.overflow = prevBodyOverflow;
			prevBodyOverflow = null;
		}
	};
}
