/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

const EDGE_GAP = 12;
const LIFT_MS = 260;
const KEYBOARD_MOTION_MS = 500;
const BACKDROP_SETTLE_MAX_MS = 900;

const EDITABLE_FIELD_SELECTOR = [
	'textarea',
	'[contenteditable]',
	'input:not([type="button"]):not([type="checkbox"]):not([type="color"]):not([type="file"]):not([type="hidden"]):not([type="image"]):not([type="radio"]):not([type="range"]):not([type="reset"]):not([type="submit"])',
].join(', ');

function findEditableField(target: EventTarget | null, boundary: HTMLElement): HTMLElement | null {
	if (!(target instanceof Element)) return null;
	const field = target.closest<HTMLElement>(EDITABLE_FIELD_SELECTOR);
	if (!field || !boundary.contains(field) || field.matches(':disabled, [readonly], [contenteditable="false"]')) return null;
	return field;
}

function bindKeyboardReopen(surface: HTMLElement, canReopen: () => boolean) {
	// On iOS the default tap may pan the visual viewport before a scroll event reaches JS.
	let tap: { field: HTMLElement; x: number; y: number; time: number } | null = null;
	const cancel = () => { tap = null; };
	const start = (ev: TouchEvent) => {
		cancel();
		if (ev.touches.length !== 1 || !canReopen() || !(ev.target instanceof Element)) return;
		if (ev.target.closest('[data-pakki-editor-mfm], [contenteditable="false"], a, button')) return;
		const field = ev.target.closest<HTMLElement>('[contenteditable="true"]');
		if (!field || window.getSelection()?.isCollapsed === false) return;
		const { clientX: x, clientY: y } = ev.touches[0];
		tap = { field, x, y, time: ev.timeStamp };
	};
	const move = (ev: TouchEvent) => {
		if (!tap) return;
		const touch = ev.touches[0];
		if (ev.touches.length !== 1 || Math.hypot(touch.clientX - tap.x, touch.clientY - tap.y) > 9) cancel();
	};
	const end = (ev: TouchEvent) => {
		const pending = tap;
		cancel();
		if (!pending || !ev.cancelable || ev.defaultPrevented || ev.touches.length || !canReopen()) return;
		const { field, x, y, time } = pending;
		const touch = ev.changedTouches[0];
		if (!touch || ev.timeStamp - time > 350 || Math.hypot(touch.clientX - x, touch.clientY - y) > 9) return;
		if (!field.isConnected || window.getSelection()?.isCollapsed === false) return;
		const doc = field.ownerDocument;
		const caret = doc.caretPositionFromPoint?.(x, y);
		const range = caret ? doc.createRange() : doc.caretRangeFromPoint?.(x, y);
		if (caret && range) range.setStart(caret.offsetNode, caret.offset);
		if (field.hasChildNodes() && (!range || !field.contains(range.startContainer))) return;

		// Preserve the insertion point while replacing only the browser's tap-to-focus action.
		ev.preventDefault();
		if (doc.activeElement === field) field.blur();
		field.focus({ preventScroll: true });
		if (range && field.contains(range.startContainer)) window.getSelection()?.collapse(range.startContainer, range.startOffset);
	};
	surface.addEventListener('touchstart', start, { passive: true });
	surface.addEventListener('touchmove', move, { passive: true });
	surface.addEventListener('touchcancel', cancel);
	surface.addEventListener('touchend', end, { passive: false });
	return () => {
		surface.removeEventListener('touchstart', start);
		surface.removeEventListener('touchmove', move);
		surface.removeEventListener('touchcancel', cancel);
		surface.removeEventListener('touchend', end);
	};
}

export type PakkiOverlayViewportMetrics = {
	now: number;
	watching: boolean;
	innerWidth: number;
	layoutHeight: number;
	baseWidth: number;
	baseHeight: number;
	visibleWidth: number;
	visibleHeight: number;
	top: number;
	left: number;
	rootTop: number;
	rootLeft: number;
	reset: boolean;
	keyboardVisible: boolean;
	keyboardToggled: boolean;
	hadKeyboard: boolean;
};

