/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useSyncExternalStore } from 'react';
import { safeURIDecode } from '@@/js/url.js';
import { getAccount, getInstance } from '@/core/session.js';
import type { PakkiNavigationMode } from '@/core/types.js';
import type { RouteTransitionDirection } from '@/motion/route-transition.js';

export type PakkiRouteMatch =
	| { name: 'timeline'; fullPath: string }
	| { name: 'signin'; fullPath: string; mode: 'signin' | 'add' }
	| { name: 'signup'; fullPath: string; inviteCode?: string }
	| { name: 'signupComplete'; fullPath: string; code?: string }
	| { name: 'verifyEmail'; fullPath: string; code?: string }
	| { name: 'resetPassword'; fullPath: string; token?: string }
	| { name: 'oauthAuthorize'; fullPath: string }
	| { name: 'miauth'; fullPath: string; session?: string }
	| { name: 'legacyAuth'; fullPath: string; token?: string }
	| { name: 'share'; fullPath: string }
	| { name: 'lookup'; fullPath: string; uri?: string }
	| { name: 'installExtensions'; fullPath: string }
	| { name: 'note'; fullPath: string; noteId: string; tab?: string }
	| { name: 'explore'; fullPath: string; tab?: string }
	| { name: 'search'; fullPath: string; query: string }
	| { name: 'tag'; fullPath: string; tag: string; isUserTag?: boolean }
	| { name: 'notifications'; fullPath: string }
	| { name: 'chat'; fullPath: string; kind: 'home' | 'user' | 'room' | 'direct' | 'message'; target?: string }
	| { name: 'pages'; fullPath: string; acct?: string; pageName?: string }
	| { name: 'pageEditor'; fullPath: string; pageId?: string }
	| { name: 'channels'; fullPath: string; mode: 'hub' | 'new' | 'detail' | 'edit'; channelId?: string }
	| { name: 'gallery'; fullPath: string; mode: 'hub' | 'new' | 'detail' | 'edit'; postId?: string }
	| { name: 'play'; fullPath: string; mode: 'hub' | 'new' | 'detail' | 'edit'; flashId?: string }
	| { name: 'lists'; fullPath: string; listId?: string }
	| { name: 'antennas'; fullPath: string; antennaId?: string }
	| { name: 'clips'; fullPath: string; clipId?: string }
	| { name: 'favorites'; fullPath: string }
	| { name: 'followRequests'; fullPath: string }
	| { name: 'drive'; fullPath: string; folderId?: string; fileId?: string }
	| { name: 'announcements'; fullPath: string; announcementId?: string }
	| { name: 'about'; fullPath: string; tab: 'overview' | 'misskey' | 'contact' | 'federation' | 'charts' }
	| { name: 'remoteInstance'; fullPath: string; host: string }
	| { name: 'roleDetail'; fullPath: string; roleId: string }
	| { name: 'invite'; fullPath: string }
	| { name: 'ads'; fullPath: string }
	| { name: 'achievements'; fullPath: string }
	| { name: 'customEmojisManager'; fullPath: string }
	| { name: 'avatarDecorations'; fullPath: string }
	| { name: 'qr'; fullPath: string; initialText?: string }
	| { name: 'themeEditor'; fullPath: string }
	| { name: 'preview'; fullPath: string }
	| { name: 'registry'; fullPath: string }
	| { name: 'apiConsole'; fullPath: string }
	| { name: 'scratchpad'; fullPath: string }
	| { name: 'debug'; fullPath: string }
	| { name: 'games'; fullPath: string }
	| { name: 'clicker'; fullPath: string }
	| { name: 'reversi'; fullPath: string; gameId?: string }
	| { name: 'bubbleGame'; fullPath: string }
	| { name: 'admin'; fullPath: string; section?: string }
	| { name: 'settings'; fullPath: string; section?: string }
	| { name: 'profile'; fullPath: string; acct: string; tab?: string }
	| { name: 'notFound'; fullPath: string };

