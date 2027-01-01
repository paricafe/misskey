/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useRef, useSyncExternalStore } from 'react';
import {
	normalizeAntennaHighlightRecord,
	pruneAntennaHighlightRecord,
	setAntennaHighlightInRecord,
} from '@@/js/antenna-keyword-highlight.js';
import type { AntennaHighlightSyncRecord } from '@@/js/antenna-keyword-highlight.js';
import { pakkiApi } from '@/core/api-client.js';
import { emitGlobalEvent } from '@/runtime/global-events.js';
import { getPref } from '@/runtime/preferences.js';
import { getAccount, subscribeSession } from '@/runtime/session.js';
import { pakkiStorage } from '@/runtime/storage.js';
import type * as Misskey from 'misskey-js';

type StoredEntry = {
	record: AntennaHighlightSyncRecord;
	dirty: boolean;
};

type StoredPayload = AntennaHighlightSyncRecord & {
	dirty?: boolean;
};

const EMPTY_RECORD: AntennaHighlightSyncRecord = { byId: {}, updatedAt: 0 };

const recordCache = new Map<string, { raw: string | null; entry: StoredEntry }>();
const highlightListeners = new Set<() => void>();
const entityCache = new Map<string, Misskey.entities.Antenna>();
const entityListeners = new Set<() => void>();

let listenersBound = false;

function storageKey(accountId: string): `antennaHighlight:${string}` {
	return `antennaHighlight:${accountId}`;
}

function resolveAccountId(explicitId?: string | null): string {
	return explicitId || getAccount()?.id || pakkiStorage.getItemAsJson<{ id?: string }>('account')?.id || 'default';
}

function notifyHighlightListeners(): void {
	for (const listener of [...highlightListeners]) {
		listener();
	}
}

function notifyEntityListeners(): void {
	for (const listener of [...entityListeners]) {
		listener();
	}
}

function parseStoredEntry(raw: string | null): StoredEntry {
	if (raw == null) return { record: EMPTY_RECORD, dirty: false };
	try {
		const parsed = JSON.parse(raw) as unknown;
		const record = normalizeAntennaHighlightRecord(parsed);
		if (record === null) return { record: EMPTY_RECORD, dirty: false };
		const dirty = typeof parsed === 'object' && parsed !== null && (parsed as StoredPayload).dirty === true;
		return { record, dirty };
	} catch {
		return { record: EMPTY_RECORD, dirty: false };
	}
}

function writeStoredEntry(accountId: string, record: AntennaHighlightSyncRecord, dirty: boolean): void {
	const payload: StoredPayload = dirty ? { ...record, dirty: true } : { ...record, dirty: false };
	const raw = JSON.stringify(payload);
	recordCache.set(accountId, { raw, entry: { record, dirty } });
	pakkiStorage.setItem(storageKey(accountId), raw);
}

function bindGlobalListeners(): void {
	if (listenersBound) return;
	listenersBound = true;
	subscribeSession(() => {
		notifyHighlightListeners();
	});
	if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
		window.addEventListener('storage', (ev) => {
			if (!ev.key || !ev.key.startsWith('antennaHighlight:')) return;
			const accountId = ev.key.slice('antennaHighlight:'.length);
			recordCache.delete(accountId);
			notifyHighlightListeners();
		});
	}
}

bindGlobalListeners();

export function getPakkiAntennaHighlightRecord(accountId?: string | null): StoredEntry {
	const id = resolveAccountId(accountId);
	const raw = pakkiStorage.getItem(storageKey(id));
	const cached = recordCache.get(id);
	if (cached && cached.raw === raw) {
		return cached.entry;
	}
	const entry = parseStoredEntry(raw);
	recordCache.set(id, { raw, entry });
	return entry;
}

export function isPakkiAntennaHighlightEnabled(antennaId: string | null | undefined, accountId?: string | null): boolean {
	if (!antennaId) return false;
	return getPakkiAntennaHighlightRecord(accountId).record.byId[antennaId] === true;
}

export function subscribePakkiAntennaHighlight(listener: () => void): () => void {
	highlightListeners.add(listener);
	return () => {
		highlightListeners.delete(listener);
	};
}

export function usePakkiAntennaHighlightEnabled(antennaId: string | null | undefined): boolean {
	return useSyncExternalStore(
		subscribePakkiAntennaHighlight,
		() => isPakkiAntennaHighlightEnabled(antennaId),
		() => false,
	);
}

export function setPakkiAntennaHighlightEnabled(antennaId: string, enabled: boolean, accountId?: string | null): boolean {
	if (!antennaId) return false;
	const id = resolveAccountId(accountId);
	const current = getPakkiAntennaHighlightRecord(id);
	const next = setAntennaHighlightInRecord(current.record, antennaId, enabled);
	if (next === null) return false;
	writeStoredEntry(id, next, true);
	notifyHighlightListeners();
	emitGlobalEvent('preferenceSyncEdited');
	return true;
}

