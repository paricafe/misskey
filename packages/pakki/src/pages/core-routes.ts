/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { subscribePakkiTimelineCacheInvalidation } from '../core/entity-store.js';
import { registerPakkiReactRoute } from '../core/route-registry.js';
import { Fragment, h } from '../shell/h.js';
import { parsePakkiChatRoute } from './chat/pakki-chat-route.js';
import { PakkiAnnouncementsPage } from './discovery/PakkiAnnouncementsPage.js';
import { PakkiExplorePage } from './discovery/PakkiExplorePage.js';
import { PakkiSearchPage } from './discovery/PakkiSearchPage.js';
import { PakkiNotePage } from './note/PakkiNotePage.js';
import { PakkiNotificationsPage } from './notifications/PakkiNotificationsPage.js';
import { lazyNamedExport } from './shared/lazy-route.js';
import { decodePathSegment } from './shared/route-url.js';
import { PakkiTimelinePage } from './timeline/PakkiTimelinePage.js';
import { PakkiUserPage } from './user/PakkiUserPage.js';
import type { PakkiBridgeActions, PakkiUserSummary } from '../core/types.js';
import type { TimelineReturn } from './timeline/PakkiTimelinePage.js';
import type { PakkiUserProfileReturn } from './user/PakkiUserPage.js';

const PakkiTagPage = lazyNamedExport(() => import('./discovery/PakkiTagPage.js'), 'PakkiTagPage');
const PakkiUserFollowPage = lazyNamedExport(() => import('./user/PakkiUserFollowPage.js'), 'PakkiUserFollowPage');
const PakkiChatListPage = lazyNamedExport(() => import('./chat/PakkiChatListPage.js'), 'PakkiChatListPage');
const PakkiChatRoomPage = lazyNamedExport(() => import('./chat/PakkiChatRoomPage.js'), 'PakkiChatRoomPage');

type SettingsRouteModule = typeof import('./settings/index.js');
type SettingsSubpageProbe = (() => null) & {
	preload: () => Promise<unknown>;
	isLoaded: () => boolean;
};

let resolvedSettingsModule: SettingsRouteModule | null = null;
let inFlightSettingsModule: Promise<SettingsRouteModule> | null = null;
const loadSettingsRouteModule = (): Promise<SettingsRouteModule> => (
	inFlightSettingsModule ??= import('./settings/index.js').then((mod) => {
		resolvedSettingsModule = mod;
		return mod;
	}).catch((err) => {
		inFlightSettingsModule = null;
		throw err;
	})
);
const PakkiSettingsRouteHost = lazyNamedExport(loadSettingsRouteModule, 'PakkiSettingsRouteHost');
const settingsSubpageProbes = new Map<string, SettingsSubpageProbe>();

function getSettingsSubpageProbe(subpath: string): SettingsSubpageProbe {
	const key = subpath.replace(/^\/+|\/+$/g, '');
	const existing = settingsSubpageProbes.get(key);
	if (existing) return existing;
	const probe: SettingsSubpageProbe = Object.assign(() => null, {
		preload: () => loadSettingsRouteModule().then((mod) => mod.preloadPakkiSettingsSubpage(key)),
		isLoaded: () => Boolean(PakkiSettingsRouteHost.isLoaded?.())
			&& resolvedSettingsModule !== null
			&& resolvedSettingsModule.isPakkiSettingsSubpageLoaded(key),
	});
	if (settingsSubpageProbes.size >= 32) {
		const oldest = settingsSubpageProbes.keys().next().value;
		if (oldest !== undefined) settingsSubpageProbes.delete(oldest);
	}
	settingsSubpageProbes.set(key, probe);
	return probe;
}

export type PakkiBatch3RouteOptions = {
	isSignedIn?: () => boolean;
	getChatAvailability?: () => PakkiUserSummary['chatAvailability'];
	onNavigate?: (path: string) => void;
};

export function registerPakkiBatch3Routes(options: PakkiBatch3RouteOptions = {}): () => void {
	const isSignedIn = options.isSignedIn ?? (() => true);
	const getChatAvailability = options.getChatAvailability ?? (() => 'available');
	const { onNavigate } = options;
	const savedFeeds = new Map<string, TimelineReturn>();
	const unsubscribeTimelineCache = subscribePakkiTimelineCacheInvalidation(() => {
		savedFeeds.clear();
	});

	const disposers = [
		registerPakkiReactRoute({
			id: 'pakki-batch3-home-timeline',
			sharedMotion: true,
			match: (normalizedPath) => (isSignedIn() && normalizedPath === '/' ? {} : null),
			render: (_params, context) => h(PakkiTimelinePage, { routeContext: context, savedFeeds }),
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
			render: (_params, context) => h(PakkiTimelinePage, { routeContext: context, savedFeeds }),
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
		unsubscribeTimelineCache();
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
	const savedProfiles = new Map<string, PakkiUserProfileReturn>();
	const unsubscribeTimelineCache = subscribePakkiTimelineCacheInvalidation(() => {
		savedProfiles.clear();
	});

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
				acct: params.acct,
				page: params.page,
				savedProfiles,
			}),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch4-settings-root',
			match: (normalizedPath) => (
				isSignedIn() && (normalizedPath === '/settings' || normalizedPath === '/settings/')
					? {}
					: null
			),
			render: () => h(Fragment, null,
				h(PakkiSettingsRouteHost, {
					subpath: '',
					onNavigate,
				}),
				h(getSettingsSubpageProbe('')),
			),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch4-settings-child',
			match: (normalizedPath) => {
				if (!isSignedIn() || !normalizedPath.startsWith('/settings/')) return null;
				const subpath = normalizedPath.slice('/settings/'.length).replace(/\/+$/, '');
				if (!subpath) return null;
				return { subpath };
			},
			render: (params) => h(Fragment, null,
				h(PakkiSettingsRouteHost, {
					subpath: params.subpath,
					onNavigate,
				}),
				h(getSettingsSubpageProbe(params.subpath)),
			),
		}),
	];

	return () => {
		unsubscribeTimelineCache();
		savedProfiles.clear();
		for (const dispose of disposers) {
			dispose();
		}
	};
}
