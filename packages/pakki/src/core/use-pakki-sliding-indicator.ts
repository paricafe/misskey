/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
	cancelPakkiWaapi,
	runPakkiWaapi,
	usePakkiAnimated,
} from './pakki-choreography.js';
import { schedulePakkiEnterFrame } from './pakki-motion.js';
import type { CSSProperties, RefObject } from 'react';

export type PakkiIndicatorAxis = 'x' | 'y' | 'xy';
export type PakkiIndicatorSizeMode = 'dimensions' | 'scaleX';

export type PakkiIndicatorBox = {
	x: number;
	y: number;
	w: number;
	h: number;
};

export type UsePakkiSlidingIndicatorOptions = {
	containerRef: RefObject<HTMLElement | null>;
	itemRefs: RefObject<Map<string, HTMLElement>>;
	activeKey: string | null | undefined;
	axis?: PakkiIndicatorAxis;
	sizeMode?: PakkiIndicatorSizeMode;
	scaleBasePx?: number;
	animated?: boolean;
	layoutKey?: string | number | boolean | null;
	inset?: { x?: number; y?: number };
	impulseStrength?: number;
};

export type UsePakkiSlidingIndicatorResult = {
	box: PakkiIndicatorBox | null;
	visible: boolean;
	ready: boolean;
	direction: -1 | 0 | 1;
	indicatorRef: RefObject<HTMLDivElement | null>;
	impulseRef: RefObject<HTMLElement | null>;
	style: CSSProperties;
	measure: () => void;
};

function measureOffsetToContainer(item: HTMLElement, container: HTMLElement): { x: number; y: number } | null {
	let cur: HTMLElement | null = item;
	let x = 0;
	let y = 0;
	let guard = 0;
	while (cur && cur !== container && guard < 16) {
		x += cur.offsetLeft;
		y += cur.offsetTop;
		const parent = cur.offsetParent as HTMLElement | null;
		if (!parent) {
			return null;
		}
		if (parent === container) {
			return { x, y };
		}
		if (!container.contains(parent)) {
			return null;
		}
		cur = parent;
		guard += 1;
	}
	return null;
}

function measureItemBox(
	item: HTMLElement,
	container: HTMLElement,
	inset?: { x?: number; y?: number },
): PakkiIndicatorBox {
	const insetX = inset?.x ?? 0;
	const insetY = inset?.y ?? 0;

	if (item.offsetParent === container) {
		return {
			x: item.offsetLeft + insetX,
			y: item.offsetTop + insetY,
			w: Math.max(0, item.offsetWidth - insetX * 2),
			h: Math.max(0, item.offsetHeight - insetY * 2),
		};
	}

	const containerRect = container.getBoundingClientRect();
	const itemRect = item.getBoundingClientRect();
	if ((containerRect.width > 0 || containerRect.height > 0) && (itemRect.width > 0 || itemRect.height > 0)) {
		return {
			x: itemRect.left - containerRect.left + container.scrollLeft + insetX,
			y: itemRect.top - containerRect.top + container.scrollTop + insetY,
			w: Math.max(0, itemRect.width - insetX * 2),
			h: Math.max(0, itemRect.height - insetY * 2),
		};
	}

	const chain = measureOffsetToContainer(item, container);
	return {
		x: (chain?.x ?? item.offsetLeft) + insetX,
		y: (chain?.y ?? item.offsetTop) + insetY,
		w: Math.max(0, item.offsetWidth - insetX * 2),
		h: Math.max(0, item.offsetHeight - insetY * 2),
	};
}

function isBoxVisible(box: PakkiIndicatorBox | null, axis: PakkiIndicatorAxis): boolean {
	if (!box) return false;
	if (axis === 'x') return box.w > 0;
	if (axis === 'y') return box.h > 0;
	return box.w > 0 && box.h > 0;
}

