/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
	cancelPakkiWaapi,
	recordPakkiInteractionOrigin,
	runPakkiWaapi,
	spawnPakkiTapRipple,
	usePakkiAnimated,
	usePakkiExitGhost,
} from '../core/pakki-choreography.js';
import { usePakkiSlidingIndicator } from '../core/use-pakki-sliding-indicator.js';
import { i18n } from '../core/runtime.js';
import { cx, h } from './h.js';
import { filterCommandItems, resolveSearchTarget } from './layout-rules.js';
import componentStyles from './pakki-components.module.scss';
import styles from './pakki-discovery.module.scss';
import type { PakkiBridgeActions, PakkiCommandItem, PakkiSnapshot } from '../core/types.js';

type PakkiCommandPaletteProps = {
	isOpen: boolean;
	snapshot: PakkiSnapshot;
	actions: PakkiBridgeActions;
	wideOverride: boolean;
	onToggleWide: () => void;
	onDismiss: () => void;
};

export const PakkiCommandPalette = memo<PakkiCommandPaletteProps>(({
	isOpen,
	snapshot,
	actions,
	wideOverride,
	onToggleWide,
	onDismiss,
}) => {
	const [query, setQuery] = useState('');
	const [activeIndex, setActiveIndex] = useState(0);
	const inputRef = useRef<HTMLInputElement | null>(null);
	const previousFocusRef = useRef<HTMLElement | null>(null);
	const backdropRef = useRef<HTMLDivElement | null>(null);
	const panelRef = useRef<HTMLDivElement | null>(null);
	const paletteListRef = useRef<HTMLDivElement | null>(null);
	const itemRefs = useRef<Map<string, HTMLElement>>(new Map());
	const animated = usePakkiAnimated(snapshot.animation);

	useEffect(() => {
		if (!isOpen) {
			setQuery('');
			setActiveIndex(0);
			const prev = previousFocusRef.current;
			previousFocusRef.current = null;
			if (prev && prev.isConnected) {
				prev.focus();
			}
			return;
		}
		if (window.document.activeElement instanceof HTMLElement) {
			previousFocusRef.current = window.document.activeElement;
		}
		const timerId = window.setTimeout(() => inputRef.current?.focus(), 0);
		return () => window.clearTimeout(timerId);
	}, [isOpen]);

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

	const activeItemKey = isOpen ? (results.at(activeIndex)?.id ?? null) : null;
	const listIndicator = usePakkiSlidingIndicator({
		containerRef: paletteListRef,
		itemRefs,
		activeKey: activeItemKey,
		axis: 'y',
		impulseStrength: 0.16,
		layoutKey: `${isOpen ? '1' : '0'}:${results.length}`,
		animated,
	});

	usePakkiExitGhost(backdropRef, isOpen, {
		enterKeyframes: [{ opacity: 0 }, { opacity: 1 }],
		enterDurationMs: 160,
		enterEasing: 'cubic-bezier(0.22, 1, 0.36, 1)',
		exitKeyframes: [{ opacity: 1 }, { opacity: 0 }],
		exitDurationMs: 160,
		exitEasing: 'cubic-bezier(0.22, 1, 0.36, 1)',
		zIndex: 80,
		animated,
	});

	usePakkiExitGhost(panelRef, isOpen, {
		enterKeyframes: [
			{ opacity: 0, transform: 'translate3d(0, -10px, 0) scale(0.96)' },
			{ opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
		],
		enterDurationMs: 210,
		enterEasing: 'cubic-bezier(0.16, 1, 0.3, 1)',
		exitKeyframes: [
			{ opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
			{ opacity: 0, transform: 'translate3d(0, -6px, 0) scale(0.965)' },
		],
		exitDurationMs: 160,
		exitEasing: 'cubic-bezier(0.22, 1, 0.36, 1)',
		zIndex: 81,
		animated,
	});

	useLayoutEffect(() => {
		if (!isOpen || !animated || !paletteListRef.current) return;
		const rows = Array.from(paletteListRef.current.querySelectorAll<HTMLElement>('button'));
		const anims: Animation[] = [];
		rows.forEach((row, idx) => {
			if (idx >= 8) return;
			const anim = runPakkiWaapi(row, [
				{ opacity: 0.01, transform: 'translate3d(0, 8px, 0) scale(0.985)' },
				{ opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
			], {
				duration: 210,
				delay: idx * 18,
				easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
			});
			if (anim) anims.push(anim);
		});
		return () => {
			for (const anim of anims) cancelPakkiWaapi(anim);
		};
	}, [animated, isOpen]);

	if (!isOpen) return null;

	const runItem = (item: PakkiCommandItem, ev?: { clientX?: number; clientY?: number; currentTarget?: HTMLElement | null }) => {
		if (ev?.currentTarget) {
			recordPakkiInteractionOrigin(ev as unknown as EventTarget);
			spawnPakkiTapRipple(ev.currentTarget, ev, { animated });
		}
		onDismiss();
		item.run();
	};

	return h('div', {
		ref: backdropRef,
		className: styles.paletteBackdrop,
		role: 'presentation',
		onClick: (ev) => {
			if (ev.target === ev.currentTarget) onDismiss();
		},
	},
	h('div', {
		ref: panelRef,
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

	h('div', { ref: paletteListRef, className: styles.paletteList, role: 'listbox' },
		h('div', {
			className: styles.paletteIndicator,
			'aria-hidden': true,
			style: listIndicator.style,
		}, h('span', {
			ref: listIndicator.impulseRef,
			className: styles.paletteIndicatorFill,
		})),
		results.length === 0
			? h('div', { className: styles.paletteEmpty }, i18n.ts._pakki.noResults)
			: results.map((item, idx) => h('button', {
				key: item.id,
				ref: (el: HTMLButtonElement | null) => {
					if (el) itemRefs.current.set(item.id, el);
					else itemRefs.current.delete(item.id);
				},
				type: 'button',
				role: 'option',
				'aria-selected': idx === activeIndex,
				className: cx(
					styles.paletteItem,
					idx === activeIndex && styles.paletteItemActive,
					idx === activeIndex && !listIndicator.visible && styles.paletteItemActiveStatic,
				),
				onMouseEnter: () => setActiveIndex(idx),
				onClick: (ev) => runItem(item, {
					clientX: ev.clientX,
					clientY: ev.clientY,
					currentTarget: ev.currentTarget,
				}),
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