export function parsePakkiRoute(rawPath: string): PakkiRouteMatch {
	const url = new URL(rawPath, 'http://local');
	const pathname = url.pathname.replace(/\/+$/, '') || '/';
	const fullPath = `${pathname}${url.search}${url.hash}`;

	if (pathname === '/' || pathname === '/timeline') return { name: 'timeline', fullPath };
	if (pathname === '/signin') {
		return { name: 'signin', fullPath, mode: url.searchParams.get('add') ? 'add' : 'signin' };
	}
	if (pathname === '/signup') {
		return { name: 'signup', fullPath, inviteCode: url.searchParams.get('code') ?? url.searchParams.get('invite') ?? undefined };
	}
	if (pathname === '/signup-complete' || pathname.startsWith('/signup-complete/')) {
		const code = pathname === '/signup-complete' ? undefined : safeURIDecode(pathname.slice('/signup-complete/'.length).split('/')[0] ?? '');
		return { name: 'signupComplete', fullPath, code: code || undefined };
	}
	if (pathname === '/verify-email' || pathname.startsWith('/verify-email/')) {
		const code = pathname === '/verify-email' ? undefined : safeURIDecode(pathname.slice('/verify-email/'.length).split('/')[0] ?? '');
		return { name: 'verifyEmail', fullPath, code: code || undefined };
	}
	if (pathname === '/reset-password' || pathname.startsWith('/reset-password/')) {
		const token = pathname === '/reset-password' ? undefined : safeURIDecode(pathname.slice('/reset-password/'.length).split('/')[0] ?? '');
		return { name: 'resetPassword', fullPath, token: token || undefined };
	}
	if (pathname === '/oauth/authorize') return { name: 'oauthAuthorize', fullPath };
	if (pathname === '/miauth' || pathname.startsWith('/miauth/')) {
		const session = pathname === '/miauth' ? undefined : safeURIDecode(pathname.slice('/miauth/'.length).split('/')[0] ?? '');
		return { name: 'miauth', fullPath, session: session || undefined };
	}
	if (pathname === '/auth' || pathname.startsWith('/auth/')) {
		const token = pathname === '/auth' ? undefined : safeURIDecode(pathname.slice('/auth/'.length).split('/')[0] ?? '');
		return { name: 'legacyAuth', fullPath, token: token || undefined };
	}
	if (pathname === '/share' || pathname === '/notes/create') return { name: 'share', fullPath };
	if (pathname === '/lookup' || pathname === '/authorize-follow' || pathname === '/authorize_interaction') {
		const uri = url.searchParams.get('uri') ?? url.searchParams.get('acct') ?? undefined;
		return { name: 'lookup', fullPath, uri };
	}
	if (pathname === '/install-extensions' || pathname === '/install-extentions') {
		return { name: 'installExtensions', fullPath };
	}
	if (pathname.startsWith('/notes/')) {
		const parts = pathname.slice('/notes/'.length).split('/').filter(Boolean);
		const noteId = safeURIDecode(parts[0] ?? '');
		const tab = parts[1] ? safeURIDecode(parts[1]) : undefined;
		if (noteId) return { name: 'note', fullPath, noteId, tab };
	}
	if (pathname === '/explore' || pathname.startsWith('/explore/')) {
		const tab = pathname === '/explore' ? undefined : safeURIDecode(pathname.slice('/explore/'.length).split('/')[0] ?? '') || undefined;
		return { name: 'explore', fullPath, tab };
	}
	if (pathname === '/search') return { name: 'search', fullPath, query: url.searchParams.get('q') ?? '' };
	if (pathname.startsWith('/tags/')) {
		return { name: 'tag', fullPath, tag: safeURIDecode(pathname.slice('/tags/'.length).split('/')[0] ?? '') };
	}
	if (pathname.startsWith('/user-tags/')) {
		return { name: 'tag', fullPath, tag: safeURIDecode(pathname.slice('/user-tags/'.length).split('/')[0] ?? ''), isUserTag: true };
	}
	if (pathname === '/my/notifications') return { name: 'notifications', fullPath };
	if (pathname === '/chat') return { name: 'chat', fullPath, kind: 'home' };
	if (pathname.startsWith('/chat/user/')) {
		return { name: 'chat', fullPath, kind: 'user', target: safeURIDecode(pathname.slice('/chat/user/'.length)) };
	}
	if (pathname.startsWith('/chat/room/')) {
		return { name: 'chat', fullPath, kind: 'room', target: safeURIDecode(pathname.slice('/chat/room/'.length)) };
	}
	if (pathname.startsWith('/chat/direct/')) {
		return { name: 'chat', fullPath, kind: 'direct', target: safeURIDecode(pathname.slice('/chat/direct/'.length)) };
	}
	if (pathname.startsWith('/chat/messages/')) {
		return { name: 'chat', fullPath, kind: 'message', target: safeURIDecode(pathname.slice('/chat/messages/'.length)) };
	}
	if (pathname === '/pages/new') return { name: 'pageEditor', fullPath };
	if (pathname.startsWith('/pages/edit/')) {
		const pageId = safeURIDecode(pathname.slice('/pages/edit/'.length).split('/')[0] ?? '');
		if (pageId) return { name: 'pageEditor', fullPath, pageId };
	}
	if (pathname === '/pages') return { name: 'pages', fullPath };
	if (pathname === '/channels') return { name: 'channels', fullPath, mode: 'hub' };
	if (pathname === '/channels/new') return { name: 'channels', fullPath, mode: 'new' };
	if (pathname.startsWith('/channels/')) {
		const parts = pathname.slice('/channels/'.length).split('/').filter(Boolean);
		const channelId = safeURIDecode(parts[0] ?? '');
		if (channelId) {
			return { name: 'channels', fullPath, mode: parts[1] === 'edit' ? 'edit' : 'detail', channelId };
		}
	}
	if (pathname === '/gallery') return { name: 'gallery', fullPath, mode: 'hub' };
	if (pathname === '/gallery/new') return { name: 'gallery', fullPath, mode: 'new' };
	if (pathname.startsWith('/gallery/')) {
		const parts = pathname.slice('/gallery/'.length).split('/').filter(Boolean);
		const postId = safeURIDecode(parts[0] ?? '');
		if (postId) {
			return { name: 'gallery', fullPath, mode: parts[1] === 'edit' ? 'edit' : 'detail', postId };
		}
	}
	if (pathname === '/play') return { name: 'play', fullPath, mode: 'hub' };
	if (pathname === '/play/new') return { name: 'play', fullPath, mode: 'new' };
	if (pathname.startsWith('/play/')) {
		const parts = pathname.slice('/play/'.length).split('/').filter(Boolean);
		const flashId = safeURIDecode(parts[0] ?? '');
		if (flashId) {
			return { name: 'play', fullPath, mode: parts[1] === 'edit' ? 'edit' : 'detail', flashId };
		}
	}
	if (pathname === '/my/lists') return { name: 'lists', fullPath };
	if (pathname.startsWith('/lists/') || pathname.startsWith('/list/') || pathname.startsWith('/timeline/list/') || pathname.startsWith('/my/lists/')) {
		return { name: 'lists', fullPath, listId: safeURIDecode(pathname.split('/').filter(Boolean).at(-1) ?? '') };
	}
	if (pathname === '/my/antennas' || pathname === '/my/antennas/create') return { name: 'antennas', fullPath };
	if (pathname.startsWith('/antennas/') || pathname.startsWith('/timeline/antenna/') || pathname.startsWith('/my/antennas/')) {
		return { name: 'antennas', fullPath, antennaId: safeURIDecode(pathname.split('/').filter(Boolean).at(-1) ?? '') };
	}
	if (pathname === '/my/clips') return { name: 'clips', fullPath };
	if (pathname.startsWith('/clips/')) {
		return { name: 'clips', fullPath, clipId: safeURIDecode(pathname.slice('/clips/'.length).split('/')[0] ?? '') };
	}
	if (pathname === '/my/favorites') return { name: 'favorites', fullPath };
	if (pathname === '/my/follow-requests') return { name: 'followRequests', fullPath };
	if (pathname === '/my/achievements') return { name: 'achievements', fullPath };
	if (pathname === '/my/drive') return { name: 'drive', fullPath };
	if (pathname.startsWith('/my/drive/folder/')) {
		return { name: 'drive', fullPath, folderId: safeURIDecode(pathname.slice('/my/drive/folder/'.length).split('/')[0] ?? '') };
	}
	if (pathname.startsWith('/my/drive/file/')) {
		return { name: 'drive', fullPath, fileId: safeURIDecode(pathname.slice('/my/drive/file/'.length).split('/')[0] ?? '') };
	}
	if (pathname === '/announcements') return { name: 'announcements', fullPath };
	if (pathname.startsWith('/announcements/')) {
		return { name: 'announcements', fullPath, announcementId: safeURIDecode(pathname.slice('/announcements/'.length).split('/')[0] ?? '') };
	}
	if (pathname === '/about' || pathname === '/instance-info') return { name: 'about', fullPath, tab: 'overview' };
	if (pathname === '/about-misskey') return { name: 'about', fullPath, tab: 'misskey' };
	if (pathname === '/contact') return { name: 'about', fullPath, tab: 'contact' };
	if (pathname.startsWith('/instance-info/')) {
		return { name: 'remoteInstance', fullPath, host: safeURIDecode(pathname.slice('/instance-info/'.length).split('/')[0] ?? '') };
	}
	if (pathname.startsWith('/roles/')) {
		const roleId = safeURIDecode(pathname.slice('/roles/'.length).split('/')[0] ?? '');
		if (roleId) return { name: 'roleDetail', fullPath, roleId };
	}
	if (pathname === '/invite') return { name: 'invite', fullPath };
	if (pathname === '/ads') return { name: 'ads', fullPath };
	if (pathname === '/custom-emojis-manager') return { name: 'customEmojisManager', fullPath };
	if (pathname === '/avatar-decorations') return { name: 'avatarDecorations', fullPath };
	if (pathname === '/qr') return { name: 'qr', fullPath, initialText: url.searchParams.get('text') ?? undefined };
	if (pathname === '/theme-editor') return { name: 'themeEditor', fullPath };
	if (pathname === '/preview') return { name: 'preview', fullPath };
	if (pathname === '/registry' || pathname.startsWith('/registry/')) return { name: 'registry', fullPath };
	if (pathname === '/api-console') return { name: 'apiConsole', fullPath };
	if (pathname === '/scratchpad') return { name: 'scratchpad', fullPath };
	if (pathname === '/debug') return { name: 'debug', fullPath };
	if (pathname === '/games') return { name: 'games', fullPath };
	if (pathname === '/clicker') return { name: 'clicker', fullPath };
	if (pathname === '/reversi') return { name: 'reversi', fullPath };
	if (pathname.startsWith('/reversi/g/')) {
		const gameId = safeURIDecode(pathname.slice('/reversi/g/'.length).split('/')[0] ?? '');
		if (gameId) return { name: 'reversi', fullPath, gameId };
	}
	if (pathname === '/bubble-game') return { name: 'bubbleGame', fullPath };
	if (pathname === '/admin' || pathname.startsWith('/admin/')) {
		const raw = pathname === '/admin' ? '' : pathname.slice('/admin/'.length);
		const parts = raw.split('/').filter(Boolean);
		const section = parts[0] === 'user'
			? 'users'
			: parts[0] === 'file'
				? 'files'
				: parts[0] === 'roles'
					? 'roles'
					: parts[0] || undefined;
		return { name: 'admin', fullPath, section };
	}
	if (pathname === '/settings' || pathname.startsWith('/settings/')) {
		const sub = pathname === '/settings' ? undefined : pathname.slice('/settings/'.length);
		return { name: 'settings', fullPath, section: sub };
	}
	if (pathname.startsWith('/@')) {
		const parts = pathname.slice(2).split('/');
		const acct = safeURIDecode(parts[0] ?? '');
		if (parts[1] === 'pages' && parts[2]) {
			return { name: 'pages', fullPath, acct, pageName: safeURIDecode(parts.slice(2).join('/')) };
		}
		if (acct) return { name: 'profile', fullPath, acct, tab: parts[1] };
	}
	return { name: 'notFound', fullPath };
}

