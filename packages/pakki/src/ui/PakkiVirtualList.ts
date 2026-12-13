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
	overscan = 600,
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
	const layoutRef = useRef(saved?.layout ?? new PakkiVirtualListLayout(estimatedHeight + gap));
	const lastIdsRef = useRef<readonly string[]>(saved?.ids ?? []);
	const pendingScrollAdjustRef = useRef<{ delta: number; reversedMode: boolean } | null>(null);
	const domAnchorRef = useRef<{ id: string; offset: number; scrollTop: number } | null>(null);
	const itemsRef = useRef(items);
	itemsRef.current = items;

	const [focusedId, setFocusedId] = useState<string | null>(null);
	const viewportRef = useRef({
		top: saved?.viewport.top ?? 0,
		height: saved?.viewport.height ?? (typeof window !== 'undefined' ? window.innerHeight : 900),
	});
	const [range, setRange] = useState(() => layoutRef.current.range(viewportRef.current.top, viewportRef.current.height, overscan));
	const rangeRef = useRef(range);

	// The return snapshot shares the live viewport, even when no row enters or leaves the window.
	const updateViewport = useCallback((top: number, height: number, layoutChanged = false) => {
		viewportRef.current.top = top;
		viewportRef.current.height = height;
		const next = layoutRef.current.range(top, height, overscan);
		if (!layoutChanged && next.start === rangeRef.current.start && next.end === rangeRef.current.end) return;
		rangeRef.current = next;
		setRange(next);
	}, [overscan]);

	const readLiveViewport = useCallback((): { top: number; height: number; hasRealLayout: boolean } => {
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
		const root = rootRef.current;
		if (!root) return;
		const rootRect = root.getBoundingClientRect();
		if (rootRect.width === 0 && rootRect.height === 0) return;

		const container = scrollContainerRef.current;
		const nextTop = (container ? container.getBoundingClientRect().top + container.clientTop : 0) - rootRect.top;
		const nextHeight = container?.clientHeight ?? window.innerHeight;
		updateViewport(nextTop, nextHeight);
	}, [updateViewport]);

	const captureDomAnchor = useCallback(() => {
		if (reversed) {
			domAnchorRef.current = null;
			return;
		}
		const root = rootRef.current;
		if (!root) return;
		const rootRect = root.getBoundingClientRect();
		if (rootRect.width === 0 && rootRect.height === 0) return;

		const container = scrollContainerRef.current;
		const containerTop = container ? container.getBoundingClientRect().top + container.clientTop : 0;
		const liveTop = containerTop - rootRect.top;
		if (liveTop <= 0) {
			domAnchorRef.current = null;
			return;
		}

		for (let el = root.firstElementChild; el; el = el.nextElementSibling) {
			const id = el.getAttribute('data-virtual-item');
			if (!id) continue;
			const rect = el.getBoundingClientRect();
			if (rect.width === 0 && rect.height === 0) continue;
			if (rect.bottom > containerTop + 0.5) {
				domAnchorRef.current = { id, offset: rect.top - containerTop, scrollTop: container?.scrollTop ?? window.scrollY };
				return;
			}
		}
		domAnchorRef.current = null;
	}, [reversed]);

	const compensateDomAnchor = useCallback((): boolean => {
		const saved = domAnchorRef.current;
		if (!saved || reversed) return false;
		const container = scrollContainerRef.current;
		// A newer scroll can land after the last scroll event but before React or ResizeObserver runs.
		if (saved.scrollTop !== (container?.scrollTop ?? window.scrollY)) {
			domAnchorRef.current = null;
			return false;
		}
		const anchorEl = itemElsRef.current.get(saved.id);
		if (!anchorEl) return false;
		const rect = anchorEl.getBoundingClientRect();
		if (rect.width === 0 && rect.height === 0) return false;

		const containerTop = container ? container.getBoundingClientRect().top + container.clientTop : 0;
		const drift = (rect.top - containerTop) - saved.offset;
		if (Math.abs(drift) <= 0.5) return false;

		if (container) {
			container.scrollTop += drift;
		} else {
			window.scrollBy(0, drift);
		}
		return true;
	}, [reversed]);

	const applyLayoutWithAnchor = useCallback((mutateLayout: () => boolean, syncScroll: boolean) => {
		const live = readLiveViewport();
		const nativeAnchored = !reversed
			&& live.hasRealLayout
			&& typeof window !== 'undefined'
			&& typeof window.CSS?.supports === 'function'
			&& window.CSS.supports('overflow-anchor', 'auto');

		const beforeTotalHeight = layoutRef.current.totalHeight;
		const anchor = nativeAnchored
			? null
			: reversed
				? layoutRef.current.anchor(Math.max(0, live.top))
				: live.top > 0
					? layoutRef.current.anchor(live.top)
					: null;

		const changed = mutateLayout();
		if (!changed) return;

		if (nativeAnchored) {
			updateViewport(live.top, live.height, true);
			return;
		}

		const afterTotalHeight = layoutRef.current.totalHeight;
		const position = anchor ? layoutRef.current.position(anchor) : null;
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
			if (delta !== 0) {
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
	}, [readLiveViewport, reversed, updateViewport]);

	useLayoutEffect(() => {
		if (suspended) return;
		const nextIds = items.map((item) => item.id);
		const prevIds = lastIdsRef.current;
		const sameIds = prevIds.length === nextIds.length && prevIds.every((id, i) => id === nextIds[i]);
		if (sameIds) return;

		lastIdsRef.current = nextIds;
		applyLayoutWithAnchor(() => {
			layoutRef.current.update(nextIds);
			return true;
		}, false);
	}, [applyLayoutWithAnchor, items, suspended]);

	useLayoutEffect(() => {
		if (!snapshotRef) return;
		snapshotRef.current = { layout: layoutRef.current, ids: lastIdsRef.current, viewport: viewportRef.current };
		return () => { snapshotRef.current = null; };
	}, [snapshotRef, range]);

	useLayoutEffect(() => {
		if (suspended) {
			pendingScrollAdjustRef.current = null;
			domAnchorRef.current = null;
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
		} else if (compensateDomAnchor()) {
			measureViewport();
		}
		if (domAnchorRef.current == null || !itemElsRef.current.has(domAnchorRef.current.id)) {
			captureDomAnchor();
		}
	}, [captureDomAnchor, compensateDomAnchor, measureViewport, range, suspended]);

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
		const onScroll = () => {
			captureDomAnchor();
			scheduleMeasure();
		};
		const onResize = () => {
			scheduleMeasure();
		};

		if (saved) {
			// The router restores the shell after the new content is mounted.
			scheduleMeasure();
		} else {
			measureViewport();
			captureDomAnchor();
		}

		const scrollTarget = scrollContainer ?? window;
		scrollTarget.addEventListener('scroll', onScroll, { passive: true });
		window.addEventListener('resize', onResize, { passive: true });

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
					const domCompensated = compensateDomAnchor();
					let anyChanged = false;
					applyLayoutWithAnchor(() => {
						for (const item of measured) {
							if (layoutRef.current.measure(item.id, item.height)) {
								anyChanged = true;
							}
						}
						return anyChanged;
					}, true);
					if (domCompensated || anyChanged || viewportNeedsMeasure) {
						measureViewport();
					}
					captureDomAnchor();
				} else if (viewportNeedsMeasure) {
					measureViewport();
					captureDomAnchor();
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
			scrollTarget.removeEventListener('scroll', onScroll);
			window.removeEventListener('resize', onResize);
			root.removeEventListener('virtual-list-focus', onVirtualListFocus);
			ro?.disconnect();
			if (resizeObserverRef.current === ro) {
				resizeObserverRef.current = null;
			}
		};
	}, [applyLayoutWithAnchor, captureDomAnchor, compensateDomAnchor, measureViewport, saved, suspended]);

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
		resizeObserverRef.current?.observe(el);
		return () => {
			resizeObserverRef.current?.unobserve(el);
			itemElsRef.current.delete(id);
		};
	}, []);

	if (suspended) return null;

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

	return h('div', {
		ref: rootRef,
		'data-virtual-list': '',
		'data-total-items': String(items.length),
		className: cx(styles.virtualListRoot, className),
		style,
	},
	visibleRows.map(({ item, index, gapBefore }) => h(Fragment, { key: item.id },
		gapBefore > 0 && h('div', {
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
