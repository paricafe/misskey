/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { cx, h } from '../shell/h.js';
import { pakkiI18n } from '../core/runtime.js';
import { easeOutCubic, runPakkiTween, shouldAnimatePakki } from '../core/pakki-motion.js';
import type { PakkiMotionHandle } from '../core/pakki-motion.js';
import { PakkiLoading } from './PakkiLoading.js';
import { getPakkiHorizontalSwipeActive, getPakkiScrollContainer } from './shared-gesture-state.js';
import styles from './pakki-ui-layout.module.scss';

export type PakkiPullToRefreshProps = {
	refresher?: () => Promise<void>;
	onRefresh?: () => void;
	children?: ReactNode;
	className?: string;
	style?: CSSProperties;
};

const SCROLL_STOP = 10;
const FIRE_THRESHOLD = 200;
const RELEASE_TRANSITION_DURATION = 220;
const PULL_BRAKE_BASE = 1.5;
const PULL_BRAKE_FACTOR = 170;

export function calcPakkiPullFrameHeight(pullDistance: number): number {
	return Math.round(pullDistance / (PULL_BRAKE_BASE + pullDistance / PULL_BRAKE_FACTOR));
}

export function PakkiPullToRefresh({
	refresher,
	onRefresh,
	children,
	className,
	style,
}: PakkiPullToRefreshProps) {
	const rootRef = useRef<HTMLDivElement | null>(null);
	const scrollElRef = useRef<HTMLElement | null>(null);
	const tweenRef = useRef<PakkiMotionHandle | null>(null);
	const refreshingRef = useRef(false);
	const pulledEnoughRef = useRef(false);
	const pullDistanceRef = useRef(0);
	const refresherRef = useRef(refresher);
	const onRefreshRef = useRef(onRefresh);
	refresherRef.current = refresher;
	onRefreshRef.current = onRefresh;

	const [isPulling, setIsPulling] = useState(false);
	const [isRefreshing, setIsRefreshing] = useState(false);
	const [isPulledEnough, setIsPulledEnough] = useState(false);
	const [pullDistance, setPullDistance] = useState(0);

	const updatePullDistance = useCallback((next: number) => {
		pullDistanceRef.current = next;
		setPullDistance(next);
	}, []);

	const updatePulledEnough = useCallback((next: boolean) => {
		pulledEnoughRef.current = next;
		setIsPulledEnough(next);
	}, []);

	const lockDownScroll = useCallback(() => {
		const el = scrollElRef.current;
		if (!el) return;
		el.style.touchAction = 'pan-x pan-down pinch-zoom';
		el.style.overscrollBehavior = 'auto none';
	}, []);

	const unlockDownScroll = useCallback(() => {
		const el = scrollElRef.current;
		if (!el) return;
		el.style.touchAction = 'auto';
		el.style.overscrollBehavior = 'auto contain';
	}, []);

	const cancelTween = useCallback(() => {
		if (tweenRef.current) {
			tweenRef.current.cancel();
			tweenRef.current = null;
		}
	}, []);

	const tweenPullDistance = useCallback((to: number, onComplete?: () => void) => {
		cancelTween();
		const startDistance = pullDistanceRef.current;
		if (Math.abs(startDistance - to) < 1 || !shouldAnimatePakki()) {
			updatePullDistance(to);
			onComplete?.();
			return;
		}
		tweenRef.current = runPakkiTween({
			durationMs: RELEASE_TRANSITION_DURATION,
			from: startDistance,
			to,
			easing: easeOutCubic,
			onUpdate: (val) => updatePullDistance(val),
			onComplete: () => {
				tweenRef.current = null;
				updatePullDistance(to);
				onComplete?.();
			},
		});
	}, [cancelTween, updatePullDistance]);

	useEffect(() => {
		const root = rootRef.current;
		if (!root) return;
		const scrollEl = getPakkiScrollContainer(root);
		scrollElRef.current = scrollEl;

		if (scrollEl && scrollEl.scrollTop === 0) {
			lockDownScroll();
		} else {
			unlockDownScroll();
		}

		let startScreenY = 0;
		let windowMoveActive = false;

		const cleanupWindowListeners = () => {
			if (!windowMoveActive) return;
			windowMoveActive = false;
			window.removeEventListener('touchmove', onMove);
			window.removeEventListener('touchend', onRelease);
			window.removeEventListener('touchcancel', onRelease);
			window.removeEventListener('mousemove', onMove);
			window.removeEventListener('mouseup', onRelease);
		};

		const resetPull = () => {
			cleanupWindowListeners();
			tweenPullDistance(0, () => {
				setIsPulling(false);
				refreshingRef.current = false;
				setIsRefreshing(false);
			});
			updatePulledEnough(false);
		};

		const finishRefresh = () => {
			tweenPullDistance(0, () => {
				setIsPulling(false);
				refreshingRef.current = false;
				setIsRefreshing(false);
			});
		};

		function onMove(ev: globalThis.TouchEvent | globalThis.MouseEvent) {
			const scrollTop = scrollElRef.current?.scrollTop ?? 0;
			if (scrollTop > SCROLL_STOP + pullDistanceRef.current || getPakkiHorizontalSwipeActive()) {
				updatePullDistance(0);
				updatePulledEnough(false);
				resetPull();
				return;
			}
			const screenY = 'touches' in ev && ev.touches.length > 0
				? ev.touches[0]!.screenY
				: 'screenY' in ev
					? ev.screenY
					: startScreenY;
			const nextDistance = Math.max(screenY - startScreenY, 0);
			updatePullDistance(nextDistance);
			updatePulledEnough(nextDistance >= FIRE_THRESHOLD);
		}

		function onRelease() {
			cleanupWindowListeners();
			if (scrollElRef.current && scrollElRef.current.scrollTop === 0) {
				lockDownScroll();
			} else {
				unlockDownScroll();
			}

			if (pulledEnoughRef.current) {
				updatePulledEnough(false);
				refreshingRef.current = true;
				setIsRefreshing(true);
				if (pullDistanceRef.current > FIRE_THRESHOLD) {
					tweenPullDistance(FIRE_THRESHOLD);
				}
				onRefreshRef.current?.();
				const runRefresh = refresherRef.current;
				const promise = runRefresh ? runRefresh() : Promise.resolve();
				void promise.finally(finishRefresh);
			} else {
				tweenPullDistance(0, () => {
					setIsPulling(false);
				});
			}
		}

		const beginPull = (screenY: number) => {
			if (refreshingRef.current) return;
			const currentScrollTop = scrollElRef.current ? scrollElRef.current.scrollTop : window.scrollY;
			if (currentScrollTop > 0) return;

			cancelTween();
			lockDownScroll();
			startScreenY = screenY;
			updatePullDistance(0);
			updatePulledEnough(false);
			setIsPulling(true);

			windowMoveActive = true;
			window.addEventListener('touchmove', onMove, { passive: true });
			window.addEventListener('touchend', onRelease, { passive: true });
			window.addEventListener('touchcancel', onRelease, { passive: true });
			window.addEventListener('mousemove', onMove);
			window.addEventListener('mouseup', onRelease);
		};

		const onTouchStart = (ev: globalThis.TouchEvent) => {
			if (!ev.touches || ev.touches.length !== 1) return;
			beginPull(ev.touches[0]!.screenY);
		};

		const onMouseDown = (ev: globalThis.MouseEvent) => {
			if (ev.button !== 1) return;
			if (!scrollElRef.current || scrollElRef.current.scrollTop > 0) return;
			ev.preventDefault();
			beginPull(ev.screenY);
		};

		const onScroll = () => {
			if (!scrollElRef.current) return;
			if (scrollElRef.current.scrollTop === 0) {
				lockDownScroll();
			} else {
				unlockDownScroll();
			}
		};

		root.addEventListener('touchstart', onTouchStart, { passive: true });
		root.addEventListener('mousedown', onMouseDown, { passive: false });
		scrollEl?.addEventListener('scroll', onScroll, { passive: true });

		return () => {
			cleanupWindowListeners();
			cancelTween();
			unlockDownScroll();
			root.removeEventListener('touchstart', onTouchStart);
			root.removeEventListener('mousedown', onMouseDown);
			scrollEl?.removeEventListener('scroll', onScroll);
		};
	}, [cancelTween, lockDownScroll, tweenPullDistance, unlockDownScroll, updatePullDistance, updatePulledEnough]);

	const frameHeightPx = calcPakkiPullFrameHeight(pullDistance);
	const progress = Math.min(1, Math.max(0, pullDistance / FIRE_THRESHOLD));
	const iconStyle: CSSProperties = {
		opacity: Number((0.28 + 0.72 * progress).toFixed(3)),
		transform: `scale(${(0.76 + 0.24 * progress).toFixed(3)}) rotate(${isPulledEnough ? '180deg' : '0deg'})`,
	};
	const frameAriaLabel = isPulledEnough
		? pakkiI18n.ts.releaseToRefresh
		: isRefreshing
			? pakkiI18n.ts.refreshing
			: pakkiI18n.ts.pullDownToRefresh;

	return h('div', {
		ref: rootRef,
		className: cx(styles.ptrRoot, isPulling && styles.ptrPulling, className),
		style,
	},
	isPulling && h('div', {
		className: styles.ptrFrame,
		role: 'status',
		'aria-label': frameAriaLabel,
		style: { ['--frame-min-height' as string]: `${frameHeightPx}px` },
	},
	h('div', { className: styles.ptrFrameContent },
		isRefreshing
			? h(PakkiLoading, { em: true, className: styles.ptrLoader })
			: h('i', {
				className: cx('ti ti-arrow-bar-to-down', styles.ptrIcon, isPulledEnough && styles.ptrIconRefresh),
				style: iconStyle,
				'aria-hidden': true,
			}),
	),
	),
	children,
	);
}
