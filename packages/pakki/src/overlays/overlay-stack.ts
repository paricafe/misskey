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
	coveredBy?: HTMLElement;
	onBack?: () => void;
	inertReleases: Array<() => void>;
	returnFocusTo: HTMLElement | null;
};

type InertLockState = {
	count: number;
	hadPreexistingInert: boolean;
};

const activeTraps = new Set<TrapEntry>();
const inertLocks = new Map<HTMLElement, InertLockState>();

export function acquirePakkiInert(el: HTMLElement): () => void {
	let state = inertLocks.get(el);
	if (!state) {
		state = {
			count: 0,
			hadPreexistingInert: el.hasAttribute('inert') || Boolean(el.inert),
		};
		inertLocks.set(el, state);
		el.setAttribute('inert', 'true');
	}
	state.count += 1;

	let released = false;
	return () => {
		if (released) return;
		released = true;
		const current = inertLocks.get(el);
		if (!current) return;
		current.count = Math.max(0, current.count - 1);
		if (current.count === 0) {
			inertLocks.delete(el);
			if (!current.hadPreexistingInert) {
				el.removeAttribute('inert');
			}
		}
	};
}

export function resetPakkiInertForTest(): void {
	for (const [el, state] of inertLocks.entries()) {
		if (!state.hadPreexistingInert) {
			el.removeAttribute('inert');
		}
	}
	inertLocks.clear();
}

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

// A full-screen backdrop already intercepts touches. Keep the covered app out of
// accessibility navigation, and take the native inert lock before keyboard traversal.
function coverApp(app: HTMLElement, panel: HTMLElement): () => void {
	app.setAttribute('aria-hidden', 'true');
	let release: (() => void) | undefined;
	const ensureInert = () => { release ??= acquirePakkiInert(app); };
	const keydown = (ev: KeyboardEvent) => {
		if (ev.key === 'Tab') ensureInert();
	};
	const prevent = (ev: Event) => {
		ev.preventDefault();
		ev.stopImmediatePropagation();
		if (ev.type === 'focus') {
			ensureInert();
			panel.focus({ preventScroll: true });
		}
	};
	window.addEventListener('keydown', keydown, true);
	app.addEventListener('focus', prevent, true);
	app.addEventListener('click', prevent, true);
	return () => {
		window.removeEventListener('keydown', keydown, true);
		app.removeEventListener('focus', prevent, true);
		app.removeEventListener('click', prevent, true);
		app.removeAttribute('aria-hidden');
		release?.();
	};
}

function applyInertToTopTrap(): void {
	if (typeof window === 'undefined') return;
	const prevReleases: Array<() => void> = [];
	for (const trap of activeTraps) {
		if (trap.inertReleases.length > 0) {
			prevReleases.push(...trap.inertReleases);
			trap.inertReleases = [];
		}
	}

	const top = topTrap();
	if (top) {
		const panel = top.coveredBy;
		top.inertReleases = collectTrapSiblings(top.rootEl).map(el =>
			panel && el.id === 'misskey_app' && !el.inert && !el.hasAttribute('aria-hidden') && panel.contains(window.document.activeElement)
				? coverApp(el, panel)
				: acquirePakkiInert(el));
	}

	for (const release of prevReleases) {
		release();
	}
}

export function hasPakkiFocusTrap(): boolean {
	return activeTraps.size > 0;
}

function topTrap(): TrapEntry | undefined {
	if (activeTraps.size < 2) return activeTraps.values().next().value;
	return Array.from(activeTraps).sort((a, b) => getComputedZIndex(b.rootEl) - getComputedZIndex(a.rootEl))[0];
}

export function isTopPakkiFocusTrap(rootEl: HTMLElement | null): boolean {
	return !rootEl || !activeTraps.size || topTrap()?.rootEl === rootEl;
}

export function dismissTrapAbove(el: HTMLElement): boolean {
	const top = topTrap();
	if (!top || top.rootEl.contains(el)) return false;
	top.onBack?.();
	return true;
}

export function acquirePakkiFocusTrap(
	rootEl: HTMLElement,
	options?: {
		returnFocusTo?: HTMLElement | null;
		coveredBy?: HTMLElement;
		onBack?: () => void;
		hasInteractionWithOtherFocusTrappedEls?: boolean;
	},
): () => void {
	if (typeof window === 'undefined' || options?.hasInteractionWithOtherFocusTrappedEls) {
		return () => {};
	}

	const entry: TrapEntry = {
		rootEl,
		coveredBy: options?.coveredBy,
		onBack: options?.onBack,
		inertReleases: [],
		returnFocusTo: options?.returnFocusTo ?? (window.document.activeElement instanceof HTMLElement ? window.document.activeElement : null),
	};
	activeTraps.add(entry);
	applyInertToTopTrap();

	return () => {
		const ownReleases = entry.inertReleases;
		entry.inertReleases = [];
		activeTraps.delete(entry);
		if (entry.returnFocusTo && entry.returnFocusTo.isConnected) {
			for (const remaining of activeTraps) {
				if (
					!remaining.rootEl.contains(entry.returnFocusTo)
					&& (
						!remaining.returnFocusTo
						|| remaining.returnFocusTo === window.document.body
						|| !remaining.returnFocusTo.isConnected
						|| entry.rootEl.contains(remaining.returnFocusTo)
					)
				) {
					remaining.returnFocusTo = entry.returnFocusTo;
				}
			}
		}
		applyInertToTopTrap();
		for (const release of ownReleases) {
			release();
		}
		const target = entry.returnFocusTo;
		// An autofocus control may have taken focus before this trap was registered.
		if (target?.isConnected && !target.inert && !rootEl.contains(target) && target !== window.document.activeElement) {
			target.focus({ preventScroll: true });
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
