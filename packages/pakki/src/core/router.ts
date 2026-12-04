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
	| { name: 'note'; fullPath: string; noteId: string }
	| { name: 'explore'; fullPath: string }
	| { name: 'search'; fullPath: string; query: string }
	| { name: 'tag'; fullPath: string; tag: string; isUserTag?: boolean }
	| { name: 'notifications'; fullPath: string }
	| { name: 'chat'; fullPath: string; kind: 'home' | 'user' | 'room' | 'direct' | 'message'; target?: string }
	| { name: 'pages'; fullPath: string; acct?: string; pageName?: string }
	| { name: 'lists'; fullPath: string; listId?: string }
	| { name: 'antennas'; fullPath: string; antennaId?: string }
	| { name: 'clips'; fullPath: string; clipId?: string }
	| { name: 'favorites'; fullPath: string }
	| { name: 'followRequests'; fullPath: string }
	| { name: 'drive'; fullPath: string }
	| { name: 'announcements'; fullPath: string; announcementId?: string }
	| { name: 'instanceInfo'; fullPath: string; host?: string }
	| { name: 'settings'; fullPath: string; section?: string }
	| { name: 'profile'; fullPath: string; acct: string; tab?: string }
	| { name: 'fallback'; fullPath: string };

export function parsePakkiRoute(rawPath: string): PakkiRouteMatch {
	const url = new URL(rawPath, 'http://local');
	const pathname = url.pathname.replace(/\/+$/, '') || '/';
	const fullPath = `${pathname}${url.search}${url.hash}`;

	if (pathname === '/' || pathname === '/timeline') {
		return { name: 'timeline', fullPath };
	}
	if (pathname.startsWith('/notes/')) {
		const noteId = safeURIDecode(pathname.slice('/notes/'.length).split('/')[0] ?? '');
		if (noteId) return { name: 'note', fullPath, noteId };
	}
	if (pathname === '/explore' || pathname.startsWith('/explore/')) {
		return { name: 'explore', fullPath };
	}
	if (pathname === '/search') {
		return { name: 'search', fullPath, query: url.searchParams.get('q') ?? '' };
	}
	if (pathname.startsWith('/tags/')) {
		const tag = safeURIDecode(pathname.slice('/tags/'.length).split('/')[0] ?? '');
		return { name: 'tag', fullPath, tag };
	}
	if (pathname.startsWith('/user-tags/')) {
		const tag = safeURIDecode(pathname.slice('/user-tags/'.length).split('/')[0] ?? '');
		return { name: 'tag', fullPath, tag, isUserTag: true };
	}
	if (pathname === '/my/notifications') {
		return { name: 'notifications', fullPath };
	}
	if (pathname === '/chat') {
		return { name: 'chat', fullPath, kind: 'home' };
	}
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
	if (pathname === '/pages') {
		return { name: 'pages', fullPath };
	}
	if (pathname === '/my/lists') {
		return { name: 'lists', fullPath };
	}
	if (pathname.startsWith('/lists/') || pathname.startsWith('/list/') || pathname.startsWith('/timeline/list/') || pathname.startsWith('/my/lists/')) {
		const segments = pathname.split('/').filter(Boolean);
		const listId = safeURIDecode(segments.at(-1) ?? '');
		return { name: 'lists', fullPath, listId };
	}
	if (pathname === '/my/antennas') {
		return { name: 'antennas', fullPath };
	}
	if (pathname.startsWith('/antennas/') || pathname.startsWith('/timeline/antenna/') || pathname.startsWith('/my/antennas/')) {
		const segments = pathname.split('/').filter(Boolean);
		const antennaId = safeURIDecode(segments.at(-1) ?? '');
		return { name: 'antennas', fullPath, antennaId };
	}
	if (pathname === '/my/clips') {
		return { name: 'clips', fullPath };
	}
	if (pathname.startsWith('/clips/')) {
		return { name: 'clips', fullPath, clipId: safeURIDecode(pathname.slice('/clips/'.length).split('/')[0] ?? '') };
	}
	if (pathname === '/my/favorites') {
		return { name: 'favorites', fullPath };
	}
	if (pathname === '/my/follow-requests') {
		return { name: 'followRequests', fullPath };
	}
	if (pathname === '/my/drive') {
		return { name: 'drive', fullPath };
	}
	if (pathname === '/announcements') {
		return { name: 'announcements', fullPath };
	}
	if (pathname.startsWith('/announcements/')) {
		return { name: 'announcements', fullPath, announcementId: safeURIDecode(pathname.slice('/announcements/'.length).split('/')[0] ?? '') };
	}
	if (pathname === '/about' || pathname === '/instance-info') {
		return { name: 'instanceInfo', fullPath };
	}
	if (pathname.startsWith('/instance-info/')) {
		return { name: 'instanceInfo', fullPath, host: safeURIDecode(pathname.slice('/instance-info/'.length).split('/')[0] ?? '') };
	}
	if (pathname === '/settings' || pathname.startsWith('/settings/')) {
		const sub = pathname === '/settings' ? undefined : pathname.slice('/settings/'.length);
		return { name: 'settings', fullPath, section: sub };
	}
	if (pathname.startsWith('/@')) {
		const rest = pathname.slice(2);
		const parts = rest.split('/');
		const acct = safeURIDecode(parts[0] ?? '');
		if (parts[1] === 'pages' && parts[2]) {
			return { name: 'pages', fullPath, acct, pageName: safeURIDecode(parts[2]) };
		}
		if (acct) {
			return { name: 'profile', fullPath, acct, tab: parts[1] };
		}
	}
	return { name: 'fallback', fullPath };
}

