/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { cx, h } from '../shell/h.js';
import {
	cancelPakkiWaapi,
	capturePakkiPaneSnapshot,
	consumePakkiPaneSnapshot,
	createPakkiVisualGhost,
	registerPakkiPaneSnapshotCapturer,
	runPakkiWaapi,
	usePakkiAnimated,
} from '../core/pakki-choreography.js';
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
	allowOverswipeStart?: boolean;
	liveOverswipeStart?: boolean;
	onTabChange?: (key: K) => void;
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

function hasSomethingToDoWithXSwipe(target: EventTarget | null, rootEl: HTMLElement | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	let el: HTMLElement | null = target;
	while (el != null && el !== rootEl) {
		if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable) {
			return true;
		}
		if (el.scrollWidth > el.clientWidth) {
			return true;
		}
		const computed = window.getComputedStyle(el);
		if (computed.position === 'absolute' || computed.position === 'fixed' || computed.position === 'sticky') {
			return true;
		}
		if (computed.overflowX === 'scroll' || computed.overflowX === 'auto') {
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
	allowOverswipeStart = false,
	liveOverswipeStart = false,
	onTabChange,
	onSwiped,
	onOverswipeStart,
	onOverswipeMove,
	onOverswipeEnd,
	children,
	className,
	style,
}: PakkiSwiperProps<K>) {
	const rootRef = useRef<HTMLDivElement | null>(null);
	const childrenRef = useRef<HTMLDivElement | null>(null);
	const ghostLayerRef = useRef<HTMLDivElement | null>(null);
	const animated = usePakkiAnimated();
	const swiperAnimRef = useRef<{ outgoing: Animation | null; incoming: Animation | null; timer: number | null }>({
		outgoing: null,
		incoming: null,
		timer: null,
	});

	const [pullDistance, setPullDistance] = useState(0);
	const [isSwipingClass, setIsSwipingClass] = useState(false);

	const prevTabIndexRef = useRef<number>(tabs.findIndex((t) => t.key === tab));
	const lastSlideDirectionRef = useRef<'left' | 'right' | null>(null);

	const trackingRef = useRef(false);
	const swipeAbortedRef = useRef(false);
	const touchDirectionRef = useRef<'horizontal' | 'vertical' | null>(null);
	const startXRef = useRef(0);
	const startYRef = useRef(0);
	const lastScreenXRef = useRef(0);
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

	const clearSwiperAnimations = useCallback(() => {
		const st = swiperAnimRef.current;
		if (st.timer != null) {
			window.clearTimeout(st.timer);
			st.timer = null;
		}
		cancelPakkiWaapi(st.outgoing);
		st.outgoing = null;
		cancelPakkiWaapi(st.incoming);
		st.incoming = null;
		ghostLayerRef.current?.replaceChildren();
	}, []);

	useEffect(() => {
		if (!animated || tab == null) return undefined;
		return registerPakkiPaneSnapshotCapturer('swiper', () => {
			if (!childrenRef.current) return null;
			return {
				paneKey: String(tab),
				ghost: createPakkiVisualGhost(childrenRef.current, { scrollTop: 0 }),
			};
		});
	}, [animated, tab]);

	useLayoutEffect(() => {
		const nextIdx = tabs.findIndex((t) => t.key === tab);
		const prevIdx = prevTabIndexRef.current;
		prevTabIndexRef.current = nextIdx;
		if (prevIdx === -1 || nextIdx === -1 || prevIdx === nextIdx) return;
		const dir: 'left' | 'right' = prevIdx < nextIdx ? 'left' : 'right';
		lastSlideDirectionRef.current = dir;
		const pendingGhost = consumePakkiPaneSnapshot('swiper', tab != null ? String(tab) : undefined);
		clearSwiperAnimations();
		if (!animated) return;

		if (pendingGhost && ghostLayerRef.current) {
			ghostLayerRef.current.appendChild(pendingGhost);
			const outOffset = dir === 'left' ? '-32%' : '32%';
			const outAnim = runPakkiWaapi(pendingGhost, [
				{ opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
				{ opacity: 0, transform: `translate3d(${outOffset}, 0, 0) scale(0.97)` },
			], {
				duration: 240,
				easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
			});
			if (outAnim) {
				swiperAnimRef.current.outgoing = outAnim;
				outAnim.onfinish = () => {
					pendingGhost.remove();
					if (swiperAnimRef.current.outgoing === outAnim) {
						swiperAnimRef.current.outgoing = null;
					}
				};
			}
			swiperAnimRef.current.timer = window.setTimeout(() => {
				pendingGhost.remove();
				swiperAnimRef.current.timer = null;
			}, 290);
		}

		const el = childrenRef.current;
		if (!el) return;
		const startOffset = pendingGhost
			? (dir === 'left' ? '44%' : '-44%')
			: (dir === 'left' ? '38%' : '-38%');
		const inAnim = runPakkiWaapi(el, [
			{ opacity: pendingGhost ? 0.05 : 0.25, transform: `translate3d(${startOffset}, 0, 0) scale(0.985)` },
			{ opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
		], {
			duration: 280,
			easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
		});
		if (inAnim) {
			swiperAnimRef.current.incoming = inAnim;
			inAnim.onfinish = () => {
				if (swiperAnimRef.current.incoming === inAnim) {
					swiperAnimRef.current.incoming = null;
				}
			};
		}
	}, [animated, clearSwiperAnimations, tab, tabs]);

	useEffect(() => () => {
		setPakkiHorizontalSwipeActive(false);
		clearSwiperAnimations();
		if (classClearTimerRef.current != null) window.clearTimeout(classClearTimerRef.current);
	}, [clearSwiperAnimations]);

	const resetTouchState = useCallback(() => {
		trackingRef.current = false;
		touchDirectionRef.current = null;
		overswipeEngagedRef.current = false;
		overswipeDeltaRef.current = 0;
		setPullDistance(0);
		setPakkiHorizontalSwipeActive(false);
		if (classClearTimerRef.current != null) window.clearTimeout(classClearTimerRef.current);
		classClearTimerRef.current = window.setTimeout(() => {
			setIsSwipingClass(false);
		}, 400);
	}, []);

	const handleTouchStart = useCallback((ev: TouchEvent<HTMLDivElement>) => {
		if (!canTrackSwipe || ev.touches.length !== 1) return;
		const touch = ev.touches[0]!;
		if (touch.clientX <= PAKKI_LEFT_EDGE_SWIPE_PX) {
			swipeAbortedRef.current = true;
			return;
		}
		if (hasSomethingToDoWithXSwipe(ev.target, rootRef.current)) {
			swipeAbortedRef.current = true;
			return;
		}
		swipeAbortedRef.current = false;
		trackingRef.current = true;
		touchDirectionRef.current = null;
		overswipeEngagedRef.current = false;
		overswipeDeltaRef.current = 0;
		startXRef.current = touch.screenX;
		startYRef.current = touch.screenY;
		lastScreenXRef.current = touch.screenX;
		lastMoveTimeRef.current = Date.now();
		lastVelocityXRef.current = 0;
	}, [canTrackSwipe]);

	const handleTouchMove = useCallback((ev: TouchEvent<HTMLDivElement>) => {
		if (!canTrackSwipe || !trackingRef.current || swipeAbortedRef.current || ev.touches.length !== 1) return;
		const touch = ev.touches[0]!;
		const dx = touch.screenX - startXRef.current;
		const dy = touch.screenY - startYRef.current;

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

		if (liveOverswipeStart && allowOverswipeStart && isAtStartEdge && dx > 0) {
			if (!overswipeEngagedRef.current && dx >= 8) {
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
		canTrackSwipe,
		isAtEndEdge,
		isAtStartEdge,
		liveOverswipeStart,
		onOverswipeEnd,
		onOverswipeMove,
		resetTouchState,
	]);

	const handleTouchFinish = useCallback((ev: TouchEvent<HTMLDivElement>, canceled: boolean) => {
		if (!canTrackSwipe || !trackingRef.current || swipeAbortedRef.current) {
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

		if (!canceled && touchDirectionRef.current === 'horizontal' && Math.abs(dx) > SWIPE_DISTANCE_THRESHOLD) {
			if (dx > 0) {
				if (canSwipeTabs && currentIdx > 0 && !tabs[currentIdx - 1]?.onClick) {
					const targetKey = tabs[currentIdx - 1]!.key;
					capturePakkiPaneSnapshot('swiper');
					onTabChange?.(targetKey);
					onSwiped?.(targetKey, 'right');
				} else if (allowOverswipeStart && isAtStartEdge) {
					onOverswipeStart?.();
				}
			} else if (dx < 0 && canSwipeTabs && currentIdx !== -1 && currentIdx < tabs.length - 1 && !tabs[currentIdx + 1]?.onClick) {
				const targetKey = tabs[currentIdx + 1]!.key;
				capturePakkiPaneSnapshot('swiper');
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
		onTabChange,
		resetTouchState,
		tabs,
	]);

	return h('div', {
		ref: rootRef,
		className: cx(styles.swiperRoot, className),
		style,
		onTouchStart: handleTouchStart,
		onTouchMove: handleTouchMove,
		onTouchEnd: (ev: TouchEvent<HTMLDivElement>) => handleTouchFinish(ev, false),
		onTouchCancel: (ev: TouchEvent<HTMLDivElement>) => handleTouchFinish(ev, true),
	},
	h('div', {
		ref: ghostLayerRef,
		className: styles.swiperGhostLayer,
		'aria-hidden': true,
	}),
	h('div', {
		ref: childrenRef,
		className: cx(styles.swiperChildren, isSwipingClass && styles.swiperSwiping),
		style: { ['--swipe' as string]: `${pullDistance}px` },
	}, children),
	);
}
