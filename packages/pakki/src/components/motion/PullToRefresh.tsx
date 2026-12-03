/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePakkiCopy } from '../../core/context.js';
import { easeOutCubic, runPakkiTween, shouldAnimatePakki } from '../../core/motion.js';
import styles from './motion.module.scss';
import type { CSSProperties, ReactNode } from 'react';
import type { PakkiMotionHandle } from '../../core/motion.js';

const SCROLL_STOP = 10;
const FIRE_THRESHOLD = 200;
const RELEASE_DURATION_MS = 220;
const PULL_BRAKE_BASE = 1.5;
const PULL_BRAKE_FACTOR = 170;

function getNearestScrollContainer(node: HTMLElement | null): HTMLElement {
	let cur = node?.parentElement ?? null;
	while (cur) {
		const style = window.getComputedStyle(cur);
		if (style.overflowY === 'auto' || style.overflowY === 'scroll') {
			return cur;
		}
		cur = cur.parentElement;
	}
	return (window.document.scrollingElement as HTMLElement | null) ?? window.document.documentElement;
}

export function PullToRefresh(props: {
	onRefresh: () => Promise<void>;
	disabled?: boolean;
	children: ReactNode;
}) {
	const { t } = usePakkiCopy();
	const rootRef = useRef<HTMLDivElement | null>(null);
	const onRefreshRef = useRef(props.onRefresh);
	onRefreshRef.current = props.onRefresh;

	const [isPulling, setIsPulling] = useState(false);
	const [isPulledEnough, setIsPulledEnough] = useState(false);
	const [isRefreshing, setIsRefreshing] = useState(false);
	const [pullDistance, setPullDistance] = useState(0);

	const pullDistanceRef = useRef(0);
	const isPullingRef = useRef(false);
	const isRefreshingRef = useRef(false);
	const motionRef = useRef<PakkiMotionHandle | null>(null);

	const animateDistanceTo = useCallback((target: number): Promise<void> => {
		if (motionRef.current) {
			motionRef.current.cancel();
			motionRef.current = null;
		}
		const from = pullDistanceRef.current;
		if (!shouldAnimatePakki() || Math.abs(target - from) < 1) {
			pullDistanceRef.current = target;
			setPullDistance(target);
			return Promise.resolve();
		}
		return new Promise<void>((resolve) => {
			motionRef.current = runPakkiTween({
				from,
				to: target,
				durationMs: RELEASE_DURATION_MS,
				easing: easeOutCubic,
				onUpdate: (val) => {
					pullDistanceRef.current = val;
					setPullDistance(val);
				},
				onComplete: () => {
					motionRef.current = null;
					resolve();
				},
			});
		});
	}, []);

	useEffect(() => {
		const root = rootRef.current;
		if (!root || props.disabled) return;
		const scrollEl = getNearestScrollContainer(root);

		let startY: number | null = null;
		let pulling = false;

		const resetGesture = () => {
			startY = null;
			pulling = false;
			scrollEl.style.touchAction = 'auto';
			scrollEl.style.overscrollBehavior = 'auto contain';
		};

		const beginMove = (screenY: number, cancelEvent?: () => void) => {
			if (isRefreshingRef.current || startY == null) return;
			const dist = Math.max(0, screenY - startY);
			if (scrollEl.scrollTop > SCROLL_STOP + dist) {
				resetGesture();
				pullDistanceRef.current = 0;
				setPullDistance(0);
				isPullingRef.current = false;
				setIsPulling(false);
				return;
			}
			if (!pulling && dist > 6 && scrollEl.scrollTop <= 1) {
				pulling = true;
				isPullingRef.current = true;
				setIsPulling(true);
				scrollEl.style.touchAction = 'pan-x pan-down pinch-zoom';
				scrollEl.style.overscrollBehavior = 'auto none';
			}
			if (pulling) {
				cancelEvent?.();
				pullDistanceRef.current = dist;
				setPullDistance(dist);
				setIsPulledEnough(dist >= FIRE_THRESHOLD);
			}
		};

		const finishGesture = async () => {
			if (!pulling) {
				resetGesture();
				return;
			}
			const finalDist = pullDistanceRef.current;
			resetGesture();
			if (finalDist >= FIRE_THRESHOLD) {
				isRefreshingRef.current = true;
				setIsRefreshing(true);
				setIsPulledEnough(false);
				await animateDistanceTo(FIRE_THRESHOLD);
				try {
					await onRefreshRef.current();
				} finally {
					isRefreshingRef.current = false;
					setIsRefreshing(false);
					await animateDistanceTo(0);
					isPullingRef.current = false;
					setIsPulling(false);
				}
			} else {
				await animateDistanceTo(0);
				isPullingRef.current = false;
				setIsPulling(false);
				setIsPulledEnough(false);
			}
		};

		const onTouchStart = (ev: TouchEvent) => {
			if (ev.touches.length !== 1 || scrollEl.scrollTop > SCROLL_STOP || isRefreshingRef.current) return;
			startY = ev.touches[0].screenY;
		};
		const onTouchMove = (ev: TouchEvent) => {
			if (ev.touches.length !== 1) return;
			beginMove(ev.touches[0].screenY, () => {
				if (ev.cancelable) ev.preventDefault();
			});
		};
		const onTouchEnd = () => {
			void finishGesture();
		};
		const onMouseDown = (ev: MouseEvent) => {
			if (ev.button !== 1 || scrollEl.scrollTop > SCROLL_STOP || isRefreshingRef.current) return;
			startY = ev.screenY;
		};
		const onMouseMove = (ev: MouseEvent) => {
			beginMove(ev.screenY);
		};
		const onMouseUp = () => {
			void finishGesture();
		};

		root.addEventListener('touchstart', onTouchStart, { passive: true });
		root.addEventListener('touchmove', onTouchMove, { passive: false });
		root.addEventListener('touchend', onTouchEnd, { passive: true });
		root.addEventListener('touchcancel', onTouchEnd, { passive: true });
		root.addEventListener('mousedown', onMouseDown, { passive: true });
		window.addEventListener('mousemove', onMouseMove, { passive: true });
		window.addEventListener('mouseup', onMouseUp, { passive: true });

		return () => {
			resetGesture();
			if (motionRef.current) motionRef.current.cancel();
			root.removeEventListener('touchstart', onTouchStart);
			root.removeEventListener('touchmove', onTouchMove);
			root.removeEventListener('touchend', onTouchEnd);
			root.removeEventListener('touchcancel', onTouchEnd);
			root.removeEventListener('mousedown', onMouseDown);
			window.removeEventListener('mousemove', onMouseMove);
			window.removeEventListener('mouseup', onMouseUp);
		};
	}, [animateDistanceTo, props.disabled]);

	const frameHeightPx = Math.round(pullDistance / (PULL_BRAKE_BASE + pullDistance / PULL_BRAKE_FACTOR));
	const progress = Math.max(0, Math.min(1, pullDistance / FIRE_THRESHOLD));
	const scale = (0.76 + 0.24 * progress).toFixed(3);
	const rotate = isPulledEnough ? '180deg' : '0deg';
	const ariaLabel = isRefreshing
		? t('pullToRefreshBusy')
		: isPulledEnough
			? t('pullToRefreshReady')
			: t('pullToRefreshIdle');

	return (
		<div ref={rootRef} className={`${styles.ptrRoot} ${isPulling ? styles.ptrIsPulling : ''}`}>
			{isPulling ? (
				<div
					className={styles.ptrFrame}
					role="status"
					aria-label={ariaLabel}
					data-pakki-ptr="true"
					style={{ '--frame-min-height': `${frameHeightPx}px` } as CSSProperties}
				>
					<div className={styles.ptrContent}>
						{isRefreshing ? (
							<i className={`ti ti-loader-2 ${styles.ptrSpin}`} aria-hidden="true" />
						) : (
							<i
								className="ti ti-arrow-bar-to-down"
								aria-hidden="true"
								style={{
									opacity: (0.28 + 0.72 * progress).toFixed(3),
									transform: `scale(${scale}) rotate(${rotate})`,
									transition: 'transform 120ms ease',
								}}
							/>
						)}
					</div>
				</div>
			) : null}
			{props.children}
		</div>
	);
}
