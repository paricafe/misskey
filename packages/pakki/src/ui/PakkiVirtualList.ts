/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from 'react';
import { cx, h } from '../shell/h.js';
import { cancelPakkiWaapi, runPakkiWaapi, usePakkiAnimated } from '../core/pakki-choreography.js';
import { PakkiVirtualListLayout } from './virtual-list-layout.js';
import { getPakkiScrollContainer, getPakkiStickyBottom, getPakkiStickyTop } from './shared-gesture-state.js';
import styles from './pakki-ui-layout.module.scss';
import type { CSSProperties, FocusEvent, ReactNode } from 'react';

export type PakkiVirtualListItem = {
	id: string;
};

export type PakkiVirtualListProps<T extends PakkiVirtualListItem = PakkiVirtualListItem> = {
	items: readonly T[];
	estimatedHeight?: number;
	overscan?: number;
	gap?: number;
	animate?: boolean;
	initialStagger?: boolean;
	reversed?: boolean;
	renderItem: (item: T, index: number) => ReactNode;
	className?: string;
	style?: CSSProperties;
};

type VisibleRow<T extends PakkiVirtualListItem> = {
	item: T;
	index: number;
	gapBefore: number;
};

export function PakkiVirtualList<T extends PakkiVirtualListItem = PakkiVirtualListItem>({
	items,
	estimatedHeight = 200,
	overscan = 600,
	gap = 0,
	animate = false,
	initialStagger = false,
	reversed = false,
	renderItem,
	className,
	style,
}: PakkiVirtualListProps<T>) {
	const rootRef = useRef<HTMLDivElement | null>(null);
	const scrollContainerRef = useRef<HTMLElement | null>(null);
	const resizeObserverRef = useRef<ResizeObserver | null>(null);
	const itemElsRef = useRef(new Map<string, HTMLElement>());
	const layoutRef = useRef<PakkiVirtualListLayout>(new PakkiVirtualListLayout(estimatedHeight + gap));
	const lastIdsRef = useRef<readonly string[]>([]);
	const hasPlayedInitialStaggerRef = useRef(false);
	const pendingPrependRef = useRef<{ ids: Set<string>; beforeTops: Map<string, number> } | null>(null);
	const pendingScrollAdjustRef = useRef<{ delta: number; reversedMode: boolean } | null>(null);

	const [focusedId, setFocusedId] = useState<string | null>(null);
	const [layoutRevision, setLayoutRevision] = useState(0);
	const [viewport, setViewport] = useState<{ top: number; height: number }>(() => ({
		top: 0,
		height: typeof window !== 'undefined' ? window.innerHeight : 900,
	}));

	const viewportRef = useRef(viewport);
	viewportRef.current = viewport;

	const measureViewport = useCallback(() => {
		const root = rootRef.current;
		if (!root) return;
		const rootRect = root.getBoundingClientRect();
		if (rootRect.width === 0 && rootRect.height === 0) return;

		const container = scrollContainerRef.current;
		const nextTop = (container ? container.getBoundingClientRect().top + container.clientTop : 0) - rootRect.top;
		const nextHeight = container?.clientHeight ?? window.innerHeight;
		setViewport((prev) => (prev.top === nextTop && prev.height === nextHeight ? prev : { top: nextTop, height: nextHeight }));
	}, []);

	const applyLayoutWithAnchor = useCallback((mutateLayout: () => void) => {
		const currentViewport = viewportRef.current;
		const beforeTotalHeight = layoutRef.current.totalHeight;
		const anchor = reversed
			? layoutRef.current.anchor(Math.max(0, currentViewport.top))
			: currentViewport.top > 0
				? layoutRef.current.anchor(currentViewport.top)
				: null;

		mutateLayout();
		setLayoutRevision((v) => v + 1);

		const afterTotalHeight = layoutRef.current.totalHeight;
		const position = anchor ? layoutRef.current.position(anchor) : null;
		const container = scrollContainerRef.current;

		if (reversed) {
			const pinnedAtReversedEdge = container != null
				? -container.scrollTop <= 0
				: beforeTotalHeight - (currentViewport.top + currentViewport.height) <= 0;
			if (pinnedAtReversedEdge) {
				const heightDelta = afterTotalHeight - beforeTotalHeight;
				if (heightDelta !== 0) {
					setViewport((prev) => ({ ...prev, top: Math.max(0, prev.top + heightDelta) }));
				}
			} else if (position != null) {
				const beforeBottom = beforeTotalHeight - Math.max(0, currentViewport.top);
				const afterBottom = afterTotalHeight - position;
				const delta = afterBottom - beforeBottom;
				if (delta !== 0) {
					setViewport((prev) => ({ ...prev, top: Math.max(0, prev.top + delta) }));
					pendingScrollAdjustRef.current = { delta, reversedMode: true };
				}
			}
		} else if (position != null) {
			const delta = position - currentViewport.top;
			if (delta !== 0) {
				setViewport((prev) => ({ ...prev, top: prev.top + delta }));
				pendingScrollAdjustRef.current = { delta, reversedMode: false };
			}
		}
	}, [reversed]);

	const resolvedAnimated = usePakkiAnimated() && animate;

	useLayoutEffect(() => {
		const nextIds = items.map((item) => item.id);
		const prevIds = lastIdsRef.current;

		if (resolvedAnimated && prevIds.length > 0) {
			const prependCount = nextIds.indexOf(prevIds[0]!);
			if (prependCount > 0) {
				const beforeTops = new Map<string, number>();
				for (const [id, el] of itemElsRef.current.entries()) {
					beforeTops.set(id, el.getBoundingClientRect().top);
				}
				pendingPrependRef.current = {
					ids: new Set(nextIds.slice(0, prependCount)),
					beforeTops,
				};
			} else {
				pendingPrependRef.current = null;
			}
		} else {
			pendingPrependRef.current = null;
		}

		lastIdsRef.current = nextIds;
		applyLayoutWithAnchor(() => {
			layoutRef.current.update(nextIds);
		});
	}, [applyLayoutWithAnchor, items, resolvedAnimated]);

	useLayoutEffect(() => {
		const pending = pendingScrollAdjustRef.current;
		if (pending) {
			pendingScrollAdjustRef.current = null;
			const container = scrollContainerRef.current;
			if (pending.reversedMode) {
				if (container) {
					container.scrollTop -= pending.delta;
				} else {
					window.scrollBy(0, -pending.delta);
				}
			} else if (container) {
				container.scrollTop += pending.delta;
			} else {
				window.scrollBy(0, pending.delta);
			}
			measureViewport();
		}

		if (
			initialStagger
			&& resolvedAnimated
			&& !hasPlayedInitialStaggerRef.current
			&& itemElsRef.current.size > 0
		) {
			const scrollTop = scrollContainerRef.current?.scrollTop ?? (typeof window !== 'undefined' ? window.scrollY : 0);
			hasPlayedInitialStaggerRef.current = true;
			if (scrollTop <= 40) {
				let idx = 0;
				for (const el of itemElsRef.current.values()) {
					if (idx >= 8) break;
					runPakkiWaapi(el, [
						{ opacity: 0.01, transform: 'translate3d(0, 12px, 0) scale(0.988)' },
						{ opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
					], {
						duration: 280,
						delay: idx * 26,
						easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
					});
					idx += 1;
				}
			}
		}

		const prepend = pendingPrependRef.current;
		if (prepend) {
			pendingPrependRef.current = null;
			const opts: KeyframeAnimationOptions = {
				duration: 260,
				easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
			};
			let siblingIdx = 0;
			for (const [id, el] of itemElsRef.current.entries()) {
				if (typeof el.getAnimations === 'function') {
					for (const anim of el.getAnimations()) cancelPakkiWaapi(anim);
				}
				const rect = el.getBoundingClientRect();
				if (prepend.ids.has(id)) {
					runPakkiWaapi(el, [
						{ opacity: 0, transform: `translateY(${-Math.min(64, rect.height)}px)` },
						{ opacity: 1, transform: 'translateY(0)' },
					], opts);
				} else {
					const beforeTop = prepend.beforeTops.get(id);
					if (beforeTop != null) {
						const shiftY = beforeTop - rect.top;
						if (Math.abs(shiftY) >= 1) {
							runPakkiWaapi(el, [
								{ transform: `translateY(${shiftY}px)` },
								{ transform: 'translateY(0)' },
							], {
								duration: 280,
								delay: Math.min(siblingIdx, 6) * 16,
								easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
							});
							siblingIdx += 1;
						}
					}
				}
			}
		}
	}, [initialStagger, layoutRevision, measureViewport, resolvedAnimated]);

	useEffect(() => {
		const root = rootRef.current;
		if (!root) return;
		const scrollContainer = getPakkiScrollContainer(root.parentElement);
		scrollContainerRef.current = scrollContainer;

		let rafId: number | null = null;
		const onScrollOrResize = () => {
			if (rafId != null) return;
			rafId = window.requestAnimationFrame(() => {
				rafId = null;
				measureViewport();
			});
		};

		measureViewport();

		const scrollTarget = scrollContainer ?? window;
		scrollTarget.addEventListener('scroll', onScrollOrResize, { passive: true });
		window.addEventListener('resize', onScrollOrResize, { passive: true });

		const ro = typeof window.ResizeObserver === 'function'
			? new window.ResizeObserver((entries) => {
				let viewportNeedsMeasure = false;
				const measured: Array<{ id: string; height: number }> = [];
				for (const entry of entries) {
					const target = entry.target as HTMLElement;
					if (target === root || target === scrollContainer) {
						viewportNeedsMeasure = true;
						continue;
					}
					const id = target.dataset.virtualItem;
					if (!id) continue;
					const size = entry.borderBoxSize?.[0];
					const rect = size ? { width: size.inlineSize, height: size.blockSize } : target.getBoundingClientRect();
					if (rect.width === 0 && rect.height === 0) continue;
					measured.push({ id, height: rect.height });
				}
				if (measured.length > 0) {
					let anyChanged = false;
					applyLayoutWithAnchor(() => {
						for (const item of measured) {
							if (layoutRef.current.measure(item.id, item.height)) {
								anyChanged = true;
							}
						}
					});
					if (anyChanged || viewportNeedsMeasure) {
						measureViewport();
					}
				} else if (viewportNeedsMeasure) {
					measureViewport();
				}
			})
			: null;

		if (ro) {
			resizeObserverRef.current = ro;
			ro.observe(root);
			if (scrollContainer) ro.observe(scrollContainer);
			for (const el of itemElsRef.current.values()) {
				ro.observe(el);
			}
		}

		const onVirtualListFocus = (rawEv: Event) => {
			const ev = rawEv as CustomEvent<{ fromId?: string; direction: 1 | -1; scroll?: 'top' | 'bottom' | 'nearest' }>;
			if (!ev.detail) return;
			ev.stopPropagation();
			const fromIdx = ev.detail.fromId != null ? items.findIndex((item) => item.id === ev.detail.fromId) : -1;
			const targetIdx = fromIdx === -1 ? (ev.detail.direction > 0 ? 0 : items.length - 1) : fromIdx + ev.detail.direction;
			const target = items[targetIdx];
			if (!target) return;
			setFocusedId(target.id);
			window.requestAnimationFrame(() => {
				const rowEl = itemElsRef.current.get(target.id);
				if (!rowEl) return;
				const focusTarget = rowEl.querySelector<HTMLElement>('[tabindex="0"], a[href], button:not(:disabled)') ?? rowEl;
				focusTarget.focus({ preventScroll: true });
				const container = scrollContainerRef.current;
				const stickyTop = getPakkiStickyTop(focusTarget, container);
				const stickyBottom = getPakkiStickyBottom(focusTarget, container);
				const rect = focusTarget.getBoundingClientRect();
				const topBound = (container ? container.getBoundingClientRect().top : 0) + stickyTop;
				const bottomBound = (container ? container.getBoundingClientRect().bottom : window.innerHeight) - stickyBottom;
				if (rect.top < topBound || rect.bottom > bottomBound) {
					const delta = rect.top < topBound ? rect.top - topBound : rect.bottom - bottomBound;
					if (container) {
						container.scrollBy({ top: delta, behavior: 'smooth' });
					} else {
						window.scrollBy({ top: delta, behavior: 'smooth' });
					}
				}
			});
		};

		root.addEventListener('virtual-list-focus', onVirtualListFocus);

		return () => {
			if (rafId != null) window.cancelAnimationFrame(rafId);
			scrollTarget.removeEventListener('scroll', onScrollOrResize);
			window.removeEventListener('resize', onScrollOrResize);
			root.removeEventListener('virtual-list-focus', onVirtualListFocus);
			ro?.disconnect();
			if (resizeObserverRef.current === ro) {
				resizeObserverRef.current = null;
			}
		};
	}, [applyLayoutWithAnchor, items, measureViewport]);

	const range = layoutRef.current.range(viewport.top, viewport.height, overscan);

	const visibleRows: VisibleRow<T>[] = [];
	const focusedIdx = focusedId ? items.findIndex((item) => item.id === focusedId) : -1;

	if (focusedIdx !== -1 && focusedIdx < range.start) {
		visibleRows.push({
			item: items[focusedIdx]!,
			index: focusedIdx,
			gapBefore: layoutRef.current.offset(focusedIdx),
		});
	}

	const cursorOffset = focusedIdx !== -1 && focusedIdx < range.start
		? layoutRef.current.offset(focusedIdx + 1)
		: 0;

	for (let i = range.start; i < range.end; i++) {
		const item = items[i];
		if (!item) continue;
		const startOffset = layoutRef.current.offset(i);
		visibleRows.push({
			item,
			index: i,
			gapBefore: i === range.start ? Math.max(0, startOffset - cursorOffset) : 0,
		});
	}

	if (focusedIdx !== -1 && focusedIdx >= range.end) {
		const afterEndOffset = layoutRef.current.offset(range.end);
		const focusedOffset = layoutRef.current.offset(focusedIdx);
		visibleRows.push({
			item: items[focusedIdx]!,
			index: focusedIdx,
			gapBefore: Math.max(0, focusedOffset - afterEndOffset),
		});
	}

	const lastRenderedIdx = Math.max(range.end, focusedIdx >= range.end ? focusedIdx + 1 : 0);
	const bottomSpacerHeight = Math.max(0, layoutRef.current.totalHeight - layoutRef.current.offset(lastRenderedIdx));
	void layoutRevision;

	const handleRowFocusOut = useCallback((el: HTMLDivElement, ev: FocusEvent<HTMLDivElement>) => {
		const related = ev.relatedTarget;
		if (!(related instanceof Node) || !el.contains(related)) {
			setFocusedId(null);
		}
	}, []);

	return h('div', {
		ref: rootRef,
		'data-virtual-list': '',
		'data-total-items': String(items.length),
		className: cx(styles.virtualListRoot, className),
		style,
	},
	visibleRows.map(({ item, index, gapBefore }) => [
		gapBefore > 0 && h('div', {
			key: `spacer-${item.id}`,
			'aria-hidden': true,
			style: { height: `${gapBefore}px` },
		}),
		h('div', {
			key: item.id,
			ref: (el: HTMLDivElement | null) => {
				const prev = itemElsRef.current.get(item.id);
				if (prev && prev !== el) {
					resizeObserverRef.current?.unobserve(prev);
				}
				if (el) {
					itemElsRef.current.set(item.id, el);
					resizeObserverRef.current?.observe(el);
				} else {
					itemElsRef.current.delete(item.id);
				}
			},
			'data-virtual-item': item.id,
			'data-scroll-anchor': item.id,
			className: styles.virtualListItem,
			style: { paddingBottom: `${gap}px` },
			onFocus: () => setFocusedId(item.id),
			onBlur: (ev: FocusEvent<HTMLDivElement>) => handleRowFocusOut(ev.currentTarget, ev),
		}, renderItem(item, index)),
	]),
	h('div', {
		'aria-hidden': true,
		style: { height: `${bottomSpacerHeight}px` },
	}),
	);
}
