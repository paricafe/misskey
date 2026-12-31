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
import {
	captureVirtualSubAnchor,
	computeVirtualSubAnchorDelta,
} from '@@/js/dom-scroll-anchor.js';
import { PakkiVirtualListLayout } from '@@/js/virtual-list-layout.js';
import { getPendingPakkiRestoreAnchorId } from '../runtime/router.js';
import { Fragment, cx, h } from '../shell/h.js';
import { getPakkiScrollContainer, getPakkiStickyBottom, getPakkiStickyTop } from './shared-gesture-state.js';
import styles from './pakki-ui-layout.module.scss';
import type { ContainerViewportMetrics, VirtualSubAnchor } from '@@/js/dom-scroll-anchor.js';
import type { CSSProperties, FocusEvent, ReactNode, RefObject } from 'react';

export type PakkiVirtualListItem = {
	id: string;
};

export type PakkiVirtualListSnapshot = {
	layout: PakkiVirtualListLayout;
	ids: readonly string[];
	viewport: { top: number; height: number };
	estimatedInScroll?: ReadonlySet<string>;
};

export type PakkiVirtualListProps<T extends PakkiVirtualListItem = PakkiVirtualListItem> = {
	items: readonly T[];
	snapshotRef?: RefObject<PakkiVirtualListSnapshot | null>;
	estimatedHeight?: number;
	overscan?: number;
	gap?: number;
	reversed?: boolean;
	anchorAtOrigin?: boolean;
	suspended?: boolean;
	pinnedItemId?: string | null;
	onVisibleRangeChange?: (start: number, end: number) => void;
	renderItem: (item: T, index: number) => ReactNode;
	className?: string;
	style?: CSSProperties;
};

type VisibleRow<T extends PakkiVirtualListItem> = {
	item: T;
	index: number;
	gapBefore: number;
};

function readCurrentScrollTop(container: HTMLElement | null): number {
	return container != null ? container.scrollTop : window.scrollY;
}

function collectAboveListObservedTargets(root: HTMLElement, container: HTMLElement | null): HTMLElement[] {
	if (!container) {
		return window.document.body ? [window.document.body] : [];
	}
	let cur: HTMLElement | null = root;
	while (cur && cur.parentElement && cur.parentElement !== container) {
		cur = cur.parentElement;
	}
	if (!cur || cur.parentElement !== container) return [];
	const targets: HTMLElement[] = [];
	if (cur !== root) targets.push(cur);
	let sib = cur.previousElementSibling;
	while (sib) {
		if (sib instanceof HTMLElement) targets.push(sib);
		sib = sib.previousElementSibling;
	}
	return targets;
}

