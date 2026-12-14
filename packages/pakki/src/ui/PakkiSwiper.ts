/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { cx, h } from '../shell/h.js';
import { PAKKI_EASING, PAKKI_LEFT_EDGE_SWIPE_PX, PAKKI_SWIPE_LOCK_PX, canPreviewPakkiPan, isPakkiDrawerOpen, pakkiPanDistance, shouldAnimatePakki } from '../core/pakki-motion.js';
import { isHorizontalFlick, isHorizontalSwipe, setPakkiHorizontalSwipeActive } from './shared-gesture-state.js';
import styles from './pakki-ui-layout.module.scss';
import type { PakkiTab } from './PakkiTabs.js';
import type { CSSProperties, PointerEvent, ReactNode, TouchEvent } from 'react';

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
	onSwipeProgress?: (deltaX: number | null, width: number, releaseSpeed?: number) => void;
	onSwiped?: (newKey: K, direction: 'left' | 'right') => void;
	onOverswipeStart?: () => void;
	onOverswipeMove?: (detail: { deltaX: number }) => void;
	onOverswipeEnd?: (detail: PakkiSwiperOverswipeEndDetail) => void;
	children?: ReactNode;
	className?: string;
	style?: CSSProperties;
};

const SWIPE_DISTANCE_THRESHOLD = 70;
const MAX_SWIPE_DISTANCE = 120;
const OVERSWIPE_MAX_PULL = 72;
const FLICK_WINDOW_MS = 140;

type SwipeSample = { x: number; time: number };
type SwipeGesture = {
	startX: number;
	startY: number;
	source: 'pointer' | 'touch' | null;
	horizontal: boolean;
	previewing: boolean;
};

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

