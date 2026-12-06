/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useLayoutEffect, useRef } from 'react';
import {
	cancelPakkiWaapi,
	capturePakkiPaneSnapshot,
	recordPakkiInteractionOrigin,
	runPakkiWaapi,
	spawnPakkiTapRipple,
	triggerPakkiItemActivation,
	usePakkiAnimated,
	usePakkiExitGhost,
} from '../core/pakki-choreography.js';
import { usePakkiSlidingIndicator } from '../core/use-pakki-sliding-indicator.js';
import { i18n } from '../core/runtime.js';
import { cx, h } from './h.js';
import { PakkiTimelineCustomizer } from './PakkiTimelineCustomizer.js';
import styles from './pakki-components.module.scss';
import type { MouseEvent } from 'react';
import type { PakkiBridgeActions, PakkiOverlayState, PakkiSnapshot } from '../core/types.js';

type PakkiTopBarProps = {
	snapshot: PakkiSnapshot;
	actions: PakkiBridgeActions;
	overlay: PakkiOverlayState;
	onSetOverlay: (next: PakkiOverlayState) => void;
	onScrollToTop: () => void;
};

export const PakkiTopBar = memo<PakkiTopBarProps>(({
	snapshot,
	actions,
	overlay,
	onSetOverlay,
	onScrollToTop,
}) => {
	const headerRef = useRef<HTMLElement | null>(null);
	const tabListWrapRef = useRef<HTMLDivElement | null>(null);
	const tabListRef = useRef<HTMLDivElement | null>(null);
	const tabElsRef = useRef<Map<string, HTMLElement>>(new Map());
	const filterButtonRef = useRef<HTMLButtonElement | null>(null);
	const filterPopoverRef = useRef<HTMLDivElement | null>(null);
	const animated = usePakkiAnimated(snapshot.animation);
	const filterOpen = overlay.kind === 'timelineFilter';
	const customizeOpen = overlay.kind === 'timelineCustomize';
	const drawerOpen = overlay.kind === 'drawer';
	const isMobile = snapshot.viewport === 'mobile';
	const tabsSignature = snapshot.timelineTabs.map((tab) => `${tab.key}:${tab.label}`).join('|');

	const tabIndicator = usePakkiSlidingIndicator({
		containerRef: tabListRef,
		itemRefs: tabElsRef,
		activeKey: snapshot.isTimelineRoute ? snapshot.timelineSrc : null,
		axis: 'x',
		sizeMode: 'scaleX',
		scaleBasePx: 100,
		layoutKey: `${snapshot.isTimelineRoute ? '1' : '0'}:${tabsSignature}:${isMobile ? 'm' : 'd'}`,
		animated,
	});

	usePakkiExitGhost(filterPopoverRef, filterOpen, {
		enterKeyframes: [
			{ opacity: 0, transform: 'translate3d(0, -6px, 0) scale(0.96)' },
			{ opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
		],
		enterDurationMs: 200,
		enterEasing: 'cubic-bezier(0.16, 1, 0.3, 1)',
		exitKeyframes: [
			{ opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
			{ opacity: 0, transform: 'translate3d(0, -4px, 0) scale(0.96)' },
		],
		exitDurationMs: 160,
		exitEasing: 'cubic-bezier(0.22, 1, 0.36, 1)',
		transformOrigin: 'top right',
		zIndex: 60,
		animated,
	});
	const prevTimelineSrcRef = useRef(snapshot.timelineSrc);

	useLayoutEffect(() => {
		const wrapEl = tabListWrapRef.current;
		const activeEl = tabElsRef.current.get(snapshot.timelineSrc);
		if (wrapEl && activeEl && !drawerOpen) {
			const left = activeEl.offsetLeft;
			const right = left + activeEl.offsetWidth;
			const viewLeft = wrapEl.scrollLeft;
			const viewRight = viewLeft + wrapEl.clientWidth;
			if (left < viewLeft) {
				wrapEl.scrollLeft = left;
			} else if (right > viewRight) {
				wrapEl.scrollLeft = right - wrapEl.clientWidth;
			}
		}
		const prevSrc = prevTimelineSrcRef.current;
		prevTimelineSrcRef.current = snapshot.timelineSrc;
		if (!animated || prevSrc === snapshot.timelineSrc) return;
		const prevEl = tabElsRef.current.get(prevSrc) ?? null;
		triggerPakkiItemActivation({ currentEl: activeEl ?? null, previousEl: prevEl, animated });
	}, [animated, drawerOpen, snapshot.timelineSrc]);

	useLayoutEffect(() => {
		if (!filterOpen || !animated || !filterPopoverRef.current) return;
		const rows = Array.from(filterPopoverRef.current.querySelectorAll<HTMLElement>('button'));
		const anims: Animation[] = [];
		rows.forEach((row, idx) => {
			const anim = runPakkiWaapi(row, [
				{ opacity: 0.01, transform: 'translate3d(0, -6px, 0) scale(0.98)' },
				{ opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
			], {
				duration: 210,
				delay: Math.min(idx, 6) * 20,
				easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
			});
			if (anim) anims.push(anim);
		});
		return () => {
			for (const a of anims) cancelPakkiWaapi(a);
		};
	}, [animated, filterOpen]);

	useEffect(() => {
		const el = headerRef.current;
		if (!el || !isMobile) return;
		const guardTouchMove = (ev: globalThis.TouchEvent) => {
			if (!ev.cancelable) return;
			const target = ev.target;
			if (target instanceof Node && tabListWrapRef.current?.contains(target)) return;
			ev.preventDefault();
		};
		el.addEventListener('touchmove', guardTouchMove, { passive: false });
		return () => {
			el.removeEventListener('touchmove', guardTouchMove);
		};
	}, [isMobile]);

	if (!snapshot.isTimelineRoute) {
		return null;
	}

	const filter = snapshot.timelineFilter;
	const hasActiveFilter = !filter.withRenotes || !filter.withSensitive || filter.onlyFiles || (snapshot.canFilterReplies && !filter.withReplies);

	const filterPopoverEl = filterOpen && h('div', {
		ref: filterPopoverRef,
		className: styles.filterPopover,
		role: 'menu',
		'aria-label': i18n.ts.filter,
		'data-pakki-timeline-filter-menu': 'true',
	},
	h('button', {
		type: 'button',
		role: 'menuitemcheckbox',
		'aria-checked': filter.withRenotes,
		className: styles.filterRow,
		onClick: (ev: MouseEvent<HTMLButtonElement>) => {
			spawnPakkiTapRipple(ev.currentTarget, ev, { animated });
			actions.toggleTimelineFilter('withRenotes');
		},
	},
	h('span', { className: styles.filterRowLeft },
		h('i', { className: 'ti ti-repeat' }),
		h('span', null, i18n.ts.showRenotes),
	),
	filter.withRenotes && h('i', { className: cx('ti ti-check', styles.checkIconPop) }),
	),
	snapshot.canFilterReplies && h('button', {
		type: 'button',
		role: 'menuitemcheckbox',
		'aria-checked': filter.withReplies,
		disabled: filter.onlyFiles,
		className: styles.filterRow,
		onClick: (ev: MouseEvent<HTMLButtonElement>) => {
			spawnPakkiTapRipple(ev.currentTarget, ev, { animated });
			actions.toggleTimelineFilter('withReplies');
		},
	},
	h('span', { className: styles.filterRowLeft },
		h('i', { className: 'ti ti-messages' }),
		h('span', null, i18n.ts.showRepliesToOthersInTimeline),
	),
	filter.withReplies && h('i', { className: cx('ti ti-check', styles.checkIconPop) }),
	),
	h('button', {
		type: 'button',
		role: 'menuitemcheckbox',
		'aria-checked': filter.withSensitive,
		className: styles.filterRow,
		onClick: (ev: MouseEvent<HTMLButtonElement>) => {
			spawnPakkiTapRipple(ev.currentTarget, ev, { animated });
			actions.toggleTimelineFilter('withSensitive');
		},
	},
	h('span', { className: styles.filterRowLeft },
		h('i', { className: 'ti ti-eye-exclamation' }),
		h('span', null, i18n.ts.withSensitive),
	),
	filter.withSensitive && h('i', { className: cx('ti ti-check', styles.checkIconPop) }),
	),
	h('button', {
		type: 'button',
		role: 'menuitemcheckbox',
		'aria-checked': filter.onlyFiles,
		disabled: snapshot.canFilterReplies && filter.withReplies,
		className: styles.filterRow,
		onClick: (ev: MouseEvent<HTMLButtonElement>) => {
			spawnPakkiTapRipple(ev.currentTarget, ev, { animated });
			actions.toggleTimelineFilter('onlyFiles');
		},
	},
	h('span', { className: styles.filterRowLeft },
		h('i', { className: 'ti ti-photo' }),
		h('span', null, i18n.ts.fileAttachedOnly),
	),
	filter.onlyFiles && h('i', { className: cx('ti ti-check', styles.checkIconPop) }),
	),
	snapshot.user && h('div', { className: styles.popoverDivider }),
	snapshot.user && h('button', {
		type: 'button',
		role: 'menuitem',
		className: styles.filterRow,
		onClick: () => {
			onSetOverlay({ kind: 'none' });
			void actions.openListsMenu(filterButtonRef.current);
		},
	},
	h('span', { className: styles.filterRowLeft },
		h('i', { className: 'ti ti-list' }),
		h('span', null, i18n.ts.lists),
	),
	),
	snapshot.user && h('button', {
		type: 'button',
		role: 'menuitem',
		className: styles.filterRow,
		onClick: () => {
			onSetOverlay({ kind: 'none' });
			void actions.openAntennasMenu(filterButtonRef.current);
		},
	},
	h('span', { className: styles.filterRowLeft },
		h('i', { className: 'ti ti-antenna' }),
		h('span', null, i18n.ts.antennas),
	),
	),
	h('div', { className: styles.popoverDivider }),
	h('button', {
		type: 'button',
		role: 'menuitem',
		className: styles.filterRow,
		onClick: () => {
			onSetOverlay({ kind: 'none' });
			actions.reloadTimeline();
		},
	},
	h('span', { className: styles.filterRowLeft },
		h('i', { className: 'ti ti-refresh' }),
		h('span', null, i18n.ts.reload),
	),
	),
	);

	const tabListEl = h('div', { ref: tabListWrapRef, className: styles.tabListWrap },
		h('div', {
			ref: tabListRef,
			className: styles.tabList,
			role: 'tablist',
			'aria-label': i18n.ts.timeline,
		},
		snapshot.timelineTabs.map((tab) => {
			const active = tab.key === snapshot.timelineSrc;
			return h('button', {
				key: tab.key,
				ref: (node: HTMLButtonElement | null) => {
					if (node) tabElsRef.current.set(tab.key, node);
					else tabElsRef.current.delete(tab.key);
				},
				type: 'button',
				role: 'tab',
				'aria-selected': active,
				className: cx(styles.tabButton, active && styles.tabButtonActive),
				onClick: (ev: MouseEvent<HTMLButtonElement>) => {
					recordPakkiInteractionOrigin(ev);
					spawnPakkiTapRipple(ev.currentTarget, ev, { animated });
					if (active) {
						triggerPakkiItemActivation({ currentEl: ev.currentTarget, previousEl: ev.currentTarget, animated });
						onScrollToTop();
					} else {
						capturePakkiPaneSnapshot('swiper');
						actions.setTimelineSrc(tab.key);
					}
				},
			},
			h('span', null, tab.label),
			);
		}),
		h('div', {
			className: cx(styles.tabIndicator, !tabIndicator.ready && styles.tabIndicatorInstant),
			'aria-hidden': true,
			style: tabIndicator.style,
		}),
		),
	);

	const tabBarEl = h('div', { className: styles.tabBarRow },
		tabListEl,
		snapshot.user && h('div', { className: styles.tabAddWrap },
			h('button', {
				type: 'button',
				className: cx(styles.iconBtn, styles.tabAddBtn, customizeOpen && styles.iconBtnActive),
				'aria-label': i18n.ts.add,
				'aria-expanded': customizeOpen,
				'aria-haspopup': 'menu',
				'data-pakki-timeline-add': 'true',
				title: i18n.ts.add,
				onClick: () => onSetOverlay(customizeOpen ? { kind: 'none' } : { kind: 'timelineCustomize' }),
			}, h('i', { className: 'ti ti-plus' })),
			h(PakkiTimelineCustomizer, {
				isOpen: customizeOpen,
				snapshot,
				actions,
				onDismiss: () => onSetOverlay({ kind: 'none' }),
			}),
		),
	);

	if (isMobile) {
		return h('header', { ref: headerRef, className: styles.topBar, 'data-pakki-topbar': 'true', 'data-pakki-mobile-topbar': 'true' },
			h('div', { className: styles.mobileTopRow },
				h('button', {
					type: 'button',
					className: styles.mobileAvatarBtn,
					'aria-label': i18n.ts.menu,
					'aria-expanded': drawerOpen,
					'data-pakki-drawer-trigger': 'true',
					onClick: () => onSetOverlay(drawerOpen ? { kind: 'none' } : { kind: 'drawer' }),
				},
				snapshot.user
					? h('img', {
						src: snapshot.user.avatarUrl,
						alt: snapshot.user.name ?? snapshot.user.username,
						className: styles.mobileAvatarImg,
					})
					: h('i', { className: 'ti ti-menu-2' }),
				),
				h('button', {
					type: 'button',
					className: styles.mobileBrandBtn,
					onClick: onScrollToTop,
				},
				h('span', { className: styles.mobileBrandName }, snapshot.instanceName),
				),
				h('div', { className: styles.topBarActions },
					h('button', {
						type: 'button',
						className: styles.iconBtn,
						'aria-label': i18n.ts._pakki.quickJump,
						title: i18n.ts._pakki.quickJump,
						onClick: () => onSetOverlay({ kind: 'commandPalette' }),
					}, h('i', { className: 'ti ti-search' })),
					h('button', {
						ref: filterButtonRef,
						type: 'button',
						className: cx(styles.iconBtn, (filterOpen || hasActiveFilter) && styles.iconBtnActive),
						'aria-label': i18n.ts.filter,
						'aria-expanded': filterOpen,
						'aria-haspopup': 'menu',
						'data-pakki-timeline-filter-trigger': 'true',
						title: i18n.ts.filter,
						onClick: () => onSetOverlay(filterOpen ? { kind: 'none' } : { kind: 'timelineFilter' }),
					}, h('i', { className: 'ti ti-adjustments' })),
					filterPopoverEl,
				),
			),
			h('div', { className: styles.mobileTabRow }, tabBarEl),
		);
	}

	return h('header', { className: styles.topBar, 'data-pakki-topbar': 'true' },
		h('div', { className: styles.topBarRow },
			tabBarEl,

			h('div', { className: styles.topBarActions },
				snapshot.viewport === 'compact' && h('button', {
					type: 'button',
					className: styles.iconBtn,
					'aria-label': i18n.ts._pakki.quickJump,
					title: i18n.ts._pakki.quickJump,
					onClick: () => onSetOverlay({ kind: 'commandPalette' }),
				}, h('i', { className: 'ti ti-search' })),
				h('button', {
					ref: filterButtonRef,
					type: 'button',
					className: cx(styles.iconBtn, (filterOpen || hasActiveFilter) && styles.iconBtnActive),
					'aria-label': i18n.ts.filter,
					'aria-expanded': filterOpen,
					'aria-haspopup': 'menu',
					'data-pakki-timeline-filter-trigger': 'true',
					title: i18n.ts.filter,
					onClick: () => onSetOverlay(filterOpen ? { kind: 'none' } : { kind: 'timelineFilter' }),
				}, h('i', { className: 'ti ti-adjustments' })),
				filterPopoverEl,
			),
		),
	);
});
