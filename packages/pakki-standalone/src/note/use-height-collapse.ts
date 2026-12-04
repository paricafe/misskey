/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { getScrollContainer } from '@@/js/scroll.js';
import { easeOutQuart, runPakkiTween, shouldAnimatePakki, type PakkiMotionHandle } from '@/core/motion.js';
import { getShellScrollElement, subscribeRoute } from '@/core/router.js';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export type UseHeightCollapseOptions = {
	elRef: RefObject<HTMLElement | null>;
	collapsed: boolean;
	resetKey?: string;
	collapsedEm?: number;
	expandDurationMs?: number;
	collapseDurationMs?: number;
};

export type UseHeightCollapseResult = {
	isAnimating: boolean;
	prepareTransition: () => void;
	cancelImmediately: () => void;
};

function clearInlineStyles(el: HTMLElement | null): void {
	if (!el) return;
	el.style.height = '';
	el.style.maxHeight = '';
	el.style.overflow = '';
}

export function useHeightCollapse(options: UseHeightCollapseOptions): UseHeightCollapseResult {
	const { elRef, collapsed, resetKey } = options;
	const collapsedEm = options.collapsedEm ?? 9;
	const expandDuration = options.expandDurationMs ?? 340;
	const collapseDuration = options.collapseDurationMs ?? 300;

	const [isAnimating, setIsAnimating] = useState(false);

	const activeMotionRef = useRef<PakkiMotionHandle | null>(null);
	const runGenerationRef = useRef(0);
	const currentVisualHeightRef = useRef<number | null>(null);
	const pendingSnapshotRef = useRef<{ height: number; top: number } | null>(null);
	const activeVirtualItemRef = useRef<HTMLElement | null>(null);
	const prevCollapsedRef = useRef(collapsed);
	const prevResetKeyRef = useRef(resetKey);

	const lockVirtualItem = useCallback((el: HTMLElement | null) => {
		const vItem = el?.closest<HTMLElement>('[data-virtual-item]') ?? null;
		if (activeVirtualItemRef.current && activeVirtualItemRef.current !== vItem) {
			delete activeVirtualItemRef.current.dataset.pakkiAnimating;
			activeVirtualItemRef.current.dispatchEvent(new CustomEvent('pakki:virtual-remeasure', { bubbles: true }));
		}
		activeVirtualItemRef.current = vItem;
		if (vItem) {
			vItem.dataset.pakkiAnimating = 'true';
		}
	}, []);

	const unlockVirtualItem = useCallback(() => {
		const vItem = activeVirtualItemRef.current;
		if (!vItem) return;
		activeVirtualItemRef.current = null;
		delete vItem.dataset.pakkiAnimating;
		if (vItem.isConnected) {
			vItem.dispatchEvent(new CustomEvent('pakki:virtual-remeasure', { bubbles: true }));
		}
	}, []);

	const cancelMotion = useCallback(() => {
		if (activeMotionRef.current) {
			activeMotionRef.current.cancel();
			activeMotionRef.current = null;
		}
	}, []);

	const cancelImmediately = useCallback(() => {
		runGenerationRef.current += 1;
		cancelMotion();
		currentVisualHeightRef.current = null;
		pendingSnapshotRef.current = null;
		setIsAnimating(false);
		clearInlineStyles(elRef.current);
		unlockVirtualItem();
	}, [cancelMotion, elRef, unlockVirtualItem]);

	const measureCollapsedHeight = useCallback((el: HTMLElement): number => {
		const fontSize = Number.parseFloat(window.getComputedStyle(el).fontSize);
		const px = Number.isFinite(fontSize) && fontSize > 0 ? fontSize * collapsedEm : 144;
		return Math.round(px);
	}, [collapsedEm]);

	const prepareTransition = useCallback(() => {
		const el = elRef.current;
		if (!el || !shouldAnimatePakki()) {
			pendingSnapshotRef.current = null;
			return;
		}
		const rect = el.getBoundingClientRect();
		pendingSnapshotRef.current = {
			height: currentVisualHeightRef.current ?? rect.height,
			top: rect.top,
		};
	}, [elRef]);

	useIsomorphicLayoutEffect(() => {
		if (prevResetKeyRef.current !== resetKey) {
			prevResetKeyRef.current = resetKey;
			prevCollapsedRef.current = collapsed;
			cancelImmediately();
			return;
		}
		if (prevCollapsedRef.current === collapsed) return;
		prevCollapsedRef.current = collapsed;

		const snapshot = pendingSnapshotRef.current;
		pendingSnapshotRef.current = null;

		const el = elRef.current;
		if (!el || !shouldAnimatePakki()) {
			cancelImmediately();
			return;
		}

		const token = ++runGenerationRef.current;
		cancelMotion();

		if (!collapsed) {
			const fromHeight = currentVisualHeightRef.current ?? snapshot?.height ?? measureCollapsedHeight(el);
			el.style.maxHeight = 'none';
			el.style.overflow = 'clip';
			el.style.height = 'auto';
			const targetHeight = Math.max(fromHeight, el.scrollHeight);
			if (targetHeight <= fromHeight + 1) {
				cancelImmediately();
				return;
			}
			lockVirtualItem(el);
			setIsAnimating(true);
			el.style.height = `${fromHeight.toFixed(1)}px`;
			activeMotionRef.current = runPakkiTween({
				durationMs: expandDuration,
				from: fromHeight,
				to: targetHeight,
				easing: easeOutQuart,
				onUpdate: (nextH) => {
					if (token !== runGenerationRef.current || !elRef.current?.isConnected) {
						cancelImmediately();
						return;
					}
					currentVisualHeightRef.current = nextH;
					elRef.current.style.height = `${nextH.toFixed(1)}px`;
				},
				onComplete: () => {
					if (token === runGenerationRef.current) {
						cancelImmediately();
					}
				},
			});
			return;
		}

		let fromHeight: number;
		let startTop: number;
		if (snapshot) {
			fromHeight = currentVisualHeightRef.current ?? snapshot.height;
			startTop = snapshot.top;
		} else {
			el.style.maxHeight = 'none';
			el.style.overflow = 'clip';
			el.style.height = 'auto';
			const rect = el.getBoundingClientRect();
			fromHeight = currentVisualHeightRef.current ?? rect.height;
			startTop = rect.top;
		}

		el.style.maxHeight = 'none';
		el.style.overflow = 'clip';
		el.style.height = `${fromHeight.toFixed(1)}px`;

		const targetHeight = Math.min(fromHeight, measureCollapsedHeight(el));
		if (fromHeight <= targetHeight + 1) {
			cancelImmediately();
			return;
		}

		const scroller = getScrollContainer(el) ?? getShellScrollElement();
		const scrollerTop = scroller && scroller !== window.document.documentElement && scroller !== window.document.body
			? scroller.getBoundingClientRect().top
			: 0;
		const relTop = startTop - scrollerTop;
		let remainingScroll = scroller && relTop < 16
			? Math.min(fromHeight - targetHeight, Math.max(0, 16 - relTop))
			: 0;

		lockVirtualItem(el);
		setIsAnimating(true);

		let prevH = fromHeight;
		activeMotionRef.current = runPakkiTween({
			durationMs: collapseDuration,
			from: fromHeight,
			to: targetHeight,
			easing: easeOutQuart,
			onUpdate: (nextH) => {
				if (token !== runGenerationRef.current || !elRef.current?.isConnected) {
					cancelImmediately();
					return;
				}
				if (remainingScroll > 0 && scroller) {
					const dH = prevH - nextH;
					if (dH > 0) {
						const step = Math.min(dH, remainingScroll);
						remainingScroll -= step;
						scroller.scrollTop = Math.max(0, scroller.scrollTop - step);
					}
				}
				prevH = nextH;
				currentVisualHeightRef.current = nextH;
				elRef.current.style.height = `${nextH.toFixed(1)}px`;
			},
			onComplete: () => {
				if (token === runGenerationRef.current) {
					cancelImmediately();
				}
			},
		});
	}, [cancelImmediately, cancelMotion, collapseDuration, collapsed, elRef, expandDuration, lockVirtualItem, measureCollapsedHeight, resetKey]);

	useEffect(() => {
		const unsubRoute = subscribeRoute(() => {
			cancelImmediately();
		});
		return () => {
			unsubRoute();
			cancelImmediately();
		};
	}, [cancelImmediately]);

	return {
		isAnimating,
		prepareTransition,
		cancelImmediately,
	};
}
