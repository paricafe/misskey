/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { i18n } from '../core/runtime.js';
import { useAnchoredPanel } from '../ui/use-anchored-panel.js';
import { cx, h } from './h.js';
import { filterCommandItems, resolveSearchTarget } from './layout-rules.js';
import componentStyles from './pakki-components.module.scss';
import styles from './pakki-discovery.module.scss';
import type { PakkiBridgeActions, PakkiCommandItem, PakkiSnapshot } from '../core/types.js';

type PakkiCommandPaletteProps = {
	isOpen: boolean;
	origin?: HTMLElement;
	snapshot: PakkiSnapshot;
	actions: PakkiBridgeActions;
	wideOverride: boolean;
	onToggleWide: () => void;
	onDismiss: () => void;
};

export const PakkiCommandPalette = memo<PakkiCommandPaletteProps>(({
	isOpen,
	origin,
	snapshot,
	actions,
	wideOverride,
	onToggleWide,
	onDismiss,
}) => {
	const panel = useRef<HTMLDivElement>(null);
	const visible = useAnchoredPanel(panel, origin ?? null, isOpen, snapshot.animation);
	const [query, setQuery] = useState('');
	const [activeIndex, setActiveIndex] = useState(0);
	const inputRef = useRef<HTMLInputElement | null>(null);
	const previousFocusRef = useRef<HTMLElement | null>(null);

	useEffect(() => {
		if (!isOpen) {
			if (!visible) {
				setQuery('');
				setActiveIndex(0);
			}
			const prev = previousFocusRef.current;
			previousFocusRef.current = null;
			if (prev && prev.isConnected) {
				prev.focus({ preventScroll: true });
			}
			return;
		}
		if (window.document.activeElement instanceof HTMLElement) {
			previousFocusRef.current = window.document.activeElement;
		}
		const timerId = window.setTimeout(() => inputRef.current?.focus(), 0);
		return () => window.clearTimeout(timerId);
	}, [isOpen, visible]);

	const baseItems = useMemo<PakkiCommandItem[]>(() => {
		const navItems = [...snapshot.navPrimary, ...snapshot.navSecondary]
			.flatMap((item): PakkiCommandItem[] => {
				if (!item.to) return [];
				const to = item.to;
				return [{
					id: `nav-${item.id}`,
					label: item.label,
					subtitle: to,
					icon: item.icon,
					keywords: [item.id, to, item.label],
					group: 'navigation',
					run: () => actions.navigate(to),
				}];
			});

		const actionItems: PakkiCommandItem[] = [
			...(snapshot.user ? [{
				id: 'act-note',
				label: i18n.ts.note,
				icon: 'ti ti-feather',
				keywords: ['compose', 'post', 'note'],
				group: 'action' as const,
				run: () => void actions.openCompose(),
			}] : []),
			{
				id: 'act-theme',
				label: `${i18n.ts._pakki.toggleTheme} (${snapshot.darkMode ? i18n.ts.light : i18n.ts.dark})`,
				icon: snapshot.darkMode ? 'ti ti-sun' : 'ti ti-moon',
				keywords: ['theme', 'dark', 'light', 'color'],
				group: 'action',
				run: () => void actions.toggleDarkMode(),
			},
			{
				id: 'act-wide',
				label: `${i18n.ts._pakki.wideView} (${wideOverride ? 'ON' : 'OFF'})`,
				icon: 'ti ti-arrows-horizontal',
				keywords: ['wide', 'layout', 'width'],
				group: 'action',
				run: onToggleWide,
			},
			{
				id: 'ui-default',
				label: `${i18n.ts.switchUi}: ${i18n.ts.default}`,
				icon: 'ti ti-devices',
				keywords: ['ui', 'default', 'universal'],
				group: 'ui',
				run: () => actions.switchUi('default'),
			},
			{
				id: 'ui-deck',
				label: `${i18n.ts.switchUi}: ${i18n.ts.deck}`,
				icon: 'ti ti-columns',
				keywords: ['ui', 'deck'],
				group: 'ui',
				run: () => actions.switchUi('deck'),
			},
			{
				id: 'ui-pakki',
				label: `${i18n.ts.switchUi}: ${i18n.ts.pakki}`,
				icon: 'ti ti-sparkles',
				keywords: ['ui', 'pakki', 'react'],
				group: 'ui',
				run: () => actions.switchUi('pakki'),
			},
		];

		return [...actionItems, ...navItems];
	}, [actions, onToggleWide, snapshot.darkMode, snapshot.navPrimary, snapshot.navSecondary, snapshot.user, wideOverride]);

	const results = useMemo(() => {
		const filtered = filterCommandItems(baseItems, query);
		const trimmed = query.trim();
		if (trimmed.length === 0) return filtered;
		const resolved = resolveSearchTarget(trimmed);
		return [
			...filtered,
			{
				id: 'search-query',
				label: `${i18n.ts.search}: ${trimmed}`,
				icon: 'ti ti-search',
				keywords: [trimmed],
				group: 'action' as const,
				run: () => actions.navigate(resolved.path),
			},
		];
	}, [actions, baseItems, query]);

	useEffect(() => {
		setActiveIndex(0);
	}, [results.length]);

	if (!visible) return null;

	const runItem = (item: PakkiCommandItem) => {
		onDismiss();
		item.run();
	};

	return h('div', {
		className: styles.paletteBackdrop,
		inert: !isOpen,
		role: 'presentation',
		onClick: (ev) => {
			if (ev.target === ev.currentTarget) onDismiss();
		},
	},
	h('div', {
		ref: panel,
		className: styles.palettePanel,
		role: 'dialog',
		'aria-modal': true,
		'aria-label': i18n.ts._pakki.quickJump,
	},
	h('div', { className: styles.paletteInputRow },
		h('i', { className: 'ti ti-terminal-2' }),
		h('input', {
			ref: inputRef,
			type: 'text',
			value: query,
			className: styles.paletteInput,
			placeholder: i18n.ts._pakki.commandPalettePlaceholder,
			'aria-label': i18n.ts._pakki.commandPalettePlaceholder,
			onChange: (ev) => setQuery(ev.target.value),
			onKeyDown: (ev) => {
				if (ev.key === 'Escape') {
					ev.preventDefault();
					onDismiss();
				} else if (ev.key === 'ArrowDown') {
					ev.preventDefault();
					setActiveIndex((idx) => results.length === 0 ? 0 : (idx + 1) % results.length);
				} else if (ev.key === 'ArrowUp') {
					ev.preventDefault();
					setActiveIndex((idx) => results.length === 0 ? 0 : (idx - 1 + results.length) % results.length);
				} else if (ev.key === 'Enter') {
					const item = results.at(activeIndex);
					if (item) {
						ev.preventDefault();
						runItem(item);
					}
				}
			},
		}),
		h('button', {
			type: 'button',
			className: componentStyles.iconBtn,
			'aria-label': i18n.ts.close,
			onClick: onDismiss,
		}, h('i', { className: 'ti ti-x' })),
	),

	h('div', { className: styles.paletteList, role: 'listbox' },
		results.length === 0
			? h('div', { className: styles.paletteEmpty }, i18n.ts._pakki.noResults)
			: results.map((item, idx) => h('button', {
				key: item.id,
				type: 'button',
				role: 'option',
				'aria-selected': idx === activeIndex,
				className: cx(styles.paletteItem, idx === activeIndex && styles.paletteItemActive),
				onMouseEnter: () => setActiveIndex(idx),
				onClick: () => runItem(item),
			},
			h('i', { className: item.icon }),
			h('span', null, item.label),
			item.subtitle && h('span', {
				className: styles.kbdHint,
				style: { marginLeft: 'auto' },
			}, item.subtitle),
			)),
	),
	),
	);
});
