/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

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

type NetworkConnectionLike = {
	saveData?: boolean;
	effectiveType?: string;
};

type NavigatorWithConnection = Navigator & {
	connection?: NetworkConnectionLike;
	mozConnection?: NetworkConnectionLike;
	webkitConnection?: NetworkConnectionLike;
};

type WarmupTaskRecord = {
	id: string;
	loader: ChunkWarmupLoader;
	priority: ChunkWarmupPriority;
	status: 'queued' | 'loading' | 'loaded';
	inFlight: Promise<void> | null;
	order: number;
};

export function shouldSkipBackgroundChunkWarmup(): boolean {
	if (typeof navigator === 'undefined') return true;
	if (navigator.onLine === false) return true;
	const nav = navigator as NavigatorWithConnection;
	const conn = nav.connection ?? nav.mozConnection ?? nav.webkitConnection;
	if (!conn) return false;
	if (conn.saveData === true) return true;
	return conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g';
}

export function createChunkWarmupScheduler(options: ChunkWarmupSchedulerOptions = {}): ChunkWarmupScheduler {
	const initialDelayMs = options.initialDelayMs ?? 1500;
	const interTaskDelayMs = options.interTaskDelayMs ?? 100;
	const idleTimeoutMs = options.idleTimeoutMs ?? 2000;

	const tasks = new Map<string, WarmupTaskRecord>();
	let nextOrder = 0;
	let bootReady = initialDelayMs <= 0;
	let disposed = false;
	let draining = false;
	let delayTimerId: number | null = null;
	let idleHandleId: number | null = null;
	let idleUsesRic = false;
	let listeningVisibility = false;

	const clearScheduledTimers = () => {
		if (typeof window === 'undefined') return;
		if (delayTimerId !== null) {
			window.clearTimeout(delayTimerId);
			delayTimerId = null;
		}
		if (idleHandleId !== null) {
			if (idleUsesRic && typeof window.cancelIdleCallback === 'function') {
				window.cancelIdleCallback(idleHandleId);
			} else {
				window.clearTimeout(idleHandleId);
			}
			idleHandleId = null;
		}
	};

	const pickNextQueuedTask = (): WarmupTaskRecord | null => {
		let chosen: WarmupTaskRecord | null = null;
		for (const rec of tasks.values()) {
			if (rec.status !== 'queued') continue;
			if (
				chosen === null
				|| rec.priority < chosen.priority
				|| (rec.priority === chosen.priority && rec.order < chosen.order)
			) {
				chosen = rec;
			}
		}
		return chosen;
	};

	const executeTask = (rec: WarmupTaskRecord): Promise<void> => {
		if (rec.status === 'loaded') return Promise.resolve();
		if (rec.status === 'loading' && rec.inFlight) return rec.inFlight;
		rec.status = 'loading';
		const runPromise = Promise.resolve()
			.then(() => rec.loader())
			.then(() => {
				rec.status = 'loaded';
				rec.inFlight = null;
			})
			.catch(() => {
				tasks.delete(rec.id);
			});
		rec.inFlight = runPromise;
		return runPromise;
	};

	const scheduleNextDrain = (waitMs: number) => {
		if (disposed || draining || typeof window === 'undefined') return;
		if (delayTimerId !== null || idleHandleId !== null) return;
		if (pickNextQueuedTask() === null) return;
		if (shouldSkipBackgroundChunkWarmup()) return;
		if (window.document.visibilityState === 'hidden') return;

		const triggerIdle = () => {
			delayTimerId = null;
			if (disposed || draining) return;
			if (pickNextQueuedTask() === null) return;
			if (shouldSkipBackgroundChunkWarmup() || window.document.visibilityState === 'hidden') return;

			const onIdle = () => {
				idleHandleId = null;
				if (disposed || draining) return;
				if (shouldSkipBackgroundChunkWarmup() || window.document.visibilityState === 'hidden') return;
				const next = pickNextQueuedTask();
				if (!next) return;
				draining = true;
				void executeTask(next).finally(() => {
					draining = false;
					if (!disposed && pickNextQueuedTask() !== null) {
						scheduleNextDrain(interTaskDelayMs);
					}
				});
			};

			if (typeof window.requestIdleCallback === 'function') {
				idleUsesRic = true;
				idleHandleId = window.requestIdleCallback(onIdle, { timeout: idleTimeoutMs });
			} else {
				idleUsesRic = false;
				idleHandleId = window.setTimeout(onIdle, 120);
			}
		};

		if (waitMs > 0) {
			delayTimerId = window.setTimeout(() => {
				bootReady = true;
				triggerIdle();
			}, waitMs);
		} else {
			triggerIdle();
		}
	};

	const onVisibilityChange = () => {
		if (disposed || typeof window === 'undefined') return;
		if (window.document.visibilityState === 'hidden') {
			clearScheduledTimers();
		} else if (pickNextQueuedTask() !== null) {
			scheduleNextDrain(bootReady ? interTaskDelayMs : initialDelayMs);
		}
	};

	const ensureVisibilityListener = () => {
		if (listeningVisibility || typeof window === 'undefined') return;
		listeningVisibility = true;
		window.document.addEventListener('visibilitychange', onVisibilityChange);
	};

	return {
		enqueue(id, loader, priority = 1) {
			if (disposed || !id) return;
			const existing = tasks.get(id);
			if (existing) {
				if (existing.status === 'queued' && priority < existing.priority) {
					existing.priority = priority;
				}
				return;
			}
			tasks.set(id, {
				id,
				loader,
				priority,
				status: 'queued',
				inFlight: null,
				order: nextOrder++,
			});
			ensureVisibilityListener();
			scheduleNextDrain(bootReady ? 0 : initialDelayMs);
		},

		runNow(id, loader) {
			if (disposed || !id) return Promise.resolve();
			if (typeof navigator !== 'undefined' && navigator.onLine === false) {
				return Promise.resolve();
			}
			let rec = tasks.get(id);
			if (!rec) {
				if (!loader) return Promise.resolve();
				rec = {
					id,
					loader,
					priority: 0,
					status: 'queued',
					inFlight: null,
					order: nextOrder++,
				};
				tasks.set(id, rec);
			}
			return executeTask(rec);
		},

		hasLoaded(id) {
			return tasks.get(id)?.status === 'loaded';
		},

		dispose() {
			if (disposed) return;
			disposed = true;
			clearScheduledTimers();
			if (listeningVisibility && typeof window !== 'undefined') {
				window.document.removeEventListener('visibilitychange', onVisibilityChange);
				listeningVisibility = false;
			}
			tasks.clear();
		},
	};
}
