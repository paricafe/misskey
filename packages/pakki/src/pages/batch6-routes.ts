/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { registerPakkiReactRoute } from '../core/route-registry.js';
import { h } from '../shell/h.js';
import { lazyNamedExport } from './shared/lazy-route.js';
import { decodePathSegment } from './shared/route-url.js';

const loadAchievementsPages = () => import('./achievements/index.js');
const loadCreativePages = () => import('./creative/index.js');
const loadGalleryPages = () => import('./gallery/index.js');
const loadGamesPages = () => import('./games/index.js');
const loadPagesModule = () => import('./pages/index.js');
const loadPlayPages = () => import('./play/index.js');

const PakkiAchievementsPage = lazyNamedExport(loadAchievementsPages, 'PakkiAchievementsPage');

const PakkiDebugPage = lazyNamedExport(loadCreativePages, 'PakkiDebugPage');
const PakkiInstallExtensionsPage = lazyNamedExport(loadCreativePages, 'PakkiInstallExtensionsPage');
const PakkiInstallExtensionsRedirect = lazyNamedExport(loadCreativePages, 'PakkiInstallExtensionsRedirect');
const PakkiPreviewPage = lazyNamedExport(loadCreativePages, 'PakkiPreviewPage');
const PakkiRedirectTestPage = lazyNamedExport(loadCreativePages, 'PakkiRedirectTestPage');
const PakkiScratchpadPage = lazyNamedExport(loadCreativePages, 'PakkiScratchpadPage');
const PakkiThemeEditorPage = lazyNamedExport(loadCreativePages, 'PakkiThemeEditorPage');

const PakkiGalleryEditPage = lazyNamedExport(loadGalleryPages, 'PakkiGalleryEditPage');
const PakkiGalleryIndexPage = lazyNamedExport(loadGalleryPages, 'PakkiGalleryIndexPage');
const PakkiGalleryPostPage = lazyNamedExport(loadGalleryPages, 'PakkiGalleryPostPage');

const PakkiBubbleGamePage = lazyNamedExport(loadGamesPages, 'PakkiBubbleGamePage');
const PakkiClickerPage = lazyNamedExport(loadGamesPages, 'PakkiClickerPage');
const PakkiGamesIndexPage = lazyNamedExport(loadGamesPages, 'PakkiGamesIndexPage');
const PakkiPariDashPage = lazyNamedExport(loadGamesPages, 'PakkiPariDashPage');
const PakkiReversiGamePage = lazyNamedExport(loadGamesPages, 'PakkiReversiGamePage');
const PakkiReversiIndexPage = lazyNamedExport(loadGamesPages, 'PakkiReversiIndexPage');

const PakkiPageEditorPage = lazyNamedExport(loadPagesModule, 'PakkiPageEditorPage');
const PakkiPageViewPage = lazyNamedExport(loadPagesModule, 'PakkiPageViewPage');
const PakkiPagesIndexPage = lazyNamedExport(loadPagesModule, 'PakkiPagesIndexPage');

const PakkiPlayEditPage = lazyNamedExport(loadPlayPages, 'PakkiPlayEditPage');
const PakkiPlayIndexPage = lazyNamedExport(loadPlayPages, 'PakkiPlayIndexPage');
const PakkiPlayViewPage = lazyNamedExport(loadPlayPages, 'PakkiPlayViewPage');

export type PakkiBatch6RouteOptions = {
	isSignedIn?: () => boolean;
	onNavigate?: (path: string) => void;
};

function matchesExactOrSlash(normalizedPath: string, target: string): boolean {
	return normalizedPath === target || normalizedPath === `${target}/`;
}

function decodeMultiSegment(raw: string): string {
	const cleaned = raw.replace(/\/+$/, '');
	try {
		return decodeURIComponent(cleaned);
	} catch {
		return cleaned;
	}
}

