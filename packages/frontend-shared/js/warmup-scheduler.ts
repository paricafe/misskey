/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type WarmupLane = 'intent' | 'idle';
export type WarmupPriority = 0 | 1 | 2 | 3;
export type WarmupMode = 'once' | 'repeatable';
export type WarmupResourceKind = 'network' | 'cpu';

export type WarmupTaskSpec = {
	id: string;
	group?: string;
	lane?: WarmupLane;
	priority: WarmupPriority;
	mode: WarmupMode;
	resource?: WarmupResourceKind;
	allowOnSaveData?: boolean;
	interTaskDelayMs?: number;
	run: (signal: AbortSignal) => Promise<void>;
};

export type ChunkedCpuJobSpec<T> = {
	id: string;
	group?: string;
	priority: 1 | 2 | 3;
	items: readonly T[];
	sliceBudgetMs?: number;
	processItem: (item: T) => void;
};

export type WarmupSchedulerOptions = {
	initialDelayMs?: number;
	defaultInterTaskDelayMs?: number;
	idleCallbackTimeoutMs?: number;
	maxIntentConcurrency?: number;
	isApiBusy?: () => boolean;
	isUserActive?: () => boolean;
	onBootGateTimeout?: () => void;
};

export type WarmupScheduler = {
	enqueue: (spec: WarmupTaskSpec) => void;
	enqueueChunkedCpu: <T>(spec: ChunkedCpuJobSpec<T>) => void;
	prefetchOnHover: (
		id: string,
		spec: Omit<WarmupTaskSpec, 'id' | 'lane' | 'priority'>,
		hoverDelayMs?: number,
	) => void;
	prefetchOnPress: (
		id: string,
		spec?: Omit<WarmupTaskSpec, 'id' | 'lane' | 'priority'>,
	) => Promise<void>;
	cancelHover: (id: string) => void;
	cancel: (id: string) => void;
	cancelGroup: (groupPrefix: string) => void;
	armBootGate: (fallbackTimeoutMs?: number) => void;
	holdBootGate: (id: string) => () => void;
	markBootSettled: () => void;
	onBootSettled: (listener: () => void) => () => void;
	isBootSettled: () => boolean;
	isBootGatePending: () => boolean;
	notifyStateChanged: () => void;
	hasCompletedOnce: (id: string) => boolean;
	dispose: () => void;
};

export type UserActivityMonitor = {
	isActive: () => boolean;
	dispose: () => void;
};

export type ApiBusyMonitor = {
	isBusy: () => boolean;
	notifyCountChanged: () => void;
	dispose: () => void;
};

type NetworkConnectionLike = {
	saveData?: boolean;
	effectiveType?: string;
	addEventListener?: (type: 'change', listener: () => void) => void;
	removeEventListener?: (type: 'change', listener: () => void) => void;
};

type NavigatorWithConnection = Navigator & {
	connection?: NetworkConnectionLike;
	mozConnection?: NetworkConnectionLike;
	webkitConnection?: NetworkConnectionLike;
};

type TaskRecord = {
	id: string;
	group?: string;
	lane: WarmupLane;
	priority: WarmupPriority;
	mode: WarmupMode;
	resource: WarmupResourceKind;
	allowOnSaveData: boolean;
	interTaskDelayMs: number;
	promotedToIntent: boolean;
	directPress: boolean;
	slotBucket: 'none' | 'press' | 'hover' | 'idle-network' | 'idle-cpu';
	status: 'queued' | 'running';
	order: number;
	controller: AbortController;
	inFlight: Promise<void> | null;
	queuedPromise: Promise<void> | null;
	resolveQueued: (() => void) | null;
	slotReleased: boolean;
	releaseSlot: (() => void) | null;
	run: (signal: AbortSignal) => Promise<void>;
};

const USER_ACTIVITY_EVENTS = ['scroll', 'wheel', 'keydown', 'touchmove'] as const;

function getNavigatorConnection(): NetworkConnectionLike | undefined {
	if (typeof navigator === 'undefined') return undefined;
	const nav = navigator as NavigatorWithConnection;
	return nav.connection ?? nav.mozConnection ?? nav.webkitConnection;
}

export function isDocumentVisible(): boolean {
	if (typeof window === 'undefined' || typeof window.document === 'undefined') return true;
	return window.document.visibilityState !== 'hidden';
}

