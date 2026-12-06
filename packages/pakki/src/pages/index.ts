/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { registerPakkiReactRoute } from '../core/route-registry.js';
import type { PakkiUserSummary } from '../core/types.js';
import { h } from '../shell/h.js';
import { PakkiChatListPage } from './chat/PakkiChatListPage.js';
import { PakkiChatRoomPage } from './chat/PakkiChatRoomPage.js';
import { parsePakkiChatRoute } from './chat/pakki-chat-types.js';
import { PakkiAnnouncementsPage } from './discovery/PakkiAnnouncementsPage.js';
import { PakkiExplorePage } from './discovery/PakkiExplorePage.js';
import { PakkiSearchPage } from './discovery/PakkiSearchPage.js';
import { PakkiTagPage } from './discovery/PakkiTagPage.js';
import { PakkiNotePage } from './note/PakkiNotePage.js';
import { PakkiNotificationsPage } from './notifications/PakkiNotificationsPage.js';
import { PakkiSettingsRouteHost } from './settings/index.js';
import { decodePathSegment } from './shared/route-url.js';
import { PakkiTimelinePage } from './timeline/PakkiTimelinePage.js';
import { PakkiUserFollowPage, PakkiUserPage } from './user/index.js';

export * from './shared/index.js';
export * from './timeline/index.js';
export * from './note/index.js';
export * from './notifications/index.js';
export * from './chat/index.js';
export * from './discovery/index.js';
export * from './user/index.js';
export * from './settings/index.js';
export * from './my/index.js';
export * from './community/index.js';
export * from './auth/index.js';
export * from './tools/index.js';
export * from './admin/shared/index.js';
export * from './admin/overview/index.js';
export * from './admin/moderation/index.js';
export * from './admin/content/index.js';
export * from './admin/config/index.js';
export * from './gallery/index.js';
export * from './achievements/index.js';
export * from './pages/index.js';
export * from './play/index.js';
export * from './creative/index.js';
export * from './games/index.js';
export { registerPakkiBatch5Routes } from './batch5-routes.js';
export type { PakkiBatch5RouteOptions } from './batch5-routes.js';
export { registerPakkiBatch5BRoutes } from './batch5b-routes.js';
export type { PakkiBatch5BRouteOptions } from './batch5b-routes.js';
export { registerPakkiBatch6Routes } from './batch6-routes.js';
export type { PakkiBatch6RouteOptions } from './batch6-routes.js';

export type PakkiBatch3RouteOptions = {
	isSignedIn?: () => boolean;
	getChatAvailability?: () => PakkiUserSummary['chatAvailability'];
	onNavigate?: (path: string) => void;
};

