/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	computePersistentBackoffMs,
	generateIdempotencyKey,
	isNavigatorOnline,
	resolveIdempotentAttemptTimeoutMs,
} from './network.js';

export type PersistedIntentRecord<TState, TMeta = undefined> = {
	targetKey: string;
	baseline: TState;
	desired: TState;
	meta?: TMeta;
	idempotencyKey: string;
	maybeDispatched: boolean;
	createdAt: number;
	updatedAt: number;
};

export type OutboxErrorDisposition =
	| { kind: 'converged' }
	| { kind: 'terminal' }
	| { kind: 'rate-limit'; retryAtMs: number }
	| { kind: 'transient' };

export type OutboxExecuteContext<TState, TMeta = undefined> = {
	accountId: string;
	targetKey: string;
	baseline: TState;
	desired: TState;
	meta?: TMeta;
	idempotencyKey: string;
	attempt: number;
	timeoutMs: number;
	keepalive: boolean;
};

export type PersistentIntentOutboxOptions<TState, TMeta = undefined> = {
	namespace: string;
	getAccountId: () => string | null;
	isEqual: (a: TState, b: TState) => boolean;
	execute: (ctx: OutboxExecuteContext<TState, TMeta>) => Promise<void>;
	classifyError: (error: unknown, desired: TState) => OutboxErrorDisposition;
	isValidRecord?: (raw: unknown) => raw is PersistedIntentRecord<TState, TMeta>;
	maxEntries?: number;
	entryTtlMs?: number;
	maxKeepaliveSprint?: number;
	random?: () => number;
	onSettled?: (event: {
		accountId: string;
		targetKey: string;
		outcome: 'converged' | 'terminal' | 'cancelled';
		desired: TState;
	}) => void;
	onRemoteUpdate?: (event: {
		accountId: string;
		targetKey: string;
		record: PersistedIntentRecord<TState, TMeta> | null;
	}) => void;
};

export type PersistentIntentOutbox<TState, TMeta = undefined> = {
	enqueue: (params: {
		targetKey: string;
		currentConfirmed: TState;
		desired: TState;
		meta?: TMeta;
		accountId?: string | null;
	}) => void;
	getPending: (targetKey: string, accountId?: string | null) => PersistedIntentRecord<TState, TMeta> | undefined;
	isPending: (targetKey: string, accountId?: string | null) => boolean;
	dropTarget: (targetKey: string, accountId?: string | null) => void;
	clearAccount: (accountId?: string | null) => void;
	flushNow: () => void;
	dispose: () => void;
};

const DEFAULT_MAX_ENTRIES = 200;
const DEFAULT_ENTRY_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_MAX_KEEPALIVE_SPRINT = 4;
const REMOTE_TAKEOVER_DELAY_MS = 4_500;

type LiveOutboxHandle = {
	namespace: string;
	clearInMemoryForAccount: (accountId: string) => void;
	pauseInMemory: (accountId?: string | null) => void;
};

const liveOutboxes = new Set<LiveOutboxHandle>();

export function makePersistentOutboxStorageKey(namespace: string, accountId: string): `miux:${string}` {
	return `miux:outbox:${namespace}:${accountId}`;
}

export function pausePersistentOutboxInMemory(namespace: string, accountId?: string | null): void {
	for (const live of liveOutboxes) {
		if (live.namespace === namespace) {
			live.pauseInMemory(accountId);
		}
	}
}

export function clearPersistentOutboxStorage(namespace: string, accountId: string | null | undefined): void {
	if (!accountId) return;
	for (const live of liveOutboxes) {
		if (live.namespace === namespace) {
			live.clearInMemoryForAccount(accountId);
		}
	}
	if (typeof window === 'undefined') return;
	try {
		window.localStorage.removeItem(makePersistentOutboxStorageKey(namespace, accountId));
	} catch {
		return;
	}
}

