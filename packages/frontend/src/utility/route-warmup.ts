/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { isRef, watch } from 'vue';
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
import { pendingApiRequestsCount } from '@/utility/misskey-api.js';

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

const routeComponentLoaders = new WeakMap<object, { id: string; loader: () => Promise<unknown> }>();
let nextRouteLoaderId = 0;
let activeScheduler: WarmupScheduler | null = null;
let activeUserActivity: UserActivityMonitor | null = null;
let activeApiBusy: ApiBusyMonitor | null = null;
let stopPendingApiWatch: (() => void) | null = null;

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

export function registerAsyncRouteComponentLoader(component: object, loader: () => Promise<unknown>): void {
	routeComponentLoaders.set(component, {
		id: `vue-route:${nextRouteLoaderId++}`,
		loader,
	});
}

export function collectResolvedRouteLoaders(
	resolved: PathResolvedResult | null | undefined,
): Array<{ id: string; loader: () => Promise<unknown> }> {
	const out: Array<{ id: string; loader: () => Promise<unknown> }> = [];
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

export function prefetchResolvedRoute(resolved: PathResolvedResult | null | undefined): void {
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

export function prefetchResolvedRouteOnHover(resolved: PathResolvedResult | null | undefined): void {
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
	stopPendingApiWatch?.();
	stopPendingApiWatch = null;
	activeApiBusy?.dispose();
	activeApiBusy = null;
	activeUserActivity?.dispose();
	activeUserActivity = null;
	activeScheduler?.dispose();
	activeScheduler = null;
}
