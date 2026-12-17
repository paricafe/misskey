/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { registerPakkiReactRoute } from '../core/route-registry.js';
import { h } from '../shell/h.js';
import { registerPakkiAuthRoutes } from './auth/auth-routes.js';
import { lazyNamedExport } from './shared/lazy-route.js';
import { decodePathSegment } from './shared/route-url.js';
import { PakkiNotFoundPage } from './tools/PakkiNotFoundPage.js';
import type { PakkiChannelSearchType } from './community/channels/PakkiChannelsPage.js';
import type { PakkiFollowRequestsTab } from './my/PakkiFollowRequestsPage.js';

const PakkiAntennaEditorPage = lazyNamedExport(() => import('./my/PakkiAntennaEditorPage.js'), 'PakkiAntennaEditorPage');
const PakkiClipPage = lazyNamedExport(() => import('./my/PakkiClipPage.js'), 'PakkiClipPage');
const PakkiDriveFilePage = lazyNamedExport(() => import('./my/PakkiDriveFilePage.js'), 'PakkiDriveFilePage');
const PakkiDrivePage = lazyNamedExport(() => import('./my/PakkiDrivePage.js'), 'PakkiDrivePage');
const PakkiFavoritesPage = lazyNamedExport(() => import('./my/PakkiFavoritesPage.js'), 'PakkiFavoritesPage');
const PakkiFollowRequestsPage = lazyNamedExport(() => import('./my/PakkiFollowRequestsPage.js'), 'PakkiFollowRequestsPage');
const PakkiMyAntennasPage = lazyNamedExport(() => import('./my/PakkiMyAntennasPage.js'), 'PakkiMyAntennasPage');
const PakkiMyClipsPage = lazyNamedExport(() => import('./my/PakkiMyClipsPage.js'), 'PakkiMyClipsPage');
const PakkiMyListPage = lazyNamedExport(() => import('./my/PakkiMyListPage.js'), 'PakkiMyListPage');
const PakkiMyListsPage = lazyNamedExport(() => import('./my/PakkiMyListsPage.js'), 'PakkiMyListsPage');
const PakkiPublicListPage = lazyNamedExport(() => import('./my/PakkiPublicListPage.js'), 'PakkiPublicListPage');

const PakkiAboutMisskeyPage = lazyNamedExport(() => import('./community/about/PakkiAboutMisskeyPage.js'), 'PakkiAboutMisskeyPage');
const PakkiAboutPage = lazyNamedExport(() => import('./community/about/PakkiAboutPage.js'), 'PakkiAboutPage');
const PakkiAdsPage = lazyNamedExport(() => import('./community/server/PakkiAdsPage.js'), 'PakkiAdsPage');
const PakkiChannelEditorPage = lazyNamedExport(() => import('./community/channels/PakkiChannelEditorPage.js'), 'PakkiChannelEditorPage');
const PakkiChannelPage = lazyNamedExport(() => import('./community/channels/PakkiChannelPage.js'), 'PakkiChannelPage');
const PakkiChannelsPage = lazyNamedExport(() => import('./community/channels/PakkiChannelsPage.js'), 'PakkiChannelsPage');
const PakkiContactPage = lazyNamedExport(() => import('./community/server/PakkiContactPage.js'), 'PakkiContactPage');
const PakkiInstanceInfoPage = lazyNamedExport(() => import('./community/server/PakkiInstanceInfoPage.js'), 'PakkiInstanceInfoPage');
const PakkiInvitePage = lazyNamedExport(() => import('./community/server/PakkiInvitePage.js'), 'PakkiInvitePage');
const PakkiRolePage = lazyNamedExport(() => import('./community/roles/PakkiRolePage.js'), 'PakkiRolePage');
const PakkiUserTagPage = lazyNamedExport(() => import('./community/roles/PakkiUserTagPage.js'), 'PakkiUserTagPage');

