/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { lazy, memo } from 'react';
import type { PakkiRouteMatch } from '@/core/router.js';

const WelcomeView = lazy(() => import('@/views/auth/WelcomeView.js').then((m) => ({ default: m.WelcomeView })));
const SigninView = lazy(() => import('@/views/auth/AuthFlowViews.js').then((m) => ({ default: m.SigninView })));
const SignupView = lazy(() => import('@/views/auth/AuthFlowViews.js').then((m) => ({ default: m.SignupView })));
const SignupCompleteView = lazy(() => import('@/views/auth/AuthRecoveryViews.js').then((m) => ({ default: m.SignupCompleteView })));
const VerifyEmailView = lazy(() => import('@/views/auth/AuthRecoveryViews.js').then((m) => ({ default: m.VerifyEmailView })));
const ResetPasswordView = lazy(() => import('@/views/auth/AuthRecoveryViews.js').then((m) => ({ default: m.ResetPasswordView })));
const OAuthAuthorizeView = lazy(() => import('@/views/auth/AuthorizeViews.js').then((m) => ({ default: m.OAuthAuthorizeView })));
const MiAuthView = lazy(() => import('@/views/auth/AuthorizeViews.js').then((m) => ({ default: m.MiAuthView })));
const LegacyAuthView = lazy(() => import('@/views/auth/AuthorizeViews.js').then((m) => ({ default: m.LegacyAuthView })));
const ShareView = lazy(() => import('@/views/auth/QuickActionsViews.js').then((m) => ({ default: m.ShareView })));
const LookupView = lazy(() => import('@/views/auth/QuickActionsViews.js').then((m) => ({ default: m.LookupView })));
const InstallExtensionsView = lazy(() => import('@/views/auth/QuickActionsViews.js').then((m) => ({ default: m.InstallExtensionsView })));

const ExploreView = lazy(() => import('@/views/ExploreView.js').then((m) => ({ default: m.ExploreView })));
const NoteDetailView = lazy(() => import('@/views/NoteDetailView.js').then((m) => ({ default: m.NoteDetailView })));
const ProfileView = lazy(() => import('@/views/ProfileView.js').then((m) => ({ default: m.ProfileView })));
const NotificationsView = lazy(() => import('@/views/NotificationsView.js').then((m) => ({ default: m.NotificationsView })));
const ChatView = lazy(() => import('@/views/ChatView.js').then((m) => ({ default: m.ChatView })));
const ChatRoomView = lazy(() => import('@/views/ChatRoomView.js').then((m) => ({ default: m.ChatRoomView })));
const SearchView = lazy(() => import('@/views/SearchView.js').then((m) => ({ default: m.SearchView })));
const TagView = lazy(() => import('@/views/TagView.js').then((m) => ({ default: m.TagView })));
const SettingsView = lazy(() => import('@/views/SettingsView.js').then((m) => ({ default: m.SettingsView })));

const PagesView = lazy(() => import('@/views/PagesView.js').then((m) => ({ default: m.PagesView })));
const PageEditorView = lazy(() => import('@/views/features/PageEditorView.js').then((m) => ({ default: m.PageEditorView })));
const ChannelsView = lazy(() => import('@/views/features/ChannelsView.js').then((m) => ({ default: m.ChannelsView })));
const GalleryView = lazy(() => import('@/views/features/GalleryView.js').then((m) => ({ default: m.GalleryView })));
const PlayView = lazy(() => import('@/views/features/PlayView.js').then((m) => ({ default: m.PlayView })));

const ListsView = lazy(() => import('@/views/CollectionsView.js').then((m) => ({ default: m.ListsView })));
const AntennasView = lazy(() => import('@/views/CollectionsView.js').then((m) => ({ default: m.AntennasView })));
const ClipsView = lazy(() => import('@/views/CollectionsView.js').then((m) => ({ default: m.ClipsView })));
const FavoritesView = lazy(() => import('@/views/collections/CollectionExtrasViews.js').then((m) => ({ default: m.FavoritesView })));
const FollowRequestsView = lazy(() => import('@/views/collections/CollectionExtrasViews.js').then((m) => ({ default: m.FollowRequestsView })));
const DriveExplorerView = lazy(() => import('@/views/collections/DriveExplorerView.js').then((m) => ({ default: m.DriveExplorerView })));

