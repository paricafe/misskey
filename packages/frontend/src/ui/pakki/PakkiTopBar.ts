/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useLayoutEffect, useRef, useState } from 'react';
import { cx, h } from './h.js';
import styles from './pakki-components.module.scss';
import type { PakkiBridgeActions, PakkiOverlayState, PakkiSnapshot } from './types.js';
import { i18n } from '@/i18n.js';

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
	const tabListRef = useRef<HTMLDivElement | null>(null);
	const tabElsRef = useRef<Record<string, HTMLButtonElement | null>>({});
	const [indicatorBox, setIndicatorBox] = useState<{ x: number; w: number }>({ x: 0, w: 0 });
	const filterOpen = overlay.kind === 'timelineFilter';

	const measureIndicator = useCallback(() => {
		const activeEl = tabElsRef.current[snapshot.timelineSrc];
		if (!activeEl) {
			setIndicatorBox({ x: 0, w: 0 });
			return;
		}
		setIndicatorBox({
			x: activeEl.offsetLeft,
			w: activeEl.offsetWidth,
		});
	}, [snapshot.timelineSrc]);

	useLayoutEffect(() => {
		measureIndicator();
		const listEl = tabListRef.current;
		if (!listEl || typeof ResizeObserver === 'undefined') return;
		const observer = new ResizeObserver(() => measureIndicator());
		observer.observe(listEl);
		return () => observer.disconnect();
	}, [measureIndicator, snapshot.isTimelineRoute, snapshot.timelineTabs]);

	if (!snapshot.isTimelineRoute) {
		return null;
	}

	const filter = snapshot.timelineFilter;
	const hasActiveFilter = !filter.withRenotes || !filter.withSensitive || filter.onlyFiles || (snapshot.canFilterReplies && !filter.withReplies);

	return h('header', { className: styles.topBar },
		h('div', { className: styles.topBarRow },
			h('div', { className: styles.tabListWrap },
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
					h('i', { className: tab.icon }),
					h('span', null, tab.label),
					);
				}),
				h('div', {
					className: styles.tabIndicator,
					style: {
						opacity: indicatorBox.w > 0 ? 1 : 0,
						transform: `translate3d(${indicatorBox.x}px, 0, 0) scaleX(${indicatorBox.w / 100})`,
					},
				}),
				),
			),

			h('div', { className: styles.topBarActions },
				snapshot.user && h('button', {
					type: 'button',
					className: styles.iconBtn,
					'aria-label': i18n.ts.lists,
					title: i18n.ts.lists,
					onClick: (ev) => void actions.openListsMenu(ev.currentTarget),
				}, h('i', { className: 'ti ti-list' })),
				snapshot.user && h('button', {
					type: 'button',
					className: styles.iconBtn,
					'aria-label': i18n.ts.antennas,
					title: i18n.ts.antennas,
					onClick: (ev) => void actions.openAntennasMenu(ev.currentTarget),
				}, h('i', { className: 'ti ti-antenna' })),
				snapshot.user && h('button', {
					type: 'button',
					className: styles.iconBtn,
					'aria-label': i18n.ts.channel,
					title: i18n.ts.channel,
					onClick: (ev) => void actions.openChannelsMenu(ev.currentTarget),
				}, h('i', { className: 'ti ti-device-tv' })),
				h('button', {
					type: 'button',
					className: cx(styles.iconBtn, (filterOpen || hasActiveFilter) && styles.iconBtnActive),
					'aria-label': i18n.ts.filter,
					'aria-expanded': filterOpen,
					'aria-haspopup': 'menu',
					title: i18n.ts.filter,
					onClick: () => onSetOverlay(filterOpen ? { kind: 'none' } : { kind: 'timelineFilter' }),
				}, h('i', { className: 'ti ti-adjustments-horizontal' })),
				h('button', {
					type: 'button',
					className: styles.iconBtn,
					'aria-label': i18n.ts.reload,
					title: i18n.ts.reload,
					onClick: actions.reloadTimeline,
				}, h('i', { className: 'ti ti-refresh' })),
				snapshot.viewport !== 'desktop' && h('button', {
					type: 'button',
					className: styles.iconBtn,
					'aria-label': i18n.ts._pakki.quickJump,
					title: i18n.ts._pakki.quickJump,
					onClick: () => onSetOverlay({ kind: 'commandPalette' }),
				}, h('i', { className: 'ti ti-search' })),

				filterOpen && h('div', {
					className: styles.filterPopover,
					role: 'menu',
					'aria-label': i18n.ts.filter,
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
				),
			),
		),
	);
});
