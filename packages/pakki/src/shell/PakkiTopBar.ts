/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { schedulePakkiEnterFrame } from '../core/pakki-motion.js';
import { i18n } from '../core/runtime.js';
import { cx, h } from './h.js';
import { PakkiTimelineCustomizer } from './PakkiTimelineCustomizer.js';
import styles from './pakki-components.module.scss';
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
	const tabElsRef = useRef<Record<string, HTMLButtonElement | null>>({});
	const filterButtonRef = useRef<HTMLButtonElement | null>(null);
	const [indicatorBox, setIndicatorBox] = useState<{ x: number; w: number }>({ x: 0, w: 0 });
	const [indicatorReady, setIndicatorReady] = useState(false);
	const hasIndicator = indicatorBox.w > 0;
	const filterOpen = overlay.kind === 'timelineFilter';
	const customizeOpen = overlay.kind === 'timelineCustomize';
	const drawerOpen = overlay.kind === 'drawer';
	const isMobile = snapshot.viewport === 'mobile';
	const tabsSignature = snapshot.timelineTabs.map((tab) => `${tab.key}:${tab.label}`).join('|');

	const measureIndicator = useCallback(() => {
		const activeEl = tabElsRef.current[snapshot.timelineSrc];
		if (!activeEl) {
			setIndicatorBox({ x: 0, w: 0 });
			return;
		}
		const wrapEl = tabListWrapRef.current;
		if (wrapEl && !drawerOpen) {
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
		setIndicatorBox({
			x: activeEl.offsetLeft,
			w: activeEl.offsetWidth,
		});
	}, [drawerOpen, snapshot.timelineSrc]);

	useLayoutEffect(() => {
		measureIndicator();
		const listEl = tabListRef.current;
		if (!listEl || typeof ResizeObserver === 'undefined') return;
		const observer = new ResizeObserver(() => measureIndicator());
		observer.observe(listEl);
		return () => observer.disconnect();
	}, [measureIndicator, snapshot.isTimelineRoute, tabsSignature, isMobile]);

	useEffect(() => {
		if (!hasIndicator) {
			setIndicatorReady(false);
			return undefined;
		}
		return schedulePakkiEnterFrame(() => setIndicatorReady(true));
	}, [hasIndicator]);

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
		onClick: () => actions.toggleTimelineFilter('withRenotes'),
	},
	h('span', { className: styles.filterRowLeft },
		h('i', { className: 'ti ti-repeat' }),
		h('span', null, i18n.ts.showRenotes),
	),
	filter.withRenotes && h('i', { className: 'ti ti-check' }),
	),
	snapshot.canFilterReplies && h('button', {
		type: 'button',
		role: 'menuitemcheckbox',
		'aria-checked': filter.withReplies,
		disabled: filter.onlyFiles,
		className: styles.filterRow,
		onClick: () => actions.toggleTimelineFilter('withReplies'),
	},
	h('span', { className: styles.filterRowLeft },
		h('i', { className: 'ti ti-messages' }),
		h('span', null, i18n.ts.showRepliesToOthersInTimeline),
	),
	filter.withReplies && h('i', { className: 'ti ti-check' }),
	),
	h('button', {
		type: 'button',
		role: 'menuitemcheckbox',
		'aria-checked': filter.withSensitive,
		className: styles.filterRow,
		onClick: () => actions.toggleTimelineFilter('withSensitive'),
	},
	h('span', { className: styles.filterRowLeft },
		h('i', { className: 'ti ti-eye-exclamation' }),
		h('span', null, i18n.ts.withSensitive),
	),
	filter.withSensitive && h('i', { className: 'ti ti-check' }),
	),
	h('button', {
		type: 'button',
		role: 'menuitemcheckbox',
		'aria-checked': filter.onlyFiles,
		disabled: snapshot.canFilterReplies && filter.withReplies,
		className: styles.filterRow,
		onClick: () => actions.toggleTimelineFilter('onlyFiles'),
	},
	h('span', { className: styles.filterRowLeft },
		h('i', { className: 'ti ti-photo' }),
		h('span', null, i18n.ts.fileAttachedOnly),
	),
	filter.onlyFiles && h('i', { className: 'ti ti-check' }),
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
					tabElsRef.current[tab.key] = node;
				},
				type: 'button',
				role: 'tab',
				'aria-selected': active,
				className: cx(styles.tabButton, active && styles.tabButtonActive),
				onClick: () => {
					if (active) {
						onScrollToTop();
					} else {
						actions.setTimelineSrc(tab.key);
					}
				},
			},
			h('span', null, tab.label),
			);
		}),
		h('div', {
			className: cx(styles.tabIndicator, !indicatorReady && styles.tabIndicatorInstant),
			'aria-hidden': true,
			style: {
				opacity: hasIndicator ? 1 : 0,
				transform: `translate3d(${indicatorBox.x}px, 0, 0) scaleX(${(indicatorBox.w / 100).toFixed(4)})`,
			},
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