export type PakkiOverlayViewportOptions = {
	initialRootTop?: number | null;
	onViewport?: (metrics: PakkiOverlayViewportMetrics) => void;
};

type OverlayViewportLease = {
	root: HTMLElement | null;
	initialRootTop: number | null | undefined;
	onViewport?: (metrics: PakkiOverlayViewportMetrics) => void;
	unbindRoot?: () => void;
};

const activeViewportLeases = new Set<OverlayViewportLease>();
let globalListenersBound = false;
let boundVisualViewport: VisualViewport | null = null;
let sharedFrame: number | undefined;
let settleTimeout: number | undefined;
let watchUntil = 0;
let baseWidth = 0;
let baseHeight = 0;
let hadKeyboard = false;
let keyboardVisible = false;
let checkFixedRootShift = false;
let lastTop = 0;
let lastBackdropOffset = 0;
let lastBackdropHeight = 0;
let lastTrackedApp: HTMLElement | null = null;
let settleProbeEl: HTMLDivElement | null = null;

function resolveBackdropApp(): HTMLElement | null {
	if (typeof window === 'undefined' || !window.document) return null;
	const app = window.document.getElementById('misskey_app');
	if (!app) return null;
	for (const lease of activeViewportLeases) {
		if (lease.root && app.contains(lease.root)) {
			return null;
		}
	}
	return app;
}

function clearBackdropProperties(app: HTMLElement | null): void {
	if (app) {
		app.style.removeProperty('--pakki-backdrop-offset');
		app.style.removeProperty('--pakki-backdrop-height');
	}
	if (lastTrackedApp && lastTrackedApp !== app) {
		lastTrackedApp.style.removeProperty('--pakki-backdrop-offset');
		lastTrackedApp.style.removeProperty('--pakki-backdrop-height');
	}
	lastTrackedApp = null;
	lastBackdropOffset = 0;
	lastBackdropHeight = 0;
}

function removeSettleProbe(): void {
	if (settleProbeEl) {
		settleProbeEl.remove();
		settleProbeEl = null;
	}
}

function ensureSettleProbe(): HTMLElement | null {
	if (typeof window === 'undefined' || !window.document?.body) return null;
	if (!settleProbeEl || !settleProbeEl.isConnected) {
		const el = window.document.createElement('div');
		el.setAttribute('aria-hidden', 'true');
		el.style.cssText = 'position:fixed;top:0;left:0;width:0;height:0;pointer-events:none;visibility:hidden;';
		window.document.body.appendChild(el);
		settleProbeEl = el;
	}
	return settleProbeEl;
}

function teardownGlobalViewportTracking(forceClearBackdrop: boolean): void {
	if (sharedFrame != null && typeof window !== 'undefined') {
		window.cancelAnimationFrame(sharedFrame);
		sharedFrame = undefined;
	}
	if (settleTimeout != null && typeof window !== 'undefined') {
		window.clearTimeout(settleTimeout);
		settleTimeout = undefined;
	}
	if (globalListenersBound && typeof window !== 'undefined') {
		boundVisualViewport?.removeEventListener('resize', scheduleSharedViewportMeasure);
		boundVisualViewport?.removeEventListener('scroll', scheduleSharedViewportScroll);
		window.removeEventListener('resize', scheduleSharedViewportMeasure);
		window.removeEventListener('scroll', scheduleSharedViewportScroll);
		globalListenersBound = false;
		boundVisualViewport = null;
	}
	removeSettleProbe();
	if (forceClearBackdrop) {
		clearBackdropProperties(typeof window !== 'undefined' ? window.document?.getElementById('misskey_app') : null);
	}
	watchUntil = 0;
	baseWidth = 0;
	baseHeight = 0;
	hadKeyboard = false;
	keyboardVisible = false;
	checkFixedRootShift = false;
	lastTop = 0;
}