const AnnouncementsView = lazy(() => import('@/views/instance/CommunityViews.js').then((m) => ({ default: m.AnnouncementsView })));
const AboutView = lazy(() => import('@/views/instance/AboutView.js').then((m) => ({ default: m.AboutView })));
const RemoteInstanceView = lazy(() => import('@/views/instance/RemoteInstanceView.js').then((m) => ({ default: m.RemoteInstanceView })));
const RoleDetailView = lazy(() => import('@/views/instance/CommunityViews.js').then((m) => ({ default: m.RoleDetailView })));
const InviteView = lazy(() => import('@/views/instance/CommunityViews.js').then((m) => ({ default: m.InviteView })));
const AdsView = lazy(() => import('@/views/instance/CommunityViews.js').then((m) => ({ default: m.AdsView })));
const AchievementsView = lazy(() => import('@/views/instance/CommunityCatalogViews.js').then((m) => ({ default: m.AchievementsView })));
const CustomEmojisManagerView = lazy(() => import('@/views/instance/CommunityCatalogViews.js').then((m) => ({ default: m.CustomEmojisManagerView })));
const AvatarDecorationsView = lazy(() => import('@/views/instance/CommunityCatalogViews.js').then((m) => ({ default: m.AvatarDecorationsView })));
const NotFoundView = lazy(() => import('@/views/instance/CommunityViews.js').then((m) => ({ default: m.NotFoundView })));

const QrView = lazy(() => import('@/views/tools/QrView.js').then((m) => ({ default: m.QrView })));
const ThemeEditorView = lazy(() => import('@/views/tools/DevToolsViews.js').then((m) => ({ default: m.ThemeEditorView })));
const MfmPreviewView = lazy(() => import('@/views/tools/DevToolsViews.js').then((m) => ({ default: m.MfmPreviewView })));
const RegistryView = lazy(() => import('@/views/tools/DevToolsViews.js').then((m) => ({ default: m.RegistryView })));
const ApiConsoleView = lazy(() => import('@/views/tools/DevToolsExtraViews.js').then((m) => ({ default: m.ApiConsoleView })));
const ScratchpadView = lazy(() => import('@/views/tools/DevToolsExtraViews.js').then((m) => ({ default: m.ScratchpadView })));
const DebugView = lazy(() => import('@/views/tools/DevToolsExtraViews.js').then((m) => ({ default: m.DebugView })));
const GamesHubView = lazy(() => import('@/views/tools/GamesHubView.js').then((m) => ({ default: m.GamesHubView })));
const ClickerView = lazy(() => import('@/views/tools/GamesHubView.js').then((m) => ({ default: m.ClickerView })));
const ReversiView = lazy(() => import('@/views/tools/ReversiView.js').then((m) => ({ default: m.ReversiView })));
const BubbleGameView = lazy(() => import('@/views/tools/BubbleGameView.js').then((m) => ({ default: m.BubbleGameView })));
const AdminView = lazy(() => import('@/views/admin/AdminView.js').then((m) => ({ default: m.AdminView })));

