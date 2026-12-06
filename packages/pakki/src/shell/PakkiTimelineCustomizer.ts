/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
	cancelPakkiWaapi,
	runPakkiWaapi,
	spawnPakkiTapRipple,
	usePakkiAnimated,
	usePakkiExitGhost,
} from '../core/pakki-choreography.js';
import { i18n } from '../core/runtime.js';
import { cx, Fragment, h } from './h.js';
import styles from './pakki-components.module.scss';
import type { MouseEvent } from 'react';
import type { PakkiBridgeActions, PakkiSnapshot, PakkiTimelineSourceItem, PakkiTimelineSources } from '../core/types.js';

type PakkiTimelineCustomizerProps = {
	isOpen: boolean;
	snapshot: PakkiSnapshot;
	actions: PakkiBridgeActions;
	onDismiss: () => void;
};

type SourceSectionConfig = {
	id: string;
	title: string;
	icon: string;
	items: readonly PakkiTimelineSourceItem[];
	pinnedIds: readonly string[];
	manageLabel: string;
	managePath: string;
	onToggle: (id: string) => void;
};

export const PakkiTimelineCustomizer = memo<PakkiTimelineCustomizerProps>(({
	isOpen,
	snapshot,
	actions,
	onDismiss,
}) => {
	const [sources, setSources] = useState<PakkiTimelineSources | null>(null);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState(false);
	const popoverRef = useRef<HTMLDivElement | null>(null);
	const animated = usePakkiAnimated(snapshot.animation);

	usePakkiExitGhost(popoverRef, isOpen, {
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

	useEffect(() => {
		if (!isOpen) return;
		let cancelled = false;
		setLoading(true);
		setError(false);
		void actions.loadTimelineSources().then((next) => {
			if (cancelled) return;
			setSources(next);
			setLoading(false);
		}).catch(() => {
			if (cancelled) return;
			setLoading(false);
			setError(true);
		});
		return () => {
			cancelled = true;
		};
	}, [actions, isOpen]);

	useLayoutEffect(() => {
		if (!isOpen || loading || !animated || !popoverRef.current) return;
		const rows = Array.from(popoverRef.current.querySelectorAll<HTMLElement>('button'));
		const anims: Animation[] = [];
		rows.forEach((row, idx) => {
			const anim = runPakkiWaapi(row, [
				{ opacity: 0.01, transform: 'translate3d(0, -6px, 0) scale(0.98)' },
				{ opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
			], {
				duration: 210,
				delay: Math.min(idx, 8) * 18,
				easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
			});
			if (anim) anims.push(anim);
		});
		return () => {
			for (const a of anims) cancelPakkiWaapi(a);
		};
	}, [animated, isOpen, loading]);

	if (!isOpen) return null;

	const sections: SourceSectionConfig[] = [
		{
			id: 'lists',
			title: i18n.ts.lists,
			icon: 'ti ti-list',
			items: sources?.lists ?? [],
			pinnedIds: snapshot.pinnedListIds,
			manageLabel: i18n.ts.manageLists,
			managePath: '/my/lists',
			onToggle: (id) => void actions.togglePinnedList(id),
		},
		{
			id: 'antennas',
			title: i18n.ts.antennas,
			icon: 'ti ti-antenna',
			items: sources?.antennas ?? [],
			pinnedIds: snapshot.pinnedAntennaIds,
			manageLabel: i18n.ts.manageAntennas,
			managePath: '/my/antennas',
			onToggle: (id) => void actions.togglePinnedAntenna(id),
		},
	];

	return h('div', {
		ref: popoverRef,
		className: styles.customizePopover,
		role: 'menu',
		'aria-label': i18n.ts.add,
		'data-pakki-timeline-customizer': 'true',
	},
	loading && sources == null
		? h('div', { className: styles.customizeEmpty }, i18n.ts.loading)
		: error && sources == null
			? h('div', { className: styles.customizeEmpty }, i18n.ts.somethingHappened)
			: sections.map((section, sectionIndex) => h(Fragment, { key: section.id },
				sectionIndex > 0 && h('div', { className: styles.popoverDivider }),
				h('div', { className: styles.customizeHeading }, section.title),
				section.items.length === 0
					? h('div', { className: styles.customizeEmpty }, i18n.ts.nothing)
					: section.items.map((item) => {
						const pinned = section.pinnedIds.includes(item.id);
						return h('button', {
							key: `${section.id}-${item.id}`,
							type: 'button',
							role: 'menuitemcheckbox',
							'aria-checked': pinned,
							className: cx(styles.filterRow, pinned && styles.customizeRowActive),
							onClick: (ev: MouseEvent<HTMLButtonElement>) => {
								spawnPakkiTapRipple(ev.currentTarget, ev, { animated });
								section.onToggle(item.id);
							},
						},
						h('span', { className: styles.filterRowLeft },
							h('i', { className: section.icon }),
							h('span', { className: styles.customizeItemLabel }, item.name),
						),
						pinned && h('i', { className: cx('ti ti-check', styles.checkIconPop) }),
						);
					}),
				h('button', {
					type: 'button',
					role: 'menuitem',
					className: cx(styles.filterRow, styles.customizeManageRow),
					onClick: () => {
						onDismiss();
						actions.navigate(section.managePath);
					},
				},
				h('span', { className: styles.filterRowLeft },
					h('i', { className: 'ti ti-plus' }),
					h('span', null, section.manageLabel),
				),
				),
			)),
	);
});