export function registerPakkiBatch3Routes(options: PakkiBatch3RouteOptions = {}): () => void {
	const isSignedIn = options.isSignedIn ?? (() => true);
	const getChatAvailability = options.getChatAvailability ?? (() => 'available');
	const { onNavigate } = options;

	const disposers = [
		registerPakkiReactRoute({
			id: 'pakki-batch3-home-timeline',
			match: (normalizedPath) => (isSignedIn() && normalizedPath === '/' ? {} : null),
			render: (_params, context) => h(PakkiTimelinePage, { routeContext: context }),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch3-timeline',
			match: (normalizedPath) => {
				if (normalizedPath === '/timeline') return {};
				if (/^\/timeline\/(?:list|antenna|channel)\/[^/]+$/.test(normalizedPath)) {
					return {};
				}
				return null;
			},
			render: (_params, context) => h(PakkiTimelinePage, { routeContext: context }),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch3-note',
			match: (normalizedPath) => {
				const matched = normalizedPath.match(/^\/notes\/([^/]+)(?:\/([^/]+))?$/);
				if (!matched?.[1]) return null;
				const params: Record<string, string> = {
					noteId: decodePathSegment(matched[1]),
				};
				if (matched[2]) {
					params.initialTab = decodePathSegment(matched[2]);
				}
				return params;
			},
			render: (params) => h(PakkiNotePage, {
				key: params.noteId,
				noteId: params.noteId,
				initialTab: params.initialTab,
			}),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch3-notifications',
			match: (normalizedPath) => (isSignedIn() && normalizedPath === '/my/notifications' ? {} : null),
			render: (_params, context) => h(PakkiNotificationsPage, { query: context.query }),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch3-chat-list',
			match: (normalizedPath) => (isSignedIn() && normalizedPath === '/chat' ? {} : null),
			render: () => h(PakkiChatListPage, { onNavigate }),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch3-chat-user',
			match: (normalizedPath) => {
				if (!isSignedIn()) return null;
				const parsed = parsePakkiChatRoute(normalizedPath);
				return parsed?.kind === 'room' && parsed.mode === 'user' ? { userId: parsed.userId } : null;
			},
			render: (params) => h(PakkiChatRoomPage, {
				key: `user:${params.userId}`,
				userId: params.userId,
				onNavigate,
			}),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch3-chat-direct',
			match: (normalizedPath) => {
				if (!isSignedIn()) return null;
				const parsed = parsePakkiChatRoute(normalizedPath);
				return parsed?.kind === 'room' && parsed.mode === 'direct' ? { participants: parsed.participants } : null;
			},
			render: (params) => h(PakkiChatRoomPage, {
				key: `direct:${params.participants}`,
				participants: params.participants,
				onNavigate,
			}),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch3-chat-room',
			match: (normalizedPath) => {
				if (!isSignedIn() || getChatAvailability() === 'unavailable') return null;
				const parsed = parsePakkiChatRoute(normalizedPath);
				return parsed?.kind === 'room' && parsed.mode === 'room' ? { roomId: parsed.roomId } : null;
			},
			render: (params) => h(PakkiChatRoomPage, {
				key: `room:${params.roomId}`,
				roomId: params.roomId,
				onNavigate,
			}),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch3-chat-messages',
			match: (normalizedPath) => {
				if (!isSignedIn() || getChatAvailability() === 'unavailable') return null;
				const parsed = parsePakkiChatRoute(normalizedPath);
				return parsed?.kind === 'room' && parsed.mode === 'messages' ? { messageId: parsed.messageId } : null;
			},
			render: (params) => h(PakkiChatRoomPage, {
				key: `messages:${params.messageId}`,
				messageId: params.messageId,
				onNavigate,
			}),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch3-explore',
			match: (normalizedPath) => (normalizedPath === '/explore' ? {} : null),
			render: (_params, context) => h(PakkiExplorePage, {
				initialTab: context.query.get('tab') ?? (context.hash || undefined),
				tag: context.query.get('tag') ?? undefined,
			}),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch3-search',
			match: (normalizedPath) => (normalizedPath === '/search' ? {} : null),
			render: () => h(PakkiSearchPage, {}),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch3-tag',
			match: (normalizedPath) => {
				const matched = normalizedPath.match(/^\/tags\/([^/]+)$/);
				if (!matched?.[1]) return null;
				return { tag: matched[1] };
			},
			render: (params) => h(PakkiTagPage, { tag: params.tag }),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch3-announcements',
			match: (normalizedPath) => (normalizedPath === '/announcements' ? {} : null),
			render: () => h(PakkiAnnouncementsPage, {}),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch3-announcement-detail',
			match: (normalizedPath) => {
				const matched = normalizedPath.match(/^\/announcements\/([^/]+)$/);
				if (!matched?.[1]) return null;
				return { announcementId: decodePathSegment(matched[1]) };
			},
			render: (params) => h(PakkiAnnouncementsPage, {
				key: params.announcementId,
				announcementId: params.announcementId,
			}),
		}),
	];

	return () => {
		for (const dispose of disposers) {
			dispose();
		}
	};
}

export type PakkiBatch4RouteOptions = {
	isSignedIn?: () => boolean;
	onNavigate?: (path: string) => void;
};

export function registerPakkiBatch4Routes(options: PakkiBatch4RouteOptions = {}): () => void {
	const isSignedIn = options.isSignedIn ?? (() => true);
	const { onNavigate } = options;

	const disposers = [
		registerPakkiReactRoute({
			id: 'pakki-batch4-user-following',
			match: (normalizedPath) => {
				const matched = normalizedPath.match(/^\/@([^/]+)\/following$/);
				if (!matched?.[1]) return null;
				return { acct: decodePathSegment(matched[1]) };
			},
			render: (params) => h(PakkiUserFollowPage, {
				key: `following:${params.acct}`,
				acct: params.acct,
				mode: 'following',
			}),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch4-user-followers',
			match: (normalizedPath) => {
				const matched = normalizedPath.match(/^\/@([^/]+)\/followers$/);
				if (!matched?.[1]) return null;
				return { acct: decodePathSegment(matched[1]) };
			},
			render: (params) => h(PakkiUserFollowPage, {
				key: `followers:${params.acct}`,
				acct: params.acct,
				mode: 'followers',
			}),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch4-user-profile',
			match: (normalizedPath) => {
				const matched = normalizedPath.match(/^\/@([^/]+)(?:\/([^/]+))?$/);
				if (!matched?.[1]) return null;
				const page = matched[2] ? decodePathSegment(matched[2]) : undefined;
				if (page === 'following' || page === 'followers') return null;
				return {
					acct: decodePathSegment(matched[1]),
					...(page != null ? { page } : {}),
				};
			},
			render: (params) => h(PakkiUserPage, {
				key: params.acct,
				acct: params.acct,
				page: params.page,
			}),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch4-settings-root',
			match: (normalizedPath) => (
				isSignedIn() && (normalizedPath === '/settings' || normalizedPath === '/settings/')
					? {}
					: null
			),
			render: () => h(PakkiSettingsRouteHost, {
				subpath: '',
				onNavigate,
			}),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch4-settings-child',
			match: (normalizedPath) => {
				if (!isSignedIn() || !normalizedPath.startsWith('/settings/')) return null;
				const subpath = normalizedPath.slice('/settings/'.length).replace(/\/+$/, '');
				if (!subpath) return null;
				return { subpath };
			},
			render: (params) => h(PakkiSettingsRouteHost, {
				key: params.subpath,
				subpath: params.subpath,
				onNavigate,
			}),
		}),
	];

	return () => {
		for (const dispose of disposers) {
			dispose();
		}
	};
}
