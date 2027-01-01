/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useSyncExternalStore } from 'react';
import {
	captureVisibleDomAnchor,
	computeAnchorScrollDelta,
	findDomAnchorElement,
	isPinnedAtAxisOrigin,
} from '@@/js/dom-scroll-anchor.js';
import { recordNavSwitch, recordScrollRestore } from '@@/js/telemetry/index.js';
import { handleOverlayBack, isStaleOverlayEntry, setHistoryUnwinding } from './overlay-history.js';
import type { DomScrollAnchor } from '@@/js/dom-scroll-anchor.js';
import type { PakkiNavigationOptions } from '@/runtime/types.js';
import { getPakkiTimelineCacheVersion } from '@/core/entity-store.js';
import { matchPakkiReactRoute } from '@/core/route-registry.js';
import { extractLazyRouteDescriptors } from '@/pages/shared/lazy-route.js';
import {
	clearPakkiEdgeSwipeNavigation,
	consumePakkiEdgeSwipeNavigation,
	initPakkiEdgeSwipeTracker,
	subscribePakkiWheel,
} from '@/core/pakki-motion.js';
import type { PakkiBeforeHistoryRestoreDetail } from '@/core/pakki-motion.js';
import { isTimelinePath } from '@/shell/layout-rules.js';
import { getAccount, getInstance, registerUiSwitchHistoryRewind } from '@/runtime/session.js';
import { sanitizeNavigationUrl } from '@/runtime/safe-url.js';
import { getPakkiStickyTop } from '@/ui/shared-gesture-state.js';

export interface PakkiHistoryScrollEntry {
	readonly scrollTop: number;
	readonly anchor: DomScrollAnchor | null;
	readonly pinnedAtOrigin: boolean;
}

const routeListeners = new Set<() => void>();
const scrollCache = new Map<string, PakkiHistoryScrollEntry>();
const MAX_SCROLL_CACHE_ENTRIES = 200;
const RESTORE_GROWTH_TIMEOUT_MS = 600;
const ANCHOR_SETTLE_GUARD_MS = 400;

const SCROLL_ABORT_EVENTS = ['touchstart', 'pointerdown'] as const;
const SCROLL_ABORT_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);

let pakkiHistoryKeySeq = 0;
let lastTimeline: { key: string; accountId: string | undefined; cacheVersion: number } | null = null;
let shellElement: HTMLElement | null = null;
let deferRouteScroll = false;
let committedFullPath: string | null = null;
let pendingScrollTarget: number | null = null;
let pendingScrollAnchor: DomScrollAnchor | null = null;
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
let pendingPeerUnwind: {
	target: string;
	targetKey: string;
	depth: number;
	queuedPushes: Array<{ path: string; key: string }>;
	timer: number;
} | null = null;
let uiSwitchUnwinding = false;
let staleOverlayUATransition = false;
let discardForward = currentHistoryIdx === 0 && isTimelinePath(currentFullPath);

function allocatePakkiHistoryKey(path: string): string {
	pakkiHistoryKeySeq += 1;
	return `${path}#${Date.now().toString(36)}-${pakkiHistoryKeySeq.toString(36)}`;
}

function readWindowFullPath(): string {
	if (typeof window === 'undefined') return '/';
	return `${window.location.pathname || '/'}${window.location.search}${window.location.hash}`;
}

export function getExplicitPakkiHistoryKey(): string | null {
	if (pendingPeerUnwind) {
		return pendingPeerUnwind.queuedPushes.at(-1)?.key ?? pendingPeerUnwind.targetKey;
	}
	if (typeof window === 'undefined') return null;
	const st = window.history.state as { pakkiKey?: unknown } | null;
	return typeof st?.pakkiKey === 'string' && st.pakkiKey.length > 0 ? st.pakkiKey : null;
}

export function getActivePakkiHistoryKey(): string {
	const explicit = getExplicitPakkiHistoryKey();
	if (explicit) return explicit;
	if (typeof window === 'undefined') return '/';
	return window.location.href || `${window.location.pathname}${window.location.search}`;
}