export function PakkiVirtualList<T extends PakkiVirtualListItem = PakkiVirtualListItem>({
	items,
	snapshotRef,
	estimatedHeight = 200,
	overscan = 900,
	gap = 0,
	reversed = false,
	anchorAtOrigin = false,
	suspended = false,
	pinnedItemId = null,
	onVisibleRangeChange,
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
	const [initialMountState] = useState(() => {
		const nextIds = items.map((item) => item.id);
		if (saved && !reversed) {
			const changed = saved.ids.length !== nextIds.length || saved.ids.some((id, i) => id !== nextIds[i]);
			if (changed) {
				const savedAnchor = saved.layout.anchor(saved.viewport.top);
				saved.layout.update(nextIds);
				return {
					ids: nextIds,
					top: savedAnchor ? Math.max(0, saved.layout.position(savedAnchor) ?? 0) : 0,
					hasAnchorRestore: false,
				};
			}
			return { ids: saved.ids, top: saved.viewport.top, hasAnchorRestore: false };
		}
		if (!saved && !reversed && items.length > 0) {
			const restoreAnchorId = pinnedItemId ?? getPendingPakkiRestoreAnchorId();
			if (restoreAnchorId != null) {
				const anchorIdx = items.findIndex((item) => item.id === restoreAnchorId);
				if (anchorIdx > 0) {
					layout.update(nextIds);
					return { ids: nextIds, top: layout.offset(anchorIdx), hasAnchorRestore: true };
				}
			}
		}
		return { ids: saved?.ids ?? [], top: saved?.viewport.top ?? 0, hasAnchorRestore: false };
	});
	const lastIdsRef = useRef<readonly string[]>(initialMountState.ids);
	const lastItemsRef = useRef<readonly T[]>([]);
	const lastListOffsetTopRef = useRef<number | null>(null);
	const scrollDirRef = useRef<-1 | 0 | 1>(0);
	const scrollDirTimerRef = useRef<number | null>(null);
	const pendingScrollAdjustRef = useRef<{ delta: number; reversedMode: boolean } | null>(null);
	const lastSubAnchorRef = useRef<VirtualSubAnchor | null>(null);
	const preClampTopRef = useRef<number | null>(null);
	const itemsRef = useRef(items);
	itemsRef.current = items;

	const [focusedId, setFocusedId] = useState<string | null>(null);
	const viewportRef = useRef({
		top: initialMountState.top,
		height: saved?.viewport.height ?? (typeof window !== 'undefined' ? window.innerHeight : 900),
	});
	const resuming = useRef(Boolean(saved) || initialMountState.hasAnchorRestore);
	const [range, setRange] = useState(() => layout.range(viewportRef.current.top, viewportRef.current.height, saved || initialMountState.hasAnchorRestore ? 0 : overscan));
	const rangeRef = useRef(range);
	const prevRangeStartRef = useRef(range.start);
	const estimatedInScrollRef = useRef<Set<string> | null>(null);
	const recordedPrefixLimitRef = useRef(0);
	if (estimatedInScrollRef.current == null) {
		const initialSet = new Set<string>(saved?.estimatedInScroll);
		if (!reversed && range.start > 0) {
			const limit = Math.min(range.start, items.length);
			for (let i = 0; i < limit; i++) {
				const id = items[i]?.id;
				if (id && !layout.hasMeasured(id)) initialSet.add(id);
			}
		}
		estimatedInScrollRef.current = initialSet;
	}
	const initialFlowUntilRef = useRef(new Map<string, number>());
	const initialFlowTickRef = useRef(0);
	const initialFlowRafRef = useRef<number | null>(null);

	const cancelInitialFlowStep = useCallback(() => {
		if (initialFlowRafRef.current != null && typeof window !== 'undefined') {
			window.cancelAnimationFrame(initialFlowRafRef.current);
			initialFlowRafRef.current = null;
		}
	}, []);

	const scheduleInitialFlowStep = useCallback(() => {
		if (initialFlowRafRef.current != null || initialFlowUntilRef.current.size === 0 || typeof window === 'undefined') return;
		initialFlowRafRef.current = window.requestAnimationFrame(() => {
			initialFlowRafRef.current = null;
			initialFlowTickRef.current += 1;
			const nowTick = initialFlowTickRef.current;
			for (const [id, expiry] of initialFlowUntilRef.current) {
				if (expiry <= nowTick) initialFlowUntilRef.current.delete(id);
			}
			if (initialFlowUntilRef.current.size > 0) scheduleInitialFlowStep();
		});
	}, []);

	const recordEstimatedItems = useCallback((limitIndex: number) => {
		if (reversed || limitIndex <= 0) return;
		const cur = itemsRef.current;
		const limit = Math.min(limitIndex, cur.length);
		if (limit <= recordedPrefixLimitRef.current) return;
		const set = estimatedInScrollRef.current!;
		for (let i = recordedPrefixLimitRef.current; i < limit; i++) {
			const id = cur[i]?.id;
			if (id && !layout.hasMeasured(id)) {
				set.add(id);
				initialFlowUntilRef.current.delete(id);
			}
		}
		recordedPrefixLimitRef.current = limit;
	}, [layout, reversed]);

	const refreshSubAnchor = useCallback((containerMetrics?: ContainerViewportMetrics | null) => {
		const root = rootRef.current;
		if (reversed || !root || viewportRef.current.top <= 0) {
			lastSubAnchorRef.current = null;
			return;
		}
		if (root.querySelector('[data-virtual-item] [data-scroll-anchor]') == null) {
			lastSubAnchorRef.current = null;
			return;
		}
		const container = scrollContainerRef.current;
		const stickyTop = getPakkiStickyTop(root, container);
		lastSubAnchorRef.current = captureVirtualSubAnchor({
			container,
			root,
			stickyInsetStart: stickyTop,
			containerMetrics,
		});
	}, [reversed]);

	const updateViewport = useCallback((
		top: number,
		height: number,
		layoutChanged = false,
		overscanOverride?: number | { before: number; after: number },
	): boolean => {
		viewportRef.current.top = top;
		viewportRef.current.height = height;
		if (!reversed) {
			lastListOffsetTopRef.current = readCurrentScrollTop(scrollContainerRef.current) - top;
		}
		const effectiveOverscan = overscanOverride !== undefined
			? overscanOverride
			: (overscan <= 0 || scrollDirRef.current === 0
				? overscan
				: (scrollDirRef.current > 0
					? { before: overscan, after: Math.round(overscan * 1.5) }
					: { before: Math.round(overscan * 1.5), after: overscan }));
		const next = layout.range(top, height, effectiveOverscan);
		recordEstimatedItems(next.start);
		const prev = rangeRef.current;
		if (next.start === prev.start && next.end === prev.end) {
			if (!layoutChanged || (next.top === prev.top && next.bottom === prev.bottom)) {
				if (layoutChanged && !reversed && next.start > 0 && rootRef.current && style?.minHeight == null) {
					rootRef.current.style.minHeight = `${layout.totalHeight}px`;
				}
				return false;
			}
		}
		rangeRef.current = next;
		setRange(next);
		return true;
	}, [layout, overscan, recordEstimatedItems, reversed, style?.minHeight]);

	const readLiveViewport = useCallback(() => {
		const root = rootRef.current;
		const container = scrollContainerRef.current;
		if (root) {
			const rootRect = root.getBoundingClientRect();
			if (rootRect.width > 0 || rootRect.height > 0) {
				const containerRect = container ? container.getBoundingClientRect() : null;
				const containerTop = container && containerRect ? containerRect.top + container.clientTop : 0;
				const top = containerTop - rootRect.top;
				const height = container?.clientHeight || window.innerHeight;
				const containerMetrics: ContainerViewportMetrics | null = container && containerRect
					? { rawStart: containerTop, height: container.clientHeight || containerRect.height }
					: null;
				return { top, height, rootHeight: rootRect.height, hasRealLayout: true, containerMetrics };
			}
		}
		if (container) {
			const fallbackTop = reversed ? -container.scrollTop : container.scrollTop;
			const fallbackHeight = container.clientHeight || viewportRef.current.height;
			return { top: fallbackTop, height: fallbackHeight, rootHeight: 0, hasRealLayout: false, containerMetrics: null };
		}
		return {
			top: viewportRef.current.top,
			height: viewportRef.current.height,
			rootHeight: 0,
			hasRealLayout: false,
			containerMetrics: null,
		};
	}, [reversed]);

	const measureViewport = useCallback(() => {
		const live = readLiveViewport();
		if (live.hasRealLayout) {
			updateViewport(live.top, live.height);
			refreshSubAnchor(live.containerMetrics);
		}
	}, [readLiveViewport, refreshSubAnchor, updateViewport]);

	const applyScrollDeltaNow = useCallback((delta: number, isReversedMode: boolean) => {
		const container = scrollContainerRef.current;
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
	}, []);

	const applyLayoutWithAnchor = useCallback((
		mutateLayout: () => boolean,
		syncScroll: boolean,
		allowOriginAnchor = false,
		fromResizeObserver = false,
	) => {
		const prevTop = Math.max(viewportRef.current.top, preClampTopRef.current ?? -Infinity);
		preClampTopRef.current = null;
		const live = readLiveViewport();
		const root = rootRef.current;
		const container = scrollContainerRef.current;
		const beforeTotalHeight = layout.totalHeight;
		const stickyTop = !reversed && root ? getPakkiStickyTop(root, container) : 0;
		const preserveAnchor = reversed || live.top > 0 || allowOriginAnchor;
		const rawPreLayoutTop = reversed && live.hasRealLayout && live.rootHeight > 0
			? beforeTotalHeight - (live.rootHeight - live.top)
			: live.top;
		const clampedLiveTop = Math.max(0, rawPreLayoutTop);
		const anchor = preserveAnchor
			? (reversed
				? layout.anchor(clampedLiveTop)
				: layout.readingAnchor(clampedLiveTop, stickyTop, live.height))
			: null;
		const preClampAnchor = !reversed && fromResizeObserver && prevTop > clampedLiveTop && prevTop > 0
			? layout.readingAnchor(prevTop, stickyTop, live.height)
			: null;

		const changed = mutateLayout();
		if (!changed) return;

		const afterTotalHeight = layout.totalHeight;
		const heightDrop = beforeTotalHeight - afterTotalHeight;
		const pinnedNearMax = container != null && container.scrollHeight > container.clientHeight
			? container.scrollTop + container.clientHeight >= container.scrollHeight - 2
			: afterTotalHeight <= clampedLiveTop + live.height + 2;
		const usePreClampAnchor = preClampAnchor != null
			&& heightDrop > 0
			&& prevTop - clampedLiveTop <= heightDrop + 2
			&& pinnedNearMax;
		const effectiveAnchor = usePreClampAnchor ? preClampAnchor : anchor;
		const position = effectiveAnchor ? layout.position(effectiveAnchor) : null;

		let nextTop = rawPreLayoutTop;
		if (reversed) {
			const pinnedAtReversedEdge = container != null
				? -container.scrollTop <= 0
				: beforeTotalHeight - (rawPreLayoutTop + live.height) <= 0;
			if (pinnedAtReversedEdge) {
				const heightDelta = afterTotalHeight - beforeTotalHeight;
				nextTop = Math.max(0, rawPreLayoutTop + heightDelta);
			} else if (position != null) {
				const beforeBottom = beforeTotalHeight - clampedLiveTop;
				const afterBottom = afterTotalHeight - position;
				const delta = afterBottom - beforeBottom;
				const deltaTop = position - clampedLiveTop;
				nextTop = Math.max(0, rawPreLayoutTop + deltaTop);
				if (delta !== 0) {
					if (syncScroll) {
						pendingScrollAdjustRef.current = null;
						applyScrollDeltaNow(delta, true);
					} else {
						pendingScrollAdjustRef.current = { delta, reversedMode: true };
					}
				}
			}
		} else if (position != null) {
			let delta = position - clampedLiveTop;
			if (delta < 0) {
				const minDelta = container != null ? -container.scrollTop : -clampedLiveTop;
				if (delta < minDelta) {
					delta = minDelta;
				}
			}
			if (Math.abs(delta) > 0.5) {
				if (effectiveAnchor != null) {
					recordEstimatedItems(layout.indexOf(effectiveAnchor.id));
				}
				nextTop = live.top + delta;
				if (syncScroll) {
					pendingScrollAdjustRef.current = null;
					applyScrollDeltaNow(delta, false);
				} else {
					pendingScrollAdjustRef.current = { delta, reversedMode: false };
				}
			}
		}
		const didSetRange = updateViewport(nextTop, live.height, true);
		if (!syncScroll && !didSetRange && pendingScrollAdjustRef.current != null) {
			const pending = pendingScrollAdjustRef.current;
			pendingScrollAdjustRef.current = null;
			applyScrollDeltaNow(pending.delta, pending.reversedMode);
			measureViewport();
		}
	}, [applyScrollDeltaNow, layout, measureViewport, readLiveViewport, recordEstimatedItems, reversed, updateViewport]);

	useLayoutEffect(() => {
		if (suspended) return;
		const nextIds = items.map((item) => item.id);
		const prevIds = lastIdsRef.current;
		const hadPrevItems = prevIds.length > 0;
		const sameIds = prevIds.length === nextIds.length && prevIds.every((id, i) => id === nextIds[i]);
		let isPureTailAppend = !sameIds && prevIds.length > 0 && nextIds.length > prevIds.length;
		if (isPureTailAppend) {
			for (let i = 0; i < prevIds.length; i++) {
				if (nextIds[i] !== prevIds[i]) {
					isPureTailAppend = false;
					break;
				}
			}
		}
		const prevItems = lastItemsRef.current;
		const mutatedMountedIds: string[] = [];
		const checkStart = Math.max(0, rangeRef.current.start);
		const checkEnd = Math.min(prevIds.length, nextIds.length, rangeRef.current.end);
		if (prevItems.length > 0) {
			for (let i = checkStart; i < checkEnd; i++) {
				if (items[i] !== prevItems[i] && nextIds[i] === prevIds[i]) {
					mutatedMountedIds.push(nextIds[i]);
				}
			}
		}
		const mountedItemMutated = mutatedMountedIds.length > 0;
		if (mountedItemMutated) {
			isPureTailAppend = false;
		}
		const savedSubAnchor = lastSubAnchorRef.current;

		if (!sameIds) {
			if (nextIds.length === 0) {
				estimatedInScrollRef.current?.clear();
				recordedPrefixLimitRef.current = 0;
				initialFlowUntilRef.current.clear();
				lastSubAnchorRef.current = null;
				preClampTopRef.current = null;
				lastListOffsetTopRef.current = null;
			} else {
				const minLen = Math.min(prevIds.length, nextIds.length);
				let firstDiff = minLen;
				for (let i = 0; i < minLen; i++) {
					if (prevIds[i] !== nextIds[i]) {
						firstDiff = i;
						break;
					}
				}
				recordedPrefixLimitRef.current = Math.min(recordedPrefixLimitRef.current, firstDiff);
				if ((estimatedInScrollRef.current?.size ?? 0) > nextIds.length || initialFlowUntilRef.current.size > nextIds.length) {
					const activeSet = new Set(nextIds);
					for (const id of estimatedInScrollRef.current!) {
						if (!activeSet.has(id)) estimatedInScrollRef.current!.delete(id);
					}
					for (const id of initialFlowUntilRef.current.keys()) {
						if (!activeSet.has(id)) initialFlowUntilRef.current.delete(id);
					}
				}
			}

			lastIdsRef.current = nextIds;
			applyLayoutWithAnchor(() => {
				layout.update(nextIds);
				if (!reversed && mountedItemMutated) {
					for (const id of mutatedMountedIds) {
						const el = itemElsRef.current.get(id);
						if (!el) continue;
						const r = el.getBoundingClientRect();
						if (r.width > 0 || r.height > 0) {
							layout.measure(id, r.height);
						}
					}
				}
				return true;
			}, mountedItemMutated, anchorAtOrigin && hadPrevItems);
			recordEstimatedItems(rangeRef.current.start);
		} else if (!reversed && mountedItemMutated) {
			applyLayoutWithAnchor(() => {
				let changed = false;
				for (const id of mutatedMountedIds) {
					const el = itemElsRef.current.get(id);
					if (!el) continue;
					const r = el.getBoundingClientRect();
					if (r.width > 0 || r.height > 0) {
						if (layout.measure(id, r.height)) changed = true;
					}
				}
				return changed;
			}, true, false);
		}
		lastItemsRef.current = items;

		if (!reversed && !isPureTailAppend && savedSubAnchor != null && rootRef.current != null && pendingScrollAdjustRef.current == null) {
			const container = scrollContainerRef.current;
			const stickyTop = getPakkiStickyTop(rootRef.current, container);
			const subDelta = computeVirtualSubAnchorDelta({
				container,
				root: rootRef.current,
				stickyInsetStart: stickyTop,
				itemElement: itemElsRef.current.get(savedSubAnchor.itemId) ?? null,
			}, savedSubAnchor);
			if (subDelta !== 0) {
				const ownerEl = itemElsRef.current.get(savedSubAnchor.itemId);
				if (ownerEl) {
					const r = ownerEl.getBoundingClientRect();
					if (r.width > 0 || r.height > 0) {
						layout.measure(savedSubAnchor.itemId, r.height);
					}
				}
				applyScrollDeltaNow(subDelta, false);
				measureViewport();
			}
		}
		refreshSubAnchor();
	}, [anchorAtOrigin, applyLayoutWithAnchor, applyScrollDeltaNow, items, layout, measureViewport, recordEstimatedItems, refreshSubAnchor, reversed, suspended]);

	useLayoutEffect(() => {
		if (!snapshotRef) return;
		snapshotRef.current = {
			layout,
			ids: lastIdsRef.current,
			viewport: viewportRef.current,
			estimatedInScroll: estimatedInScrollRef.current ?? undefined,
		};
		return () => { snapshotRef.current = null; };
	}, [layout, snapshotRef, range]);

	useEffect(() => {
		if (suspended) return;
		onVisibleRangeChange?.(range.start, range.end);
	}, [onVisibleRangeChange, range.end, range.start, suspended]);

	useLayoutEffect(() => {
		if (suspended) {
			pendingScrollAdjustRef.current = null;
			cancelInitialFlowStep();
			initialFlowUntilRef.current.clear();
			if (overscan && !reversed && range.end > range.start) {
				const { top, height } = viewportRef.current;
				const windowRange = layout.range(top, height, 0);
				resuming.current = true;
				if (windowRange.start !== range.start || windowRange.end !== range.end) {
					rangeRef.current = windowRange;
					setRange(windowRange);
				}
			}
			prevRangeStartRef.current = range.start;
			return;
		}
		const prevStart = prevRangeStartRef.current;
		prevRangeStartRef.current = range.start;
		if (!reversed && range.start < prevStart && viewportRef.current.top > 0) {
			const upper = Math.min(range.end, prevStart, items.length);
			const remountedMeasures: Array<{ id: string; height: number }> = [];
			for (let i = range.start; i < upper; i++) {
				const id = items[i]?.id;
				if (!id) continue;
				const el = itemElsRef.current.get(id);
				if (!el) continue;
				const r = el.getBoundingClientRect();
				if (r.width > 0 || r.height > 0) {
					remountedMeasures.push({ id, height: r.height });
				}
			}
			if (remountedMeasures.length > 0) {
				applyLayoutWithAnchor(() => {
					let changed = false;
					for (const m of remountedMeasures) {
						estimatedInScrollRef.current?.delete(m.id);
						initialFlowUntilRef.current.delete(m.id);
						if (layout.measure(m.id, m.height)) changed = true;
					}
					return changed;
				}, true, false, false);
			}
		}
		const pending = pendingScrollAdjustRef.current;
		if (pending) {
			pendingScrollAdjustRef.current = null;
			applyScrollDeltaNow(pending.delta, pending.reversedMode);
			measureViewport();
		}
	}, [applyScrollDeltaNow, cancelInitialFlowStep, items, layout, measureViewport, overscan, range, reversed, suspended]);

	useLayoutEffect(() => {
		if (suspended) return;
		const root = rootRef.current;
		if (!root) return;
		const onVirtualListAnchorShift = (rawEv: Event) => {
			const ev = rawEv as CustomEvent<{ itemId?: string; delta?: number }>;
			const delta = ev.detail?.delta;
			if (typeof delta !== 'number' || !Number.isFinite(delta) || Math.abs(delta) <= 0.5) return;
			ev.preventDefault();
			ev.stopPropagation();
			if (!scrollContainerRef.current) {
				scrollContainerRef.current = getPakkiScrollContainer(root.parentElement);
			}
			const itemId = ev.detail?.itemId;
			let changed = false;
			if (itemId) {
				const itemEl = itemElsRef.current.get(itemId);
				if (itemEl) {
					const r = itemEl.getBoundingClientRect();
					if (r.width > 0 || r.height > 0) {
						estimatedInScrollRef.current?.delete(itemId);
						initialFlowUntilRef.current.delete(itemId);
						changed = layout.measure(itemId, r.height);
					}
				}
			}
			applyScrollDeltaNow(delta, reversed);
			const live = readLiveViewport();
			if (live.hasRealLayout) {
				updateViewport(live.top, live.height, changed);
				refreshSubAnchor(live.containerMetrics);
			}
		};
		root.addEventListener('virtual-list-anchor-shift', onVirtualListAnchorShift);
		return () => {
			root.removeEventListener('virtual-list-anchor-shift', onVirtualListAnchorShift);
		};
	}, [applyScrollDeltaNow, layout, readLiveViewport, refreshSubAnchor, reversed, suspended, updateViewport]);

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
			resuming.current = false;
			scheduleMeasure();
		} else {
			measureViewport();
		}

		const scrollTarget = scrollContainer ?? window;
		const onScroll = () => {
			const prevTop = viewportRef.current.top;
			const live = readLiveViewport();
			if (!live.hasRealLayout) return;
			if (!reversed && live.top < prevTop && live.rootHeight < layout.totalHeight - 1) {
				if (preClampTopRef.current == null || prevTop > preClampTopRef.current) {
					preClampTopRef.current = prevTop;
				}
			} else {
				preClampTopRef.current = null;
			}
			const { start, end } = rangeRef.current;
			const totalItems = itemsRef.current.length;
			const startOffset = layout.offset(start);
			const endOffset = layout.offset(end);
			const missed = (start > 0 && live.top < startOffset) ||
				(end < totalItems && live.top + live.height > endOffset);
			if (missed) {
				flushSync(() => {
					updateViewport(live.top, live.height, false, 0);
				});
				refreshSubAnchor(live.containerMetrics);
				if (overscan > 0) scheduleMeasure();
				return;
			}
			const delta = live.top - prevTop;
			if (overscan > 0 && Math.abs(delta) > 4) {
				scrollDirRef.current = delta > 0 ? 1 : -1;
				if (scrollDirTimerRef.current != null) {
					window.clearTimeout(scrollDirTimerRef.current);
				}
				scrollDirTimerRef.current = window.setTimeout(() => {
					scrollDirTimerRef.current = null;
					scrollDirRef.current = 0;
				}, 240);
			}
			const edgeMargin = overscan > 0 ? Math.min(300, Math.round(live.height * 0.5)) : 0;
			const nearEdge = edgeMargin > 0 && (
				(start > 0 && live.top - startOffset < edgeMargin) ||
				(end < totalItems && endOffset - (live.top + live.height) < edgeMargin)
			);
			if (nearEdge) {
				flushSync(() => {
					updateViewport(live.top, live.height, false);
				});
			} else {
				updateViewport(live.top, live.height, false);
			}
			refreshSubAnchor(live.containerMetrics);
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
				const estSet = estimatedInScrollRef.current!;
				for (const entry of entries) {
					const target = entry.target as HTMLElement;
					const id = target.dataset.virtualItem;
					if (!id) {
						viewportNeedsMeasure = true;
						continue;
					}
					const size = entry.borderBoxSize?.[0];
					const rect = size ? { width: size.inlineSize, height: size.blockSize } : target.getBoundingClientRect();
					if (rect.width === 0 && rect.height === 0) continue;
					const creditedEstimate = estSet.delete(id);
					if (!reversed && initialFlowUntilRef.current.delete(id) && !creditedEstimate && !layout.hasMeasured(id)) {
						if (layout.measure(id, rect.height)) freshChanged = true;
					} else {
						initialFlowUntilRef.current.delete(id);
						anchoredMeasures.push({ id, height: rect.height });
					}
				}
				if (viewportNeedsMeasure && !reversed) {
					const live = readLiveViewport();
					if (live.hasRealLayout) {
						const curScrollTop = readCurrentScrollTop(scrollContainer);
						const curListOffsetTop = curScrollTop - live.top;
						const prevListOffsetTop = lastListOffsetTopRef.current;
						const prevViewportTop = viewportRef.current.top;
						const stickyTop = getPakkiStickyTop(root, scrollContainer);
						lastListOffsetTopRef.current = curListOffsetTop;
						if (prevListOffsetTop != null && prevViewportTop + stickyTop > 0 && curScrollTop > 0) {
							const aboveDelta = curListOffsetTop - prevListOffsetTop;
							const uncompensated = prevViewportTop - live.top;
							if (Math.abs(aboveDelta) > 0.5 && Math.abs(uncompensated) > 0.5 && Math.sign(aboveDelta) === Math.sign(uncompensated)) {
								const rawDelta = Math.abs(uncompensated) < Math.abs(aboveDelta) ? uncompensated : aboveDelta;
								const clampedAbove = rawDelta < 0 ? Math.max(rawDelta, -curScrollTop) : rawDelta;
								if (Math.abs(clampedAbove) > 0.5) {
									applyScrollDeltaNow(clampedAbove, false);
									const afterLive = readLiveViewport();
									if (afterLive.hasRealLayout) {
										lastListOffsetTopRef.current = readCurrentScrollTop(scrollContainer) - afterLive.top;
									}
								}
							}
						}
					}
				}
				if (anchoredMeasures.length > 0) {
					applyLayoutWithAnchor(() => {
						let changed = false;
						for (const item of anchoredMeasures) {
							if (layout.measure(item.id, item.height)) changed = true;
						}
						return changed || freshChanged;
					}, true, false, true);
					refreshSubAnchor();
				} else if (freshChanged) {
					const live = readLiveViewport();
					if (live.hasRealLayout) {
						updateViewport(live.top, live.height, true);
						refreshSubAnchor();
					}
				}
				if (viewportNeedsMeasure && !anchoredMeasures.length && !freshChanged) measureViewport();
			})
			: null;

		if (ro) {
			resizeObserverRef.current = ro;
			ro.observe(root);
			if (scrollContainer) ro.observe(scrollContainer);
			for (const target of collectAboveListObservedTargets(root, scrollContainer)) {
				ro.observe(target);
			}
			for (const el of itemElsRef.current.values()) {
				ro.observe(el);
			}
			if (initialFlowUntilRef.current.size > 0) {
				scheduleInitialFlowStep();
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
			if (scrollDirTimerRef.current != null) {
				window.clearTimeout(scrollDirTimerRef.current);
				scrollDirTimerRef.current = null;
			}
			scrollDirRef.current = 0;
			lastListOffsetTopRef.current = null;
			cancelInitialFlowStep();
			scrollTarget.removeEventListener('scroll', onScroll);
			window.removeEventListener('resize', onWindowResize);
			root.removeEventListener('virtual-list-focus', onVirtualListFocus);
			ro?.disconnect();
			if (resizeObserverRef.current === ro) {
				resizeObserverRef.current = null;
			}
		};
	}, [applyLayoutWithAnchor, applyScrollDeltaNow, cancelInitialFlowStep, layout, measureViewport, overscan, readLiveViewport, refreshSubAnchor, reversed, scheduleInitialFlowStep, suspended, updateViewport]);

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
		if (!reversed && !layout.hasMeasured(id) && !estimatedInScrollRef.current!.has(id)) {
			initialFlowUntilRef.current.set(id, initialFlowTickRef.current + 2);
			scheduleInitialFlowStep();
		}
		resizeObserverRef.current?.observe(el);
		return () => {
			resizeObserverRef.current?.unobserve(el);
			itemElsRef.current.delete(id);
			initialFlowUntilRef.current.delete(id);
		};
	}, [layout, reversed, scheduleInitialFlowStep]);

	if (suspended) return null;

	const visibleRows: VisibleRow<T>[] = [];
	const previous = lastIdsRef.current;
	const added = items.length - previous.length;
	let indexShift = 0;
	if (
		previous.length > 0
		&& range.end > range.start
		&& (reversed || range.start > 0 || viewportRef.current.top > 0)
	) {
		const prevStartId = previous[range.start];
		if (prevStartId != null && items[range.start]?.id !== prevStartId) {
			const shiftedIdx = items.findIndex((item) => item.id === prevStartId);
			if (shiftedIdx > range.start) {
				indexShift = shiftedIdx - range.start;
			}
		}
	}
	const prepending = indexShift === 0 && added > 0 && range.start === 0 && range.end === previous.length &&
		previous.length > 0 && items[added]?.id === previous[0];
	const renderStart = Math.min(items.length, range.start + indexShift);
	const rawEnd = prepending
		? Math.min(items.length, range.end + Math.ceil((viewportRef.current.height + overscan) / Math.max(1, estimatedHeight + gap)))
		: range.end;
	const end = Math.min(items.length, rawEnd + indexShift);
	const shiftStep = Math.max(1, estimatedHeight + gap);
	const renderOffset = (idx: number): number => (
		indexShift > 0
			? layout.offset(Math.max(0, idx - indexShift)) + indexShift * shiftStep
			: layout.offset(idx)
	);
	const renderTotalHeight = indexShift > 0
		? layout.totalHeight + indexShift * shiftStep
		: layout.totalHeight;
	const activePinnedId = focusedId ?? pinnedItemId ?? null;
	const focusedIdx = activePinnedId ? items.findIndex((item) => item.id === activePinnedId) : -1;

	if (focusedIdx !== -1 && focusedIdx < renderStart) {
		visibleRows.push({
			item: items[focusedIdx]!,
			index: focusedIdx,
			gapBefore: renderOffset(focusedIdx),
		});
	}

	const cursorOffset = focusedIdx !== -1 && focusedIdx < renderStart
		? renderOffset(focusedIdx + 1)
		: 0;

	for (let i = renderStart; i < end; i++) {
		const item = items[i];
		if (!item) continue;
		visibleRows.push({
			item,
			index: i,
			gapBefore: i === renderStart ? Math.max(0, renderOffset(i) - cursorOffset) : 0,
		});
	}

	if (focusedIdx !== -1 && focusedIdx >= end) {
		const afterEndOffset = renderOffset(end);
		const focusedOffset = renderOffset(focusedIdx);
		visibleRows.push({
			item: items[focusedIdx]!,
			index: focusedIdx,
			gapBefore: Math.max(0, focusedOffset - afterEndOffset),
		});
	}

	const lastRenderedIdx = Math.max(end, focusedIdx + 1);
	const bottomSpacerHeight = Math.max(0, renderTotalHeight - renderOffset(lastRenderedIdx));

	return h('div', {
		ref: rootRef,
		'data-virtual-list': '',
		'data-total-items': String(items.length),
		className: cx(styles.virtualListRoot, className),
		style: !reversed && range.start > 0 ? { minHeight: layout.totalHeight, ...style } : style,
	},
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
