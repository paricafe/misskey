/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { i18n } from '@/core/i18n.js';
import type { PakkiBridgeActions, PakkiSnapshot } from '@/core/types.js';
import { syncPointerCapture } from '@/shell/drawer-gesture.js';
import { cx } from '@/shell/h.js';
import { isRouteActive, shouldHideMobileFab } from '@/shell/layout-rules.js';
import styles from '@/shell/pakki-mobile.module.scss';
import shellStyles from '@/shell/pakki-shell.module.scss';
import { Icon } from '@/ui/index.js';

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
		{ id: 'timeline', route: '/', exact: true, icon: 'ti ti-home', label: i18n.ts.timeline, scrollToTopOnActive: true },
		{ id: 'explore', route: '/explore', icon: 'ti ti-hash', label: i18n.ts.explore },
		{ id: 'third', route: thirdRoute, icon: thirdIcon, label: thirdLabel, dot: thirdDot },
		{ id: 'fourth', route: fourthRoute, icon: fourthIcon, label: fourthLabel, dot: fourthDot },
	];

	const activeIndex = tabs.findIndex((tab) => isRouteActive(snapshot.fullPath, tab.route, tab.exact));
	const highlightedIndex = dragHighlightIndex != null ? dragHighlightIndex : activeIndex;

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
		}
	}, [actions, activeIndex, tabs]);

	const indicatorSlot = activeIndex >= 0 ? activeIndex : 0;
	const indicatorVisible = isDockDragging || activeIndex >= 0;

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

	return (
		<>
			{showFab && (
				<button
					ref={fabRef}
					type="button"
					className={styles.mobileFab}
					aria-label={i18n.ts.note}
					data-pakki-mobile-fab="true"
					data-testid="open-post-form"
					inert={inert ? true : undefined}
					onClick={() => void actions.openCompose()}
					onContextMenu={(ev) => {
						ev.preventDefault();
						ev.stopPropagation();
					}}
				>
					<Icon name="feather" />
				</button>
			)}

			<nav
				ref={dockRef}
				className={styles.mobileBottomBar}
				data-pakki-mobile-dock="true"
				aria-label={i18n.ts.menu}
				inert={inert ? true : undefined}
				onPointerDown={handleDockPointerDown}
				onPointerMove={handleDockPointerMove}
				onPointerUp={(ev: ReactPointerEvent<HTMLElement>) => finishDockDrag(ev, false)}
				onPointerCancel={(ev: ReactPointerEvent<HTMLElement>) => finishDockDrag(ev, true)}
				onContextMenu={(ev) => {
					ev.preventDefault();
					ev.stopPropagation();
				}}
			>
				<div
					key="dock-indicator"
					ref={indicatorRef}
					className={cx(
						styles.mobileDockIndicator,
						isDockDragging && styles.mobileDockIndicatorDragging,
					)}
					data-pakki-dock-indicator="true"
					data-pakki-dock-dragging={isDockDragging ? 'true' : 'false'}
					aria-hidden={true}
					style={{
						opacity: indicatorVisible ? 1 : 0,
						transform: `translate3d(${indicatorSlot * 100}%, 0, 0)`,
					}}
				/>
				{tabs.map((tab, index) => {
					const isActive = highlightedIndex === index;
					return (
						<button
							key={tab.id}
							type="button"
							className={cx(styles.mobileBottomBtn, isActive && styles.mobileBottomBtnActive)}
							aria-label={tab.label}
							aria-current={isRouteActive(snapshot.fullPath, tab.route, tab.exact) ? 'page' : undefined}
							onClick={() => {
								if (suppressClickRef.current) return;
								activateTab(tab);
							}}
						>
							{tab.dot
								? (
									<span className={shellStyles.navIconWrap}>
										<Icon name={tab.icon} />
										<span className={shellStyles.navDot} />
									</span>
								)
								: <Icon name={tab.icon} />}
						</button>
					);
				})}
			</nav>
		</>
	);
});