function getScrollCacheHistoryKey(): string {
	const explicit = getExplicitPakkiHistoryKey();
	if (explicit) return explicit;
	if (typeof window === 'undefined') return '/';
	return `${window.location.pathname}${window.location.search}`;
}

let currentHistoryKey = getScrollCacheHistoryKey();

export function clearPakkiRouterScrollCacheForTest(): void {
	scrollCache.clear();
	lastTimeline = null;
}

function readShellStickyTop(el: HTMLElement): number {
	return getPakkiStickyTop((el.firstElementChild as HTMLElement | null) ?? el, el);
}

function saveCurrentScroll(targetKey = currentHistoryKey): void {
	if (shellElement && !(deferRouteScroll && committedFullPath !== currentFullPath)) {
		const scrollTop = shellElement.scrollTop;
		const stickyStart = readShellStickyTop(shellElement);
		const containerHeight = shellElement.clientHeight || shellElement.getBoundingClientRect().height;
		const rawEndInset = containerHeight > 0 ? containerHeight / 2 : 0;
		const maxEndInset = containerHeight > 0 ? Math.max(0, containerHeight - stickyStart - 48) : 0;
		const anchor = scrollTop > 40
			? captureVisibleDomAnchor({
				container: shellElement,
				root: shellElement,
				axis: 'normal',
				stickyInsetStart: stickyStart,
				stickyInsetEnd: Math.min(rawEndInset, maxEndInset),
			})
			: null;
		const entry: PakkiHistoryScrollEntry = {
			scrollTop,
			anchor,
			pinnedAtOrigin: isPinnedAtAxisOrigin(shellElement, 'normal'),
		};
		scrollCache.delete(targetKey);
		scrollCache.set(targetKey, entry);
		if (isTimelinePath(currentFullPath)) {
			lastTimeline = scrollTop > 0 && !currentFullPath.includes('?')
				? { key: targetKey, accountId: getAccount()?.id, cacheVersion: getPakkiTimelineCacheVersion() }
				: null;
		}
		while (scrollCache.size > MAX_SCROLL_CACHE_ENTRIES) {
			const oldest = scrollCache.keys().next().value;
			if (oldest === undefined) break;
			scrollCache.delete(oldest);
		}
	}
	if (typeof window !== 'undefined') {
		window.dispatchEvent(new window.Event('pakki:before-history-save'));
	}
}

export function getPakkiSavedScrollAnchorId(historyKey?: string | null): string | null {
	const key = historyKey ?? currentHistoryKey;
	const anchor = scrollCache.get(key)?.anchor ?? null;
	return anchor?.itemId ?? anchor?.id ?? null;
}

