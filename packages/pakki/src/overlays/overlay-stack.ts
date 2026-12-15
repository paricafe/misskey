/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { consumeDismissPress, consumeOutsideEvent } from '../ui/pakki-dismiss-press.js';
import { holdOverlayHistory } from '../runtime/overlay-history.js';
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

type LayerOptions = {
	coveredBy?: HTMLElement;
	returnFocusTo?: HTMLElement | null;
	onBack: () => void;
	onKeyDown?: (ev: KeyboardEvent) => void;
	escInInputs?: boolean;
	isolate?: boolean;
	trapTab?: boolean;
	syncHistory?: boolean;
};

type TrapEntry = LayerOptions & {
	rootEl: HTMLElement;
	inertReleases: Array<() => void>;
	returnFocusTo: HTMLElement | null;
};

type InertLockState = {
	count: number;
	hadPreexistingInert: boolean;
};

const activeTraps = new Set<TrapEntry>();
const shortcuts = new Set<(ev: KeyboardEvent) => void>();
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

	const owner = current;
	const top = owner?.isolate === false
		? [...activeTraps].reverse().find(layer => layer.isolate !== false && layer.rootEl.contains(owner.rootEl))
		: owner;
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

let current: TrapEntry | undefined;
let releaseHistory: (() => void) | undefined;

function updateTop(): void {
	let top: TrapEntry | undefined;
	for (const entry of activeTraps) {
		if (!top || top.rootEl.contains(entry.rootEl) || (!entry.rootEl.contains(top.rootEl)
			&& getComputedZIndex(entry.rootEl) >= getComputedZIndex(top.rootEl))) top = entry;
	}
	current = top;
	applyInertToTopTrap();
}

export function ownsPakkiFocus(el: HTMLElement): boolean {
	return !current || current.rootEl.contains(el);
}

export function isTopPakkiFocusTrap(rootEl: HTMLElement | null): boolean {
	return current?.rootEl === rootEl;
}

function ignoreKey(ev: KeyboardEvent): boolean {
	return ev.defaultPrevented || ev.isComposing || ev.keyCode === 229;
}

export function subscribePakkiShortcuts(handler: (ev: KeyboardEvent) => void): () => void {
	shortcuts.add(handler);
	if (shortcuts.size === 1 && !current) window.addEventListener('keydown', captureKey, true);
	return () => {
		shortcuts.delete(handler);
		if (!shortcuts.size && !current) window.removeEventListener('keydown', captureKey, true);
	};
}

function dispatchShortcut(ev: KeyboardEvent): void {
	const command = (ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k';
	const gameLocked = !command && typeof window !== 'undefined' && window.document.body.dataset.gameKeyboardLock === '1';
	if (ev.repeat || ev.altKey || gameLocked || (!command && (ev.metaKey || ev.ctrlKey || isEditableKeyboardTarget(ev.target)))) return;
	for (const handler of shortcuts) {
		handler(ev);
		if (ev.defaultPrevented || current) break;
	}
}

function captureKey(ev: KeyboardEvent): void {
	const top = current;
	if (ignoreKey(ev)) return;
	if (!top) return dispatchShortcut(ev);
	if (ev.key === 'Escape' && (!ev.bubbles || !(ev.target instanceof Node && top.rootEl.contains(ev.target)))) return handleEscape(ev);
	top.onKeyDown?.(ev);
	if (ev.defaultPrevented || top !== current) return;
	if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') ev.preventDefault();
	if (ev.key !== 'Tab' || top.trapTab === false) return;
	const controls = Array.from(top.rootEl.querySelectorAll<HTMLElement>(
		'a[href],button,input,textarea,select,iframe,[tabindex],[contenteditable="true"]',
	)).filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert],[hidden],[aria-hidden="true"]') && el.getClientRects().length);
	const index = controls.indexOf(window.document.activeElement as HTMLElement);
	if (index >= 0 && (ev.shiftKey ? index > 0 : index < controls.length - 1)) return;
	ev.preventDefault();
	(ev.shiftKey ? controls.at(-1) : controls[0])?.focus({ preventScroll: true });
}

// Give local controls such as the editor's autocomplete first refusal.
function handleEscape(ev: KeyboardEvent): void {
	const top = current;
	if (!top || ev.key !== 'Escape' || ignoreKey(ev)) return;
	if (top.escInInputs === false && isEditableKeyboardTarget(ev.target)) return;
	ev.preventDefault();
	ev.stopPropagation();
	if (!ev.repeat) top.onBack();
}

export function acquirePakkiFocusTrap(rootEl: HTMLElement, options: LayerOptions): () => void {
	const focused = window.document.activeElement;
	const entry: TrapEntry = {
		...options, rootEl, inertReleases: [],
		returnFocusTo: options.returnFocusTo === undefined ? (focused instanceof HTMLElement ? focused : null) : options.returnFocusTo,
	};
	activeTraps.add(entry);
	updateTop();
	if (activeTraps.size === 1) {
		if (!shortcuts.size) window.addEventListener('keydown', captureKey, true);
		window.addEventListener('keydown', handleEscape);
		releaseHistory = holdOverlayHistory(() => current?.onBack(), options.syncHistory);
	}

	return () => {
		if (!activeTraps.delete(entry)) return;
		const wasTop = current === entry;
		const target = entry.returnFocusTo;
		for (const remaining of activeTraps) {
			if (target?.isConnected && (!remaining.returnFocusTo?.isConnected || entry.rootEl.contains(remaining.returnFocusTo))) {
				remaining.returnFocusTo = target;
			}
		}
		updateTop();
		for (const release of entry.inertReleases) release();
		if (!current) {
			if (!shortcuts.size) window.removeEventListener('keydown', captureKey, true);
			window.removeEventListener('keydown', handleEscape);
			releaseHistory?.();
			releaseHistory = undefined;
		}
		if (wasTop && target?.isConnected && !target.closest('[inert]') && !rootEl.contains(target)
			&& (!current || current.rootEl.contains(target)) && target !== window.document.activeElement) {
			target.focus({ preventScroll: true });
		}
	};
}

export function acquirePakkiPopover(root: HTMLElement, onBack: () => void, trigger?: HTMLElement | null): () => void {
	const release = acquirePakkiFocusTrap(root, {
		onBack, isolate: false, returnFocusTo: trigger, trapTab: !isEditableKeyboardTarget(trigger ?? null),
	});
	const controller = new AbortController();
	const dismiss = (ev: Event) => {
		if (!isTopPakkiFocusTrap(root)) return;
		if (ev.target instanceof Node && (root.contains(ev.target) || trigger?.contains(ev.target))) return;
		controller.abort();
		consumeOutsideEvent(ev);
		if (ev.type === 'pointerdown' || ev.type === 'touchstart' || ev.type === 'mousedown') consumeDismissPress(ev);
		onBack();
	};
	for (const type of ['pointerdown', 'touchstart', 'mousedown', 'click', 'auxclick', 'contextmenu']) {
		window.addEventListener(type, dismiss, { capture: true, passive: false, signal: controller.signal });
	}
	return () => {
		controller.abort();
		release();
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
