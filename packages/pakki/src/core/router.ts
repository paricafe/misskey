/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { buildUniversalFallbackUrl, parsePakkiUrl, resolvePakkiRoute } from './route-registry.js';
import type { ResolvedPakkiRoute } from './route-registry.js';

const HISTORY_DEPTH_KEY = '__mkDepth';

export type PakkiNavigateMode = 'auto' | 'peer' | 'push' | 'replace';

export type PakkiRouterSnapshot = {
	fullPath: string;
	searchParams: URLSearchParams;
	hash: string;
	route: ResolvedPakkiRoute;
	depth: number;
	canGoBack: boolean;
};

export type PakkiRouter = {
	subscribe: (listener: () => void) => () => void;
	getSnapshot: () => PakkiRouterSnapshot;
	navigate: (path: string, mode?: PakkiNavigateMode) => void;
	navigatePeer: (path: string) => void;
	goBack: (fallbackPath?: string) => void;
	redirectFallbackIfNeeded: () => boolean;
	dispose: () => void;
};

function readHistoryDepth(state: unknown): number {
	if (state != null && typeof state === 'object' && HISTORY_DEPTH_KEY in state) {
		const raw = (state as Record<string, unknown>)[HISTORY_DEPTH_KEY];
		if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
			return Math.floor(raw);
		}
	}
	return 0;
}

function buildDepthState(depth: number): Record<string, unknown> {
	const currentState = typeof window !== 'undefined' ? window.history.state : null;
	const base = (currentState != null && typeof currentState === 'object' && !Array.isArray(currentState))
		? { ...(currentState as Record<string, unknown>) }
		: {};
	base[HISTORY_DEPTH_KEY] = Math.max(0, Math.floor(depth));
	return base;
}

function readBrowserFullPath(): string {
	if (typeof window === 'undefined') return '/';
	return `${window.location.pathname}${window.location.search}${window.location.hash}` || '/';
}

export function createPakkiRouter(options?: {
	initialPath?: string;
	onUniversalFallback?: (url: string) => void;
	onSubBoot?: (url: string) => void;
}): PakkiRouter {
	const listeners = new Set<() => void>();
	const redirectBrowser = (url: string) => {
		if (typeof window !== 'undefined') {
			window.location.assign(url);
		}
	};
	const onUniversalFallback = options?.onUniversalFallback ?? redirectBrowser;
	const onSubBoot = options?.onSubBoot ?? redirectBrowser;

	let pendingUnwind: { target: string; timer: number | null } | null = null;

	const makeSnapshot = (fullPath: string, depth: number): PakkiRouterSnapshot => {
		const parsed = parsePakkiUrl(fullPath);
		return {
			fullPath,
			searchParams: parsed.searchParams,
			hash: parsed.hash,
			route: resolvePakkiRoute(fullPath),
			depth,
			canGoBack: depth > 0,
		};
	};

	const initialPath = options?.initialPath ?? readBrowserFullPath();
	const initialDepth = typeof window !== 'undefined' ? readHistoryDepth(window.history.state) : 0;
	let snapshot = makeSnapshot(initialPath, initialDepth);

	const notify = (nextPath: string, nextDepth: number) => {
		if (snapshot.fullPath === nextPath && snapshot.depth === nextDepth) return;
		snapshot = makeSnapshot(nextPath, nextDepth);
		for (const listener of listeners) {
			listener();
		}
	};

	const clearPendingUnwind = () => {
		if (pendingUnwind?.timer != null && typeof window !== 'undefined') {
			window.clearTimeout(pendingUnwind.timer);
		}
		pendingUnwind = null;
	};

	const commitPeerReplace = (targetPath: string) => {
		if (typeof window !== 'undefined') {
			window.history.replaceState(buildDepthState(0), '', targetPath);
		}
		notify(targetPath, 0);
	};

	const dispatchExternalIfRequired = (route: ResolvedPakkiRoute, targetPath: string): boolean => {
		if (route.kind === 'universal-fallback') {
			onUniversalFallback(buildUniversalFallbackUrl(targetPath));
			return true;
		}
		if (route.kind === 'sub-boot') {
			onSubBoot(targetPath);
			return true;
		}
		return false;
	};

	const navigatePeer = (path: string) => {
		const route = resolvePakkiRoute(path);
		if (dispatchExternalIfRequired(route, path)) return;

		if (snapshot.fullPath === path && snapshot.depth === 0) return;

		if (typeof window !== 'undefined' && snapshot.depth > 0) {
			clearPendingUnwind();
			const target = path;
			const timer = window.setTimeout(() => {
				if (pendingUnwind?.target === target) {
					clearPendingUnwind();
					commitPeerReplace(target);
				}
			}, 80);
			pendingUnwind = { target, timer };
			window.history.go(-snapshot.depth);
			return;
		}

		commitPeerReplace(path);
	};

	const navigate = (path: string, mode: PakkiNavigateMode = 'auto') => {
		const route = resolvePakkiRoute(path);
		if (dispatchExternalIfRequired(route, path)) return;

		if (mode === 'replace') {
			clearPendingUnwind();
			if (typeof window !== 'undefined') {
				window.history.replaceState(buildDepthState(snapshot.depth), '', path);
			}
			notify(path, snapshot.depth);
			return;
		}

		if (mode === 'peer' || (mode === 'auto' && route.peerRoot)) {
			navigatePeer(path);
			return;
		}

		clearPendingUnwind();
		if (snapshot.fullPath === path) return;
		const nextDepth = snapshot.depth + 1;
		if (typeof window !== 'undefined') {
			window.history.pushState(buildDepthState(nextDepth), '', path);
		}
		notify(path, nextDepth);
	};

	const goBack = (fallbackPath = '/') => {
		if (typeof window !== 'undefined' && snapshot.depth > 0) {
			window.history.back();
			return;
		}
		navigatePeer(fallbackPath);
	};

	const handlePopstate = (ev: PopStateEvent) => {
		if (pendingUnwind) {
			const target = pendingUnwind.target;
			clearPendingUnwind();
			commitPeerReplace(target);
			return;
		}
		const nextPath = readBrowserFullPath();
		const nextDepth = readHistoryDepth(ev.state);
		notify(nextPath, nextDepth);
	};

	if (typeof window !== 'undefined') {
		window.addEventListener('popstate', handlePopstate);
	}

	return {
		subscribe: (listener) => {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		getSnapshot: () => snapshot,
		navigate,
		navigatePeer,
		goBack,
		redirectFallbackIfNeeded: () => dispatchExternalIfRequired(snapshot.route, snapshot.fullPath),
		dispose: () => {
			clearPendingUnwind();
			if (typeof window !== 'undefined') {
				window.removeEventListener('popstate', handlePopstate);
			}
			listeners.clear();
		},
	};
}