export function getPendingPakkiRestoreAnchorId(): string | null {
	if (pendingScrollMode !== 'restore' && pendingScrollTarget == null) return null;
	return pendingScrollAnchor?.itemId ?? pendingScrollAnchor?.id ?? null;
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
	pendingScrollAnchor = null;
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

type PendingNavTiming = {
	id: number;
	startedAt: number;
	targetPath: string;
	chunkPromise: Promise<number> | null;
	rafId: number | null;
};

const settledEntryPreloads = new WeakSet<() => Promise<unknown>>();
let nextPendingNavId = 0;
let pendingNavTiming: PendingNavTiming | null = null;
let navVisibilityListenerBound = false;

function nowMs(): number {
	return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function clearPendingNavTiming(): void {
	if (pendingNavTiming?.rafId != null && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
		window.cancelAnimationFrame(pendingNavTiming.rafId);
	}
	pendingNavTiming = null;
}

function ensureNavVisibilityGuard(): void {
	if (navVisibilityListenerBound || typeof window === 'undefined' || typeof window.document?.addEventListener !== 'function') {
		return;
	}
	navVisibilityListenerBound = true;
	window.document.addEventListener('visibilitychange', () => {
		if (window.document?.visibilityState !== 'visible') {
			clearPendingNavTiming();
		}
	});
}

function startPendingNavTiming(targetPath: string): void {
	clearPendingNavTiming();
	ensureNavVisibilityGuard();
	if (typeof window === 'undefined' || (window.document && window.document.visibilityState !== 'visible')) {
		return;
	}
	const unloaded: Array<() => Promise<unknown>> = [];
	const matched = matchPakkiReactRoute(targetPath);
	if (matched) {
		try {
			const rendered = matched.entry.render(matched.params, matched.context);
			for (const descriptor of extractLazyRouteDescriptors(rendered)) {
				if (!descriptor.isLoaded()) {
					unloaded.push(descriptor.preload);
				}
			}
		} catch {
		}
		const entryPreload = matched.entry.preload;
		if (unloaded.length === 0 && entryPreload && !settledEntryPreloads.has(entryPreload)) {
			unloaded.push(() => entryPreload().then((value) => {
				settledEntryPreloads.add(entryPreload);
				return value;
			}));
		}
	}
	const chunkPromise = unloaded.length > 0
		? (() => {
			const chunkStartedAt = nowMs();
			return Promise.all(unloaded.map((fn) => fn())).then(() => Math.max(0, nowMs() - chunkStartedAt));
		})()
		: null;
	pendingNavTiming = {
		id: ++nextPendingNavId,
		startedAt: nowMs(),
		targetPath,
		chunkPromise,
		rafId: null,
	};
}

export function commitRouteScroll(shownFullPath: string): void {
	committedFullPath = shownFullPath;
	if (pendingNavTiming !== null && shownFullPath === currentFullPath) {
		const nav = pendingNavTiming;
		pendingNavTiming = null;
		const isVisible = typeof window === 'undefined' || !window.document || window.document.visibilityState === 'visible';
		if (nav.chunkPromise === null) {
			if (isVisible) {
				recordNavSwitch(nav.targetPath, Math.max(0, nowMs() - nav.startedAt), 0);
			}
		} else if (isVisible) {
			pendingNavTiming = nav;
			void nav.chunkPromise.then((chunkMs) => {
				if (pendingNavTiming !== nav || shownFullPath !== currentFullPath) return;
				const stillVisible = typeof window === 'undefined' || !window.document || window.document.visibilityState === 'visible';
				if (!stillVisible) {
					pendingNavTiming = null;
					return;
				}
				if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
					nav.rafId = window.requestAnimationFrame(() => {
						nav.rafId = null;
						if (pendingNavTiming !== nav || shownFullPath !== currentFullPath) return;
						pendingNavTiming = null;
						if (!window.document || window.document.visibilityState === 'visible') {
							recordNavSwitch(nav.targetPath, Math.max(0, nowMs() - nav.startedAt), chunkMs);
						}
					});
				} else {
					pendingNavTiming = null;
					recordNavSwitch(nav.targetPath, Math.max(0, nowMs() - nav.startedAt), chunkMs);
				}
			}, () => {
				if (pendingNavTiming === nav) {
					pendingNavTiming = null;
				}
			});
		}
	}
	if (shownFullPath !== currentFullPath || !shellElement || pendingScrollTarget == null) return;
	const target = pendingScrollTarget;
	const anchor = pendingScrollAnchor;
	const mode = pendingScrollMode;
	pendingScrollMode = null;
	if (mode === 'restore') {
		scheduleScrollRestore(shellElement, target, true, anchor);
		return;
	}
	if (mode === 'reset' && target === 0) {
		clearShellScrollRestoring(shellElement);
		pendingScrollTarget = null;
		pendingScrollAnchor = null;
		shellElement.scrollTop = 0;
	}
}

export function updateDocumentTitle(pageTitle?: string | null): void {
	if (typeof window === 'undefined') return;
	const meta = getInstance();
	const instanceName = (meta.name != null && meta.name !== '')
		? meta.name
		: (meta.shortName != null && meta.shortName !== '')
			? meta.shortName
			: 'Misskey';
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
	const { target, targetKey, depth, queuedPushes } = pendingPeerUnwind;
	clearPendingPeerUnwind();
	window.history.replaceState({ pakkiKey: targetKey, pakkiNavIdx: depth }, '', target);
	for (const [i, item] of queuedPushes.entries()) {
		window.history.pushState({ pakkiKey: item.key, pakkiNavIdx: depth + i + 1 }, '', item.path);
	}
	currentHistoryIdx = depth + queuedPushes.length;
	currentHistoryKey = queuedPushes.at(-1)?.key ?? targetKey;
	if (currentHistoryIdx) discardForward = false;
	window.dispatchEvent(new window.Event('pakki:history-key-change'));
}

function applyAnchorAlignment(el: HTMLElement, anchor: DomScrollAnchor | null): void {
	if (!anchor) return;
	const stickyStart = readShellStickyTop(el);
	if (findDomAnchorElement(el, anchor.id, undefined, undefined, anchor.itemId) == null) return;
	const delta = computeAnchorScrollDelta({ container: el, root: el, axis: 'normal', stickyInsetStart: stickyStart }, anchor);
	if (delta !== 0) {
		el.scrollTop += delta;
	}
}

function startPostRestoreAnchorGuard(el: HTMLElement, anchor: DomScrollAnchor | null): void {
	if (!anchor || typeof window === 'undefined' || typeof window.ResizeObserver !== 'function') return;
	let active = true;
	let timerId: number | null = null;
	let ro: ResizeObserver | null = null;

	const stopGuard = () => {
		if (!active) return;
		active = false;
		if (timerId !== null) {
			window.clearTimeout(timerId);
			timerId = null;
		}
		ro?.disconnect();
		ro = null;
		unsubscribeWheel();
		for (const evt of SCROLL_ABORT_EVENTS) {
			window.removeEventListener(evt, stopGuard, true);
		}
		window.removeEventListener('keydown', onKey, true);
		if (activeRestoreCleanup === stopGuard) {
			activeRestoreCleanup = null;
		}
	};

	const onKey = (ev: KeyboardEvent) => {
		if (SCROLL_ABORT_KEYS.has(ev.key)) {
			stopGuard();
		}
	};

	activeRestoreCleanup = stopGuard;
	const unsubscribeWheel = subscribePakkiWheel(stopGuard);
	for (const evt of SCROLL_ABORT_EVENTS) {
		window.addEventListener(evt, stopGuard, { capture: true, passive: true });
	}
	window.addEventListener('keydown', onKey, true);

	ro = new window.ResizeObserver(() => {
		if (!active || shellElement !== el) {
			stopGuard();
			return;
		}
		applyAnchorAlignment(el, anchor);
	});
	const guardNodes: Array<Element | null> = [
		el.querySelector('[data-pakki-page-lead]'),
		el.querySelector('[data-pakki-user-profile-card]'),
		el.querySelector('[data-pakki-react-route]'),
		el.firstElementChild,
	];
	const seen = new Set<Element>();
	for (const node of guardNodes) {
		if (node && !seen.has(node)) {
			seen.add(node);
			ro.observe(node);
		}
	}
	timerId = window.setTimeout(stopGuard, ANCHOR_SETTLE_GUARD_MS);
}

function scheduleScrollRestore(
	el: HTMLElement,
	y: number,
	committed = false,
	anchor: DomScrollAnchor | null = null,
): void {
	if (y <= 0 && !anchor) {
		clearShellScrollRestoring(el);
		pendingScrollTarget = null;
		pendingScrollAnchor = null;
		el.scrollTop = 0;
		window.dispatchEvent(new window.Event('pakki:scroll-restored'));
		return;
	}
	const restoreStartedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
	const restorePath = currentFullPath;
	if (committed && Math.max(0, el.scrollHeight - el.clientHeight) >= y - 2) {
		clearShellScrollRestoring(el);
		pendingScrollTarget = null;
		pendingScrollAnchor = null;
		el.scrollTop = y;
		applyAnchorAlignment(el, anchor);
		recordScrollRestore(restorePath, {
			durationMs: Math.max(0, (typeof performance !== 'undefined' ? performance.now() : Date.now()) - restoreStartedAt),
		});
		window.dispatchEvent(new window.Event('pakki:scroll-restored'));
		startPostRestoreAnchorGuard(el, anchor);
		return;
	}
	el.dataset.pakkiScrollRestoring = 'true';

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
		const anchorPresent = anchor != null && findDomAnchorElement(el, anchor.id, undefined, undefined, anchor.itemId) != null;
		if (maxScroll >= y - 2 || anchorPresent || forceClamped) {
			cleanup();
			clearShellScrollRestoring(el);
			pendingScrollTarget = null;
			pendingScrollAnchor = null;
			el.scrollTop = forceClamped && !anchorPresent && el.scrollHeight > 0 ? Math.min(y, maxScroll) : y;
			applyAnchorAlignment(el, anchor);
			recordScrollRestore(restorePath, {
				durationMs: Math.max(0, (typeof performance !== 'undefined' ? performance.now() : Date.now()) - restoreStartedAt),
			});
			window.dispatchEvent(new window.Event('pakki:scroll-restored'));
			startPostRestoreAnchorGuard(el, anchor);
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
			pendingScrollAnchor = null;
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
	}, RESTORE_GROWTH_TIMEOUT_MS);
}

