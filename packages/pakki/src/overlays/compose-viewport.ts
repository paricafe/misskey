/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

const EDGE_GAP = 12;
const LIFT_MS = 260;
const KEYBOARD_MOTION_MS = 500;
const ANTICIPATED_KEYBOARD_MS = 420;
const BACKDROP_SETTLE_MAX_MS = 900;
const INLINE_SAFE_TOP_PX = 64;

const EDITABLE_FIELD_SELECTOR = [
	'textarea',
	'[contenteditable]',
	'input:not([type="button"]):not([type="checkbox"]):not([type="color"]):not([type="file"]):not([type="hidden"]):not([type="image"]):not([type="radio"]):not([type="range"]):not([type="reset"]):not([type="submit"])',
].join(', ');

const NATIVE_PICKER_INPUT_TYPES: Record<string, true> = {
	date: true,
	time: true,
	'datetime-local': true,
	month: true,
	week: true,
};

function isUsableEditableField(field: Element | null, boundary: ParentNode): field is HTMLElement {
	if (!(field instanceof HTMLElement)) return false;
	if (boundary instanceof HTMLElement && (boundary.inert || boundary.closest('[inert]'))) return false;
	if (!boundary.contains(field) || field.closest('[inert]')) return false;
	if (!field.matches(EDITABLE_FIELD_SELECTOR)) return false;
	if (field.matches(':disabled, [readonly], [contenteditable="false"]')) return false;
	if (field instanceof HTMLInputElement) {
		const inputType = (field.getAttribute('type') || 'text').toLowerCase();
		if (NATIVE_PICKER_INPUT_TYPES[inputType]) return false;
	}
	return true;
}

function findEditableField(target: EventTarget | null, boundary: ParentNode): HTMLElement | null {
	if (!(target instanceof Element)) return null;
	const direct = target.closest<HTMLElement>(EDITABLE_FIELD_SELECTOR);
	if (isUsableEditableField(direct, boundary)) {
		return direct;
	}
	const label = target.closest('label');
	if (label && isUsableEditableField(label.control, boundary)) {
		return label.control;
	}
	const inputWrap = target.closest('[data-pakki-input-wrap="true"]');
	if (inputWrap) {
		const wrapped = inputWrap.querySelector(EDITABLE_FIELD_SELECTOR);
		if (isUsableEditableField(wrapped, boundary)) {
			return wrapped;
		}
	}
	return null;
}

function shouldGuardOverlayFieldFocus(
	field: HTMLElement,
	isKeyboardOpen: boolean,
	hasOpenedKeyboard: boolean,
	clientX?: number,
): boolean {
	if (isKeyboardOpen) return false;
	if (field instanceof HTMLInputElement) {
		const inputType = (field.getAttribute('type') || 'text').toLowerCase();
		if (NATIVE_PICKER_INPUT_TYPES[inputType]) return false;
		if (inputType === 'search' && field.value.length > 0 && clientX != null) {
			const rect = field.getBoundingClientRect();
			if (rect.width > 0) {
				const isRtl = window.getComputedStyle?.(field)?.direction === 'rtl';
				const nearClearButton = isRtl ? clientX - rect.left <= 36 : rect.right - clientX <= 36;
				if (nearClearButton) return false;
			}
		}
		return true;
	}
	if (field instanceof HTMLTextAreaElement) {
		return true;
	}
	if (hasOpenedKeyboard) {
		return true;
	}
	const rect = field.getBoundingClientRect();
	return rect.height > 0 && rect.bottom > window.innerHeight * 0.42;
}

function isTouchWebKitEnvironment(): boolean {
	return typeof window !== 'undefined'
		&& Boolean(window.CSS?.supports?.('-webkit-touch-callout', 'none'))
		&& window.navigator.maxTouchPoints > 0;
}

