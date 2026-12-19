/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useSyncExternalStore } from 'react';
import { handleOverlayBack, isStaleOverlayEntry, setHistoryUnwinding } from './overlay-history.js';
import type { PakkiNavigationMode } from '@/runtime/types.js';
import { matchPakkiReactRoute } from '@/core/route-registry.js';
import { subscribePakkiWheel } from '@/core/pakki-motion.js';
import { isTimelinePath } from '@/shell/layout-rules.js';
import { getAccount, getInstance, registerUiSwitchHistoryRewind } from '@/runtime/session.js';
import { sanitizeNavigationUrl } from '@/runtime/safe-url.js';
import { recordNavSwitch, recordScrollRestore } from '@@/js/telemetry/index.js';

const routeListeners = new Set<() => void>();
const scrollCache = new Map<string, number>();
const MAX_SCROLL_CACHE_ENTRIES = 200;

const SCROLL_ABORT_EVENTS = ['touchstart', 'pointerdown'] as const;
const SCROLL_ABORT_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);

let shellElement: HTMLElement | null = null;
let deferRouteScroll = false;
let committedFullPath: string | null = null;
let pendingScrollTarget: number | null = null;
let pendingScrollMode: 'reset' | 'restore' | null = null;
let activeRestoreCleanup: (() => void) | null = null;
let popstateBound = false;
let currentFullPath = typeof window !== 'undefined'
	? `${window.location.pathname}${window.location.search}${window.location.hash}`
	: '/';
let currentHistoryIdx = typeof window !== 'undefined'
	? (typeof (window.history.state as { pakkiNavIdx?: unknown } | null)?.pakkiNavIdx === 'number'
		? ((window.history.state as { pakkiNavIdx: number }).pakkiNavIdx)
		: 0)
	: 0;
let pendingPeerUnwind: { target: string; depth: number; queuedPushes: string[]; timer: number } | null = null;
let uiSwitchUnwinding = false;
let discardForward = currentHistoryIdx === 0 && isTimelinePath(currentFullPath);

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
	if (deferRouteScroll && committedFullPath !== currentFullPath) return;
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

function stopActiveRestore(): void {
	if (activeRestoreCleanup) {
		const fn = activeRestoreCleanup;
		activeRestoreCleanup = null;
		fn();
	}
}

function clearShellScrollRestoring(el: HTMLElement | null = shellElement): void {
	if (el) {
		delete el.dataset.pakkiScrollRestoring;
	}
}

function cancelPendingRestore(): void {
	stopActiveRestore();
	clearShellScrollRestoring();
	pendingScrollTarget = null;
	pendingScrollMode = null;
}

export function bindShellScrollElement(el: HTMLElement | null, opts?: { deferRouteScroll?: boolean }): void {
	const resolved = el ? (el.closest<HTMLElement>('[data-pakki-shell="true"]') ?? el) : null;
	deferRouteScroll = Boolean(resolved && opts?.deferRouteScroll);
	if (resolved !== shellElement) {
		if (shellElement != null) {
			cancelPendingRestore();
		} else {
			stopActiveRestore();
		}
		shellElement = resolved;
		if (resolved && pendingScrollMode === 'restore' && pendingScrollTarget != null && pendingScrollTarget > 0) {
			resolved.dataset.pakkiScrollRestoring = 'true';
		}
	}
}

let pendingNavStartAt: number | null = null;
let pendingNavTargetPath: string | null = null;

export function commitRouteScroll(shownFullPath: string): void {
	committedFullPath = shownFullPath;
	if (pendingNavStartAt !== null && shownFullPath === currentFullPath) {
		const dur = Math.max(0, (typeof performance !== 'undefined' ? performance.now() : Date.now()) - pendingNavStartAt);
		recordNavSwitch(pendingNavTargetPath ?? shownFullPath, dur);
		pendingNavStartAt = null;
		pendingNavTargetPath = null;
	}
	if (shownFullPath !== currentFullPath || !shellElement || pendingScrollTarget == null) return;
	const target = pendingScrollTarget;
	const mode = pendingScrollMode;
	pendingScrollMode = null;
	if (mode === 'restore') {
		scheduleScrollRestore(shellElement, target, true);
		return;
	}
	if (mode === 'reset' && target === 0) {
		clearShellScrollRestoring(shellElement);
		pendingScrollTarget = null;
		shellElement.scrollTop = 0;
	}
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
	setHistoryUnwinding(false);
}