function syncFromWindow(restoreScroll: boolean, event?: PopStateEvent): void {
	const hijackedSwipe = event != null ? consumePakkiEdgeSwipeNavigation() : false;
	const eventHasUATransition = Boolean(event?.hasUAVisualTransition) || hijackedSwipe;
	if (uiSwitchUnwinding) {
		staleOverlayUATransition = false;
		return;
	}
	if (pendingPeerUnwind) {
		staleOverlayUATransition = false;
		finalizePeerUnwind();
		return;
	}
	if (isStaleOverlayEntry()) {
		if (eventHasUATransition) staleOverlayUATransition = true;
		window.history.back();
		return;
	}
	const hasUAVisualTransition = eventHasUATransition || staleOverlayUATransition;
	staleOverlayUATransition = false;
	const nextPath = readWindowFullPath();
	const state = window.history.state as { pakkiNavIdx?: unknown; pakkiKey?: string } | null;
	const rawIdx = state?.pakkiNavIdx;
	if (rawIdx === currentHistoryIdx && nextPath === currentFullPath) return;
	if (discardForward && currentHistoryIdx === 0 && state?.pakkiKey && typeof rawIdx === 'number' && Number.isInteger(rawIdx) && rawIdx > 0) {
		window.history.go(-rawIdx);
		return;
	}
	const outgoingHistoryKey = currentHistoryKey;
	saveCurrentScroll(outgoingHistoryKey);
	window.dispatchEvent(new window.CustomEvent<PakkiBeforeHistoryRestoreDetail>('pakki:before-history-restore', {
		detail: { hasUAVisualTransition },
	}));
	cancelPendingRestore();
	currentFullPath = nextPath;
	currentHistoryIdx = typeof rawIdx === 'number' && Number.isFinite(rawIdx) ? rawIdx : 0;
	currentHistoryKey = getScrollCacheHistoryKey();
	if (isTimelinePath(nextPath) && currentHistoryIdx > 0) {
		navigateTo(nextPath, { mode: 'peer' });
		return;
	}
	startPendingNavTiming(nextPath);
	publishHistoryRoute(restoreScroll, scrollCache.get(currentHistoryKey));
}

