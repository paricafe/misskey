/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { cx, h } from '../shell/h.js';
import { shouldAnimatePakki } from '../core/pakki-motion.js';
import { setPakkiHorizontalSwipeActive } from './shared-gesture-state.js';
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
	onSwipeProgress?: (deltaX: number, width: number) => void;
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
const SWIPE_DIRECTION_ANGLE_THRESHOLD = 50;

function hasSomethingToDoWithXSwipe(target: EventTarget | null, rootEl: HTMLElement | null, continuous: boolean): boolean {
	if (!(target instanceof Element)) return false;
	if (target.closest('[data-no-swipe]') || window.getSelection()?.toString()) return true;
	let el: HTMLElement | null = target instanceof HTMLElement ? target : target.parentElement;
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
	const [isSwipingClass, setIsSwipingClass] = useState(false);

	const prevTabIndexRef = useRef<number>(tabs.findIndex((t) => t.key === tab));

	const trackingRef = useRef(false);
	const swipeAbortedRef = useRef(false);
	const touchDirectionRef = useRef<'horizontal' | 'vertical' | null>(null);
	const allowedSignRef = useRef(0);
	const startXRef = useRef(0);
	const startYRef = useRef(0);
	const lastScreenXRef = useRef(0);
	const swipeWidthRef = useRef(0);
	const lastMoveTimeRef = useRef(0);
	const lastVelocityXRef = useRef(0);
	const overswipeEngagedRef = useRef(false);
	const overswipeDeltaRef = useRef(0);
	const classClearTimerRef = useRef<number | null>(null);

	const canSwipeTabs = enableHorizontalSwipe && tabs.length > 1;
	const canTrackSwipe = canSwipeTabs || allowOverswipeStart;

	const currentIdx = tabs.findIndex((t) => t.key === tab);
	const isAtStartEdge = !canSwipeTabs || currentIdx <= 0 || Boolean(tabs[currentIdx - 1]?.onClick);
	const isAtEndEdge = !canSwipeTabs || currentIdx === -1 || currentIdx >= tabs.length - 1 || Boolean(tabs[currentIdx + 1]?.onClick);

	useLayoutEffect(() => {
		const nextIdx = tabs.findIndex((t) => t.key === tab);
		const prevIdx = prevTabIndexRef.current;
		prevTabIndexRef.current = nextIdx;
		if (onSwipeProgress || prevIdx === -1 || nextIdx === -1 || prevIdx === nextIdx) return;
		const el = childrenRef.current;
		if (!el || !shouldAnimatePakki() || typeof el.animate !== 'function') return;
		el.animate(
			[
				{ opacity: 0 },
				{ opacity: 1 },
			],
			{
				duration: 150,
				easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
			},
		);
	}, [onSwipeProgress, tab, tabs]);

	useEffect(() => () => {
		setPakkiHorizontalSwipeActive(false);
		if (classClearTimerRef.current != null) window.clearTimeout(classClearTimerRef.current);
	}, []);

	const resetTouchState = useCallback(() => {
		trackingRef.current = false;
		touchDirectionRef.current = null;
		overswipeEngagedRef.current = false;
		overswipeDeltaRef.current = 0;
		setPullDistance(0);
		onSwipeProgress?.(0, swipeWidthRef.current);
		setPakkiHorizontalSwipeActive(false);
		if (classClearTimerRef.current != null) window.clearTimeout(classClearTimerRef.current);
		classClearTimerRef.current = window.setTimeout(() => {
			setIsSwipingClass(false);
		}, 400);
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
		lastMoveTimeRef.current = Date.now();
		lastVelocityXRef.current = 0;
	}, [canTrackSwipe, onOverswipeEnd, onSwipeProgress, resetTouchState]);

	const handleTouchMove = useCallback((ev: TouchEvent<HTMLDivElement>) => {
		if (!canTrackSwipe || !trackingRef.current || swipeAbortedRef.current || ev.touches.length !== 1) return;
		const touch = ev.touches[0]!;
		const dx = touch.screenX - startXRef.current;
		const dy = touch.screenY - startYRef.current;

		if (onSwipeProgress && !touchDirectionRef.current && Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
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
			const angle = Math.abs(Math.atan2(dy, dx) * (180 / Math.PI));
			if (angle > 90 - SWIPE_DIRECTION_ANGLE_THRESHOLD && angle < 90 + SWIPE_DIRECTION_ANGLE_THRESHOLD) {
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

		if (touchDirectionRef.current !== 'horizontal') return;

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
				setIsSwipingClass(true);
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
			setIsSwipingClass(true);
			setPullDistance(Math.min(dx * 0.45, OVERSWIPE_MAX_PULL));
			return;
		}

		if (dx < 0 && isAtEndEdge) {
			setPullDistance(0);
			return;
		}

		setPakkiHorizontalSwipeActive(true);
		setIsSwipingClass(true);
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

		const velocity = Date.now() - lastMoveTimeRef.current < 90 ? lastVelocityXRef.current * Math.sign(dx) : 0;
		const commit = onSwipeProgress && swipeWidthRef.current > 0
			? velocity > -0.25 && (Math.abs(dx) >= swipeWidthRef.current * 0.28 || (Math.abs(dx) >= 18 && velocity >= 0.32))
			: Math.abs(dx) > SWIPE_DISTANCE_THRESHOLD;
		if (!canceled && touchDirectionRef.current === 'horizontal' && allowedSignRef.current * dx >= 0 && commit) {
			if (dx > 0) {
				if (canSwipeTabs && currentIdx > 0 && !tabs[currentIdx - 1]?.onClick) {
					const targetKey = tabs[currentIdx - 1]!.key;
					onTabChange?.(targetKey);
					onSwiped?.(targetKey, 'right');
				} else if (allowOverswipeStart && isAtStartEdge) {
					onOverswipeStart?.();
				}
			} else if (dx < 0 && canSwipeTabs && currentIdx !== -1 && currentIdx < tabs.length - 1 && !tabs[currentIdx + 1]?.onClick) {
				const targetKey = tabs[currentIdx + 1]!.key;
				onTabChange?.(targetKey);
				onSwiped?.(targetKey, 'left');
			}
		}

		resetTouchState();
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
		className: cx(styles.swiperChildren, isSwipingClass && styles.swiperSwiping),
		style: { transform: `translateX(${pullDistance}px)` },
	}, children),
	);
}
