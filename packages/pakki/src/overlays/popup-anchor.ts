/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { isPakkiMobile } from '../core/viewport.js';
import type { PakkiRect } from './overlay-position.js';

const savedRects = new WeakMap<HTMLElement, PakkiRect>();
let recentAction: { rect: PakkiRect; time: number } | null = null;

export function rememberPakkiAnchor(element: HTMLElement): HTMLElement {
	const rect = element.getBoundingClientRect();
	if (rect.width && rect.height) savedRects.set(element, rect);
	return element;
}

// A menu row can unmount before its action opens a window, e.g. attachment → Drive.
export function trackPakkiPopupActions() {
	const capture = (event: MouseEvent) => {
		recentAction = null;
		if (!isPakkiMobile() || !(event.target instanceof Element)) return;
		const target = event.target.closest<HTMLElement>('button, a, [role="button"], [role^="menuitem"], [tabindex]');
		let rect: PakkiRect | undefined;
		if (target instanceof HTMLElement) {
			rememberPakkiAnchor(target);
			rect = savedRects.get(target);
		}
		if ((!rect || rect.height > 88) && (event.clientX || event.clientY)) {
			rect = { left: event.clientX - 12, top: event.clientY - 12, width: 24, height: 24 };
		}
		if (rect) recentAction = { rect, time: performance.now() };
	};
	window.document.addEventListener('click', capture, true);
	window.document.addEventListener('contextmenu', capture, true);
	return () => {
		window.document.removeEventListener('click', capture, true);
		window.document.removeEventListener('contextmenu', capture, true);
		recentAction = null;
	};
}

export function getPakkiPopupOrigin(anchor: HTMLElement | null): PakkiRect | undefined {
	if (anchor) return savedRects.get(anchor);
	if (recentAction && performance.now() - recentAction.time < 1000) return recentAction.rect;
	return undefined;
}

export function getPakkiPopupViewport(): PakkiRect {
	const viewport = window.visualViewport;
	const root = window.getComputedStyle(window.document.documentElement);
	const inset = (side: string) => parseFloat(root.getPropertyValue(`--pakki-viewport-${side}`)) || 0;
	const left = Math.max(0, viewport?.offsetLeft ?? 0);
	const top = Math.max(0, viewport?.offsetTop ?? 0);
	const right = Math.min(window.innerWidth, left + (viewport?.width || window.innerWidth));
	const bottom = Math.min(window.innerHeight, top + (viewport?.height || window.innerHeight));
	const x = Math.max(left, inset('left'));
	const y = Math.max(top, inset('top'));
	return {
		left: x,
		top: y,
		width: Math.max(0, Math.min(right, window.innerWidth - inset('right')) - x),
		height: Math.max(0, Math.min(bottom, window.innerHeight - inset('bottom')) - y),
	};
}

// The outer panel can move without changing size, after both layers received the same viewport event.
export function followPakkiPopupAnchor(anchor: HTMLElement | null, align: () => void) {
	const parent = anchor?.closest('[data-pakki-modal-type]')?.lastElementChild;
	const observer = parent ? new MutationObserver(align) : null;
	if (parent) observer?.observe(parent, { attributes: true, attributeFilter: ['style'] });
	const follow = (event: Event) => {
		if (anchor && (!(event.target instanceof Node) || event.target.contains(anchor))) align();
	};
	window.addEventListener('scroll', follow, true);
	window.addEventListener('transitionend', follow, true);
	window.addEventListener('resize', align);
	window.visualViewport?.addEventListener('resize', align);
	window.visualViewport?.addEventListener('scroll', align);
	return () => {
		observer?.disconnect();
		window.removeEventListener('scroll', follow, true);
		window.removeEventListener('transitionend', follow, true);
		window.removeEventListener('resize', align);
		window.visualViewport?.removeEventListener('resize', align);
		window.visualViewport?.removeEventListener('scroll', align);
	};
}
