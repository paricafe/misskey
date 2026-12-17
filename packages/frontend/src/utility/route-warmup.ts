/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createChunkWarmupScheduler } from '@@/js/chunk-warmup.js';
import type { ChunkWarmupLoader, ChunkWarmupPriority, ChunkWarmupScheduler } from '@@/js/chunk-warmup.js';
import type { PathResolvedResult } from '@/lib/nirax.js';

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

const routeComponentLoaders = new WeakMap<object, { id: string; loader: ChunkWarmupLoader }>();
let nextRouteLoaderId = 0;
let activeScheduler: ChunkWarmupScheduler | null = null;

function getScheduler(): ChunkWarmupScheduler {
	activeScheduler ??= createChunkWarmupScheduler({
		initialDelayMs: 1500,
		interTaskDelayMs: 100,
		idleTimeoutMs: 2000,
	});
	return activeScheduler;
}

export function registerAsyncRouteComponentLoader(component: object, loader: ChunkWarmupLoader): void {
	routeComponentLoaders.set(component, {
		id: `vue-route:${nextRouteLoaderId++}`,
		loader,
	});
}

export function collectResolvedRouteLoaders(
	resolved: PathResolvedResult | null | undefined,
): Array<{ id: string; loader: ChunkWarmupLoader }> {
	const out: Array<{ id: string; loader: ChunkWarmupLoader }> = [];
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
		void scheduler.runNow(item.id, item.loader);
	}
}

export function enqueueResolvedRouteWarmup(
	fullPath: string,
	resolved: PathResolvedResult | null | undefined,
	priority: ChunkWarmupPriority = 1,
): void {
	if (!fullPath || !fullPath.startsWith('/')) return;
	if (isExcludedFromFrontendIdleWarmup(fullPath)) return;
	const loaders = collectResolvedRouteLoaders(resolved);
	if (loaders.length === 0) return;
	const scheduler = getScheduler();
	for (const item of loaders) {
		scheduler.enqueue(item.id, item.loader, priority);
	}
}

export function enqueueFrontendTaskWarmup(
	id: string,
	loader: ChunkWarmupLoader,
	priority: ChunkWarmupPriority = 0,
): void {
	getScheduler().enqueue(id, loader, priority);
}