export function isNavigatorOffline(): boolean {
	return typeof navigator !== 'undefined' && navigator.onLine === false;
}

export function shouldSkipBackgroundNetworkWarmup(): boolean {
	if (typeof navigator === 'undefined') return true;
	if (navigator.onLine === false) return true;
	const conn = getNavigatorConnection();
	if (!conn) return false;
	if (conn.saveData === true) return true;
	return conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g';
}

export function createUserActivityMonitor(options: {
	cooldownMs?: number;
	onIdle?: () => void;
} = {}): UserActivityMonitor {
	const cooldownMs = options.cooldownMs ?? 300;
	let activeUntil = 0;
	let timerId: number | null = null;
	let disposed = false;

	const clearTimer = () => {
		if (timerId !== null && typeof window !== 'undefined') {
			window.clearTimeout(timerId);
			timerId = null;
		}
	};

	const onActivity = () => {
		if (disposed || typeof window === 'undefined') return;
		activeUntil = Date.now() + cooldownMs;
		clearTimer();
		timerId = window.setTimeout(() => {
			timerId = null;
			if (!disposed && Date.now() >= activeUntil) {
				options.onIdle?.();
			}
		}, cooldownMs);
	};

	if (typeof window !== 'undefined') {
		for (const eventName of USER_ACTIVITY_EVENTS) {
			window.addEventListener(eventName, onActivity, { capture: true, passive: true });
		}
	}

	return {
		isActive() {
			return !disposed && Date.now() < activeUntil;
		},
		dispose() {
			if (disposed) return;
			disposed = true;
			clearTimer();
			if (typeof window !== 'undefined') {
				for (const eventName of USER_ACTIVITY_EVENTS) {
					window.removeEventListener(eventName, onActivity, { capture: true });
				}
			}
		},
	};
}

export function createApiBusyMonitor(options: {
	getInFlightCount: () => number;
	cooldownMs?: number;
	onIdle?: () => void;
}): ApiBusyMonitor {
	const cooldownMs = options.cooldownMs ?? 250;
	let lastCount = Math.max(0, options.getInFlightCount());
	let cooldownUntil = 0;
	let timerId: number | null = null;
	let disposed = false;

	const clearTimer = () => {
		if (timerId !== null && typeof window !== 'undefined') {
			window.clearTimeout(timerId);
			timerId = null;
		}
	};

	const scheduleCooldown = () => {
		clearTimer();
		cooldownUntil = Date.now() + cooldownMs;
		if (typeof window === 'undefined') return;
		timerId = window.setTimeout(() => {
			timerId = null;
			if (disposed) return;
			if (options.getInFlightCount() > 0) {
				lastCount = options.getInFlightCount();
				return;
			}
			cooldownUntil = 0;
			options.onIdle?.();
		}, cooldownMs);
	};

	return {
		isBusy() {
			if (disposed) return false;
			const count = Math.max(0, options.getInFlightCount());
			if (count > 0) {
				lastCount = count;
				return true;
			}
			if (lastCount > 0) {
				lastCount = 0;
				scheduleCooldown();
			}
			return Date.now() < cooldownUntil;
		},
		notifyCountChanged() {
			if (disposed) return;
			const count = Math.max(0, options.getInFlightCount());
			if (count > 0) {
				lastCount = count;
				cooldownUntil = 0;
				clearTimer();
				return;
			}
			if (lastCount > 0) {
				lastCount = 0;
				scheduleCooldown();
				return;
			}
			if (Date.now() >= cooldownUntil) {
				options.onIdle?.();
			}
		},
		dispose() {
			if (disposed) return;
			disposed = true;
			clearTimer();
		},
	};
}

function getMonotonicNow(): number {
	return typeof performance !== 'undefined' && typeof performance.now === 'function'
		? performance.now()
		: Date.now();
}

