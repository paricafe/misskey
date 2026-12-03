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
const ChatHomeView = lazy(() => import('../views/chat/ChatHomeView.js').then((m) => ({ default: m.ChatHomeView })));
const ChatRoomView = lazy(() => import('../views/chat/ChatRoomView.js').then((m) => ({ default: m.ChatRoomView })));
const PagesListView = lazy(() => import('../views/pages/PagesListView.js').then((m) => ({ default: m.PagesListView })));
const PageDetailView = lazy(() => import('../views/pages/PageDetailView.js').then((m) => ({ default: m.PageDetailView })));
const PageEditorView = lazy(() => import('../views/pages/PageEditorView.js').then((m) => ({ default: m.PageEditorView })));
const ListsView = lazy(() => import('../views/collections/ListsView.js').then((m) => ({ default: m.ListsView })));
const AntennasView = lazy(() => import('../views/collections/AntennasView.js').then((m) => ({ default: m.AntennasView })));
const ClipsView = lazy(() => import('../views/collections/ClipsView.js').then((m) => ({ default: m.ClipsView })));
const FavoritesView = lazy(() => import('../views/collections/FavoritesView.js').then((m) => ({ default: m.FavoritesView })));
const FollowRequestsView = lazy(() => import('../views/collections/FollowRequestsView.js').then((m) => ({ default: m.FollowRequestsView })));
const DriveView = lazy(() => import('../views/collections/DriveView.js').then((m) => ({ default: m.DriveView })));
const AnnouncementsView = lazy(() => import('../views/collections/AnnouncementsView.js').then((m) => ({ default: m.AnnouncementsView })));
const InstanceInfoView = lazy(() => import('../views/collections/InstanceInfoView.js').then((m) => ({ default: m.InstanceInfoView })));
const SettingsView = lazy(() => import('../views/settings/SettingsView.js').then((m) => ({ default: m.SettingsView })));

const FEED_STAGE_IDS = new Set<PakkiNativeRouteId>([
	'timeline',
	'note',
	'user',
	'explore',
	'search',
	'tags',
	'user-tags',
	'notifications',
	'chat',
	'pages-list',
	'page-view',
	'page-editor',
	'lists',
	'antennas',
	'clips',
	'favorites',
	'follow-requests',
	'drive',
	'announcements',
	'instance-info',
	'about',
	'settings',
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
		case 'chat':
			return route.params.kind === 'user'
				? <ChatRoomView kind="user" targetId={route.params.userId} />
				: route.params.kind === 'room'
					? <ChatRoomView kind="room" targetId={route.params.roomId} />
					: route.params.kind === 'direct'
						? <ChatRoomView kind="direct" targetId={route.params.participants} />
						: <ChatHomeView />;
		case 'pages-list':
			return <PagesListView initialTab={route.params.tab} />;
		case 'page-view':
			return <PageDetailView username={route.params.username} pageName={route.params.pageName} />;
		case 'page-editor':
			return <PageEditorView pageId={route.params.pageId} />;
		case 'lists':
			return <ListsView listId={route.params.listId} />;
		case 'antennas':
			return <AntennasView antennaId={route.params.antennaId} />;
		case 'clips':
			return <ClipsView clipId={route.params.clipId} />;
		case 'favorites':
			return <FavoritesView />;
		case 'follow-requests':
			return <FollowRequestsView />;
		case 'drive':
			return <DriveView folderId={route.params.folderId} fileId={route.params.fileId} />;
		case 'announcements':
			return <AnnouncementsView announcementId={route.params.announcementId} />;
		case 'instance-info':
			return <InstanceInfoView host={route.params.host} />;
		case 'about':
			return <InstanceInfoView />;
		case 'settings':
			return <SettingsView section={route.params.section} />;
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
		case 'follow-requests':
			return getCopy('navFollowRequests');
		case 'drive':
			return getCopy('navDrive');
		case 'announcements':
			return getCopy('navAnnouncements');
		case 'instance-info':
		case 'about':
			return getCopy('instanceStatsTitle');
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
						) : null}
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
