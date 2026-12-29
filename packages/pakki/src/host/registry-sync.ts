/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { isMissingApiEndpointError } from '@@/js/network.js';
import { cancelPakkiWarmup, enqueuePakkiWarmup, isPakkiBootGatePending } from '@/core/pakki-warmup.js';
import { pakkiApi, PakkiApiError } from '@/runtime/api.js';
import { subscribeGlobalEvent } from '@/runtime/global-events.js';
import { getAccount, subscribeSession } from '@/runtime/session.js';
import { pakkiStorage } from '@/runtime/storage.js';

type RegistrySession<T> = {
	id: string;
	current: () => boolean;
	stale: () => boolean;
	schedule: (delay?: number) => void;
	save: (key: string, value: T) => Promise<void>;
};

type RegistryHandler<T> = {
	reconcile: (record: T) => Promise<void>;
	refresh?: () => void;
	ignoreUpdate?: (key: string, value: unknown) => boolean;
	dispose: () => void;
};

type RegistrySetup<T> = (session: RegistrySession<T>) => RegistryHandler<Record<string, T>>;

type SyncOptions = {
	externalSignal?: AbortSignal;
	bulk?: Promise<Record<string, unknown> | null | undefined>;
};

type RegistryTask = {
	accountId: string;
	scope: string[];
	signal: AbortSignal;
	current: () => boolean;
	run: (options?: SyncOptions) => Promise<void>;
};

const READY_BATCH_DELAY_MS = 0;
const COALESCE_WAIT_MAX_MS = 250;
const PASSIVE_WAKE_FRESHNESS_MS = 15_000;

const ready = new Set<RegistryTask>();
const deferred = new Set<RegistryTask>();
const runningTasks = new Set<{ task: RegistryTask; hasPendingRerun: () => boolean }>();
let readyTimer: number | undefined;
let coalesceWaitStartedAt: number | undefined;
let bulkAvailable = true;

async function fetchRegistryScopes(tasks: RegistryTask[], token: string, externalSignal?: AbortSignal) {
	const controller = new window.AbortController();
	const abort = () => {
		if (externalSignal?.aborted || tasks.every(task => task.signal.aborted)) controller.abort();
	};
	externalSignal?.addEventListener('abort', abort, { once: true });
	for (const task of tasks) task.signal.addEventListener('abort', abort, { once: true });
	try {
		const values = await pakkiApi<(Record<string, unknown> | null)[]>(
			'i/registry/get-all-bulk',
			{ scopes: tasks.map(task => task.scope) },
			token,
			controller.signal,
			externalSignal ? { priority: 'low', silent: true } : undefined,
		);
		if (!Array.isArray(values) || values.length !== tasks.length) throw new Error('Invalid registry batch response');
		return values;
	} catch (error) {
		if (!isMissingApiEndpointError(error)) throw error;
		bulkAvailable = false;
		return undefined;
	} finally {
		externalSignal?.removeEventListener('abort', abort);
		for (const task of tasks) task.signal.removeEventListener('abort', abort);
	}
}

async function runRegistryTasks(queue: Set<RegistryTask>, externalSignal?: AbortSignal) {
	const tasks = [...queue].filter(task => task.current());
	queue.clear();
	const token = getAccount()?.token;
	const bulk = token && !externalSignal?.aborted && window.navigator.onLine !== false && bulkAvailable && tasks.length >= 2 && tasks.length <= 3
		? fetchRegistryScopes(tasks, token, externalSignal)
		: undefined;
	await Promise.all(tasks.map((task, index) => task.run({
		externalSignal,
		bulk: bulk?.then(values => values?.[index]),
	})));
}

function hasSiblingPendingRerun(): boolean {
	if (ready.size === 0) return false;
	const activeAccountIds = new Set<string>();
	for (const task of ready) {
		if (task.current()) activeAccountIds.add(task.accountId);
	}
	if (activeAccountIds.size === 0) return false;
	for (const entry of runningTasks) {
		if (entry.task.current() && activeAccountIds.has(entry.task.accountId) && entry.hasPendingRerun()) {
			return true;
		}
	}
	return false;
}

function flushReadyTasks(): void {
	readyTimer = undefined;
	if (hasSiblingPendingRerun()) {
		const now = Date.now();
		coalesceWaitStartedAt ??= now;
		const remainingMs = COALESCE_WAIT_MAX_MS - (now - coalesceWaitStartedAt);
		if (remainingMs > 0) {
			readyTimer = window.setTimeout(flushReadyTasks, remainingMs);
			return;
		}
	}
	coalesceWaitStartedAt = undefined;
	void runRegistryTasks(ready);
}

