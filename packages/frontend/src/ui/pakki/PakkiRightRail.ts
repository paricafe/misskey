/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { cx, h } from './h.js';
import { resolveSearchTarget } from './layout-rules.js';
import { PakkiUiSwitcher } from './PakkiUiSwitcher.js';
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

function buildSparklinePoints(chart: readonly number[]): string {
	if (chart.length === 0) return '0,14 64,14';
	const max = Math.max(...chart, 1);
	const min = Math.min(...chart, 0);
	const span = Math.max(1, max - min);
	return chart
		.map((val, idx) => {
			const x = chart.length === 1 ? 32 : (idx / (chart.length - 1)) * 64;
			const y = 26 - ((val - min) / span) * 22;
			return `${x.toFixed(1)},${y.toFixed(1)}`;
		})
		.join(' ');
}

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
	const [widgetsOpen, setWidgetsOpen] = useState(true);
	const mountedRef = useRef(true);

	const refreshTrends = useCallback(async () => {
		try {
			const data = await actions.loadTrends();
			if (mountedRef.current) {
				setTrends(data.slice(0, 5));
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

		h('div', { className: styles.railCard },
			h('div', { className: styles.quickControls },
				h('button', {
					type: 'button',
					className: componentStyles.iconBtn,
					'aria-label': i18n.ts._pakki.toggleTheme,
					title: i18n.ts._pakki.toggleTheme,
					onClick: () => void actions.toggleDarkMode(),
				}, h('i', { className: snapshot.darkMode ? 'ti ti-sun' : 'ti ti-moon' })),
				h('button', {
					type: 'button',
					className: cx(componentStyles.iconBtn, snapshot.realtimeMode && componentStyles.iconBtnActive),
					'aria-label': i18n.ts.realtimeMode,
					title: i18n.ts.realtimeMode,
					onClick: actions.toggleRealtimeMode,
				}, h('i', { className: snapshot.realtimeMode ? 'ti ti-bolt' : 'ti ti-bolt-off' })),
				h('button', {
					type: 'button',
					className: componentStyles.iconBtn,
					'aria-label': i18n.ts._pakki.quickJump,
					title: i18n.ts._pakki.quickJump,
					onClick: () => onSetOverlay({ kind: 'commandPalette' }),
				}, h('i', { className: 'ti ti-command' })),
				h('button', {
					type: 'button',
					className: componentStyles.iconBtn,
					'aria-label': i18n.ts.settings,
					title: i18n.ts.settings,
					onClick: () => actions.navigate('/settings'),
				}, h('i', { className: 'ti ti-settings' })),
			),
			h(PakkiUiSwitcher, {
				currentMode: snapshot.uiMode,
				onSelect: actions.switchUi,
			}),
		),

		trends.length > 0 && h('section', {
			className: styles.railCard,
			'aria-label': i18n.ts._widgets.trends,
		},
		h('div', { className: styles.railCardHeader },
			h('h2', { className: styles.railCardTitle }, i18n.ts._widgets.trends),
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
			h('div', { className: styles.trendTag }, `#${item.tag}`),
			h('div', { className: styles.trendCount }, i18n.tsx.nUsersMentioned({ n: item.usersCount })),
		),
		h('svg', {
			width: 64,
			height: 28,
			viewBox: '0 0 64 28',
			'aria-hidden': true,
		},
		h('polyline', {
			fill: 'none',
			stroke: 'currentColor',
			strokeWidth: 1.5,
			strokeLinecap: 'round',
			strokeLinejoin: 'round',
			points: buildSparklinePoints(item.chart),
		}),
		),
		)),
		),

		h('section', {
			className: styles.railCard,
			'aria-label': snapshot.instanceName,
		},
		h('div', { className: styles.railCardHeader },
			h('h2', { className: styles.railCardTitle }, snapshot.instanceName),
			h('button', {
				type: 'button',
				className: componentStyles.iconBtn,
				'aria-label': i18n.ts.instanceInfo,
				onClick: () => actions.navigate('/about'),
			}, h('i', { className: 'ti ti-info-circle' })),
		),
		h('div', { className: styles.hubGrid },
			h('button', {
				type: 'button',
				className: styles.hubButton,
				onClick: () => actions.navigate('/announcements'),
			}, h('i', { className: 'ti ti-speakerphone' }), h('span', null, i18n.ts.announcements)),
			h('button', {
				type: 'button',
				className: styles.hubButton,
				onClick: () => actions.navigate('/channels'),
			}, h('i', { className: 'ti ti-device-tv' }), h('span', null, i18n.ts.channel)),
			snapshot.user && h('button', {
				type: 'button',
				className: styles.hubButton,
				onClick: () => actions.navigate('/my/clips'),
			}, h('i', { className: 'ti ti-paperclip' }), h('span', null, i18n.ts.clip)),
			snapshot.user && h('button', {
				type: 'button',
				className: styles.hubButton,
				onClick: () => actions.navigate('/my/drive'),
			}, h('i', { className: 'ti ti-cloud' }), h('span', null, i18n.ts.drive)),
		),
		),

		h('section', {
			className: styles.railCard,
			'aria-label': i18n.ts.widgets,
		},
		h('div', { className: styles.railCardHeader },
			h('h2', { className: styles.railCardTitle }, i18n.ts.widgets),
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
	),
	);
});