export function createPersistentIntentOutbox<TState, TMeta = undefined>(
	options: PersistentIntentOutboxOptions<TState, TMeta>,
): PersistentIntentOutbox<TState, TMeta> {
	const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
	const entryTtlMs = options.entryTtlMs ?? DEFAULT_ENTRY_TTL_MS;
	const maxKeepaliveSprint = options.maxKeepaliveSprint ?? DEFAULT_MAX_KEEPALIVE_SPRINT;
	const random = options.random ?? Math.random;

	let loadedAccountId: string | null = null;
	let entries = new Map<string, PersistedIntentRecord<TState, TMeta>>();
	const inFlightKeys = new Set<string>();
	const remoteAdoptedTargets = new Set<string>();
	const persistedIntentKeys = new Set<string>();
	const retryAttempts = new Map<string, number>();
	const retryNotBefore = new Map<string, number>();
	const timers = new Map<string, number>();
	const targetGenerations = new Map<string, number>();
	const sprintedIdempotencyKeys = new Set<string>();
	let disposed = false;

	const makePersistedIntentKey = (accountId: string, targetKey: string, idempotencyKey: string): string =>
		`${accountId}\0${targetKey}\0${idempotencyKey}`;

	const clearPersistedIntentsForTarget = (accountId: string, targetKey: string): void => {
		const prefix = `${accountId}\0${targetKey}\0`;
		for (const key of persistedIntentKeys) {
			if (key.startsWith(prefix)) persistedIntentKeys.delete(key);
		}
	};

	const clearPersistedIntentsForAccount = (accountId: string): void => {
		const prefix = `${accountId}\0`;
		for (const key of persistedIntentKeys) {
			if (key.startsWith(prefix)) persistedIntentKeys.delete(key);
		}
	};

	const isActiveAccountMatch = (accountId: string): boolean => {
		const active = options.getAccountId();
		return active === accountId;
	};

	const isStoppedForAccount = (accountId: string): boolean =>
		disposed || loadedAccountId !== accountId || !isActiveAccountMatch(accountId);

	const isDocumentHidden = (): boolean => {
		if (typeof window === 'undefined') return false;
		const doc = window.document;
		return doc.visibilityState === 'hidden' || Boolean(doc.hidden);
	};

	const bumpGeneration = (targetKey: string): number => {
		const next = (targetGenerations.get(targetKey) ?? 0) + 1;
		targetGenerations.set(targetKey, next);
		return next;
	};

	const clearTimer = (targetKey: string): void => {
		const timer = timers.get(targetKey);
		if (timer !== undefined) {
			window.clearTimeout(timer);
			timers.delete(targetKey);
		}
	};

	const clearAllTimers = (): void => {
		for (const timer of timers.values()) {
			window.clearTimeout(timer);
		}
		timers.clear();
	};

	const isDefaultValidRecord = (raw: unknown): raw is PersistedIntentRecord<TState, TMeta> => {
		if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
		const rec = raw as Record<string, unknown>;
		return typeof rec.targetKey === 'string'
			&& rec.targetKey.length > 0
			&& 'baseline' in rec
			&& 'desired' in rec
			&& typeof rec.idempotencyKey === 'string'
			&& rec.idempotencyKey.length > 0
			&& typeof rec.maybeDispatched === 'boolean'
			&& typeof rec.createdAt === 'number'
			&& typeof rec.updatedAt === 'number';
	};

	const validateRecord = options.isValidRecord ?? isDefaultValidRecord;

	type RemovedIntentRef = {
		targetKey: string;
		idempotencyKey: string;
		updatedAt: number;
	};

	const persistEntries = (accountId: string, removed?: RemovedIntentRef, localWriteTargetKey?: string): void => {
		if (typeof window === 'undefined') return;
		const storageKey = makePersistentOutboxStorageKey(options.namespace, accountId);
		const now = Date.now();
		const merged = new Map<string, PersistedIntentRecord<TState, TMeta>>(entries);
		const adoptedFromStorage: Array<{ targetKey: string; record: PersistedIntentRecord<TState, TMeta> }> = [];
		const settledFromStorage: Array<{ targetKey: string; idempotencyKey: string }> = [];
		const storageTargetKeys = new Set<string>();
		let storageReadable = false;

		try {
			const rawExisting = window.localStorage.getItem(storageKey);
			if (rawExisting == null) {
				storageReadable = true;
			} else {
				try {
					const parsed = JSON.parse(rawExisting) as unknown;
					if (Array.isArray(parsed)) {
						storageReadable = true;
						for (const item of parsed) {
							if (!validateRecord(item)) continue;
							storageTargetKeys.add(item.targetKey);
							if (removed && item.targetKey === removed.targetKey) {
								// Only drop the settled intent itself or older intents; never wipe a newer cross-tab write.
								if (item.idempotencyKey === removed.idempotencyKey || item.updatedAt < removed.updatedAt) {
									continue;
								}
							}
							if (now - item.updatedAt > entryTtlMs) continue;
							const local = merged.get(item.targetKey);
							if (!local) {
								if (merged.size < maxEntries) {
									merged.set(item.targetKey, item);
								}
							} else if (item.idempotencyKey !== local.idempotencyKey) {
								// Preserve newer cross-tab intents even if our older intent is still in flight;
								// for the target explicitly being written by this tab, local wins on equal timestamp.
								const storageIsNewer = item.targetKey === localWriteTargetKey
									? item.updatedAt > local.updatedAt
									: item.updatedAt >= local.updatedAt;
								if (storageIsNewer) {
									merged.set(item.targetKey, item);
									adoptedFromStorage.push({ targetKey: item.targetKey, record: item });
								}
							}
						}
					}
				} catch {
				}
			}
			if (storageReadable) {
				for (const [targetKey, local] of [...merged.entries()]) {
					if (targetKey === localWriteTargetKey) continue;
					if (storageTargetKeys.has(targetKey)) continue;
					// Never resurrect an entry that was already persisted to localStorage and removed by another tab.
					if (persistedIntentKeys.has(makePersistedIntentKey(accountId, targetKey, local.idempotencyKey))) {
						merged.delete(targetKey);
						settledFromStorage.push({ targetKey, idempotencyKey: local.idempotencyKey });
					}
				}
			}
			if (merged.size === 0) {
				window.localStorage.removeItem(storageKey);
			} else {
				window.localStorage.setItem(storageKey, JSON.stringify([...merged.values()]));
				for (const [targetKey, rec] of merged.entries()) {
					if (entries.get(targetKey)?.idempotencyKey === rec.idempotencyKey) {
						persistedIntentKeys.add(makePersistedIntentKey(accountId, targetKey, rec.idempotencyKey));
					}
				}
			}
		} catch {
		}

		for (const { targetKey, idempotencyKey } of settledFromStorage) {
			const currentLocal = entries.get(targetKey);
			if (!currentLocal || currentLocal.idempotencyKey !== idempotencyKey) continue;
			clearTimer(targetKey);
			bumpGeneration(targetKey);
			clearPersistedIntentsForTarget(accountId, targetKey);
			sprintedIdempotencyKeys.delete(currentLocal.idempotencyKey);
			entries.delete(targetKey);
			remoteAdoptedTargets.delete(targetKey);
			retryAttempts.delete(targetKey);
			retryNotBefore.delete(targetKey);
			options.onRemoteUpdate?.({ accountId, targetKey, record: null });
		}
		for (const { targetKey, record } of adoptedFromStorage) {
			const currentLocal = entries.get(targetKey);
			if (currentLocal && currentLocal.idempotencyKey === record.idempotencyKey) continue;
			if (currentLocal) {
				sprintedIdempotencyKeys.delete(currentLocal.idempotencyKey);
			}
			clearTimer(targetKey);
			bumpGeneration(targetKey);
			clearPersistedIntentsForTarget(accountId, targetKey);
			entries.set(targetKey, record);
			remoteAdoptedTargets.add(targetKey);
			persistedIntentKeys.add(makePersistedIntentKey(accountId, targetKey, record.idempotencyKey));
			retryAttempts.delete(targetKey);
			retryNotBefore.delete(targetKey);
			options.onRemoteUpdate?.({ accountId, targetKey, record });
			if (!inFlightKeys.has(targetKey)) {
				scheduleDispatch(accountId, targetKey, Math.max(0, REMOTE_TAKEOVER_DELAY_MS - Math.max(0, now - record.updatedAt)));
			}
		}
	};

	const readEntriesFromStorageChecked = (accountId: string): {
		readable: boolean;
		entries: Map<string, PersistedIntentRecord<TState, TMeta>>;
	} => {
		const nextMap = new Map<string, PersistedIntentRecord<TState, TMeta>>();
		if (typeof window === 'undefined') return { readable: false, entries: nextMap };
		const storageKey = makePersistentOutboxStorageKey(options.namespace, accountId);
		let rawText: string | null = null;
		try {
			rawText = window.localStorage.getItem(storageKey);
		} catch {
			return { readable: false, entries: nextMap };
		}
		if (!rawText) return { readable: true, entries: nextMap };

		let parsed: unknown;
		try {
			parsed = JSON.parse(rawText);
		} catch {
			return { readable: false, entries: nextMap };
		}
		if (!Array.isArray(parsed)) return { readable: false, entries: nextMap };

		const now = Date.now();
		let pruned = false;
		for (const item of parsed) {
			if (!validateRecord(item)) {
				pruned = true;
				continue;
			}
			if (now - item.updatedAt > entryTtlMs) {
				pruned = true;
				continue;
			}
			nextMap.set(item.targetKey, item);
		}
		while (nextMap.size > maxEntries) {
			const oldestKey = nextMap.keys().next().value;
			if (oldestKey === undefined) break;
			nextMap.delete(oldestKey);
			pruned = true;
		}
		if (pruned) {
			try {
				if (nextMap.size === 0) {
					window.localStorage.removeItem(storageKey);
				} else {
					window.localStorage.setItem(storageKey, JSON.stringify([...nextMap.values()]));
				}
			} catch {
				return { readable: true, entries: nextMap };
			}
		}
		return { readable: true, entries: nextMap };
	};

	const findSupersedingRemoteRecord = (
		accountId: string,
		targetKey: string,
		settled: Pick<PersistedIntentRecord<TState, TMeta>, 'idempotencyKey' | 'updatedAt'>,
	): PersistedIntentRecord<TState, TMeta> | null => {
		const remote = readEntriesFromStorageChecked(accountId).entries.get(targetKey);
		if (!remote) return null;
		if (remote.idempotencyKey !== settled.idempotencyKey && remote.updatedAt >= settled.updatedAt) {
			return remote;
		}
		return null;
	};

	const readEntriesFromStorage = (accountId: string): Map<string, PersistedIntentRecord<TState, TMeta>> =>
		readEntriesFromStorageChecked(accountId).entries;

	const ensureAccountLoaded = (explicitAccountId?: string | null): string | null => {
		const accountId = explicitAccountId !== undefined ? explicitAccountId : options.getAccountId();
		if (!accountId) {
			if (loadedAccountId !== null) {
				clearPersistedIntentsForAccount(loadedAccountId);
				clearAllTimers();
				entries.clear();
				inFlightKeys.clear();
				remoteAdoptedTargets.clear();
				retryAttempts.clear();
				retryNotBefore.clear();
				sprintedIdempotencyKeys.clear();
				loadedAccountId = null;
			}
			return null;
		}
		if (loadedAccountId !== accountId) {
			if (loadedAccountId !== null) {
				clearPersistedIntentsForAccount(loadedAccountId);
			}
			clearAllTimers();
			inFlightKeys.clear();
			remoteAdoptedTargets.clear();
			retryAttempts.clear();
			retryNotBefore.clear();
			sprintedIdempotencyKeys.clear();
			loadedAccountId = accountId;
			entries = readEntriesFromStorage(accountId);
			for (const [targetKey, rec] of entries.entries()) {
				persistedIntentKeys.add(makePersistedIntentKey(accountId, targetKey, rec.idempotencyKey));
			}
			if (!disposed && entries.size > 0 && isNavigatorOnline() && !isDocumentHidden()) {
				for (const targetKey of entries.keys()) {
					scheduleDispatch(accountId, targetKey, 0);
				}
			}
		}
		return accountId;
	};

	const removeEntryInternal = (
		accountId: string,
		targetKey: string,
		outcome?: 'converged' | 'terminal' | 'cancelled',
	): void => {
		const prev = entries.get(targetKey);
		clearTimer(targetKey);
		retryAttempts.delete(targetKey);
		retryNotBefore.delete(targetKey);
		if (!prev) return;
		sprintedIdempotencyKeys.delete(prev.idempotencyKey);
		clearPersistedIntentsForTarget(accountId, targetKey);
		remoteAdoptedTargets.delete(targetKey);
		entries.delete(targetKey);
		persistEntries(accountId, {
			targetKey,
			idempotencyKey: prev.idempotencyKey,
			updatedAt: prev.updatedAt,
		});
		if (outcome) {
			options.onSettled?.({
				accountId,
				targetKey,
				outcome,
				desired: prev.desired,
			});
		}
	};

	const enforceLruBound = (): void => {
		while (entries.size > maxEntries) {
			let victim: string | undefined;
			for (const k of entries.keys()) {
				if (!inFlightKeys.has(k)) {
					victim = k;
					break;
				}
			}
			const toRemove = victim ?? entries.keys().next().value;
			if (toRemove === undefined) break;
			clearTimer(toRemove);
			if (loadedAccountId !== null) {
				clearPersistedIntentsForTarget(loadedAccountId, toRemove);
			}
			remoteAdoptedTargets.delete(toRemove);
			entries.delete(toRemove);
			retryAttempts.delete(toRemove);
			retryNotBefore.delete(toRemove);
		}
	};

	function scheduleDispatch(accountId: string, targetKey: string, delayMs: number): void {
		if (isStoppedForAccount(accountId)) return;
		if (!entries.has(targetKey) || inFlightKeys.has(targetKey)) return;
		if (!isNavigatorOnline() || isDocumentHidden()) {
			clearTimer(targetKey);
			return;
		}
		clearTimer(targetKey);
		const now = Date.now();
		const notBefore = retryNotBefore.get(targetKey) ?? 0;
		const effectiveDelay = Math.max(0, delayMs, notBefore - now);
		if (effectiveDelay === 0) {
			void runWorker(accountId, targetKey);
			return;
		}
		const timer = window.setTimeout(() => {
			timers.delete(targetKey);
			void runWorker(accountId, targetKey);
		}, effectiveDelay);
		timers.set(targetKey, timer);
	}

	async function runWorker(accountId: string, targetKey: string): Promise<void> {
		if (isStoppedForAccount(accountId)) {
			if (loadedAccountId === accountId && !isActiveAccountMatch(accountId)) {
				pauseInMemory(accountId);
			}
			return;
		}
		if (inFlightKeys.has(targetKey)) return;
		if (!isNavigatorOnline() || isDocumentHidden()) return;

		const initial = entries.get(targetKey);
		if (!initial) return;
		if (Date.now() - initial.updatedAt > entryTtlMs) {
			removeEntryInternal(accountId, targetKey);
			return;
		}

		const notBefore = retryNotBefore.get(targetKey) ?? 0;
		const now = Date.now();
		if (notBefore > now) {
			scheduleDispatch(accountId, targetKey, notBefore - now);
			return;
		}

		inFlightKeys.add(targetKey);
		try {
			while (!isStoppedForAccount(accountId) && isNavigatorOnline() && !isDocumentHidden()) {
				const current = entries.get(targetKey);
				if (!current) return;

				if (options.isEqual(current.desired, current.baseline) && !current.maybeDispatched) {
					removeEntryInternal(accountId, targetKey, 'cancelled');
					return;
				}

				const stepDesired = current.desired;
				const stepBaseline = current.baseline;
				const stepMeta = current.meta;
				const stepIdempKey = current.idempotencyKey;
				const stepGen = targetGenerations.get(targetKey) ?? 0;
				const attempt = retryAttempts.get(targetKey) ?? 0;

				const wasPersistedBeforeAttempt = persistedIntentKeys.has(makePersistedIntentKey(accountId, targetKey, stepIdempKey));
				if (!current.maybeDispatched || !wasPersistedBeforeAttempt) {
					if (!current.maybeDispatched) {
						const marked: PersistedIntentRecord<TState, TMeta> = {
							...current,
							maybeDispatched: true,
						};
						entries.set(targetKey, marked);
					}
					persistEntries(accountId, undefined, wasPersistedBeforeAttempt ? undefined : targetKey);
					const afterPersist = entries.get(targetKey);
					if (!afterPersist) return;
					if (afterPersist.idempotencyKey !== stepIdempKey) {
						if (remoteAdoptedTargets.has(targetKey)) {
							inFlightKeys.delete(targetKey);
							scheduleDispatch(accountId, targetKey, Math.max(0, REMOTE_TAKEOVER_DELAY_MS - Math.max(0, Date.now() - afterPersist.updatedAt)));
							return;
						}
						continue;
					}
				}

				try {
					await options.execute({
						accountId,
						targetKey,
						baseline: stepBaseline,
						desired: stepDesired,
						meta: stepMeta,
						idempotencyKey: stepIdempKey,
						attempt,
						timeoutMs: resolveIdempotentAttemptTimeoutMs(attempt),
						keepalive: false,
					});
				} catch (err) {
					if (isStoppedForAccount(accountId)) return;
					const latestAfterErr = entries.get(targetKey);
					if (!latestAfterErr) return;

					const superseded = (targetGenerations.get(targetKey) ?? 0) !== stepGen
						|| !options.isEqual(latestAfterErr.desired, stepDesired);
					const disposition = options.classifyError(err, stepDesired);

					if (disposition.kind === 'converged') {
						retryAttempts.delete(targetKey);
						retryNotBefore.delete(targetKey);
						if (!superseded) {
							const remoteRec = findSupersedingRemoteRecord(accountId, targetKey, latestAfterErr);
							if (remoteRec) {
								clearPersistedIntentsForTarget(accountId, targetKey);
								entries.set(targetKey, remoteRec);
								remoteAdoptedTargets.add(targetKey);
								persistedIntentKeys.add(makePersistedIntentKey(accountId, targetKey, remoteRec.idempotencyKey));
								options.onRemoteUpdate?.({ accountId, targetKey, record: remoteRec });
								inFlightKeys.delete(targetKey);
								scheduleDispatch(accountId, targetKey, Math.max(0, REMOTE_TAKEOVER_DELAY_MS - Math.max(0, Date.now() - remoteRec.updatedAt)));
								return;
							}
							removeEntryInternal(accountId, targetKey, 'converged');
							return;
						}
						if (remoteAdoptedTargets.has(targetKey)) {
							inFlightKeys.delete(targetKey);
							scheduleDispatch(accountId, targetKey, Math.max(0, REMOTE_TAKEOVER_DELAY_MS - Math.max(0, Date.now() - latestAfterErr.updatedAt)));
							return;
						}
						const advanced: PersistedIntentRecord<TState, TMeta> = {
							...latestAfterErr,
							baseline: stepDesired,
						};
						entries.set(targetKey, advanced);
						const advancedWasPersisted = persistedIntentKeys.has(makePersistedIntentKey(accountId, targetKey, advanced.idempotencyKey));
						persistEntries(accountId, undefined, advancedWasPersisted ? undefined : targetKey);
						continue;
					}

					if (superseded) {
						retryAttempts.delete(targetKey);
						retryNotBefore.delete(targetKey);
						if (remoteAdoptedTargets.has(targetKey)) {
							inFlightKeys.delete(targetKey);
							scheduleDispatch(accountId, targetKey, Math.max(0, REMOTE_TAKEOVER_DELAY_MS - Math.max(0, Date.now() - latestAfterErr.updatedAt)));
							return;
						}
						continue;
					}

					if (disposition.kind === 'terminal') {
						const remoteRec = findSupersedingRemoteRecord(accountId, targetKey, latestAfterErr);
						if (remoteRec) {
							clearPersistedIntentsForTarget(accountId, targetKey);
							entries.set(targetKey, remoteRec);
							remoteAdoptedTargets.add(targetKey);
							persistedIntentKeys.add(makePersistedIntentKey(accountId, targetKey, remoteRec.idempotencyKey));
							options.onRemoteUpdate?.({ accountId, targetKey, record: remoteRec });
							inFlightKeys.delete(targetKey);
							scheduleDispatch(accountId, targetKey, Math.max(0, REMOTE_TAKEOVER_DELAY_MS - Math.max(0, Date.now() - remoteRec.updatedAt)));
							return;
						}
						removeEntryInternal(accountId, targetKey, 'terminal');
						return;
					}

					// Guard against cross-tab writes or settlements that happened while this request was in flight
					// even if a StorageEvent was delayed or coalesced. Only treat absence from storage as a
					// cross-tab settlement if this exact intent had actually been persisted earlier (never on QuotaExceededError).
					const snapshot = readEntriesFromStorageChecked(accountId);
					if (snapshot.readable) {
						const remoteRec = snapshot.entries.get(targetKey);
						const wasPersisted = persistedIntentKeys.has(makePersistedIntentKey(accountId, targetKey, stepIdempKey));
						if (!remoteRec && wasPersisted) {
							clearTimer(targetKey);
							clearPersistedIntentsForTarget(accountId, targetKey);
							sprintedIdempotencyKeys.delete(latestAfterErr.idempotencyKey);
							entries.delete(targetKey);
							remoteAdoptedTargets.delete(targetKey);
							retryAttempts.delete(targetKey);
							retryNotBefore.delete(targetKey);
							options.onRemoteUpdate?.({ accountId, targetKey, record: null });
							return;
						}
						if (remoteRec && remoteRec.idempotencyKey !== stepIdempKey && remoteRec.updatedAt >= latestAfterErr.updatedAt) {
							clearPersistedIntentsForTarget(accountId, targetKey);
							entries.set(targetKey, remoteRec);
							remoteAdoptedTargets.add(targetKey);
							persistedIntentKeys.add(makePersistedIntentKey(accountId, targetKey, remoteRec.idempotencyKey));
							retryAttempts.delete(targetKey);
							retryNotBefore.delete(targetKey);
							options.onRemoteUpdate?.({ accountId, targetKey, record: remoteRec });
							inFlightKeys.delete(targetKey);
							scheduleDispatch(accountId, targetKey, Math.max(0, REMOTE_TAKEOVER_DELAY_MS - Math.max(0, Date.now() - remoteRec.updatedAt)));
							return;
						}
					}

					if (disposition.kind === 'rate-limit') {
						const jitterMs = Math.round(80 + random() * 220);
						const wakeAt = Math.max(Date.now() + 400, disposition.retryAtMs + jitterMs);
						retryNotBefore.set(targetKey, wakeAt);
						retryAttempts.set(targetKey, 0);
						inFlightKeys.delete(targetKey);
						scheduleDispatch(accountId, targetKey, wakeAt - Date.now());
						return;
					}

					const nextAttempt = attempt + 1;
					retryAttempts.set(targetKey, nextAttempt);
					const delay = computePersistentBackoffMs(attempt, random);
					inFlightKeys.delete(targetKey);
					scheduleDispatch(accountId, targetKey, delay);
					return;
				}

				if (isStoppedForAccount(accountId)) return;
				const latest = entries.get(targetKey);
				if (!latest) return;

				retryAttempts.delete(targetKey);
				retryNotBefore.delete(targetKey);

				const superseded = (targetGenerations.get(targetKey) ?? 0) !== stepGen
					|| !options.isEqual(latest.desired, stepDesired);
				if (!superseded) {
					const remoteRec = findSupersedingRemoteRecord(accountId, targetKey, latest);
					if (remoteRec) {
						clearPersistedIntentsForTarget(accountId, targetKey);
						entries.set(targetKey, remoteRec);
						remoteAdoptedTargets.add(targetKey);
						persistedIntentKeys.add(makePersistedIntentKey(accountId, targetKey, remoteRec.idempotencyKey));
						options.onRemoteUpdate?.({ accountId, targetKey, record: remoteRec });
						inFlightKeys.delete(targetKey);
						scheduleDispatch(accountId, targetKey, Math.max(0, REMOTE_TAKEOVER_DELAY_MS - Math.max(0, Date.now() - remoteRec.updatedAt)));
						return;
					}
					removeEntryInternal(accountId, targetKey, 'converged');
					return;
				}

				if (remoteAdoptedTargets.has(targetKey)) {
					inFlightKeys.delete(targetKey);
					scheduleDispatch(accountId, targetKey, Math.max(0, REMOTE_TAKEOVER_DELAY_MS - Math.max(0, Date.now() - latest.updatedAt)));
					return;
				}

				const advanced: PersistedIntentRecord<TState, TMeta> = {
					...latest,
					baseline: stepDesired,
				};
				entries.set(targetKey, advanced);
				const advancedWasPersisted = persistedIntentKeys.has(makePersistedIntentKey(accountId, targetKey, advanced.idempotencyKey));
				persistEntries(accountId, undefined, advancedWasPersisted ? undefined : targetKey);
			}
		} finally {
			inFlightKeys.delete(targetKey);
		}
	}

	const enqueue: PersistentIntentOutbox<TState, TMeta>['enqueue'] = ({
		targetKey,
		currentConfirmed,
		desired,
		meta,
		accountId: explicitAccountId,
	}) => {
		if (disposed || !targetKey) return;
		const accountId = ensureAccountLoaded(explicitAccountId);
		if (!accountId) return;

		const existing = entries.get(targetKey);
		const now = Date.now();
		bumpGeneration(targetKey);
		remoteAdoptedTargets.delete(targetKey);
		retryAttempts.delete(targetKey);
		retryNotBefore.delete(targetKey);
		clearTimer(targetKey);

		if (!existing) {
			if (options.isEqual(desired, currentConfirmed)) {
				return;
			}
			const record: PersistedIntentRecord<TState, TMeta> = {
				targetKey,
				baseline: currentConfirmed,
				desired,
				...(meta !== undefined ? { meta } : {}),
				idempotencyKey: generateIdempotencyKey(),
				maybeDispatched: false,
				createdAt: now,
				updatedAt: now,
			};
			entries.set(targetKey, record);
			enforceLruBound();
			persistEntries(accountId, undefined, targetKey);
			if (!remoteAdoptedTargets.has(targetKey)) {
				scheduleDispatch(accountId, targetKey, 0);
			}
			return;
		}

		// Offline / pre-dispatch cancellation back to original baseline needs zero network traffic.
		if (!existing.maybeDispatched && !inFlightKeys.has(targetKey) && options.isEqual(desired, existing.baseline)) {
			removeEntryInternal(accountId, targetKey, 'cancelled');
			return;
		}

		const sameDesired = options.isEqual(existing.desired, desired);
		if (!sameDesired) {
			sprintedIdempotencyKeys.delete(existing.idempotencyKey);
			clearPersistedIntentsForTarget(accountId, targetKey);
		}
		const { meta: _prevMeta, ...existingWithoutMeta } = existing;
		const updated: PersistedIntentRecord<TState, TMeta> = {
			...existingWithoutMeta,
			desired,
			...(meta !== undefined ? { meta } : {}),
			idempotencyKey: sameDesired ? existing.idempotencyKey : generateIdempotencyKey(),
			updatedAt: Math.max(now, existing.updatedAt + 1),
		};
		entries.delete(targetKey);
		entries.set(targetKey, updated);
		persistEntries(accountId, undefined, targetKey);
		if (!remoteAdoptedTargets.has(targetKey)) {
			scheduleDispatch(accountId, targetKey, 0);
		}
	};

	const flushAllImmediate = (): void => {
		if (disposed) return;
		const accountId = ensureAccountLoaded();
		if (!accountId || entries.size === 0) return;
		if (!isNavigatorOnline() || isDocumentHidden()) return;
		const now = Date.now();
		for (const targetKey of [...entries.keys()]) {
			retryAttempts.set(targetKey, 0);
			const notBefore = retryNotBefore.get(targetKey) ?? 0;
			scheduleDispatch(accountId, targetKey, Math.max(0, notBefore - now));
		}
	};

	const runUnloadKeepaliveSprint = (): void => {
		if (disposed || !isNavigatorOnline()) return;
		const activeAccountId = options.getAccountId();
		if (!activeAccountId) {
			if (loadedAccountId !== null) {
				pauseInMemory(loadedAccountId);
			}
			return;
		}
		if (loadedAccountId !== activeAccountId) {
			if (loadedAccountId !== null) {
				pauseInMemory(loadedAccountId);
			}
			return;
		}
		const accountId = loadedAccountId;
		if (entries.size === 0) return;
		persistEntries(accountId);

		const now = Date.now();
		let count = 0;
		for (const [targetKey, rec] of entries.entries()) {
			if (count >= maxKeepaliveSprint) break;
			if (inFlightKeys.has(targetKey)) continue;
			if (sprintedIdempotencyKeys.has(rec.idempotencyKey)) continue;
			const notBefore = retryNotBefore.get(targetKey) ?? 0;
			if (notBefore > now) continue;
			sprintedIdempotencyKeys.add(rec.idempotencyKey);
			count += 1;
			if (!rec.maybeDispatched) {
				entries.set(targetKey, { ...rec, maybeDispatched: true, updatedAt: now });
			}
			void options.execute({
				accountId,
				targetKey,
				baseline: rec.baseline,
				desired: rec.desired,
				meta: rec.meta,
				idempotencyKey: rec.idempotencyKey,
				attempt: 0,
				timeoutMs: 4_500,
				keepalive: true,
			}).catch(() => {});
		}
		if (count > 0) {
			persistEntries(accountId);
		}
	};

	const onOnline = (): void => {
		flushAllImmediate();
	};

	const onVisibilityChange = (): void => {
		if (isDocumentHidden()) {
			clearAllTimers();
			runUnloadKeepaliveSprint();
			return;
		}
		sprintedIdempotencyKeys.clear();
		flushAllImmediate();
	};

	const onPageShow = (): void => {
		sprintedIdempotencyKeys.clear();
		flushAllImmediate();
	};

	const onPageHide = (): void => {
		clearAllTimers();
		runUnloadKeepaliveSprint();
	};

	const onStorage = (ev: StorageEvent): void => {
		if (disposed || !loadedAccountId) return;
		const expectedKey = makePersistentOutboxStorageKey(options.namespace, loadedAccountId);
		if (ev.key !== null && ev.key !== expectedKey) return;

		const accountId = loadedAccountId;
		const remoteEntries = readEntriesFromStorage(accountId);
		const now = Date.now();

		for (const [targetKey, localRec] of [...entries.entries()]) {
			const remoteRec = remoteEntries.get(targetKey);
			const wasPersisted = persistedIntentKeys.has(makePersistedIntentKey(accountId, targetKey, localRec.idempotencyKey));
			if (inFlightKeys.has(targetKey)) {
				if (!remoteRec) {
					if (!wasPersisted) continue;
					clearTimer(targetKey);
					bumpGeneration(targetKey);
					clearPersistedIntentsForTarget(accountId, targetKey);
					sprintedIdempotencyKeys.delete(localRec.idempotencyKey);
					entries.delete(targetKey);
					remoteAdoptedTargets.delete(targetKey);
					retryAttempts.delete(targetKey);
					retryNotBefore.delete(targetKey);
					options.onRemoteUpdate?.({ accountId, targetKey, record: null });
				} else if (remoteRec.idempotencyKey !== localRec.idempotencyKey && remoteRec.updatedAt >= localRec.updatedAt) {
					clearTimer(targetKey);
					bumpGeneration(targetKey);
					clearPersistedIntentsForTarget(accountId, targetKey);
					persistedIntentKeys.add(makePersistedIntentKey(accountId, targetKey, remoteRec.idempotencyKey));
					sprintedIdempotencyKeys.delete(localRec.idempotencyKey);
					entries.set(targetKey, remoteRec);
					remoteAdoptedTargets.add(targetKey);
					retryAttempts.delete(targetKey);
					retryNotBefore.delete(targetKey);
					options.onRemoteUpdate?.({ accountId, targetKey, record: remoteRec });
				}
				continue;
			}
			if (!remoteRec) {
				if (!wasPersisted) continue;
				clearTimer(targetKey);
				clearPersistedIntentsForTarget(accountId, targetKey);
				sprintedIdempotencyKeys.delete(localRec.idempotencyKey);
				entries.delete(targetKey);
				remoteAdoptedTargets.delete(targetKey);
				retryAttempts.delete(targetKey);
				retryNotBefore.delete(targetKey);
				options.onRemoteUpdate?.({ accountId, targetKey, record: null });
			} else if (remoteRec.idempotencyKey !== localRec.idempotencyKey && remoteRec.updatedAt >= localRec.updatedAt) {
				clearTimer(targetKey);
				clearPersistedIntentsForTarget(accountId, targetKey);
				persistedIntentKeys.add(makePersistedIntentKey(accountId, targetKey, remoteRec.idempotencyKey));
				entries.set(targetKey, remoteRec);
				remoteAdoptedTargets.add(targetKey);
				retryAttempts.delete(targetKey);
				retryNotBefore.delete(targetKey);
				options.onRemoteUpdate?.({ accountId, targetKey, record: remoteRec });
				scheduleDispatch(accountId, targetKey, Math.max(0, REMOTE_TAKEOVER_DELAY_MS - Math.max(0, now - remoteRec.updatedAt)));
			}
		}
		for (const [targetKey, remoteRec] of remoteEntries.entries()) {
			if (!entries.has(targetKey)) {
				entries.set(targetKey, remoteRec);
				remoteAdoptedTargets.add(targetKey);
				persistedIntentKeys.add(makePersistedIntentKey(accountId, targetKey, remoteRec.idempotencyKey));
				options.onRemoteUpdate?.({ accountId, targetKey, record: remoteRec });
				scheduleDispatch(accountId, targetKey, Math.max(0, REMOTE_TAKEOVER_DELAY_MS - Math.max(0, now - remoteRec.updatedAt)));
			}
		}
	};

	const pauseInMemory = (accountId?: string | null): void => {
		if (accountId == null || loadedAccountId === accountId) {
			if (loadedAccountId !== null) clearPersistedIntentsForAccount(loadedAccountId);
			clearAllTimers();
			entries.clear();
			inFlightKeys.clear();
			remoteAdoptedTargets.clear();
			retryAttempts.clear();
			retryNotBefore.clear();
			sprintedIdempotencyKeys.clear();
			loadedAccountId = null;
		}
	};

	const clearInMemoryForAccount = (accountId: string): void => {
		if (loadedAccountId === accountId) {
			clearPersistedIntentsForAccount(accountId);
			clearAllTimers();
			entries.clear();
			inFlightKeys.clear();
			remoteAdoptedTargets.clear();
			retryAttempts.clear();
			retryNotBefore.clear();
			sprintedIdempotencyKeys.clear();
		}
	};

	const liveHandle: LiveOutboxHandle = {
		namespace: options.namespace,
		clearInMemoryForAccount,
		pauseInMemory,
	};
	liveOutboxes.add(liveHandle);

	if (typeof window !== 'undefined') {
		window.addEventListener('online', onOnline);
		window.addEventListener('pageshow', onPageShow);
		window.addEventListener('pagehide', onPageHide);
		window.addEventListener('storage', onStorage);
		window.document.addEventListener('visibilitychange', onVisibilityChange);
		ensureAccountLoaded();
	}

	return {
		enqueue,
		getPending: (targetKey, accountId) => {
			if (!targetKey) return undefined;
			const resolved = ensureAccountLoaded(accountId);
			if (!resolved) return undefined;
			const rec = entries.get(targetKey);
			if (!rec) return undefined;
			if (Date.now() - rec.updatedAt > entryTtlMs) {
				removeEntryInternal(resolved, targetKey);
				return undefined;
			}
			return rec;
		},
		isPending: (targetKey, accountId) => {
			if (!targetKey) return false;
			const resolved = ensureAccountLoaded(accountId);
			if (!resolved) return false;
			return entries.has(targetKey) || inFlightKeys.has(targetKey);
		},
		dropTarget: (targetKey, accountId) => {
			if (!targetKey) return;
			const resolved = ensureAccountLoaded(accountId);
			if (!resolved) return;
			bumpGeneration(targetKey);
			removeEntryInternal(resolved, targetKey);
		},
		clearAccount: (accountId) => {
			const targetAcc = accountId !== undefined ? accountId : (loadedAccountId ?? options.getAccountId());
			if (!targetAcc) return;
			clearInMemoryForAccount(targetAcc);
			clearPersistentOutboxStorage(options.namespace, targetAcc);
		},
		flushNow: () => {
			flushAllImmediate();
		},
		dispose: () => {
			disposed = true;
			liveOutboxes.delete(liveHandle);
			clearAllTimers();
			if (typeof window !== 'undefined') {
				window.removeEventListener('online', onOnline);
				window.removeEventListener('pageshow', onPageShow);
				window.removeEventListener('pagehide', onPageHide);
				window.removeEventListener('storage', onStorage);
				window.document.removeEventListener('visibilitychange', onVisibilityChange);
			}
		},
	};
}