export const RouteContent = memo(({ route }: { route: PakkiRouteMatch }) => {
	switch (route.name) {
		case 'timeline': return <WelcomeView />;
		case 'signin': return <SigninView key={route.mode} mode={route.mode} />;
		case 'signup': return <SignupView key={route.inviteCode ?? 'default'} inviteCode={route.inviteCode} />;
		case 'signupComplete': return <SignupCompleteView key={route.code ?? 'default'} code={route.code} />;
		case 'verifyEmail': return <VerifyEmailView key={route.code ?? 'default'} code={route.code} />;
		case 'resetPassword': return <ResetPasswordView key={route.token ?? 'default'} token={route.token} />;
		case 'oauthAuthorize': return <OAuthAuthorizeView />;
		case 'miauth': return <MiAuthView key={route.session ?? 'default'} session={route.session} />;
		case 'legacyAuth': return <LegacyAuthView key={route.token ?? 'default'} token={route.token} />;
		case 'share': return <ShareView />;
		case 'lookup': return <LookupView key={route.uri ?? 'default'} uri={route.uri} />;
		case 'installExtensions': return <InstallExtensionsView />;
		case 'explore': return <ExploreView initialTab={route.tab} />;
		case 'note': return <NoteDetailView key={`${route.noteId}:${route.tab ?? ''}`} noteId={route.noteId} initialTab={route.tab} />;
		case 'profile': return <ProfileView key={`${route.acct}:${route.tab ?? ''}`} acct={route.acct} initialTab={route.tab} />;
		case 'notifications': return <NotificationsView />;
		case 'chat':
			return route.kind === 'home'
				? <ChatView />
				: <ChatRoomView key={`${route.kind}:${route.target ?? ''}`} kind={route.kind} target={route.target} />;
		case 'pages':
			return <PagesView key={`${route.acct ?? ''}:${route.pageName ?? ''}`} acct={route.acct} pageName={route.pageName} />;
		case 'pageEditor':
			return <PageEditorView key={route.pageId ?? 'new'} pageId={route.pageId} />;
		case 'channels':
			return <ChannelsView key={`${route.mode}:${route.channelId ?? ''}`} mode={route.mode} channelId={route.channelId} />;
		case 'gallery':
			return <GalleryView key={`${route.mode}:${route.postId ?? ''}`} mode={route.mode} postId={route.postId} />;
		case 'play':
			return <PlayView key={`${route.mode}:${route.flashId ?? ''}`} mode={route.mode} flashId={route.flashId} />;
		case 'settings': return <SettingsView section={route.section} />;
		case 'search': return <SearchView initialQuery={route.query} />;
		case 'tag': return <TagView key={`${route.isUserTag ? 'u' : 'n'}:${route.tag}`} tag={route.tag} isUserTag={route.isUserTag} />;
		case 'lists': return <ListsView key={route.listId ?? 'index'} listId={route.listId} />;
		case 'antennas': return <AntennasView key={route.antennaId ?? 'index'} antennaId={route.antennaId} />;
		case 'clips': return <ClipsView key={route.clipId ?? 'index'} clipId={route.clipId} />;
		case 'favorites': return <FavoritesView />;
		case 'followRequests': return <FollowRequestsView />;
		case 'drive':
			return <DriveExplorerView key={`${route.folderId ?? ''}:${route.fileId ?? ''}`} folderId={route.folderId} fileId={route.fileId} />;
		case 'announcements': return <AnnouncementsView key={route.announcementId ?? 'index'} announcementId={route.announcementId} />;
		case 'about': return <AboutView key={route.tab} initialTab={route.tab} />;
		case 'remoteInstance': return <RemoteInstanceView key={route.host} host={route.host} />;
		case 'roleDetail': return <RoleDetailView key={route.roleId} roleId={route.roleId} />;
		case 'invite': return <InviteView />;
		case 'ads': return <AdsView />;
		case 'achievements': return <AchievementsView />;
		case 'customEmojisManager': return <CustomEmojisManagerView />;
		case 'avatarDecorations': return <AvatarDecorationsView />;
		case 'qr': return <QrView initialText={route.initialText} />;
		case 'themeEditor': return <ThemeEditorView />;
		case 'preview': return <MfmPreviewView />;
		case 'registry': return <RegistryView />;
		case 'apiConsole': return <ApiConsoleView />;
		case 'scratchpad': return <ScratchpadView />;
		case 'debug': return <DebugView />;
		case 'games': return <GamesHubView />;
		case 'clicker': return <ClickerView />;
		case 'reversi': return <ReversiView key={route.gameId ?? 'lobby'} gameId={route.gameId} />;
		case 'bubbleGame': return <BubbleGameView />;
		case 'admin': return <AdminView section={route.section} />;
		case 'notFound': return <NotFoundView path={route.fullPath} />;
	}
});
