/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useRef } from 'react';
import { registerPakkiReactRoute } from '../core/route-registry.js';
import { h } from '../shell/h.js';
import { parsePakkiChatRoute } from './chat/pakki-chat-types.js';
import { PakkiNotePage } from './note/PakkiNotePage.js';
import { lazyNamedExport } from './shared/lazy-route.js';
import { decodePathSegment } from './shared/route-url.js';
import { PakkiTimelinePage } from './timeline/PakkiTimelinePage.js';
import type { PakkiReactRouteRenderContext } from '../core/route-registry.js';
import type { PakkiBridgeActions, PakkiUserSummary } from '../core/types.js';
import type { TimelineReturn } from './timeline/PakkiTimelinePage.js';

const PakkiAnnouncementsPage = lazyNamedExport(() => import('./discovery/PakkiAnnouncementsPage.js'), 'PakkiAnnouncementsPage');
const PakkiExplorePage = lazyNamedExport(() => import('./discovery/PakkiExplorePage.js'), 'PakkiExplorePage');
const PakkiSearchPage = lazyNamedExport(() => import('./discovery/PakkiSearchPage.js'), 'PakkiSearchPage');
const PakkiTagPage = lazyNamedExport(() => import('./discovery/PakkiTagPage.js'), 'PakkiTagPage');
const PakkiNotificationsPage = lazyNamedExport(() => import('./notifications/PakkiNotificationsPage.js'), 'PakkiNotificationsPage');
const PakkiUserFollowPage = lazyNamedExport(() => import('./user/PakkiUserFollowPage.js'), 'PakkiUserFollowPage');
const PakkiUserPage = lazyNamedExport(() => import('./user/PakkiUserPage.js'), 'PakkiUserPage');
const PakkiChatListPage = lazyNamedExport(() => import('./chat/PakkiChatListPage.js'), 'PakkiChatListPage');
const PakkiChatRoomPage = lazyNamedExport(() => import('./chat/PakkiChatRoomPage.js'), 'PakkiChatRoomPage');
const PakkiSettingsRouteHost = lazyNamedExport(() => import('./settings/index.js'), 'PakkiSettingsRouteHost');

export type PakkiBatch3RouteOptions = {
	isSignedIn?: () => boolean;
	getChatAvailability?: () => PakkiUserSummary['chatAvailability'];
	onNavigate?: (path: string) => void;
};

// Keep just the last feed's data across note routes, never its DOM or live subscriptions.
function TimelineOrNote({ context, noteId, initialTab, savedFeeds }: {
	context: PakkiReactRouteRenderContext;
	noteId?: string;
	initialTab?: string;
	savedFeeds: Map<string, TimelineReturn>;
}) {
	const feed = useRef<TimelineReturn | null>(null);
	return noteId
		? h(PakkiNotePage, { key: noteId, noteId, initialTab })
		: h(PakkiTimelinePage, { routeContext: context, returnRef: feed, savedFeeds });
}

export function registerPakkiBatch3Routes(options: PakkiBatch3RouteOptions = {}): () => void {
	const isSignedIn = options.isSignedIn ?? (() => true);
	const getChatAvailability = options.getChatAvailability ?? (() => 'available');
	const { onNavigate } = options;
	const savedFeeds = new Map<string, TimelineReturn>();

	const disposers = [
		registerPakkiReactRoute({
			id: 'pakki-batch3-home-timeline',
			sharedMotion: true,
			match: (normalizedPath) => (isSignedIn() && normalizedPath === '/' ? {} : null),
			render: (_params, context) => h(TimelineOrNote, { context, savedFeeds }),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch3-timeline',
			sharedMotion: true,
			match: (normalizedPath) => {
				if (normalizedPath === '/timeline') return {};
				if (/^\/timeline\/(?:list|antenna|channel)\/[^/]+$/.test(normalizedPath)) {
					return {};
				}
				return null;
			},
			render: (_params, context) => h(TimelineOrNote, { context, savedFeeds }),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch3-note',
			sharedMotion: true,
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
			render: (params, context) => h(TimelineOrNote, {
				context,
				noteId: params.noteId,
				initialTab: params.initialTab,
				savedFeeds,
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
		savedFeeds.clear();
		for (const dispose of disposers) {
			dispose();
		}
	};
}

export type PakkiBatch4RouteOptions = {
	isSignedIn?: () => boolean;
	onNavigate?: PakkiBridgeActions['navigate'];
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
			sharedMotion: true,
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