const PakkiApiConsolePage = lazyNamedExport(() => import('./tools/PakkiApiConsolePage.js'), 'PakkiApiConsolePage');
const PakkiAuthorizeFollowPage = lazyNamedExport(() => import('./tools/PakkiAuthorizeFollowPage.js'), 'PakkiAuthorizeFollowPage');
const PakkiLookupPage = lazyNamedExport(() => import('./tools/PakkiLookupPage.js'), 'PakkiLookupPage');
const PakkiQrPage = lazyNamedExport(() => import('./tools/PakkiQrPage.js'), 'PakkiQrPage');
const PakkiRegistryKeysPage = lazyNamedExport(() => import('./tools/PakkiRegistryPages.js'), 'PakkiRegistryKeysPage');
const PakkiRegistryPage = lazyNamedExport(() => import('./tools/PakkiRegistryPages.js'), 'PakkiRegistryPage');
const PakkiRegistryValuePage = lazyNamedExport(() => import('./tools/PakkiRegistryPages.js'), 'PakkiRegistryValuePage');

export type PakkiBatch5RouteOptions = {
	isSignedIn?: () => boolean;
	onNavigate?: (path: string) => void;
};

function matchesExactOrSlash(normalizedPath: string, target: string): boolean {
	return normalizedPath === target || normalizedPath === `${target}/`;
}