export function createWarmupScheduler(options: WarmupSchedulerOptions = {}): WarmupScheduler {
	const initialDelayMs = options.initialDelayMs ?? 1500;
	const defaultInterTaskDelayMs = options.defaultInterTaskDelayMs ?? 150;
	const idleCallbackTimeoutMs = options.idleCallbackTimeoutMs ?? 2000;
	const maxIntentConcurrency = Math.max(1, options.maxIntentConcurrency ?? 2);
	const isApiBusy = options.isApiBusy ?? (() => false);
	const isUserActive = options.isUserActive ?? (() => false);

	const tasks = new Map<string, TaskRecord>();
	const completedOnceIds = new Set<string>();
	const hoverTimers = new Map<string, { timer: number; group?: string }>();

	let nextOrder = 0;
	let disposed = false;
	let bootGateArmed = false;
	let bootSettled = false;
	let bootSettleRequested = false;
	let bootReady = initialDelayMs <= 0;
	let bootTimerId: number | null = null;
	const bootGateHolds = new Set<string>();
	const bootSettledListeners = new Set<() => void>();

	const flushBootSettledListeners = () => {
		if (bootSettledListeners.size === 0) return;
		const listeners = [...bootSettledListeners];
		bootSettledListeners.clear();
		for (const listener of listeners) {
			try {
				listener();
			} catch {
			}
		}
	};

	let pressInFlight = 0;
	let hoverInFlight = 0;
	const getIntentInFlight = () => pressInFlight + hoverInFlight;
	let idleNetworkInFlight = false;
	let idleCpuRunning = false;
	let idleNetworkCooldownUntil = 0;
	let idleCpuCooldownUntil = 0;

	let networkDelayTimerId: number | null = null;
	let networkIdleHandleId: number | null = null;
	let networkIdleUsesRic = false;

	let cpuDelayTimerId: number | null = null;
	let cpuIdleHandleId: number | null = null;
	let cpuIdleUsesRic = false;

	let listenersBound = false;
	let activeConnection: NetworkConnectionLike | undefined;

	const clearTimerHandle = (id: number | null, usesRic: boolean) => {
		if (id === null || typeof window === 'undefined') return;
		if (usesRic && typeof window.cancelIdleCallback === 'function') {
			window.cancelIdleCallback(id);
		} else {
			window.clearTimeout(id);
		}
	};

	const clearIdleSchedules = () => {
		clearTimerHandle(networkDelayTimerId, false);
		networkDelayTimerId = null;
		clearTimerHandle(networkIdleHandleId, networkIdleUsesRic);
		networkIdleHandleId = null;
		clearTimerHandle(cpuDelayTimerId, false);
		cpuDelayTimerId = null;
		clearTimerHandle(cpuIdleHandleId, cpuIdleUsesRic);
		cpuIdleHandleId = null;
	};

	const clearBootTimer = () => {
		if (bootTimerId !== null && typeof window !== 'undefined') {
			window.clearTimeout(bootTimerId);
			bootTimerId = null;
		}
	};

	const canRunIdleTask = (rec: TaskRecord): boolean => {
		if (!isDocumentVisible() || !bootReady || getIntentInFlight() > 0 || isUserActive()) {
			return false;
		}
		if (hasRunnableIntentTask()) {
			return false;
		}
		if (rec.lane === 'idle' && rec.resource === 'cpu') {
			return true;
		}
		if (isApiBusy() || isNavigatorOffline()) {
			return false;
		}
		if (shouldSkipBackgroundNetworkWarmup() && !rec.allowOnSaveData) {
			return false;
		}
		return true;
	};

	const pickNextTask = (
		predicate: (rec: TaskRecord) => boolean,
	): TaskRecord | null => {
		let chosen: TaskRecord | null = null;
		for (const rec of tasks.values()) {
			if (rec.status !== 'queued' || !predicate(rec)) continue;
			if (
				chosen === null
				|| rec.priority < chosen.priority
				|| (rec.priority === chosen.priority && rec.directPress !== chosen.directPress && rec.directPress)
				|| (rec.priority === chosen.priority && rec.directPress === chosen.directPress && rec.order < chosen.order)
			) {
				chosen = rec;
			}
		}
		return chosen;
	};

	const hasRunnableIntentTask = (): boolean => {
		if (!isDocumentVisible()) return false;
		return pickNextTask((rec) => (
			rec.lane === 'intent'
			&& (rec.resource === 'cpu' || !isNavigatorOffline())
		)) !== null;
	};

	const hasPendingIdleTask = (resource: WarmupResourceKind): boolean => {
		return pickNextTask((rec) => rec.lane === 'idle' && rec.resource === resource) !== null;
	};

	const resolveQueuedPromise = (rec: TaskRecord): Promise<void> => {
		if (!rec.queuedPromise) {
			rec.queuedPromise = new Promise<void>((resolve) => {
				rec.resolveQueued = () => {
					resolve(rec.inFlight ?? undefined);
				};
			});
		}
		return rec.queuedPromise;
	};

	const settleQueuedWaiter = (rec: TaskRecord) => {
		const resolver = rec.resolveQueued;
		rec.resolveQueued = null;
		rec.queuedPromise = null;
		resolver?.();
	};

	const ensureBootReadyTimer = () => {
		if (disposed || bootReady || bootGateArmed || bootTimerId !== null || typeof window === 'undefined') {
			return;
		}
		if (!isDocumentVisible() || (!hasPendingIdleTask('network') && !hasPendingIdleTask('cpu'))) {
			return;
		}
		if (initialDelayMs <= 0) {
			bootReady = true;
			return;
		}
		bootTimerId = window.setTimeout(() => {
			bootTimerId = null;
			if (disposed || bootGateArmed) return;
			if (!isDocumentVisible()) return;
			bootReady = true;
			scheduleAll();
		}, initialDelayMs);
	};

	const finishRecord = (rec: TaskRecord, succeeded: boolean) => {
		if (tasks.get(rec.id) !== rec) return;
		tasks.delete(rec.id);
		if (succeeded && !rec.controller.signal.aborted && rec.mode === 'once') {
			completedOnceIds.add(rec.id);
		}
	};

	const startRecord = (rec: TaskRecord, runAsIntent: boolean): Promise<void> => {
		if (rec.status === 'running' && rec.inFlight) {
			return rec.inFlight;
		}
		rec.status = 'running';
		const signal = rec.controller.signal;
		if (runAsIntent && rec.directPress) {
			rec.slotBucket = 'press';
			pressInFlight += 1;
		} else if (runAsIntent) {
			rec.slotBucket = 'hover';
			hoverInFlight += 1;
		} else if (rec.resource === 'network') {
			rec.slotBucket = 'idle-network';
			idleNetworkInFlight = true;
		} else if (rec.resource === 'cpu') {
			rec.slotBucket = 'idle-cpu';
			idleCpuRunning = true;
		}

		const releaseSlot = () => {
			if (rec.slotReleased) return;
			rec.slotReleased = true;
			const bucket = rec.slotBucket;
			rec.slotBucket = 'none';
			if (bucket === 'press') {
				pressInFlight = Math.max(0, pressInFlight - 1);
			} else if (bucket === 'hover') {
				hoverInFlight = Math.max(0, hoverInFlight - 1);
			} else if (bucket === 'idle-network') {
				idleNetworkInFlight = false;
				if (rec.interTaskDelayMs > 0) {
					idleNetworkCooldownUntil = Date.now() + rec.interTaskDelayMs;
				}
			} else if (bucket === 'idle-cpu') {
				idleCpuRunning = false;
				if (rec.interTaskDelayMs > 0) {
					idleCpuCooldownUntil = Date.now() + rec.interTaskDelayMs;
				}
			}
			if (!disposed) {
				scheduleAll();
			}
		};
		rec.releaseSlot = releaseSlot;

		const runPromise = Promise.resolve()
			.then(() => {
				if (signal.aborted) return;
				return rec.run(signal);
			})
			.then(
				() => {
					finishRecord(rec, true);
				},
				() => {
					finishRecord(rec, false);
				},
			)
			.finally(() => {
				releaseSlot();
			});

		rec.inFlight = runPromise;
		settleQueuedWaiter(rec);
		return runPromise;
	};

	const drainIntent = () => {
		if (disposed || !isDocumentVisible()) return;
		while (pressInFlight < maxIntentConcurrency) {
			const next = pickNextTask((rec) => (
				rec.lane === 'intent'
				&& rec.directPress
				&& (rec.resource === 'cpu' || !isNavigatorOffline())
			));
			if (!next) break;
			void startRecord(next, true);
		}
		while (getIntentInFlight() < maxIntentConcurrency) {
			const next = pickNextTask((rec) => (
				rec.lane === 'intent'
				&& !rec.directPress
				&& (rec.resource === 'cpu' || !isNavigatorOffline())
			));
			if (!next) break;
			void startRecord(next, true);
		}
	};

	const scheduleIdleResource = (resource: WarmupResourceKind) => {
		if (disposed || typeof window === 'undefined') return;
		if (resource === 'network') {
			if (idleNetworkInFlight || networkDelayTimerId !== null || networkIdleHandleId !== null) return;
		} else {
			if (idleCpuRunning || cpuDelayTimerId !== null || cpuIdleHandleId !== null) return;
		}

		const nextCandidate = pickNextTask((rec) => rec.lane === 'idle' && rec.resource === resource && canRunIdleTask(rec));
		if (!nextCandidate) return;

		const cooldownUntil = resource === 'network' ? idleNetworkCooldownUntil : idleCpuCooldownUntil;
		const waitMs = Math.max(0, cooldownUntil - Date.now());

		const enqueueIdleCallback = () => {
			if (disposed) return;
			if (resource === 'network') {
				networkDelayTimerId = null;
				if (idleNetworkInFlight || networkIdleHandleId !== null) return;
			} else {
				cpuDelayTimerId = null;
				if (idleCpuRunning || cpuIdleHandleId !== null) return;
			}

			const runnable = pickNextTask((rec) => rec.lane === 'idle' && rec.resource === resource && canRunIdleTask(rec));
			if (!runnable) return;

			const onIdle = () => {
				if (resource === 'network') {
					networkIdleHandleId = null;
					if (disposed || idleNetworkInFlight) return;
				} else {
					cpuIdleHandleId = null;
					if (disposed || idleCpuRunning) return;
				}
				const picked = pickNextTask((rec) => rec.lane === 'idle' && rec.resource === resource && canRunIdleTask(rec));
				if (!picked) return;
				void startRecord(picked, false);
			};

			if (typeof window.requestIdleCallback === 'function') {
				const handle = window.requestIdleCallback(onIdle, { timeout: idleCallbackTimeoutMs });
				if (resource === 'network') {
					networkIdleUsesRic = true;
					networkIdleHandleId = handle;
				} else {
					cpuIdleUsesRic = true;
					cpuIdleHandleId = handle;
				}
			} else {
				const handle = window.setTimeout(onIdle, 120);
				if (resource === 'network') {
					networkIdleUsesRic = false;
					networkIdleHandleId = handle;
				} else {
					cpuIdleUsesRic = false;
					cpuIdleHandleId = handle;
				}
			}
		};

		if (waitMs > 0) {
			const timer = window.setTimeout(enqueueIdleCallback, waitMs);
			if (resource === 'network') networkDelayTimerId = timer;
			else cpuDelayTimerId = timer;
		} else {
			enqueueIdleCallback();
		}
	};

	const scheduleAll = () => {
		if (disposed) return;
		drainIntent();
		if (getIntentInFlight() > 0 || hasRunnableIntentTask()) {
			clearIdleSchedules();
			return;
		}
		if (!bootReady) {
			ensureBootReadyTimer();
			return;
		}
		if (!isDocumentVisible()) {
			clearIdleSchedules();
			return;
		}
		if (hasPendingIdleTask('network')) {
			scheduleIdleResource('network');
		}
		if (hasPendingIdleTask('cpu')) {
			scheduleIdleResource('cpu');
		}
	};

	const onEnvironmentChange = () => {
		if (disposed) return;
		if (!isDocumentVisible()) {
			clearIdleSchedules();
			if (!bootGateArmed && !bootReady) {
				clearBootTimer();
			}
			return;
		}
		scheduleAll();
	};

	const ensureEnvironmentListeners = () => {
		if (listenersBound || typeof window === 'undefined') return;
		listenersBound = true;
		window.document.addEventListener('visibilitychange', onEnvironmentChange);
		window.addEventListener('online', onEnvironmentChange);
		window.addEventListener('offline', onEnvironmentChange);
		activeConnection = getNavigatorConnection();
		activeConnection?.addEventListener?.('change', onEnvironmentChange);
	};

	const clearHoverTimer = (id: string) => {
		const entry = hoverTimers.get(id);
		if (entry !== undefined && typeof window !== 'undefined') {
			window.clearTimeout(entry.timer);
		}
		hoverTimers.delete(id);
	};

	const upsertRecord = (spec: WarmupTaskSpec, promotedToIntent = false, directPress = false): TaskRecord | null => {
		if (disposed || !spec.id) return null;
		if (spec.mode === 'once' && completedOnceIds.has(spec.id)) return null;

		const lane: WarmupLane = spec.lane ?? (spec.priority === 0 ? 'intent' : 'idle');
		const priority: WarmupPriority = lane === 'intent' ? 0 : spec.priority;
		const resource: WarmupResourceKind = spec.resource ?? 'network';
		const allowOnSaveData = Boolean(spec.allowOnSaveData);
		const interTaskDelayMs = spec.interTaskDelayMs ?? defaultInterTaskDelayMs;

		const existing = tasks.get(spec.id);
		if (existing) {
			if (existing.status === 'queued') {
				if (lane === 'intent' && existing.resource === 'cpu') {
					existing.lane = 'idle';
					existing.priority = 1;
					existing.promotedToIntent = true;
				} else if (lane === 'intent' && existing.lane !== 'intent') {
					existing.lane = 'intent';
					existing.priority = 0;
					existing.promotedToIntent = true;
					if (directPress) existing.directPress = true;
				} else if (existing.lane === lane && priority < existing.priority) {
					existing.priority = priority;
				} else if (directPress && existing.resource !== 'cpu') {
					existing.directPress = true;
				}
				if (allowOnSaveData) existing.allowOnSaveData = true;
			} else if (lane === 'intent' || promotedToIntent) {
				existing.promotedToIntent = true;
			}
			return existing;
		}

		const effectiveLane: WarmupLane = resource === 'cpu' ? 'idle' : lane;
		const effectivePriority: WarmupPriority = effectiveLane === 'intent' ? 0 : (lane === 'intent' ? 1 : spec.priority);
		const rec: TaskRecord = {
			id: spec.id,
			group: spec.group,
			lane: effectiveLane,
			priority: effectivePriority,
			mode: spec.mode,
			resource,
			allowOnSaveData,
			interTaskDelayMs,
			promotedToIntent: promotedToIntent || lane === 'intent',
			directPress: directPress && effectiveLane === 'intent',
			slotBucket: 'none',
			status: 'queued',
			order: nextOrder++,
			controller: new AbortController(),
			inFlight: null,
			queuedPromise: null,
			resolveQueued: null,
			slotReleased: false,
			releaseSlot: null,
			run: spec.run,
		};
		tasks.set(rec.id, rec);
		return rec;
	};

	const waitForNextCpuSlice = (signal: AbortSignal): Promise<boolean> => {
		return new Promise<boolean>((resolve) => {
			if (disposed || signal.aborted) {
				resolve(false);
				return;
			}
			if (typeof window === 'undefined') {
				resolve(true);
				return;
			}
			let settled = false;
			let timerId: number | null = null;
			let idleId: number | null = null;
			let usesRic = false;

			const cleanup = () => {
				signal.removeEventListener('abort', onAbort);
				if (typeof window !== 'undefined') {
					window.document.removeEventListener('visibilitychange', onWake);
				}
				clearTimerHandle(timerId, false);
				timerId = null;
				clearTimerHandle(idleId, usesRic);
				idleId = null;
			};

			const finish = (proceed: boolean) => {
				if (settled) return;
				settled = true;
				cleanup();
				resolve(proceed);
			};

			const onAbort = () => finish(false);

			const trySchedule = () => {
				if (settled) return;
				if (disposed || signal.aborted) {
					finish(false);
					return;
				}
				if (!isDocumentVisible() || isUserActive() || getIntentInFlight() > 0) {
					timerId = window.setTimeout(trySchedule, 80);
					return;
				}
				if (typeof window.requestIdleCallback === 'function') {
					usesRic = true;
					idleId = window.requestIdleCallback(() => {
						idleId = null;
						if (disposed || signal.aborted) {
							finish(false);
							return;
						}
						if (!isDocumentVisible() || isUserActive() || getIntentInFlight() > 0) {
							timerId = window.setTimeout(trySchedule, 80);
							return;
						}
						finish(true);
					}, { timeout: idleCallbackTimeoutMs });
				} else {
					usesRic = false;
					idleId = window.setTimeout(() => {
						idleId = null;
						if (disposed || signal.aborted) {
							finish(false);
							return;
						}
						if (!isDocumentVisible() || isUserActive() || getIntentInFlight() > 0) {
							timerId = window.setTimeout(trySchedule, 80);
							return;
						}
						finish(true);
					}, 16);
				}
			};

			const onWake = () => {
				if (isDocumentVisible() && timerId !== null) {
					clearTimerHandle(timerId, false);
					timerId = null;
					trySchedule();
				}
			};

			signal.addEventListener('abort', onAbort, { once: true });
			window.document.addEventListener('visibilitychange', onWake);
			trySchedule();
		});
	};

	ensureEnvironmentListeners();

	return {
		enqueue(spec) {
			if (disposed || !spec.id) return;
			ensureEnvironmentListeners();
			upsertRecord(spec);
			scheduleAll();
		},

		enqueueChunkedCpu<T>(spec: ChunkedCpuJobSpec<T>) {
			if (disposed || !spec.id || spec.items.length === 0) return;
			const sliceBudgetMs = Math.min(5, Math.max(0.5, spec.sliceBudgetMs ?? 5));
			this.enqueue({
				id: spec.id,
				group: spec.group,
				lane: 'idle',
				priority: spec.priority,
				mode: 'repeatable',
				resource: 'cpu',
				run: async (signal) => {
					const ownIntentWait = () => getIntentInFlight() > 0;
					let index = 0;
					while (index < spec.items.length) {
						if (signal.aborted || disposed) return;
						if (!isDocumentVisible() || isUserActive() || ownIntentWait()) {
							const canContinue = await waitForNextCpuSlice(signal);
							if (!canContinue) return;
						}
						const sliceStart = getMonotonicNow();
						while (index < spec.items.length) {
							if (signal.aborted || disposed) return;
							spec.processItem(spec.items[index]);
							index += 1;
							if (
								index < spec.items.length
								&& (
									!isDocumentVisible()
									|| isUserActive()
									|| ownIntentWait()
									|| getMonotonicNow() - sliceStart >= sliceBudgetMs
								)
							) {
								const canContinue = await waitForNextCpuSlice(signal);
								if (!canContinue) return;
								break;
							}
						}
					}
				},
			});
		},

		prefetchOnHover(id, spec, hoverDelayMs = 80) {
			if (disposed || !id || typeof window === 'undefined') return;
			if (spec.mode === 'once' && completedOnceIds.has(id)) return;
			if (!isDocumentVisible()) return;
			const resource = spec.resource ?? 'network';
			if (resource === 'network' && shouldSkipBackgroundNetworkWarmup()) return;
			if (hoverTimers.has(id)) return;
			ensureEnvironmentListeners();

			const existing = tasks.get(id);
			if (existing && existing.status === 'running') {
				existing.promotedToIntent = true;
				return;
			}

			const timer = window.setTimeout(() => {
				hoverTimers.delete(id);
				if (disposed || !isDocumentVisible()) return;
				if (resource === 'network' && shouldSkipBackgroundNetworkWarmup()) return;
				upsertRecord({ ...spec, id, lane: 'intent', priority: 0 }, true);
				scheduleAll();
			}, Math.max(0, hoverDelayMs));
			hoverTimers.set(id, { timer, group: spec.group ?? existing?.group });
		},

		prefetchOnPress(id, spec) {
			if (disposed || !id) return Promise.resolve();
			clearHoverTimer(id);
			if (completedOnceIds.has(id)) return Promise.resolve();

			const existing = tasks.get(id);
			const resource = spec?.resource ?? existing?.resource ?? 'network';
			if (resource === 'network' && isNavigatorOffline()) {
				return Promise.resolve();
			}

			ensureEnvironmentListeners();
			const target = existing ?? (spec ? upsertRecord({ ...spec, id, lane: resource === 'cpu' ? 'idle' : 'intent', priority: resource === 'cpu' ? 1 : 0 }, true, resource !== 'cpu') : null);
			if (!target) return Promise.resolve();

			target.promotedToIntent = true;
			if (target.resource === 'cpu') {
				target.lane = 'idle';
				target.priority = 1;
				if (target.status === 'running' && target.inFlight) {
					return target.inFlight;
				}
				const waiter = resolveQueuedPromise(target);
				scheduleAll();
				return waiter;
			}

			target.lane = 'intent';
			target.priority = 0;
			target.directPress = true;
			if (target.status === 'running' && target.inFlight) {
				if (!target.slotReleased && target.slotBucket === 'hover') {
					hoverInFlight = Math.max(0, hoverInFlight - 1);
					pressInFlight += 1;
					target.slotBucket = 'press';
				}
				return target.inFlight;
			}
			const waiter = resolveQueuedPromise(target);
			scheduleAll();
			return target.inFlight ?? waiter;
		},

		cancelHover(id) {
			if (!id) return;
			clearHoverTimer(id);
			const rec = tasks.get(id);
			if (rec && rec.status === 'queued' && rec.lane === 'intent' && !rec.directPress) {
				tasks.delete(id);
				rec.controller.abort();
				settleQueuedWaiter(rec);
			}
		},

		cancel(id) {
			if (!id) return;
			clearHoverTimer(id);
			const rec = tasks.get(id);
			if (!rec) return;
			tasks.delete(id);
			rec.controller.abort();
			rec.releaseSlot?.();
			settleQueuedWaiter(rec);
		},

		cancelGroup(groupPrefix) {
			if (!groupPrefix) return;
			for (const [id, entry] of [...hoverTimers.entries()]) {
				if (!entry.group || !entry.group.startsWith(groupPrefix)) continue;
				const rec = tasks.get(id);
				if (rec?.promotedToIntent) continue;
				clearHoverTimer(id);
			}
			for (const [id, rec] of [...tasks.entries()]) {
				if (!rec.group || !rec.group.startsWith(groupPrefix)) continue;
				if (rec.promotedToIntent) continue;
				clearHoverTimer(id);
				tasks.delete(id);
				rec.controller.abort();
				rec.releaseSlot?.();
				settleQueuedWaiter(rec);
			}
		},

		armBootGate(fallbackTimeoutMs = 3000) {
			if (disposed || bootSettled) return;
			bootGateArmed = true;
			bootReady = false;
			clearBootTimer();
			if (typeof window !== 'undefined' && fallbackTimeoutMs > 0) {
				bootTimerId = window.setTimeout(() => {
					bootTimerId = null;
					if (!bootSettled && !disposed) {
						options.onBootGateTimeout?.();
					}
					bootGateHolds.clear();
					this.markBootSettled();
				}, fallbackTimeoutMs);
			}
		},

		holdBootGate(id) {
			if (disposed || bootSettled || !id) return () => {};
			bootGateHolds.add(id);
			let released = false;
			return () => {
				if (released) return;
				released = true;
				if (!bootGateHolds.delete(id)) return;
				if (bootGateHolds.size === 0 && bootSettleRequested && !bootSettled && !disposed) {
					bootSettled = true;
					bootReady = true;
					clearBootTimer();
					flushBootSettledListeners();
					scheduleAll();
				}
			};
		},

		markBootSettled() {
			if (disposed || bootSettled) return;
			if (bootGateHolds.size > 0) {
				bootSettleRequested = true;
				return;
			}
			bootSettled = true;
			bootReady = true;
			clearBootTimer();
			flushBootSettledListeners();
			scheduleAll();
		},

		onBootSettled(listener) {
			if (disposed) return () => {};
			if (!this.isBootGatePending()) {
				listener();
				return () => {};
			}
			bootSettledListeners.add(listener);
			return () => {
				bootSettledListeners.delete(listener);
			};
		},

		isBootSettled() {
			return bootSettled;
		},

		isBootGatePending() {
			return bootGateArmed && !bootSettled;
		},

		notifyStateChanged() {
			scheduleAll();
		},

		hasCompletedOnce(id) {
			return completedOnceIds.has(id);
		},

		dispose() {
			if (disposed) return;
			disposed = true;
			bootGateHolds.clear();
			bootSettledListeners.clear();
			bootSettleRequested = false;
			clearBootTimer();
			clearIdleSchedules();
			for (const entry of hoverTimers.values()) {
				if (typeof window !== 'undefined') window.clearTimeout(entry.timer);
			}
			hoverTimers.clear();
			for (const rec of tasks.values()) {
				rec.controller.abort();
				settleQueuedWaiter(rec);
			}
			tasks.clear();
			completedOnceIds.clear();
			if (listenersBound && typeof window !== 'undefined') {
				window.document.removeEventListener('visibilitychange', onEnvironmentChange);
				window.removeEventListener('online', onEnvironmentChange);
				window.removeEventListener('offline', onEnvironmentChange);
				activeConnection?.removeEventListener?.('change', onEnvironmentChange);
				activeConnection = undefined;
				listenersBound = false;
			}
		},
	};
}