export function isTimelineRouteMatch(match: PakkiRouteMatch): boolean {
	return getAccount() != null && match.name === 'timeline';
}

const WIDE_MATCH_NAMES = new Set<PakkiRouteMatch['name']>([
	'drive',
	'admin',
	'gallery',
	'pageEditor',
	'play',
	'reversi',
	'bubbleGame',
	'apiConsole',
	'scratchpad',
	'themeEditor',
	'registry',
	'about',
	'remoteInstance',
]);

export function isWideAreaRouteMatch(match: PakkiRouteMatch): boolean {
	return WIDE_MATCH_NAMES.has(match.name);
}

const scrollCache = new Map<string, number>();
let pendingScrollTarget: number | null = null;
let shellElement: HTMLElement | null = null;
let currentRoute: PakkiRouteMatch = parsePakkiRoute(
	typeof window !== 'undefined'
		? `${window.location.pathname}${window.location.search}${window.location.hash}`
		: '/',
);
const routeListeners = new Set<() => void>();

function getHistoryKey(): string {
	if (typeof window === 'undefined') return '/';
	const st = window.history.state as { pakkiKey?: string } | null;
	if (st?.pakkiKey) return st.pakkiKey;
	return `${window.location.pathname}${window.location.search}`;
}

function saveCurrentScroll(): void {
	if (shellElement) scrollCache.set(getHistoryKey(), shellElement.scrollTop);
}

