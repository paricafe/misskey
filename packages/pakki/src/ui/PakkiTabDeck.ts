/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { clamp, shouldAnimatePakki } from '../core/pakki-motion.js';
import { h } from '../shell/h.js';
import { PakkiSwiper } from './PakkiSwiper.js';
import { getPakkiScrollContainer, getPakkiStickyTop } from './shared-gesture-state.js';
import { TAB_SETTLE_MOTION, TAB_SETTLE_MS } from './use-tab-indicator.js';
import styles from './pakki-tab-deck.module.scss';
import type { PakkiSwiperProps } from './PakkiSwiper.js';
import type { CSSProperties, ReactNode, TransitionEvent } from 'react';

export type PakkiTabDeckKind = 'timeline' | 'user' | 'user-notes';

export type PakkiTabPaneState = {
	active: boolean;
	visible: boolean;
	selected?: boolean;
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
const MAX_WARM_TIMELINE_PANES = 3;

function releaseMotion(width: number, offset: number, direction: number, speed: number | undefined) {
	const travel = Math.abs((speed == null ? 0 : direction * width) - offset);
	const fraction = Math.min(1, travel / Math.max(1, width));
	const duration = Math.round(190 + (TAB_SETTLE_MS - 190) * Math.sqrt(fraction));
	const slope = speed == null ? 1.8 : clamp(speed * duration / Math.max(1, travel), travel > width ? 1.2 : 0.7, 2.4);
	return `${duration}ms cubic-bezier(.24, ${(.24 * slope).toFixed(3)}, .25, 1)`;
}

export function PakkiTabDeck<K extends string>({ kind, selected, animation, header, active: deckActive = true, renderPane, ...swipe }: Props<K>) {
	const root = useRef<HTMLDivElement>(null);
	const scrollTops = useRef(new Map<string, number>());
	const [ready, setReady] = useState<ReadonlySet<string>>(() => new Set());
	const [previous, setPrevious] = useState(selected);
	const [neighbor, setNeighbor] = useState<string | null>(null);
	const [trailing, setTrailing] = useState<string[]>([]);
	const [dragging, setDragging] = useState(false);
	const panEvent = `pakki:${kind}-pan`;
	const paneAttribute = `data-pakki-${kind}-pane`;
	const keys: string[] = swipe.tabs.map(tab => tab.key);
	const index = keys.indexOf(selected);
	const ordered = index < 0 ? [selected] : keys;
	const animate = animation && shouldAnimatePakki();
	const pending = (kind === 'timeline' || animate) && !ready.has(selected) && ready.has(previous) && ordered.includes(previous);
	// Rapid tab clicks queue a third page. A new drag takes over the visible seam instead.
	const queued = animate && neighbor != null && previous !== selected && neighbor !== selected && ordered.includes(previous);
	const shown = pending || queued ? previous : selected;
	const shownIndex = ordered.indexOf(shown);
	const changing = previous !== shown;
	const outgoing = changing ? previous : neighbor;
	const strip = ordered.filter(key => key === shown || key === outgoing || trailing.includes(key));
	const center = strip.indexOf(shown);

	const onReady = useCallback((key: string, loaded: boolean) => {
		setReady(prev => {
			if (prev.has(key) === loaded) return prev;
			const next = new Set(prev);
			if (loaded) next.add(key);
			else next.delete(key);
			return next;
		});
	}, []);

	const drag = useRef<{ origin: number; exposed: string[]; target: string | null; x: number; direction: number } | null>(null);
	const onSwipeProgress = useCallback((dx: number | null, width: number, speed?: number) => {
		const el = root.current;
		if (!el) return;
		if (dx == null || !animate || pending || queued) {
			if (!drag.current) return;
			el.style.setProperty('--pan-motion', releaseMotion(width, drag.current.x, drag.current.direction, speed));
			el.removeAttribute('data-dragging');
			el.dispatchEvent(new window.CustomEvent(panEvent, { bubbles: true, detail: 0 }));
			el.style.removeProperty('--pan-x');
			drag.current = null;
			setDragging(false);
			return;
		}
		if (!drag.current) {
			if (!dx) return;
			const current = neighbor && el.querySelector<HTMLElement>(':scope > [data-current="true"]');
			const origin = current ? current.getBoundingClientRect().left - el.getBoundingClientRect().left : 0;
			// Several quick flicks may leave more than one pane between the
			// selected tab and the edge of the viewport. Carry only that span.
			const count = width > 0 ? Math.ceil(Math.abs(origin) / width) : 0;
			const exposed = origin > 0
				? strip.slice(Math.max(0, center - count), center).reverse()
				: strip.slice(center + 1, center + 1 + count);
			drag.current = { origin, exposed, target: null, x: origin, direction: 0 };
			el.setAttribute('data-dragging', '');
		}
		const pan = drag.current;
		pan.direction = Math.sign(dx) || pan.direction;
		const target = swipe.tabs[index - pan.direction]?.key ?? '';
		const limit = Math.max(1, pan.exposed.length) * width;
		pan.x = clamp(pan.origin + dx, -limit, limit);
		if (target !== pan.target) {
			const next = target || pan.exposed[0] || null;
			pan.target = target;
			// Commit the entering pane before moving its neighbor, never exposing a blank strip.
			flushSync(() => {
				setTrailing(pan.exposed.filter(key => key !== next));
				setDragging(true);
				setNeighbor(next);
			});
		}
		const progress = width > 0 && (target || pan.exposed.length) ? -pan.x / width : 0;
		el.dispatchEvent(new window.CustomEvent(panEvent, { bubbles: true, detail: progress }));
		el.style.setProperty('--pan-x', pan.x + 'px');
	}, [animate, center, index, neighbor, panEvent, pending, queued, strip, swipe.tabs]);

	const settle = useCallback(() => {
		if (drag.current) return;
		root.current?.style.removeProperty('--pan-motion');
		setTrailing(prev => prev.length ? [] : prev);
		setNeighbor(null);
	}, []);

	// A nested feed shares the shell scroller. Keep the profile above it still while the filter row is in view.
	useLayoutEffect(() => {
		const el = root.current;
		if (!el || !deckActive || (!changing && !neighbor && !dragging)) return;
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
		if (dragging || !neighbor) return;
		const id = window.setTimeout(settle, TAB_SETTLE_MS + 32);
		return () => window.clearTimeout(id);
	}, [dragging, neighbor, shown, settle]);

	const canSwipe = swipe.enableHorizontalSwipe !== false;
	const first = Math.max(0, Math.min(index - Math.floor(MAX_PANES / 2), ordered.length - MAX_PANES));
	const warmFirst = Math.max(0, Math.min(index - 1, ordered.length - MAX_WARM_TIMELINE_PANES));
	const warm = kind !== 'timeline'
		? ordered.filter((key, i) => ready.has(key) || (canSwipe && deckActive && ready.has(shown) && Math.abs(i - shownIndex) === 1))
		: ready.size > 0
			? ordered.slice(first, first + MAX_PANES).filter((key) => ready.has(key) || ordered.slice(warmFirst, warmFirst + MAX_WARM_TIMELINE_PANES).includes(key))
			: [];
	return h(PakkiSwiper<K>, { ...swipe, onSwipeProgress },
		header,
		h('div', {
			ref: root,
			className: styles.deck,
			'data-pakki-tab-deck': '',
			[`data-pakki-${kind}-deck`]: shown,
			'data-motion': animate,
			'data-sliding': animate && (changing || neighbor != null),
			'aria-busy': pending,
			style: { '--settle': TAB_SETTLE_MOTION } as CSSProperties,
		},
		ordered.map((key, i) => {
			const active = key === (queued ? shown : selected);
			const current = key === shown;
			const slot = strip.indexOf(key);
			const visible = current || (animate && slot >= 0);
			if (key !== selected && !visible && !warm.includes(key)) return null;
			return h('div', {
				key,
				className: styles.pane,
				[paneAttribute]: key,
				'data-current': current,
				'data-visible': visible,
				onTransitionEnd: current ? (ev: TransitionEvent) => {
					if (ev.target === ev.currentTarget && ev.propertyName === 'transform') settle();
				} : undefined,
				'aria-hidden': !active || !current,
				inert: !active || !current,
				style: { '--slot': slot < 0 ? Math.sign(i - shownIndex) : slot - center } as CSSProperties,
			}, renderPane(key, { active, visible, selected: key === selected, onReady }));
		})),
	);
}
