/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { isRef, watch } from 'vue';
import * as Misskey from 'misskey-js';
import { host as localHost } from '@@/js/config.js';
import {
	buildNoteIntentCacheKey,
	buildUserIntentCacheKey,
	canRunIntentDataPrefetch,
	isSameIntentPathname,
	parseIntentPrefetchTarget,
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
import type { PathResolvedResult } from '@/lib/nirax.js';
import { getCachedUserDetailed } from '@/cache.js';
import { globalEvents } from '@/events.js';
import { $i } from '@/i.js';
import { classicIntentPrefetchStore, clearClassicIntentAndInflightReads } from '@/utility/intent-prefetch-store.js';
import {
	misskeyApi,
	pendingApiRequestsCount,
} from '@/utility/misskey-api.js';

const EXCLUDED_IDLE_PREFIXES = [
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

const routeComponentLoaders = new WeakMap<object, { id: string; loader: () => Promise<unknown>; isLoaded?: () => boolean }>();
let nextRouteLoaderId = 0;
let activeScheduler: WarmupScheduler | null = null;
let activeUserActivity: UserActivityMonitor | null = null;
let activeApiBusy: ApiBusyMonitor | null = null;
let stopPendingApiWatch: (() => void) | null = null;
let detachNoteDeletedListener: (() => void) | null = null;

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
		getInFlightCount: () => pendingApiRequestsCount?.value ?? 0,
		cooldownMs: 250,
		onIdle: notify,
	});
	if (isRef(pendingApiRequestsCount)) {
		stopPendingApiWatch = watch(pendingApiRequestsCount, () => {
			activeApiBusy?.notifyCountChanged();
		}, { flush: 'sync' });
	}
	if (!detachNoteDeletedListener && typeof globalEvents?.on === 'function') {
		const onNoteDeleted = () => {
			clearClassicIntentAndInflightReads();
		};
		globalEvents.on('noteDeleted', onNoteDeleted);
		detachNoteDeletedListener = () => {
			globalEvents.off('noteDeleted', onNoteDeleted);
		};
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

export function registerAsyncRouteComponentLoader(
	component: object,
	loader: () => Promise<unknown>,
	isLoaded?: () => boolean,
): void {
	routeComponentLoaders.set(component, {
		id: `vue-route:${nextRouteLoaderId++}`,
		loader,
		isLoaded,
	});
}

export function collectResolvedRouteLoaders(
	resolved: PathResolvedResult | null | undefined,
): Array<{ id: string; loader: () => Promise<unknown>; isLoaded?: () => boolean }> {
	const out: Array<{ id: string; loader: () => Promise<unknown>; isLoaded?: () => boolean }> = [];
	let cur: PathResolvedResult | undefined = resolved ?? undefined;
	while (cur) {
		if ('component' in cur.route && cur.route.component && typeof cur.route.component === 'object') {
			const entry = routeComponentLoaders.get(cur.route.component as object);
			if (entry) out.push(entry);
		}
		cur = cur.child;
	}
	return out;
}

export function isExcludedFromFrontendIdleWarmup(fullPath: string): boolean {
	const pathname = (fullPath.split('?')[0]?.split('#')[0] || '/').replace(/\/+$/, '') || '/';
	return EXCLUDED_IDLE_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

function buildClassicIntentTaskIdAndFetcher(fullPath: string): {
	taskId: string;
	run: () => Promise<void>;
} | null {
	if (!fullPath) return null;
	const target = parseIntentPrefetchTarget(fullPath);
	if (!target) return null;
	const accountId = $i?.id ?? null;

	if (target.kind === 'note') {
		const cacheKey = buildNoteIntentCacheKey(accountId, target.noteId, false);
		return {
			taskId: `intent:data:note:${accountId ?? 'guest'}:${target.noteId}:0`,
			run: async () => {
				if (isSameIntentPathname(fullPath) || !canRunIntentDataPrefetch()) return;
				await classicIntentPrefetchStore.prefetch(cacheKey, () => misskeyApi('notes/detail', {
					noteId: target.noteId,
				}, undefined, undefined, { silent: true })).catch(() => {});
			},
		};
	}

	const isLocal = target.host == null || target.host.toLowerCase() === localHost.toLowerCase();
	const normalizedHost = isLocal ? null : target.host;
	const isSelf = isLocal && $i != null && $i.username.toLowerCase() === target.username.toLowerCase();
	const hasCachedDetailed = isSelf || getCachedUserDetailed(target.username, normalizedHost) != null;
	const needSeedFeeds = target.tab !== 'notes' && !hasCachedDetailed;
	const notesLimit = needSeedFeeds ? 10 : 0;
	const filesLimit = needSeedFeeds && typeof window !== 'undefined' && window.innerWidth >= 1000 ? 10 : 0;
	const cacheKey = buildUserIntentCacheKey(accountId, target.username, normalizedHost, notesLimit, filesLimit);
	return {
		taskId: `intent:data:user:${accountId ?? 'guest'}:${target.username.toLowerCase()}@${normalizedHost?.toLowerCase() ?? ''}:${notesLimit}:${filesLimit}`,
		run: async () => {
			if (isSameIntentPathname(fullPath) || !canRunIntentDataPrefetch()) return;
			await classicIntentPrefetchStore.prefetch(cacheKey, () => misskeyApi('users/detail', {
				username: target.username,
				host: normalizedHost,
				notesLimit,
				filesLimit,
				skipViewCount: true,
			}, undefined, undefined, { silent: true })).catch(() => {});
		},
	};
}

function resolveClassicIntentDataSpec(fullPath: string): {
	taskId: string;
	run: () => Promise<void>;
} | null {
	if (!fullPath || isSameIntentPathname(fullPath)) return null;
	return buildClassicIntentTaskIdAndFetcher(fullPath);
}

export function fetchClassicNoteDetailWithIntent(
	params: { noteId: string; forceClips?: boolean },
	options?: { bypassIntentCache?: boolean },
): Promise<Misskey.Endpoints['notes/detail']['res']> {
	const forceClips = Boolean(params.forceClips);
	const key = buildNoteIntentCacheKey($i?.id ?? null, params.noteId, forceClips);
	return classicIntentPrefetchStore.consumeOrFetch(
		key,
		() => misskeyApi('notes/detail', {
			noteId: params.noteId,
			...(forceClips ? { forceClips: true } : {}),
		}),
		{ bypassCache: options?.bypassIntentCache },
	);
}

export function fetchClassicUserDetailWithIntent(
	params: { username: string; host: string | null; notesLimit: number; filesLimit: number },
	options?: { bypassIntentCache?: boolean },
): Promise<Misskey.Endpoints['users/detail']['res']> {
	const accountId = $i?.id ?? null;
	const key = buildUserIntentCacheKey(accountId, params.username, params.host, params.notesLimit, params.filesLimit);
	return classicIntentPrefetchStore.consumeOrFetch(
		key,
		() => misskeyApi('users/detail', params),
		{
			bypassCache: options?.bypassIntentCache,
			onPrefetchConsumed: (value) => {
				if (value?.user?.host === null && value.user.id !== accountId) {
					void misskeyApi('users/show', { userId: value.user.id }, undefined, undefined, {
						silent: true,
						priority: 'low',
					}).catch(() => {});
				}
			},
		},
	);
}

export function prefetchClassicRouteDataOnHover(fullPath: string): void {
	if (!canRunIntentDataPrefetch()) return;
	const spec = resolveClassicIntentDataSpec(fullPath);
	if (!spec) return;
	getScheduler().prefetchOnHover(spec.taskId, {
		group: 'intent:data',
		mode: 'repeatable',
		resource: 'network',
		run: spec.run,
	}, 120);
}

export function cancelClassicRouteDataHover(fullPath: string): void {
	const spec = buildClassicIntentTaskIdAndFetcher(fullPath);
	if (!spec) return;
	activeScheduler?.cancelHover(spec.taskId);
}

export function prefetchClassicRouteDataOnPress(fullPath: string): void {
	if (!canRunIntentDataPrefetch()) return;
	const spec = resolveClassicIntentDataSpec(fullPath);
	if (!spec) return;
	void getScheduler().prefetchOnPress(spec.taskId, {
		group: 'intent:data',
		mode: 'repeatable',
		resource: 'network',
		run: spec.run,
	});
}

export function prefetchResolvedRoute(resolved: PathResolvedResult | null | undefined, fullPath?: string): void {
	if (fullPath) prefetchClassicRouteDataOnPress(fullPath);
	const loaders = collectResolvedRouteLoaders(resolved);
	if (loaders.length === 0) return;
	const scheduler = getScheduler();
	for (const item of loaders) {
		void scheduler.prefetchOnPress(item.id, {
			group: 'intent:nav',
			mode: 'once',
			resource: 'network',
			run: async () => {
				await item.loader();
			},
		});
	}
}

export function prefetchResolvedRouteOnHover(resolved: PathResolvedResult | null | undefined, fullPath?: string): void {
	if (fullPath) prefetchClassicRouteDataOnHover(fullPath);
	const loaders = collectResolvedRouteLoaders(resolved);
	if (loaders.length === 0) return;
	const scheduler = getScheduler();
	for (const item of loaders) {
		scheduler.prefetchOnHover(item.id, {
			group: 'intent:nav',
			mode: 'once',
			resource: 'network',
			run: async () => {
				await item.loader();
			},
		}, 80);
	}
}

export function cancelResolvedRouteHover(fullPath: string): void {
	if (!fullPath || !fullPath.startsWith('/')) return;
	cancelClassicRouteDataHover(fullPath);
}

export function enqueueResolvedRouteWarmup(
	fullPath: string,
	resolved: PathResolvedResult | null | undefined,
	priority: 0 | 1 | 2 = 1,
): void {
	if (!fullPath || !fullPath.startsWith('/')) return;
	if (isExcludedFromFrontendIdleWarmup(fullPath)) return;
	const loaders = collectResolvedRouteLoaders(resolved);
	if (loaders.length === 0) return;
	const scheduler = getScheduler();
	const mapped = mapLegacyPriority(priority);
	for (const item of loaders) {
		scheduler.enqueue({
			id: item.id,
			group: 'warmup:routes',
			lane: 'idle',
			priority: mapped,
			mode: 'once',
			resource: 'network',
			run: async () => {
				await item.loader();
			},
		});
	}
}

export function enqueueFrontendTaskWarmup(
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

export function prefetchFrontendDialogOnHover(id: string, loader: () => Promise<unknown>): void {
	getScheduler().prefetchOnHover(id, {
		group: 'warmup:overlays',
		mode: 'once',
		resource: 'network',
		run: async () => {
			await loader();
		},
	}, 80);
}

export function prefetchFrontendDialogOnPress(id: string, loader: () => Promise<unknown>): Promise<void> {
	return getScheduler().prefetchOnPress(id, {
		group: 'warmup:overlays',
		mode: 'once',
		resource: 'network',
		run: async () => {
			await loader();
		},
	});
}

export function enqueueFrontendWarmup(spec: WarmupTaskSpec): void {
	getScheduler().enqueue(spec);
}

export function enqueueFrontendChunkedCpu<T>(spec: ChunkedCpuJobSpec<T>): void {
	getScheduler().enqueueChunkedCpu(spec);
}

export function cancelFrontendWarmup(id: string): void {
	activeScheduler?.cancel(id);
}

export function cancelFrontendWarmupGroup(groupPrefix: string): void {
	activeScheduler?.cancelGroup(groupPrefix);
}

export function armFrontendBootGate(fallbackTimeoutMs = 3000): void {
	getScheduler().armBootGate(fallbackTimeoutMs);
}

export function holdFrontendBootGate(id: string): () => void {
	return getScheduler().holdBootGate(id);
}

export function markFrontendBootSettled(): void {
	getScheduler().markBootSettled();
}

export function onFrontendBootSettled(listener: () => void): () => void {
	if (!activeScheduler || !activeScheduler.isBootGatePending()) {
		listener();
		return () => {};
	}
	return activeScheduler.onBootSettled(listener);
}

export function isFrontendBootSettled(): boolean {
	return activeScheduler?.isBootSettled() ?? false;
}

export function disposeFrontendWarmup(): void {
	detachNoteDeletedListener?.();
	detachNoteDeletedListener = null;
	stopPendingApiWatch?.();
	stopPendingApiWatch = null;
	activeApiBusy?.dispose();
	activeApiBusy = null;
	activeUserActivity?.dispose();
	activeUserActivity = null;
	activeScheduler?.dispose();
	activeScheduler = null;
}