function finalizePeerUnwind(): void {
	if (typeof window === 'undefined' || !pendingPeerUnwind) return;
	const { target, depth, queuedPushes } = pendingPeerUnwind;
	clearPendingPeerUnwind();
	const now = Date.now();
	window.history.replaceState({ pakkiKey: `${target}#${now}`, pakkiNavIdx: depth }, '', target);
	for (let i = 0; i < queuedPushes.length; i += 1) {
		const nextPath = queuedPushes[i];
		window.history.pushState({ pakkiKey: `${nextPath}#${now + i + 1}`, pakkiNavIdx: depth + i + 1 }, '', nextPath);
	}
	currentHistoryIdx = depth + queuedPushes.length;
	if (currentHistoryIdx) discardForward = false;
	window.dispatchEvent(new window.Event('pakki:history-key-change'));
}

function scheduleScrollRestore(el: HTMLElement, y: number, committed = false): void {
	if (y <= 0) {
		clearShellScrollRestoring(el);
		pendingScrollTarget = null;
		el.scrollTop = 0;
		window.dispatchEvent(new window.Event('pakki:scroll-restored'));
		return;
	}
	if (committed && Math.max(0, el.scrollHeight - el.clientHeight) >= y - 2) {
		clearShellScrollRestoring(el);
		pendingScrollTarget = null;
		el.scrollTop = y;
		window.dispatchEvent(new window.Event('pakki:scroll-restored'));
		return;
	}
	el.dataset.pakkiScrollRestoring = 'true';
	const restoreStartedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
	const restorePath = currentFullPath;

	let settled = false;
	let rafId: number | null = null;
	let timerId: number | null = null;
	let ro: ResizeObserver | null = null;
	let mo: MutationObserver | null = null;
	const observed = new Set<Element>();

	const cleanup = () => {
		if (settled) return;
		settled = true;
		if (rafId !== null) {
			window.cancelAnimationFrame(rafId);
			rafId = null;
		}
		if (timerId !== null) {
			window.clearTimeout(timerId);
			timerId = null;
		}
		ro?.disconnect();
		ro = null;
		mo?.disconnect();
		mo = null;
		observed.clear();
		unsubscribeWheel();
		for (const evt of SCROLL_ABORT_EVENTS) {
			window.removeEventListener(evt, onUserAbort, true);
		}
		window.removeEventListener('keydown', onKeyAbort, true);
		if (activeRestoreCleanup === cleanup) {
			activeRestoreCleanup = null;
		}
	};

	const tryWrite = (forceClamped: boolean) => {
		if (settled || shellElement !== el || pendingScrollTarget !== y) {
			cleanup();
			return;
		}
		const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
		if (maxScroll >= y - 2 || forceClamped) {
			cleanup();
			clearShellScrollRestoring(el);
			pendingScrollTarget = null;
			el.scrollTop = forceClamped && el.scrollHeight > 0 ? Math.min(y, maxScroll) : y;
			recordScrollRestore(restorePath, {
				durationMs: Math.max(0, (typeof performance !== 'undefined' ? performance.now() : Date.now()) - restoreStartedAt),
			});
			window.dispatchEvent(new window.Event('pakki:scroll-restored'));
		}
	};

	const observeTargets = () => {
		if (!ro) return;
		const candidates: Array<Element | null> = [
			el,
			el.firstElementChild,
			el.querySelector('main'),
			el.querySelector('[data-pakki-react-route]'),
		];
		for (const node of candidates) {
			if (node && !observed.has(node)) {
				observed.add(node);
				ro.observe(node);
			}
		}
	};

	const onUserAbort = () => {
		cleanup();
		recordScrollRestore(restorePath, { aborted: true });
		if (pendingScrollTarget === y) {
			clearShellScrollRestoring(el);
			pendingScrollTarget = null;
		}
	};

	const onKeyAbort = (ev: KeyboardEvent) => {
		if (SCROLL_ABORT_KEYS.has(ev.key)) {
			onUserAbort();
		}
	};

	activeRestoreCleanup = cleanup;
	const unsubscribeWheel = subscribePakkiWheel(onUserAbort);
	for (const evt of SCROLL_ABORT_EVENTS) {
		window.addEventListener(evt, onUserAbort, { capture: true, passive: true });
	}
	window.addEventListener('keydown', onKeyAbort, true);

	if (typeof window.ResizeObserver === 'function') {
		ro = new window.ResizeObserver(() => {
			tryWrite(false);
		});
		observeTargets();
	}
	if (typeof window.MutationObserver === 'function') {
		mo = new window.MutationObserver(() => {
			observeTargets();
			tryWrite(false);
		});
		mo.observe(el, { childList: true, subtree: true });
	}

	rafId = window.requestAnimationFrame(() => {
		rafId = null;
		observeTargets();
		tryWrite(false);
	});
	timerId = window.setTimeout(() => {
		timerId = null;
		tryWrite(true);
	}, 1500);
}