function publishHistoryRoute(restoreScroll: boolean, savedEntry?: PakkiHistoryScrollEntry): void {
	const targetY = restoreScroll ? (savedEntry?.scrollTop ?? 0) : null;
	const targetAnchor = restoreScroll ? (savedEntry?.anchor ?? null) : null;
	pendingScrollTarget = targetY;
	pendingScrollAnchor = targetAnchor;
	pendingScrollMode = restoreScroll ? 'restore' : null;
	if (shellElement && targetY != null && targetY > 0) {
		shellElement.dataset.pakkiScrollRestoring = 'true';
	}
	updateDocumentTitle();
	notifyRouteListeners();
	const alreadyCommitted = currentFullPath === committedFullPath;
	if (pendingScrollMode === 'restore' && shellElement && targetY != null && (!deferRouteScroll || alreadyCommitted)) {
		pendingScrollMode = null;
		scheduleScrollRestore(shellElement, targetY, alreadyCommitted, targetAnchor);
	}
}

export function initRouter(): () => void {
	if (typeof window !== 'undefined') {
		initPakkiEdgeSwipeTracker();
		currentFullPath = readWindowFullPath();
		const existing = window.history.state as Record<string, unknown> | null;
		if (!popstateBound) {
			popstateBound = true;
			if (typeof existing?.pakkiNavIdx !== 'number') {
				window.history.replaceState(
					{ ...(existing && typeof existing === 'object' ? existing : {}), pakkiKey: `${currentFullPath}#0`, pakkiNavIdx: 0 },
					'',
					currentFullPath,
				);
				currentHistoryIdx = 0;
			}
			discardForward = currentHistoryIdx === 0 && isTimelinePath(currentFullPath);
			window.addEventListener('popstate', (event) => syncFromWindow(true, event));
			if (isStaleOverlayEntry()) syncFromWindow(false);
		}
		currentHistoryKey = getScrollCacheHistoryKey();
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
			} catch (err) {
				void err;
			}
			currentHistoryKey = getScrollCacheHistoryKey();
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
			} catch (err) {
				void err;
			}
			currentHistoryKey = getScrollCacheHistoryKey();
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

