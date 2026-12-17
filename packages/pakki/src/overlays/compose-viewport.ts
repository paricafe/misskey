/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

const EDGE_GAP = 12;
const LIFT_MS = 260;
const KEYBOARD_MOTION_MS = 500;

function findEditableField(target: EventTarget | null, boundary: HTMLElement): HTMLElement | null {
	if (!(target instanceof Element)) return null;
	const field = target.closest<HTMLElement>('textarea, input:not([type]), input[type="text"], [contenteditable]');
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
	const viewport = window.visualViewport;
	const root = surface.closest<HTMLElement>('[data-pakki-modal-type]');
	const app = window.document.getElementById('misskey_app');
	const backdrop = app && !app.contains(surface) ? app : null;
	let width = window.innerWidth;
	let height = window.innerHeight;
	let rest = (initialMetrics?.buttonRect ?? button?.getBoundingClientRect())?.bottom ?? 0;
	let initialRootTop = initialMetrics?.rootTop;
	let dock: number | undefined;
	let edge: number | undefined;
	let pan = 0;
	let limit = -1;
	let liftUntil = 0;
	let frame: number | undefined;
	let watchUntil = 0;
	let hadKeyboard = false;
	let keyboardVisible = false;
	let lastOffset = 0;
	let lastHeight = 0;
	let lastVisibleHeight = 0;

	const measure = () => {
		frame = undefined;
		if (isFrozen?.()) return;
		const now = window.performance.now();
		const watching = now < watchUntil;
		if (watching) frame = window.requestAnimationFrame(measure);
		const innerWidth = window.innerWidth;
		const layoutHeight = window.innerHeight;
		const vpHeight = viewport?.height;
		const vpOffsetTop = viewport?.offsetTop;
		const vpPageTop = viewport?.pageTop;
		const scrollY = window.scrollY;
		const rootTop = initialRootTop != null ? initialRootTop : (root ? root.getBoundingClientRect().top : 0);
		initialRootTop = null;
		const shift = root ? -rootTop : 0;
		const top = Math.max(0, vpOffsetTop ?? 0, shift);
		const visibleHeight = Math.min(layoutHeight, vpHeight ?? layoutHeight);
		const reset = innerWidth !== width || layoutHeight > height;
		if (reset) {
			if (innerWidth !== width) hadKeyboard = false;
			width = innerWidth;
			height = layoutHeight;
		}
		const wasKeyboard = keyboardVisible;
		keyboardVisible = height - visibleHeight > 100;
		const keyboardToggled = keyboardVisible !== wasKeyboard;
		if (keyboardVisible) hadKeyboard = true;
		// WebKit can pan the whole document to expose a refocused editable. Offset only the inert app.
		if (backdrop) {
			const y = viewport?.scale && viewport.scale !== 1 ? 0 : Math.max(top, vpPageTop ?? 0, scrollY);
			const pinnedHeight = y > 0 || layoutHeight < height ? height : 0;
			if (lastOffset !== y) {
				lastOffset = y;
				if (y > 0) backdrop.style.setProperty('--pakki-backdrop-offset', `0 ${y}px`);
				else backdrop.style.removeProperty('--pakki-backdrop-offset');
			}
			if (lastHeight !== pinnedHeight) {
				lastHeight = pinnedHeight;
				if (pinnedHeight) backdrop.style.setProperty('--pakki-backdrop-height', `${pinnedHeight}px`);
				else backdrop.style.removeProperty('--pakki-backdrop-height');
			}
		}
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
					liftMs = Math.max(16, Math.round(liftUntil - now));
				} else if (delta > 64 && (!panned || keyboardToggled)) {
					liftMs = LIFT_MS;
					liftUntil = now + LIFT_MS;
				}
			} else {
				liftUntil = 0;
			}
			dock = nextDock;
			surface.style.setProperty('--pakki-lift-time', `${liftMs}ms`);
			surface.style.setProperty('--pakki-compose-dock', `${dock}px`);
		} else if (now >= liftUntil && nextEdge !== edge) {
			surface.style.setProperty('--pakki-lift-time', '0ms');
		}
		if (nextEdge === edge) return;
		edge = nextEdge;
		surface.style.setProperty('--pakki-compose-edge', `${edge}px`);
	};
	const schedule = () => {
		if (isFrozen?.()) return;
		if (frame == null) frame = window.requestAnimationFrame(measure);
	};
	const onEdit = (event: Event) => {
		if (isFrozen?.()) return;
		const field = findEditableField(event.target, surface);
		if (!field) return;
		// Start before the delayed resize/scroll events, including taps on an already focused editor.
		watchUntil = window.performance.now() + KEYBOARD_MOTION_MS;
		schedule();
		if (event.type === 'mousedown' && hadKeyboard && !keyboardVisible && !event.defaultPrevented
			&& (event as MouseEvent).button === 0 && field !== window.document.activeElement) {
			field.focus({ preventScroll: true });
		}
	};

	const touchWebKit = window.CSS?.supports?.('-webkit-touch-callout', 'none') && window.navigator.maxTouchPoints > 0;
	// Intercept first tap on a bottom-docked composer as well so iOS WebKit does not violently pan the page before keyboard lift.
	const unbindReopen = touchWebKit
		? bindKeyboardReopen(surface, () => (Boolean(button) || hadKeyboard) && !keyboardVisible)
		: undefined;
	if (button) surface.style.setProperty('--pakki-compose-rest', `${rest}px`);
	measure();
	viewport?.addEventListener('resize', schedule);
	viewport?.addEventListener('scroll', schedule);
	window.addEventListener('resize', schedule);
	window.addEventListener('scroll', schedule);
	surface.addEventListener('focusin', onEdit);
	surface.addEventListener('focusout', onEdit);
	surface.addEventListener('pointerdown', onEdit, true);
	surface.addEventListener('mousedown', onEdit);
	return () => {
		unbindReopen?.();
		viewport?.removeEventListener('resize', schedule);
		viewport?.removeEventListener('scroll', schedule);
		window.removeEventListener('resize', schedule);
		window.removeEventListener('scroll', schedule);
		surface.removeEventListener('focusin', onEdit);
		surface.removeEventListener('focusout', onEdit);
		surface.removeEventListener('pointerdown', onEdit, true);
		surface.removeEventListener('mousedown', onEdit);
		if (frame != null) window.cancelAnimationFrame(frame);
		backdrop?.style.removeProperty('--pakki-backdrop-offset');
		backdrop?.style.removeProperty('--pakki-backdrop-height');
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
