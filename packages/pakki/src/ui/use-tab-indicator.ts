/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useLayoutEffect, useRef } from 'react';
import { shouldAnimatePakki } from '../core/pakki-motion.js';
import type { PakkiTabDeckKind } from './PakkiTabDeck.js';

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
	const follow = (ev: Event) => {
		const progress = (ev as CustomEvent<number>).detail;
		const current = buttons[selected];
		const next = tabs[index + Math.sign(progress)];
		const adjacent = next && buttons[next.key];
		if (!progress || !current || !adjacent) return reset();
		if (segment?.target !== next.key) {
			const left = current.offsetLeft;
			const width = current.offsetWidth;
			segment = { target: next.key, left, width, dx: adjacent.offsetLeft - left, dw: adjacent.offsetWidth - width };
			indicator.setAttribute('data-panning', '');
		}
		const t = Math.min(1, Math.abs(progress));
		const left = segment.left + segment.dx * t;
		const size = segment.width + segment.dw * t;
		indicator.style.setProperty('--pan-left', left + 'px');
		indicator.style.setProperty('--pan-width', size + 'px');
	};
	root.addEventListener(event, follow);
	return () => {
		root.removeEventListener(event, follow);
		reset();
	};
}