function bindTouchWebKitFocusGuard(
	surface: HTMLElement,
	getKeyboardState: () => { keyboardVisible: boolean; hadKeyboard: boolean },
) {
	// On iOS WebKit, native tap-to-focus on an input in the lower viewport pans
	// visualViewport on the UIKit compositor thread before any scroll/resize event reaches JS.
	let tap: { field: HTMLElement; x: number; y: number; time: number } | null = null;
	const cancel = () => { tap = null; };
	const start = (ev: TouchEvent) => {
		cancel();
		if (ev.touches.length !== 1 || !(ev.target instanceof Element)) return;
		if (ev.target.closest('[data-pakki-editor-mfm], img[data-emoji], [contenteditable="false"], a, button, [role="button"], select, summary')) return;
		const field = findEditableField(ev.target, surface);
		if (!field) return;
		const { clientX: x, clientY: y } = ev.touches[0];
		const state = getKeyboardState();
		if (!shouldGuardOverlayFieldFocus(field, state.keyboardVisible, state.hadKeyboard, x)) return;
		const isTextControl = field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement;
		if (!isTextControl && window.getSelection()?.isCollapsed === false) return;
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
		if (!pending || !ev.cancelable || ev.defaultPrevented || ev.touches.length) return;
		const { field, x, y, time } = pending;
		const state = getKeyboardState();
		if (!shouldGuardOverlayFieldFocus(field, state.keyboardVisible, state.hadKeyboard, x)) return;
		const touch = ev.changedTouches[0];
		if (!touch || ev.timeStamp - time > 350 || Math.hypot(touch.clientX - x, touch.clientY - y) > 9) return;
		if (!field.isConnected) return;
		const isTextControl = field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement;
		const doc = field.ownerDocument;

		if (isTextControl) {
			notifyPakkiOverlayInputTransition(field, { anticipateKeyboard: true });
			flushSharedViewportMeasure();
			if (field.value.length === 0) {
				ev.preventDefault();
				if (doc.activeElement === field) field.blur();
				field.focus({ preventScroll: true });
			}
			return;
		}

		if (window.getSelection()?.isCollapsed === false) return;
		const caret = doc.caretPositionFromPoint?.(x, y);
		const range = caret ? doc.createRange() : undefined;
		if (caret && range) {
			range.setStart(caret.offsetNode, caret.offset);
		}
		const resolvedRange = range ?? (Reflect.get(doc, 'caretRangeFromPoint') as ((cx: number, cy: number) => Range | null) | undefined)?.call(doc, x, y) ?? null;
		if (field.hasChildNodes() && (!resolvedRange || !field.contains(resolvedRange.startContainer))) return;

		// Preserve the insertion point while replacing only the browser's tap-to-focus action.
		ev.preventDefault();
		notifyPakkiOverlayInputTransition(field, { anticipateKeyboard: true });
		flushSharedViewportMeasure();
		if (doc.activeElement === field) field.blur();
		field.focus({ preventScroll: true });
		if (resolvedRange && field.contains(resolvedRange.startContainer)) {
			window.getSelection()?.collapse(resolvedRange.startContainer, resolvedRange.startOffset);
		}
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

function bindEditableSurfaceGuard(surface: HTMLElement): () => void {
	const onFieldActivity = (ev: Event) => {
		if (ev.type === 'focusout') {
			notifyPakkiOverlayInputTransition();
			return;
		}
		const field = findEditableField(ev.target, surface);
		if (!field) return;
		notifyPakkiOverlayInputTransition(field);
		if (
			ev.type === 'mousedown'
			&& !ev.defaultPrevented
			&& (ev as MouseEvent).button === 0
			&& field !== window.document.activeElement
			&& shouldGuardOverlayFieldFocus(field, keyboardVisible, hadKeyboard, (ev as MouseEvent).clientX)
		) {
			field.focus({ preventScroll: true });
		}
	};
	const unbindTouchGuard = isTouchWebKitEnvironment()
		? bindTouchWebKitFocusGuard(surface, () => ({ keyboardVisible, hadKeyboard }))
		: undefined;
	surface.addEventListener('focusin', onFieldActivity);
	surface.addEventListener('focusout', onFieldActivity);
	surface.addEventListener('touchstart', onFieldActivity, { capture: true, passive: true });
	surface.addEventListener('pointerdown', onFieldActivity, true);
	surface.addEventListener('mousedown', onFieldActivity);
	return () => {
		unbindTouchGuard?.();
		surface.removeEventListener('focusin', onFieldActivity);
		surface.removeEventListener('focusout', onFieldActivity);
		surface.removeEventListener('touchstart', onFieldActivity, true);
		surface.removeEventListener('pointerdown', onFieldActivity, true);
		surface.removeEventListener('mousedown', onFieldActivity);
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
	anticipatedVisibleHeight: number;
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
let globalGuardCount = 0;
let unbindGlobalSurfaceGuard: (() => void) | undefined;
let globalListenersBound = false;
let boundVisualViewport: VisualViewport | null = null;
let sharedFrame: number | undefined;
let settleTimeout: number | undefined;
let watchUntil = 0;
let prePinUntil = 0;
let anticipatedKeyboardUntil = 0;
let lastMeasuredKeyboardHeight = 0;
let pendingEditableField: HTMLElement | null = null;
let lastInlineScrolledField: HTMLElement | null = null;
let lastInlineEffectiveVisible = 0;
let baseWidth = 0;
let baseHeight = 0;
let hadKeyboard = false;
let keyboardVisible = false;
let checkFixedRootShift = false;
let lastTop = 0;
let lastBackdropOffset = 0;
let lastBackdropHeight = 0;
let lastKeyboardInset = 0;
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
		app.style.removeProperty('--pakki-keyboard-inset');
	}
	if (lastTrackedApp && lastTrackedApp !== app) {
		lastTrackedApp.style.removeProperty('--pakki-backdrop-offset');
		lastTrackedApp.style.removeProperty('--pakki-backdrop-height');
		lastTrackedApp.style.removeProperty('--pakki-keyboard-inset');
	}
	lastTrackedApp = null;
	lastBackdropOffset = 0;
	lastBackdropHeight = 0;
	lastKeyboardInset = 0;
	lastInlineScrolledField = null;
	lastInlineEffectiveVisible = 0;
}

function findInlineScrollContainer(field: HTMLElement, app: HTMLElement): HTMLElement | null {
	let cur: HTMLElement | null = field.parentElement;
	while (cur && cur !== app && app.contains(cur)) {
		if (cur.dataset.pakkiShell === 'true') {
			return cur;
		}
		const overflowY = window.getComputedStyle?.(cur)?.overflowY;
		if ((overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') && cur.scrollHeight > cur.clientHeight + 1) {
			return cur;
		}
		cur = cur.parentElement;
	}
	return app.querySelector<HTMLElement>('[data-pakki-shell="true"]')
		?? app.querySelector<HTMLElement>('[data-pakki-chromeless="true"]');
}

function ensureInlineFieldAboveKeyboard(
	field: HTMLElement,
	app: HTMLElement,
	effectiveVisibleHeight: number,
): void {
	if (!field.isConnected || effectiveVisibleHeight <= 0) return;
	if (field.closest('[role="dialog"][aria-modal="true"], ._pageScrollableReversed')) return;
	const appRect = app.getBoundingClientRect();
	const fieldRect = field.getBoundingClientRect();
	if (fieldRect.height <= 0) return;
	const fieldTopInApp = fieldRect.top - appRect.top;
	const fieldBottomInApp = fieldRect.bottom - appRect.top;
	const safeBottom = effectiveVisibleHeight - 16;
	if (fieldBottomInApp <= safeBottom) return;
	const scroller = findInlineScrollContainer(field, app);
	if (!scroller) return;
	const maxWithoutClippingHeader = Math.max(0, fieldTopInApp - INLINE_SAFE_TOP_PX);
	const delta = Math.min(fieldBottomInApp - safeBottom, maxWithoutClippingHeader);
	if (delta > 1) {
		scroller.scrollTop += Math.ceil(delta);
	}
}

function resolveActiveInlineField(app: HTMLElement, now: number): HTMLElement | null {
	const active = window.document?.activeElement;
	if (isUsableEditableField(active, app)) {
		return active;
	}
	if (now < anticipatedKeyboardUntil && pendingEditableField?.isConnected && isUsableEditableField(pendingEditableField, app)) {
		return pendingEditableField;
	}
	return null;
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
		boundVisualViewport?.removeEventListener('resize', flushSharedViewportMeasure);
		boundVisualViewport?.removeEventListener('scroll', flushSharedViewportScroll);
		window.removeEventListener('resize', flushSharedViewportMeasure);
		window.removeEventListener('scroll', flushSharedViewportScroll);
		globalListenersBound = false;
		boundVisualViewport = null;
	}
	removeSettleProbe();
	if (forceClearBackdrop) {
		clearBackdropProperties(typeof window !== 'undefined' ? window.document?.getElementById('misskey_app') : null);
	}
	watchUntil = 0;
	prePinUntil = 0;
	anticipatedKeyboardUntil = 0;
	pendingEditableField = null;
	baseWidth = 0;
	baseHeight = 0;
	hadKeyboard = false;
	keyboardVisible = false;
	checkFixedRootShift = false;
	lastTop = 0;
}

function pickReferenceRoot(needProbeFallback: boolean): { root: HTMLElement | null; initialTop: number | null } {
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
	if (needProbeFallback || lastBackdropOffset > 0 || lastBackdropHeight > 0 || lastKeyboardInset > 0) {
		return { root: ensureSettleProbe(), initialTop: null };
	}
	return { root: null, initialTop: null };
}

function measureSharedOverlayViewport(): void {
	if (sharedFrame != null && typeof window !== 'undefined') {
		window.cancelAnimationFrame(sharedFrame);
	}
	sharedFrame = undefined;
	if (typeof window === 'undefined') return;
	if (
		globalGuardCount === 0
		&& activeViewportLeases.size === 0
		&& lastBackdropOffset === 0
		&& lastBackdropHeight === 0
		&& lastKeyboardInset === 0
	) {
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

	const hasViewportOffsetHint = watching
		|| checkFixedRootShift
		|| lastTop !== 0
		|| lastBackdropOffset !== 0
		|| scrollY !== 0
		|| (vpOffsetTop ?? 0) !== 0
		|| (vpPageTop ?? 0) !== 0;

	const { root: refRoot, initialTop } = pickReferenceRoot(hasViewportOffsetHint);
	const needRootRead = initialTop != null || hasViewportOffsetHint;

	let rootTop = 0;
	let rootLeft = 0;
	if (initialTop != null) {
		rootTop = initialTop;
	} else if (needRootRead && refRoot) {
		const rect = refRoot.getBoundingClientRect();
		rootTop = rect.top;
		rootLeft = rect.left;
	} else if (!hasViewportOffsetHint && activeViewportLeases.size === 0) {
		removeSettleProbe();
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
		if (innerWidth !== baseWidth) {
			hadKeyboard = false;
			lastMeasuredKeyboardHeight = 0;
		}
		baseWidth = innerWidth;
		baseHeight = layoutHeight;
		prePinUntil = 0;
		anticipatedKeyboardUntil = 0;
	}

	const wasKeyboard = keyboardVisible;
	keyboardVisible = baseHeight - visibleHeight > 100;
	const keyboardToggled = keyboardVisible !== wasKeyboard;
	if (keyboardVisible) {
		hadKeyboard = true;
		anticipatedKeyboardUntil = 0;
		lastMeasuredKeyboardHeight = Math.max(120, Math.round(baseHeight - visibleHeight));
	}

	let anticipatedVisibleHeight = visibleHeight;
	if (!keyboardVisible && now < anticipatedKeyboardUntil && baseHeight > 0) {
		const estimatedKeyboard = lastMeasuredKeyboardHeight > 100
			? lastMeasuredKeyboardHeight
			: Math.round(Math.min(360, baseHeight * 0.42));
		anticipatedVisibleHeight = Math.min(visibleHeight, Math.max(180, baseHeight - estimatedKeyboard));
	}

	// Pin and counter-offset #misskey_app globally whenever any soft keyboard opens—inside portals OR inline pages—
	// so the global app frame never pans upward or collapses height.
	const backdrop = resolveBackdropApp();
	if (backdrop) {
		if (lastTrackedApp && lastTrackedApp !== backdrop) {
			clearBackdropProperties(lastTrackedApp);
		}
		lastTrackedApp = backdrop;
		const pinchZoomed = Boolean(viewport?.scale && Math.abs(viewport.scale - 1) > 0.01);
		const y = pinchZoomed ? 0 : Math.max(top, vpPageTop ?? 0, scrollY);
		const effectiveVisible = Math.min(visibleHeight, anticipatedVisibleHeight);
		const activeKeyboard = keyboardVisible || y > 0 || layoutHeight < baseHeight;
		if (activeKeyboard) {
			prePinUntil = 0;
		}
		const pinnedHeight = activeKeyboard || now < prePinUntil || now < anticipatedKeyboardUntil ? baseHeight : 0;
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

		const inlineField = resolveActiveInlineField(backdrop, now);
		const rawKeyboardInset = Math.max(0, Math.round(baseHeight - effectiveVisible));
		const nextKeyboardInset = inlineField && rawKeyboardInset > 80 ? rawKeyboardInset : 0;
		if (lastKeyboardInset !== nextKeyboardInset) {
			lastKeyboardInset = nextKeyboardInset;
			if (nextKeyboardInset > 0) backdrop.style.setProperty('--pakki-keyboard-inset', `${nextKeyboardInset}px`);
			else backdrop.style.removeProperty('--pakki-keyboard-inset');
		}
		if (inlineField && nextKeyboardInset > 0) {
			const shouldEnsureInlineVisible = keyboardToggled
				|| inlineField !== lastInlineScrolledField
				|| effectiveVisible < lastInlineEffectiveVisible - 4;
			if (shouldEnsureInlineVisible) {
				lastInlineScrolledField = inlineField;
				lastInlineEffectiveVisible = effectiveVisible;
				ensureInlineFieldAboveKeyboard(inlineField, backdrop, effectiveVisible);
			}
		} else {
			lastInlineScrolledField = null;
			lastInlineEffectiveVisible = 0;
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
		anticipatedVisibleHeight,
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

	if (globalGuardCount === 0 && activeViewportLeases.size === 0) {
		if (!backdrop?.isConnected || (lastBackdropOffset === 0 && lastBackdropHeight === 0 && lastKeyboardInset === 0)) {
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

function flushSharedViewportMeasure(): void {
	if (typeof window === 'undefined') return;
	if (sharedFrame != null) {
		window.cancelAnimationFrame(sharedFrame);
		sharedFrame = undefined;
	}
	measureSharedOverlayViewport();
}

function flushSharedViewportScroll(): void {
	checkFixedRootShift = true;
	flushSharedViewportMeasure();
}

function ensureGlobalViewportListeners(): void {
	if (globalListenersBound || typeof window === 'undefined') return;
	globalListenersBound = true;
	boundVisualViewport = window.visualViewport ?? null;
	boundVisualViewport?.addEventListener('resize', flushSharedViewportMeasure);
	boundVisualViewport?.addEventListener('scroll', flushSharedViewportScroll);
	window.addEventListener('resize', flushSharedViewportMeasure);
	window.addEventListener('scroll', flushSharedViewportScroll);
}

export function notifyPakkiOverlayInputTransition(
	field?: HTMLElement | null,
	options?: { anticipateKeyboard?: boolean },
): void {
	if (typeof window === 'undefined') return;
	const now = window.performance.now();
	const deadline = now + KEYBOARD_MOTION_MS;
	watchUntil = Math.max(watchUntil, deadline);
	if (field) {
		pendingEditableField = field;
	}
	const shouldPrePin = Boolean(field) && (activeViewportLeases.size > 0 || window.navigator.maxTouchPoints > 0);
	if (!keyboardVisible && shouldPrePin) {
		prePinUntil = Math.max(prePinUntil, deadline);
	}
	if (!keyboardVisible && field && options?.anticipateKeyboard) {
		anticipatedKeyboardUntil = Math.max(anticipatedKeyboardUntil, now + ANTICIPATED_KEYBOARD_MS);
	}
	checkFixedRootShift = true;
	// Pre-pin #misskey_app height before Frame 0 of the mobile keyboard resize so layout-shrinking
	// viewports never collapse #misskey_app for one frame before restoring it.
	if (!keyboardVisible && shouldPrePin && baseHeight > 0) {
		const backdrop = resolveBackdropApp();
		if (backdrop && lastBackdropHeight !== baseHeight) {
			lastTrackedApp = backdrop;
			lastBackdropHeight = baseHeight;
			backdrop.style.setProperty('--pakki-backdrop-height', `${baseHeight}px`);
		}
	}
	scheduleSharedViewportMeasure();
}

export function installPakkiGlobalViewportGuard(): () => void {
	if (typeof window === 'undefined' || !window.document) return () => {};
	if (settleTimeout != null) {
		window.clearTimeout(settleTimeout);
		settleTimeout = undefined;
	}
	globalGuardCount += 1;
	if (baseWidth === 0 && baseHeight === 0) {
		baseWidth = window.innerWidth;
		baseHeight = window.innerHeight;
	}
	if (!unbindGlobalSurfaceGuard && window.document.documentElement) {
		unbindGlobalSurfaceGuard = bindEditableSurfaceGuard(window.document.documentElement);
	}
	ensureGlobalViewportListeners();
	flushSharedViewportMeasure();

	let released = false;
	return () => {
		if (released) return;
		released = true;
		globalGuardCount = Math.max(0, globalGuardCount - 1);
		if (globalGuardCount > 0) return;
		unbindGlobalSurfaceGuard?.();
		unbindGlobalSurfaceGuard = undefined;
		if (activeViewportLeases.size === 0) {
			teardownGlobalViewportTracking(true);
		}
	};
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

	if (root && !unbindGlobalSurfaceGuard) {
		lease.unbindRoot = bindEditableSurfaceGuard(root);
	}

	activeViewportLeases.add(lease);
	ensureGlobalViewportListeners();
	flushSharedViewportMeasure();

	let released = false;
	return () => {
		if (released) return;
		released = true;
		lease.unbindRoot?.();
		lease.unbindRoot = undefined;
		activeViewportLeases.delete(lease);

		if (activeViewportLeases.size > 0 || globalGuardCount > 0) {
			checkFixedRootShift = true;
			flushSharedViewportMeasure();
			return;
		}

		// Re-sample once immediately; if a soft keyboard pan/height pin is still mid-retraction,
		// keep tracking #misskey_app smoothly down to 0 instead of snapping the page mid-keyboard-close.
		if (!keyboardVisible) {
			prePinUntil = 0;
			anticipatedKeyboardUntil = 0;
		}
		checkFixedRootShift = true;
		flushSharedViewportMeasure();
		if (lastBackdropOffset > 0 || lastBackdropHeight > 0 || lastKeyboardInset > 0) {
			watchUntil = Math.max(watchUntil, window.performance.now() + KEYBOARD_MOTION_MS);
			scheduleSharedViewportMeasure();
			if (settleTimeout == null) {
				settleTimeout = window.setTimeout(() => {
					settleTimeout = undefined;
					if (activeViewportLeases.size === 0 && globalGuardCount === 0) {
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
	unbindGlobalSurfaceGuard?.();
	unbindGlobalSurfaceGuard = undefined;
	globalGuardCount = 0;
	lastMeasuredKeyboardHeight = 0;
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
	let surfaceKeyboardVisible = false;
	let pendingKeyboardTransition = false;
	let activeLiftMs = -1;
	let lastVisibleHeight = 0;

	const applyComposeMetrics = (metrics: PakkiOverlayViewportMetrics) => {
		if (isFrozen?.()) return;
		const { now, watching, top, visibleHeight, reset } = metrics;
		const wasKeyboard = surfaceKeyboardVisible;
		surfaceKeyboardVisible = metrics.keyboardVisible;
		const keyboardToggled = surfaceKeyboardVisible !== wasKeyboard;
		if (keyboardToggled) pendingKeyboardTransition = true;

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

	if (button) surface.style.setProperty('--pakki-compose-rest', `${rest}px`);
	const releaseViewport = acquirePakkiOverlayViewport(root ?? surface, {
		initialRootTop: initialMetrics?.rootTop,
		onViewport: applyComposeMetrics,
	});
	return () => {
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
