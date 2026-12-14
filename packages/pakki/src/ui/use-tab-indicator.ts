/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useLayoutEffect, useRef } from 'react';
import { shouldAnimatePakki } from '../core/pakki-motion.js';
import type { PakkiTabDeckKind } from './PakkiTabDeck.js';

export const TAB_SETTLE_MS = 360;
export const TAB_SETTLE_MOTION = `${TAB_SETTLE_MS}ms cubic-bezier(.24, .43, .25, 1)`;

export function revealTab(container: HTMLElement, button: HTMLElement, animate: boolean) {
	const start = (button.offsetParent === container ? 0 : button.parentElement?.offsetLeft ?? 0) + button.offsetLeft;
	const left = start - 4;
	const right = start + button.offsetWidth + 4 - container.clientWidth;
	const current = container.scrollLeft;
	const target = left < current ? left : right > current ? right : current;
	if (target === current) return;
	if (animate && shouldAnimatePakki() && container.scrollTo) {
		container.scrollTo({ left: target, behavior: 'smooth' });
	} else {
		container.scrollLeft = target;
	}
}

export function useTabIndicator(width: number, ready: boolean) {
	const element = useRef<HTMLDivElement | null>(null);
	const previous = useRef(0);
	const resizing = useRef<Animation | null>(null);

	useLayoutEffect(() => {
		const el = element.current;
		const from = previous.current;
		previous.current = width;
		if (from === width) return;
		const currentScale = el && resizing.current?.playState === 'running'
			? Number.parseFloat(window.getComputedStyle(el).scale) || 1
			: 1;
		resizing.current?.cancel();
		if (!el?.animate || !ready || !shouldAnimatePakki() || !width || !from) return;
		resizing.current = el.animate([
			{ scale: `${from * currentScale / width} 1` },
			{ scale: '1 1' },
		], { duration: 180, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
	}, [ready, width]);

	return element;
}

export function trackTabPan(
	root: HTMLElement,
	indicator: HTMLElement,
	kind: PakkiTabDeckKind,
	tabs: readonly { key: string }[],
	selected: string,
	buttons: Record<string, HTMLButtonElement | null>,
) {
	const event = `pakki:${kind}-pan`;
	const index = tabs.findIndex(tab => tab.key === selected);
	let segment: { target: string; left: number; width: number; dx: number; dw: number } | null = null;
	const reset = () => {
		segment = null;
		indicator.removeAttribute('data-panning');
		indicator.style.removeProperty('--pan-left');
		indicator.style.removeProperty('--pan-width');
	};
	const clearMotion = () => indicator.style.removeProperty('--pan-motion');
	const follow = (ev: Event) => {
		const progress = (ev as CustomEvent<number>).detail;
		if (!progress && ev.target instanceof HTMLElement) {
			if (ev.target.hasAttribute('data-dragging') && segment) {
				indicator.style.setProperty('--pan-left', segment.left + 'px');
				indicator.style.setProperty('--pan-width', segment.width + 'px');
				return;
			}
			indicator.style.setProperty('--pan-motion', ev.target.style.getPropertyValue('--pan-motion'));
		}
		const steps = Math.sign(progress) * Math.max(0, Math.ceil(Math.abs(progress)) - 1);
		const current = buttons[tabs[index + steps]?.key];
		const next = tabs[index + steps + Math.sign(progress)];
		const adjacent = next && buttons[next.key];
		if (!progress || !current || !adjacent) return reset();
		if (segment?.target !== next.key) {
			const left = current.offsetLeft;
			const width = current.offsetWidth;
			segment = { target: next.key, left, width, dx: adjacent.offsetLeft - left, dw: adjacent.offsetWidth - width };
			indicator.setAttribute('data-panning', '');
		}
		const t = Math.abs(progress - steps);
		const left = segment.left + segment.dx * t;
		const size = segment.width + segment.dw * t;
		indicator.style.setProperty('--pan-left', left + 'px');
		indicator.style.setProperty('--pan-width', size + 'px');
	};
	root.addEventListener(event, follow);
	indicator.addEventListener('transitionend', clearMotion);
	return () => {
		root.removeEventListener(event, follow);
		indicator.removeEventListener('transitionend', clearMotion);
		reset();
	};
}
