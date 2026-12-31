/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { consumeDismissPress } from '../ui/pakki-dismiss-press.js';
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { isPakkiTouchClick, supportsPakkiSwitchHaptics } from '../core/pakki-haptics.js';
import { easeOutCubic, lerp, shouldAnimatePakki } from '../core/pakki-motion.js';
import {
	cancelPakkiRouteOnHover,
	prefetchPakkiRoute,
	prefetchPakkiRouteChunks,
	prefetchPakkiRouteOnHover,
} from '../core/pakki-warmup.js';
import { i18n } from '../core/runtime.js';
import { usePakkiPref } from '../core/settings-context.js';
import { isHorizontalFlick } from '../ui/shared-gesture-state.js';
import { syncPointerCapture } from './drawer-gesture.js';
import { cx, Fragment, h } from './h.js';
import { isRouteActive, isTimelinePath, shouldHideMobileFab } from './layout-rules.js';
import shellStyles from './pakki-shell.module.scss';
import styles from './pakki-mobile.module.scss';
import { usePakkiNavIndicator } from './use-pakki-nav-indicator.js';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import type { PakkiBridgeActions, PakkiSnapshot } from '../core/types.js';

type PakkiMobileNavProps = {
	snapshot: PakkiSnapshot;
	shownFullPath?: string;
	actions: PakkiBridgeActions;
	onScrollToTop: () => void;
	inert?: boolean;
};

type MobileDockTab = {
	id: string;
	route: string;
	icon: string;
	label: string;
	dot?: boolean;
};

function isDockTabActive(fullPath: string, tab: MobileDockTab): boolean {
	return tab.id === 'timeline' ? isTimelinePath(fullPath) : isRouteActive(fullPath, tab.route);
}

type DockDragState = {
	pointerId: number;
	startX: number;
	startY: number;
	startTime: number;
	crossedSlot: boolean;
	startSlot: number;
	trackLeft: number;
	slotWidth: number;
	anchorAtFinger: boolean;
	midFlightStart: boolean;
	dragging: boolean;
	targetSlot: number;
	visualSlot: number;
	catchupFromSlot: number;
	catchupStartTime: number;
	catchupDurationMs: number;
	lastFrameTime: number;
	lastMoveTime: number;
	speed: number;
};

function clampSlot(slot: number, maxSlot: number): number {
	return Math.max(0, Math.min(maxSlot, slot));
}

function slotAt(drag: DockDragState, x: number, maxSlot: number): number {
	const slot = drag.anchorAtFinger
		? (x - drag.trackLeft) / drag.slotWidth - 0.5
		: drag.startSlot + (x - drag.startX) / drag.slotWidth;
	return clampSlot(slot, maxSlot);
}

function dockPivot(slot: number, maxSlot: number): string {
	// Stretch towards the inside of the dock at either end.
	return `${slot / maxSlot * 100}% 50%`;
}

function dragShape(speed: number) {
	return `scale(${1.01 + .03 * speed}, ${.995 - .015 * speed})`;
}

function flowDock(surface: HTMLElement, start: string, distance: number, released: boolean) {
	const reach = Math.min(.055, .025 + .01 * Math.abs(distance));
	return surface.animate([
		{ transform: start, easing: released ? 'cubic-bezier(.2,0,.2,1)' : 'ease-out' },
		...(released ? [] : [{
			transform: `scale(${1 + reach}, ${1 - reach * .5})`,
			offset: .35, easing: 'ease-in-out',
		}]),
		{ transform: 'scale(1)' },
	], { duration: released ? 160 : 238 });
}

