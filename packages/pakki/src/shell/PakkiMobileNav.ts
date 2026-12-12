/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { i18n } from '../core/runtime.js';
import { syncPointerCapture } from './drawer-gesture.js';
import { cx, Fragment, h } from './h.js';
import { isRouteActive, shouldHideMobileFab } from './layout-rules.js';
import shellStyles from './pakki-shell.module.scss';
import styles from './pakki-mobile.module.scss';
import { usePakkiNavIndicator } from './use-pakki-nav-indicator.js';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import type { PakkiBridgeActions, PakkiSnapshot } from '../core/types.js';

type PakkiMobileNavProps = {
	snapshot: PakkiSnapshot;
	actions: PakkiBridgeActions;
	onScrollToTop: () => void;
	inert?: boolean;
};

type MobileDockTab = {
	id: string;
	route: string;
	exact?: boolean;
	icon: string;
	label: string;
	dot?: boolean;
	scrollToTopOnActive?: boolean;
};

type DockDragState = {
	pointerId: number;
	startX: number;
	startSlot: number;
	trackLeft: number;
	slotWidth: number;
	anchorAtFinger: boolean;
	dragging: boolean;
	slotPos: number;
	lastTime: number;
	speed: number;
};

function clampSlot(slot: number, maxSlot: number): number {
	return Math.max(0, Math.min(maxSlot, slot));
}

function dockPivot(slot: number, maxSlot: number): string {
	// Stretch towards the inside of the dock at either end.
	return `${slot / maxSlot * 100}% 50%`;
}

function dragShape(speed: number) {
	return `scale(${1.065 + .16 * speed}, ${.95 - .12 * speed})`;
}

function flowDock(surface: HTMLElement, start: string, distance: number, released: boolean) {
	const travel = Math.min(1, Math.abs(distance) / 3);
	const reach = .19 + .15 * travel;
	const squeeze = released ? .088 : .09 + .026 * travel;
	const impact = released ? .36 : .49;
	const duration = released ? 320 : 440;
	const ease = 'cubic-bezier(.35,0,.35,1)';
	const shape = surface.animate([
		{ transform: start, easing: 'cubic-bezier(.24,.06,.26,1)' },
		...(released ? [] : [{
			transform: `scale(${1 + reach}, ${1 / (1 + reach)})`,
			offset: .175, easing: 'cubic-bezier(.41,0,.53,1)',
		}]),
		{ transform: `scale(${1 - squeeze}, ${1 + squeeze * .88})`, offset: impact, easing: ease },
		{ transform: 'scale(1.032, .973)', offset: released ? .67 : .73, easing: ease },
		{ transform: 'scale(1)' },
	], { duration });

	const light = surface.firstElementChild;
	const direction = Math.sign(distance);
	const reflection = light?.animate([
		{ transform: `translateX(${direction * -32}%)`, opacity: 0 },
		{ transform: `translateX(${direction * 34}%)`, opacity: released ? .45 : .9, offset: impact, easing: ease },
		{ transform: `translateX(${direction * 10}%)`, opacity: 0 },
	], { duration: duration * .86 });
	return { shape, reflection };
}

