/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { host as localHost } from '@@/js/config.js';
import {
	buildNoteIntentCacheKey,
	buildUserIntentCacheKey,
	canRunIntentDataPrefetch,
	isSameIntentPathname,
	parseIntentPrefetchTarget,
	stripPathQueryAndHash,
} from '@@/js/intent-data-prefetch.js';
import {
	createApiBusyMonitor,
	createUserActivityMonitor,
	createWarmupScheduler,
} from '@@/js/warmup-scheduler.js';
import { recordTelemetryCounter } from '@@/js/telemetry/index.js';
import type {
	ApiBusyMonitor,
	ChunkedCpuJobSpec,
	UserActivityMonitor,
	WarmupPriority,
	WarmupScheduler,
	WarmupTaskSpec,
} from '@@/js/warmup-scheduler.js';
import type * as Misskey from 'misskey-js';
import { normalizeAsciiHost } from '../mfm/instance-info.js';
import { getPendingPakkiForegroundApiCount, subscribePakkiForegroundApiCount } from '../runtime/api.js';
import { getPref } from '../runtime/preferences.js';
import { getAccount, subscribeSession } from '../runtime/session.js';
import { extractLazyRoutePreloaders } from '../pages/shared/lazy-route.js';
import { onPakkiApiRuntimeReset, pakkiApi, pakkiIntentPrefetchStore } from './api-client.js';
import {
	registerPakkiTimelineCachePurgeHandler,
	subscribePakkiNoteDeleted,
	subscribePakkiTimelineCacheInvalidation,
} from './entity-store.js';
import { matchPakkiReactRoute } from './route-registry.js';

const EXCLUDED_IDLE_ROUTE_PREFIXES = [
	'/admin',
	'/pari-dash',
	'/bubble-game',
	'/reversi',
	'/clicker',
	'/games',
	'/api-console',
	'/scratchpad',
	'/theme-editor',
	'/debug',
] as const;

let activeScheduler: WarmupScheduler | null = null;
let activeUserActivity: UserActivityMonitor | null = null;
let activeApiBusy: ApiBusyMonitor | null = null;
let unsubscribeApiCount: (() => void) | null = null;
let unsubscribeNoteDeleted: (() => void) | null = null;
let bootManaged = false;
let activeIdleWarmupHolds = 0;
const settledRouteLoaders = new WeakSet<() => Promise<unknown>>();
const NAV_DATA_PREFETCH_COOLDOWN_MS = 15_000;
const navIntentCooldownByKey = new Map<string, number>();
let navIntentListenersBound = false;
let lastNavIntentAccountId: string | null = null;

function clearNavIntentState(): void {
	navIntentCooldownByKey.clear();
	pakkiIntentPrefetchStore.clear();
}

function ensureNavIntentListeners(): void {
	if (navIntentListenersBound) return;
	navIntentListenersBound = true;
	lastNavIntentAccountId = getAccount()?.id ?? null;
	subscribePakkiTimelineCacheInvalidation(clearNavIntentState);
	registerPakkiTimelineCachePurgeHandler(clearNavIntentState);
	onPakkiApiRuntimeReset(clearNavIntentState);
	subscribeSession(() => {
		const nextId = getAccount()?.id ?? null;
		if (nextId !== lastNavIntentAccountId) {
			lastNavIntentAccountId = nextId;
			clearNavIntentState();
		}
	});
}

function buildExploreFeaturedIntentKey(accountId: string | null): string {
	return `${accountId ?? 'guest'}\0notes/featured\0` + '10';
}

function buildNotificationsIntentKey(accountId: string, endpoint: 'i/notifications-grouped' | 'i/notifications'): string {
	return `${accountId}\0${endpoint}\0` + '20';
}

export function isPakkiRouteLoaderSettled(fn: () => Promise<unknown>): boolean {
	return settledRouteLoaders.has(fn);
}

async function runTrackedRouteLoader(loader: () => Promise<unknown>): Promise<void> {
	await loader();
	settledRouteLoaders.add(loader);
}

function mapLegacyPriority(priority: 0 | 1 | 2): Exclude<WarmupPriority, 0> {
	if (priority === 0) return 1;
	if (priority === 1) return 2;
	return 3;
}

