/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
	cancelPakkiRouteChunksOnHover,
	prefetchPakkiRouteChunks,
	prefetchPakkiRouteChunksOnHover,
} from '../core/pakki-warmup.js';
import { i18n } from '../core/runtime.js';
import { acquirePakkiFocusTrap } from '../overlays/overlay-stack.js';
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
	const backdrop = useRef<HTMLDivElement>(null);
	const list = useRef<HTMLDivElement>(null);
	const listId = useId();

	const dismiss = useEffectEvent(onDismiss);
	const handleKey = useEffectEvent((ev: KeyboardEvent) => {
		if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') {
			ev.preventDefault();
			if (!ev.repeat) onDismiss();
		}
	});
	useLayoutEffect(() => {
		const root = backdrop.current;
		if (!isOpen || !root) return;
		const release = acquirePakkiFocusTrap(root, { returnFocusTo: origin, onBack: dismiss, onKeyDown: handleKey });
		inputRef.current?.focus({ preventScroll: true });
		return release;
	}, [isOpen, origin]);

	useEffect(() => {
		if (!visible) {
			setQuery('');
			setActiveIndex(0);
		}
	}, [visible]);

	const baseItems = useMemo<PakkiCommandItem[]>(() => {
		const navItems = [...snapshot.navPrimary, ...snapshot.navSecondary]
			.flatMap((entry) => entry.children?.length ? [entry, ...entry.children] : [entry])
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
					to,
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
				to: resolved.path,
				run: () => actions.navigate(resolved.path),
			},
		];
	}, [actions, baseItems, query]);

	useLayoutEffect(() => {
		setActiveIndex(0);
	}, [query, results.length]);

	useLayoutEffect(() => {
		const el = list.current;
		const selected = el?.querySelector<HTMLElement>('[aria-selected="true"]');
		if (!isOpen || !el || !selected) return;
		const top = selected.offsetTop - el.scrollTop;
		const overflow = top + selected.offsetHeight - el.clientHeight;
		if (top < 0) el.scrollTop += top;
		else if (overflow > 0) el.scrollTop += overflow;
	}, [isOpen, activeIndex, query]);

	const activeTo = visible && isOpen ? results.at(activeIndex)?.to : undefined;
	useEffect(() => {
		if (!activeTo) return undefined;
		prefetchPakkiRouteChunksOnHover(activeTo);
		return () => cancelPakkiRouteChunksOnHover(activeTo);
	}, [activeTo]);

	if (!visible) return null;

	const runItem = (item: PakkiCommandItem) => {
		onDismiss();
		item.run();
	};

	return h('div', {
		ref: backdrop,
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
			role: 'combobox',
			'aria-expanded': isOpen,
			'aria-controls': listId,
			'aria-activedescendant': results[activeIndex] ? listId + '-' + activeIndex : undefined,
			type: 'text',
			value: query,
			className: styles.paletteInput,
			placeholder: i18n.ts._pakki.commandPalettePlaceholder,
			'aria-label': i18n.ts._pakki.commandPalettePlaceholder,
			onChange: (ev) => setQuery(ev.target.value),
			onKeyDown: (ev) => {
				if (ev.nativeEvent.isComposing) return;
				if (ev.key === 'ArrowDown') {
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

	h('div', { ref: list, id: listId, className: styles.paletteList, role: 'listbox' },
		results.length === 0
			? h('div', { className: styles.paletteEmpty }, i18n.ts._pakki.noResults)
			: results.map((item, idx) => h('button', {
				key: item.id,
				type: 'button',
				role: 'option',
				id: listId + '-' + idx,
				tabIndex: -1,
				'aria-selected': idx === activeIndex,
				className: cx(styles.paletteItem, idx === activeIndex && styles.paletteItemActive),
				onMouseMove: () => setActiveIndex(idx),
				onPointerDown: item.to ? () => prefetchPakkiRouteChunks(item.to!) : undefined,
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