function pickReferenceRoot(): { root: HTMLElement | null; initialTop: number | null } {
	let chosen: OverlayViewportLease | null = null;
	for (const lease of activeViewportLeases) {
		if (lease.root?.isConnected) {
			chosen = lease;
		}
	}
	if (chosen) {
		const initialTop = chosen.initialRootTop ?? null;
		chosen.initialRootTop = null;
		return { root: chosen.root, initialTop };
	}
	if (activeViewportLeases.size === 0 && (lastBackdropOffset > 0 || lastBackdropHeight > 0)) {
		return { root: ensureSettleProbe(), initialTop: null };
	}
	return { root: null, initialTop: null };
}

function measureSharedOverlayViewport(): void {
	sharedFrame = undefined;
	if (typeof window === 'undefined') return;
	if (activeViewportLeases.size === 0 && lastBackdropOffset === 0 && lastBackdropHeight === 0) {
		teardownGlobalViewportTracking(false);
		return;
	}

	const viewport = window.visualViewport;
	const now = window.performance.now();
	const watching = now < watchUntil;
	if (watching) {
		sharedFrame = window.requestAnimationFrame(measureSharedOverlayViewport);
	}

	const innerWidth = window.innerWidth;
	const layoutHeight = window.innerHeight;
	const vpHeight = viewport?.height;
	const vpWidth = viewport?.width;
	const vpOffsetTop = viewport?.offsetTop;
	const vpOffsetLeft = viewport?.offsetLeft;
	const vpPageTop = viewport?.pageTop;
	const scrollY = window.scrollY;

	if (baseWidth === 0 || baseHeight === 0) {
		baseWidth = innerWidth;
		baseHeight = layoutHeight;
	}

	const { root: refRoot, initialTop } = pickReferenceRoot();
	const needRootRead = initialTop != null
		|| watching
		|| checkFixedRootShift
		|| lastTop !== 0
		|| lastBackdropOffset !== 0
		|| scrollY !== 0
		|| (vpOffsetTop ?? 0) !== 0
		|| (vpPageTop ?? 0) !== 0;

	let rootTop = 0;
	let rootLeft = 0;
	if (initialTop != null) {
		rootTop = initialTop;
	} else if (needRootRead && refRoot) {
		const rect = refRoot.getBoundingClientRect();
		rootTop = rect.top;
		rootLeft = rect.left;
	}
	checkFixedRootShift = false;

	const shiftY = refRoot || initialTop != null ? -rootTop : 0;
	const shiftX = refRoot ? -rootLeft : 0;
	const top = Math.max(0, vpOffsetTop ?? 0, shiftY);
	const left = Math.max(0, vpOffsetLeft ?? 0, shiftX);
	lastTop = top;

	const visibleHeight = Math.min(layoutHeight, vpHeight ?? layoutHeight);
	const visibleWidth = Math.min(innerWidth, vpWidth ?? innerWidth);
	const reset = innerWidth !== baseWidth || layoutHeight > baseHeight;
	if (reset) {
		if (innerWidth !== baseWidth) hadKeyboard = false;
		baseWidth = innerWidth;
		baseHeight = layoutHeight;
	}

	const wasKeyboard = keyboardVisible;
	keyboardVisible = baseHeight - visibleHeight > 100;
	const keyboardToggled = keyboardVisible !== wasKeyboard;
	if (keyboardVisible) hadKeyboard = true;

	// WebKit can pan the whole document or shrink 100dvh when the keyboard opens inside any portal overlay.
	// Pin and counter-offset #misskey_app continuously—including while the overlay closes and the keyboard retracts.
	const backdrop = resolveBackdropApp();
	if (backdrop) {
		if (lastTrackedApp && lastTrackedApp !== backdrop) {
			lastTrackedApp.style.removeProperty('--pakki-backdrop-offset');
			lastTrackedApp.style.removeProperty('--pakki-backdrop-height');
		}
		lastTrackedApp = backdrop;
		const y = viewport?.scale && Math.abs(viewport.scale - 1) > 0.01 ? 0 : Math.max(top, vpPageTop ?? 0, scrollY);
		const pinnedHeight = keyboardVisible || y > 0 || layoutHeight < baseHeight ? baseHeight : 0;
		if (lastBackdropOffset !== y) {
			lastBackdropOffset = y;
			if (y > 0) backdrop.style.setProperty('--pakki-backdrop-offset', `0 ${y}px`);
			else backdrop.style.removeProperty('--pakki-backdrop-offset');
		}
		if (lastBackdropHeight !== pinnedHeight) {
			lastBackdropHeight = pinnedHeight;
			if (pinnedHeight) backdrop.style.setProperty('--pakki-backdrop-height', `${pinnedHeight}px`);
			else backdrop.style.removeProperty('--pakki-backdrop-height');
		}
	} else if (lastTrackedApp) {
		clearBackdropProperties(null);
	}

	const metrics: PakkiOverlayViewportMetrics = {
		now,
		watching,
		innerWidth,
		layoutHeight,
		baseWidth,
		baseHeight,
		visibleWidth,
		visibleHeight,
		top,
		left,
		rootTop,
		rootLeft,
		reset,
		keyboardVisible,
		keyboardToggled,
		hadKeyboard,
	};

	for (const lease of activeViewportLeases) {
		lease.onViewport?.(metrics);
	}

	if (activeViewportLeases.size === 0) {
		if (!backdrop?.isConnected || (lastBackdropOffset === 0 && lastBackdropHeight === 0)) {
			teardownGlobalViewportTracking(true);
		}
	}
}

