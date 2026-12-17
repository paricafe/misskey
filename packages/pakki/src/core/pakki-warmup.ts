/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createChunkWarmupScheduler } from '@@/js/chunk-warmup.js';
import { extractLazyRoutePreloaders } from '../pages/shared/lazy-route.js';
import { matchPakkiReactRoute } from './route-registry.js';
import type { ChunkWarmupLoader, ChunkWarmupPriority, ChunkWarmupScheduler } from '@@/js/chunk-warmup.js';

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

let activeScheduler: ChunkWarmupScheduler | null = null;

function getScheduler(): ChunkWarmupScheduler {
	activeScheduler ??= createChunkWarmupScheduler({
		initialDelayMs: 1500,
		interTaskDelayMs: 100,
		idleTimeoutMs: 2000,
	});
	return activeScheduler;
}

export function isExcludedFromIdleRouteWarmup(fullPath: string): boolean {
	const pathname = (fullPath.split('?')[0]?.split('#')[0] || '/').replace(/\/+$/, '') || '/';
	return EXCLUDED_IDLE_ROUTE_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

function resolvePakkiRouteLoaders(fullPath: string): { id: string; loaders: ChunkWarmupLoader[] } | null {
	const matched = matchPakkiReactRoute(fullPath);
	if (!matched) return null;
	const loaders: ChunkWarmupLoader[] = [];
	if (matched.entry.preload) {
		loaders.push(matched.entry.preload);
	}
	try {
		const rendered = matched.entry.render(matched.params, matched.context);
		for (const fn of extractLazyRoutePreloaders(rendered)) {
			loaders.push(fn);
		}
	} catch {
		// Ignore render functions requiring live context if any are ever added.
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
		void scheduler.runNow(`route:${resolved.id}:${idx}`, loader);
	});
}

export function enqueuePakkiRouteWarmup(fullPath: string, priority: ChunkWarmupPriority = 1): void {
	if (!fullPath || !fullPath.startsWith('/')) return;
	if (isExcludedFromIdleRouteWarmup(fullPath)) return;
	const resolved = resolvePakkiRouteLoaders(fullPath);
	if (!resolved) return;
	const scheduler = getScheduler();
	resolved.loaders.forEach((loader, idx) => {
		scheduler.enqueue(`route:${resolved.id}:${idx}`, loader, priority);
	});
}

export function enqueuePakkiTaskWarmup(
	id: string,
	loader: ChunkWarmupLoader,
	priority: ChunkWarmupPriority = 0,
): void {
	getScheduler().enqueue(id, loader, priority);
}

export function disposePakkiWarmup(): void {
	if (!activeScheduler) return;
	activeScheduler.dispose();
	activeScheduler = null;
}
