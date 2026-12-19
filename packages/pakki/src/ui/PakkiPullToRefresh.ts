/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { cx, h } from '../shell/h.js';
import { pakkiI18n } from '../core/runtime.js';
import {
	easeOutCubic,
	hasScrolledNestedContainer,
	isPtrBlockedByOverlay,
	readPtrTouchPoint,
	runPakkiTween,
	shouldAnimatePakki,
} from '../core/pakki-motion.js';
import { PakkiLoading } from './PakkiLoading.js';
import { getPakkiHorizontalSwipeActive, getPakkiScrollContainer } from './shared-gesture-state.js';
import styles from './pakki-ui-layout.module.scss';
import type { PakkiMotionHandle } from '../core/pakki-motion.js';
import type { CSSProperties, ReactNode } from 'react';

export { hasScrolledNestedContainer };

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
		scrollElRef.current = getPakkiScrollContainer(root);

		type PtrTouchPhase = 'idle' | 'watching' | 'ready' | 'pulling';
		let ptrPhase: PtrTouchPhase = 'idle';
		let activeTouchId: number | null = null;
		let startX = 0;
		let startY = 0;
		let lastY = 0;
		let pullAnchorY = 0;
		let windowListenersAttached = false;
		let activeMode: 'touch' | 'mouse' | null = null;
		let nestedScrollables: HTMLElement[] = [];

		const collectNestedScrollables = (target: EventTarget | null, boundary: HTMLElement | null): HTMLElement[] | null => {
			if (!(target instanceof Element)) return [];
			const list: HTMLElement[] = [];
			let cur: HTMLElement | null = target instanceof HTMLElement ? target : target.parentElement;
			while (cur && cur !== boundary && cur !== window.document.body && cur !== window.document.documentElement) {
				if (cur.scrollHeight > cur.clientHeight + 1) {
					const overflowY = window.getComputedStyle(cur).overflowY;
					if (overflowY === 'auto' || overflowY === 'scroll') {
						if (cur.scrollTop > 0) return null;
						list.push(cur);
					}
				}
				cur = cur.parentElement;
			}
			return list;
		};

		const cleanupWindowListeners = () => {
			nestedScrollables = [];
			if (!windowListenersAttached) return;
			windowListenersAttached = false;
			if (activeMode === 'touch') {
				window.removeEventListener('touchmove', onTouchMove);
				window.removeEventListener('touchend', onTouchEnd);
				window.removeEventListener('touchcancel', onTouchCancel);
			} else if (activeMode === 'mouse') {
				window.removeEventListener('mousemove', onMouseMove);
				window.removeEventListener('mouseup', onMouseUp);
			}
			activeMode = null;
		};

		const resetPull = () => {
			cleanupWindowListeners();
			ptrPhase = 'idle';
			activeTouchId = null;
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

		const finishRelease = () => {
			cleanupWindowListeners();
			const wasPulling = ptrPhase === 'pulling';
			ptrPhase = 'idle';
			activeTouchId = null;
			if (!wasPulling) {
				if (!refreshingRef.current && pullDistanceRef.current > 0 && tweenRef.current == null) {
					tweenPullDistance(0, () => {
						setIsPulling(false);
					});
				}
				return;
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
		};

		function onMouseMove(ev: globalThis.MouseEvent) {
			const scrollTop = scrollElRef.current?.scrollTop ?? 0;
			if (scrollTop > SCROLL_STOP + pullDistanceRef.current || getPakkiHorizontalSwipeActive()) {
				updatePullDistance(0);
				updatePulledEnough(false);
				resetPull();
				return;
			}
			const nextDistance = Math.max(ev.screenY - startY, 0);
			updatePullDistance(nextDistance);
			updatePulledEnough(nextDistance >= FIRE_THRESHOLD);
		}

		function onMouseUp() {
			finishRelease();
		}

		function onTouchMove(ev: globalThis.TouchEvent) {
			if (ptrPhase === 'idle') return;
			if (ev.touches.length !== 1 || getPakkiHorizontalSwipeActive()) {
				if (ptrPhase !== 'pulling') {
					cleanupWindowListeners();
					ptrPhase = 'idle';
					activeTouchId = null;
					return;
				}
				updatePullDistance(0);
				updatePulledEnough(false);
				resetPull();
				return;
			}

			let touch: Touch | undefined = ev.touches[0];
			if (activeTouchId != null) {
				for (let i = 0; i < ev.touches.length; i++) {
					const candidate = ev.touches[i];
					if (candidate && candidate.identifier === activeTouchId) {
						touch = candidate;
						break;
					}
				}
			}
			if (!touch) return;

			const pt = readPtrTouchPoint(touch);
			const stepDy = pt.y - lastY;
			lastY = pt.y;

			if (ptrPhase !== 'pulling') {
				const totalDx = Math.abs(pt.x - startX);
				const totalDy = Math.abs(pt.y - startY);
				if (totalDx > 10 && totalDx > totalDy * 1.15) {
					cleanupWindowListeners();
					ptrPhase = 'idle';
					activeTouchId = null;
					return;
				}
			}

			const scroller = scrollElRef.current ?? getPakkiScrollContainer(root!);
			scrollElRef.current = scroller;
			const scrollTop = scroller ? scroller.scrollTop : window.scrollY;

			if (ptrPhase === 'watching') {
				if (scrollTop > 1 || stepDy <= 0) return;
				if (nestedScrollables.some((el) => el.scrollTop > 0) || isPtrBlockedByOverlay(ev.target)) return;
				ptrPhase = 'ready';
				pullAnchorY = pt.y;
				if (ev.cancelable) ev.preventDefault();
				return;
			}

			if (ptrPhase === 'ready') {
				if (scrollTop > 2) {
					ptrPhase = 'watching';
					return;
				}
				const rawPull = pt.y - pullAnchorY;
				if (rawPull < -4) {
					ptrPhase = 'watching';
					return;
				}
				if (rawPull <= 0) return;
				cancelTween();
				pullAnchorY -= pullDistanceRef.current;
				ptrPhase = 'pulling';
				setIsPulling(true);
			}

			if (ptrPhase === 'pulling') {
				if (scrollTop > SCROLL_STOP + pullDistanceRef.current) {
					updatePullDistance(0);
					updatePulledEnough(false);
					ptrPhase = 'watching';
					setIsPulling(false);
					return;
				}
				const rawPull = pt.y - pullAnchorY;
				if (rawPull <= 0) {
					updatePullDistance(0);
					updatePulledEnough(false);
					setIsPulling(false);
					ptrPhase = scrollTop <= 1 ? 'ready' : 'watching';
					return;
				}
				if (ev.cancelable) ev.preventDefault();
				updatePullDistance(rawPull);
				updatePulledEnough(rawPull >= FIRE_THRESHOLD);
			}
		}

		function onTouchEnd() {
			finishRelease();
		}

		function onTouchCancel() {
			if (ptrPhase !== 'pulling') {
				cleanupWindowListeners();
				ptrPhase = 'idle';
				activeTouchId = null;
				return;
			}
			updatePullDistance(0);
			updatePulledEnough(false);
			resetPull();
		}

		const onTouchStart = (ev: globalThis.TouchEvent) => {
			if (refreshingRef.current || ev.touches.length !== 1) return;
			if (getPakkiHorizontalSwipeActive() || isPtrBlockedByOverlay(ev.target)) return;
			const scroller = getPakkiScrollContainer(root);
			scrollElRef.current = scroller;
			const resolvedNested = collectNestedScrollables(ev.target, scroller);
			if (resolvedNested === null) return;

			const touch = ev.touches[0]!;
			const pt = readPtrTouchPoint(touch);
			const curScrollTop = scroller ? scroller.scrollTop : window.scrollY;

			cleanupWindowListeners();
			nestedScrollables = resolvedNested;
			ptrPhase = curScrollTop <= 1 ? 'ready' : 'watching';
			activeTouchId = touch.identifier ?? null;
			startX = pt.x;
			startY = pt.y;
			lastY = pt.y;
			pullAnchorY = pt.y;
			activeMode = 'touch';
			windowListenersAttached = true;
			window.addEventListener('touchmove', onTouchMove, { passive: false });
			window.addEventListener('touchend', onTouchEnd, { passive: true });
			window.addEventListener('touchcancel', onTouchCancel, { passive: true });
		};

		const onMouseDown = (ev: globalThis.MouseEvent) => {
			if (ev.button !== 1 || refreshingRef.current) return;
			const scroller = getPakkiScrollContainer(root);
			scrollElRef.current = scroller;
			const curScrollTop = scroller ? scroller.scrollTop : window.scrollY;
			if (curScrollTop > 0) return;
			ev.preventDefault();
			cancelTween();
			cleanupWindowListeners();
			ptrPhase = 'pulling';
			startY = ev.screenY - pullDistanceRef.current;
			updatePulledEnough(pullDistanceRef.current >= FIRE_THRESHOLD);
			setIsPulling(true);
			activeMode = 'mouse';
			windowListenersAttached = true;
			window.addEventListener('mousemove', onMouseMove);
			window.addEventListener('mouseup', onMouseUp);
		};

		root.addEventListener('touchstart', onTouchStart, { passive: true });
		root.addEventListener('mousedown', onMouseDown, { passive: false });

		return () => {
			cleanupWindowListeners();
			cancelTween();
			root.removeEventListener('touchstart', onTouchStart);
			root.removeEventListener('mousedown', onMouseDown);
		};
	}, [cancelTween, tweenPullDistance, updatePullDistance, updatePulledEnough]);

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
