/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

const EDGE_GAP = 12;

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
	let settleTimer: number | undefined;

	const measure = () => {
		frame = undefined;
		const layoutHeight = window.innerHeight;
		// On refocus WebKit may move the fixed root before offsetTop updates,
		// while both innerHeight and visualViewport.height already exclude the keyboard.
		const shift = root && window.scrollY > 0 ? -root.getBoundingClientRect().top : 0;
		const top = Math.max(0, viewport?.offsetTop ?? 0, shift);
		const visibleHeight = Math.min(layoutHeight, viewport?.height ?? layoutHeight);
		const reset = window.innerWidth !== width || layoutHeight > height;
		if (reset) {
			width = window.innerWidth;
			height = layoutHeight;
		}
		// WebKit can pan the whole document to expose a refocused editable. Offset only the inert app.
		if (backdrop) {
			const y = viewport?.scale && viewport.scale !== 1 ? 0 : Math.max(top, viewport?.pageTop ?? 0, window.scrollY);
			// Leave inherited variables unset until the keyboard actually moves the page.
			if (y > 0) backdrop.style.setProperty('--pakki-backdrop-offset', `0 ${y}px`);
			else backdrop.style.removeProperty('--pakki-backdrop-offset');
			if (y > 0 || layoutHeight < height) backdrop.style.setProperty('--pakki-backdrop-height', `${height}px`);
			else backdrop.style.removeProperty('--pakki-backdrop-height');
		}
		surface.style.setProperty('--pakki-compose-top', `${top}px`);
		surface.style.setProperty('--pakki-compose-height', `${visibleHeight}px`);
		if (!button) {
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
	const onEdit = () => {
		schedule();
		window.clearTimeout(settleTimer);
		settleTimer = window.setTimeout(schedule, 350);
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
	return () => {
		viewport?.removeEventListener('resize', schedule);
		viewport?.removeEventListener('scroll', schedule);
		window.removeEventListener('resize', schedule);
		window.removeEventListener('scroll', schedule);
		surface.removeEventListener('focusin', onEdit);
		surface.removeEventListener('focusout', onEdit);
		surface.removeEventListener('pointerdown', onEdit, true);
		window.clearTimeout(settleTimer);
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