function enqueueReady(task: RegistryTask) {
	ready.add(task);
	readyTimer ??= window.setTimeout(flushReadyTasks, READY_BATCH_DELAY_MS);
}

function scheduleImmediateReadyFlushIfCoalesced(): void {
	if (ready.size === 0 || hasSiblingPendingRerun()) return;
	coalesceWaitStartedAt = undefined;
	window.clearTimeout(readyTimer);
	readyTimer = window.setTimeout(flushReadyTasks, READY_BATCH_DELAY_MS);
}

function syncAccount<T>(scope: string[], accepts: (key: string) => boolean, setup: RegistrySetup<T>, id: string, token: string) {
	const controller = new window.AbortController();
	const { signal } = controller;
	const warmupId = `boot:registry:${id}`;
	const task: RegistryTask = { accountId: id, scope, signal, current, run };
	let running = false;
	let rerun = false;
	let timer: number | undefined;
	let retryMs = 1000;
	let lastCleanSyncAt = 0;
	let pendingBootWarmup = isPakkiBootGatePending();
	let initialFetchStarted = false;
	const runningEntry = { task, hasPendingRerun: () => rerun };

	function current() {
		if (signal.aborted || getAccount()?.id !== id || getAccount()?.token !== token) return false;
		const storedAccount = pakkiStorage.getItemAsJson<{ id: string; token: string }>('account');
		return storedAccount?.id === id && storedAccount.token === token;
	}

	function cancelBootWarmup() {
		if (!pendingBootWarmup) return;
		pendingBootWarmup = false;
		deferred.delete(task);
		if (deferred.size === 0) cancelPakkiWarmup(warmupId);
	}

	function schedule(delay = 0) {
		if (signal.aborted || window.navigator.onLine === false) return;
		cancelBootWarmup();
		if (running) {
			rerun = true;
			return;
		}
		window.clearTimeout(timer);
		timer = undefined;
		if (delay > 0) {
			ready.delete(task);
			timer = window.setTimeout(() => {
				timer = undefined;
				enqueueReady(task);
			}, delay);
		} else {
			enqueueReady(task);
		}
	}

	const handler = setup({
		id,
		current,
		stale: () => !current() || rerun,
		schedule,
		save: (key, value) => {
			lastCleanSyncAt = 0;
			return pakkiApi<void>('i/registry/set', { scope, key, value }, token, signal);
		},
	});

	async function reconcile(requestSignal: AbortSignal, options: SyncOptions) {
		initialFetchStarted = true;
		const values = options.bulk && await options.bulk;
		requestSignal.throwIfAborted();
		if (!current() || rerun) return;
		if (values === null) throw new Error('Registry scope unavailable');
		const registry = values !== undefined ? values : await pakkiApi<Record<string, T>>(
			'i/registry/get-all',
			{ scope },
			token,
			requestSignal,
			options.externalSignal ? { priority: 'low', silent: true } : undefined,
		);
		requestSignal.throwIfAborted();
		if (!current() || rerun) return;
		if (!registry || typeof registry !== 'object' || Array.isArray(registry)) throw new Error('Invalid registry response');
		await handler.reconcile(registry as Record<string, T>);
	}

	async function run(options: SyncOptions = {}) {
		pendingBootWarmup = false;
		if (!current() || window.navigator.onLine === false) return;
		if (options.externalSignal?.aborted) return;
		const runController = options.externalSignal ? new window.AbortController() : null;
		const onExternalAbort = () => runController?.abort();
		const onMainAbort = () => runController?.abort();
		if (runController && options.externalSignal) {
			options.externalSignal.addEventListener('abort', onExternalAbort, { once: true });
			signal.addEventListener('abort', onMainAbort, { once: true });
		}
		running = true;
		runningTasks.add(runningEntry);
		let failed = false;
		let abortedByExternal = false;
		try {
			await reconcile(runController?.signal ?? signal, options);
			if (!rerun) lastCleanSyncAt = Date.now();
			retryMs = 1000;
		} catch (error) {
			if (!current()) return;
			if (options.externalSignal?.aborted) {
				abortedByExternal = true;
				return;
			}
			if (error instanceof PakkiApiError && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429) {
				console.warn('[pakki] Registry sync unavailable', error);
				return;
			}
			failed = true;
			if (retryMs === 1000) console.warn('[pakki] Registry sync failed, will retry', error);
		} finally {
			if (runController && options.externalSignal) {
				options.externalSignal.removeEventListener('abort', onExternalAbort);
				signal.removeEventListener('abort', onMainAbort);
			}
			running = false;
			runningTasks.delete(runningEntry);
			const shouldRerun = rerun;
			rerun = false;
			if (abortedByExternal && current() && !shouldRerun) {
				if (isPakkiBootGatePending()) {
					pendingBootWarmup = true;
					enqueueBootSync();
				} else {
					schedule(0);
				}
			} else if (shouldRerun || failed) {
				schedule(shouldRerun ? 0 : retryMs);
			}
			scheduleImmediateReadyFlushIfCoalesced();
			if (failed) retryMs = Math.min(retryMs * 2, 60000);
		}
	}

	const enqueueBootSync = () => {
		deferred.add(task);
		enqueuePakkiWarmup({
			id: warmupId,
			group: 'boot:registry',
			lane: 'idle',
			priority: 1,
			mode: 'repeatable',
			resource: 'network',
			allowOnSaveData: true,
			interTaskDelayMs: 120,
			run: externalSignal => runRegistryTasks(deferred, externalSignal),
		});
	};

	const refresh = () => {
		handler.refresh?.();
		if (running) {
			rerun = true;
			return;
		}
		if (pendingBootWarmup && !initialFetchStarted) {
			return;
		}
		if (timer !== undefined || ready.has(task)) {
			schedule();
			return;
		}
		if (isPakkiBootGatePending()) {
			pendingBootWarmup = true;
			enqueueBootSync();
			return;
		}
		schedule();
	};
	const connected = subscribeGlobalEvent('mainStreamConnected', refresh);
	const updated = subscribeGlobalEvent('registryUpdated', event => {
		if (!accepts(event.key) || event.scope?.length !== scope.length || !event.scope.every((part, i) => part === scope[i])) return;
		if (!current() || handler.ignoreUpdate?.(event.key, event.value)) return;
		lastCleanSyncAt = 0;
		schedule();
	});
	const passiveWake = () => {
		if (timer !== undefined || ready.has(task) || pendingBootWarmup) return;
		if (lastCleanSyncAt > 0 && (Date.now() - lastCleanSyncAt) < PASSIVE_WAKE_FRESHNESS_MS) return;
		schedule();
	};
	window.addEventListener('online', refresh, { signal });
	window.addEventListener('pageshow', ev => { if (ev.persisted) passiveWake(); }, { signal });
	window.document.addEventListener('visibilitychange', () => {
		if (!window.document.hidden) passiveWake();
	}, { signal });
	if (pendingBootWarmup) {
		enqueueBootSync();
	} else {
		schedule();
	}

	return () => {
		cancelBootWarmup();
		controller.abort();
		ready.delete(task);
		runningTasks.delete(runningEntry);
		scheduleImmediateReadyFlushIfCoalesced();
		if (ready.size === 0) {
			window.clearTimeout(readyTimer);
			readyTimer = undefined;
			coalesceWaitStartedAt = undefined;
		}
		window.clearTimeout(timer);
		handler.dispose();
		connected();
		updated();
	};
}

