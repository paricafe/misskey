/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useState, useSyncExternalStore } from 'react';
import { getCopy } from '../core/copy.js';
import { switchPakkiRuntimeMode } from '../core/preferences.js';
import styles from '../styles/pakki-shell.module.scss';
import { TimelineView } from './timeline/TimelineView.js';
import type { PakkiCopyKey } from '../core/copy.js';
import type { PakkiOverlayStore } from '../core/overlay.js';
import type { PakkiContrastLevel, PakkiFontPreset } from '../core/palette.js';
import type { PakkiPreferencesStore } from '../core/preferences.js';
import type { PakkiNativeRouteId } from '../core/route-registry.js';
import type { PakkiRouter } from '../core/router.js';
import type { PakkiSessionStore } from '../core/session.js';

type NavSpec = {
	id: PakkiNativeRouteId;
	path: string;
	icon: string;
	labelKey: PakkiCopyKey;
	inMobileDock: boolean;
};

const NAV_ITEMS: readonly NavSpec[] = [
	{ id: 'timeline', path: '/', icon: 'ti-home', labelKey: 'navTimeline', inMobileDock: true },
	{ id: 'explore', path: '/explore', icon: 'ti-hash', labelKey: 'navExplore', inMobileDock: true },
	{ id: 'search', path: '/search', icon: 'ti-search', labelKey: 'navSearch', inMobileDock: false },
	{ id: 'notifications', path: '/notifications', icon: 'ti-bell', labelKey: 'navNotifications', inMobileDock: true },
	{ id: 'chat', path: '/chat', icon: 'ti-message', labelKey: 'navChat', inMobileDock: false },
	{ id: 'pages-list', path: '/pages', icon: 'ti-file-text', labelKey: 'navPages', inMobileDock: true },
	{ id: 'settings', path: '/settings', icon: 'ti-settings', labelKey: 'navSettings', inMobileDock: true },
];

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

function resolveRouteTitle(routeId: PakkiNativeRouteId | null): string {
	switch (routeId) {
		case 'timeline':
			return getCopy('navTimeline');
		case 'explore':
			return getCopy('navExplore');
		case 'search':
			return getCopy('navSearch');
		case 'notifications':
			return getCopy('navNotifications');
		case 'chat':
			return getCopy('navChat');
		case 'pages-list':
		case 'page-view':
		case 'page-editor':
			return getCopy('navPages');
		case 'settings':
			return getCopy('navSettings');
		default:
			return 'Pakki';
	}
}

