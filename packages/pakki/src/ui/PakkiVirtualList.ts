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
import { flushSync } from 'react-dom';
import { Fragment, cx, h } from '../shell/h.js';
import { PakkiVirtualListLayout } from './virtual-list-layout.js';
import { getPakkiScrollContainer, getPakkiStickyBottom, getPakkiStickyTop } from './shared-gesture-state.js';
import styles from './pakki-ui-layout.module.scss';
import type { CSSProperties, FocusEvent, ReactNode, RefObject } from 'react';

export type PakkiVirtualListItem = {
	id: string;
};

export type PakkiVirtualListSnapshot = {
	layout: PakkiVirtualListLayout;
	ids: readonly string[];
	viewport: { top: number; height: number };
	everInTopSpacer?: ReadonlySet<string>;
};

export type PakkiVirtualListProps<T extends PakkiVirtualListItem = PakkiVirtualListItem> = {
	items: readonly T[];
	snapshotRef?: RefObject<PakkiVirtualListSnapshot | null>;
	estimatedHeight?: number;
	overscan?: number;
	gap?: number;
	reversed?: boolean;
	suspended?: boolean;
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
	snapshotRef,
	estimatedHeight = 200,
	overscan = 900,
	gap = 0,
	reversed = false,
	suspended = false,
	renderItem,
	className,
	style,
}: PakkiVirtualListProps<T>) {
	const rootRef = useRef<HTMLDivElement | null>(null);
	const scrollContainerRef = useRef<HTMLElement | null>(null);
	const resizeObserverRef = useRef<ResizeObserver | null>(null);
	const itemElsRef = useRef(new Map<string, HTMLElement>());
	const [saved] = useState(() => snapshotRef?.current);
	const [layout] = useState(() => saved?.layout ?? new PakkiVirtualListLayout(estimatedHeight + gap));
	const lastIdsRef = useRef<readonly string[]>(saved?.ids ?? []);
	const pendingScrollAdjustRef = useRef<{ delta: number; reversedMode: boolean } | null>(null);
	const itemsRef = useRef(items);
	itemsRef.current = items;

	const [focusedId, setFocusedId] = useState<string | null>(null);
	const viewportRef = useRef({
		top: saved?.viewport.top ?? 0,
		height: saved?.viewport.height ?? (typeof window !== 'undefined' ? window.innerHeight : 900),
	});
	// Restore the measured reading window first. The scheduled measurement below fills in offscreen rows.
	const resuming = useRef(Boolean(saved));
	const [range, setRange] = useState(() => layout.range(viewportRef.current.top, viewportRef.current.height, saved ? 0 : overscan));
	const rangeRef = useRef(range);
	const everInTopSpacerRef = useRef<Set<string> | null>(null);
	if (everInTopSpacerRef.current == null) {
		const initialSet = new Set<string>(saved?.everInTopSpacer);
		if (!reversed && range.start > 0) {
			const limit = Math.min(range.start, items.length);
			for (let i = 0; i < limit; i++) {
				const id = items[i]?.id;
				if (id && !layout.hasMeasured(id)) initialSet.add(id);
			}
		}
		everInTopSpacerRef.current = initialSet;
	}
	const freshFlowUntilRef = useRef(new Map<string, number>());
	const freshFlowTickRef = useRef(0);
	const freshFlowRafRef = useRef<number | null>(null);

	const recordTopSpacerItems = useCallback((start: number) => {
		if (reversed || start <= 0) return;
		const cur = itemsRef.current;
		const limit = Math.min(start, cur.length);
		const set = everInTopSpacerRef.current!;
		for (let i = 0; i < limit; i++) {
			const id = cur[i]?.id;
			if (id && !layout.hasMeasured(id)) {
				set.add(id);
			}
		}
	}, [layout, reversed]);

	const cancelFreshFlowStep = useCallback(() => {
		if (freshFlowRafRef.current != null && typeof window !== 'undefined') {
			window.cancelAnimationFrame(freshFlowRafRef.current);
			freshFlowRafRef.current = null;
		}
	}, []);

	// Expire each item after 2 rAF ticks so Frame N's ResizeObserver (after Frame N's rAF) still sees it.
	const scheduleFreshFlowStep = useCallback(() => {
		if (freshFlowRafRef.current != null || freshFlowUntilRef.current.size === 0 || typeof window === 'undefined') return;
		freshFlowRafRef.current = window.requestAnimationFrame(() => {
			freshFlowRafRef.current = null;
			freshFlowTickRef.current += 1;
			const nowTick = freshFlowTickRef.current;
			for (const [id, expiry] of freshFlowUntilRef.current) {
				if (expiry <= nowTick) freshFlowUntilRef.current.delete(id);
			}
			if (freshFlowUntilRef.current.size > 0) scheduleFreshFlowStep();
		});
	}, []);

	// The return snapshot shares the live viewport, even when no row enters or leaves the window.
	const updateViewport = useCallback((
		top: number,
		height: number,
		layoutChanged = false,
		overscanOverride?: number | { before: number; after: number },
	) => {
		viewportRef.current.top = top;
		viewportRef.current.height = height;
		const next = layout.range(top, height, overscanOverride ?? overscan);
		recordTopSpacerItems(next.start);
		const prev = rangeRef.current;
		if (next.start === prev.start && next.end === prev.end) {
			if (!layoutChanged || (next.top === prev.top && next.bottom === prev.bottom)) {
				if (layoutChanged && !reversed && next.start > 0 && rootRef.current && style?.minHeight == null) {
					rootRef.current.style.minHeight = `${layout.totalHeight}px`;
				}
				return;
			}
		}
		rangeRef.current = next;
		setRange(next);
	}, [layout, overscan, recordTopSpacerItems, reversed, style?.minHeight]);

	const readLiveViewport = useCallback(() => {
		const root = rootRef.current;
		const container = scrollContainerRef.current;
		if (root) {
			const rootRect = root.getBoundingClientRect();
			if (rootRect.width > 0 || rootRect.height > 0) {
				const top = (container ? container.getBoundingClientRect().top + container.clientTop : 0) - rootRect.top;
				const height = container?.clientHeight || window.innerHeight;
				return { top, height, hasRealLayout: true };
			}
		}
		if (container) {
			const fallbackTop = reversed ? -container.scrollTop : container.scrollTop;
			const fallbackHeight = container.clientHeight || viewportRef.current.height;
			return { top: fallbackTop, height: fallbackHeight, hasRealLayout: false };
		}
		return {
			top: viewportRef.current.top,
			height: viewportRef.current.height,
			hasRealLayout: false,
		};
	}, [reversed]);

	const measureViewport = useCallback(() => {
		const live = readLiveViewport();
		if (live.hasRealLayout) updateViewport(live.top, live.height);
	}, [readLiveViewport, updateViewport]);

	const applyLayoutWithAnchor = useCallback((mutateLayout: () => boolean, syncScroll: boolean) => {
		const live = readLiveViewport();
		const beforeTotalHeight = layout.totalHeight;
		const preserveAnchor = reversed || live.top > 0;
		const anchor = preserveAnchor ? layout.anchor(Math.max(0, live.top)) : null;

		const changed = mutateLayout();
		if (!changed) return;

		const afterTotalHeight = layout.totalHeight;
		const position = anchor ? layout.position(anchor) : null;
		const container = scrollContainerRef.current;

		const adjustScrollNow = (delta: number, isReversedMode: boolean) => {
			if (isReversedMode) {
				if (container) {
					container.scrollTop -= delta;
				} else {
					window.scrollBy(0, -delta);
				}
			} else if (container) {
				container.scrollTop += delta;
			} else {
				window.scrollBy(0, delta);
			}
		};

		let nextTop = live.top;
		if (reversed) {
			const pinnedAtReversedEdge = container != null
				? -container.scrollTop <= 0
				: beforeTotalHeight - (live.top + live.height) <= 0;
			if (pinnedAtReversedEdge) {
				const heightDelta = afterTotalHeight - beforeTotalHeight;
				if (heightDelta !== 0) {
					nextTop = Math.max(0, live.top + heightDelta);
				}
			} else if (position != null) {
				const beforeBottom = beforeTotalHeight - Math.max(0, live.top);
				const afterBottom = afterTotalHeight - position;
				const delta = afterBottom - beforeBottom;
				if (delta !== 0) {
					nextTop = Math.max(0, live.top + delta);
					if (syncScroll) {
						pendingScrollAdjustRef.current = null;
						adjustScrollNow(delta, true);
					} else {
						pendingScrollAdjustRef.current = { delta, reversedMode: true };
					}
				}
			}
		} else if (position != null) {
			const delta = position - live.top;
			if (Math.abs(delta) > 0.5) {
				nextTop = live.top + delta;
				if (syncScroll) {
					pendingScrollAdjustRef.current = null;
					adjustScrollNow(delta, false);
				} else {
					pendingScrollAdjustRef.current = { delta, reversedMode: false };
				}
			}
		}
		updateViewport(nextTop, live.height, true);
	}, [layout, readLiveViewport, reversed, updateViewport]);

	useLayoutEffect(() => {
		if (suspended) return;
		const nextIds = items.map((item) => item.id);
		const prevIds = lastIdsRef.current;
		const sameIds = prevIds.length === nextIds.length && prevIds.every((id, i) => id === nextIds[i]);
		if (sameIds) return;

		if (nextIds.length === 0) {
			everInTopSpacerRef.current?.clear();
			freshFlowUntilRef.current.clear();
		} else if ((everInTopSpacerRef.current?.size ?? 0) > nextIds.length || freshFlowUntilRef.current.size > nextIds.length) {
			const activeSet = new Set(nextIds);
			for (const id of everInTopSpacerRef.current!) {
				if (!activeSet.has(id)) everInTopSpacerRef.current!.delete(id);
			}
			for (const id of freshFlowUntilRef.current.keys()) {
				if (!activeSet.has(id)) freshFlowUntilRef.current.delete(id);
			}
		}

		lastIdsRef.current = nextIds;
		applyLayoutWithAnchor(() => {
			layout.update(nextIds);
			return true;
		}, false);
		recordTopSpacerItems(rangeRef.current.start);
	}, [applyLayoutWithAnchor, items, layout, recordTopSpacerItems, suspended]);

	useLayoutEffect(() => {
		if (!snapshotRef) return;
		snapshotRef.current = {
			layout,
			ids: lastIdsRef.current,
			viewport: viewportRef.current,
			everInTopSpacer: everInTopSpacerRef.current ?? undefined,
		};
		return () => { snapshotRef.current = null; };
	}, [layout, snapshotRef, range]);

	useLayoutEffect(() => {
		if (suspended) {
			pendingScrollAdjustRef.current = null;
			cancelFreshFlowStep();
			freshFlowUntilRef.current.clear();
			if (overscan && !reversed && range.end > range.start) {
				const { top, height } = viewportRef.current;
				const windowRange = layout.range(top, height, 0);
				resuming.current = true;
				if (windowRange.start !== range.start || windowRange.end !== range.end) {
					rangeRef.current = windowRange;
					setRange(windowRange);
				}
			}
			return;
		}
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
	}, [cancelFreshFlowStep, layout, measureViewport, overscan, range, reversed, suspended]);

	useEffect(() => {
		const root = rootRef.current;
		if (!root) return;
		const scrollContainer = getPakkiScrollContainer(root.parentElement);
		scrollContainerRef.current = scrollContainer;

		let rafId: number | null = null;
		const scheduleMeasure = () => {
			if (rafId != null) return;
			rafId = window.requestAnimationFrame(() => {
				rafId = null;
				measureViewport();
			});
		};
		if (resuming.current) {
			// The router restores the shell after the new content is mounted.
			resuming.current = false;
			scheduleMeasure();
		} else {
			measureViewport();
		}

		const scrollTarget = scrollContainer ?? window;
		const onScroll = () => {
			// Scrollbar jumps can skip every overscanned row before the next paint.
			const prevTop = viewportRef.current.top;
			const live = readLiveViewport();
			if (!live.hasRealLayout) return;
			const { start, end } = rangeRef.current;
			const totalItems = itemsRef.current.length;
			const startOffset = layout.offset(start);
			const endOffset = layout.offset(end);
			const missed = (start > 0 && live.top < startOffset) ||
				(end < totalItems && live.top + live.height > endOffset);
			if (missed) {
				// Mount only the visible rows synchronously so large jumps stay within a single frame,
				// then refill the overscan buffer on the next animation frame.
				flushSync(() => updateViewport(live.top, live.height, false, 0));
				if (overscan > 0) scheduleMeasure();
				return;
			}
			const delta = live.top - prevTop;
			const directionalOverscan = overscan > 0 && Math.abs(delta) > 1
				? (delta > 0
					? { before: Math.round(overscan * 0.5), after: Math.round(overscan * 1.5) }
					: { before: Math.round(overscan * 1.5), after: Math.round(overscan * 0.5) })
				: overscan;
			const edgeMargin = overscan > 0 ? Math.min(300, Math.round(live.height * 0.5)) : 0;
			const nearEdge = edgeMargin > 0 && (
				(start > 0 && live.top - startOffset < edgeMargin) ||
				(end < totalItems && endOffset - (live.top + live.height) < edgeMargin)
			);
			if (nearEdge) {
				flushSync(() => updateViewport(live.top, live.height, false, directionalOverscan));
			} else {
				updateViewport(live.top, live.height, false, directionalOverscan);
			}
		};
		const onWindowResize = () => {
			if (root.closest('[aria-hidden="true"], [inert]')) return;
			scheduleMeasure();
		};
		scrollTarget.addEventListener('scroll', onScroll, { passive: true });
		window.addEventListener('resize', onWindowResize, { passive: true });

		const ro = typeof window.ResizeObserver === 'function'
			? new window.ResizeObserver((entries) => {
				let viewportNeedsMeasure = false;
				let freshChanged = false;
				const anchoredMeasures: Array<{ id: string; height: number }> = [];
				const topSet = everInTopSpacerRef.current!;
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
					// Items mounted directly in DOM flow (never virtualized in topSpacer) already have
					// their real height reflected in the live scroll position on initial measurement.
					if (!reversed && freshFlowUntilRef.current.delete(id) && !topSet.has(id)) {
						if (layout.measure(id, rect.height)) freshChanged = true;
					} else {
						anchoredMeasures.push({ id, height: rect.height });
					}
				}
				if (anchoredMeasures.length > 0) {
					applyLayoutWithAnchor(() => {
						let changed = false;
						for (const item of anchoredMeasures) {
							if (layout.measure(item.id, item.height)) changed = true;
						}
						return changed || freshChanged;
					}, true);
				} else if (freshChanged) {
					const live = readLiveViewport();
					if (live.hasRealLayout) {
						updateViewport(live.top, live.height, true);
					}
				}
				if (viewportNeedsMeasure && !anchoredMeasures.length && !freshChanged) measureViewport();
			})
			: null;

		if (ro) {
			resizeObserverRef.current = ro;
			ro.observe(root);
			if (scrollContainer) ro.observe(scrollContainer);
			for (const el of itemElsRef.current.values()) {
				ro.observe(el);
			}
			if (freshFlowUntilRef.current.size > 0) {
				scheduleFreshFlowStep();
			}
		}

		const onVirtualListFocus = (rawEv: Event) => {
			const ev = rawEv as CustomEvent<{ fromId?: string; direction: 1 | -1; scroll?: 'top' | 'bottom' | 'nearest' }>;
			if (!ev.detail) return;
			ev.stopPropagation();
			const currentItems = itemsRef.current;
			const fromIdx = ev.detail.fromId != null ? currentItems.findIndex((item) => item.id === ev.detail.fromId) : -1;
			const targetIdx = fromIdx === -1 ? (ev.detail.direction > 0 ? 0 : currentItems.length - 1) : fromIdx + ev.detail.direction;
			const target = currentItems[targetIdx];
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
						container.scrollBy({ top: delta, behavior: 'instant' });
					} else {
						window.scrollBy({ top: delta, behavior: 'instant' });
					}
				}
			});
		};

		root.addEventListener('virtual-list-focus', onVirtualListFocus);

		return () => {
			if (rafId != null) window.cancelAnimationFrame(rafId);
			cancelFreshFlowStep();
			scrollTarget.removeEventListener('scroll', onScroll);
			window.removeEventListener('resize', onWindowResize);
			root.removeEventListener('virtual-list-focus', onVirtualListFocus);
			ro?.disconnect();
			if (resizeObserverRef.current === ro) {
				resizeObserverRef.current = null;
			}
		};
	}, [applyLayoutWithAnchor, cancelFreshFlowStep, layout, measureViewport, overscan, readLiveViewport, reversed, scheduleFreshFlowStep, suspended, updateViewport]);

	const handleRowFocusOut = useCallback((el: HTMLDivElement, ev: FocusEvent<HTMLDivElement>) => {
		const related = ev.relatedTarget;
		if (!(related instanceof Node) || !el.contains(related)) {
			setFocusedId(null);
		}
	}, []);

	const observeRow = useCallback((el: HTMLDivElement | null) => {
		if (!el) return;
		const id = el.dataset.virtualItem!;
		itemElsRef.current.set(id, el);
		if (!reversed && !layout.hasMeasured(id) && !everInTopSpacerRef.current!.has(id)) {
			freshFlowUntilRef.current.set(id, freshFlowTickRef.current + 2);
			scheduleFreshFlowStep();
		}
		resizeObserverRef.current?.observe(el);
		return () => {
			resizeObserverRef.current?.unobserve(el);
			itemElsRef.current.delete(id);
			freshFlowUntilRef.current.delete(id);
		};
	}, [layout, reversed, scheduleFreshFlowStep]);

	if (suspended) return null;

	const visibleRows: VisibleRow<T>[] = [];
	// The measured window still belongs to the old IDs until the layout effect. Keep a short
	// list mounted when a prepend shifts its last card past the previous end for one render.
	const previous = lastIdsRef.current;
	const added = items.length - previous.length;
	const prepending = added > 0 && range.start === 0 && range.end === previous.length &&
		previous.length > 0 && items[added].id === previous[0];
	const end = prepending
		? Math.min(items.length, range.end + Math.ceil((viewportRef.current.height + overscan) / Math.max(1, estimatedHeight + gap)))
		: range.end;
	const focusedIdx = focusedId ? items.findIndex((item) => item.id === focusedId) : -1;

	if (focusedIdx !== -1 && focusedIdx < range.start) {
		visibleRows.push({
			item: items[focusedIdx]!,
			index: focusedIdx,
			gapBefore: layout.offset(focusedIdx),
		});
	}

	const cursorOffset = focusedIdx !== -1 && focusedIdx < range.start
		? layout.offset(focusedIdx + 1)
		: 0;

	for (let i = range.start; i < end; i++) {
		const item = items[i];
		if (!item) continue;
		visibleRows.push({
			item,
			index: i,
			gapBefore: i === range.start ? Math.max(0, layout.offset(i) - cursorOffset) : 0,
		});
	}

	if (focusedIdx !== -1 && focusedIdx >= end) {
		const afterEndOffset = layout.offset(end);
		const focusedOffset = layout.offset(focusedIdx);
		visibleRows.push({
			item: items[focusedIdx]!,
			index: focusedIdx,
			gapBefore: Math.max(0, focusedOffset - afterEndOffset),
		});
	}

	const lastRenderedIdx = Math.max(end, focusedIdx + 1);
	const bottomSpacerHeight = Math.max(0, layout.totalHeight - layout.offset(lastRenderedIdx));

	return h('div', {
		ref: rootRef,
		'data-virtual-list': '',
		'data-total-items': String(items.length),
		className: cx(styles.virtualListRoot, className),
		// Preserve the scroll extent while React removes the old rows and updates the spacers.
		style: !reversed && range.start > 0 ? { minHeight: layout.totalHeight, ...style } : style,
	},
	// Removing a tall leading spacer even briefly clamps WebKit's scroll position.
	(visibleRows[0]?.gapBefore ?? 0) > 0 && h('div', {
		'aria-hidden': true,
		className: styles.virtualListSpacer,
		style: { height: `${visibleRows[0]!.gapBefore}px` },
	}),
	visibleRows.map(({ item, index, gapBefore }, i) => h(Fragment, { key: item.id },
		i > 0 && gapBefore > 0 && h('div', {
			'aria-hidden': true,
			className: styles.virtualListSpacer,
			style: { height: `${gapBefore}px` },
		}),
		h('div', {
			ref: observeRow,
			'data-virtual-item': item.id,
			'data-scroll-anchor': item.id,
			className: styles.virtualListItem,
			style: { paddingBottom: `${gap}px` },
			onFocus: () => setFocusedId(item.id),
			onBlur: (ev: FocusEvent<HTMLDivElement>) => handleRowFocusOut(ev.currentTarget, ev),
		}, renderItem(item, index)),
	)),
	h('div', {
		'aria-hidden': true,
		className: styles.virtualListSpacer,
		style: { height: `${bottomSpacerHeight}px` },
	}),
	);
}