export function bindShellScrollElement(el: HTMLElement | null): void {
	shellElement = el;
}

export function getShellScrollElement(): HTMLElement | null {
	return shellElement;
}

export function getPendingScrollTarget(): number | null {
	return pendingScrollTarget;
}

export function clearPendingScrollTarget(): void {
	pendingScrollTarget = null;
}

export function scrollShellToTop(behavior: ScrollBehavior = 'auto'): void {
	shellElement?.scrollTo({ top: 0, behavior });
}

export function updateDocumentTitle(pageTitle?: string | null): void {
	if (typeof window === 'undefined') return;
	const instanceName = getInstance().name || getInstance().shortName || 'Misskey';
	if (!pageTitle || pageTitle === instanceName || currentRoute.name === 'timeline') {
		window.document.title = instanceName;
	} else {
		window.document.title = `${pageTitle} | ${instanceName}`;
	}
}

let currentHistoryIdx = (() => {
	if (typeof window === 'undefined') return 0;
	const raw = (window.history.state as { pakkiNavIdx?: unknown } | null)?.pakkiNavIdx;
	return typeof raw === 'number' && Number.isFinite(raw) ? raw : 0;
})();

let routeTransitionState: { direction: RouteTransitionDirection; navSeq: number } = {
	direction: 'replace',
	navSeq: 0,
};

