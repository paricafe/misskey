/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { i18n } from '@/core/i18n.js';
import type { PakkiBridgeActions, PakkiOverlayState, PakkiSnapshot, PakkiTrendItem } from '@/core/types.js';
import { cx } from '@/shell/h.js';
import { resolveSearchTarget } from '@/shell/layout-rules.js';
import componentStyles from '@/shell/pakki-components.module.scss';
import styles from '@/shell/pakki-discovery.module.scss';
import { Icon } from '@/ui/index.js';
import shellStyles from '@/shell/pakki-shell.module.scss';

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
		actions.navigate(resolved.path);
	}, [actions, query]);

	return (
		<aside
			className={cx(shellStyles.rightRail, hidden && shellStyles.rightRailHidden)}
			aria-hidden={hidden || undefined}
			inert={(hidden || inert) ? true : undefined}
		>
			<div className={styles.rightRailStack}>
				<form className={styles.searchForm} onSubmit={handleSearchSubmit}>
					<div className={styles.searchBox}>
						<Icon name="search" />
						<input
							ref={searchInputRef}
							type="search"
							value={query}
							className={styles.searchInput}
							placeholder={i18n.ts.search}
							aria-label={i18n.ts.search}
							onChange={(ev) => setQuery(ev.target.value)}
						/>
						<span className={styles.kbdHint}>/</span>
					</div>
				</form>

				{trends.length > 0 && (
					<section className={styles.railSection} aria-label={i18n.ts._widgets.trends}>
						<div className={styles.railSectionHeader}>
							<h2 className={styles.railSectionTitle}>{i18n.ts._widgets.trends}</h2>
							<button
								type="button"
								className={componentStyles.iconBtn}
								aria-label={i18n.ts.explore}
								onClick={() => actions.navigate('/explore')}
							>
								<Icon name="arrow-up-right" />
							</button>
						</div>
						{trends.map((item) => (
							<button
								key={item.tag}
								type="button"
								className={styles.trendRow}
								onClick={() => actions.navigate(`/tags/${encodeURIComponent(item.tag)}`)}
							>
								<div className={styles.trendMeta}>
									<span className={styles.trendTag}>{`#${item.tag}`}</span>
									<span className={styles.trendCount}>{i18n.tsx.nUsersMentioned({ n: item.usersCount })}</span>
								</div>
							</button>
						))}
					</section>
				)}

				<div className={styles.utilityFooter}>
					<button
						type="button"
						className={styles.utilityBtn}
						aria-label={i18n.ts._pakki.toggleTheme}
						title={i18n.ts._pakki.toggleTheme}
						onClick={() => void actions.toggleDarkMode()}
					>
						<Icon name={snapshot.darkMode ? 'sun' : 'moon'} />
						<span>{snapshot.darkMode ? i18n.ts.light : i18n.ts.dark}</span>
					</button>
					<button
						type="button"
						className={styles.utilityBtn}
						aria-label={i18n.ts._pakki.quickJump}
						title={i18n.ts._pakki.quickJump}
						onClick={() => onSetOverlay({ kind: 'commandPalette' })}
					>
						<Icon name="terminal-2" />
						<span>{i18n.ts._pakki.quickJump}</span>
					</button>
				</div>
			</div>
		</aside>
	);
});
