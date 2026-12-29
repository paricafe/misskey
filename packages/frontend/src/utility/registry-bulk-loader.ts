/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { isMissingApiEndpointError } from '@@/js/network.js';
import { misskeyApi } from '@/utility/misskey-api.js';

type PendingCaller = {
	signal?: AbortSignal;
	resolve: (value: Record<string, unknown>) => void;
	reject: (reason: unknown) => void;
};

type ScopeRequestEntry = {
	scopeKey: string;
	scope: string[];
	callers: PendingCaller[];
	settled: boolean;
	controller: AbortController | null;
};

const pendingQueue = new Map<string, ScopeRequestEntry>();
const inFlightByScopeKey = new Map<string, Promise<Record<string, unknown>>>();
let flushQueued = false;
let bulkSupported = true;

function makeScopeKey(scope: readonly string[]): string {
	return scope.join('/');
}

export function chunkRegistryScopesForBulk(scopes: readonly (readonly string[])[]): string[][][] {
	const result: string[][][] = [];
	let i = 0;
	while (i < scopes.length) {
		const remaining = scopes.length - i;
		if (remaining === 1) {
			result.push([[...scopes[i]!]]);
			break;
		}
		const size = remaining === 4 || (remaining > 4 && remaining % 3 === 1) ? 2 : Math.min(3, remaining);
		result.push(scopes.slice(i, i + size).map(s => [...s]));
		i += size;
	}
	return result;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function resolveEntry(entry: ScopeRequestEntry, value: Record<string, unknown>): void {
	if (entry.settled) return;
	entry.settled = true;
	inFlightByScopeKey.delete(entry.scopeKey);
	for (const caller of entry.callers) {
		caller.resolve(value);
	}
}

function rejectEntry(entry: ScopeRequestEntry, error: unknown): void {
	if (entry.settled) return;
	entry.settled = true;
	inFlightByScopeKey.delete(entry.scopeKey);
	for (const caller of entry.callers) {
		caller.reject(error);
	}
}

function bindBatchAbortSignal(entries: ScopeRequestEntry[]): {
	signal: AbortSignal | undefined;
	cleanup: () => void;
} {
	if (entries.length === 1 && entries[0]!.callers.length === 1) {
		return {
			signal: entries[0]!.callers[0]!.signal,
			cleanup: () => {},
		};
	}
	if (typeof AbortController !== 'function') {
		return { signal: undefined, cleanup: () => {} };
	}
	const controller = new AbortController();
	const listeners: Array<{ signal: AbortSignal; fn: () => void }> = [];
	const maybeAbort = () => {
		const allAborted = entries.every(entry =>
			entry.callers.length > 0 && entry.callers.every(c => c.signal?.aborted === true),
		);
		if (allAborted) controller.abort();
	};
	for (const entry of entries) {
		entry.controller = controller;
		for (const caller of entry.callers) {
			if (!caller.signal) continue;
			caller.signal.addEventListener('abort', maybeAbort, { once: true });
			listeners.push({ signal: caller.signal, fn: maybeAbort });
		}
	}
	maybeAbort();
	return {
		signal: controller.signal,
		cleanup: () => {
			for (const entry of entries) {
				if (entry.controller === controller) entry.controller = null;
			}
			for (const { signal, fn } of listeners) {
				signal.removeEventListener('abort', fn);
			}
		},
	};
}

async function fetchSingleEntry(entry: ScopeRequestEntry): Promise<void> {
	const { signal, cleanup } = bindBatchAbortSignal([entry]);
	try {
		const res = await misskeyApi(
			'i/registry/get-all',
			{ scope: entry.scope },
			undefined,
			signal,
			{ priority: 'low', silent: true },
		);
		if (!isPlainRecord(res)) {
			throw new Error('Invalid registry response');
		}
		resolveEntry(entry, res);
	} catch (error) {
		rejectEntry(entry, error);
	} finally {
		cleanup();
	}
}

async function fetchBulkEntries(entries: ScopeRequestEntry[]): Promise<void> {
	if (!bulkSupported || entries.length === 1) {
		await Promise.all(entries.map(fetchSingleEntry));
		return;
	}
	const { signal, cleanup } = bindBatchAbortSignal(entries);
	try {
		const values = await misskeyApi(
			'i/registry/get-all-bulk',
			{ scopes: entries.map(e => e.scope) },
			undefined,
			signal,
			{ priority: 'low', silent: true },
		);
		if (!Array.isArray(values) || values.length !== entries.length) {
			throw new Error('Invalid registry batch response');
		}
		for (let i = 0; i < entries.length; i++) {
			const entry = entries[i]!;
			const value = values[i];
			if (value === null || !isPlainRecord(value)) {
				rejectEntry(entry, new Error('Registry scope unavailable'));
			} else {
				resolveEntry(entry, value);
			}
		}
	} catch (error) {
		if (isMissingApiEndpointError(error)) {
			bulkSupported = false;
			cleanup();
			await Promise.all(entries.map(fetchSingleEntry));
			return;
		}
		for (const entry of entries) {
			rejectEntry(entry, error);
		}
	} finally {
		cleanup();
	}
}

function flushQueue(): void {
	flushQueued = false;
	if (pendingQueue.size === 0) return;
	const entries = [...pendingQueue.values()];
	pendingQueue.clear();
	const active = entries.filter(e => !e.settled);
	if (active.length === 0) return;
	const chunks = chunkRegistryScopesForBulk(active.map(e => e.scope));
	const entryByKey = new Map(active.map(e => [e.scopeKey, e]));
	for (const chunk of chunks) {
		const chunkEntries = chunk.map(scope => entryByKey.get(makeScopeKey(scope))!).filter(Boolean);
		void fetchBulkEntries(chunkEntries);
	}
}

export function fetchRegistryScopeAll(
	scope: readonly string[],
	options?: { signal?: AbortSignal },
): Promise<Record<string, unknown>> {
	const scopeKey = makeScopeKey(scope);
	const existingInFlight = inFlightByScopeKey.get(scopeKey);
	if (existingInFlight) {
		const pending = pendingQueue.get(scopeKey);
		if (pending && !pending.settled) {
			return new Promise<Record<string, unknown>>((resolve, reject) => {
				pending.callers.push({ signal: options?.signal, resolve, reject });
			});
		}
		return existingInFlight;
	}

	let entry!: ScopeRequestEntry;
	const promise = new Promise<Record<string, unknown>>((resolve, reject) => {
		entry = {
			scopeKey,
			scope: [...scope],
			callers: [{ signal: options?.signal, resolve, reject }],
			settled: false,
			controller: null,
		};
	});
	inFlightByScopeKey.set(scopeKey, promise);
	pendingQueue.set(scopeKey, entry);

	if (!flushQueued) {
		flushQueued = true;
		queueMicrotask(flushQueue);
	}
	return promise;
}

export function resetRegistryBulkLoaderForTest(): void {
	pendingQueue.clear();
	inFlightByScopeKey.clear();
	flushQueued = false;
	bulkSupported = true;
}
