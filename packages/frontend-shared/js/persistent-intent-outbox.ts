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
import {
	markActionInteraction,
	recordOutboxTelemetry,
} from './telemetry/index.js';
import type { TelemetryOutboxKind } from './telemetry/index.js';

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

type TargetSlot<TState, TMeta> = {
	record: PersistedIntentRecord<TState, TMeta>;
	generation: number;
	remoteAdopted: boolean;
	persistedKey: string | null;
	retryAttempt: number;
	retryNotBefore: number;
	timer: number | null;
	sprintedKey: string | null;
};

type StorageSnapshot<TState, TMeta> = {
	readable: boolean;
	records: Map<string, PersistedIntentRecord<TState, TMeta>>;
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
	const telemetryKind: TelemetryOutboxKind = options.namespace.toLowerCase().includes('reaction') ? 'reaction' : 'intent';

	let loadedAccountId: string | null = null;
	let nextGen = 0;
	let disposed = false;
	const slots = new Map<string, TargetSlot<TState, TMeta>>();
	const inFlightKeys = new Set<string>();

	const isStoppedForAccount = (accountId: string): boolean =>
		disposed || loadedAccountId !== accountId || options.getAccountId() !== accountId;

	const isDocumentHidden = (): boolean => {
		if (typeof window === 'undefined') return false;
		const doc = window.document;
		return doc.visibilityState === 'hidden' || Boolean(doc.hidden);
	};

	const computeRemoteTakeoverDelay = (updatedAt: number): number =>
		Math.max(0, REMOTE_TAKEOVER_DELAY_MS - Math.max(0, Date.now() - updatedAt));

	const clearSlotTimer = (slot: TargetSlot<TState, TMeta>): void => {
		if (slot.timer !== null) {
			window.clearTimeout(slot.timer);
			slot.timer = null;
		}
	};

	const clearAllTimers = (): void => {
		for (const slot of slots.values()) {
			clearSlotTimer(slot);
		}
	};

	const clearSlot = (targetKey: string): void => {
		const slot = slots.get(targetKey);
		if (!slot) return;
		clearSlotTimer(slot);
		slots.delete(targetKey);
	};

	const clearAllSlots = (): void => {
		clearAllTimers();
		slots.clear();
		inFlightKeys.clear();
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

	const writeStorageRecords = (
		storageKey: string,
		records: Map<string, PersistedIntentRecord<TState, TMeta>>,
	): boolean => {
		if (typeof window === 'undefined') return false;
		try {
			if (records.size === 0) {
				window.localStorage.removeItem(storageKey);
			} else {
				window.localStorage.setItem(storageKey, JSON.stringify([...records.values()]));
			}
			return true;
		} catch {
			return false;
		}
	};

	const trimMapToMaxEntries = (records: Map<string, PersistedIntentRecord<TState, TMeta>>): boolean => {
		let trimmed = false;
		while (records.size > maxEntries) {
			const oldestKey = records.keys().next().value;
			if (oldestKey === undefined) break;
			records.delete(oldestKey);
			trimmed = true;
		}
		return trimmed;
	};

	const readStorageSnapshot = (accountId: string, pruneIfDirty = false): StorageSnapshot<TState, TMeta> => {
		const records = new Map<string, PersistedIntentRecord<TState, TMeta>>();
		if (typeof window === 'undefined') return { readable: false, records };
		const storageKey = makePersistentOutboxStorageKey(options.namespace, accountId);
		let rawText: string | null;
		try {
			rawText = window.localStorage.getItem(storageKey);
		} catch {
			return { readable: false, records };
		}
		if (!rawText) return { readable: true, records };

		let parsed: unknown;
		try {
			parsed = JSON.parse(rawText);
		} catch {
			return { readable: false, records };
		}
		if (!Array.isArray(parsed)) return { readable: false, records };

		const now = Date.now();
		let pruned = false;
		for (const item of parsed) {
			if (!validateRecord(item) || now - item.updatedAt > entryTtlMs) {
				pruned = true;
				continue;
			}
			records.set(item.targetKey, item);
		}
		if (trimMapToMaxEntries(records)) pruned = true;
		if (pruneIfDirty && pruned) {
			writeStorageRecords(storageKey, records);
		}
		return { readable: true, records };
	};

	const deleteStorageTarget = (
		accountId: string,
		targetKey: string,
		ref: Pick<PersistedIntentRecord<TState, TMeta>, 'idempotencyKey' | 'updatedAt'>,
	): void => {
		if (typeof window === 'undefined') return;
		const snapshot = readStorageSnapshot(accountId);
		if (!snapshot.readable) return;
		const remote = snapshot.records.get(targetKey);
		if (!remote) return;
		if (remote.idempotencyKey !== ref.idempotencyKey && remote.updatedAt >= ref.updatedAt) {
			return;
		}
		snapshot.records.delete(targetKey);
		writeStorageRecords(makePersistentOutboxStorageKey(options.namespace, accountId), snapshot.records);
	};

	const createSlot = (
		record: PersistedIntentRecord<TState, TMeta>,
		remoteAdopted: boolean,
		persistedKey: string | null,
	): TargetSlot<TState, TMeta> => ({
		record,
		generation: ++nextGen,
		remoteAdopted,
		persistedKey,
		retryAttempt: 0,
		retryNotBefore: 0,
		timer: null,
		sprintedKey: null,
	});

	const adoptRemoteRecord = (
		accountId: string,
		record: PersistedIntentRecord<TState, TMeta>,
		scheduleTakeover: boolean,
	): void => {
		const existing = slots.get(record.targetKey);
		if (existing && existing.record.idempotencyKey === record.idempotencyKey) return;
		if (existing) clearSlotTimer(existing);
		slots.set(record.targetKey, createSlot(record, true, record.idempotencyKey));
		options.onRemoteUpdate?.({ accountId, targetKey: record.targetKey, record });
		if (scheduleTakeover) {
			scheduleDispatch(accountId, record.targetKey, computeRemoteTakeoverDelay(record.updatedAt));
		}
	};

	const yieldToRemoteSlot = (accountId: string, targetKey: string, updatedAt: number): void => {
		inFlightKeys.delete(targetKey);
		scheduleDispatch(accountId, targetKey, computeRemoteTakeoverDelay(updatedAt));
	};

	// Patch only `slot.record.targetKey` on top of the current storage snapshot so unrelated targets are never overwritten or resurrected.
	const persistTarget = (
		accountId: string,
		slot: TargetSlot<TState, TMeta>,
		opts: { expectExisting: boolean; forceLocalOnTie: boolean; scheduleTakeover: boolean; yieldInFlight: boolean },
	): 'ok' | 'stopped' => {
		if (typeof window === 'undefined') return 'ok';
		const { record } = slot;
		const snapshot = readStorageSnapshot(accountId);
		const records = snapshot.readable ? snapshot.records : new Map<string, PersistedIntentRecord<TState, TMeta>>();
		if (snapshot.readable) {
			const remote = records.get(record.targetKey);
			if (!remote && opts.expectExisting) {
				clearSlot(record.targetKey);
				options.onRemoteUpdate?.({ accountId, targetKey: record.targetKey, record: null });
				return 'stopped';
			}
			if (remote && remote.idempotencyKey !== record.idempotencyKey) {
				const remoteWins = opts.forceLocalOnTie
					? remote.updatedAt > record.updatedAt
					: remote.updatedAt >= record.updatedAt;
				if (remoteWins) {
					adoptRemoteRecord(accountId, remote, opts.scheduleTakeover && !inFlightKeys.has(record.targetKey));
					if (opts.yieldInFlight) {
						yieldToRemoteSlot(accountId, record.targetKey, remote.updatedAt);
					}
					return 'stopped';
				}
			}
		}
		records.delete(record.targetKey);
		records.set(record.targetKey, record);
		trimMapToMaxEntries(records);
		if (writeStorageRecords(makePersistentOutboxStorageKey(options.namespace, accountId), records)) {
			slot.persistedKey = record.idempotencyKey;
		}
		return 'ok';
	};

	const reconcileTargetWithStorage = (
		accountId: string,
		targetKey: string,
		ref: Pick<PersistedIntentRecord<TState, TMeta>, 'idempotencyKey' | 'updatedAt'>,
		treatAbsenceAsSettled: boolean,
	): boolean => {
		const snapshot = readStorageSnapshot(accountId);
		if (!snapshot.readable) return false;
		const remote = snapshot.records.get(targetKey);
		if (!remote) {
			if (!treatAbsenceAsSettled) return false;
			clearSlot(targetKey);
			options.onRemoteUpdate?.({ accountId, targetKey, record: null });
			return true;
		}
		if (remote.idempotencyKey !== ref.idempotencyKey && remote.updatedAt >= ref.updatedAt) {
			adoptRemoteRecord(accountId, remote, false);
			yieldToRemoteSlot(accountId, targetKey, remote.updatedAt);
			return true;
		}
		return false;
	};

	const removeSlot = (
		accountId: string,
		targetKey: string,
		outcome?: 'converged' | 'terminal' | 'cancelled',
	): void => {
		const prev = slots.get(targetKey);
		if (!prev) return;
		clearSlot(targetKey);
		deleteStorageTarget(accountId, targetKey, prev.record);
		if (outcome) {
			options.onSettled?.({
				accountId,
				targetKey,
				outcome,
				desired: prev.record.desired,
			});
		}
	};

	const enforceLruBound = (): void => {
		while (slots.size > maxEntries) {
			let victim: string | undefined;
			for (const k of slots.keys()) {
				if (!inFlightKeys.has(k)) {
					victim = k;
					break;
				}
			}
			const toRemove = victim ?? slots.keys().next().value;
			if (toRemove === undefined) break;
			clearSlot(toRemove);
		}
	};

	const ensureAccountLoaded = (explicitAccountId?: string | null): string | null => {
		const accountId = explicitAccountId !== undefined ? explicitAccountId : options.getAccountId();
		if (!accountId) {
			if (loadedAccountId !== null) {
				clearAllSlots();
				loadedAccountId = null;
			}
			return null;
		}
		if (loadedAccountId !== accountId) {
			clearAllSlots();
			loadedAccountId = accountId;
			const snapshot = readStorageSnapshot(accountId, true);
			for (const [targetKey, record] of snapshot.records.entries()) {
				slots.set(targetKey, createSlot(record, false, record.idempotencyKey));
			}
			if (!disposed && slots.size > 0 && isNavigatorOnline() && !isDocumentHidden()) {
				for (const targetKey of slots.keys()) {
					scheduleDispatch(accountId, targetKey, 0);
				}
			}
		}
		return accountId;
	};

	function scheduleDispatch(accountId: string, targetKey: string, delayMs: number): void {
		if (isStoppedForAccount(accountId)) return;
		const slot = slots.get(targetKey);
		if (!slot || inFlightKeys.has(targetKey)) return;
		if (!isNavigatorOnline() || isDocumentHidden()) {
			clearSlotTimer(slot);
			return;
		}
		clearSlotTimer(slot);
		const effectiveDelay = Math.max(0, delayMs, slot.retryNotBefore - Date.now());
		if (effectiveDelay === 0) {
			void runWorker(accountId, targetKey);
			return;
		}
		slot.timer = window.setTimeout(() => {
			slot.timer = null;
			void runWorker(accountId, targetKey);
		}, effectiveDelay);
	}

	const completeStepConverged = (
		accountId: string,
		targetKey: string,
		latest: TargetSlot<TState, TMeta>,
		superseded: boolean,
		stepDesired: TState,
	): boolean => {
		latest.retryAttempt = 0;
		latest.retryNotBefore = 0;
		if (!superseded) {
			if (!reconcileTargetWithStorage(accountId, targetKey, latest.record, false)) {
				removeSlot(accountId, targetKey, 'converged');
			}
			return false;
		}
		if (latest.remoteAdopted) {
			yieldToRemoteSlot(accountId, targetKey, latest.record.updatedAt);
			return false;
		}
		const wasPersisted = latest.persistedKey === latest.record.idempotencyKey;
		latest.record = { ...latest.record, baseline: stepDesired };
		return persistTarget(accountId, latest, {
			expectExisting: wasPersisted,
			forceLocalOnTie: !wasPersisted,
			scheduleTakeover: false,
			yieldInFlight: true,
		}) === 'ok';
	};

	async function runWorker(accountId: string, targetKey: string): Promise<void> {
		if (isStoppedForAccount(accountId)) {
			if (loadedAccountId === accountId && options.getAccountId() !== accountId) {
				pauseInMemory(accountId);
			}
			return;
		}
		if (inFlightKeys.has(targetKey) || !isNavigatorOnline() || isDocumentHidden()) return;

		const initial = slots.get(targetKey);
		if (!initial) return;
		if (Date.now() - initial.record.updatedAt > entryTtlMs) {
			removeSlot(accountId, targetKey);
			return;
		}

		const waitMs = initial.retryNotBefore - Date.now();
		if (waitMs > 0) {
			scheduleDispatch(accountId, targetKey, waitMs);
			return;
		}

		inFlightKeys.add(targetKey);
		try {
			while (!isStoppedForAccount(accountId) && isNavigatorOnline() && !isDocumentHidden()) {
				const slot = slots.get(targetKey);
				if (!slot) return;

				const current = slot.record;
				if (options.isEqual(current.desired, current.baseline) && !current.maybeDispatched) {
					removeSlot(accountId, targetKey, 'cancelled');
					return;
				}

				const stepGen = slot.generation;
				const stepIdempKey = current.idempotencyKey;
				const stepDesired = current.desired;
				const attempt = slot.retryAttempt;
				const wasPersisted = slot.persistedKey === stepIdempKey;

				if (!current.maybeDispatched || !wasPersisted) {
					if (!current.maybeDispatched) {
						slot.record = { ...current, maybeDispatched: true };
					}
					if (persistTarget(accountId, slot, {
						expectExisting: wasPersisted,
						forceLocalOnTie: !wasPersisted,
						scheduleTakeover: false,
						yieldInFlight: true,
					}) === 'stopped') return;
				}

				try {
					await options.execute({
						accountId,
						targetKey,
						baseline: current.baseline,
						desired: stepDesired,
						meta: current.meta,
						idempotencyKey: stepIdempKey,
						attempt,
						timeoutMs: resolveIdempotentAttemptTimeoutMs(attempt),
						keepalive: false,
					});
				} catch (err) {
					if (isStoppedForAccount(accountId)) return;
					const latest = slots.get(targetKey);
					if (!latest) return;

					const superseded = latest.generation !== stepGen || !options.isEqual(latest.record.desired, stepDesired);
					const disposition = options.classifyError(err, stepDesired);

					if (disposition.kind === 'converged') {
						if (completeStepConverged(accountId, targetKey, latest, superseded, stepDesired)) continue;
						return;
					}

					if (superseded) {
						latest.retryAttempt = 0;
						latest.retryNotBefore = 0;
						if (latest.remoteAdopted) {
							yieldToRemoteSlot(accountId, targetKey, latest.record.updatedAt);
							return;
						}
						continue;
					}

					if (disposition.kind === 'terminal') {
						if (!reconcileTargetWithStorage(accountId, targetKey, latest.record, false)) {
							recordOutboxTelemetry(telemetryKind, 'rollback');
							removeSlot(accountId, targetKey, 'terminal');
						}
						return;
					}

					if (reconcileTargetWithStorage(accountId, targetKey, latest.record, latest.persistedKey === stepIdempKey)) {
						return;
					}

					if (disposition.kind === 'rate-limit') {
						recordOutboxTelemetry(telemetryKind, 'retry');
						const jitterMs = Math.round(80 + random() * 220);
						const wakeAt = Math.max(Date.now() + 400, disposition.retryAtMs + jitterMs);
						latest.retryNotBefore = wakeAt;
						latest.retryAttempt = 0;
						inFlightKeys.delete(targetKey);
						scheduleDispatch(accountId, targetKey, wakeAt - Date.now());
						return;
					}

					recordOutboxTelemetry(telemetryKind, 'retry');
					latest.retryAttempt = attempt + 1;
					const delay = computePersistentBackoffMs(attempt, random);
					inFlightKeys.delete(targetKey);
					scheduleDispatch(accountId, targetKey, delay);
					return;
				}

				if (isStoppedForAccount(accountId)) return;
				const latest = slots.get(targetKey);
				if (!latest) return;

				recordOutboxTelemetry(telemetryKind, 'commit', Math.max(0, Date.now() - latest.record.updatedAt));
				const superseded = latest.generation !== stepGen || !options.isEqual(latest.record.desired, stepDesired);
				if (!completeStepConverged(accountId, targetKey, latest, superseded, stepDesired)) return;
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
		recordOutboxTelemetry(telemetryKind, 'enqueue');
		if (telemetryKind === 'reaction') markActionInteraction('react');
		const accountId = ensureAccountLoaded(explicitAccountId);
		if (!accountId) return;

		const existing = slots.get(targetKey);
		const now = Date.now();

		if (!existing) {
			if (options.isEqual(desired, currentConfirmed)) return;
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
			const slot = createSlot(record, false, null);
			slots.set(targetKey, slot);
			enforceLruBound();
			if (persistTarget(accountId, slot, {
				expectExisting: false,
				forceLocalOnTie: true,
				scheduleTakeover: true,
				yieldInFlight: false,
			}) === 'ok') {
				scheduleDispatch(accountId, targetKey, 0);
			}
			return;
		}

		clearSlotTimer(existing);
		existing.generation = ++nextGen;
		existing.remoteAdopted = false;
		existing.retryAttempt = 0;
		existing.retryNotBefore = 0;

		// Offline / pre-dispatch cancellation back to original baseline needs zero network traffic.
		if (!existing.record.maybeDispatched && !inFlightKeys.has(targetKey) && options.isEqual(desired, existing.record.baseline)) {
			removeSlot(accountId, targetKey, 'cancelled');
			return;
		}

		const sameDesired = options.isEqual(existing.record.desired, desired);
		const { meta: _prevMeta, ...existingWithoutMeta } = existing.record;
		const updated: PersistedIntentRecord<TState, TMeta> = {
			...existingWithoutMeta,
			desired,
			...(meta !== undefined ? { meta } : {}),
			idempotencyKey: sameDesired ? existing.record.idempotencyKey : generateIdempotencyKey(),
			updatedAt: Math.max(now, existing.record.updatedAt + 1),
		};
		existing.record = updated;
		if (!sameDesired) {
			existing.sprintedKey = null;
			existing.persistedKey = null;
		}
		slots.delete(targetKey);
		slots.set(targetKey, existing);
		if (persistTarget(accountId, existing, {
			expectExisting: false,
			forceLocalOnTie: true,
			scheduleTakeover: true,
			yieldInFlight: false,
		}) === 'ok') {
			scheduleDispatch(accountId, targetKey, 0);
		}
	};

	const flushAllImmediate = (): void => {
		if (disposed) return;
		const accountId = ensureAccountLoaded();
		if (!accountId || slots.size === 0 || !isNavigatorOnline() || isDocumentHidden()) return;
		const now = Date.now();
		for (const [targetKey, slot] of [...slots.entries()]) {
			slot.retryAttempt = 0;
			scheduleDispatch(accountId, targetKey, Math.max(0, slot.retryNotBefore - now));
		}
	};

	const runUnloadKeepaliveSprint = (): void => {
		if (disposed || !isNavigatorOnline()) return;
		const activeAccountId = options.getAccountId();
		if (!activeAccountId || loadedAccountId !== activeAccountId) {
			if (loadedAccountId !== null) pauseInMemory(loadedAccountId);
			return;
		}
		const accountId = loadedAccountId;
		if (slots.size === 0) return;

		const now = Date.now();
		let count = 0;
		for (const [targetKey, slot] of [...slots.entries()]) {
			const rec = slot.record;
			const wasPersisted = slot.persistedKey === rec.idempotencyKey;
			const canSprint = count < maxKeepaliveSprint
				&& !inFlightKeys.has(targetKey)
				&& slot.sprintedKey !== rec.idempotencyKey
				&& slot.retryNotBefore <= now;

			if (!canSprint) {
				if (!wasPersisted) {
					persistTarget(accountId, slot, {
						expectExisting: false,
						forceLocalOnTie: true,
						scheduleTakeover: false,
						yieldInFlight: false,
					});
				}
				continue;
			}

			if (!rec.maybeDispatched) {
				slot.record = { ...rec, maybeDispatched: true };
			}
			if (persistTarget(accountId, slot, {
				expectExisting: wasPersisted,
				forceLocalOnTie: !wasPersisted,
				scheduleTakeover: false,
				yieldInFlight: false,
			}) === 'stopped') continue;

			slot.sprintedKey = slot.record.idempotencyKey;
			count += 1;
			void options.execute({
				accountId,
				targetKey,
				baseline: slot.record.baseline,
				desired: slot.record.desired,
				meta: slot.record.meta,
				idempotencyKey: slot.record.idempotencyKey,
				attempt: 0,
				timeoutMs: 4_500,
				keepalive: true,
			}).catch(() => {});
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
		for (const slot of slots.values()) slot.sprintedKey = null;
		flushAllImmediate();
	};

	const onPageShow = (): void => {
		for (const slot of slots.values()) slot.sprintedKey = null;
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
		const snapshot = readStorageSnapshot(accountId);
		if (!snapshot.readable) return;

		for (const [targetKey, slot] of [...slots.entries()]) {
			const remote = snapshot.records.get(targetKey);
			if (!remote) {
				if (slot.persistedKey !== slot.record.idempotencyKey) continue;
				clearSlot(targetKey);
				options.onRemoteUpdate?.({ accountId, targetKey, record: null });
			} else if (remote.idempotencyKey !== slot.record.idempotencyKey && remote.updatedAt >= slot.record.updatedAt) {
				adoptRemoteRecord(accountId, remote, !inFlightKeys.has(targetKey));
			}
		}
		for (const [targetKey, remote] of snapshot.records.entries()) {
			if (!slots.has(targetKey)) {
				adoptRemoteRecord(accountId, remote, !inFlightKeys.has(targetKey));
			}
		}
	};

	const pauseInMemory = (accountId?: string | null): void => {
		if (accountId == null || loadedAccountId === accountId) {
			clearAllSlots();
			loadedAccountId = null;
		}
	};

	const clearInMemoryForAccount = (accountId: string): void => {
		if (loadedAccountId === accountId) {
			clearAllSlots();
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
			const slot = slots.get(targetKey);
			if (!slot) return undefined;
			if (Date.now() - slot.record.updatedAt > entryTtlMs) {
				removeSlot(resolved, targetKey);
				return undefined;
			}
			return slot.record;
		},
		isPending: (targetKey, accountId) => {
			if (!targetKey) return false;
			const resolved = ensureAccountLoaded(accountId);
			if (!resolved) return false;
			return slots.has(targetKey) || inFlightKeys.has(targetKey);
		},
		dropTarget: (targetKey, accountId) => {
			if (!targetKey) return;
			const resolved = ensureAccountLoaded(accountId);
			if (!resolved) return;
			removeSlot(resolved, targetKey);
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