export function navigateTo(path: string, opts: PakkiNavigationOptions = {}): void {
	if (typeof window === 'undefined') return;
	staleOverlayUATransition = false;
	clearPakkiEdgeSwipeNavigation();
	const safeHref = sanitizeNavigationUrl(path, window.location.origin);
	if (!safeHref) return;
	const url = new URL(safeHref);
	const pathname = url.pathname.replace(/\/+$/, '') || '/';
	const normalized = `${url.pathname}${url.search}${url.hash}`;
	startPendingNavTiming(normalized);
	if (url.origin !== window.location.origin || pathname === '/oauth/authorize') {
		window.location.assign(url.origin === window.location.origin ? `${pathname}${url.search}${url.hash}` : url.href);
		return;
	}
	const home = isTimelinePath(normalized);
	const mode = home && (currentHistoryIdx > 0 || opts.mode !== 'replace') ? 'peer' : opts.mode ?? 'push';
	if (mode === 'push' || mode === 'peer') saveCurrentScroll(currentHistoryKey);
	const timeline = home && opts.restoreTimeline && lastTimeline
		&& lastTimeline.accountId === getAccount()?.id && lastTimeline.cacheVersion === getPakkiTimelineCacheVersion()
		? lastTimeline : null;
	const savedScroll = timeline && scrollCache.get(timeline.key);
	if (home) {
		scrollCache.clear();
		lastTimeline = null;
		discardForward = true;
	}
	cancelPendingRestore();
	const nextAllocatedKey = savedScroll ? timeline.key : allocatePakkiHistoryKey(normalized);

	if (pendingPeerUnwind) {
		if (mode === 'peer') {
			pendingPeerUnwind.target = normalized;
			pendingPeerUnwind.targetKey = nextAllocatedKey;
			pendingPeerUnwind.depth = 0;
			pendingPeerUnwind.queuedPushes = [];
			currentHistoryIdx = 0;
			currentHistoryKey = nextAllocatedKey;
			pendingScrollTarget = 0;
			pendingScrollMode = 'reset';
		} else if (mode === 'replace') {
			if (pendingPeerUnwind.queuedPushes.length > 0) {
				pendingPeerUnwind.queuedPushes[pendingPeerUnwind.queuedPushes.length - 1] = {
					path: normalized,
					key: nextAllocatedKey,
				};
			} else {
				pendingPeerUnwind.target = normalized;
				pendingPeerUnwind.targetKey = nextAllocatedKey;
			}
			currentHistoryKey = nextAllocatedKey;
			pendingScrollTarget = null;
			pendingScrollMode = null;
			window.dispatchEvent(new window.Event('pakki:history-key-change'));
		} else {
			pendingPeerUnwind.queuedPushes.push({ path: normalized, key: nextAllocatedKey });
			currentHistoryIdx = pendingPeerUnwind.depth + pendingPeerUnwind.queuedPushes.length;
			currentHistoryKey = nextAllocatedKey;
			pendingScrollTarget = 0;
			pendingScrollMode = 'reset';
		}
		window.clearTimeout(pendingPeerUnwind.timer);
		pendingPeerUnwind.timer = window.setTimeout(() => finalizePeerUnwind(), 220);
	} else if (mode === 'peer' || (mode === 'replace' && window.history.state?.pakkiOverlay != null)) {
		const peer = mode === 'peer';
		const unwindSteps = (peer ? currentHistoryIdx : 0) + (window.history.state?.pakkiOverlay != null ? 1 : 0);
		if (peer) currentHistoryIdx = 0;
		pendingScrollTarget = peer ? 0 : null;
		pendingScrollMode = peer ? 'reset' : null;
		currentHistoryKey = nextAllocatedKey;
		if (unwindSteps > 0) {
			const timer = window.setTimeout(() => finalizePeerUnwind(), 220);
			pendingPeerUnwind = {
				target: normalized,
				targetKey: nextAllocatedKey,
				depth: currentHistoryIdx,
				queuedPushes: [],
				timer,
			};
			setHistoryUnwinding(true);
			window.history.go(-unwindSteps);
		} else {
			window.history.replaceState({ pakkiKey: nextAllocatedKey, pakkiNavIdx: 0 }, '', normalized);
			window.dispatchEvent(new window.Event('pakki:history-key-change'));
		}
	} else {
		const nextIdx = mode === 'replace' ? currentHistoryIdx : currentHistoryIdx + 1;
		currentHistoryIdx = nextIdx;
		pendingScrollTarget = mode === 'replace' ? null : 0;
		pendingScrollMode = mode === 'replace' ? null : 'reset';
		if (nextIdx > 0) discardForward = false;
		const state = { pakkiKey: nextAllocatedKey, pakkiNavIdx: nextIdx };
		currentHistoryKey = nextAllocatedKey;
		if (mode === 'replace' || window.history.state?.pakkiOverlay != null) {
			window.history.replaceState(state, '', normalized);
			window.dispatchEvent(new window.Event('pakki:history-key-change'));
		} else {
			window.history.pushState(state, '', normalized);
		}
	}

	currentFullPath = normalized;
	if (savedScroll) {
		publishHistoryRoute(true, savedScroll);
		return;
	}
	updateDocumentTitle();
	notifyRouteListeners();
	const alreadyCommitted = normalized === committedFullPath;
	if (mode !== 'replace' && shellElement && pendingScrollTarget === 0 && (!deferRouteScroll || alreadyCommitted)) {
		pendingScrollTarget = null;
		pendingScrollAnchor = null;
		pendingScrollMode = null;
		shellElement.scrollTop = 0;
	}
}

export function goBack(): void {
	if (typeof window === 'undefined') return;
	staleOverlayUATransition = false;
	clearPakkiEdgeSwipeNavigation();
	if (pendingPeerUnwind) {
		if (pendingPeerUnwind.queuedPushes.length > 0) {
			pendingPeerUnwind.queuedPushes.pop();
			const lastQueued = pendingPeerUnwind.queuedPushes.at(-1);
			const backPath = lastQueued?.path ?? pendingPeerUnwind.target;
			currentHistoryIdx = pendingPeerUnwind.depth + pendingPeerUnwind.queuedPushes.length;
			currentHistoryKey = lastQueued?.key ?? pendingPeerUnwind.targetKey;
			pendingScrollTarget = null;
			pendingScrollAnchor = null;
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
