/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { cx, h } from './h.js';
import { resolveSearchTarget } from './layout-rules.js';
import shellStyles from './pakki-shell.module.scss';
import componentStyles from './pakki-components.module.scss';
import styles from './pakki-discovery.module.scss';
import type { PakkiBridgeActions, PakkiOverlayState, PakkiSnapshot, PakkiTrendItem } from './types.js';
import { i18n } from '@/i18n.js';

type PakkiRightRailProps = {
	snapshot: PakkiSnapshot;
	actions: PakkiBridgeActions;
	hidden: boolean;
	widgetsSlotRef: (node: HTMLDivElement | null) => void;
	searchInputRef: (node: HTMLInputElement | null) => void;
	onSetOverlay: (next: PakkiOverlayState) => void;
};

export const PakkiRightRail = memo<PakkiRightRailProps>(({
	snapshot,
	actions,
	hidden,
	widgetsSlotRef,
	searchInputRef,
	onSetOverlay,
}) => {
	const [query, setQuery] = useState('');
	const [trends, setTrends] = useState<PakkiTrendItem[]>([]);
	const [widgetsOpen, setWidgetsOpen] = useState(false);
	const mountedRef = useRef(true);

	const refreshTrends = useCallback(async () => {
		try {
			const data = await actions.loadTrends();
			if (mountedRef.current) {
				setTrends(data.slice(0, 4));
			}
		} catch {
			if (mountedRef.current) {
				setTrends([]);
			}
		}
	}, [actions]);

	useEffect(() => {
		mountedRef.current = true;
		if (hidden) {
			return () => {
				mountedRef.current = false;
			};
		}
		void refreshTrends();
		const timerId = window.setInterval(() => {
			void refreshTrends();
		}, 60_000);
		return () => {
			mountedRef.current = false;
			window.clearInterval(timerId);
		};
	}, [hidden, refreshTrends]);

	const handleSearchSubmit = useCallback((ev: { preventDefault: () => void }) => {
		ev.preventDefault();
		if (!query.trim()) {
			actions.navigate('/search');
			return;
		}
		const resolved = resolveSearchTarget(query);
		if (resolved.kind === 'lookup') {
			void actions.openLookup(resolved.query);
		} else {
			actions.navigate(resolved.path);
		}
	}, [actions, query]);

	return h('aside', {
		className: cx(shellStyles.rightRail, hidden && shellStyles.rightRailHidden),
		'aria-hidden': hidden || undefined,
		inert: hidden ? true : undefined,
	},
	h('div', { className: styles.rightRailStack },
		h('form', {
			className: styles.searchForm,
			onSubmit: handleSearchSubmit,
		},
		h('div', { className: styles.searchBox },
			h('i', { className: 'ti ti-search' }),
			h('input', {
				ref: searchInputRef,
				type: 'search',
				value: query,
				className: styles.searchInput,
				placeholder: i18n.ts.search,
				'aria-label': i18n.ts.search,
				onChange: (ev) => setQuery(ev.target.value),
			}),
			h('span', { className: styles.kbdHint }, '/'),
		),
		),

		trends.length > 0 && h('section', {
			className: styles.railSection,
			'aria-label': i18n.ts._widgets.trends,
		},
		h('div', { className: styles.railSectionHeader },
			h('h2', { className: styles.railSectionTitle }, i18n.ts._widgets.trends),
			h('button', {
				type: 'button',
				className: componentStyles.iconBtn,
				'aria-label': i18n.ts.explore,
				onClick: () => actions.navigate('/explore'),
			}, h('i', { className: 'ti ti-arrow-up-right' })),
		),
		trends.map((item) => h('button', {
			key: item.tag,
			type: 'button',
			className: styles.trendRow,
			onClick: () => actions.navigate(`/tags/${encodeURIComponent(item.tag)}`),
		},
		h('div', { className: styles.trendMeta },
			h('span', { className: styles.trendTag }, `#${item.tag}`),
			h('span', { className: styles.trendCount }, i18n.tsx.nUsersMentioned({ n: item.usersCount })),
		),
		)),
		),

		h('section', {
			className: styles.railSection,
			'aria-label': i18n.ts.widgets,
		},
		h('div', { className: styles.railSectionHeader },
			h('h2', { className: styles.railSectionTitle }, i18n.ts.widgets),
			h('button', {
				type: 'button',
				className: componentStyles.iconBtn,
				'aria-label': i18n.ts.widgets,
				'aria-expanded': widgetsOpen,
				onClick: () => setWidgetsOpen((prev) => !prev),
			}, h('i', { className: widgetsOpen ? 'ti ti-chevron-up' : 'ti ti-chevron-down' })),
		),
		h('div', {
			id: 'pakki-widgets-slot',
			ref: widgetsSlotRef,
			className: styles.widgetsBody,
			style: widgetsOpen ? undefined : { display: 'none' },
		}),
		),

		h('div', { className: styles.utilityFooter },
			h('button', {
				type: 'button',
				className: styles.utilityBtn,
				'aria-label': i18n.ts._pakki.toggleTheme,
				title: i18n.ts._pakki.toggleTheme,
				onClick: () => void actions.toggleDarkMode(),
			},
			h('i', { className: snapshot.darkMode ? 'ti ti-sun' : 'ti ti-moon' }),
			h('span', null, snapshot.darkMode ? i18n.ts.light : i18n.ts.dark),
			),
			h('button', {
				type: 'button',
				className: styles.utilityBtn,
				'aria-label': i18n.ts._pakki.quickJump,
				title: i18n.ts._pakki.quickJump,
				onClick: () => onSetOverlay({ kind: 'commandPalette' }),
			},
			h('i', { className: 'ti ti-terminal-2' }),
			h('span', null, i18n.ts._pakki.quickJump),
			),
		),
	),
	);
});
