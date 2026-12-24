/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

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
import { getPendingPakkiForegroundApiCount, subscribePakkiForegroundApiCount } from '../runtime/api.js';
import { extractLazyRoutePreloaders } from '../pages/shared/lazy-route.js';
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
let bootManaged = false;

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
		getInFlightCount: getPendingPakkiForegroundApiCount,
		cooldownMs: 250,
		onIdle: notify,
	});
	unsubscribeApiCount = subscribePakkiForegroundApiCount(() => {
		activeApiBusy?.notifyCountChanged();
	});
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

export function prefetchPakkiRoute(fullPath: string): void {
	if (!fullPath || !fullPath.startsWith('/')) return;
	const resolved = resolvePakkiRouteLoaders(fullPath);
	if (!resolved) return;
	const scheduler = getScheduler();
	resolved.loaders.forEach((loader, idx) => {
		void scheduler.prefetchOnPress(`route:${resolved.id}:${idx}`, {
			group: 'intent:nav',
			mode: 'once',
			resource: 'network',
			run: async () => {
				await loader();
			},
		});
	});
}

export function prefetchPakkiRouteOnHover(fullPath: string): void {
	if (!fullPath || !fullPath.startsWith('/')) return;
	const resolved = resolvePakkiRouteLoaders(fullPath);
	if (!resolved) return;
	const scheduler = getScheduler();
	resolved.loaders.forEach((loader, idx) => {
		scheduler.prefetchOnHover(`route:${resolved.id}:${idx}`, {
			group: 'intent:nav',
			mode: 'once',
			resource: 'network',
			run: async () => {
				await loader();
			},
		}, 80);
	});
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
			run: async () => {
				await loader();
			},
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

export function disposePakkiWarmup(): void {
	bootManaged = false;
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