function syncFromWindow(restoreScroll: boolean): void {
	if (uiSwitchUnwinding) return;
	if (pendingPeerUnwind) {
		finalizePeerUnwind();
		return;
	}
	// Forward or reload can revisit a dismissed layer without its mounted UI.
	if (isStaleOverlayEntry()) {
		window.history.back();
		return;
	}
	const nextPath = readWindowFullPath();
	const state = window.history.state as { pakkiNavIdx?: unknown; pakkiKey?: string } | null;
	const rawIdx = state?.pakkiNavIdx;
	// Closing an overlay's history entry leaves the mounted page at its live scroll position.
	if (rawIdx === currentHistoryIdx && nextPath === currentFullPath) return;
	// replaceState cannot erase forward entries. Ignore abandoned Pakki pages until the next push prunes them.
	if (discardForward && currentHistoryIdx === 0 && state?.pakkiKey && typeof rawIdx === 'number' && Number.isInteger(rawIdx) && rawIdx > 0) {
		window.history.go(-rawIdx);
		return;
	}
	// Capture the outgoing layout before the shell inserts the next page's header.
	window.dispatchEvent(new window.Event('pakki:before-history-restore'));
	cancelPendingRestore();
	currentFullPath = nextPath;
	currentHistoryIdx = typeof rawIdx === 'number' && Number.isFinite(rawIdx) ? rawIdx : 0;
	const targetY = restoreScroll ? (scrollCache.get(getHistoryKey()) ?? 0) : null;
	discardForward = currentHistoryIdx === 0 && isTimelinePath(nextPath);
	if (isTimelinePath(nextPath)) {
		scrollCache.clear();
		if (currentHistoryIdx > 0) {
			navigateTo(nextPath, { mode: 'peer' });
			return;
		}
	}
	pendingScrollTarget = targetY;
	pendingScrollMode = restoreScroll && targetY != null ? 'restore' : null;
	if (pendingScrollMode === 'restore' && shellElement && targetY != null && targetY > 0) {
		shellElement.dataset.pakkiScrollRestoring = 'true';
	}
	updateDocumentTitle();
	notifyRouteListeners();
	const alreadyCommitted = nextPath === committedFullPath;
	if (restoreScroll && shellElement && targetY != null && (!deferRouteScroll || alreadyCommitted)) {
		pendingScrollMode = null;
		scheduleScrollRestore(shellElement, targetY, alreadyCommitted);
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
		discardForward = currentHistoryIdx === 0 && isTimelinePath(currentFullPath);
		window.addEventListener('popstate', () => syncFromWindow(true));
		if (isStaleOverlayEntry()) syncFromWindow(false);
	}
	const pendingUiSwitchRewinds: Array<{ onReady: () => void; isCancelled?: () => boolean }> = [];
	registerUiSwitchHistoryRewind((onReady, isCancelled) => {
		if (isCancelled?.()) return;
		if (uiSwitchUnwinding) {
			pendingUiSwitchRewinds.push({ onReady, isCancelled });
			return;
		}
		clearPendingPeerUnwind();
		setHistoryUnwinding(true);
		const st = window.history.state as { pakkiOverlay?: unknown; pariRecapOpen?: unknown } | null;
		const overlaySteps = (st?.pakkiOverlay != null ? 1 : 0) + (st?.pariRecapOpen === true ? 1 : 0);
		const maxBack = Math.max(0, window.history.length - 1);
		const unwindSteps = Math.min(Math.max(0, currentHistoryIdx) + overlaySteps, maxBack);
		if (unwindSteps <= 0) {
			currentHistoryIdx = 0;
			try {
				window.history.replaceState(null, '', '/');
			} catch {
			}
			setHistoryUnwinding(false);
			onReady();
			return;
		}
		uiSwitchUnwinding = true;
		pendingUiSwitchRewinds.push({ onReady, isCancelled });
		const targetIdx = Math.max(0, currentHistoryIdx - Math.max(0, unwindSteps - overlaySteps));
		let finished = false;
		let timer = 0;
		const finalize = () => {
			if (finished) return;
			finished = true;
			window.clearTimeout(timer);
			window.removeEventListener('popstate', onPopstate);
			uiSwitchUnwinding = false;
			setHistoryUnwinding(false);
			const active = pendingUiSwitchRewinds.splice(0).filter((item) => !item.isCancelled?.());
			if (active.length === 0) {
				syncFromWindow(false);
				return;
			}
			currentHistoryIdx = 0;
			try {
				window.history.replaceState(null, '', '/');
			} catch {
			}
			for (const item of active) {
				item.onReady();
			}
		};
		const onPopstate = (event: PopStateEvent) => {
			const nextState = event.state as { pakkiNavIdx?: unknown; pakkiOverlay?: unknown; pariRecapOpen?: unknown } | null;
			if (nextState?.pakkiOverlay != null || nextState?.pariRecapOpen === true) return;
			const idx = typeof nextState?.pakkiNavIdx === 'number' && Number.isFinite(nextState.pakkiNavIdx)
				? Math.max(0, nextState.pakkiNavIdx)
				: 0;
			if (idx > targetIdx) return;
			finalize();
		};
		window.addEventListener('popstate', onPopstate);
		timer = window.setTimeout(finalize, 800);
		try {
			window.history.go(-unwindSteps);
		} catch {
			finalize();
		}
	});
	updateDocumentTitle();
	return () => {};
}