export const PakkiMobileNav = memo<PakkiMobileNavProps>(({
	snapshot,
	shownFullPath,
	actions,
	onScrollToTop,
	inert,
}) => {
	const dockRef = useRef<HTMLElement | null>(null);
	const fabRef = useRef<HTMLButtonElement | null>(null);
	const surfaceRef = useRef<HTMLSpanElement | null>(null);
	const flowRef = useRef<Animation | null>(null);
	const indicatorRafRef = useRef<number | null>(null);
	const dragRef = useRef<DockDragState | null>(null);
	const [isDockDragging, setIsDockDragging] = useState(false);
	const [dragHighlightIndex, setDragHighlightIndex] = useState<number | null>(null);
	const [haptics] = usePakkiPref('experimental.enableHapticFeedback', true);
	const nativeSwitch = haptics && supportsPakkiSwitchHaptics();

	const committedFullPath = shownFullPath ?? snapshot.fullPath;
	const isRoutePending = committedFullPath !== snapshot.fullPath;
	const fourthRoute = snapshot.user ? '/my/notifications' : '/announcements';
	const fourthIcon = snapshot.user ? 'ti ti-bell' : 'ti ti-speakerphone';
	const fourthLabel = snapshot.user ? i18n.ts.notifications : i18n.ts.announcements;
	const fourthDot = Boolean(snapshot.user && (snapshot.user.hasUnreadNotification || (snapshot.user.unreadNotificationsCount ?? 0) > 0));
	const showFab = Boolean(snapshot.user && !shouldHideMobileFab(committedFullPath));

	const fifthRoute = !snapshot.user
		? '/about'
		: snapshot.user.chatAvailable
			? '/chat'
			: `/@${snapshot.user.username}`;
	const fifthIcon = !snapshot.user
		? 'ti ti-info-circle'
		: snapshot.user.chatAvailable
			? 'ti ti-messages'
			: 'ti ti-user';
	const fifthLabel = !snapshot.user
		? i18n.ts.instanceInfo
		: snapshot.user.chatAvailable
			? i18n.ts.directMessage_short
			: i18n.ts.profile;
	const fifthDot = Boolean(snapshot.user?.chatAvailable && (snapshot.user.hasUnreadChatMessages || snapshot.user.hasUnreadDirectMessages));

	const tabs: MobileDockTab[] = [
		{
			id: 'timeline',
			route: snapshot.user ? '/' : '/timeline',
			icon: 'ti ti-home',
			label: i18n.ts.timeline,
		},
		{
			id: 'explore',
			route: '/explore',
			icon: 'ti ti-hash',
			label: i18n.ts.explore,
		},
		{
			id: 'search',
			route: '/search',
			icon: 'ti ti-search',
			label: i18n.ts.search,
		},
		{
			id: 'fourth',
			route: fourthRoute,
			icon: fourthIcon,
			label: fourthLabel,
			dot: fourthDot,
		},
		{
			id: 'fifth',
			route: fifthRoute,
			icon: fifthIcon,
			label: fifthLabel,
			dot: fifthDot,
		},
	];

	const activeIndex = tabs.findIndex((tab) => isDockTabActive(snapshot.fullPath, tab));
	const layoutKey = `${fourthRoute}:${fifthRoute}`;
	const previous = useRef({ activeIndex, isDockDragging, layoutKey });
	const highlightedIndex = dragHighlightIndex != null ? dragHighlightIndex : activeIndex;
	const indicatorRef = usePakkiNavIndicator({
		transform: activeIndex < 0 ? null : `translate3d(${activeIndex * 100}%, 0, 0)`,
		animated: snapshot.animation,
		layoutKey,
		dragging: isDockDragging,
	});

	useLayoutEffect(() => {
		const surface = surfaceRef.current;
		if (!surface) return;
		const from = previous.current;
		previous.current = { activeIndex, isDockDragging, layoutKey };
		if (!isDockDragging && activeIndex >= 0) surface.style.transformOrigin = dockPivot(activeIndex, tabs.length - 1);

		const flow = flowRef.current;
		const start = flow?.playState === 'running' || from.isDockDragging
			? window.getComputedStyle(surface).transform : 'scale(1)';
		if (flow?.playState === 'running') flow.finish();
		flowRef.current = null;
		surface.style.transform = isDockDragging && snapshot.animation ? dragShape(dragRef.current?.speed ?? 0) : 'scale(1)';
		if (!snapshot.animation || !surface.animate || isDockDragging || from.layoutKey !== layoutKey || activeIndex < 0) return;
		if (!from.isDockDragging && (from.activeIndex < 0 || from.activeIndex === activeIndex)) return;
		flowRef.current = flowDock(surface, start, activeIndex - from.activeIndex, from.isDockDragging);
	}, [activeIndex, isDockDragging, layoutKey, snapshot.animation, tabs.length]);

	const cancelDockDrag = useCallback(() => {
		const drag = dragRef.current;
		if (!drag) return;
		syncPointerCapture(dockRef.current, drag.pointerId, false);
		if (indicatorRafRef.current != null) {
			window.cancelAnimationFrame(indicatorRafRef.current);
			indicatorRafRef.current = null;
		}
		dragRef.current = null;
		setIsDockDragging(false);
		setDragHighlightIndex(null);
	}, []);

	useLayoutEffect(() => {
		cancelDockDrag();
	}, [cancelDockDrag, inert, snapshot.fullPath, snapshot.viewport, fourthRoute, fifthRoute]);

	useEffect(() => {
		window.addEventListener('blur', cancelDockDrag);
		window.addEventListener('resize', cancelDockDrag);
		return () => {
			window.removeEventListener('blur', cancelDockDrag);
			window.removeEventListener('resize', cancelDockDrag);
			cancelDockDrag();
		};
	}, [cancelDockDrag]);

	const activateTab = useCallback((tab: MobileDockTab) => {
		if (isDockTabActive(snapshot.fullPath, tab)) {
			if (!isRoutePending && tab.id === 'timeline' && isTimelinePath(committedFullPath)) {
				onScrollToTop();
			}
			return;
		}
		actions.navigate(tab.route, tab.id === 'timeline' ? { mode: 'peer', restoreTimeline: true } : { mode: 'peer' });
	}, [actions, committedFullPath, isRoutePending, onScrollToTop, snapshot.fullPath]);

	const handleDockPointerDown = useCallback((ev: ReactPointerEvent<HTMLElement>) => {
		if (ev.button !== 0 && ev.pointerType === 'mouse') return;
		const dockEl = dockRef.current;
		if (!dockEl) return;
		const rect = dockEl.getBoundingClientRect();
		const horizontalPad = 4;
		const trackWidth = rect.width - horizontalPad * 2;
		if (trackWidth <= 0) return;

		const slotWidth = trackWidth / tabs.length;
		const trackLeft = rect.left + horizontalPad;
		const maxSlot = tabs.length - 1;
		const pressedIndex = clampSlot(Math.floor((ev.clientX - trackLeft) / slotWidth), maxSlot);
		const pressedTab = tabs[pressedIndex];
		if (pressedTab) {
			if (!ev.pointerType || ev.pointerType === 'mouse') {
				prefetchPakkiRoute(pressedTab.route);
			} else {
				prefetchPakkiRouteChunks(pressedTab.route);
			}
		}
		const startSlot = activeIndex >= 0 ? activeIndex : pressedIndex;
		const indRect = activeIndex >= 0 ? indicatorRef.current?.getBoundingClientRect() : null;
		const liveVisualSlot = indRect && indRect.width > 0
			? clampSlot((indRect.left - trackLeft) / slotWidth, maxSlot)
			: startSlot;
		const midFlightStart = Math.abs(liveVisualSlot - startSlot) > 0.1;

		dragRef.current = {
			pointerId: ev.pointerId,
			startX: ev.clientX,
			startY: ev.clientY,
			startTime: ev.timeStamp,
			crossedSlot: false,
			startSlot,
			trackLeft,
			slotWidth,
			anchorAtFinger: activeIndex < 0 || pressedIndex !== activeIndex || midFlightStart,
			midFlightStart,
			dragging: false,
			targetSlot: startSlot,
			visualSlot: liveVisualSlot,
			catchupFromSlot: liveVisualSlot,
			catchupStartTime: 0,
			catchupDurationMs: 0,
			lastFrameTime: 0,
			lastMoveTime: ev.timeStamp,
			speed: 0,
		};
	}, [activeIndex, indicatorRef, tabs.length]);

	const renderIndicatorFrame = useCallback((maxSlot: number) => {
		indicatorRafRef.current = null;
		const cur = dragRef.current;
		const indicatorEl = indicatorRef.current;
		if (!cur || !indicatorEl) return;

		const now = window.performance.now();
		let catchingUp = false;
		let nextVisual = cur.targetSlot;
		if (cur.catchupDurationMs > 0) {
			const elapsed = Math.max(0, now - cur.catchupStartTime);
			if (elapsed < cur.catchupDurationMs) {
				nextVisual = lerp(cur.catchupFromSlot, cur.targetSlot, easeOutCubic(elapsed / cur.catchupDurationMs));
				catchingUp = true;
			} else {
				cur.catchupDurationMs = 0;
			}
		}

		const frameDt = Math.max(8, now - (cur.lastFrameTime || now));
		const visualSpeed = Math.min(1, Math.abs(nextVisual - cur.visualSlot) * 105 / frameDt);
		const shapeSpeed = catchingUp ? Math.max(cur.speed, visualSpeed) : cur.speed;
		cur.visualSlot = nextVisual;
		cur.lastFrameTime = now;

		indicatorEl.style.transform = `translate3d(${(nextVisual * 100).toFixed(2)}%, 0, 0)`;
		const surface = surfaceRef.current;
		if (surface) {
			surface.style.transformOrigin = dockPivot(nextVisual, maxSlot);
			if (snapshot.animation && shouldAnimatePakki()) {
				surface.style.transform = dragShape(shapeSpeed);
			}
		}
		if (catchingUp) {
			indicatorRafRef.current = window.requestAnimationFrame(() => renderIndicatorFrame(maxSlot));
		}
	}, [indicatorRef, snapshot.animation]);

	const handleDockPointerMove = useCallback((ev: ReactPointerEvent<HTMLElement>) => {
		const drag = dragRef.current;
		if (!drag || drag.pointerId !== ev.pointerId) return;
		const dx = ev.clientX - drag.startX;
		const maxSlot = tabs.length - 1;
		const nextSlot = slotAt(drag, ev.clientX, maxSlot);

		if (!drag.dragging) {
			if (Math.abs(dx) < 6) return;
			drag.dragging = true;
			const dist = Math.abs(nextSlot - drag.visualSlot);
			const shouldCatchUp = snapshot.animation
				&& shouldAnimatePakki()
				&& activeIndex >= 0
				&& drag.anchorAtFinger
				&& dist > 0.05;
			const now = window.performance.now();
			drag.catchupFromSlot = drag.visualSlot;
			drag.catchupStartTime = now;
			drag.catchupDurationMs = shouldCatchUp
				? Math.round(115 + Math.min(3, Math.max(0, dist - 1)) * 20)
				: 0;
			drag.lastFrameTime = now;
			syncPointerCapture(dockRef.current, ev.pointerId, true);
			setIsDockDragging(true);
		}

		const rounded = Math.round(nextSlot);
		if (rounded !== Math.round(drag.targetSlot)) {
			drag.crossedSlot = true;
			if (haptics && ev.pointerType === 'touch') actions.triggerHaptic?.('step');
		}
		const elapsed = Math.max(8, ev.timeStamp - drag.lastMoveTime);
		drag.speed = .4 * drag.speed + .6 * Math.min(1, Math.abs(nextSlot - drag.targetSlot) * 105 / elapsed);
		drag.lastMoveTime = ev.timeStamp;
		drag.targetSlot = nextSlot;
		if (indicatorRafRef.current == null) {
			indicatorRafRef.current = window.requestAnimationFrame(() => renderIndicatorFrame(maxSlot));
		}
		setDragHighlightIndex((prev) => (prev === rounded ? prev : rounded));
	}, [actions, activeIndex, haptics, renderIndicatorFrame, snapshot.animation, tabs.length]);

	const finishDockDrag = useCallback((ev: ReactPointerEvent<HTMLElement>, canceled: boolean) => {
		const drag = dragRef.current;
		if (!drag || drag.pointerId !== ev.pointerId) return;
		cancelDockDrag();

		const dx = ev.clientX - drag.startX;
		const speed = Math.abs(dx) / Math.max(16, ev.timeStamp - drag.startTime);
		const flick = ev.pointerType === 'touch' && !drag.anchorAtFinger && !drag.crossedSlot
			&& isHorizontalFlick(dx, ev.clientY - drag.startY, speed);
		if (drag.dragging || flick) {
			let targetIndex = Math.round(slotAt(drag, ev.clientX, tabs.length - 1));
			if (flick && targetIndex === activeIndex) {
				targetIndex = clampSlot(activeIndex + Math.sign(dx), tabs.length - 1);
			}
			const targetTab = tabs[targetIndex];
			if (!canceled && targetTab && !isDockTabActive(snapshot.fullPath, targetTab)) {
				if (haptics && ev.pointerType === 'touch' && targetIndex !== Math.round(drag.targetSlot)) actions.triggerHaptic?.('step');
				actions.navigate(targetTab.route, { mode: 'peer' });
			}
			if (!canceled) consumeDismissPress(ev, ['touchend', 'click']);
			return;
		}
	}, [actions, activeIndex, cancelDockDrag, haptics, snapshot.fullPath, tabs]);

	useEffect(() => {
		const guardTouchMove = (ev: globalThis.TouchEvent) => {
			if (ev.cancelable) ev.preventDefault();
		};
		const dockEl = dockRef.current;
		const fabEl = fabRef.current;
		dockEl?.addEventListener('touchmove', guardTouchMove, { passive: false });
		fabEl?.addEventListener('touchmove', guardTouchMove, { passive: false });
		return () => {
			dockEl?.removeEventListener('touchmove', guardTouchMove);
			fabEl?.removeEventListener('touchmove', guardTouchMove);
		};
	}, [showFab]);

	return h(Fragment, null,
		showFab && h('button', {
			ref: fabRef,
			type: 'button',
			className: styles.mobileFab,
			'aria-label': i18n.ts.note,
			'data-pakki-mobile-fab': 'true',
			'data-testid': 'open-post-form',
			inert: inert ? true : undefined,
			onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
				const composeButton = ev.currentTarget;
				// WebKit needs the editor to focus inside the original tap.
				flushSync(() => { void actions.openCompose({ composeButton }); });
			},
			onContextMenu: (ev: ReactMouseEvent<HTMLElement>) => {
				ev.preventDefault();
				ev.stopPropagation();
			},
		}, h('i', { className: 'ti ti-feather' })),

		h('nav', {
			ref: dockRef,
			className: styles.mobileBottomBar,
			style: { ['--pakki-dock-slots' as string]: String(tabs.length) },
			'data-pakki-mobile-dock': 'true',
			'aria-label': i18n.ts.menu,
			inert: inert ? true : undefined,
			onPointerDown: handleDockPointerDown,
			onPointerMove: handleDockPointerMove,
			onPointerUp: (ev: ReactPointerEvent<HTMLElement>) => finishDockDrag(ev, false),
			onPointerCancel: (ev: ReactPointerEvent<HTMLElement>) => finishDockDrag(ev, true),
			onContextMenu: (ev: ReactMouseEvent<HTMLElement>) => {
				ev.preventDefault();
				ev.stopPropagation();
			},
		},
		h('div', {
			key: 'dock-indicator',
			ref: indicatorRef,
			className: cx(
				styles.mobileDockIndicator,
				isDockDragging && styles.mobileDockIndicatorDragging,
			),
			'data-pakki-dock-indicator': 'true',
			'data-pakki-dock-dragging': isDockDragging ? 'true' : 'false',
			'aria-hidden': true,
		}, h('span', { ref: surfaceRef, className: styles.mobileDockSurface })),
		tabs.map((tab, index) => {
			const isActive = highlightedIndex === index;
			const current = activeIndex === index;
			const pending = current && isRoutePending;
			const className = cx(
				styles.mobileBottomBtn,
				isActive && styles.mobileBottomBtnActive,
				pending && styles.mobileBottomBtnPending,
			);
			const icon = h('i', { className: cx(tab.icon, shellStyles.navGlyph, isActive && shellStyles.navGlyphActive) });
			const content = tab.dot
				? h('span', { className: shellStyles.navIconWrap },
					icon,
					h('span', { className: shellStyles.navDot }),
				)
				: icon;
			if (nativeSwitch) {
				// The switch receives the touch directly. Its label covers any area
				// left over when WebKit enforces the native control's intrinsic size.
				return h('label', {
					key: tab.id,
					className,
					'data-pakki-nav-pending': pending ? 'true' : undefined,
					onPointerEnter: (ev) => {
						if (!ev.pointerType || ev.pointerType === 'mouse') prefetchPakkiRouteOnHover(tab.route);
					},
					onPointerLeave: () => cancelPakkiRouteOnHover(tab.route),
					onClick: (ev) => {
						if (ev.target instanceof HTMLInputElement || (!current && isPakkiTouchClick(ev.nativeEvent))) return;
						ev.preventDefault();
						activateTab(tab);
					},
				}, h('input', {
					type: 'checkbox',
					switch: !current && !isDockDragging ? '' : undefined,
					role: 'button',
					className: styles.mobileDockControl,
					'aria-label': tab.label,
					'aria-current': current ? 'page' : undefined,
					'aria-pressed': current,
					checked: current,
					onChange: () => {
						activateTab(tab);
					},
					onKeyDown: (ev) => {
						if (ev.key !== 'Enter' && ev.key !== ' ') return;
						ev.preventDefault();
						if (!ev.repeat) activateTab(tab);
					},
				}), content);
			}
			return h('button', {
				key: tab.id,
				type: 'button',
				className,
				'aria-label': tab.label,
				'aria-current': current ? 'page' : undefined,
				'data-pakki-nav-pending': pending ? 'true' : undefined,
				onPointerEnter: (ev) => {
					if (!ev.pointerType || ev.pointerType === 'mouse') prefetchPakkiRouteOnHover(tab.route);
				},
				onPointerLeave: () => cancelPakkiRouteOnHover(tab.route),
				onClick: (ev) => {
					if (haptics && !current && isPakkiTouchClick(ev.nativeEvent)) actions.triggerHaptic?.('confirm');
					activateTab(tab);
				},
			}, content);
		}),
		),
	);
});
