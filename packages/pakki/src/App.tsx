/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useMemo } from 'react';
import { createStandalonePakkiBridge } from '@/core/bridge.js';
import { isTimelineRouteMatch, useRouteMatch } from '@/core/router.js';
import { useSession } from '@/core/session.js';
import { applyPakkiDocumentState } from '@/core/theme.js';
import { DrivePickerModal } from '@/modals/DrivePickerModal.js';
import { MediaLightbox } from '@/modals/MediaLightbox.js';
import { OverlayPortals } from '@/modals/OverlayPortals.js';
import { PostFormModal } from '@/modals/PostFormModal.js';
import { ReactionPickerPopover } from '@/modals/ReactionPickerPopover.js';
import { UserPickerModal } from '@/modals/UserPickerModal.js';
import { PakkiApp } from '@/shell/PakkiApp.js';
import { PakkiBanners } from '@/shell/PakkiBanners.js';
import { TimelineView } from '@/timeline/TimelineView.js';
import { ChatRoomView } from '@/views/ChatRoomView.js';
import { ChatView } from '@/views/ChatView.js';
import { AntennasView, ClipsView, ListsView } from '@/views/CollectionsView.js';
import { ExploreView } from '@/views/ExploreView.js';
import { NoteDetailView } from '@/views/NoteDetailView.js';
import { NotificationsView } from '@/views/NotificationsView.js';
import { PagesView } from '@/views/PagesView.js';
import { ProfileView } from '@/views/ProfileView.js';
import { SearchView } from '@/views/SearchView.js';
import { SettingsView } from '@/views/SettingsView.js';
import { AnnouncementsView, DriveView, FavoritesView, FollowRequestsView, InstanceInfoView } from '@/views/SimpleViews.js';
import { TagView } from '@/views/TagView.js';

export function App() {
	const route = useRouteMatch();
	const { account } = useSession();
	const bridge = useMemo(() => createStandalonePakkiBridge(), []);

	useEffect(() => {
		return () => bridge.dispose();
	}, [bridge]);

	useEffect(() => {
		applyPakkiDocumentState({ isTimelineRoute: isTimelineRouteMatch(route) });
	}, [route]);

	const pageContent = (() => {
		switch (route.name) {
			case 'timeline': return account ? <TimelineView /> : <ExploreView />;
			case 'explore': return <ExploreView />;
			case 'note': return <NoteDetailView noteId={route.noteId} />;
			case 'profile': return <ProfileView acct={route.acct} initialTab={route.tab} />;
			case 'notifications': return <NotificationsView />;
			case 'chat': return route.kind === 'home' ? <ChatView /> : <ChatRoomView kind={route.kind} target={route.target} />;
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
				{pageContent}
			</PakkiApp>
			<OverlayPortals />
			<MediaLightbox />
			<ReactionPickerPopover />
			<PostFormModal />
			<DrivePickerModal />
			<UserPickerModal />
		</>
	);
}
