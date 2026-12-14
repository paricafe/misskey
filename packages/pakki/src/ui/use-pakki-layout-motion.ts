/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useLayoutEffect, useRef } from 'react';
import { PAKKI_EASING, shouldAnimatePakki, subscribePakkiWheel } from '../core/pakki-motion.js';
import type { RefObject } from 'react';

type Layout = {
	root: HTMLElement;
	main: HTMLElement | null;
	mode: string;
	width: number;
	inset: number;
	navLeft: number;
	navWidth: number;
	rightWidth: number;
	feedTop: number;
};

const easing = PAKKI_EASING.move;
const limit = (value: number, max: number) => Math.max(-max, Math.min(max, value));

function measure(root: HTMLElement, mode: string, width: number, split: boolean): Layout {
	const main = root.querySelector<HTMLElement>(split ? '[data-pakki-split-content]' : 'main');
	const nav = main?.previousElementSibling;
	const side = split ? null : main?.nextElementSibling;
	const feed = !split && main?.querySelector('[data-pakki-topbar]')
		? main.querySelector<HTMLElement>('[data-pakki-react-route]') : null;
	return {
		root, main, mode, width,
		inset: main?.offsetLeft ?? 0,
		navLeft: nav instanceof HTMLElement ? nav.offsetLeft : 0,
		navWidth: nav?.clientWidth ?? 0,
		rightWidth: side?.hasAttribute('aria-hidden') ? 0 : side?.clientWidth ?? 0,
		feedTop: feed?.offsetTop ?? 0,
	};
}

function transition(previous: Layout, next: Layout, split: boolean, animations: Set<Animation>) {
	const { root, main, width } = next;
	const play = (el: Element | null | undefined, from: Keyframe, duration = 280, to: Keyframe = { translate: '0 0', opacity: 1 }) => {
		if (!el?.animate) return;
		const animation = el.animate([from, to], { duration, easing });
		animations.add(animation);
		animation.onfinish = animation.oncancel = () => animations.delete(animation);
	};
	const resize = previous.mode === next.mode;
	const ratio = width / previous.width;
	// Match the reading edge without scaling text or changing the virtual list's measurements.
	if (main && previous.main === main) {
		const x = limit(previous.inset * ratio - next.inset, Math.min(192, width / 3));
		if (Math.abs(x) >= 1) play(main, { translate: `${x}px 0`, opacity: 1 }, 300);
		else if (resize) play(main, { translate: `${limit((previous.width - width) * .05, 18)}px 0`, opacity: .88 });
	} else {
		play(main, { translate: '22px 0', opacity: .5 });
	}

	const nav = main?.previousElementSibling;
	if (nav && !resize) {
		const x = previous.navWidth ? limit(previous.navLeft * ratio - next.navLeft, 180) : -next.navWidth;
		const crop = previous.navWidth ? Math.max(0, next.navWidth - previous.navWidth) : 0;
		play(nav, { translate: `${x}px 0`, opacity: previous.navWidth ? .78 : 0, clipPath: `inset(0 ${crop}px 0 0)` },
			300, { translate: '0 0', opacity: 1, clipPath: 'inset(0)' });
	}
	if (split) return;

	const side = main?.nextElementSibling;
	if (next.rightWidth && !previous.rightWidth) {
		play(side, { translate: '28px 0', opacity: 0 }, 300);
	} else if (previous.rightWidth && !next.rightWidth) {
		// The hidden rail stays inert while its last visible width slides out.
		const size = { width: `${previous.rightWidth}px`, height: '100%', left: 'auto', right: '0px' };
		play(side, { ...size, opacity: .8, translate: '0 0' }, 165, { ...size, opacity: 0, translate: '32px 0' });
	}
	const dock = root.querySelector('[data-pakki-mobile-dock]');
	if (dock) {
		play(dock, { translate: resize ? '0 8px' : '0 24px', opacity: resize ? .72 : .25 }, 300);
		play(root.querySelector('[data-pakki-mobile-fab]'), { translate: '0 14px', opacity: .25 });
		if (!resize) play(main?.querySelector('[data-pakki-topbar] [data-pakki-drawer-trigger]'), { translate: '-10px 0', opacity: 0 });
	}
	if (!resize && main && previous.feedTop && next.feedTop && previous.feedTop !== next.feedTop &&
		root.querySelector('[data-pakki-shell]')?.scrollTop === 0) {
		const y = limit(previous.feedTop - next.feedTop, 96);
		// Move the clipping boundary with the cards, above the timeline swiper.
		play(main.querySelector('[data-pakki-react-route]'), { translate: `0 ${y}px`, opacity: 1 }, 300);
		play(main.querySelector('[data-pakki-composer-expanded]'), { translate: `0 ${y}px`, opacity: 0 }, 300);
	}
}

export function usePakkiLayoutMotion(rootRef: RefObject<HTMLElement | null>, mode: string, enabled: boolean): void {
	const state = useRef<Layout | null>(null);

	useLayoutEffect(() => {
		const root = rootRef.current;
		if (!root || !enabled || !shouldAnimatePakki()) {
			state.current = null;
			return;
		}
		const split = root.hasAttribute('data-pakki-split-layout');
		const running = new Set<Animation>();
		const stop = () => {
			for (const animation of running) animation.cancel();
			running.clear();
		};
		const update = () => {
			const width = root.clientWidth;
			const previous = state.current;
			if (!width || (previous?.root === root && previous.width === width && previous.mode === mode)) return;
			const next = measure(root, mode, width, split);
			state.current = next;
			if (previous?.root !== root || !shouldAnimatePakki()) return;
			// Normal window drags already track the pointer. Only animate discontinuous changes.
			if (previous.mode === mode && (split || Math.abs(width - previous.width) < previous.width / 4)) return;
			stop();
			transition(previous, next, split, running);
		};
		update();
		const observer = !split && typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
		observer?.observe(root);
		root.addEventListener('pointerdown', stop, true);
		const unsubscribeWheel = subscribePakkiWheel(event => {
			if (running.size && event.target instanceof Node && root.contains(event.target)) stop();
		});
		return () => {
			observer?.disconnect();
			root.removeEventListener('pointerdown', stop, true);
			unsubscribeWheel();
			// A quick reversal should start at the visible position, not the old destination.
			const last = state.current;
			if (running.size && last?.main?.isConnected) {
				const nav = last.main.previousElementSibling;
				const feed = last.main.querySelector('[data-pakki-react-route]');
				last.inset += parseFloat(getComputedStyle(last.main).translate) || 0;
				if (nav) last.navLeft += parseFloat(getComputedStyle(nav).translate) || 0;
				if (feed && last.feedTop) last.feedTop += parseFloat(getComputedStyle(feed).translate.split(' ')[1]) || 0;
			}
			stop();
		};
	}, [rootRef, mode, enabled]);
}