function scheduleSharedViewportMeasure(): void {
	if (typeof window === 'undefined') return;
	if (sharedFrame == null) {
		sharedFrame = window.requestAnimationFrame(measureSharedOverlayViewport);
	}
}

function scheduleSharedViewportScroll(): void {
	checkFixedRootShift = true;
	scheduleSharedViewportMeasure();
}

function ensureGlobalViewportListeners(): void {
	if (globalListenersBound || typeof window === 'undefined') return;
	globalListenersBound = true;
	boundVisualViewport = window.visualViewport ?? null;
	boundVisualViewport?.addEventListener('resize', scheduleSharedViewportMeasure);
	boundVisualViewport?.addEventListener('scroll', scheduleSharedViewportScroll);
	window.addEventListener('resize', scheduleSharedViewportMeasure);
	window.addEventListener('scroll', scheduleSharedViewportScroll);
}

export function notifyPakkiOverlayInputTransition(): void {
	if (typeof window === 'undefined') return;
	watchUntil = Math.max(watchUntil, window.performance.now() + KEYBOARD_MOTION_MS);
	checkFixedRootShift = true;
	scheduleSharedViewportMeasure();
}

export function acquirePakkiOverlayViewport(
	root: HTMLElement | null,
	options?: PakkiOverlayViewportOptions,
): () => void {
	if (typeof window === 'undefined') return () => {};
	if (settleTimeout != null) {
		window.clearTimeout(settleTimeout);
		settleTimeout = undefined;
	}
	removeSettleProbe();

	const isFirstLease = activeViewportLeases.size === 0 && baseWidth === 0 && baseHeight === 0;
	if (isFirstLease) {
		baseWidth = window.innerWidth;
		baseHeight = window.innerHeight;
		checkFixedRootShift = options?.initialRootTop == null;
	} else if (options?.initialRootTop == null) {
		checkFixedRootShift = true;
	}

	const lease: OverlayViewportLease = {
		root,
		initialRootTop: options?.initialRootTop,
		onViewport: options?.onViewport,
	};

	if (root) {
		const onFieldActivity = (ev: Event) => {
			const field = findEditableField(ev.target, root);
			if (!field) return;
			notifyPakkiOverlayInputTransition();
		};
		root.addEventListener('focusin', onFieldActivity);
		root.addEventListener('focusout', onFieldActivity);
		root.addEventListener('pointerdown', onFieldActivity, true);
		root.addEventListener('mousedown', onFieldActivity);
		lease.unbindRoot = () => {
			root.removeEventListener('focusin', onFieldActivity);
			root.removeEventListener('focusout', onFieldActivity);
			root.removeEventListener('pointerdown', onFieldActivity, true);
			root.removeEventListener('mousedown', onFieldActivity);
		};
	}

	activeViewportLeases.add(lease);
	ensureGlobalViewportListeners();
	measureSharedOverlayViewport();

	let released = false;
	return () => {
		if (released) return;
		released = true;
		lease.unbindRoot?.();
		lease.unbindRoot = undefined;
		activeViewportLeases.delete(lease);

		if (activeViewportLeases.size > 0) {
			return;
		}

		// Re-sample once immediately; if a soft keyboard pan/height pin is still mid-retraction,
		// keep tracking #misskey_app smoothly down to 0 instead of snapping the page mid-keyboard-close.
		checkFixedRootShift = true;
		measureSharedOverlayViewport();
		if (lastBackdropOffset > 0 || lastBackdropHeight > 0) {
			watchUntil = Math.max(watchUntil, window.performance.now() + KEYBOARD_MOTION_MS);
			scheduleSharedViewportMeasure();
			if (settleTimeout == null) {
				settleTimeout = window.setTimeout(() => {
					settleTimeout = undefined;
					if (activeViewportLeases.size === 0) {
						teardownGlobalViewportTracking(true);
					}
				}, BACKDROP_SETTLE_MAX_MS);
			}
		} else {
			teardownGlobalViewportTracking(false);
		}
	};
}

