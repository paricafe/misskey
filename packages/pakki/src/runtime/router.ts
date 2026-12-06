/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useSyncExternalStore } from 'react';
import type { PakkiNavigationMode } from '@/runtime/types.js';
import { matchPakkiReactRoute } from '@/core/route-registry.js';
import { isTimelinePath } from '@/shell/layout-rules.js';
import { getAccount, getInstance } from '@/runtime/session.js';

export type PakkiBeforeRouteChangeInfo = {
	fromPath: string;
	toPath: string;
	direction: 'forward' | 'back' | 'peer';
	mode: PakkiNavigationMode;
	fromIdx: number;
	toIdx: number;
};

const routeListeners = new Set<() => void>();
const beforeRouteListeners = new Set<(info: PakkiBeforeRouteChangeInfo) => void>();
const scrollCache = new Map<string, number>();
const MAX_SCROLL_CACHE_ENTRIES = 200;

let shellElement: HTMLElement | null = null;
let pendingScrollTarget: number | null = null;
let popstateBound = false;
let currentFullPath = typeof window !== 'undefined'
	? `${window.location.pathname}${window.location.search}${window.location.hash}`
	: '/';
let currentHistoryIdx = typeof window !== 'undefined'
	? (typeof (window.history.state as { pakkiNavIdx?: unknown } | null)?.pakkiNavIdx === 'number'
		? ((window.history.state as { pakkiNavIdx: number }).pakkiNavIdx)
		: 0)
	: 0;
let pendingPeerUnwind: { target: string; queuedPushes: string[]; timer: number } | null = null;

function readWindowFullPath(): string {
	if (typeof window === 'undefined') return '/';
	return `${window.location.pathname || '/'}${window.location.search}${window.location.hash}`;
}

function getHistoryKey(): string {
	if (typeof window === 'undefined') return '/';
	const st = window.history.state as { pakkiKey?: string } | null;
	if (st?.pakkiKey) return st.pakkiKey;
	return `${window.location.pathname}${window.location.search}`;
}

function saveCurrentScroll(): void {
	if (!shellElement) return;
	const key = getHistoryKey();
	scrollCache.delete(key);
	scrollCache.set(key, shellElement.scrollTop);
	while (scrollCache.size > MAX_SCROLL_CACHE_ENTRIES) {
		const oldest = scrollCache.keys().next().value;
		if (oldest === undefined) break;
		scrollCache.delete(oldest);
	}
}

function notifyRouteListeners(): void {
	for (const fn of [...routeListeners]) fn();
}

function emitBeforeRouteChange(info: PakkiBeforeRouteChangeInfo): void {
	for (const fn of [...beforeRouteListeners]) fn(info);
}

export function bindShellScrollElement(el: HTMLElement | null): void {
	shellElement = el;
}

export function updateDocumentTitle(pageTitle?: string | null): void {
	if (typeof window === 'undefined') return;
	const instanceName = getInstance().name || getInstance().shortName || 'Misskey';
	const pathname = currentFullPath.split('?')[0]?.split('#')[0] || '/';
	const isHome = pathname === '/' || pathname === '/timeline';
	if (!pageTitle || pageTitle === instanceName || isHome) {
		window.document.title = instanceName;
	} else {
		window.document.title = `${pageTitle} | ${instanceName}`;
	}
}

export function isTimelineRoutePath(fullPath = currentFullPath): boolean {
	return getAccount() != null && isTimelinePath(fullPath);
}

export function isWideAreaRoutePath(fullPath = currentFullPath): boolean {
	const matched = matchPakkiReactRoute(fullPath);
	if (matched?.entry.wide != null) return matched.entry.wide;
	const pathname = fullPath.split('?')[0]?.split('#')[0] || '/';
	return pathname === '/drive'
		|| pathname.startsWith('/my/drive')
		|| pathname === '/admin'
		|| pathname.startsWith('/admin/')
		|| pathname === '/api-console'
		|| pathname === '/scratchpad'
		|| pathname === '/about'
		|| pathname.startsWith('/instance-info');
}