export function PakkiShell(props: {
	router: PakkiRouter;
	session: PakkiSessionStore;
	preferences: PakkiPreferencesStore;
	overlay: PakkiOverlayStore;
}) {
	const routerState = useSyncExternalStore(props.router.subscribe, props.router.getSnapshot, props.router.getSnapshot);
	const sessionState = useSyncExternalStore(props.session.subscribe, props.session.getSnapshot, props.session.getSnapshot);
	const prefsState = useSyncExternalStore(props.preferences.subscribe, props.preferences.getSnapshot, props.preferences.getSnapshot);
	const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

	const activeRoute = routerState.route;
	const activeId = activeRoute.kind === 'pakki' ? activeRoute.id : null;
	const unreadCount = sessionState.account?.unreadNotificationsCount ?? 0;
	const brandLetter = sessionState.meta.name.slice(0, 1).toUpperCase() || 'M';

	const handleNavigate = (path: string, mode?: 'peer' | 'push') => {
		setMobileDrawerOpen(false);
		props.router.navigate(path, mode ?? 'auto');
	};

	const handleSignOutClick = async () => {
		const confirmed = await props.overlay.confirm({
			message: getCopy('signOutConfirm'),
		});
		if (!confirmed) return;
		props.session.signOut();
		setMobileDrawerOpen(false);
		props.overlay.toast(getCopy('signedOutToast'), 'info');
	};

	const isNavActive = (itemId: PakkiNativeRouteId): boolean => {
		if (activeId === itemId) return true;
		if (itemId === 'pages-list' && (activeId === 'page-view' || activeId === 'page-editor')) {
			return true;
		}
		return false;
	};

	const renderNavItems = () => (
		<nav className={styles.navList} aria-label="Primary">
			{NAV_ITEMS.map((item) => {
				const active = isNavActive(item.id);
				const showBadge = item.id === 'notifications' && unreadCount > 0;
				return (
					<a
						key={item.id}
						href={item.path}
						className={`${styles.navItem} ${active ? styles.navItemActive : ''}`}
						data-pakki-nav={item.id}
						aria-current={active ? 'page' : undefined}
						onClick={(ev) => {
							ev.preventDefault();
							handleNavigate(item.path, 'peer');
						}}
					>
						<i className={`ti ${item.icon}`} aria-hidden="true" />
						<span className={styles.navItemLabel}>{getCopy(item.labelKey)}</span>
						{showBadge ? <span className={styles.navBadge}>{unreadCount}</span> : null}
					</a>
				);
			})}
		</nav>
	);

	const renderSidePanels = () => (
		<>
			<section className={styles.panel} data-pakki-account-card="true">
				<h2 className={styles.panelTitle}>{getCopy('accountSection')}</h2>
				{sessionState.account ? (
					<>
						<div className={styles.accountRow}>
							{sessionState.account.avatarUrl ? (
								<img
									src={sessionState.account.avatarUrl}
									alt=""
									className={styles.avatarImg}
								/>
							) : (
								<span className={styles.avatarPlaceholder}>
									{(sessionState.account.name ?? sessionState.account.username).slice(0, 1).toUpperCase()}
								</span>
							)}
							<div className={styles.accountIdentity}>
								<span className={styles.accountName} data-pakki-account-name="true">
									{sessionState.account.name || sessionState.account.username}
								</span>
								<span className={styles.accountHandle} data-pakki-account-handle="true">
									@{sessionState.account.username}
								</span>
							</div>
						</div>
						<button
							type="button"
							className={styles.controlBtn}
							data-pakki-signout-trigger="true"
							onClick={() => { void handleSignOutClick(); }}
						>
							<i className="ti ti-power" aria-hidden="true" />
							<span>{getCopy('signOut')}</span>
						</button>
					</>
				) : (
					<>
						<p className={styles.stageLead}>{getCopy('notSignedIn')}</p>
						<button
							type="button"
							className={styles.primaryBtn}
							data-pakki-signin-trigger="true"
							onClick={() => {
								setMobileDrawerOpen(false);
								props.overlay.openSignInDialog();
							}}
						>
							<i className="ti ti-login" aria-hidden="true" />
							<span>{getCopy('signIn')}</span>
						</button>
					</>
				)}
			</section>

			<section className={styles.panel} data-pakki-appearance-panel="true">
				<button
					type="button"
					className={styles.controlBtn}
					data-pakki-theme-toggle="true"
					aria-pressed={prefsState.darkMode ? 'true' : 'false'}
					onClick={() => props.preferences.toggleDarkMode()}
				>
					<i className={`ti ${prefsState.darkMode ? 'ti-sun' : 'ti-moon'}`} aria-hidden="true" />
					<span>{prefsState.darkMode ? getCopy('themeLight') : getCopy('themeDark')}</span>
				</button>

				<span className={styles.panelTitle}>{getCopy('contrastLabel')}</span>
				<div className={styles.segmentedRow}>
					{CONTRAST_OPTIONS.map((opt) => (
						<button
							key={opt.level}
							type="button"
							className={`${styles.segmentBtn} ${prefsState.contrast === opt.level ? styles.segmentBtnActive : ''}`}
							data-pakki-contrast-btn={opt.level}
							aria-pressed={prefsState.contrast === opt.level ? 'true' : 'false'}
							onClick={() => props.preferences.setContrast(opt.level)}
						>
							{getCopy(opt.labelKey)}
						</button>
					))}
				</div>

				<span className={styles.panelTitle}>{getCopy('fontLabel')}</span>
				<div className={styles.segmentedRow}>
					{FONT_OPTIONS.map((opt) => (
						<button
							key={opt.preset}
							type="button"
							className={`${styles.segmentBtn} ${prefsState.font === opt.preset ? styles.segmentBtnActive : ''}`}
							data-pakki-font-btn={opt.preset}
							aria-pressed={prefsState.font === opt.preset ? 'true' : 'false'}
							onClick={() => props.preferences.setFont(opt.preset)}
						>
							{getCopy(opt.labelKey)}
						</button>
					))}
				</div>
			</section>

			<section className={styles.panel} data-pakki-runtime-panel="true">
				<h2 className={styles.panelTitle}>{getCopy('runtimeSwitchers')}</h2>
				<button
					type="button"
					className={styles.controlBtn}
					data-pakki-switch-legacy="true"
					onClick={() => switchPakkiRuntimeMode('legacy-pakki')}
				>
					<i className="ti ti-switch-horizontal" aria-hidden="true" />
					<span>{getCopy('switchToLegacyPakki')}</span>
				</button>
				<button
					type="button"
					className={styles.controlBtn}
					data-pakki-switch-universal="true"
					onClick={() => switchPakkiRuntimeMode('universal')}
				>
					<i className="ti ti-external-link" aria-hidden="true" />
					<span>{getCopy('switchToUniversal')}</span>
				</button>
			</section>
		</>
	);

	const routeTitle = resolveRouteTitle(activeId);

	return (
		<div className={styles.shellRoot} data-pakki-shell="standalone">
			<div className={styles.desktopFrame}>
				<aside className={styles.navRail}>
					<div className={styles.brandHeader}>
						{sessionState.meta.iconUrl ? (
							<img src={sessionState.meta.iconUrl} alt="" className={styles.brandIcon} />
						) : (
							<span className={styles.brandMonogram}>{brandLetter}</span>
						)}
						<div className={styles.brandMeta}>
							<span className={styles.brandTitle}>{sessionState.meta.name}</span>
							<span className={styles.brandSub}>{getCopy('standaloneBadge')}</span>
						</div>
					</div>
					{renderNavItems()}
				</aside>

				<main className={styles.stageColumn}>
					<header className={styles.stageTopBar}>
						<button
							type="button"
							className={`${styles.topBarIconBtn} ${styles.mobileMenuBtn}`}
							aria-label={getCopy('menuOpen')}
							data-pakki-mobile-drawer-open="true"
							onClick={() => setMobileDrawerOpen(true)}
						>
							<i className="ti ti-menu-2" aria-hidden="true" />
						</button>
						{routerState.canGoBack ? (
							<button
								type="button"
								className={styles.topBarIconBtn}
								aria-label={getCopy('goBack')}
								data-pakki-back-btn="true"
								onClick={() => props.router.goBack('/')}
							>
								<i className="ti ti-chevron-left" aria-hidden="true" />
							</button>
						) : null}
						<div className={styles.topBarTitleGroup}>
							<span className={styles.topBarTitle}>{routeTitle}</span>
							<span className={styles.topBarMeta} data-pakki-route-path={routerState.fullPath}>
								{routerState.fullPath}
							</span>
						</div>
						<span className={styles.topBarMeta} data-pakki-history-depth={String(routerState.depth)}>
							{getCopy('routeDepthLabel')} {routerState.depth}
						</span>
					</header>

					{activeId === 'timeline' ? (
						<section className={styles.stageFeedCard} data-pakki-route-stage="true" data-route-id="timeline">
							<TimelineView />
						</section>
					) : (
						<section className={styles.stageCard} data-pakki-route-stage="true" data-route-id={activeId ?? 'unknown'}>
							<div className={styles.pillTagRow}>
								<span className={styles.pillTag}>{getCopy('standaloneBadge')}</span>
								<span className={styles.pillTag}>{getCopy('routeOwnershipNative')}</span>
								{activeRoute.kind === 'pakki' ? (
									<span className={styles.pillTag}>{activeRoute.id}</span>
								) : null}
							</div>

							<h1 className={styles.stageHeadline}>{routeTitle}</h1>
							<p className={styles.stageLead}>{getCopy('stageZeroReady')}</p>

							{activeRoute.kind === 'pakki' && (activeRoute.id === 'pages-list' || activeRoute.id === 'page-view' || activeRoute.id === 'page-editor') ? (
								<div className={styles.panel} data-pakki-native-page-view="true">
									<p className={styles.stageLead}>{getCopy('pagesNativeNotice')}</p>
									{activeRoute.id === 'page-view' ? (
										<div className={styles.pillTagRow}>
											<span className={styles.pillTag} data-pakki-page-username={activeRoute.params.username}>
												@{activeRoute.params.username}
											</span>
											<span className={styles.pillTag} data-pakki-page-name={activeRoute.params.pageName}>
												{activeRoute.params.pageName}
											</span>
										</div>
									) : null}
									<div className={styles.actionRow}>
										<a
											href="/@alice/pages/demo"
											className={styles.actionLinkBtn}
											data-pakki-open-sample-page="true"
											onClick={(ev) => {
												ev.preventDefault();
												handleNavigate('/@alice/pages/demo', 'push');
											}}
										>
											<i className="ti ti-file-text" aria-hidden="true" />
											<span>{getCopy('openSamplePage')}</span>
										</a>
										<a
											href="/pages/new"
											className={styles.actionLinkBtn}
											data-pakki-open-page-editor="true"
											onClick={(ev) => {
												ev.preventDefault();
												handleNavigate('/pages/new', 'push');
											}}
										>
											<i className="ti ti-note" aria-hidden="true" />
											<span>{getCopy('openPageEditor')}</span>
										</a>
									</div>
								</div>
							) : null}

							<div className={styles.panel}>
								<h2 className={styles.panelTitle}>{getCopy('fallbackSectionTitle')}</h2>
								<p className={styles.stageLead}>{getCopy('fallbackSectionDesc')}</p>
								<div className={styles.actionRow}>
									<a
										href="/admin"
										className={styles.actionLinkBtn}
										data-pakki-fallback-admin="true"
										onClick={(ev) => {
											ev.preventDefault();
											handleNavigate('/admin');
										}}
									>
										<i className="ti ti-external-link" aria-hidden="true" />
										<span>{getCopy('openFallbackAdmin')}</span>
									</a>
								</div>
							</div>
						</section>
					)}
				</main>

				<aside className={styles.rightRail}>
					{renderSidePanels()}
				</aside>
			</div>

			<nav className={styles.mobileBottomDock} aria-label="Mobile Navigation">
				{NAV_ITEMS.filter((item) => item.inMobileDock).map((item) => {
					const active = isNavActive(item.id);
					return (
						<button
							key={item.id}
							type="button"
							className={`${styles.dockItem} ${active ? styles.dockItemActive : ''}`}
							data-pakki-dock={item.id}
							aria-current={active ? 'page' : undefined}
							onClick={() => handleNavigate(item.path, 'peer')}
						>
							<i className={`ti ${item.icon}`} aria-hidden="true" />
							<span>{getCopy(item.labelKey)}</span>
						</button>
					);
				})}
			</nav>

			{mobileDrawerOpen ? (
				<div
					className={styles.mobileDrawerBackdrop}
					role="presentation"
					data-pakki-mobile-drawer="true"
					onClick={(ev) => {
						if (ev.target === ev.currentTarget) {
							setMobileDrawerOpen(false);
						}
					}}
				>
					<div className={styles.mobileDrawerSheet} role="dialog" aria-modal="true">
						<div className={styles.dialogHeader}>
							<span className={styles.brandTitle}>{sessionState.meta.name}</span>
							<button
								type="button"
								className={styles.topBarIconBtn}
								aria-label={getCopy('menuClose')}
								data-pakki-mobile-drawer-close="true"
								onClick={() => setMobileDrawerOpen(false)}
							>
								<i className="ti ti-x" aria-hidden="true" />
							</button>
						</div>
						{renderNavItems()}
						{renderSidePanels()}
					</div>
				</div>
			) : null}
		</div>
	);
}
