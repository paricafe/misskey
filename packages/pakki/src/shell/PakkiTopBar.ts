/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { schedulePakkiEnterFrame } from '../core/pakki-motion.js';
import { i18n } from '../core/runtime.js';
import { rememberPakkiAnchor } from '../overlays/popup-anchor.js';
import { useAnchoredPanel } from '../ui/use-anchored-panel.js';
import { useTabIndicator } from '../ui/use-tab-indicator.js';
import { cx, h } from './h.js';
import { PakkiTimelineCustomizer } from './PakkiTimelineCustomizer.js';
import styles from './pakki-components.module.scss';
import { usePakkiTimelineSort } from './use-pakki-timeline-sort.js';
import type { PakkiBridgeActions, PakkiOverlayState, PakkiSnapshot } from '../core/types.js';

type PakkiTopBarProps = {
	snapshot: PakkiSnapshot;
	showSearch: boolean;
	actions: PakkiBridgeActions;
	overlay: PakkiOverlayState;
	onSetOverlay: (next: PakkiOverlayState) => void;
	onScrollToTop: () => void;
};

export const PakkiTopBar = memo<PakkiTopBarProps>(({
	snapshot,
	showSearch,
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
	const filterPanel = useRef<HTMLDivElement>(null);
	const addButton = useRef<HTMLButtonElement>(null);
	const [indicatorBox, setIndicatorBox] = useState<{ x: number; w: number }>({ x: 0, w: 0 });
	const [indicatorReady, setIndicatorReady] = useState(false);
	const indicatorRef = useTabIndicator(indicatorBox.w, indicatorReady && snapshot.animation);
	const hasIndicator = indicatorBox.w > 0;
	const filterOpen = overlay.kind === 'timelineFilter';
	const showFilter = useAnchoredPanel(filterPanel, filterButtonRef, filterOpen, snapshot.animation);
	const customizeOpen = overlay.kind === 'timelineCustomize';
	const drawerOpen = overlay.kind === 'drawer';
	const isMobile = snapshot.viewport === 'mobile';
	const sort = usePakkiTimelineSort(snapshot, actions, overlay.kind === 'none');
	const tabsSignature = snapshot.timelineTabs.map((tab) => `${tab.key}:${tab.label}`).join('|');

	const measureIndicator = useCallback(() => {
		const activeEl = tabElsRef.current[snapshot.timelineSrc];
		const x = activeEl?.offsetLeft ?? 0;
		const w = activeEl?.offsetWidth ?? 0;
		setIndicatorBox((prev) => prev.x === x && prev.w === w ? prev : { x, w });
		const wrapEl = tabListWrapRef.current;
		if (activeEl && wrapEl && !drawerOpen) {
			const right = x + w;
			const viewLeft = wrapEl.scrollLeft;
			const viewRight = viewLeft + wrapEl.clientWidth;
			if (x < viewLeft) {
				wrapEl.scrollLeft = x;
			} else if (right > viewRight) {
				wrapEl.scrollLeft = right - wrapEl.clientWidth;
			}
		}
	}, [drawerOpen, snapshot.timelineSrc]);

	useLayoutEffect(() => {
		const main = tabListRef.current?.closest('main');
		const indicator = indicatorRef.current;
		if (!main || !indicator) return;
		const reset = () => {
			indicator.removeAttribute('data-panning');
			indicator.style.removeProperty('--pan-left');
			indicator.style.removeProperty('--pan-width');
		};
		const index = snapshot.timelineTabs.findIndex(tab => tab.key === snapshot.timelineSrc);
		const follow = (ev: Event) => {
			const progress = (ev as CustomEvent<number>).detail;
			const current = tabElsRef.current[snapshot.timelineSrc];
			const next = snapshot.timelineTabs[index + Math.sign(progress)];
			const adjacent = next && tabElsRef.current[next.key];
			if (!progress || !current || !adjacent) return reset();
			const t = Math.min(1, Math.abs(progress));
			indicator.setAttribute('data-panning', '');
			indicator.style.setProperty('--pan-left', (current.offsetLeft + (adjacent.offsetLeft - current.offsetLeft) * t) + 'px');
			indicator.style.setProperty('--pan-width', (current.offsetWidth + (adjacent.offsetWidth - current.offsetWidth) * t) + 'px');
		};
		main.addEventListener('pakki:timeline-pan', follow);
		return () => {
			main.removeEventListener('pakki:timeline-pan', follow);
			reset();
		};
	}, [indicatorRef, isMobile, snapshot.isTimelineRoute, snapshot.timelineSrc, snapshot.timelineTabs]);

	useLayoutEffect(() => {
		measureIndicator();
		const listEl = tabListRef.current;
		const wrapEl = tabListWrapRef.current;
		if (!listEl || !wrapEl || typeof ResizeObserver === 'undefined') return;
		const observer = new ResizeObserver(() => measureIndicator());
		observer.observe(listEl);
		observer.observe(wrapEl);
		return () => observer.disconnect();
	}, [measureIndicator, snapshot.isTimelineRoute, tabsSignature, isMobile, snapshot.user != null]);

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
			if (target instanceof Element && target.closest('[data-pakki-timeline-customizer], [data-pakki-timeline-filter-menu]')) return;
			ev.preventDefault();
		};
		el.addEventListener('touchmove', guardTouchMove, { passive: false });
		return () => {
			el.removeEventListener('touchmove', guardTouchMove);
		};
	}, [isMobile, snapshot.isTimelineRoute]);

	if (!snapshot.isTimelineRoute) {
		return null;
	}

	const filter = snapshot.timelineFilter;
	const hasActiveFilter = !filter.withRenotes || !filter.withSensitive || filter.onlyFiles || (snapshot.canFilterReplies && !filter.withReplies);

	const filterPopoverEl = showFilter && h('div', {
		ref: filterPanel,
		inert: !filterOpen,
		className: styles.filterPopover,
		role: 'menu',
		'aria-label': i18n.ts.filter,
		'data-pakki-timeline-filter-menu': String(filterOpen),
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
		onClick: ev => {
			void actions.openListsMenu(isMobile ? rememberPakkiAnchor(ev.currentTarget) : filterButtonRef.current);
			onSetOverlay({ kind: 'none' });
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
		onClick: ev => {
			void actions.openAntennasMenu(isMobile ? rememberPakkiAnchor(ev.currentTarget) : filterButtonRef.current);
			onSetOverlay({ kind: 'none' });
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

	const tabButtons = snapshot.timelineTabs.map((tab) => {
		const active = tab.key === snapshot.timelineSrc;
		return h('button', {
			key: tab.key,
			ref: (node: HTMLButtonElement | null) => {
				tabElsRef.current[tab.key] = node;
			},
			type: 'button',
			role: 'tab',
			'aria-selected': active,
			'aria-keyshortcuts': sort.canSort ? 'Alt+Shift+ArrowLeft Alt+Shift+ArrowRight' : undefined,
			'data-pakki-timeline-tab': tab.key,
			onPointerDown: sort.start,
			onKeyDown: ev => sort.onKeyDown(ev, tab.key),
			className: cx(styles.tabButton, active && styles.tabButtonActive),
			onClick: () => {
				if (active) {
					onScrollToTop();
				} else {
					actions.setTimelineSrc(tab.key);
				}
			},
		},
		h('i', { className: cx(tab.icon, styles.tabIcon), 'aria-hidden': true }),
		h('span', null, tab.label),
		);
	});

	const add = snapshot.user && h('button', {
		type: 'button',
		ref: addButton,
		className: cx(styles.iconBtn, styles.tabAddBtn, customizeOpen && styles.iconBtnActive),
		'aria-label': i18n.ts.add,
		'aria-expanded': customizeOpen,
		'aria-haspopup': 'menu',
		'data-pakki-timeline-add': 'true',
		title: i18n.ts.add,
		onClick: () => onSetOverlay(customizeOpen ? { kind: 'none' } : { kind: 'timelineCustomize' }),
	}, h('i', { className: 'ti ti-plus' }));

	const tabListEl = h('div', { ref: tabListWrapRef, className: styles.tabListWrap },
		h('div', {
			ref: tabListRef,
			className: styles.tabList,
			role: 'tablist',
			onClickCapture: sort.onClickCapture,
			'aria-label': i18n.ts.timeline,
		},
		tabButtons,
		h('div', {
			ref: indicatorRef,
			className: cx(styles.tabIndicator, !indicatorReady && styles.tabIndicatorInstant),
			'aria-hidden': true,
			style: {
				opacity: hasIndicator ? 1 : 0,
				width: `var(--pan-width, ${indicatorBox.w}px)`,
				translate: `var(--pan-left, ${indicatorBox.x}px) 0`,
			},
		}),
		),
	);

	const tabBarEl = h('div', { className: styles.tabBarRow },
		tabListEl,
		add,
		snapshot.user && h(PakkiTimelineCustomizer, {
			key: snapshot.user.id ?? snapshot.user.username,
			isOpen: customizeOpen,
			anchor: addButton,
			snapshot,
			actions,
			onDismiss: () => onSetOverlay({ kind: 'none' }),
		}),
	);

	return h('header', {
		ref: headerRef,
		className: styles.topBar,
		'data-pakki-topbar': 'true',
		'data-pakki-mobile-topbar': isMobile || undefined,
	},
	h('div', { className: cx(styles.topBarRow, isMobile && styles.mobileTopRow) },
		isMobile && h('button', {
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
		tabBarEl,
		h('div', { className: styles.topBarActions },
			showSearch && h('button', {
				type: 'button',
				className: styles.iconBtn,
				'aria-label': i18n.ts._pakki.quickJump,
				title: i18n.ts._pakki.quickJump,
				onClick: ev => onSetOverlay({ kind: 'commandPalette', origin: ev.currentTarget }),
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
