/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { shouldAnimatePakki } from '../core/pakki-motion.js';
import { h } from '../shell/h.js';
import { PakkiSwiper } from './PakkiSwiper.js';
import { getPakkiScrollContainer, getPakkiStickyTop } from './shared-gesture-state.js';
import styles from './pakki-tab-deck.module.scss';
import type { PakkiSwiperProps } from './PakkiSwiper.js';
import type { CSSProperties, ReactNode, TransitionEvent } from 'react';

export type PakkiTabDeckKind = 'timeline' | 'user' | 'user-notes';

export type PakkiTabPaneState = {
	active: boolean;
	visible: boolean;
	onReady: (key: string, ready: boolean) => void;
};

type Props<K extends string> = PakkiSwiperProps<K> & {
	kind: PakkiTabDeckKind;
	selected: string;
	animation: boolean;
	header?: ReactNode;
	active?: boolean;
	renderPane: (key: string, state: PakkiTabPaneState) => ReactNode;
};

const MAX_PANES = 8;
const SETTLE_MS = 280;

export function PakkiTabDeck<K extends string>({ kind, selected, animation, header, active: deckActive = true, renderPane, ...swipe }: Props<K>) {
	const root = useRef<HTMLDivElement>(null);
	const scrollTops = useRef(new Map<string, number>());
	const [ready, setReady] = useState<ReadonlySet<string>>(() => new Set());
	const [previous, setPrevious] = useState(selected);
	const [neighbor, setNeighbor] = useState<string | null>(null);
	const [dragging, setDragging] = useState<string | null>(null);
	const panEvent = `pakki:${kind}-pan`;
	const paneAttribute = `data-pakki-${kind}-pane`;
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
			el.dispatchEvent(new window.CustomEvent(panEvent, { bubbles: true, detail: 0 }));
			el.removeAttribute('data-dragging');
			el.style.removeProperty('--pan-x');
			dragKey.current = null;
			setDragging(null);
			return;
		}
		const target = swipe.tabs[index - Math.sign(dx)]?.key ?? '';
		if (!dragKey.current && neighbor && neighbor !== target) return;
		const progress = width > 0 && target ? -dx / width : 0;
		el.dispatchEvent(new window.CustomEvent(panEvent, { bubbles: true, detail: progress }));
		el.setAttribute('data-dragging', '');
		el.style.setProperty('--pan-x', dx + 'px');
		if (target !== dragKey.current) {
			dragKey.current = target;
			setDragging(target);
			setNeighbor(target || null);
		}
	}, [animate, index, neighbor, panEvent, pending, swipe.tabs]);

	// A nested feed shares the shell scroller. Keep the profile above it still while the filter row is in view.
	useLayoutEffect(() => {
		const el = root.current;
		if (!el || !deckActive || (!changing && !neighbor && dragging == null)) return;
		const scroller = getPakkiScrollContainer(el);
		const start = header && scroller && el.parentElement
			? Math.max(0, Math.round(scroller.scrollTop + el.parentElement.getBoundingClientRect().top
				- scroller.getBoundingClientRect().top - getPakkiStickyTop(el, scroller)))
			: 0;
		const origin = scrollTops.current.get(previous) ?? 0;
		const position = (key: string) => origin < start ? origin : Math.max(start, scrollTops.current.get(key) ?? 0);
		if (changing) {
			setNeighbor(animate && ordered.includes(previous) ? previous : null);
			setPrevious(shown);
			if (scroller) scroller.scrollTop = position(shown);
		}
		const top = scroller?.scrollTop ?? 0;
		for (const pane of Array.from(el.children) as HTMLElement[]) {
			const key = pane.getAttribute(paneAttribute)!;
			pane.style.top = key === shown ? '' : (top - position(key)) + 'px';
		}
	}, [shown, dragging, neighbor, paneAttribute, deckActive]);

	useLayoutEffect(() => {
		if (!deckActive) return;
		const scroller = getPakkiScrollContainer(root.current);
		const remember = () => {
			if (scroller) scrollTops.current.set(shown, scroller.scrollTop);
		};
		remember();
		scroller?.addEventListener('scroll', remember, { passive: true });
		return () => scroller?.removeEventListener('scroll', remember);
	}, [shown, deckActive]);

	useEffect(() => {
		if (dragging != null || !neighbor) return;
		const id = window.setTimeout(() => setNeighbor(null), SETTLE_MS + 32);
		return () => window.clearTimeout(id);
	}, [dragging, neighbor, shown]);

	const first = Math.max(0, Math.min(index - Math.floor(MAX_PANES / 2), ordered.length - MAX_PANES));
	const warm = kind !== 'timeline'
		? ordered.filter((key, i) => ready.has(key) || (deckActive && ready.has(shown) && Math.abs(i - shownIndex) === 1))
		: ready.size > 0 ? ordered.slice(first, first + MAX_PANES) : [];
	return h(PakkiSwiper<K>, { ...swipe, onSwipeProgress },
		header,
		h('div', {
			ref: root,
			className: styles.deck,
			[`data-pakki-${kind}-deck`]: shown,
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
				[paneAttribute]: key,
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
