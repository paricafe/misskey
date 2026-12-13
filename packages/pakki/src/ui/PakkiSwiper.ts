/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { cx, h } from '../shell/h.js';
import { isPakkiHoldControl } from '../core/pakki-haptics.js';
import { shouldAnimatePakki } from '../core/pakki-motion.js';
import { isHorizontalFlick, isHorizontalSwipe, setPakkiHorizontalSwipeActive } from './shared-gesture-state.js';
import styles from './pakki-ui-layout.module.scss';
import type { PakkiTab } from './PakkiTabs.js';
import type { CSSProperties, ReactNode, TouchEvent } from 'react';

export type PakkiSwiperOverswipeEndDetail = {
	deltaX: number;
	velocityX: number;
	canceled: boolean;
};

export type PakkiSwiperProps<K extends string = string> = {
	tabs: readonly PakkiTab<K>[];
	tab?: K;
	enableHorizontalSwipe?: boolean;
	handoffAtEdges?: boolean;
	allowOverswipeStart?: boolean;
	liveOverswipeStart?: boolean;
	onTabChange?: (key: K) => void;
	onSwipeProgress?: (deltaX: number, width: number, releaseSpeed?: number) => void;
	onSwiped?: (newKey: K, direction: 'left' | 'right') => void;
	onOverswipeStart?: () => void;
	onOverswipeMove?: (detail: { deltaX: number }) => void;
	onOverswipeEnd?: (detail: PakkiSwiperOverswipeEndDetail) => void;
	children?: ReactNode;
	className?: string;
	style?: CSSProperties;
};

const PAKKI_LEFT_EDGE_SWIPE_PX = 28;
const MIN_SWIPE_DISTANCE = 20;
const SWIPE_DISTANCE_THRESHOLD = 70;
const MAX_SWIPE_DISTANCE = 120;
const OVERSWIPE_MAX_PULL = 72;
const FLICK_WINDOW_MS = 140;

type SwipeSample = { x: number; time: number };

// Touch delivery can skip the last move or end in a tiny correction. Use the
// release coordinate and recent travel, keeping a deliberate reversal distinct.
function releaseSpeed(samples: SwipeSample[], dx: number, time: number): number {
	const last = samples.at(-1)!;
	const end = dx === last.x ? last.time : time;
	if (time - end > 90) return 0;
	const first = samples[0];
	const sign = Math.sign(dx);
	const duration = Math.max(16, end - first.time);
	let furthest = Math.abs(dx);
	for (const point of samples) {
		furthest = Math.max(furthest, point.x * sign);
	}
	const reversal = furthest - Math.abs(dx);
	if (reversal >= 12) return -reversal / duration;
	return (dx - first.x) * sign / duration;
}

function hasSomethingToDoWithXSwipe(target: EventTarget | null, rootEl: HTMLElement | null, continuous: boolean): boolean {
	if (!(target instanceof Element)) return false;
	if (target.closest('[data-no-swipe]') || window.getSelection()?.toString()) return true;
	let el: HTMLElement | null = target instanceof HTMLElement && !isPakkiHoldControl(target) ? target : target.parentElement;
	while (el != null && el !== rootEl) {
		if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable) {
			return true;
		}
		const computed = window.getComputedStyle(el);
		const scrollable = computed.overflowX === 'scroll' || computed.overflowX === 'auto';
		if (continuous) {
			if (scrollable && el.scrollWidth > el.clientWidth + 1) return true;
		} else if (scrollable || el.scrollWidth > el.clientWidth
			|| computed.position === 'absolute' || computed.position === 'fixed' || computed.position === 'sticky') {
			return true;
		}
		if (computed.touchAction === 'pan-x') {
			return true;
		}
		el = el.parentElement;
	}
	return false;
}