export function usePakkiSlidingIndicator(
	options: UsePakkiSlidingIndicatorOptions,
): UsePakkiSlidingIndicatorResult {
	const {
		containerRef,
		itemRefs,
		activeKey,
		axis = 'xy',
		sizeMode = 'dimensions',
		scaleBasePx = 100,
		layoutKey = null,
		inset,
		impulseStrength = 0,
	} = options;

	const animated = usePakkiAnimated(options.animated);
	const indicatorRef = useRef<HTMLDivElement | null>(null);
	const impulseRef = useRef<HTMLElement | null>(null);
	const [box, setBox] = useState<PakkiIndicatorBox | null>(null);
	const [ready, setReady] = useState(false);
	const [direction, setDirection] = useState<-1 | 0 | 1>(0);
	const prevBoxRef = useRef<PakkiIndicatorBox | null>(null);
	const readyTimerRef = useRef<(() => void) | null>(null);
	const impulseAnimRef = useRef<Animation | null>(null);

	const insetX = inset?.x ?? 0;
	const insetY = inset?.y ?? 0;

	const measure = useCallback(() => {
		const container = containerRef.current;
		const item = activeKey ? itemRefs.current.get(activeKey) ?? null : null;
		if (!container || !item) {
			readyTimerRef.current?.();
			readyTimerRef.current = null;
			prevBoxRef.current = null;
			setReady(false);
			setBox(null);
			return;
		}
		const nextBox = measureItemBox(item, container, { x: insetX, y: insetY });
		const nextVisible = isBoxVisible(nextBox, axis);
		const prevBox = prevBoxRef.current;

		setBox((prev) => {
			if (prev && prev.x === nextBox.x && prev.y === nextBox.y && prev.w === nextBox.w && prev.h === nextBox.h) {
				return prev;
			}
			return nextBox;
		});

		if (nextVisible && prevBox && isBoxVisible(prevBox, axis)) {
			const primaryDelta = axis === 'x' ? nextBox.x - prevBox.x : nextBox.y - prevBox.y;
			const nextDir: -1 | 0 | 1 = Math.abs(primaryDelta) < 1 ? 0 : (primaryDelta > 0 ? 1 : -1);
			setDirection(nextDir);

			if (
				animated
				&& impulseStrength > 0
				&& Math.abs(primaryDelta) >= 4
				&& sizeMode === 'dimensions'
				&& impulseRef.current
				&& typeof impulseRef.current.animate === 'function'
			) {
				cancelPakkiWaapi(impulseAnimRef.current);
				const stretch = 1 + Math.min(impulseStrength, Math.abs(primaryDelta) / 260);
				const peakTransform = axis === 'x'
					? `scaleX(${stretch.toFixed(3)}) scaleY(0.9)`
					: `scaleY(${stretch.toFixed(3)}) scaleX(0.94)`;
				impulseAnimRef.current = runPakkiWaapi(impulseRef.current, [
					{ transform: 'scale(1)' },
					{ transform: peakTransform, offset: 0.34 },
					{ transform: 'scale(1)' },
				], {
					duration: 240,
					easing: 'cubic-bezier(0.22, 1.24, 0.36, 1)',
				});
			}
		}

		if (nextVisible) {
			prevBoxRef.current = nextBox;
			if (!ready) {
				if (!animated) {
					setReady(true);
				} else if (!readyTimerRef.current) {
					readyTimerRef.current = schedulePakkiEnterFrame(() => {
						readyTimerRef.current = null;
						setReady(true);
					});
				}
			}
		} else {
			readyTimerRef.current?.();
			readyTimerRef.current = null;
			prevBoxRef.current = null;
			setReady(false);
		}
	}, [activeKey, animated, axis, containerRef, impulseStrength, insetX, insetY, itemRefs, ready, sizeMode]);

	useLayoutEffect(() => {
		measure();
	}, [measure, layoutKey]);

	useEffect(() => {
		const container = containerRef.current;
		const cleanups: (() => void)[] = [];
		if (container && typeof ResizeObserver !== 'undefined') {
			const observer = new ResizeObserver(() => {
				measure();
			});
			observer.observe(container);
			const activeItem = activeKey ? itemRefs.current.get(activeKey) : null;
			if (activeItem) observer.observe(activeItem);
			cleanups.push(() => observer.disconnect());
		}
		if (typeof window !== 'undefined') {
			window.addEventListener('resize', measure, { passive: true });
			cleanups.push(() => window.removeEventListener('resize', measure));
		}
		return () => {
			for (const cleanup of cleanups) cleanup();
		};
	}, [activeKey, containerRef, itemRefs, measure]);

	useEffect(() => () => {
		readyTimerRef.current?.();
		readyTimerRef.current = null;
		cancelPakkiWaapi(impulseAnimRef.current);
		impulseAnimRef.current = null;
	}, []);

	const visible = isBoxVisible(box, axis);

	const style: CSSProperties = (() => {
		if (!box || !visible) {
			return {
				opacity: 0,
				pointerEvents: 'none',
			};
		}
		if (sizeMode === 'scaleX') {
			const base = scaleBasePx > 0 ? scaleBasePx : 1;
			return {
				opacity: 1,
				transform: `translate3d(${box.x}px, 0, 0) scaleX(${(box.w / base).toFixed(4)})`,
				transition: ready && animated ? undefined : 'none',
			};
		}
		const baseTransform = axis === 'x'
			? `translate3d(${box.x}px, 0, 0)`
			: axis === 'y'
				? `translate3d(0, ${box.y}px, 0)`
				: `translate3d(${box.x}px, ${box.y}px, 0)`;
		return {
			opacity: 1,
			width: box.w > 0 ? `${box.w}px` : undefined,
			height: box.h > 0 ? `${box.h}px` : undefined,
			transform: baseTransform,
			transition: ready && animated ? undefined : 'none',
		};
	})();

	return {
		box,
		visible,
		ready,
		direction,
		indicatorRef,
		impulseRef,
		style,
		measure,
	};
}
