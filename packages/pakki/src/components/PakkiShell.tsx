/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Suspense, lazy, useRef, useState, useSyncExternalStore } from 'react';
import { getCopy } from '../core/copy.js';
import styles from '../styles/pakki-shell.module.scss';
import { CommandPalette } from './shell/CommandPalette.js';
import { useStageDrawerGesture } from './shell/drawer-gesture.js';
import { MobileNav } from './shell/MobileNav.js';
import {
	getNavSpecById,
	loadOrderedPrimaryNav,
	loadOrderedSecondaryNav,
	saveOrderedPrimaryNav,
} from './shell/nav-config.js';
import { RightRail } from './shell/RightRail.js';
import extras from './shell/shell-extras.module.scss';
import { SideDrawer } from './shell/SideDrawer.js';
import { useNavDrag } from './shell/useNavDrag.js';
import { TimelineView } from './timeline/TimelineView.js';
import type { PakkiOverlayStore } from '../core/overlay.js';
import type { PakkiPreferencesStore } from '../core/preferences.js';
import type { PakkiNativeRouteId, ResolvedPakkiRoute } from '../core/route-registry.js';
import type { PakkiRouter } from '../core/router.js';
import type { PakkiSessionStore } from '../core/session.js';
import type { PakkiNavItemSpec } from './shell/nav-config.js';

const NoteDetailView = lazy(() => import('../views/NoteDetailView.js').then((m) => ({ default: m.NoteDetailView })));
const ProfileView = lazy(() => import('../views/ProfileView.js').then((m) => ({ default: m.ProfileView })));
const ExploreView = lazy(() => import('../views/ExploreView.js').then((m) => ({ default: m.ExploreView })));
const SearchView = lazy(() => import('../views/SearchView.js').then((m) => ({ default: m.SearchView })));
const TagView = lazy(() => import('../views/TagView.js').then((m) => ({ default: m.TagView })));
const NotificationsView = lazy(() => import('../views/NotificationsView.js').then((m) => ({ default: m.NotificationsView })));

const FEED_STAGE_IDS = new Set<PakkiNativeRouteId>([
	'timeline',
	'note',
	'user',
	'explore',
	'search',
	'tags',
	'user-tags',
	'notifications',
]);

function renderFeedStageRoute(route: ResolvedPakkiRoute) {
	if (route.kind !== 'pakki') return null;
	switch (route.id) {
		case 'timeline':
			return <TimelineView />;
		case 'note':
			return <NoteDetailView noteId={route.params.noteId} tab={route.params.tab} />;
		case 'user':
			return <ProfileView acct={route.params.acct} tab={route.params.tab} />;
		case 'explore':
			return <ExploreView tab={route.params.tab} />;
		case 'search':
			return <SearchView />;
		case 'tags':
		case 'user-tags':
			return <TagView tag={route.params.tag} kind={route.id} />;
		case 'notifications':
			return <NotificationsView />;
		default:
			return null;
	}
}

