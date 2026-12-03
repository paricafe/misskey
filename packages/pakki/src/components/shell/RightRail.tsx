/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState } from 'react';
import {
	usePakkiCopy,
	usePakkiOverlay,
	usePakkiPreferences,
	usePakkiRouter,
	usePakkiSession,
} from '../../core/context.js';
import { switchPakkiRuntimeMode } from '../../core/preferences.js';
import shellStyles from '../../styles/pakki-shell.module.scss';
import extras from './shell-extras.module.scss';
import type { PakkiCopyKey } from '../../core/copy.js';
import type { PakkiContrastLevel, PakkiFontPreset } from '../../core/palette.js';

type TrendItem = {
	tag: string;
	chart: number[];
	usersCount: number;
};

const TRENDS_TTL_MS = 60_000;
let cachedTrends: { items: TrendItem[]; fetchedAt: number } | null = null;

const CONTRAST_OPTIONS: readonly { level: PakkiContrastLevel; labelKey: PakkiCopyKey }[] = [
	{ level: 'high', labelKey: 'contrastHigh' },
	{ level: 'medium', labelKey: 'contrastMedium' },
	{ level: 'low', labelKey: 'contrastLow' },
];

const FONT_OPTIONS: readonly { preset: PakkiFontPreset; labelKey: PakkiCopyKey }[] = [
	{ preset: 'serif', labelKey: 'fontSerif' },
	{ preset: 'sans', labelKey: 'fontSans' },
	{ preset: 'system', labelKey: 'fontSystem' },
];

