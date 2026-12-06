/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
	recordPakkiInteractionOrigin,
	runPakkiWaapi,
	spawnPakkiTapRipple,
	triggerPakkiItemActivation,
	usePakkiAnimated,
	usePakkiExitGhost,
} from '../core/pakki-choreography.js';
import { schedulePakkiEnterFrame } from '../core/pakki-motion.js';
import { i18n } from '../core/runtime.js';
import { syncPointerCapture } from './drawer-gesture.js';
import { cx, Fragment, h } from './h.js';
import { isRouteActive, shouldHideMobileFab } from './layout-rules.js';
import shellStyles from './pakki-shell.module.scss';
import styles from './pakki-mobile.module.scss';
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
};

function clampSlot(slot: number, maxSlot: number): number {
	return Math.max(0, Math.min(maxSlot, slot));
}

export const PakkiMobileNav = memo<PakkiMobileNavProps>(({
	snapshot,
	actions,
	onScrollToTop,
	inert,
}) => {
	const dockRef = useRef<HTMLElement | null>(null);
	const fabRef = useRef<HTMLButtonElement | null>(null);
	const indicatorRef = useRef<HTMLDivElement | null>(null);
	const indicatorFillRef = useRef<HTMLSpanElement | null>(null);
	const btnRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
	const indicatorRafRef = useRef<number | null>(null);
	const dragRef = useRef<DockDragState | null>(null);
	const suppressClickRef = useRef(false);
	const [isDockDragging, setIsDockDragging] = useState(false);
	const [dragHighlightIndex, setDragHighlightIndex] = useState<number | null>(null);
	const animated = usePakkiAnimated(snapshot.animation);
	const [indicatorReady, setIndicatorReady] = useState(!animated);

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
	const highlightedIndex = dragHighlightIndex != null ? dragHighlightIndex : activeIndex;

	usePakkiExitGhost(fabRef, showFab, {
		enterKeyframes: [
			{ opacity: 0, transform: 'translate3d(0, 12px, 0) scale(0.84)' },
			{ opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
		],
		enterDurationMs: 240,
		enterEasing: 'cubic-bezier(0.22, 1.24, 0.36, 1)',
		exitKeyframes: [
			{ opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
			{ opacity: 0, transform: 'translate3d(0, 10px, 0) scale(0.84)' },
		],
		exitDurationMs: 180,
		exitEasing: 'cubic-bezier(0.22, 1, 0.36, 1)',
		zIndex: 42,
		animated,
	});

	const cancelDockDrag = useCallback(() => {
		const drag = dragRef.current;
		if (drag) {
			syncPointerCapture(dockRef.current, drag.pointerId, false);
		}
		if (indicatorRafRef.current != null) {
			window.cancelAnimationFrame(indicatorRafRef.current);
			indicatorRafRef.current = null;
		}
		dragRef.current = null;
		setIsDockDragging(false);
		setDragHighlightIndex(null);
	}, []);

	useEffect(() => {
		if (!inert) return;
		cancelDockDrag();
	}, [cancelDockDrag, inert]);

	useEffect(() => {
		cancelDockDrag();
	}, [cancelDockDrag, snapshot.fullPath, snapshot.viewport]);

	useEffect(() => {
		const onBlur = () => cancelDockDrag();
		window.addEventListener('blur', onBlur);
		return () => {
			window.removeEventListener('blur', onBlur);
			cancelDockDrag();
		};
	}, [cancelDockDrag]);

	const activateTab = useCallback((tab: MobileDockTab, btnEl: HTMLButtonElement | null, ev?: ReactMouseEvent<HTMLButtonElement>) => {
		recordPakkiInteractionOrigin(ev ?? btnEl);
		spawnPakkiTapRipple(btnEl, ev, { animated });
		if (tab.scrollToTopOnActive && isRouteActive(snapshot.fullPath, tab.route, tab.exact)) {
			triggerPakkiItemActivation({ currentEl: btnEl, previousEl: btnEl, animated });
			onScrollToTop();
			return;
		}
		if (!isRouteActive(snapshot.fullPath, tab.route, tab.exact)) {
			actions.navigate(tab.route, { mode: 'peer' });
		}
	}, [actions, animated, onScrollToTop, snapshot.fullPath]);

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
		drag.slotPos = nextSlot;
		if (indicatorRafRef.current == null) {
			indicatorRafRef.current = window.requestAnimationFrame(() => {
				indicatorRafRef.current = null;
				if (!dragRef.current || !indicatorRef.current) return;
				indicatorRef.current.style.transform = `translate3d(${(dragRef.current.slotPos * 100).toFixed(2)}%, 0, 0)`;
			});
		}
		const rounded = Math.round(nextSlot);
		setDragHighlightIndex((prev) => (prev === rounded ? prev : rounded));
	}, [tabs.length]);

	const finishDockDrag = useCallback((ev: ReactPointerEvent<HTMLElement>, canceled: boolean) => {
		const drag = dragRef.current;
		if (!drag || drag.pointerId !== ev.pointerId) return;
		dragRef.current = null;
		syncPointerCapture(dockRef.current, ev.pointerId, false);
		if (indicatorRafRef.current != null) {
			window.cancelAnimationFrame(indicatorRafRef.current);
			indicatorRafRef.current = null;
		}
		setIsDockDragging(false);
		setDragHighlightIndex(null);

		if (drag.dragging) {
			const targetIndex = Math.max(0, Math.min(tabs.length - 1, Math.round(drag.slotPos)));
			if (indicatorRef.current) {
				indicatorRef.current.style.transform = `translate3d(${targetIndex * 100}%, 0, 0)`;
			}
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
	}, [actions, activeIndex, tabs]);

	const indicatorSlot = activeIndex >= 0 ? activeIndex : 0;
	const indicatorVisible = isDockDragging || activeIndex >= 0;
	const prevSlotRef = useRef<number>(indicatorSlot);
	const prevHighlightedRef = useRef<number>(highlightedIndex);

	useEffect(() => {
		if (!indicatorVisible) {
			setIndicatorReady(false);
			return undefined;
		}
		if (!animated) {
			setIndicatorReady(true);
			return undefined;
		}
		return schedulePakkiEnterFrame(() => setIndicatorReady(true));
	}, [animated, indicatorVisible]);

	useLayoutEffect(() => {
		const prevSlot = prevSlotRef.current;
		prevSlotRef.current = indicatorSlot;
		const dist = Math.abs(indicatorSlot - prevSlot);
		if (!animated || !indicatorVisible || isDockDragging || dist < 1) return;
		const fill = indicatorFillRef.current;
		if (fill) {
			const stretchX = 1 + Math.min(0.22, dist * 0.09);
			runPakkiWaapi(fill, [
				{ transform: 'scale(1)' },
				{ transform: `scaleX(${stretchX.toFixed(3)}) scaleY(0.9)`, offset: 0.34 },
				{ transform: 'scale(1)' },
			], {
				duration: 260,
				easing: 'cubic-bezier(0.22, 1.24, 0.36, 1)',
			});
		}
	}, [animated, indicatorSlot, indicatorVisible, isDockDragging]);

	useLayoutEffect(() => {
		const prevIdx = prevHighlightedRef.current;
		prevHighlightedRef.current = highlightedIndex;
		if (!animated || prevIdx === highlightedIndex) return;
		const prevEl = prevIdx >= 0 ? btnRefs.current.get(prevIdx) ?? null : null;
		const currEl = highlightedIndex >= 0 ? btnRefs.current.get(highlightedIndex) ?? null : null;
		triggerPakkiItemActivation({ currentEl: currEl, previousEl: prevEl, animated });
	}, [animated, highlightedIndex]);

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
				recordPakkiInteractionOrigin(ev);
				spawnPakkiTapRipple(ev.currentTarget, ev, { animated });
				void actions.openCompose();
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
				!indicatorReady && styles.mobileDockIndicatorInstant,
			),
			'data-pakki-dock-indicator': 'true',
			'data-pakki-dock-dragging': isDockDragging ? 'true' : 'false',
			'aria-hidden': true,
			style: {
				opacity: indicatorVisible ? 1 : 0,
				transform: `translate3d(${indicatorSlot * 100}%, 0, 0)`,
			},
		}, h('span', {
			ref: indicatorFillRef,
			className: styles.mobileDockIndicatorFill,
		})),
		tabs.map((tab, index) => {
			const isActive = highlightedIndex === index;
			return h('button', {
				key: tab.id,
				ref: (el: HTMLButtonElement | null) => {
					if (el) btnRefs.current.set(index, el);
					else btnRefs.current.delete(index);
				},
				type: 'button',
				className: cx(styles.mobileBottomBtn, isActive && styles.mobileBottomBtnActive),
				'aria-label': tab.label,
				'aria-current': isRouteActive(snapshot.fullPath, tab.route, tab.exact) ? 'page' : undefined,
				onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
					if (suppressClickRef.current) return;
					activateTab(tab, ev.currentTarget, ev);
				},
			},
			tab.dot
				? h('span', { className: shellStyles.navIconWrap },
					h('i', { className: tab.icon }),
					h('span', { className: shellStyles.navDot }),
				)
				: h('i', { className: tab.icon }),
			);
		}),
		),
	);
});