function getScheduler(): WarmupScheduler {
	if (activeScheduler) return activeScheduler;
	const notify = () => activeScheduler?.notifyStateChanged();
	activeUserActivity = createUserActivityMonitor({ cooldownMs: 300, onIdle: notify });
	activeApiBusy = createApiBusyMonitor({
		getInFlightCount: () => getPendingPakkiForegroundApiCount() + activeIdleWarmupHolds,
		cooldownMs: 250,
		onIdle: notify,
	});
	unsubscribeApiCount = subscribePakkiForegroundApiCount(() => {
		activeApiBusy?.notifyCountChanged();
	});
	if (!unsubscribeNoteDeleted && typeof subscribePakkiNoteDeleted === 'function') {
		unsubscribeNoteDeleted = subscribePakkiNoteDeleted(() => {
			pakkiIntentPrefetchStore.clear();
		});
	}
	activeScheduler = createWarmupScheduler({
		initialDelayMs: 1500,
		defaultInterTaskDelayMs: 100,
		idleCallbackTimeoutMs: 2000,
		isApiBusy: () => activeApiBusy?.isBusy() ?? false,
		isUserActive: () => activeUserActivity?.isActive() ?? false,
		onBootGateTimeout: () => recordTelemetryCounter('boot_gate_timeout', 'global', 1),
	});
	return activeScheduler;
}