function clearPendingPeerUnwind(): void {
	if (!pendingPeerUnwind) return;
	if (typeof window !== 'undefined') window.clearTimeout(pendingPeerUnwind.timer);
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

function syncFromWindow(restoreScroll: boolean): void {
	if (pendingPeerUnwind) {
		finalizePeerUnwind();
		return;
	}
	const prevPath = currentFullPath;
	const prevIdx = currentHistoryIdx;
	const nextPath = readWindowFullPath();
	const rawIdx = (window.history.state as { pakkiNavIdx?: unknown } | null)?.pakkiNavIdx;
	const nextIdx = typeof rawIdx === 'number' && Number.isFinite(rawIdx) ? rawIdx : 0;
	if (nextPath !== prevPath) {
		emitBeforeRouteChange({
			fromPath: prevPath,
			toPath: nextPath,
			direction: nextIdx < prevIdx ? 'back' : nextIdx > prevIdx ? 'forward' : 'peer',
			mode: 'replace',
			fromIdx: prevIdx,
			toIdx: nextIdx,
		});
	}
	currentFullPath = nextPath;
	currentHistoryIdx = nextIdx;
	pendingScrollTarget = restoreScroll ? (scrollCache.get(getHistoryKey()) ?? 0) : null;
	updateDocumentTitle();
	notifyRouteListeners();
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

export function initRouter(): () => void {
	if (typeof window !== 'undefined' && !popstateBound) {
		popstateBound = true;
		currentFullPath = readWindowFullPath();
		const existing = window.history.state as Record<string, unknown> | null;
		if (typeof existing?.pakkiNavIdx !== 'number') {
			window.history.replaceState(
				{ ...(existing && typeof existing === 'object' ? existing : {}), pakkiKey: `${currentFullPath}#0`, pakkiNavIdx: 0 },
				'',
				currentFullPath,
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
	if (url.origin !== window.location.origin || pathname === '/oauth/authorize') {
		window.location.assign(url.origin === window.location.origin ? `${pathname}${url.search}${url.hash}` : url.href);
		return;
	}
	const mode = opts.mode ?? 'push';
	const prevPath = currentFullPath;
	const prevIdx = currentHistoryIdx;
	if (mode === 'push' || mode === 'peer') saveCurrentScroll();

	if (pendingPeerUnwind) {
		if (mode === 'peer') {
			pendingPeerUnwind.target = normalized;
			pendingPeerUnwind.queuedPushes = [];
			currentHistoryIdx = 0;
			pendingScrollTarget = 0;
		} else if (mode === 'replace') {
			if (pendingPeerUnwind.queuedPushes.length > 0) {
				pendingPeerUnwind.queuedPushes[pendingPeerUnwind.queuedPushes.length - 1] = normalized;
			} else {
				pendingPeerUnwind.target = normalized;
			}
			pendingScrollTarget = null;
		} else {
			pendingPeerUnwind.queuedPushes.push(normalized);
			currentHistoryIdx = pendingPeerUnwind.queuedPushes.length;
			pendingScrollTarget = 0;
		}
		window.clearTimeout(pendingPeerUnwind.timer);
		pendingPeerUnwind.timer = window.setTimeout(() => finalizePeerUnwind(), 220);
	} else if (mode === 'peer') {
		const unwindSteps = currentHistoryIdx;
		currentHistoryIdx = 0;
		pendingScrollTarget = 0;
		if (unwindSteps > 0) {
			const timer = window.setTimeout(() => finalizePeerUnwind(), 220);
			pendingPeerUnwind = { target: normalized, queuedPushes: [], timer };
			window.history.go(-unwindSteps);
		} else {
			window.history.replaceState({ pakkiKey: `${normalized}#${Date.now()}`, pakkiNavIdx: 0 }, '', normalized);
		}
	} else {
		const nextIdx = mode === 'replace' ? currentHistoryIdx : currentHistoryIdx + 1;
		currentHistoryIdx = nextIdx;
		pendingScrollTarget = mode === 'replace' ? null : 0;
		const state = { pakkiKey: `${normalized}#${Date.now()}`, pakkiNavIdx: nextIdx };
		if (mode === 'replace') {
			window.history.replaceState(state, '', normalized);
		} else {
			window.history.pushState(state, '', normalized);
		}
	}

	if (normalized !== prevPath) {
		const direction: 'forward' | 'back' | 'peer' = mode === 'push' ? 'forward' : 'peer';
		emitBeforeRouteChange({
			fromPath: prevPath,
			toPath: normalized,
			direction,
			mode,
			fromIdx: prevIdx,
			toIdx: currentHistoryIdx,
		});
	}

	currentFullPath = normalized;
	updateDocumentTitle();
	notifyRouteListeners();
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
			const prevPath = currentFullPath;
			const prevIdx = currentHistoryIdx;
			pendingPeerUnwind.queuedPushes.pop();
			const backPath = pendingPeerUnwind.queuedPushes.at(-1) ?? pendingPeerUnwind.target;
			const nextIdx = pendingPeerUnwind.queuedPushes.length;
			if (backPath !== prevPath) {
				emitBeforeRouteChange({
					fromPath: prevPath,
					toPath: backPath,
					direction: 'back',
					mode: 'push',
					fromIdx: prevIdx,
					toIdx: nextIdx,
				});
			}
			currentHistoryIdx = nextIdx;
			pendingScrollTarget = null;
			currentFullPath = backPath;
			updateDocumentTitle();
			notifyRouteListeners();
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

export function getCurrentFullPath(): string {
	return currentFullPath;
}

export function subscribeRoute(listener: () => void): () => void {
	routeListeners.add(listener);
	return () => routeListeners.delete(listener);
}

export function subscribeBeforeRouteChange(
	listener: (info: PakkiBeforeRouteChangeInfo) => void,
): () => void {
	beforeRouteListeners.add(listener);
	return () => beforeRouteListeners.delete(listener);
}

export function useCurrentFullPath(): string {
	return useSyncExternalStore(subscribeRoute, getCurrentFullPath, getCurrentFullPath);
}