export function PakkiSwiper<K extends string = string>({
	tabs,
	tab,
	enableHorizontalSwipe = true,
	handoffAtEdges = false,
	allowOverswipeStart = false,
	liveOverswipeStart = false,
	onTabChange,
	onSwiped,
	onSwipeProgress,
	onOverswipeStart,
	onOverswipeMove,
	onOverswipeEnd,
	children,
	className,
	style,
}: PakkiSwiperProps<K>) {
	const rootRef = useRef<HTMLDivElement | null>(null);
	const childrenRef = useRef<HTMLDivElement | null>(null);

	const [pullDistance, setPullDistance] = useState(0);
	const previousPull = useRef(0);
	const settleAnimation = useRef<Animation | null>(null);

	const prevTabIndexRef = useRef<number>(tabs.findIndex((t) => t.key === tab));

	const trackingRef = useRef(false);
	const swipeAbortedRef = useRef(false);
	const touchDirectionRef = useRef<'horizontal' | 'vertical' | null>(null);
	const allowedSignRef = useRef(0);
	const startXRef = useRef(0);
	const startYRef = useRef(0);
	const lastScreenXRef = useRef(0);
	const samplesRef = useRef<SwipeSample[]>([]);
	const swipeWidthRef = useRef(0);
	const lastMoveTimeRef = useRef(0);
	const lastVelocityXRef = useRef(0);
	const overswipeEngagedRef = useRef(false);
	const overswipeDeltaRef = useRef(0);

	const canSwipeTabs = enableHorizontalSwipe && tabs.length > 1;
	const canTrackSwipe = canSwipeTabs || allowOverswipeStart;

	const currentIdx = tabs.findIndex((t) => t.key === tab);
	const isAtStartEdge = !canSwipeTabs || currentIdx <= 0 || Boolean(tabs[currentIdx - 1]?.onClick);
	const isAtEndEdge = !canSwipeTabs || currentIdx === -1 || currentIdx >= tabs.length - 1 || Boolean(tabs[currentIdx + 1]?.onClick);

	useLayoutEffect(() => {
		const previousIndex = prevTabIndexRef.current;
		const distance = previousPull.current;
		prevTabIndexRef.current = currentIdx;
		previousPull.current = pullDistance;
		const el = childrenRef.current;
		if (!el) return;
		const changed = previousIndex >= 0 && currentIdx >= 0 && previousIndex !== currentIdx;
		if (!changed && distance === pullDistance) return;
		if (settleAnimation.current?.playState === 'running') settleAnimation.current.finish();
		if (pullDistance || !shouldAnimatePakki() || typeof el.animate !== 'function') return;
		// Single-pane pages replace the old tab on release. Give the incoming
		// content a small lead from its side, or ease the same content back.
		const from = changed ? Math.sign(currentIdx - previousIndex) * 26 : distance;
		settleAnimation.current = el.animate([
			{ transform: `translateX(${from}px)`, opacity: changed ? 0.65 : 1 },
			{ transform: 'translateX(0px)', opacity: 1 },
		], { duration: changed ? 300 : 240, easing: 'cubic-bezier(.24, .48, .25, 1)' });
	}, [currentIdx, pullDistance]);

	useEffect(() => () => {
		setPakkiHorizontalSwipeActive(false);
		if (settleAnimation.current?.playState === 'running') settleAnimation.current.finish();
	}, []);

	const resetTouchState = useCallback((speed?: number) => {
		trackingRef.current = false;
		touchDirectionRef.current = null;
		overswipeEngagedRef.current = false;
		overswipeDeltaRef.current = 0;
		setPullDistance(0);
		onSwipeProgress?.(0, swipeWidthRef.current, speed);
		setPakkiHorizontalSwipeActive(false);
	}, [onSwipeProgress]);

	const handleTouchStart = useCallback((ev: TouchEvent<HTMLDivElement>) => {
		if (ev.touches.length !== 1 && trackingRef.current) {
			if (overswipeEngagedRef.current) onOverswipeEnd?.({ deltaX: overswipeDeltaRef.current, velocityX: 0, canceled: true });
			resetTouchState();
			return;
		}
		if (!canTrackSwipe || ev.touches.length !== 1) return;
		const touch = ev.touches[0]!;
		if (touch.clientX <= PAKKI_LEFT_EDGE_SWIPE_PX) {
			swipeAbortedRef.current = true;
			return;
		}
		const source = ev.target instanceof Element ? ev.target.closest<HTMLElement>('[data-pakki-swiper]') : null;
		if (!source) return;
		const nested = source !== ev.currentTarget;
		const edge = source.dataset.pakkiSwipeEdge;
		if (nested && (!edge || source.parentElement?.closest('[data-pakki-swiper]') !== ev.currentTarget)) return;
		if (hasSomethingToDoWithXSwipe(ev.target, source, Boolean(onSwipeProgress))) {
			swipeAbortedRef.current = true;
			return;
		}
		// At a shared edge, the first horizontal movement selects one owner until release.
		const outward = edge === 'start' ? 1 : edge === 'end' ? -1 : 0;
		allowedSignRef.current = nested ? outward : -outward;
		swipeAbortedRef.current = false;
		trackingRef.current = true;
		touchDirectionRef.current = null;
		overswipeEngagedRef.current = false;
		overswipeDeltaRef.current = 0;
		swipeWidthRef.current = rootRef.current?.clientWidth ?? 0;
		startXRef.current = touch.screenX;
		startYRef.current = touch.screenY;
		lastScreenXRef.current = touch.screenX;
		samplesRef.current = [{ x: 0, time: ev.timeStamp }];
		lastMoveTimeRef.current = Date.now();
		lastVelocityXRef.current = 0;
	}, [canTrackSwipe, onOverswipeEnd, onSwipeProgress, resetTouchState]);

	const handleTouchMove = useCallback((ev: TouchEvent<HTMLDivElement>) => {
		if (!canTrackSwipe || !trackingRef.current || swipeAbortedRef.current || ev.touches.length !== 1) return;
		const touch = ev.touches[0]!;
		const dx = touch.screenX - startXRef.current;
		const dy = touch.screenY - startYRef.current;

		if (!touchDirectionRef.current && Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
		if (allowedSignRef.current * dx < 0) {
			if (touchDirectionRef.current == null) trackingRef.current = false;
			else onSwipeProgress?.(0, swipeWidthRef.current);
			return;
		}
		const now = Date.now();
		const dt = Math.max(1, now - lastMoveTimeRef.current);
		lastVelocityXRef.current = (touch.screenX - lastScreenXRef.current) / dt;
		lastScreenXRef.current = touch.screenX;
		lastMoveTimeRef.current = now;

		if (touchDirectionRef.current == null) {
			if (!isHorizontalSwipe(dx, dy)) {
				touchDirectionRef.current = 'vertical';
				swipeAbortedRef.current = true;
				if (overswipeEngagedRef.current) {
					onOverswipeEnd?.({ deltaX: overswipeDeltaRef.current, velocityX: 0, canceled: true });
				}
				resetTouchState();
				return;
			}
			touchDirectionRef.current = 'horizontal';
		}

		const samples = samplesRef.current;
		while (samples.length > 1 && samples[1].time <= ev.timeStamp - FLICK_WINDOW_MS) samples.shift();
		samples.push({ x: dx, time: ev.timeStamp });

		if (overswipeEngagedRef.current && dx <= 0) {
			overswipeEngagedRef.current = false;
			overswipeDeltaRef.current = 0;
			onOverswipeEnd?.({ deltaX: 0, velocityX: 0, canceled: true });
		}
		if (liveOverswipeStart && allowOverswipeStart && isAtStartEdge && dx > 0) {
			if (!overswipeEngagedRef.current && dx >= 8) {
				onSwipeProgress?.(0, swipeWidthRef.current);
				overswipeEngagedRef.current = true;
				setPakkiHorizontalSwipeActive(true);
			}
			if (overswipeEngagedRef.current) {
				overswipeDeltaRef.current = Math.max(0, dx);
				setPullDistance(0);
				onOverswipeMove?.({ deltaX: overswipeDeltaRef.current });
			}
			return;
		}

		if (onSwipeProgress && !canSwipeTabs) return;
		if (onSwipeProgress && !overswipeEngagedRef.current) {
			const blocked = dx < 0 ? isAtEndEdge : isAtStartEdge;
			const width = swipeWidthRef.current;
			const delta = blocked
				? Math.sign(dx) * 42 * (1 - Math.exp(-Math.abs(dx) / 100))
				: Math.sign(dx) * Math.min(Math.abs(dx), width);
			setPakkiHorizontalSwipeActive(true);
			onSwipeProgress(delta, width);
			return;
		}
		if (Math.abs(dx) < MIN_SWIPE_DISTANCE) return;

		if (dx > 0 && isAtStartEdge) {
			if (!allowOverswipeStart) {
				setPullDistance(0);
				return;
			}
			setPakkiHorizontalSwipeActive(true);
			setPullDistance(Math.min(dx * 0.45, OVERSWIPE_MAX_PULL));
			return;
		}

		if (dx < 0 && isAtEndEdge) {
			setPullDistance(0);
			return;
		}

		setPakkiHorizontalSwipeActive(true);
		const clamped = Math.sign(dx) * Math.min(Math.abs(dx), MAX_SWIPE_DISTANCE);
		setPullDistance((prev) => (Math.abs(prev - clamped) >= 1.5 ? clamped : prev));
	}, [
		allowOverswipeStart,
		canSwipeTabs,
		canTrackSwipe,
		isAtEndEdge,
		isAtStartEdge,
		liveOverswipeStart,
		onOverswipeEnd,
		onOverswipeMove,
		onSwipeProgress,
		resetTouchState,
	]);

	const handleTouchFinish = useCallback((ev: TouchEvent<HTMLDivElement>, canceled: boolean) => {
		if (!trackingRef.current) return;
		if (!canTrackSwipe || swipeAbortedRef.current) {
			swipeAbortedRef.current = false;
			resetTouchState();
			return;
		}

		if (overswipeEngagedRef.current) {
			const idleMs = Date.now() - lastMoveTimeRef.current;
			const velocityX = idleMs > 120 ? 0 : lastVelocityXRef.current;
			onOverswipeEnd?.({
				deltaX: overswipeDeltaRef.current,
				velocityX,
				canceled,
			});
			resetTouchState();
			return;
		}

		const endTouch = ev.changedTouches[0];
		const dx = endTouch ? endTouch.screenX - startXRef.current : 0;
		const dy = endTouch ? endTouch.screenY - startYRef.current : 0;
		const stopped = Date.now() - lastMoveTimeRef.current > 100 && endTouch?.screenX === lastScreenXRef.current;
		const velocity = stopped ? 0 : releaseSpeed(samplesRef.current, dx, ev.timeStamp);
		const distance = Math.abs(dx);
		const threshold = onSwipeProgress && swipeWidthRef.current > 0 ? swipeWidthRef.current * 0.28 : SWIPE_DISTANCE_THRESHOLD;
		const flick = isHorizontalFlick(dx, dy, velocity);
		const commit = touchDirectionRef.current === 'horizontal' && distance >= threshold && velocity > -0.25;
		let speed: number | undefined;
		if (!canceled && allowedSignRef.current * dx >= 0 && (commit || flick)) {
			if (dx > 0) {
				if (canSwipeTabs && currentIdx > 0 && !tabs[currentIdx - 1]?.onClick) {
					const targetKey = tabs[currentIdx - 1]!.key;
					speed = Math.max(0, velocity);
					onTabChange?.(targetKey);
					onSwiped?.(targetKey, 'right');
				} else if (allowOverswipeStart && isAtStartEdge && commit) {
					onOverswipeStart?.();
				}
			} else if (dx < 0 && canSwipeTabs && currentIdx !== -1 && currentIdx < tabs.length - 1 && !tabs[currentIdx + 1]?.onClick) {
				const targetKey = tabs[currentIdx + 1]!.key;
				speed = Math.max(0, velocity);
				onTabChange?.(targetKey);
				onSwiped?.(targetKey, 'left');
			}
		}

		resetTouchState(speed);
	}, [
		allowOverswipeStart,
		canSwipeTabs,
		canTrackSwipe,
		currentIdx,
		isAtStartEdge,
		onOverswipeEnd,
		onOverswipeStart,
		onSwiped,
		onSwipeProgress,
		onTabChange,
		resetTouchState,
		tabs,
	]);

	return h('div', {
		ref: rootRef,
		'data-pakki-swiper': canTrackSwipe || undefined,
		'data-pakki-swipe-edge': handoffAtEdges && canSwipeTabs ? (isAtStartEdge ? 'start' : isAtEndEdge ? 'end' : undefined) : undefined,
		className: cx(styles.swiperRoot, className),
		style,
		onTouchStart: handleTouchStart,
		onTouchMove: handleTouchMove,
		onTouchEnd: (ev: TouchEvent<HTMLDivElement>) => handleTouchFinish(ev, false),
		onTouchCancel: (ev: TouchEvent<HTMLDivElement>) => handleTouchFinish(ev, true),
	},
	onSwipeProgress ? children : h('div', {
		ref: childrenRef,
		className: styles.swiperChildren,
		style: { transform: `translateX(${pullDistance}px)` },
	}, children),
	);
}
