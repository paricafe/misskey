/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { shouldAnimatePakki } from '../../core/pakki-motion.js';
import { h } from '../../shell/h.js';
import { PakkiSwiper } from '../../ui/PakkiSwiper.js';
import { getPakkiScrollContainer } from '../../ui/shared-gesture-state.js';
import styles from './pakki-timeline.module.scss';
import type { PakkiTimelineSrc } from '../../core/types.js';
import type { PakkiSwiperProps } from '../../ui/PakkiSwiper.js';
import type { CSSProperties, ReactNode, TransitionEvent } from 'react';

export type TimelinePaneState = {
	active: boolean;
	visible: boolean;
	onReady: (key: string, ready: boolean) => void;
};

type Props = PakkiSwiperProps<PakkiTimelineSrc> & {
	selected: string;
	animation: boolean;
	renderPane: (key: string, state: TimelinePaneState) => ReactNode;
};

const MAX_FEEDS = 8;
const SETTLE_MS = 280;

export function PakkiTimelineDeck({ selected, animation, renderPane, ...swipe }: Props) {
	const root = useRef<HTMLDivElement>(null);
	const scrollTops = useRef(new Map<string, number>());
	const [ready, setReady] = useState<ReadonlySet<string>>(() => new Set());
	const [previous, setPrevious] = useState(selected);
	const [neighbor, setNeighbor] = useState<string | null>(null);
	const [dragging, setDragging] = useState<string | null>(null);
	const keys: string[] = swipe.tabs.map(tab => tab.key);
	const index = keys.indexOf(selected);
	const ordered = index < 0 ? [selected] : keys;
	const animate = animation && shouldAnimatePakki();
	const pending = !ready.has(selected) && ready.has(previous) && ordered.includes(previous);
	// Only reverse the current pair in flight. A third tab takes the next slide once the seam is offscreen.
	const queued = animate && neighbor != null && previous !== selected && neighbor !== selected && ordered.includes(previous);
	const shown = pending || queued ? previous : selected;
	const shownIndex = ordered.indexOf(shown);
	const changing = previous !== shown;

	const onReady = useCallback((key: string, loaded: boolean) => {
		setReady(prev => {
			if (prev.has(key) === loaded) return prev;
			const next = new Set(prev);
			if (loaded) next.add(key);
			else next.delete(key);
			return next;
		});
	}, []);

	const dragKey = useRef<string | null>(null);
	const onSwipeProgress = useCallback((dx: number, width: number) => {
		const el = root.current;
		if (!el) return;
		if (!dx || !animate || pending) {
			if (!el.hasAttribute('data-dragging')) return;
			el.dispatchEvent(new window.CustomEvent('pakki:timeline-pan', { bubbles: true, detail: 0 }));
			el.removeAttribute('data-dragging');
			el.style.removeProperty('--pan-x');
			dragKey.current = null;
			setDragging(null);
			return;
		}
		const target = swipe.tabs[index - Math.sign(dx)]?.key ?? '';
		if (!dragKey.current && neighbor && neighbor !== target) return;
		const progress = width > 0 && target ? -dx / width : 0;
		el.dispatchEvent(new window.CustomEvent('pakki:timeline-pan', { bubbles: true, detail: progress }));
		el.setAttribute('data-dragging', '');
		el.style.setProperty('--pan-x', dx + 'px');
		if (target !== dragKey.current) {
			dragKey.current = target;
			setDragging(target);
			setNeighbor(target || null);
		}
	}, [animate, index, neighbor, pending, swipe.tabs]);

	// The shell also scrolls the quick composer and sticky header. Keep it as the only vertical scroller.
	useLayoutEffect(() => {
		const el = root.current;
		if (!el) return;
		const scroller = getPakkiScrollContainer(el);
		if (changing) {
			setNeighbor(animate && ordered.includes(previous) ? previous : null);
			setPrevious(shown);
			if (scroller) scroller.scrollTop = scrollTops.current.get(shown) ?? 0;
		}
		const remember = () => {
			if (scroller) scrollTops.current.set(shown, scroller.scrollTop);
		};
		remember();
		scroller?.addEventListener('scroll', remember, { passive: true });
		return () => scroller?.removeEventListener('scroll', remember);
	}, [shown]);

	useLayoutEffect(() => {
		const el = root.current;
		if (!el) return;
		const top = scrollTops.current.get(shown) ?? 0;
		for (const pane of Array.from(el.children) as HTMLElement[]) {
			const key = pane.dataset.pakkiTimelinePane!;
			pane.style.top = key === shown ? '' : (top - (scrollTops.current.get(key) ?? 0)) + 'px';
		}
	}, [shown, dragging, neighbor]);

	useEffect(() => {
		if (dragging != null || !neighbor) return;
		const id = window.setTimeout(() => setNeighbor(null), SETTLE_MS + 32);
		return () => window.clearTimeout(id);
	}, [dragging, neighbor, shown]);

	const first = Math.max(0, Math.min(index - Math.floor(MAX_FEEDS / 2), ordered.length - MAX_FEEDS));
	const warm = ready.size > 0 ? ordered.slice(first, first + MAX_FEEDS) : [];
	return h(PakkiSwiper<PakkiTimelineSrc>, { ...swipe, onSwipeProgress },
		h('div', {
			ref: root,
			className: styles.deck,
			'data-pakki-timeline-deck': shown,
			'data-motion': animate,
			'data-sliding': animate && (changing || neighbor != null),
			'aria-busy': pending,
			style: { '--settle': SETTLE_MS + 'ms' } as CSSProperties,
		},
		ordered.map((key, i) => {
			const active = key === (queued ? shown : selected);
			const current = key === shown;
			const visible = current || (animate && (key === neighbor || (changing && key === previous)));
			if (key !== selected && !visible && !warm.includes(key)) return null;
			return h('div', {
				key,
				className: styles.pane,
				'data-pakki-timeline-pane': key,
				'data-current': current,
				'data-visible': visible,
				onTransitionEnd: current && neighbor ? (ev: TransitionEvent) => {
					if (ev.target === ev.currentTarget && ev.propertyName === 'transform') setNeighbor(null);
				} : undefined,
				'aria-hidden': !active || !current,
				inert: !active || !current,
				style: { '--slot': Math.sign(i - shownIndex) } as CSSProperties,
			}, renderPane(key, { active, visible, onReady }));
		})),
	);
}