let pendingPeerUnwind: { target: string; queuedPushes: string[]; timer: number } | null = null;

function clearPendingPeerUnwind(): void {
	if (!pendingPeerUnwind) return;
	if (typeof window !== 'undefined') {
		window.clearTimeout(pendingPeerUnwind.timer);
	}
	pendingPeerUnwind = null;
}

function finalizePeerUnwind(): void {
	if (typeof window === 'undefined' || !pendingPeerUnwind) return;
	const { target, queuedPushes } = pendingPeerUnwind;
	clearPendingPeerUnwind();
	const now = Date.now();
	window.history.replaceState({ pakkiKey: `${target}#${now}`, pakkiNavIdx: 0 }, '', target);
	for (let i = 0; i < queuedPushes.length; i += 1) {
		const nextPath = queuedPushes[i];
		window.history.pushState({ pakkiKey: `${nextPath}#${now + i + 1}`, pakkiNavIdx: i + 1 }, '', nextPath);
	}
	currentHistoryIdx = queuedPushes.length;
}

export function getHistoryDepth(): number {
	return currentHistoryIdx;
}

function syncFromWindow(restoreScroll: boolean): void {
	if (pendingPeerUnwind) {
		finalizePeerUnwind();
		return;
	}
	const next = parsePakkiRoute(`${window.location.pathname}${window.location.search}${window.location.hash}`);
	const rawIdx = (window.history.state as { pakkiNavIdx?: unknown } | null)?.pakkiNavIdx;
	const targetIdx = typeof rawIdx === 'number' && Number.isFinite(rawIdx) ? rawIdx : 0;
	const direction: RouteTransitionDirection = targetIdx < currentHistoryIdx ? 'pop' : targetIdx > currentHistoryIdx ? 'push' : 'pop';
	currentHistoryIdx = targetIdx;
	routeTransitionState = { direction, navSeq: routeTransitionState.navSeq + 1 };
	pendingScrollTarget = restoreScroll ? (scrollCache.get(getHistoryKey()) ?? 0) : null;
	currentRoute = next;
	updateDocumentTitle();
	for (const fn of routeListeners) fn();
	if (restoreScroll && shellElement && pendingScrollTarget != null) {
		const y = pendingScrollTarget;
		const tryRestore = (attemptsLeft: number) => {
			if (!shellElement || pendingScrollTarget !== y) return;
			shellElement.scrollTop = y;
			if (y === 0 || shellElement.scrollTop >= y - 2 || attemptsLeft <= 0) {
				pendingScrollTarget = null;
				return;
			}
			window.setTimeout(() => tryRestore(attemptsLeft - 1), 60);
		};
		window.requestAnimationFrame(() => tryRestore(12));
	}
}