export function RightRail() {
	const { store: router } = usePakkiRouter();
	const { store: session, state: sessionState } = usePakkiSession();
	const { store: prefsStore, state: prefsState } = usePakkiPreferences();
	const { store: overlay } = usePakkiOverlay();
	const { t, format } = usePakkiCopy();

	const [searchQuery, setSearchQuery] = useState('');
	const [trends, setTrends] = useState<TrendItem[]>(() => cachedTrends?.items ?? []);

	useEffect(() => {
		if (cachedTrends && Date.now() - cachedTrends.fetchedAt < TRENDS_TTL_MS) {
			setTrends(cachedTrends.items);
			return;
		}
		let canceled = false;
		void session.getClient().requestGet<TrendItem[]>('hashtags/trend')
			.then((res) => {
				if (canceled || !Array.isArray(res)) return;
				const top4 = res.slice(0, 4);
				cachedTrends = { items: top4, fetchedAt: Date.now() };
				setTrends(top4);
			})
			.catch(() => {});
		return () => {
			canceled = true;
		};
	}, [session]);

	const handleSignOutClick = async () => {
		const confirmed = await overlay.confirm({ message: t('signOutConfirm') });
		if (!confirmed) return;
		session.signOut();
		overlay.toast(t('signedOutToast'), 'info');
	};

	const submitSearch = () => {
		const q = searchQuery.trim();
		if (!q) return;
		router.navigate(`/search?q=${encodeURIComponent(q)}`, 'push');
	};

	return (
		<div className={extras.rightRailStack} data-pakki-right-rail="true">
			<form
				className={extras.searchCard}
				onSubmit={(ev) => {
					ev.preventDefault();
					submitSearch();
				}}
			>
				<i className="ti ti-search" aria-hidden="true" />
				<input
					type="search"
					className={extras.searchField}
					placeholder={t('searchPlaceholder')}
					value={searchQuery}
					data-pakki-search-input="true"
					onChange={(ev) => setSearchQuery(ev.target.value)}
				/>
				<span className={extras.kbdHint} aria-hidden="true">/</span>
			</form>

			<section className={shellStyles.panel} data-pakki-trends-panel="true">
				<h2 className={shellStyles.panelTitle}>{t('trendsTitle')}</h2>
				{trends.length === 0 ? (
					<span className={shellStyles.brandSub}>{t('trendsEmpty')}</span>
				) : (
					<div className={extras.trendList}>
						{trends.map((item) => (
							<button
								key={item.tag}
								type="button"
								className={extras.trendRow}
								data-pakki-trend-tag={item.tag}
								onClick={() => router.navigate(`/tags/${encodeURIComponent(item.tag)}`, 'push')}
							>
								<span className={extras.trendTag}>#{item.tag}</span>
								<span className={extras.trendCount}>{format('trendsUsers', { count: item.usersCount })}</span>
							</button>
						))}
					</div>
				)}
			</section>

			<section className={shellStyles.panel} data-pakki-account-card="true">
				<h2 className={shellStyles.panelTitle}>{t('accountSection')}</h2>
				{sessionState.account ? (
					<>
						<div className={shellStyles.accountRow}>
							{sessionState.account.avatarUrl ? (
								<img src={sessionState.account.avatarUrl} alt="" className={shellStyles.avatarImg} />
							) : (
								<span className={shellStyles.avatarPlaceholder}>
									{(sessionState.account.name ?? sessionState.account.username).slice(0, 1).toUpperCase()}
								</span>
							)}
							<div className={shellStyles.accountIdentity}>
								<span className={shellStyles.accountName} data-pakki-account-name="true">
									{sessionState.account.name || sessionState.account.username}
								</span>
								<span className={shellStyles.accountHandle} data-pakki-account-handle="true">
									@{sessionState.account.username}
								</span>
							</div>
						</div>
						<button
							type="button"
							className={shellStyles.controlBtn}
							data-pakki-signout-trigger="true"
							onClick={() => { void handleSignOutClick(); }}
						>
							<i className="ti ti-power" aria-hidden="true" />
							<span>{t('signOut')}</span>
						</button>
					</>
				) : (
					<>
						<p className={shellStyles.stageLead}>{t('notSignedIn')}</p>
						<button
							type="button"
							className={shellStyles.primaryBtn}
							data-pakki-signin-trigger="true"
							onClick={() => overlay.openSignInDialog()}
						>
							<i className="ti ti-login" aria-hidden="true" />
							<span>{t('signIn')}</span>
						</button>
					</>
				)}
			</section>

			<section className={shellStyles.panel} data-pakki-appearance-panel="true">
				<button
					type="button"
					className={shellStyles.controlBtn}
					data-pakki-theme-toggle="true"
					aria-pressed={prefsState.darkMode ? 'true' : 'false'}
					onClick={() => prefsStore.toggleDarkMode()}
				>
					<i className={`ti ${prefsState.darkMode ? 'ti-sun' : 'ti-moon'}`} aria-hidden="true" />
					<span>{prefsState.darkMode ? t('themeLight') : t('themeDark')}</span>
				</button>

				<span className={shellStyles.panelTitle}>{t('contrastLabel')}</span>
				<div className={shellStyles.segmentedRow}>
					{CONTRAST_OPTIONS.map((opt) => (
						<button
							key={opt.level}
							type="button"
							className={`${shellStyles.segmentBtn} ${prefsState.contrast === opt.level ? shellStyles.segmentBtnActive : ''}`}
							data-pakki-contrast-btn={opt.level}
							aria-pressed={prefsState.contrast === opt.level ? 'true' : 'false'}
							onClick={() => prefsStore.setContrast(opt.level)}
						>
							{t(opt.labelKey)}
						</button>
					))}
				</div>

				<span className={shellStyles.panelTitle}>{t('fontLabel')}</span>
				<div className={shellStyles.segmentedRow}>
					{FONT_OPTIONS.map((opt) => (
						<button
							key={opt.preset}
							type="button"
							className={`${shellStyles.segmentBtn} ${prefsState.font === opt.preset ? shellStyles.segmentBtnActive : ''}`}
							data-pakki-font-btn={opt.preset}
							aria-pressed={prefsState.font === opt.preset ? 'true' : 'false'}
							onClick={() => prefsStore.setFont(opt.preset)}
						>
							{t(opt.labelKey)}
						</button>
					))}
				</div>
			</section>

			<section className={shellStyles.panel} data-pakki-runtime-panel="true">
				<h2 className={shellStyles.panelTitle}>{t('runtimeSwitchers')}</h2>
				<button
					type="button"
					className={shellStyles.controlBtn}
					data-pakki-switch-universal="true"
					onClick={() => switchPakkiRuntimeMode('universal')}
				>
					<i className="ti ti-external-link" aria-hidden="true" />
					<span>{t('switchToUniversal')}</span>
				</button>
			</section>
		</div>
	);
}
