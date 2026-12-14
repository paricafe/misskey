/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

const EDGE_GAP = 12;
const KEYBOARD_MOTION_MS = 500;

export function followComposeViewport(surface: HTMLElement, button: HTMLElement | null, animated: boolean): () => void {
	const viewport = window.visualViewport;
	const root = surface.closest('[data-pakki-modal-type]');
	const app = window.document.getElementById('misskey_app');
	const backdrop = app && !app.contains(surface) ? app : null;
	let width = window.innerWidth;
	let height = window.innerHeight;
	let rest = button?.getBoundingClientRect().bottom ?? 0;
	let edge: number | undefined;
	let pan = 0;
	let limit = -1;
	let frame: number | undefined;
	let watchUntil = 0;
	let hadKeyboard = false;
	let keyboardVisible = false;
	let lastOffset = 0;
	let lastHeight = 0;
	let lastVisibleHeight = 0;

	const measure = () => {
		frame = undefined;
		const watching = window.performance.now() < watchUntil;
		if (watching) frame = window.requestAnimationFrame(measure);
		const layoutHeight = window.innerHeight;
		// On refocus WebKit may move the fixed root before offsetTop updates,
		// while both innerHeight and visualViewport.height already exclude the keyboard.
		const shift = root && (watching || window.scrollY > 0) ? -root.getBoundingClientRect().top : 0;
		const top = Math.max(0, viewport?.offsetTop ?? 0, shift);
		const visibleHeight = Math.min(layoutHeight, viewport?.height ?? layoutHeight);
		const reset = window.innerWidth !== width || layoutHeight > height;
		if (reset) {
			width = window.innerWidth;
			height = layoutHeight;
			hadKeyboard = false;
		}
		keyboardVisible = height - visibleHeight > 100;
		if (keyboardVisible) hadKeyboard = true;
		// WebKit can pan the whole document to expose a refocused editable. Offset only the inert app.
		if (backdrop) {
			const y = viewport?.scale && viewport.scale !== 1 ? 0 : Math.max(top, viewport?.pageTop ?? 0, window.scrollY);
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
		surface.style.setProperty('--pakki-compose-top', `${top}px`);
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

		const nextEdge = Math.round(top + Math.min(rest, visibleHeight - EDGE_GAP));
		const nextLimit = Math.max(0, Math.floor(nextEdge - top - EDGE_GAP));
		if (nextLimit !== limit) {
			limit = nextLimit;
			surface.style.setProperty('--pakki-compose-limit', `${limit}px`);
		}
		// Offset corrections must land on the same frame as the pan.
		const smooth = animated && !surface.hasAttribute('data-pakki-fullscreen') && edge != null && pan === top && Math.abs(nextEdge - edge) > 64;
		pan = top;
		if (nextEdge === edge) return;
		edge = nextEdge;
		surface.style.setProperty('--pakki-lift-time', smooth ? '180ms' : '0ms');
		surface.style.setProperty('--pakki-compose-edge', `${edge}px`);
	};
	const schedule = () => {
		if (frame == null) frame = window.requestAnimationFrame(measure);
	};
	const onEdit = (event: Event) => {
		const target = event.target;
		if (!(target instanceof Element)) return;
		const field = target.closest<HTMLElement>('textarea, input:not([type]), input[type="text"], [contenteditable]');
		if (!field || field.matches(':disabled, [readonly], [contenteditable="false"]')) return;
		// Start before the delayed resize/scroll events, including taps on an already focused editor.
		watchUntil = window.performance.now() + KEYBOARD_MOTION_MS;
		schedule();
		if (event.type === 'mousedown' && hadKeyboard && !keyboardVisible && !event.defaultPrevented
			&& (event as MouseEvent).button === 0 && field !== window.document.activeElement) {
			field.focus({ preventScroll: true });
		}
	};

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
		surface.style.removeProperty('--pakki-compose-top');
		surface.style.removeProperty('--pakki-compose-height');
		if (!button) {
			surface.style.translate = '';
			surface.style.maxHeight = '';
			surface.style.overflowY = '';
		}
	};
}