export function registerPakkiBatch6Routes(options: PakkiBatch6RouteOptions = {}): () => void {
	const isSignedIn = options.isSignedIn ?? (() => true);

	const disposers = [
		// Gallery (static before :postId)
		registerPakkiReactRoute({
			id: 'pakki-batch6-gallery-new',
			match: (normalizedPath) => (isSignedIn() && matchesExactOrSlash(normalizedPath, '/gallery/new') ? {} : null),
			render: () => h(PakkiGalleryEditPage, {}),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch6-gallery-edit',
			match: (normalizedPath) => {
				if (!isSignedIn()) return null;
				const m = normalizedPath.match(/^\/gallery\/([^/]+)\/edit\/?$/);
				if (!m?.[1]) return null;
				return { postId: decodePathSegment(m[1]) };
			},
			render: (params) => h(PakkiGalleryEditPage, { key: params.postId, postId: params.postId }),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch6-gallery-post',
			match: (normalizedPath) => {
				const m = normalizedPath.match(/^\/gallery\/([^/]+)\/?$/);
				if (!m?.[1] || m[1] === 'new') return null;
				return { postId: decodePathSegment(m[1]) };
			},
			render: (params) => h(PakkiGalleryPostPage, { key: params.postId, postId: params.postId }),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch6-gallery-index',
			match: (normalizedPath) => (matchesExactOrSlash(normalizedPath, '/gallery') ? {} : null),
			render: () => h(PakkiGalleryIndexPage),
		}),

		// Achievements
		registerPakkiReactRoute({
			id: 'pakki-batch6-my-achievements',
			match: (normalizedPath) => (isSignedIn() && matchesExactOrSlash(normalizedPath, '/my/achievements') ? {} : null),
			render: () => h(PakkiAchievementsPage),
		}),

		// Pages & Page Editor
		registerPakkiReactRoute({
			id: 'pakki-batch6-page-view',
			match: (normalizedPath) => {
				const m = normalizedPath.match(/^\/@([^/]+)\/pages\/(.+)$/);
				if (!m?.[1] || !m?.[2]) return null;
				const pageName = decodeMultiSegment(m[2]);
				if (!pageName) return null;
				return {
					username: decodePathSegment(m[1]),
					pageName,
				};
			},
			render: (params) => h(PakkiPageViewPage, {
				key: `${params.username}:${params.pageName}`,
				username: params.username,
				pageName: params.pageName,
			}),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch6-pages-new',
			match: (normalizedPath) => (isSignedIn() && matchesExactOrSlash(normalizedPath, '/pages/new') ? {} : null),
			render: () => h(PakkiPageEditorPage, {}),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch6-pages-edit',
			match: (normalizedPath) => {
				if (!isSignedIn()) return null;
				const m = normalizedPath.match(/^\/pages\/edit\/([^/]+)\/?$/);
				if (!m?.[1]) return null;
				return { initPageId: decodePathSegment(m[1]) };
			},
			render: (params) => h(PakkiPageEditorPage, { key: params.initPageId, initPageId: params.initPageId }),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch6-pages-index',
			match: (normalizedPath) => (matchesExactOrSlash(normalizedPath, '/pages') ? {} : null),
			render: () => h(PakkiPagesIndexPage),
		}),

		// Play / Flash (static before :id)
		registerPakkiReactRoute({
			id: 'pakki-batch6-play-new',
			match: (normalizedPath) => (isSignedIn() && matchesExactOrSlash(normalizedPath, '/play/new') ? {} : null),
			render: () => h(PakkiPlayEditPage, {}),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch6-play-edit',
			match: (normalizedPath) => {
				if (!isSignedIn()) return null;
				const m = normalizedPath.match(/^\/play\/([^/]+)\/edit\/?$/);
				if (!m?.[1]) return null;
				return { flashId: decodePathSegment(m[1]) };
			},
			render: (params) => h(PakkiPlayEditPage, { key: params.flashId, flashId: params.flashId }),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch6-play-view',
			match: (normalizedPath) => {
				const m = normalizedPath.match(/^\/play\/([^/]+)\/?$/);
				if (!m?.[1] || m[1] === 'new') return null;
				return { flashId: decodePathSegment(m[1]) };
			},
			render: (params) => h(PakkiPlayViewPage, { key: params.flashId, flashId: params.flashId }),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch6-play-index',
			match: (normalizedPath) => (matchesExactOrSlash(normalizedPath, '/play') ? {} : null),
			render: () => h(PakkiPlayIndexPage),
		}),

		// Creative Tools & Dev Utilities
		registerPakkiReactRoute({
			id: 'pakki-batch6-theme-editor',
			match: (normalizedPath) => (matchesExactOrSlash(normalizedPath, '/theme-editor') ? {} : null),
			render: () => h(PakkiThemeEditorPage),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch6-scratchpad',
			match: (normalizedPath) => (matchesExactOrSlash(normalizedPath, '/scratchpad') ? {} : null),
			render: () => h(PakkiScratchpadPage),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch6-preview',
			match: (normalizedPath) => (matchesExactOrSlash(normalizedPath, '/preview') ? {} : null),
			render: () => h(PakkiPreviewPage),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch6-install-extensions-redirect',
			match: (normalizedPath) => (matchesExactOrSlash(normalizedPath, '/install-extentions') ? {} : null),
			render: (_params, ctx) => h(PakkiInstallExtensionsRedirect, { query: ctx.query }),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch6-install-extensions',
			chromeless: true,
			match: (normalizedPath) => (matchesExactOrSlash(normalizedPath, '/install-extensions') ? {} : null),
			render: (_params, ctx) => h(PakkiInstallExtensionsPage, { key: ctx.query.toString(), query: ctx.query }),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch6-debug',
			match: (normalizedPath) => (matchesExactOrSlash(normalizedPath, '/debug') ? {} : null),
			render: () => h(PakkiDebugPage),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch6-redirect-test',
			match: (normalizedPath) => (isSignedIn() && matchesExactOrSlash(normalizedPath, '/redirect-test') ? {} : null),
			render: () => h(PakkiRedirectTestPage),
		}),

		// Games & Reversi
		registerPakkiReactRoute({
			id: 'pakki-batch6-games-index',
			match: (normalizedPath) => (matchesExactOrSlash(normalizedPath, '/games') ? {} : null),
			render: () => h(PakkiGamesIndexPage),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch6-pari-dash',
			match: (normalizedPath) => (matchesExactOrSlash(normalizedPath, '/pari-dash') ? {} : null),
			render: () => h(PakkiPariDashPage),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch6-clicker',
			match: (normalizedPath) => (isSignedIn() && matchesExactOrSlash(normalizedPath, '/clicker') ? {} : null),
			render: () => h(PakkiClickerPage),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch6-bubble-game',
			match: (normalizedPath) => (isSignedIn() && matchesExactOrSlash(normalizedPath, '/bubble-game') ? {} : null),
			render: () => h(PakkiBubbleGamePage),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch6-reversi-game',
			match: (normalizedPath) => {
				const m = normalizedPath.match(/^\/reversi\/g\/([^/]+)\/?$/);
				if (!m?.[1]) return null;
				return { gameId: decodePathSegment(m[1]) };
			},
			render: (params) => h(PakkiReversiGamePage, { key: params.gameId, gameId: params.gameId }),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch6-reversi-index',
			match: (normalizedPath) => (matchesExactOrSlash(normalizedPath, '/reversi') ? {} : null),
			render: () => h(PakkiReversiIndexPage),
		}),
	];

	return () => {
		for (const dispose of disposers) {
			dispose();
		}
	};
}