export function isExcludedFromIdleRouteWarmup(fullPath: string): boolean {
	const pathname = (fullPath.split('?')[0]?.split('#')[0] || '/').replace(/\/+$/, '') || '/';
	return EXCLUDED_IDLE_ROUTE_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

function resolvePakkiRouteLoaders(fullPath: string): { id: string; loaders: Array<() => Promise<unknown>> } | null {
	const matched = matchPakkiReactRoute(fullPath);
	if (!matched) return null;
	const loaders: Array<() => Promise<unknown>> = [];
	if (matched.entry.preload) {
		loaders.push(matched.entry.preload);
	}
	try {
		const rendered = matched.entry.render(matched.params, matched.context);
		for (const fn of extractLazyRoutePreloaders(rendered)) {
			loaders.push(fn);
		}
	} catch {
	}
	if (loaders.length === 0) return null;
	return { id: matched.entry.id, loaders };
}

function normalizePakkiIntentHost(rawHost: string | null): string | null {
	if (!rawHost) return null;
	const ascii = normalizeAsciiHost(rawHost);
	if (!ascii) return null;
	const localAscii = normalizeAsciiHost(localHost);
	if (localAscii && ascii === localAscii) return null;
	return ascii;
}

function buildPakkiIntentDataSpec(fullPath: string): {
	taskId: string;
	run: () => Promise<void>;
} | null {
	if (!fullPath) return null;
	const target = parseIntentPrefetchTarget(fullPath);
	const account = getAccount();
	const accountId = account?.id ?? null;
	if (!target) {
		ensureNavIntentListeners();
		const qIdx = fullPath.indexOf('?');
		const hashIdx = fullPath.indexOf('#');
		const rawQuery = qIdx >= 0
			? fullPath.slice(qIdx + 1, hashIdx >= 0 && hashIdx > qIdx ? hashIdx : undefined)
			: '';
		const query = new URLSearchParams(rawQuery);
		const cleanPath = stripPathQueryAndHash(fullPath).replace(/\/+$/, '') || '/';
		if (cleanPath === '/explore') {
			const tab = query.get('tab');
			if ((tab == null || tab === 'featured') && !query.has('tag')) {
				const cacheKey = buildExploreFeaturedIntentKey(accountId);
				return {
					taskId: `intent:data:explore:${accountId ?? 'guest'}`,
					run: async () => {
						if (isSameIntentPathname(fullPath) || !canRunIntentDataPrefetch()) return;
						const now = Date.now();
						const lastTs = navIntentCooldownByKey.get(cacheKey);
						if (!pakkiIntentPrefetchStore.has(cacheKey) && lastTs != null && now - lastTs < NAV_DATA_PREFETCH_COOLDOWN_MS) {
							return;
						}
						navIntentCooldownByKey.set(cacheKey, now);
						await pakkiIntentPrefetchStore.prefetch(cacheKey, () => pakkiApi<Misskey.entities.Note[]>(
							'notes/featured',
							{ limit: 10 },
							undefined,
							undefined,
							{ silent: true },
						)).catch(() => {
							navIntentCooldownByKey.delete(cacheKey);
						});
					},
				};
			}
			return null;
		}
		if (cleanPath === '/my/notifications' && accountId != null) {
			const tab = query.get('tab');
			if ((tab == null || tab === 'all') && !query.has('type') && !query.has('types') && !query.has('includeTypes')) {
				const endpoint = getPref('useGroupedNotifications') !== false ? 'i/notifications-grouped' : 'i/notifications';
				const cacheKey = buildNotificationsIntentKey(accountId, endpoint);
				const cooldownKey = `${cacheKey}:${account?.hasUnreadNotification ? 1 : 0}:${account?.unreadNotificationsCount ?? 0}`;
				return {
					taskId: `intent:data:notifications:${accountId}:${endpoint}`,
					run: async () => {
						if (isSameIntentPathname(fullPath) || !canRunIntentDataPrefetch()) return;
						const now = Date.now();
						const lastTs = navIntentCooldownByKey.get(cooldownKey);
						if (!pakkiIntentPrefetchStore.has(cacheKey) && lastTs != null && now - lastTs < NAV_DATA_PREFETCH_COOLDOWN_MS) {
							return;
						}
						navIntentCooldownByKey.set(cooldownKey, now);
						await pakkiIntentPrefetchStore.prefetch(cacheKey, () => pakkiApi<Misskey.entities.Notification[]>(
							endpoint,
							{ excludeDirectMessages: true, markAsRead: false, limit: 20 },
							undefined,
							undefined,
							{ silent: true },
						)).catch(() => {
							navIntentCooldownByKey.delete(cooldownKey);
						});
					},
				};
			}
		}
		return null;
	}

	if (target.kind === 'note') {
		const cacheKey = buildNoteIntentCacheKey(accountId, target.noteId, target.forceClips);
		return {
			taskId: `intent:data:note:${accountId ?? 'guest'}:${target.noteId}:${target.forceClips ? '1' : '0'}`,
			run: async () => {
				if (isSameIntentPathname(fullPath) || !canRunIntentDataPrefetch()) return;
				await pakkiIntentPrefetchStore.prefetch(cacheKey, () => pakkiApi<Misskey.Endpoints['notes/detail']['res']>(
					'notes/detail',
					{ noteId: target.noteId, forceClips: target.forceClips },
					undefined,
					undefined,
					{ silent: true, deferIngest: true },
				)).catch(() => {});
			},
		};
	}

	const normalizedHost = normalizePakkiIntentHost(target.host);
	const cacheKey = buildUserIntentCacheKey(accountId, target.username, normalizedHost, 10, 0);
	return {
		taskId: `intent:data:user:${accountId ?? 'guest'}:${target.username.toLowerCase()}@${normalizedHost ?? ''}`,
		run: async () => {
			if (isSameIntentPathname(fullPath) || !canRunIntentDataPrefetch()) return;
			await pakkiIntentPrefetchStore.prefetch(cacheKey, () => pakkiApi<Misskey.Endpoints['users/detail']['res']>(
				'users/detail',
				{ username: target.username, host: normalizedHost, notesLimit: 10, filesLimit: 0, skipViewCount: true },
				undefined,
				undefined,
				{ silent: true },
			)).catch(() => {});
		},
	};
}

function resolvePakkiIntentDataSpec(fullPath: string): {
	taskId: string;
	run: () => Promise<void>;
} | null {
	if (!fullPath || isSameIntentPathname(fullPath)) return null;
	return buildPakkiIntentDataSpec(fullPath);
}

export function fetchPakkiNoteDetailWithIntent(
	params: { noteId: string; forceClips: boolean },
	options?: { bypassIntentCache?: boolean },
): Promise<Misskey.Endpoints['notes/detail']['res']> {
	const key = buildNoteIntentCacheKey(getAccount()?.id ?? null, params.noteId, params.forceClips);
	return pakkiIntentPrefetchStore.consumeOrFetch(
		key,
		() => pakkiApi<Misskey.Endpoints['notes/detail']['res']>(
			'notes/detail',
			{ noteId: params.noteId, forceClips: params.forceClips },
			undefined,
			undefined,
			{ deferIngest: true },
		),
		{ bypassCache: options?.bypassIntentCache },
	);
}

export function fetchPakkiUserDetailWithIntent(
	params: { username: string; host: string | null; notesLimit: number; filesLimit: number },
	options?: { bypassIntentCache?: boolean },
): Promise<Misskey.Endpoints['users/detail']['res']> {
	const accountId = getAccount()?.id ?? null;
	const key = buildUserIntentCacheKey(accountId, params.username, params.host, params.notesLimit, params.filesLimit);
	return pakkiIntentPrefetchStore.consumeOrFetch(
		key,
		() => pakkiApi<Misskey.Endpoints['users/detail']['res']>('users/detail', params),
		{
			bypassCache: options?.bypassIntentCache,
			onPrefetchConsumed: (value) => {
				if (value?.user?.host === null && value.user.id !== accountId) {
					enqueuePakkiWarmup({
						id: `page:user-view:${value.user.id}`,
						group: 'page:user-view',
						lane: 'idle',
						priority: 3,
						mode: 'repeatable',
						resource: 'network',
						allowOnSaveData: false,
						run: async (signal) => {
							await pakkiApi('users/show', { userId: value.user.id }, signal, undefined, {
								silent: true,
								priority: 'low',
							}).catch(() => {});
						},
					});
				}
			},
		},
	);
}

export function consumePakkiPrimaryNavIntent<T>(
	endpoint: string,
	params: Record<string, unknown>,
	signal?: AbortSignal,
): Promise<T[]> | null {
	ensureNavIntentListeners();
	const accountId = getAccount()?.id ?? null;
	let key: string | null = null;
	if (endpoint === 'notes/featured') {
		const onlyLimit10 = params.limit === 10
			&& Object.keys(params).every((k) => k === 'limit' || params[k] === undefined);
		if (onlyLimit10) {
			key = buildExploreFeaturedIntentKey(accountId);
		}
	} else if (
		(endpoint === 'i/notifications-grouped' || endpoint === 'i/notifications')
		&& accountId != null
	) {
		const isDefaultParams = params.limit === 20
			&& params.excludeDirectMessages === true
			&& params.markAsRead === false
			&& Object.keys(params).every((k) => k === 'limit' || k === 'excludeDirectMessages' || k === 'markAsRead' || params[k] === undefined);
		if (isDefaultParams) {
			key = buildNotificationsIntentKey(accountId, endpoint);
		}
	}
	if (!key || !pakkiIntentPrefetchStore.has(key)) return null;
	const shared = pakkiIntentPrefetchStore.consumeOrFetch<T[]>(
		key,
		() => pakkiApi<T[]>(endpoint, params, signal),
	);
	if (!signal) return shared;
	if (signal.aborted) {
		return Promise.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
	}
	return new Promise<T[]>((resolve, reject) => {
		const onAbort = () => reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
		signal.addEventListener('abort', onAbort, { once: true });
		shared.then(
			(val) => {
				signal.removeEventListener('abort', onAbort);
				resolve(val);
			},
			(err) => {
				signal.removeEventListener('abort', onAbort);
				reject(err);
			},
		);
	});
}

export function prefetchPakkiRouteChunks(fullPath: string): void {
	if (!fullPath || !fullPath.startsWith('/') || !canRunIntentDataPrefetch()) return;
	const resolved = resolvePakkiRouteLoaders(fullPath);
	if (!resolved) return;
	const scheduler = getScheduler();
	resolved.loaders.forEach((loader, idx) => {
		void scheduler.prefetchOnPress(`route:${resolved.id}:${idx}`, {
			group: 'intent:nav',
			mode: 'once',
			resource: 'network',
			run: () => runTrackedRouteLoader(loader),
		});
	});
}

export function prefetchPakkiRouteChunksOnHover(fullPath: string): void {
	if (!fullPath || !fullPath.startsWith('/') || !canRunIntentDataPrefetch()) return;
	const resolved = resolvePakkiRouteLoaders(fullPath);
	if (!resolved) return;
	const scheduler = getScheduler();
	resolved.loaders.forEach((loader, idx) => {
		scheduler.prefetchOnHover(`route:${resolved.id}:${idx}`, {
			group: 'intent:nav',
			mode: 'once',
			resource: 'network',
			run: () => runTrackedRouteLoader(loader),
		}, 80);
	});
}

export function cancelPakkiRouteChunksOnHover(fullPath: string): void {
	if (!fullPath || !fullPath.startsWith('/') || !activeScheduler) return;
	const resolved = resolvePakkiRouteLoaders(fullPath);
	if (!resolved) return;
	resolved.loaders.forEach((_loader, idx) => {
		activeScheduler?.cancelHover(`route:${resolved.id}:${idx}`);
	});
}

export function prefetchPakkiRoute(fullPath: string): void {
	if (!fullPath || !fullPath.startsWith('/')) return;
	if (canRunIntentDataPrefetch()) {
		const dataSpec = resolvePakkiIntentDataSpec(fullPath);
		if (dataSpec) {
			void getScheduler().prefetchOnPress(dataSpec.taskId, {
				group: 'intent:data',
				mode: 'repeatable',
				resource: 'network',
				run: dataSpec.run,
			});
		}
	}
	const resolved = resolvePakkiRouteLoaders(fullPath);
	if (!resolved) return;
	const scheduler = getScheduler();
	resolved.loaders.forEach((loader, idx) => {
		void scheduler.prefetchOnPress(`route:${resolved.id}:${idx}`, {
			group: 'intent:nav',
			mode: 'once',
			resource: 'network',
			run: () => runTrackedRouteLoader(loader),
		});
	});
}

export function prefetchPakkiRouteOnHover(fullPath: string): void {
	if (!fullPath || !fullPath.startsWith('/')) return;
	if (canRunIntentDataPrefetch()) {
		const dataSpec = resolvePakkiIntentDataSpec(fullPath);
		if (dataSpec) {
			getScheduler().prefetchOnHover(dataSpec.taskId, {
				group: 'intent:data',
				mode: 'repeatable',
				resource: 'network',
				run: dataSpec.run,
			}, 120);
		}
	}
	const resolved = resolvePakkiRouteLoaders(fullPath);
	if (!resolved) return;
	const scheduler = getScheduler();
	resolved.loaders.forEach((loader, idx) => {
		scheduler.prefetchOnHover(`route:${resolved.id}:${idx}`, {
			group: 'intent:nav',
			mode: 'once',
			resource: 'network',
			run: () => runTrackedRouteLoader(loader),
		}, 80);
	});
}

export function cancelPakkiRouteOnHover(fullPath: string): void {
	if (!fullPath || !fullPath.startsWith('/')) return;
	const dataSpec = buildPakkiIntentDataSpec(fullPath);
	if (dataSpec) {
		activeScheduler?.cancelHover(dataSpec.taskId);
	}
	cancelPakkiRouteChunksOnHover(fullPath);
}

export function enqueuePakkiRouteWarmup(fullPath: string, priority: 0 | 1 | 2 = 1): void {
	if (!fullPath || !fullPath.startsWith('/')) return;
	if (isExcludedFromIdleRouteWarmup(fullPath)) return;
	const resolved = resolvePakkiRouteLoaders(fullPath);
	if (!resolved) return;
	const scheduler = getScheduler();
	const mapped = mapLegacyPriority(priority);
	resolved.loaders.forEach((loader, idx) => {
		scheduler.enqueue({
			id: `route:${resolved.id}:${idx}`,
			group: 'warmup:routes',
			lane: 'idle',
			priority: mapped,
			mode: 'once',
			resource: 'network',
			run: () => runTrackedRouteLoader(loader),
		});
	});
}

export function enqueuePakkiTaskWarmup(
	id: string,
	loader: () => Promise<unknown>,
	priority: 0 | 1 | 2 = 0,
): void {
	getScheduler().enqueue({
		id,
		group: 'warmup:overlays',
		lane: 'idle',
		priority: mapLegacyPriority(priority),
		mode: 'once',
		resource: 'network',
		run: async () => {
			await loader();
		},
	});
}

export function prefetchPakkiOverlayOnHover(id: string, loader: () => Promise<unknown>): void {
	getScheduler().prefetchOnHover(id, {
		group: 'warmup:overlays',
		mode: 'once',
		resource: 'network',
		run: async () => {
			await loader();
		},
	}, 80);
}

export function prefetchPakkiOverlayOnPress(id: string, loader: () => Promise<unknown>): Promise<void> {
	return getScheduler().prefetchOnPress(id, {
		group: 'warmup:overlays',
		mode: 'once',
		resource: 'network',
		run: async () => {
			await loader();
		},
	});
}

export function enqueuePakkiWarmup(spec: WarmupTaskSpec): void {
	getScheduler().enqueue(spec);
}

export function enqueuePakkiChunkedCpu<T>(spec: ChunkedCpuJobSpec<T>): void {
	getScheduler().enqueueChunkedCpu(spec);
}

export function cancelPakkiWarmup(id: string): void {
	activeScheduler?.cancel(id);
}

export function cancelPakkiWarmupGroup(groupPrefix: string): void {
	activeScheduler?.cancelGroup(groupPrefix);
}

export function armPakkiBootGate(fallbackTimeoutMs = 3000): void {
	bootManaged = true;
	getScheduler().armBootGate(fallbackTimeoutMs);
}

export function holdPakkiBootGate(id: string): () => void {
	return getScheduler().holdBootGate(id);
}

export function markPakkiBootSettled(): void {
	getScheduler().markBootSettled();
}

export function onPakkiBootSettled(listener: () => void): () => void {
	if (!bootManaged || !activeScheduler || !activeScheduler.isBootGatePending()) {
		listener();
		return () => {};
	}
	return activeScheduler.onBootSettled(listener);
}

export function isPakkiBootGatePending(): boolean {
	return activeScheduler?.isBootGatePending() ?? false;
}

export function isPakkiBootManaged(): boolean {
	return bootManaged;
}

export function holdPakkiIdleWarmup(): () => void {
	activeIdleWarmupHolds += 1;
	activeApiBusy?.notifyCountChanged();
	let released = false;
	return () => {
		if (released) return;
		released = true;
		activeIdleWarmupHolds = Math.max(0, activeIdleWarmupHolds - 1);
		activeApiBusy?.notifyCountChanged();
	};
}

export function schedulePakkiPostRenderIdle(task: () => void, timeoutMs = 1200): () => void {
	if (typeof window === 'undefined') {
		task();
		return () => {};
	}
	let cancelled = false;
	let rafId: number | null = null;
	let idleId: number | null = null;
	let timerId: number | null = null;
	const run = () => {
		if (cancelled) return;
		cancelled = true;
		task();
	};
	const enqueueIdle = () => {
		rafId = null;
		if (cancelled) return;
		if (typeof window.requestIdleCallback === 'function') {
			idleId = window.requestIdleCallback(() => {
				idleId = null;
				run();
			}, { timeout: timeoutMs });
		} else {
			timerId = window.setTimeout(() => {
				timerId = null;
				run();
			}, 120);
		}
	};
	if (typeof window.requestAnimationFrame === 'function') {
		rafId = window.requestAnimationFrame(enqueueIdle);
	} else {
		enqueueIdle();
	}
	return () => {
		if (cancelled) return;
		cancelled = true;
		if (rafId !== null && typeof window.cancelAnimationFrame === 'function') {
			window.cancelAnimationFrame(rafId);
		}
		if (idleId !== null && typeof window.cancelIdleCallback === 'function') {
			window.cancelIdleCallback(idleId);
		}
		if (timerId !== null) {
			window.clearTimeout(timerId);
		}
	};
}

export function disposePakkiWarmup(): void {
	bootManaged = false;
	activeIdleWarmupHolds = 0;
	navIntentCooldownByKey.clear();
	unsubscribeNoteDeleted?.();
	unsubscribeNoteDeleted = null;
	unsubscribeApiCount?.();
	unsubscribeApiCount = null;
	activeApiBusy?.dispose();
	activeApiBusy = null;
	activeUserActivity?.dispose();
	activeUserActivity = null;
	if (!activeScheduler) return;
	activeScheduler.dispose();
	activeScheduler = null;
}