let popstateBound = false;

export function initRouter(): () => void {
	if (typeof window !== 'undefined' && !popstateBound) {
		popstateBound = true;
		const existing = window.history.state as Record<string, unknown> | null;
		if (typeof existing?.pakkiNavIdx !== 'number') {
			const normalized = `${window.location.pathname}${window.location.search}${window.location.hash}`;
			window.history.replaceState(
				{ ...(existing && typeof existing === 'object' ? existing : {}), pakkiKey: `${normalized}#0`, pakkiNavIdx: 0 },
				'',
				normalized,
			);
			currentHistoryIdx = 0;
		}
		window.addEventListener('popstate', () => syncFromWindow(true));
	}
	updateDocumentTitle();
	return () => {};
}

export function navigateTo(path: string, opts: { mode?: PakkiNavigationMode } = {}): void {
	if (typeof window === 'undefined') return;
	const url = new URL(path, window.location.origin);
	const pathname = url.pathname.replace(/\/+$/, '') || '/';
	const normalized = `${url.pathname}${url.search}${url.hash}`;
	if (pathname === '/oauth/authorize' && url.origin === window.location.origin) {
		window.location.assign(`${pathname}${url.search}${url.hash}`);
		return;
	}
	const parsed = parsePakkiRoute(normalized);
	const mode = opts.mode ?? 'push';
	if (mode === 'push' || mode === 'peer') saveCurrentScroll();

	if (pendingPeerUnwind) {
		if (mode === 'peer') {
			pendingPeerUnwind.target = normalized;
			pendingPeerUnwind.queuedPushes = [];
			currentHistoryIdx = 0;
			routeTransitionState = { direction: 'peer', navSeq: routeTransitionState.navSeq + 1 };
			pendingScrollTarget = 0;
		} else if (mode === 'replace') {
			if (pendingPeerUnwind.queuedPushes.length > 0) {
				pendingPeerUnwind.queuedPushes[pendingPeerUnwind.queuedPushes.length - 1] = normalized;
			} else {
				pendingPeerUnwind.target = normalized;
			}
			routeTransitionState = { direction: 'replace', navSeq: routeTransitionState.navSeq + 1 };
			pendingScrollTarget = null;
		} else {
			pendingPeerUnwind.queuedPushes.push(normalized);
			currentHistoryIdx = pendingPeerUnwind.queuedPushes.length;
			routeTransitionState = { direction: 'push', navSeq: routeTransitionState.navSeq + 1 };
			pendingScrollTarget = 0;
		}
		window.clearTimeout(pendingPeerUnwind.timer);
		pendingPeerUnwind.timer = window.setTimeout(() => {
			finalizePeerUnwind();
		}, 220);
	} else if (mode === 'peer') {
		const unwindSteps = currentHistoryIdx;
		currentHistoryIdx = 0;
		routeTransitionState = { direction: 'peer', navSeq: routeTransitionState.navSeq + 1 };
		pendingScrollTarget = 0;

		if (unwindSteps > 0) {
			const timer = window.setTimeout(() => {
				finalizePeerUnwind();
			}, 220);
			pendingPeerUnwind = { target: normalized, queuedPushes: [], timer };
			window.history.go(-unwindSteps);
		} else {
			window.history.replaceState({ pakkiKey: `${normalized}#${Date.now()}`, pakkiNavIdx: 0 }, '', normalized);
		}
	} else {
		const nextIdx = mode === 'replace' ? currentHistoryIdx : currentHistoryIdx + 1;
		currentHistoryIdx = nextIdx;
		routeTransitionState = { direction: mode, navSeq: routeTransitionState.navSeq + 1 };
		pendingScrollTarget = mode === 'replace' ? null : 0;

		const state = { pakkiKey: `${normalized}#${Date.now()}`, pakkiNavIdx: nextIdx };
		if (mode === 'replace') {
			window.history.replaceState(state, '', normalized);
		} else {
			window.history.pushState(state, '', normalized);
		}
	}

	currentRoute = parsed;
	updateDocumentTitle();
	for (const fn of routeListeners) fn();
	if (mode !== 'replace') {
		window.requestAnimationFrame(() => {
			if (shellElement && pendingScrollTarget === 0) {
				pendingScrollTarget = null;
				shellElement.scrollTop = 0;
			}
		});
	}
}

