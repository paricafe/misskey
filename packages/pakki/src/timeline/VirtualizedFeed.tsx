/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { getShellScrollElement } from '@/core/router.js';
import { cx } from '@/shell/h.js';
import { VirtualLayoutEngine } from '@/timeline/fenwick-tree.js';
import styles from '@/timeline/timeline.module.scss';

function findScrollAncestor(start: HTMLElement | null): HTMLElement | null {
	const shell = getShellScrollElement();
	if (shell && (!start || shell.contains(start))) return shell;
	let cur = start?.parentElement ?? null;
	while (cur) {
		const cs = window.getComputedStyle(cur);
		if (cs.overflowY === 'auto' || cs.overflowY === 'scroll') {
			return cur;
		}
		cur = cur.parentElement;
	}
	return shell;
}

export function VirtualizedFeed<T extends { id: string }>({
	items,
	estimatedHeight = 132,
	overscan = 600,
	canLoadMore = false,
	onLoadMore,
	onAtTop,
	onAtTopChange,
	renderItem,
}: {
	items: readonly T[];
	estimatedHeight?: number;
	overscan?: number;
	canLoadMore?: boolean;
	onLoadMore?: () => void;
	onAtTop?: () => void;
	onAtTopChange?: (atTop: boolean) => void;
	renderItem: (item: T, index: number) => ReactNode;
}) {
	const rootRef = useRef<HTMLDivElement | null>(null);
	const sentinelRef = useRef<HTMLDivElement | null>(null);
	const scrollerRef = useRef<HTMLElement | null>(null);
	const engineRef = useRef<VirtualLayoutEngine | null>(null);
	if (!engineRef.current) {
		engineRef.current = new VirtualLayoutEngine(estimatedHeight);
	}
	const engine = engineRef.current;

	const ids = useMemo(() => items.map((item) => item.id), [items]);
	useMemo(() => {
		engine.updateIds(ids);
	}, [engine, ids]);

	const [viewport, setViewport] = useState({ top: 0, height: 860 });
	const [layoutRev, setLayoutRev] = useState(0);
	const [focusedId, setFocusedId] = useState<string | null>(null);

	const rowElsRef = useRef(new Map<string, HTMLElement>());
	const observerRef = useRef<ResizeObserver | null>(null);
	const pendingMeasuresRef = useRef(new Map<string, number>());
	const measureRafRef = useRef<number | null>(null);
	const viewportRafRef = useRef<number | null>(null);
	const lastLoadMoreAtRef = useRef(0);

	const onLoadMoreRef = useRef(onLoadMore);
	const canLoadMoreRef = useRef(canLoadMore);
	const onAtTopRef = useRef(onAtTop);
	const onAtTopChangeRef = useRef(onAtTopChange);
	onLoadMoreRef.current = onLoadMore;
	canLoadMoreRef.current = canLoadMore;
	onAtTopRef.current = onAtTop;
	onAtTopChangeRef.current = onAtTopChange;

	const updateViewportNow = useCallback(() => {
		const root = rootRef.current;
		if (!root) return;
		const scroller = scrollerRef.current ?? findScrollAncestor(root);
		scrollerRef.current = scroller;
		const rootRect = root.getBoundingClientRect();
		if (rootRect.width === 0 && rootRect.height === 0) return;
		const containerTop = scroller ? scroller.getBoundingClientRect().top + scroller.clientTop : 0;
		const nextTop = containerTop - rootRect.top;
		const nextHeight = scroller?.clientHeight ?? window.innerHeight;
		setViewport((prev) => (prev.top === nextTop && prev.height === nextHeight ? prev : { top: nextTop, height: nextHeight }));
		const atTop = nextTop <= 4;
		onAtTopChangeRef.current?.(atTop);
		if (atTop) {
			onAtTopRef.current?.();
		}
	}, []);

	const flushMeasures = useCallback(() => {
		measureRafRef.current = null;
		const batch = pendingMeasuresRef.current;
		if (batch.size === 0) return;
		const scroller = scrollerRef.current;
		const top = viewport.top;
		const anchor = top > 0 ? engine.anchor(top) : null;
		const beforeOffset = anchor ? engine.position(anchor) : null;

		let changed = false;
		for (const [id, height] of batch.entries()) {
			if (engine.measure(id, height)) {
				changed = true;
			}
		}
		batch.clear();

		if (changed) {
			if (anchor && beforeOffset != null && scroller) {
				const afterOffset = engine.position(anchor);
				if (afterOffset != null && Math.abs(afterOffset - beforeOffset) >= 0.5) {
					scroller.scrollTop += afterOffset - beforeOffset;
				}
			}
			setLayoutRev((v) => v + 1);
		}
	}, [engine, viewport.top]);

	const scheduleMeasure = useCallback((id: string, height: number) => {
		pendingMeasuresRef.current.set(id, height);
		if (measureRafRef.current == null) {
			measureRafRef.current = window.requestAnimationFrame(flushMeasures);
		}
	}, [flushMeasures]);

	useEffect(() => {
		const obs = new ResizeObserver((entries) => {
			for (const entry of entries) {
				const target = entry.target as HTMLElement;
				const id = target.dataset.virtualItem;
				if (!id || target.dataset.pakkiAnimating === 'true') continue;
				const h = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height;
				scheduleMeasure(id, h);
			}
		});
		observerRef.current = obs;
		for (const el of rowElsRef.current.values()) {
			obs.observe(el);
		}
		const rootEl = rootRef.current;
		const onRemeasure = (ev: Event) => {
			const target = (ev.target as HTMLElement | null)?.closest?.<HTMLElement>('[data-virtual-item]');
			const id = target?.dataset.virtualItem;
			if (!target || !id) return;
			const h = target.getBoundingClientRect().height;
			if (h > 0) scheduleMeasure(id, h);
		};
		rootEl?.addEventListener('pakki:virtual-remeasure', onRemeasure);
		return () => {
			obs.disconnect();
			observerRef.current = null;
			rootEl?.removeEventListener('pakki:virtual-remeasure', onRemeasure);
			if (measureRafRef.current != null) {
				window.cancelAnimationFrame(measureRafRef.current);
				measureRafRef.current = null;
			}
		};
	}, [scheduleMeasure]);

	useEffect(() => {
		const root = rootRef.current;
		const scroller = findScrollAncestor(root);
		scrollerRef.current = scroller;
		updateViewportNow();

		const onScrollOrResize = () => {
			if (viewportRafRef.current != null) return;
			viewportRafRef.current = window.requestAnimationFrame(() => {
				viewportRafRef.current = null;
				updateViewportNow();
			});
		};

		const scrollTarget = scroller ?? window;
		scrollTarget.addEventListener('scroll', onScrollOrResize, { passive: true });
		window.addEventListener('resize', onScrollOrResize, { passive: true });
		return () => {
			scrollTarget.removeEventListener('scroll', onScrollOrResize);
			window.removeEventListener('resize', onScrollOrResize);
			if (viewportRafRef.current != null) {
				window.cancelAnimationFrame(viewportRafRef.current);
				viewportRafRef.current = null;
			}
		};
	}, [updateViewportNow]);

	useEffect(() => {
		const sentinel = sentinelRef.current;
		if (!sentinel || !canLoadMore) return;
		const io = new IntersectionObserver((entries) => {
			const scroller = scrollerRef.current;
			const nearBottom = !scroller || (scroller.scrollHeight - (scroller.scrollTop + scroller.clientHeight) <= 240);
			const now = window.performance.now();
			if (entries.some((e) => e.isIntersecting) && canLoadMoreRef.current && nearBottom && now - lastLoadMoreAtRef.current >= 120) {
				lastLoadMoreAtRef.current = now;
				onLoadMoreRef.current?.();
			}
		}, { root: scrollerRef.current, rootMargin: '0px' });
		io.observe(sentinel);
		return () => io.disconnect();
	}, [canLoadMore]);

	const setRowRef = useCallback((id: string, el: HTMLDivElement | null) => {
		const map = rowElsRef.current;
		const prev = map.get(id);
		if (prev && prev !== el) {
			observerRef.current?.unobserve(prev);
			map.delete(id);
		}
		if (el && prev !== el) {
			map.set(id, el);
			observerRef.current?.observe(el);
			const h = el.getBoundingClientRect().height;
			if (h > 0) scheduleMeasure(id, h);
		}
	}, [scheduleMeasure]);

	const visibleSlice = useMemo(() => {
		void layoutRev;
		const r = engine.range(viewport.top, viewport.height, overscan);
		const indices = new Set<number>();
		for (let i = r.start; i < r.end; i++) indices.add(i);
		if (focusedId != null) {
			const idx = items.findIndex((x) => x.id === focusedId);
			if (idx >= 0) indices.add(idx);
		}
		const sorted = [...indices].sort((a, b) => a - b);
		let prevEnd = 0;
		const rows = sorted.map((index) => {
			const gapBefore = Math.max(0, engine.offset(index) - prevEnd);
			prevEnd = engine.offset(index + 1);
			return { item: items[index], index, gapBefore };
		});
		const lastIdx = sorted.at(-1) ?? -1;
		const bottom = Math.max(0, engine.totalHeight - engine.offset(lastIdx + 1));
		return { rows, bottom };
	}, [engine, focusedId, items, layoutRev, overscan, viewport.height, viewport.top]);

	return (
		<div ref={rootRef} data-virtual-list="" data-total-items={items.length} className={styles.notes}>
			{visibleSlice.rows.map(({ item, index, gapBefore }) => (
				<RowSlot
					key={item.id}
					id={item.id}
					gapBefore={gapBefore}
					setRowRef={setRowRef}
					onFocusItem={setFocusedId}
					onBlurItem={(ev) => {
						if (ev.relatedTarget instanceof Node && ev.currentTarget.contains(ev.relatedTarget)) return;
						setFocusedId((cur) => (cur === item.id ? null : cur));
					}}
				>
					{renderItem(item, index)}
				</RowSlot>
			))}
			{visibleSlice.bottom > 0 && <div aria-hidden="true" style={{ height: `${visibleSlice.bottom}px` }} />}
			{canLoadMore && <div ref={sentinelRef} aria-hidden="true" style={{ height: '1px' }} />}
		</div>
	);
}

const RowSlot = memo(({
	id,
	gapBefore,
	setRowRef,
	onFocusItem,
	onBlurItem,
	children,
}: {
	id: string;
	gapBefore: number;
	setRowRef: (id: string, el: HTMLDivElement | null) => void;
	onFocusItem: (id: string) => void;
	onBlurItem: (ev: React.FocusEvent<HTMLDivElement>) => void;
	children: ReactNode;
}) => (
	<>
		{gapBefore > 0 && <div aria-hidden="true" style={{ height: `${gapBefore}px` }} />}
		<div
			ref={(el) => setRowRef(id, el)}
			data-virtual-item={id}
			data-scroll-anchor={id}
			className={cx(styles.itemWrap)}
			onFocus={() => onFocusItem(id)}
			onBlur={onBlurItem}
		>
			{children}
		</div>
	</>
));