export function registerPakkiBatch5Routes(options: PakkiBatch5RouteOptions = {}): () => void {
	const isSignedIn = options.isSignedIn ?? (() => true);
	const { onNavigate } = options;

	const disposers = [
		// 5.1 Personal Assets & Feeds (specific before parent routes)
		registerPakkiReactRoute({
			id: 'pakki-batch5-my-favorites',
			match: (normalizedPath) => (isSignedIn() && matchesExactOrSlash(normalizedPath, '/my/favorites') ? {} : null),
			render: () => h(PakkiFavoritesPage),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-my-drive-file',
			match: (normalizedPath) => {
				if (!isSignedIn()) return null;
				const matched = normalizedPath.match(/^\/my\/drive\/file\/([^/]+)\/?$/);
				return matched?.[1] ? { fileId: decodePathSegment(matched[1]) } : null;
			},
			render: (params, context) => h(PakkiDriveFilePage, {
				key: params.fileId,
				fileId: params.fileId,
				initialTab: context.query.get('tab') === 'notes' || context.hash === 'notes' ? 'notes' : 'info',
			}),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-my-drive-folder',
			match: (normalizedPath) => {
				if (!isSignedIn()) return null;
				const matched = normalizedPath.match(/^\/my\/drive\/folder\/([^/]+)\/?$/);
				return matched?.[1] ? { folder: decodePathSegment(matched[1]) } : null;
			},
			render: (params) => h(PakkiDrivePage, {
				key: params.folder,
				initialFolderId: params.folder,
			}),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-my-drive',
			match: (normalizedPath) => (isSignedIn() && matchesExactOrSlash(normalizedPath, '/my/drive') ? {} : null),
			render: () => h(PakkiDrivePage, { key: 'root' }),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-my-follow-requests',
			match: (normalizedPath) => (isSignedIn() && matchesExactOrSlash(normalizedPath, '/my/follow-requests') ? {} : null),
			render: (_params, context) => h(PakkiFollowRequestsPage, {
				initialTab: (context.query.get('tab') ?? (context.hash || undefined)) as PakkiFollowRequestsTab | 'list' | undefined,
			}),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-my-list-detail',
			match: (normalizedPath) => {
				if (!isSignedIn()) return null;
				const matched = normalizedPath.match(/^\/my\/lists\/([^/]+)\/?$/);
				return matched?.[1] ? { listId: decodePathSegment(matched[1]) } : null;
			},
			render: (params) => h(PakkiMyListPage, {
				key: params.listId,
				listId: params.listId,
			}),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-my-lists',
			match: (normalizedPath) => (isSignedIn() && matchesExactOrSlash(normalizedPath, '/my/lists') ? {} : null),
			render: () => h(PakkiMyListsPage),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-public-list',
			match: (normalizedPath) => {
				const matched = normalizedPath.match(/^\/list\/([^/]+)\/?$/);
				return matched?.[1] ? { listId: decodePathSegment(matched[1]) } : null;
			},
			render: (params) => h(PakkiPublicListPage, {
				key: params.listId,
				listId: params.listId,
			}),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-my-clips',
			match: (normalizedPath) => (isSignedIn() && matchesExactOrSlash(normalizedPath, '/my/clips') ? {} : null),
			render: (_params, context) => h(PakkiMyClipsPage, {
				initialTab: context.query.get('tab') === 'favorites' || context.hash === 'favorites' ? 'favorites' : 'my',
			}),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-clip-detail',
			match: (normalizedPath) => {
				const matched = normalizedPath.match(/^\/clips\/([^/]+)\/?$/);
				return matched?.[1] ? { clipId: decodePathSegment(matched[1]) } : null;
			},
			render: (params) => h(PakkiClipPage, {
				key: params.clipId,
				clipId: params.clipId,
			}),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-my-antenna-create',
			match: (normalizedPath) => (isSignedIn() && matchesExactOrSlash(normalizedPath, '/my/antennas/create') ? {} : null),
			render: () => h(PakkiAntennaEditorPage, { key: 'create' }),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-my-antenna-detail',
			match: (normalizedPath) => {
				if (!isSignedIn()) return null;
				const matched = normalizedPath.match(/^\/my\/antennas\/([^/]+)\/?$/);
				if (!matched?.[1] || matched[1] === 'create') return null;
				return { antennaId: decodePathSegment(matched[1]) };
			},
			render: (params) => h(PakkiAntennaEditorPage, {
				key: params.antennaId,
				antennaId: params.antennaId,
			}),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-my-antennas',
			match: (normalizedPath) => (isSignedIn() && matchesExactOrSlash(normalizedPath, '/my/antennas') ? {} : null),
			render: () => h(PakkiMyAntennasPage),
		}),

		// 5.2 Community, Channels & Instance Info
		registerPakkiReactRoute({
			id: 'pakki-batch5-channel-new',
			match: (normalizedPath) => (isSignedIn() && matchesExactOrSlash(normalizedPath, '/channels/new') ? {} : null),
			render: () => h(PakkiChannelEditorPage, { key: 'new' }),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-channel-edit',
			match: (normalizedPath) => {
				if (!isSignedIn()) return null;
				const matched = normalizedPath.match(/^\/channels\/([^/]+)\/edit\/?$/);
				return matched?.[1] ? { channelId: decodePathSegment(matched[1]) } : null;
			},
			render: (params) => h(PakkiChannelEditorPage, {
				key: `edit:${params.channelId}`,
				channelId: params.channelId,
			}),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-channel-detail',
			match: (normalizedPath) => {
				const matched = normalizedPath.match(/^\/channels\/([^/]+)\/?$/);
				if (!matched?.[1] || matched[1] === 'new') return null;
				return { channelId: decodePathSegment(matched[1]) };
			},
			render: (params, context) => h(PakkiChannelPage, {
				key: params.channelId,
				channelId: params.channelId,
				initialTab: context.query.get('tab') ?? (context.hash || undefined),
			}),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-channels',
			match: (normalizedPath) => (matchesExactOrSlash(normalizedPath, '/channels') ? {} : null),
			render: (_params, context) => {
				const rawType = context.query.get('type');
				const searchType: PakkiChannelSearchType | undefined = (rawType === 'nameAndDescription' || rawType === 'nameOnly')
					? rawType
					: undefined;
				return h(PakkiChannelsPage, {
					query: context.query.get('query') ?? undefined,
					searchType,
					initialTab: context.query.get('tab') ?? (context.hash || undefined),
				});
			},
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-role',
			match: (normalizedPath) => {
				const matched = normalizedPath.match(/^\/roles\/([^/]+)\/?$/);
				return matched?.[1] ? { roleId: decodePathSegment(matched[1]) } : null;
			},
			render: (params, context) => h(PakkiRolePage, {
				key: params.roleId,
				roleId: params.roleId,
				initialTab: context.query.get('tab') ?? (context.hash || undefined),
			}),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-user-tag',
			match: (normalizedPath) => {
				const matched = normalizedPath.match(/^\/user-tags\/([^/]+)\/?$/);
				return matched?.[1] ? { tag: decodePathSegment(matched[1]) } : null;
			},
			render: (params) => h(PakkiUserTagPage, {
				key: params.tag,
				tag: params.tag,
			}),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-about',
			match: (normalizedPath) => (matchesExactOrSlash(normalizedPath, '/about') ? {} : null),
			render: (_params, context) => h(PakkiAboutPage, {
				initialTab: context.query.get('tab') ?? (context.hash || undefined),
			}),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-about-misskey',
			match: (normalizedPath) => (matchesExactOrSlash(normalizedPath, '/about-misskey') ? {} : null),
			render: () => h(PakkiAboutMisskeyPage),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-contact',
			match: (normalizedPath) => (matchesExactOrSlash(normalizedPath, '/contact') ? {} : null),
			render: () => h(PakkiContactPage),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-instance-info',
			match: (normalizedPath) => {
				const matched = normalizedPath.match(/^\/instance-info\/([^/]+)\/?$/);
				return matched?.[1] ? { host: decodePathSegment(matched[1]) } : null;
			},
			render: (params, context) => h(PakkiInstanceInfoPage, {
				key: params.host,
				host: params.host,
				initialTab: context.query.get('tab') ?? (context.hash || undefined),
			}),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-invite',
			match: (normalizedPath) => (matchesExactOrSlash(normalizedPath, '/invite') ? {} : null),
			render: () => h(PakkiInvitePage),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-ads',
			match: (normalizedPath) => (matchesExactOrSlash(normalizedPath, '/ads') ? {} : null),
			render: () => h(PakkiAdsPage),
		}),

		// 5.4 Utilities & Tools
		registerPakkiReactRoute({
			id: 'pakki-batch5-authorize-follow',
			chromeless: true,
			match: (normalizedPath) => (
				matchesExactOrSlash(normalizedPath, '/authorize-follow')
				|| matchesExactOrSlash(normalizedPath, '/authorize_interaction')
					? {}
					: null
			),
			render: (_params, context) => h(PakkiAuthorizeFollowPage, {
				query: context.query,
				onNavigate,
			}),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-lookup',
			match: (normalizedPath) => (matchesExactOrSlash(normalizedPath, '/lookup') ? {} : null),
			render: (_params, context) => h(PakkiLookupPage, {
				query: context.query,
				onNavigate,
			}),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-qr',
			match: (normalizedPath) => (matchesExactOrSlash(normalizedPath, '/qr') ? {} : null),
			render: (_params, context) => {
				const tab = context.query.get('tab') ?? context.hash;
				return h(PakkiQrPage, {
					initialTab: tab === 'read' ? 'read' : 'show',
					onNavigate,
				});
			},
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-api-console',
			wide: true,
			match: (normalizedPath) => (matchesExactOrSlash(normalizedPath, '/api-console') ? {} : null),
			render: () => h(PakkiApiConsolePage),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-registry-keys',
			match: (normalizedPath) => {
				if (!isSignedIn()) return null;
				const matched = normalizedPath.match(/^\/registry\/keys\/([^/]+)(?:\/(.*))?$/);
				if (!matched?.[1]) return null;
				return {
					domain: decodePathSegment(matched[1]),
					path: matched[2] ?? '',
				};
			},
			render: (params) => h(PakkiRegistryKeysPage, {
				key: `${params.domain}:${params.path}`,
				domain: params.domain,
				path: params.path,
				onNavigate,
			}),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-registry-value',
			match: (normalizedPath) => {
				if (!isSignedIn()) return null;
				const matched = normalizedPath.match(/^\/registry\/value\/([^/]+)(?:\/(.*))?$/);
				if (!matched?.[1]) return null;
				return {
					domain: decodePathSegment(matched[1]),
					path: matched[2] ?? '',
				};
			},
			render: (params) => h(PakkiRegistryValuePage, {
				key: `${params.domain}:${params.path}`,
				domain: params.domain,
				path: params.path,
				onNavigate,
			}),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-registry',
			match: (normalizedPath) => (isSignedIn() && matchesExactOrSlash(normalizedPath, '/registry') ? {} : null),
			render: () => h(PakkiRegistryPage, { onNavigate }),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-not-found',
			match: (normalizedPath) => (matchesExactOrSlash(normalizedPath, '/not-found') ? {} : null),
			render: (_params, context) => h(PakkiNotFoundPage, {
				showLoginPopup: context.query.get('showLoginPopup') === '1',
				onNavigate,
			}),
		}),

		// 5.3 Guest Welcome, Auth, OAuth/MiAuth & Share
		registerPakkiAuthRoutes({ isSignedIn }),
	];

	return () => {
		for (const dispose of disposers) {
			dispose();
		}
	};
}