export function isTimelineRouteMatch(match: PakkiRouteMatch): boolean {
	return getAccount() != null && match.name === 'timeline';
}

export function isWideAreaRouteMatch(match: PakkiRouteMatch): boolean {
	return match.name === 'drive';
}

const scrollCache = new Map<string, number>();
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
	if (shellElement) {
		scrollCache.set(getHistoryKey(), shellElement.scrollTop);
	}
}

export function bindShellScrollElement(el: HTMLElement | null): void {
	shellElement = el;
}

export function getShellScrollElement(): HTMLElement | null {
	return shellElement;
}

export function scrollShellToTop(behavior: ScrollBehavior = 'auto'): void {
	if (shellElement) {
		shellElement.scrollTo({ top: 0, behavior });
	}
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

function syncFromWindow(restoreScroll: boolean): void {
	const next = parsePakkiRoute(`${window.location.pathname}${window.location.search}${window.location.hash}`);
	const rawIdx = (window.history.state as { pakkiNavIdx?: unknown } | null)?.pakkiNavIdx;
	const targetIdx = typeof rawIdx === 'number' && Number.isFinite(rawIdx) ? rawIdx : 0;
	const direction: RouteTransitionDirection = targetIdx < currentHistoryIdx ? 'pop' : targetIdx > currentHistoryIdx ? 'push' : 'pop';
	currentHistoryIdx = targetIdx;
	routeTransitionState = { direction, navSeq: routeTransitionState.navSeq + 1 };
	currentRoute = next;
	updateDocumentTitle();
	for (const fn of routeListeners) fn();
	if (restoreScroll && shellElement) {
		const y = scrollCache.get(getHistoryKey()) ?? 0;
		window.requestAnimationFrame(() => {
			if (shellElement) shellElement.scrollTop = y;
		});
	}
}

let popstateBound = false;

export function initRouter(): () => void {
	if (typeof window !== 'undefined' && !popstateBound) {
		popstateBound = true;
		window.addEventListener('popstate', () => {
			syncFromWindow(true);
		});
	}
	updateDocumentTitle();
	return () => {};
}

export function navigateTo(path: string, opts: { mode?: PakkiNavigationMode } = {}): void {
	if (typeof window === 'undefined') return;
	const url = new URL(path, window.location.origin);
	const normalized = `${url.pathname}${url.search}${url.hash}`;
	const parsed = parsePakkiRoute(normalized);

	const mode = opts.mode ?? 'push';
	if (mode === 'push') {
		saveCurrentScroll();
	}

	const nextIdx = mode === 'replace' ? currentHistoryIdx : currentHistoryIdx + 1;
	currentHistoryIdx = nextIdx;
	routeTransitionState = { direction: mode, navSeq: routeTransitionState.navSeq + 1 };

	const state = { pakkiKey: `${normalized}#${Date.now()}`, pakkiNavIdx: nextIdx };
	if (mode === 'replace') {
		window.history.replaceState(state, '', normalized);
	} else {
		window.history.pushState(state, '', normalized);
	}

	currentRoute = parsed;
	updateDocumentTitle();
	for (const fn of routeListeners) fn();
	window.requestAnimationFrame(() => {
		if (shellElement) shellElement.scrollTop = 0;
	});
}

export function goBack(): void {
	if (typeof window === 'undefined') return;
	if (window.history.length > 1) {
		window.history.back();
	} else {
		navigateTo('/', { mode: 'peer' });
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