export function goBack(): void {
	if (typeof window === 'undefined') return;
	if (pendingPeerUnwind) {
		if (pendingPeerUnwind.queuedPushes.length > 0) {
			pendingPeerUnwind.queuedPushes.pop();
			const backPath = pendingPeerUnwind.queuedPushes.at(-1) ?? pendingPeerUnwind.target;
			currentHistoryIdx = pendingPeerUnwind.queuedPushes.length;
			routeTransitionState = { direction: 'pop', navSeq: routeTransitionState.navSeq + 1 };
			pendingScrollTarget = null;
			currentRoute = parsePakkiRoute(backPath);
			updateDocumentTitle();
			for (const fn of routeListeners) fn();
		} else {
			navigateTo('/', { mode: 'replace' });
		}
		return;
	}
	if (currentHistoryIdx > 0 && window.history.length > 1) {
		window.history.back();
	} else {
		navigateTo('/', { mode: 'replace' });
	}
}

export function getRouteMatch(): PakkiRouteMatch {
	return currentRoute;
}

export function subscribeRoute(listener: () => void): () => void {
	routeListeners.add(listener);
	return () => routeListeners.delete(listener);
}

export function useRouteMatch(): PakkiRouteMatch {
	return useSyncExternalStore(subscribeRoute, getRouteMatch, getRouteMatch);
}

export function getRouteTransitionState(): { direction: RouteTransitionDirection; navSeq: number } {
	return routeTransitionState;
}

export function useRouteTransitionState(): { direction: RouteTransitionDirection; navSeq: number } {
	return useSyncExternalStore(subscribeRoute, getRouteTransitionState, getRouteTransitionState);
}