function resolveRouteTitle(routeId: PakkiNativeRouteId | null): string {
	switch (routeId) {
		case 'timeline':
			return getCopy('navTimeline');
		case 'note':
			return getCopy('noteDetailTitle');
		case 'user':
			return getCopy('profileNotes');
		case 'explore':
			return getCopy('navExplore');
		case 'search':
			return getCopy('navSearch');
		case 'tags':
		case 'user-tags':
			return getCopy('navTags');
		case 'notifications':
			return getCopy('navNotifications');
		case 'chat':
			return getCopy('navChat');
		case 'pages-list':
		case 'page-view':
		case 'page-editor':
			return getCopy('navPages');
		case 'lists':
			return getCopy('navLists');
		case 'antennas':
			return getCopy('navAntennas');
		case 'clips':
			return getCopy('navClips');
		case 'favorites':
			return getCopy('navFavorites');
		case 'drive':
			return getCopy('navDrive');
		case 'announcements':
			return getCopy('navAnnouncements');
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
	useSyncExternalStore(props.preferences.subscribe, props.preferences.getSnapshot, props.preferences.getSnapshot);

	const [drawerOpen, setDrawerOpen] = useState(false);
	const [primaryItems, setPrimaryItems] = useState<PakkiNavItemSpec[]>(loadOrderedPrimaryNav);
	const [secondaryItems, setSecondaryItems] = useState<PakkiNavItemSpec[]>(loadOrderedSecondaryNav);

	const stageSurfaceRef = useRef<HTMLDivElement | null>(null);
	const drawerRef = useRef<HTMLDivElement | null>(null);

	useStageDrawerGesture({
		isOpen: drawerOpen,
		onOpenChange: setDrawerOpen,
		stageEl: stageSurfaceRef,
		drawerEl: drawerRef,
	});

	const primaryDrag = useNavDrag<PakkiNativeRouteId>({
		orderedIds: primaryItems.map((i) => i.id),
		onReorder: (nextIds) => {
			saveOrderedPrimaryNav(nextIds);
			setPrimaryItems(nextIds.map(getNavSpecById).filter((v): v is PakkiNavItemSpec => v != null));
		},
	});

	const activeRoute = routerState.route;
	const activeId = activeRoute.kind === 'pakki' ? activeRoute.id : null;
	const unreadCount = sessionState.account?.unreadNotificationsCount ?? 0;
	const brandLetter = sessionState.meta.name.slice(0, 1).toUpperCase() || 'M';
	const routeTitle = resolveRouteTitle(activeId);

	const handleNavigate = (path: string, mode?: 'peer' | 'push') => {
		setDrawerOpen(false);
		props.router.navigate(path, mode ?? 'auto');
	};

	const isNavActive = (itemId: PakkiNativeRouteId): boolean => {
		if (activeId === itemId) return true;
		if (itemId === 'pages-list' && (activeId === 'page-view' || activeId === 'page-editor')) {
			return true;
		}
		return false;
	};

	return (
		<div className={styles.shellRoot} data-pakki-shell="standalone">
			<div ref={stageSurfaceRef} className={styles.stageSurfaceWrap} data-pakki-stage-surface="true">
				<div className={styles.desktopFrame}>
					<aside className={styles.navRail} data-pakki-left-rail="true">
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

						<nav className={styles.navList} aria-label="Primary">
							{primaryItems.map((item) => {
								const active = isNavActive(item.id);
								const showBadge = item.id === 'notifications' && unreadCount > 0;
								const dragging = primaryDrag.draggingId === item.id;
								return (
									<a
										key={item.id}
										href={item.path}
										data-nav-drag-id={item.id}
										data-pakki-nav={item.id}
										aria-current={active ? 'page' : undefined}
										className={`${styles.navItem} ${active ? styles.navItemActive : ''} ${dragging ? extras.navItemDragging : ''}`}
										onPointerDown={(ev) => primaryDrag.onPointerDown(item.id, ev)}
										onPointerMove={primaryDrag.onPointerMove}
										onPointerUp={primaryDrag.onPointerUp}
										onPointerCancel={primaryDrag.onPointerCancel}
										onClick={(ev) => {
											ev.preventDefault();
											if (primaryDrag.consumeClickSuppression()) return;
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

						{sessionState.account ? (
							<button
								type="button"
								className={styles.navComposeBtn}
								data-pakki-desktop-compose="true"
								onClick={() => props.overlay.openComposer()}
							>
								<i className="ti ti-pencil" aria-hidden="true" />
								<span className={styles.navComposeText}>{getCopy('composeBtn')}</span>
							</button>
						) : null}
					</aside>

					<main className={styles.stageColumn}>
						<header className={styles.stageTopBar}>
							<button
								type="button"
								className={`${styles.topBarIconBtn} ${styles.mobileMenuBtn}`}
								aria-label={getCopy('menuOpen')}
								data-pakki-mobile-drawer-open="true"
								onClick={() => setDrawerOpen(true)}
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

						{activeId && FEED_STAGE_IDS.has(activeId) ? (
							<section className={styles.stageFeedCard} data-pakki-route-stage="true" data-route-id={activeId}>
								<Suspense fallback={<div style={{ padding: '24px', textAlign: 'center', color: 'var(--pakki-fg-muted)' }}>{getCopy('loading')}</div>}>
									{renderFeedStageRoute(activeRoute)}
								</Suspense>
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
						<RightRail />
					</aside>
				</div>

				<MobileNav
					items={primaryItems}
					activeRouteId={activeId}
					onNavigate={(path) => handleNavigate(path, 'peer')}
				/>
			</div>

			<SideDrawer
				open={drawerOpen}
				drawerRef={drawerRef}
				secondaryItems={secondaryItems}
				activeRouteId={activeId}
				onReorderSecondary={(nextIds) => {
					setSecondaryItems(nextIds.map(getNavSpecById).filter((v): v is PakkiNavItemSpec => v != null));
				}}
				onClose={() => setDrawerOpen(false)}
				onNavigate={handleNavigate}
			/>

			<CommandPalette />
		</div>
	);
}
