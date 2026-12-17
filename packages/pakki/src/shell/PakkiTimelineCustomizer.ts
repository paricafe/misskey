/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { acquirePakkiPopover } from '../overlays/overlay-stack.js';
import { memo, useEffectEvent, useLayoutEffect, useEffect, useRef, useState } from 'react';
import { i18n } from '../core/runtime.js';
import { useAnchoredPanel } from '../ui/use-anchored-panel.js';
import { cx, Fragment, h } from './h.js';
import styles from './pakki-components.module.scss';
import type { RefObject } from 'react';
import type { PakkiBridgeActions, PakkiSnapshot, PakkiTimelineSourceItem, PakkiTimelineSources } from '../core/types.js';

type PakkiTimelineCustomizerProps = {
	isOpen: boolean;
	anchor: RefObject<HTMLButtonElement | null>;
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
	anchor,
	snapshot,
	actions,
	onDismiss,
}) => {
	const panel = useRef<HTMLDivElement>(null);
	const visible = useAnchoredPanel(panel, anchor, isOpen, snapshot.animation);
	const closePopover = useEffectEvent(onDismiss);
	useLayoutEffect(() => {
		if (!isOpen || !panel.current) return;
		return acquirePakkiPopover(panel.current, closePopover, anchor.current);
	}, [isOpen, anchor]);
	const [sources, setSources] = useState<PakkiTimelineSources | null>(null);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState(false);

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

	if (!visible) return null;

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
		{
			id: 'channels',
			title: i18n.ts.channel,
			icon: 'ti ti-device-tv',
			items: sources?.channels ?? [],
			pinnedIds: snapshot.pinnedChannelIds ?? [],
			manageLabel: i18n.ts.channel,
			managePath: '/channels',
			onToggle: (id) => void actions.togglePinnedChannel?.(id),
		},
	];

	return h('div', {
		ref: panel,
		inert: !isOpen,
		className: styles.customizePopover,
		role: 'menu',
		'aria-label': i18n.ts.add,
		'data-pakki-timeline-customizer': String(isOpen),
	},
	error && sources == null
		? h('div', { className: styles.customizeEmpty }, i18n.ts.somethingHappened)
		: sections.map((section, sectionIndex) => h(Fragment, { key: section.id },
			sectionIndex > 0 && h('div', { className: styles.popoverDivider }),
			h('div', { className: styles.customizeHeading }, section.title),
			section.items.length === 0
				? h('div', { className: styles.customizeEmpty }, loading && !sources ? i18n.ts.loading : i18n.ts.nothing)
				: section.items.map((item) => {
					const pinned = section.pinnedIds.includes(item.id);
					return h('button', {
						key: `${section.id}-${item.id}`,
						type: 'button',
						role: 'menuitemcheckbox',
						'aria-checked': pinned,
						className: cx(styles.filterRow, pinned && styles.customizeRowActive),
						onClick: () => section.onToggle(item.id),
					},
					h('span', { className: styles.filterRowLeft },
						h('i', { className: section.icon }),
						h('span', { className: styles.customizeItemLabel }, item.name),
					),
					pinned && h('i', { className: 'ti ti-check' }),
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
