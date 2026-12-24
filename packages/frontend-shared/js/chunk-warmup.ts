/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	createWarmupScheduler,
	shouldSkipBackgroundNetworkWarmup,
} from './warmup-scheduler.js';
import type { WarmupPriority } from './warmup-scheduler.js';

export type ChunkWarmupPriority = 0 | 1 | 2;

export type ChunkWarmupLoader = () => Promise<unknown>;

export type ChunkWarmupSchedulerOptions = {
	initialDelayMs?: number;
	interTaskDelayMs?: number;
	idleTimeoutMs?: number;
};

export type ChunkWarmupScheduler = {
	enqueue: (id: string, loader: ChunkWarmupLoader, priority?: ChunkWarmupPriority) => void;
	runNow: (id: string, loader?: ChunkWarmupLoader) => Promise<void>;
	hasLoaded: (id: string) => boolean;
	dispose: () => void;
};

export function shouldSkipBackgroundChunkWarmup(): boolean {
	return shouldSkipBackgroundNetworkWarmup();
}

function mapLegacyPriority(priority: ChunkWarmupPriority): Exclude<WarmupPriority, 0> {
	if (priority === 0) return 1;
	if (priority === 1) return 2;
	return 3;
}

export function createChunkWarmupScheduler(options: ChunkWarmupSchedulerOptions = {}): ChunkWarmupScheduler {
	const scheduler = createWarmupScheduler({
		initialDelayMs: options.initialDelayMs ?? 1500,
		defaultInterTaskDelayMs: options.interTaskDelayMs ?? 100,
		idleCallbackTimeoutMs: options.idleTimeoutMs ?? 2000,
	});

	return {
		enqueue(id, loader, priority = 1) {
			scheduler.enqueue({
				id,
				lane: 'idle',
				priority: mapLegacyPriority(priority),
				mode: 'once',
				resource: 'network',
				run: async () => {
					await loader();
				},
			});
		},

		runNow(id, loader) {
			return scheduler.prefetchOnPress(
				id,
				loader
					? {
						mode: 'once',
						resource: 'network',
						run: async () => {
							await loader();
						},
					}
					: undefined,
			);
		},

		hasLoaded(id) {
			return scheduler.hasCompletedOnce(id);
		},

		dispose() {
			scheduler.dispose();
		},
	};
}