export function removePakkiAntennaHighlight(antennaId: string, accountId?: string | null): boolean {
	return setPakkiAntennaHighlightEnabled(antennaId, false, accountId);
}

export function prunePakkiAntennaHighlights(validAntennaIds: Iterable<string>, accountId?: string | null): boolean {
	const id = resolveAccountId(accountId);
	const current = getPakkiAntennaHighlightRecord(id);
	const next = pruneAntennaHighlightRecord(current.record, validAntennaIds);
	if (next === null) return false;
	writeStoredEntry(id, next, true);
	notifyHighlightListeners();
	emitGlobalEvent('preferenceSyncEdited');
	return true;
}

export function applySyncedPakkiAntennaHighlight(
	accountId: string,
	record: AntennaHighlightSyncRecord,
	dirty = false,
): void {
	writeStoredEntry(accountId, record, dirty);
	notifyHighlightListeners();
}

export function isPakkiAntennaEntity(value: unknown): value is Misskey.entities.Antenna {
	if (value == null || typeof value !== 'object' || Array.isArray(value)) return false;
	const candidate = value as Record<string, unknown>;
	return typeof candidate.id === 'string'
		&& candidate.id.length > 0
		&& Array.isArray(candidate.keywords)
		&& typeof candidate.caseSensitive === 'boolean';
}

export function cachePakkiAntennaEntity(antenna: unknown): void {
	if (!isPakkiAntennaEntity(antenna)) return;
	const prev = entityCache.get(antenna.id);
	if (prev === antenna) return;
	entityCache.set(antenna.id, antenna);
	notifyEntityListeners();
}

export function cachePakkiAntennaEntities(list: readonly unknown[]): void {
	let changed = false;
	for (let i = 0; i < list.length; i++) {
		const item = list[i];
		if (!isPakkiAntennaEntity(item)) continue;
		if (entityCache.get(item.id) !== item) {
			entityCache.set(item.id, item);
			changed = true;
		}
	}
	if (changed) notifyEntityListeners();
}

export function getCachedPakkiAntennaEntity(antennaId: string | null | undefined): Misskey.entities.Antenna | null {
	if (!antennaId) return null;
	const cached = entityCache.get(antennaId);
	if (cached) return cached;
	const pinned = getPref('pinnedAntennas');
	for (let i = 0; i < pinned.length; i++) {
		const item = pinned[i];
		if (item?.id === antennaId && isPakkiAntennaEntity(item)) {
			return item;
		}
	}
	return null;
}

export function evictPakkiAntennaEntity(antennaId: string): void {
	if (entityCache.delete(antennaId)) {
		notifyEntityListeners();
	}
}

export function invalidatePakkiAntennaEntityCache(): void {
	if (entityCache.size > 0) {
		entityCache.clear();
		notifyEntityListeners();
	}
}

export function subscribePakkiAntennaEntities(listener: () => void): () => void {
	entityListeners.add(listener);
	return () => {
		entityListeners.delete(listener);
	};
}

export function useResolvedPakkiAntenna(
	antennaId: string | null | undefined,
	cacheVersion = 0,
): Misskey.entities.Antenna | null {
	const highlightEnabled = usePakkiAntennaHighlightEnabled(antennaId);
	const cached = useSyncExternalStore(
		subscribePakkiAntennaEntities,
		() => getCachedPakkiAntennaEntity(antennaId),
		() => null,
	);
	const fetchedKeyRef = useRef<string | null>(null);

	useEffect(() => {
		if (!antennaId || !highlightEnabled) return undefined;
		const requestKey = `${antennaId}|${cacheVersion}`;
		if (cached != null && fetchedKeyRef.current === requestKey) return undefined;
		if (cached != null && cacheVersion === 0) {
			fetchedKeyRef.current = requestKey;
			return undefined;
		}
		if (fetchedKeyRef.current === requestKey) return undefined;
		fetchedKeyRef.current = requestKey;
		let cancelled = false;
		void pakkiApi<Misskey.entities.Antenna>('antennas/show', { antennaId })
			.then((res) => {
				if (!cancelled && isPakkiAntennaEntity(res)) {
					cachePakkiAntennaEntity(res);
				}
			})
			.catch(() => {
				if (!cancelled && fetchedKeyRef.current === requestKey) {
					fetchedKeyRef.current = null;
				}
			});
		return () => {
			cancelled = true;
		};
	}, [antennaId, cacheVersion, cached, highlightEnabled]);

	return cached;
}

export function resetPakkiAntennaHighlightForTest(): void {
	recordCache.clear();
	entityCache.clear();
	notifyHighlightListeners();
	notifyEntityListeners();
}
