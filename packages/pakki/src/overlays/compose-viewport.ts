/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

const EDGE_GAP = 12;

export function followComposeViewport(surface: HTMLElement, button: HTMLElement, animated: boolean): () => void {
	const viewport = window.visualViewport;
	let width = window.innerWidth;
	let height = window.innerHeight;
	let rest = button.getBoundingClientRect().bottom;
	let edge: number | undefined;
	let limit = -1;
	let frame: number | undefined;

	const measure = () => {
		frame = undefined;
		const layoutHeight = window.innerHeight;
		if (window.innerWidth !== width || layoutHeight > height) {
			width = window.innerWidth;
			height = layoutHeight;
			rest = button.getBoundingClientRect().bottom;
			surface.style.setProperty('--pakki-compose-rest', `${rest}px`);
		}

		// The keyboard can shrink either viewport. Both edges are in layout coordinates.
		const top = Math.max(0, viewport?.offsetTop ?? 0);
		const bottom = Math.min(layoutHeight, top + (viewport?.height ?? layoutHeight));
		const nextEdge = Math.round(Math.min(rest, bottom - EDGE_GAP));
		const nextLimit = Math.max(0, Math.floor(nextEdge - top - EDGE_GAP));
		if (nextLimit !== limit) {
			limit = nextLimit;
			surface.style.setProperty('--pakki-compose-limit', `${limit}px`);
		}
		if (nextEdge === edge) return;
		// A single delayed resize needs easing. Continuous updates already follow the keyboard.
		const smooth = animated && edge != null && Math.abs(nextEdge - edge) > 64;
		edge = nextEdge;
		surface.style.setProperty('--pakki-lift-time', smooth ? '180ms' : '0ms');
		surface.style.setProperty('--pakki-compose-edge', `${edge}px`);
	};
	const schedule = () => {
		if (frame == null) frame = window.requestAnimationFrame(measure);
	};

	surface.style.setProperty('--pakki-compose-rest', `${rest}px`);
	measure();
	viewport?.addEventListener('resize', schedule);
	viewport?.addEventListener('scroll', schedule);
	window.addEventListener('resize', schedule);
	return () => {
		viewport?.removeEventListener('resize', schedule);
		viewport?.removeEventListener('scroll', schedule);
		window.removeEventListener('resize', schedule);
		if (frame != null) window.cancelAnimationFrame(frame);
	};
}