export function resetPakkiOverlayViewportForTest(): void {
	for (const lease of activeViewportLeases) {
		lease.unbindRoot?.();
		lease.unbindRoot = undefined;
	}
	activeViewportLeases.clear();
	teardownGlobalViewportTracking(true);
}

export type ComposeViewportInitialMetrics = {
	buttonRect?: DOMRect | null;
	rootTop?: number | null;
};

export function followComposeViewport(
	surface: HTMLElement,
	button: HTMLElement | null,
	animated: boolean,
	isFrozen?: () => boolean,
	initialMetrics?: ComposeViewportInitialMetrics | null,
): () => void {
	const root = surface.closest<HTMLElement>('[data-pakki-modal-type]');
	let rest = (initialMetrics?.buttonRect ?? button?.getBoundingClientRect())?.bottom ?? 0;
	let dock: number | undefined;
	let edge: number | undefined;
	let pan = 0;
	let limit = -1;
	let liftUntil = 0;
	let hadSurfaceKeyboard = false;
	let surfaceKeyboardVisible = false;
	let pendingKeyboardTransition = false;
	let activeLiftMs = -1;
	let lastVisibleHeight = 0;

	const applyComposeMetrics = (metrics: PakkiOverlayViewportMetrics) => {
		if (isFrozen?.()) return;
		const { now, watching, top, visibleHeight, reset } = metrics;
		if (reset && metrics.innerWidth !== metrics.baseWidth) {
			hadSurfaceKeyboard = false;
		}
		const wasKeyboard = surfaceKeyboardVisible;
		surfaceKeyboardVisible = metrics.keyboardVisible;
		const keyboardToggled = surfaceKeyboardVisible !== wasKeyboard;
		if (keyboardToggled) pendingKeyboardTransition = true;
		if (surfaceKeyboardVisible) hadSurfaceKeyboard = true;

		if (watching && !reset && top === pan && visibleHeight === lastVisibleHeight) return;
		lastVisibleHeight = visibleHeight;
		root?.style.setProperty('--pakki-compose-top', `${top}px`);
		// A docked form's parent already follows the pan. Its fullscreen inset is relative to that parent.
		surface.style.setProperty('--pakki-compose-top', button ? '0px' : `${top}px`);
		surface.style.setProperty('--pakki-compose-height', `${visibleHeight}px`);
		if (!button) {
			pan = top;
			if (surface.hasAttribute('data-pakki-compose-dialog')) return;
			// Replies start near the top. Keep the original margin as the viewport pans.
			const available = Math.max(0, Math.floor(visibleHeight - surface.offsetTop - EDGE_GAP));
			surface.style.translate = top ? `0 ${top}px` : '';
			surface.style.maxHeight = `${available}px`;
			surface.style.overflowY = 'auto';
			return;
		}
		if (reset) {
			rest = button.getBoundingClientRect().bottom;
			surface.style.setProperty('--pakki-compose-rest', `${rest}px`);
		}

		const nextDock = Math.round(Math.min(rest, visibleHeight - EDGE_GAP));
		const nextEdge = Math.round(top + nextDock);
		const nextLimit = Math.max(0, Math.floor(nextEdge - top - EDGE_GAP));
		if (nextLimit !== limit) {
			limit = nextLimit;
			surface.style.setProperty('--pakki-compose-limit', `${limit}px`);
		}
		const canSmooth = animated && !surface.hasAttribute('data-pakki-fullscreen') && dock != null;
		const panned = pan !== top;
		pan = top;
		if (nextDock !== dock) {
			const delta = dock == null ? 0 : Math.abs(nextDock - dock);
			let liftMs = 0;
			if (canSmooth) {
				if (now < liftUntil) {
					liftMs = LIFT_MS;
				} else if (
					(delta > 64 && (!panned || keyboardToggled || pendingKeyboardTransition))
					|| (pendingKeyboardTransition && delta > 4)
				) {
					liftMs = LIFT_MS;
					liftUntil = now + LIFT_MS;
					pendingKeyboardTransition = false;
				}
			} else {
				liftUntil = 0;
				pendingKeyboardTransition = false;
			}
			dock = nextDock;
			if (liftMs !== activeLiftMs) {
				activeLiftMs = liftMs;
				surface.style.setProperty('--pakki-lift-time', `${liftMs}ms`);
			}
			surface.style.setProperty('--pakki-compose-dock', `${dock}px`);
		} else if (now >= liftUntil && nextEdge !== edge) {
			if (activeLiftMs !== 0) {
				activeLiftMs = 0;
				surface.style.setProperty('--pakki-lift-time', '0ms');
			}
		}
		if (nextEdge === edge) return;
		edge = nextEdge;
		surface.style.setProperty('--pakki-compose-edge', `${edge}px`);
	};

	const onEdit = (event: Event) => {
		if (isFrozen?.()) return;
		const field = findEditableField(event.target, surface);
		if (!field) return;
		// Start before the delayed resize/scroll events, including taps on an already focused editor.
		notifyPakkiOverlayInputTransition();
		if (event.type === 'mousedown' && hadSurfaceKeyboard && !surfaceKeyboardVisible && !event.defaultPrevented
			&& (event as MouseEvent).button === 0 && field !== window.document.activeElement) {
			field.focus({ preventScroll: true });
		}
	};

	const touchWebKit = window.CSS?.supports?.('-webkit-touch-callout', 'none') && window.navigator.maxTouchPoints > 0;
	const unbindReopen = touchWebKit ? bindKeyboardReopen(surface, () => hadSurfaceKeyboard && !surfaceKeyboardVisible) : undefined;
	if (button) surface.style.setProperty('--pakki-compose-rest', `${rest}px`);
	const releaseViewport = acquirePakkiOverlayViewport(root ?? surface, {
		initialRootTop: initialMetrics?.rootTop,
		onViewport: applyComposeMetrics,
	});
	surface.addEventListener('focusin', onEdit);
	surface.addEventListener('focusout', onEdit);
	surface.addEventListener('pointerdown', onEdit, true);
	surface.addEventListener('mousedown', onEdit);
	return () => {
		unbindReopen?.();
		surface.removeEventListener('focusin', onEdit);
		surface.removeEventListener('focusout', onEdit);
		surface.removeEventListener('pointerdown', onEdit, true);
		surface.removeEventListener('mousedown', onEdit);
		releaseViewport();
		root?.style.removeProperty('--pakki-compose-top');
		surface.style.removeProperty('--pakki-compose-top');
		surface.style.removeProperty('--pakki-compose-height');
		if (!button) {
			surface.style.translate = '';
			surface.style.maxHeight = '';
			surface.style.overflowY = '';
		}
	};
}