export function navigateTo(path: string, opts: { mode?: PakkiNavigationMode } = {}): void {
	if (typeof window === 'undefined') return;
	const safeHref = sanitizeNavigationUrl(path, window.location.origin);
	if (!safeHref) return;
	const url = new URL(safeHref);
	const pathname = url.pathname.replace(/\/+$/, '') || '/';
	const normalized = `${url.pathname}${url.search}${url.hash}`;
	pendingNavStartAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
	pendingNavTargetPath = normalized;
	if (url.origin !== window.location.origin || pathname === '/oauth/authorize') {
		window.location.assign(url.origin === window.location.origin ? `${pathname}${url.search}${url.hash}` : url.href);
		return;
	}
	const home = isTimelinePath(normalized);
	const mode = home && (currentHistoryIdx > 0 || opts.mode !== 'replace') ? 'peer' : opts.mode ?? 'push';
	if (mode === 'push' || mode === 'peer') saveCurrentScroll();
	if (home) {
		scrollCache.clear();
		discardForward = true;
	}
	cancelPendingRestore();

	if (pendingPeerUnwind) {
		if (mode === 'peer') {
			pendingPeerUnwind.target = normalized;
			pendingPeerUnwind.depth = 0;
			pendingPeerUnwind.queuedPushes = [];
			currentHistoryIdx = 0;
			pendingScrollTarget = 0;
			pendingScrollMode = 'reset';
		} else if (mode === 'replace') {
			if (pendingPeerUnwind.queuedPushes.length > 0) {
				pendingPeerUnwind.queuedPushes[pendingPeerUnwind.queuedPushes.length - 1] = normalized;
			} else {
				pendingPeerUnwind.target = normalized;
			}
			pendingScrollTarget = null;
			pendingScrollMode = null;
		} else {
			pendingPeerUnwind.queuedPushes.push(normalized);
			currentHistoryIdx = pendingPeerUnwind.depth + pendingPeerUnwind.queuedPushes.length;
			pendingScrollTarget = 0;
			pendingScrollMode = 'reset';
		}
		window.clearTimeout(pendingPeerUnwind.timer);
		pendingPeerUnwind.timer = window.setTimeout(() => finalizePeerUnwind(), 220);
	} else if (mode === 'peer' || (mode === 'replace' && window.history.state?.pakkiOverlay != null)) {
		// Replacing a page must replace the underlying route, not leave it beneath the overlay entry.
		const peer = mode === 'peer';
		const unwindSteps = (peer ? currentHistoryIdx : 0) + (window.history.state?.pakkiOverlay != null ? 1 : 0);
		if (peer) currentHistoryIdx = 0;
		pendingScrollTarget = peer ? 0 : null;
		pendingScrollMode = peer ? 'reset' : null;
		if (unwindSteps > 0) {
			const timer = window.setTimeout(() => finalizePeerUnwind(), 220);
			pendingPeerUnwind = { target: normalized, depth: currentHistoryIdx, queuedPushes: [], timer };
			setHistoryUnwinding(true);
			window.history.go(-unwindSteps);
		} else {
			window.history.replaceState({ pakkiKey: `${normalized}#${Date.now()}`, pakkiNavIdx: 0 }, '', normalized);
			window.dispatchEvent(new window.Event('pakki:history-key-change'));
		}
	} else {
		const nextIdx = mode === 'replace' ? currentHistoryIdx : currentHistoryIdx + 1;
		currentHistoryIdx = nextIdx;
		pendingScrollTarget = mode === 'replace' ? null : 0;
		pendingScrollMode = mode === 'replace' ? null : 'reset';
		if (nextIdx > 0) discardForward = false;
		const state = { pakkiKey: `${normalized}#${Date.now()}`, pakkiNavIdx: nextIdx };
		if (mode === 'replace' || window.history.state?.pakkiOverlay != null) {
			window.history.replaceState(state, '', normalized);
			window.dispatchEvent(new window.Event('pakki:history-key-change'));
		} else {
			window.history.pushState(state, '', normalized);
		}
	}

	currentFullPath = normalized;
	updateDocumentTitle();
	notifyRouteListeners();
	const alreadyCommitted = normalized === committedFullPath;
	if (mode !== 'replace' && shellElement && pendingScrollTarget === 0 && (!deferRouteScroll || alreadyCommitted)) {
		pendingScrollTarget = null;
		pendingScrollMode = null;
		shellElement.scrollTop = 0;
	}
}

export function goBack(): void {
	if (typeof window === 'undefined') return;
	if (pendingPeerUnwind) {
		if (pendingPeerUnwind.queuedPushes.length > 0) {
			pendingPeerUnwind.queuedPushes.pop();
			const backPath = pendingPeerUnwind.queuedPushes.at(-1) ?? pendingPeerUnwind.target;
			currentHistoryIdx = pendingPeerUnwind.depth + pendingPeerUnwind.queuedPushes.length;
			pendingScrollTarget = null;
			currentFullPath = backPath;
			updateDocumentTitle();
			notifyRouteListeners();
		} else {
			navigateTo('/', { mode: 'replace' });
		}
		return;
	}
	if (handleOverlayBack()) return;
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

export function useCurrentFullPath(): string {
	return useSyncExternalStore(subscribeRoute, getCurrentFullPath, getCurrentFullPath);
}