function hasSomethingToDoWithXSwipe(target: EventTarget | null, rootEl: HTMLElement | null): boolean {
	if (!(target instanceof Element)) return false;
	if (target.closest('[data-no-swipe]') || window.getSelection()?.toString()) return true;
	let el: HTMLElement | null = target instanceof HTMLElement ? target : target.parentElement;
	while (el != null && el !== rootEl) {
		if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable) {
			return true;
		}
		const computed = window.getComputedStyle(el);
		const scrollable = computed.overflowX === 'scroll' || computed.overflowX === 'auto';
		// Clipped text, sticky filters and absolutely positioned cards do not consume horizontal drags.
		if (scrollable && el.scrollWidth > el.clientWidth + 1) return true;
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

	const gestureRef = useRef<SwipeGesture | null>(null);
	const allowedSignRef = useRef(0);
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
		if (pullDistance || (!changed && gestureRef.current) || !shouldAnimatePakki() || typeof el.animate !== 'function') return;
		// Single-pane pages replace the old tab on release. Give the incoming
		// content a small lead from its side, or ease the same content back.
		const from = changed ? Math.sign(currentIdx - previousIndex) * 26 : distance;
		settleAnimation.current = el.animate([
			{ transform: `translateX(${from}px)`, opacity: changed ? 0.65 : 1 },
			{ transform: 'translateX(0px)', opacity: 1 },
		], { duration: changed ? 280 : 220, easing: PAKKI_EASING.move });
	}, [currentIdx, pullDistance]);

	useEffect(() => () => {
		setPakkiHorizontalSwipeActive(false);
		if (settleAnimation.current?.playState === 'running') settleAnimation.current.finish();
	}, []);

	const resetTouchState = useCallback((speed?: number) => {
		gestureRef.current = null;
		overswipeEngagedRef.current = false;
		overswipeDeltaRef.current = 0;
		setPullDistance(0);
		onSwipeProgress?.(null, swipeWidthRef.current, speed);
		setPakkiHorizontalSwipeActive(false);
	}, [onSwipeProgress]);

	const cancelGesture = useCallback(() => {
		if (!gestureRef.current) return;
		if (overswipeEngagedRef.current) onOverswipeEnd?.({ deltaX: overswipeDeltaRef.current, velocityX: 0, canceled: true });
		resetTouchState();
	}, [onOverswipeEnd, resetTouchState]);

	const handleTouchStart = useCallback((ev: TouchEvent<HTMLDivElement>) => {
		cancelGesture();
		if (!canTrackSwipe || ev.touches.length !== 1) return;
		const touch = ev.touches[0]!;
		if (touch.clientX <= PAKKI_LEFT_EDGE_SWIPE_PX) return;
		const source = ev.target instanceof Element ? ev.target.closest<HTMLElement>('[data-pakki-swiper]') : null;
		if (!source) return;
		const nested = source !== ev.currentTarget;
		const edge = source.dataset.pakkiSwipeEdge;
		if (nested && (!edge || source.parentElement?.closest('[data-pakki-swiper]') !== ev.currentTarget)) return;
		if (hasSomethingToDoWithXSwipe(ev.target, source)) return;
		// At a shared edge, the first horizontal movement selects one owner until release.
		const outward = edge === 'start' ? 1 : edge === 'end' ? -1 : 0;
		allowedSignRef.current = nested ? outward : -outward;
		gestureRef.current = { startX: touch.screenX, startY: touch.screenY, source: null, horizontal: false, previewing: false };
		overswipeEngagedRef.current = false;
		overswipeDeltaRef.current = 0;
		swipeWidthRef.current = rootRef.current?.clientWidth ?? 0;
		lastScreenXRef.current = touch.screenX;
		samplesRef.current = [{ x: 0, time: ev.timeStamp }];
		lastMoveTimeRef.current = Date.now();
		lastVelocityXRef.current = 0;
	}, [canTrackSwipe, cancelGesture]);

	const handleMove = useCallback((source: 'pointer' | 'touch', screenX: number, screenY: number, time: number) => {
		const gesture = gestureRef.current;
		if (!canTrackSwipe || !gesture) return;
		// Pointer moves can arrive before the browser starts sending touchmove.
		// Sample only one stream so a delayed duplicate cannot pull the pane back.
		gesture.source ??= source;
		if (gesture.source !== source) return;
		const dx = screenX - gesture.startX;
		const dy = screenY - gesture.startY;

		const tentative = !gesture.horizontal && Math.max(Math.abs(dx), Math.abs(dy)) <= PAKKI_SWIPE_LOCK_PX;
		if (tentative && !gesture.previewing && !canPreviewPakkiPan(dx, dy)) return;
		if (allowedSignRef.current * dx < 0) {
			if (gesture.horizontal) onSwipeProgress?.(0, swipeWidthRef.current);
			else if (gesture.previewing) cancelGesture();
			else if (!tentative) gestureRef.current = null;
			return;
		}
		const now = Date.now();
		const dt = Math.max(1, now - lastMoveTimeRef.current);
		lastVelocityXRef.current = (screenX - lastScreenXRef.current) / dt;
		lastScreenXRef.current = screenX;
		lastMoveTimeRef.current = now;

		if (!gesture.horizontal) {
			// A long press may have opened a menu since touchstart.
			if (!isHorizontalSwipe(dx, dy) || isPakkiDrawerOpen()) {
				cancelGesture();
				return;
			}
			gesture.previewing = tentative;
			gesture.horizontal = !tentative;
		}

		const samples = samplesRef.current;
		while (samples.length > 1 && samples[1].time <= time - FLICK_WINDOW_MS) samples.shift();
		samples.push({ x: dx, time });

		const travel = pakkiPanDistance(dx);
		if (overswipeEngagedRef.current && travel <= 0) {
			overswipeEngagedRef.current = false;
			overswipeDeltaRef.current = 0;
			onOverswipeEnd?.({ deltaX: 0, velocityX: 0, canceled: true });
		}
		if (liveOverswipeStart && allowOverswipeStart && isAtStartEdge && travel > 0) {
			if (!overswipeEngagedRef.current) {
				onSwipeProgress?.(null, swipeWidthRef.current);
				overswipeEngagedRef.current = true;
				setPakkiHorizontalSwipeActive(true);
			}
			overswipeDeltaRef.current = dx;
			setPullDistance(0);
			onOverswipeMove?.({ deltaX: travel });
			return;
		}

		if (onSwipeProgress && !canSwipeTabs) return;
		if (onSwipeProgress && !overswipeEngagedRef.current) {
			const blocked = travel < 0 ? isAtEndEdge : isAtStartEdge;
			const width = swipeWidthRef.current;
			const delta = blocked
				? Math.sign(travel) * 42 * (1 - Math.exp(-Math.abs(travel) / 100))
				: Math.sign(travel) * Math.min(Math.abs(travel), width);
			setPakkiHorizontalSwipeActive(true);
			onSwipeProgress(delta, width);
			return;
		}

		if (travel > 0 && isAtStartEdge) {
			if (!allowOverswipeStart) {
				setPullDistance(0);
				return;
			}
			setPakkiHorizontalSwipeActive(true);
			setPullDistance(Math.min(travel * 0.45, OVERSWIPE_MAX_PULL));
			return;
		}

		if (travel < 0 && isAtEndEdge) {
			setPullDistance(0);
			return;
		}

		setPakkiHorizontalSwipeActive(true);
		setPullDistance(Math.sign(travel) * Math.min(Math.abs(travel), MAX_SWIPE_DISTANCE));
	}, [
		allowOverswipeStart,
		cancelGesture,
		canSwipeTabs,
		canTrackSwipe,
		isAtEndEdge,
		isAtStartEdge,
		liveOverswipeStart,
		onOverswipeEnd,
		onOverswipeMove,
		onSwipeProgress,
	]);

	const handleTouchEnd = useCallback((ev: TouchEvent<HTMLDivElement>) => {
		const gesture = gestureRef.current;
		if (!gesture) return;
		if (!canTrackSwipe || (gesture.horizontal && isPakkiDrawerOpen())) {
			cancelGesture();
			return;
		}

		if (overswipeEngagedRef.current) {
			const idleMs = Date.now() - lastMoveTimeRef.current;
			const velocityX = idleMs > 120 ? 0 : lastVelocityXRef.current;
			onOverswipeEnd?.({
				deltaX: overswipeDeltaRef.current,
				velocityX,
				canceled: !gesture.horizontal,
			});
			resetTouchState();
			return;
		}

		const endTouch = ev.changedTouches[0];
		const dx = endTouch ? endTouch.screenX - gesture.startX : 0;
		const dy = endTouch ? endTouch.screenY - gesture.startY : 0;
		const stopped = Date.now() - lastMoveTimeRef.current > 100 && endTouch?.screenX === lastScreenXRef.current;
		const velocity = stopped ? 0 : releaseSpeed(samplesRef.current, dx, ev.timeStamp);
		const distance = Math.abs(dx);
		const threshold = onSwipeProgress && swipeWidthRef.current > 0 ? swipeWidthRef.current * 0.28 : SWIPE_DISTANCE_THRESHOLD;
		const flick = isHorizontalFlick(dx, dy, velocity) && (gesture.horizontal || !isPakkiDrawerOpen());
		const commit = gesture.horizontal && distance >= threshold && velocity > -0.25;
		let speed: number | undefined;
		if (allowedSignRef.current * dx >= 0 && (commit || flick)) {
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
		cancelGesture,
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
		onPointerMove: (ev: PointerEvent<HTMLDivElement>) => {
			if (ev.pointerType === 'touch' && ev.isPrimary) handleMove('pointer', ev.screenX, ev.screenY, ev.timeStamp);
		},
		onPointerCancel: (ev: PointerEvent<HTMLDivElement>) => {
			if (ev.pointerType === 'touch' && ev.isPrimary) cancelGesture();
		},
		onTouchMove: (ev: TouchEvent<HTMLDivElement>) => {
			if (ev.touches.length !== 1) return;
			const touch = ev.touches[0]!;
			handleMove('touch', touch.screenX, touch.screenY, ev.timeStamp);
		},
		onTouchEnd: handleTouchEnd,
		onTouchCancel: cancelGesture,
	},
	onSwipeProgress ? children : h('div', {
		ref: childrenRef,
		className: styles.swiperChildren,
		style: { transform: `translateX(${pullDistance}px)` },
	}, children),
	);
}
