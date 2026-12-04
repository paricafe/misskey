/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { createStandalonePakkiBridge } from '@/core/bridge.js';
import { useOverlaySnapshot } from '@/core/overlay.js';
import { goBack, isTimelineRouteMatch, useRouteMatch, useRouteTransitionState } from '@/core/router.js';
import { useSession } from '@/core/session.js';
import { applyPakkiDocumentState } from '@/core/theme.js';
import { OverlayPortals } from '@/modals/OverlayPortals.js';
import { useEdgeSwipe } from '@/motion/gestures.js';
import { RouteTransitionStage } from '@/motion/route-transition.js';
import { PakkiApp } from '@/shell/PakkiApp.js';
import { PakkiBanners } from '@/shell/PakkiBanners.js';
import { isPakkiPeerRoute } from '@/shell/layout-rules.js';
import { TimelineView } from '@/timeline/TimelineView.js';

const MediaLightbox = lazy(() => import('@/modals/MediaLightbox.js').then((m) => ({ default: m.MediaLightbox })));
const ReactionPickerPopover = lazy(() => import('@/modals/ReactionPickerPopover.js').then((m) => ({ default: m.ReactionPickerPopover })));
const PostFormModal = lazy(() => import('@/modals/PostFormModal.js').then((m) => ({ default: m.PostFormModal })));
const DrivePickerModal = lazy(() => import('@/modals/DrivePickerModal.js').then((m) => ({ default: m.DrivePickerModal })));
const UserPickerModal = lazy(() => import('@/modals/UserPickerModal.js').then((m) => ({ default: m.UserPickerModal })));

const ExploreView = lazy(() => import('@/views/ExploreView.js').then((m) => ({ default: m.ExploreView })));
const NoteDetailView = lazy(() => import('@/views/NoteDetailView.js').then((m) => ({ default: m.NoteDetailView })));
const ProfileView = lazy(() => import('@/views/ProfileView.js').then((m) => ({ default: m.ProfileView })));
const NotificationsView = lazy(() => import('@/views/NotificationsView.js').then((m) => ({ default: m.NotificationsView })));
const ChatView = lazy(() => import('@/views/ChatView.js').then((m) => ({ default: m.ChatView })));
const ChatRoomView = lazy(() => import('@/views/ChatRoomView.js').then((m) => ({ default: m.ChatRoomView })));
const PagesView = lazy(() => import('@/views/PagesView.js').then((m) => ({ default: m.PagesView })));
const SettingsView = lazy(() => import('@/views/SettingsView.js').then((m) => ({ default: m.SettingsView })));
const SearchView = lazy(() => import('@/views/SearchView.js').then((m) => ({ default: m.SearchView })));
const TagView = lazy(() => import('@/views/TagView.js').then((m) => ({ default: m.TagView })));
const ListsView = lazy(() => import('@/views/CollectionsView.js').then((m) => ({ default: m.ListsView })));
const AntennasView = lazy(() => import('@/views/CollectionsView.js').then((m) => ({ default: m.AntennasView })));
const ClipsView = lazy(() => import('@/views/CollectionsView.js').then((m) => ({ default: m.ClipsView })));
const FavoritesView = lazy(() => import('@/views/SimpleViews.js').then((m) => ({ default: m.FavoritesView })));
const FollowRequestsView = lazy(() => import('@/views/SimpleViews.js').then((m) => ({ default: m.FollowRequestsView })));
const DriveView = lazy(() => import('@/views/SimpleViews.js').then((m) => ({ default: m.DriveView })));
const AnnouncementsView = lazy(() => import('@/views/SimpleViews.js').then((m) => ({ default: m.AnnouncementsView })));
const InstanceInfoView = lazy(() => import('@/views/SimpleViews.js').then((m) => ({ default: m.InstanceInfoView })));

export function App() {
	const route = useRouteMatch();
	const transition = useRouteTransitionState();
	const { account } = useSession();
	const { modals } = useOverlaySnapshot();
	const bridge = useMemo(() => createStandalonePakkiBridge(), []);
	const [isNarrow, setIsNarrow] = useState(() => (typeof window !== 'undefined' ? window.innerWidth < 720 : false));

	useEffect(() => {
		const onResize = () => setIsNarrow(window.innerWidth < 720);
		window.addEventListener('resize', onResize);
		return () => window.removeEventListener('resize', onResize);
	}, []);

	useEdgeSwipe({
		enabled: isNarrow && !isPakkiPeerRoute(route.fullPath, Boolean(account), false),
		edgeWidth: 24,
		triggerPx: 76,
		velocityPx: 380,
		onMove: () => {},
		onCommit: () => goBack(),
		onCancel: () => {},
	});

	useEffect(() => {
		return () => bridge.dispose();
	}, [bridge]);

	useEffect(() => {
		applyPakkiDocumentState({ isTimelineRoute: isTimelineRouteMatch(route) });
	}, [route]);

	const isDirectTimeline = route.name === 'timeline' && account != null;

	const pageContent = (() => {
		switch (route.name) {
			case 'timeline': return <ExploreView />;
			case 'explore': return <ExploreView />;
			case 'note': return <NoteDetailView noteId={route.noteId} />;
			case 'profile': return <ProfileView acct={route.acct} initialTab={route.tab} />;
			case 'notifications': return <NotificationsView />;
			case 'chat': return route.kind === 'home' ? <ChatView /> : <ChatRoomView key={`${route.kind}:${route.target ?? ''}`} kind={route.kind} target={route.target} />;
			case 'pages': return <PagesView acct={route.acct} pageName={route.pageName} />;
			case 'settings': return <SettingsView section={route.section} />;
			case 'search': return <SearchView initialQuery={route.query} />;
			case 'tag': return <TagView tag={route.tag} isUserTag={route.isUserTag} />;
			case 'lists': return <ListsView listId={route.listId} />;
			case 'antennas': return <AntennasView antennaId={route.antennaId} />;
			case 'clips': return <ClipsView clipId={route.clipId} />;
			case 'favorites': return <FavoritesView />;
			case 'followRequests': return <FollowRequestsView />;
			case 'drive': return <DriveView />;
			case 'announcements': return <AnnouncementsView announcementId={route.announcementId} />;
			case 'instanceInfo': return <InstanceInfoView host={route.host} />;
			default: return <div data-pakki-route={route.name} />;
		}
	})();

	return (
		<>
			<PakkiApp bridge={bridge} banners={<PakkiBanners />}>
				{isDirectTimeline ? (
					<TimelineView />
				) : (
					<RouteTransitionStage
						routeKey={route.fullPath}
						direction={transition.direction}
						navSeq={transition.navSeq}
					>
						{pageContent}
					</RouteTransitionStage>
				)}
			</PakkiApp>
			<OverlayPortals />
			{(modals.lightbox || modals.reactionPicker || modals.postForm || modals.drivePicker || modals.userPicker) && (
				<Suspense fallback={null}>
					{modals.lightbox && <MediaLightbox />}
					{modals.reactionPicker && <ReactionPickerPopover />}
					{modals.postForm && <PostFormModal />}
					{modals.drivePicker && <DrivePickerModal />}
					{modals.userPicker && <UserPickerModal />}
				</Suspense>
			)}
		</>
	);
}