export function resetPakkiRegistrySyncForTest(): void {
	ready.clear();
	deferred.clear();
	runningTasks.clear();
	window.clearTimeout(readyTimer);
	readyTimer = undefined;
	coalesceWaitStartedAt = undefined;
	bulkAvailable = true;
}

export function startPakkiRegistrySync<T>(scope: string[], accepts: (key: string) => boolean, setup: RegistrySetup<T>) {
	let account = getAccount();
	const start = () => account?.token ? syncAccount(scope, accepts, setup, account.id, account.token) : undefined;
	let stop = start();
	const unsubscribe = subscribeSession(() => {
		const next = getAccount();
		if (next?.id === account?.id && next?.token === account?.token) return;
		stop?.();
		account = next;
		stop = start();
	});
	return () => {
		unsubscribe();
		stop?.();
	};
}

export type LayoutSession<T> = Omit<RegistrySession<T>, 'save'> & { save: (value: T) => Promise<void> };

export function startPakkiLayoutSync<T>(scope: string[], key: string, setup: (session: LayoutSession<T>) => RegistryHandler<T | undefined>) {
	return startPakkiRegistrySync<T>(scope, name => name === key, session => {
		const handler = setup({ ...session, save: value => session.save(key, value) });
		return { ...handler, reconcile: registry => handler.reconcile(registry[key]) };
	});
}
