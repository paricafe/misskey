/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useState } from 'react';
import {
	cancelPakkiRouteChunksOnHover,
	onPakkiBootSettled,
	prefetchPakkiRouteChunks,
	prefetchPakkiRouteChunksOnHover,
} from '../core/pakki-warmup.js';
import { i18n } from '../core/runtime.js';
import { cx, h } from './h.js';
import { resolveSearchTarget } from './layout-rules.js';
import shellStyles from './pakki-shell.module.scss';
import componentStyles from './pakki-components.module.scss';
import styles from './pakki-discovery.module.scss';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { PakkiBridgeActions, PakkiOverlayState, PakkiSnapshot, PakkiTrendItem } from '../core/types.js';

type PakkiRightRailProps = {
	snapshot: PakkiSnapshot;
	actions: PakkiBridgeActions;
	hidden: boolean;
	inert?: boolean;
	searchInputRef: (node: HTMLInputElement | null) => void;
	onSetOverlay: (next: PakkiOverlayState) => void;
};

export const PakkiRightRail = memo<PakkiRightRailProps>(({
	snapshot,
	actions,
	hidden,
	inert,
	searchInputRef,
	onSetOverlay,
}) => {
	const [query, setQuery] = useState('');
	const [trends, setTrends] = useState<PakkiTrendItem[]>([]);

	useEffect(() => {
		if (hidden) return;
		const controller = new AbortController();
		let nextRefreshAt: number | undefined;
		let timerId: number | undefined;

		const refreshTrends = async (background: boolean) => {
			try {
				const data = await actions.loadTrends(background ? { background } : { background, signal: controller.signal });
				if (!controller.signal.aborted) setTrends(data.slice(0, 4));
			} catch {
				if (!controller.signal.aborted) setTrends([]);
			}
		};
		const schedule = () => {
			window.clearTimeout(timerId);
			if (window.document.visibilityState !== 'visible') return;
			const now = Date.now();
			if (nextRefreshAt == null || now >= nextRefreshAt) {
				void refreshTrends(nextRefreshAt != null);
				nextRefreshAt = now + 60_000;
			}
			timerId = window.setTimeout(schedule, nextRefreshAt - now);
		};
		const detachBoot = onPakkiBootSettled(() => {
			window.document.addEventListener('visibilitychange', schedule);
			schedule();
		});
		return () => {
			detachBoot();
			controller.abort();
			window.document.removeEventListener('visibilitychange', schedule);
			window.clearTimeout(timerId);
		};
	}, [hidden, actions]);

	const handleSearchSubmit = useCallback((ev: { preventDefault: () => void }) => {
		ev.preventDefault();
		if (!query.trim()) {
			actions.navigate('/search');
			return;
		}
		const resolved = resolveSearchTarget(query);
		actions.navigate(resolved.path);
	}, [actions, query]);

	return h('aside', {
		className: cx(shellStyles.rightRail, hidden && shellStyles.rightRailHidden),
		'aria-hidden': hidden || undefined,
		inert: (hidden || inert) ? true : undefined,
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
				onPointerEnter: (ev: ReactPointerEvent<HTMLButtonElement>) => {
					if (!ev.pointerType || ev.pointerType === 'mouse') prefetchPakkiRouteChunksOnHover('/explore');
				},
				onPointerLeave: () => cancelPakkiRouteChunksOnHover('/explore'),
				onPointerDown: (ev: ReactPointerEvent<HTMLButtonElement>) => {
					if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
					if ((!ev.pointerType || ev.pointerType === 'mouse') && ev.button !== 0) return;
					prefetchPakkiRouteChunks('/explore');
				},
				onClick: () => actions.navigate('/explore'),
			}, h('i', { className: 'ti ti-arrow-up-right' })),
		),
		trends.map((item) => {
			const tagPath = `/tags/${encodeURIComponent(item.tag)}`;
			return h('button', {
				key: item.tag,
				type: 'button',
				className: styles.trendRow,
				onPointerEnter: (ev: ReactPointerEvent<HTMLButtonElement>) => {
					if (!ev.pointerType || ev.pointerType === 'mouse') prefetchPakkiRouteChunksOnHover(tagPath);
				},
				onPointerLeave: () => cancelPakkiRouteChunksOnHover(tagPath),
				onPointerDown: (ev: ReactPointerEvent<HTMLButtonElement>) => {
					if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
					if ((!ev.pointerType || ev.pointerType === 'mouse') && ev.button !== 0) return;
					prefetchPakkiRouteChunks(tagPath);
				},
				onClick: () => actions.navigate(tagPath),
			},
			h('div', { className: styles.trendMeta },
				h('span', { className: styles.trendTag }, `#${item.tag}`),
				h('span', { className: styles.trendCount }, i18n.tsx.nUsersMentioned({ n: item.usersCount })),
			),
			);
		}),
		),

		h('div', { className: styles.utilityFooter },
			h('button', {
				type: 'button',
				className: styles.utilityBtn,
				'aria-label': i18n.ts._pakki.toggleTheme,
				title: i18n.ts._pakki.toggleTheme,
				onClick: ev => void actions.toggleDarkMode(ev.currentTarget),
			},
			h('i', { className: snapshot.darkMode ? 'ti ti-sun' : 'ti ti-moon' }),
			h('span', null, snapshot.darkMode ? i18n.ts.light : i18n.ts.dark),
			),
			h('button', {
				type: 'button',
				className: styles.utilityBtn,
				'aria-label': i18n.ts._pakki.quickJump,
				title: i18n.ts._pakki.quickJump,
				onClick: ev => onSetOverlay({ kind: 'commandPalette', origin: ev.currentTarget }),
			},
			h('i', { className: 'ti ti-terminal-2' }),
			h('span', null, i18n.ts._pakki.quickJump),
			),
		),
	),
	);
});