export const PakkiMobileNav = memo<PakkiMobileNavProps>(({
	snapshot,
	actions,
	onScrollToTop,
	inert,
}) => {
	const dockRef = useRef<HTMLElement | null>(null);
	const fabRef = useRef<HTMLButtonElement | null>(null);
	const surfaceRef = useRef<HTMLSpanElement | null>(null);
	const flowRef = useRef<ReturnType<typeof flowDock> | null>(null);
	const indicatorRafRef = useRef<number | null>(null);
	const dragRef = useRef<DockDragState | null>(null);
	const suppressClickRef = useRef(false);
	const [isDockDragging, setIsDockDragging] = useState(false);
	const [dragHighlightIndex, setDragHighlightIndex] = useState<number | null>(null);

	const thirdRoute = snapshot.user ? '/my/notifications' : '/announcements';
	const thirdIcon = snapshot.user ? 'ti ti-bell' : 'ti ti-speakerphone';
	const thirdLabel = snapshot.user ? i18n.ts.notifications : i18n.ts.announcements;
	const thirdDot = Boolean(snapshot.user && (snapshot.user.hasUnreadNotification || (snapshot.user.unreadNotificationsCount ?? 0) > 0));
	const showFab = Boolean(snapshot.user && !shouldHideMobileFab(snapshot.fullPath));

	const fourthRoute = snapshot.user?.chatAvailable ? '/chat' : '/search';
	const fourthIcon = snapshot.user?.chatAvailable ? 'ti ti-messages' : 'ti ti-search';
	const fourthLabel = snapshot.user?.chatAvailable ? i18n.ts.directMessage_short : i18n.ts.search;
	const fourthDot = Boolean(snapshot.user?.chatAvailable && snapshot.user.hasUnreadChatMessages);

	const tabs: MobileDockTab[] = [
		{
			id: 'timeline',
			route: '/',
			exact: true,
			icon: 'ti ti-home',
			label: i18n.ts.timeline,
			scrollToTopOnActive: true,
		},
		{
			id: 'explore',
			route: '/explore',
			icon: 'ti ti-hash',
			label: i18n.ts.explore,
		},
		{
			id: 'third',
			route: thirdRoute,
			icon: thirdIcon,
			label: thirdLabel,
			dot: thirdDot,
		},
		{
			id: 'fourth',
			route: fourthRoute,
			icon: fourthIcon,
			label: fourthLabel,
			dot: fourthDot,
		},
	];

	const activeIndex = tabs.findIndex((tab) => isRouteActive(snapshot.fullPath, tab.route, tab.exact));
	const layoutKey = `${thirdRoute}:${fourthRoute}`;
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
		const start = flow?.shape.playState === 'running' || from.isDockDragging
			? window.getComputedStyle(surface).transform : 'scale(1)';
		if (flow?.shape.playState === 'running') flow.shape.finish();
		if (flow?.reflection?.playState === 'running') flow.reflection.finish();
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
	}, [cancelDockDrag, inert, snapshot.fullPath, snapshot.viewport, thirdRoute, fourthRoute]);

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
		if (tab.scrollToTopOnActive && isRouteActive(snapshot.fullPath, tab.route, tab.exact)) {
			onScrollToTop();
			return;
		}
		if (!isRouteActive(snapshot.fullPath, tab.route, tab.exact)) {
			actions.navigate(tab.route, { mode: 'peer' });
		}
	}, [actions, onScrollToTop, snapshot.fullPath]);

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
		const startSlot = activeIndex >= 0 ? activeIndex : pressedIndex;

		suppressClickRef.current = false;
		dragRef.current = {
			pointerId: ev.pointerId,
			startX: ev.clientX,
			startSlot,
			trackLeft,
			slotWidth,
			anchorAtFinger: activeIndex < 0 || pressedIndex !== activeIndex,
			dragging: false,
			slotPos: startSlot,
			lastTime: ev.timeStamp,
			speed: 0,
		};
	}, [activeIndex, tabs.length]);

	const handleDockPointerMove = useCallback((ev: ReactPointerEvent<HTMLElement>) => {
		const drag = dragRef.current;
		if (!drag || drag.pointerId !== ev.pointerId) return;
		const dx = ev.clientX - drag.startX;
		const maxSlot = tabs.length - 1;

		if (!drag.dragging) {
			if (Math.abs(dx) < 6) return;
			drag.dragging = true;
			suppressClickRef.current = true;
			syncPointerCapture(dockRef.current, ev.pointerId, true);
			setIsDockDragging(true);
		}

		const nextSlot = drag.anchorAtFinger
			? clampSlot((ev.clientX - drag.trackLeft) / drag.slotWidth - 0.5, maxSlot)
			: clampSlot(drag.startSlot + dx / drag.slotWidth, maxSlot);
		const rounded = Math.round(nextSlot);
		if (ev.pointerType === 'touch' && rounded !== Math.round(drag.slotPos)) actions.triggerHaptic?.('step');
		const elapsed = Math.max(8, ev.timeStamp - drag.lastTime);
		drag.speed = .4 * drag.speed + .6 * Math.min(1, Math.abs(nextSlot - drag.slotPos) * 105 / elapsed);
		drag.lastTime = ev.timeStamp;
		drag.slotPos = nextSlot;
		if (indicatorRafRef.current == null) {
			indicatorRafRef.current = window.requestAnimationFrame(() => {
				indicatorRafRef.current = null;
				if (!dragRef.current || !indicatorRef.current) return;
				indicatorRef.current.style.transform = `translate3d(${(dragRef.current.slotPos * 100).toFixed(2)}%, 0, 0)`;
				const surface = surfaceRef.current;
				if (surface) {
					surface.style.transformOrigin = dockPivot(dragRef.current.slotPos, maxSlot);
					if (snapshot.animation) surface.style.transform = dragShape(dragRef.current.speed);
				}
			});
		}
		setDragHighlightIndex((prev) => (prev === rounded ? prev : rounded));
	}, [actions, indicatorRef, snapshot.animation, tabs.length]);

	const finishDockDrag = useCallback((ev: ReactPointerEvent<HTMLElement>, canceled: boolean) => {
		const drag = dragRef.current;
		if (!drag || drag.pointerId !== ev.pointerId) return;
		cancelDockDrag();

		if (drag.dragging) {
			const targetIndex = Math.max(0, Math.min(tabs.length - 1, Math.round(drag.slotPos)));
			if (!canceled && targetIndex !== activeIndex) {
				const targetTab = tabs[targetIndex];
				if (targetTab) {
					actions.navigate(targetTab.route, { mode: 'peer' });
				}
			}
			window.setTimeout(() => {
				suppressClickRef.current = false;
			}, 0);
			return;
		}
	}, [actions, activeIndex, cancelDockDrag, tabs]);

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
		}, h('span', { ref: surfaceRef, className: styles.mobileDockSurface },
			h('span', { className: styles.mobileDockReflection }),
		)),
		tabs.map((tab, index) => {
			const isActive = highlightedIndex === index;
			const icon = h('i', { className: cx(tab.icon, shellStyles.navGlyph, isActive && shellStyles.navGlyphActive) });
			return h('button', {
				key: tab.id,
				type: 'button',
				className: cx(styles.mobileBottomBtn, isActive && styles.mobileBottomBtnActive),
				'aria-label': tab.label,
				'aria-current': activeIndex === index ? 'page' : undefined,
				onClick: () => {
					if (suppressClickRef.current) return;
					activateTab(tab);
				},
			},
			tab.dot
				? h('span', { className: shellStyles.navIconWrap },
					icon,
					h('span', { className: shellStyles.navDot }),
				)
				: icon,
			);
		}),
		),
	);
});
