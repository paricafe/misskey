/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { shallowRef } from 'vue';
import type { ShallowRef } from 'vue';
import {
	ANTENNA_HIGHLIGHT_REGISTRY_KEY,
	ANTENNA_HIGHLIGHT_REGISTRY_SCOPE,
	isAntennaHighlightRegistryScope,
	mergeAntennaHighlightRecordsLww,
	normalizeAntennaHighlightRecord,
	pruneAntennaHighlightRecord,
	sameAntennaHighlightById,
	setAntennaHighlightInRecord,
} from '@@/js/antenna-keyword-highlight.js';
import type { AntennaHighlightSyncRecord } from '@@/js/antenna-keyword-highlight.js';
import { $i } from '@/i.js';
import { miLocalStorage } from '@/local-storage.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { TypedBroadcastChannel } from '@/utility/typed-broadcast-channel.js';

type StoredAntennaHighlight = AntennaHighlightSyncRecord & {
	dirty?: boolean;
};

type AntennaHighlightBroadcast = {
	accountId: string;
	record: AntennaHighlightSyncRecord;
	dirty: boolean;
};

const EMPTY_RECORD: AntennaHighlightSyncRecord = { byId: {}, updatedAt: 0 };

const storageKey = (accountId: string): `antennaHighlight:${string}` => `antennaHighlight:${accountId}`;

let testAccountIdOverride: string | null | undefined = undefined;
let localDirty = false;
let lastUploadedRecord: AntennaHighlightSyncRecord | null = null;
let uploadQueue: Promise<void> = Promise.resolve();
let storageListenerBound = false;

function getAccountId(): string | null {
	if (testAccountIdOverride !== undefined) return testAccountIdOverride;
	return $i?.id ?? null;
}

function readStoredEntry(accountId: string | null): { record: AntennaHighlightSyncRecord; dirty: boolean } {
	if (accountId == null) return { record: EMPTY_RECORD, dirty: false };
	try {
		const raw = miLocalStorage.getItem(storageKey(accountId));
		if (raw == null) return { record: EMPTY_RECORD, dirty: false };
		const parsed = JSON.parse(raw) as unknown;
		const record = normalizeAntennaHighlightRecord(parsed);
		if (record === null) return { record: EMPTY_RECORD, dirty: false };
		const dirty = typeof parsed === 'object' && parsed !== null && (parsed as StoredAntennaHighlight).dirty === true;
		return { record, dirty };
	} catch {
		return { record: EMPTY_RECORD, dirty: false };
	}
}

function writeStoredEntry(accountId: string, record: AntennaHighlightSyncRecord, dirty: boolean): void {
	try {
		const payload: StoredAntennaHighlight = dirty ? { ...record, dirty: true } : { ...record, dirty: false };
		miLocalStorage.setItem(storageKey(accountId), JSON.stringify(payload));
	} catch {
	}
}

function createChannel(): TypedBroadcastChannel<AntennaHighlightBroadcast> | null {
	if (typeof window === 'undefined' || typeof window.BroadcastChannel !== 'function') return null;
	try {
		return new TypedBroadcastChannel<AntennaHighlightBroadcast>('antennaHighlight');
	} catch {
		return null;
	}
}

const initialAccountId = getAccountId();
const initialEntry = readStoredEntry(initialAccountId);
localDirty = initialEntry.dirty;

const recordRef: ShallowRef<AntennaHighlightSyncRecord> = shallowRef(initialEntry.record);
const channel = createChannel();

function applyLocalRecord(
	accountId: string,
	record: AntennaHighlightSyncRecord,
	dirty: boolean,
	broadcast: boolean,
): void {
	localDirty = dirty;
	recordRef.value = record;
	writeStoredEntry(accountId, record, dirty);
	if (broadcast && channel) {
		try {
			channel.postMessage({ accountId, record, dirty });
		} catch {
		}
	}
}

function enqueueUpload(accountId: string, record: AntennaHighlightSyncRecord): void {
	uploadQueue = uploadQueue.then(async () => {
		if (getAccountId() !== accountId) return;
		lastUploadedRecord = record;
		try {
			await misskeyApi('i/registry/set', {
				scope: [...ANTENNA_HIGHLIGHT_REGISTRY_SCOPE],
				key: ANTENNA_HIGHLIGHT_REGISTRY_KEY,
				value: record,
			});
			if (getAccountId() === accountId && recordRef.value.updatedAt === record.updatedAt) {
				localDirty = false;
				writeStoredEntry(accountId, record, false);
			}
		} catch (err) {
			console.warn('antennaHighlight: failed to sync registry record', err);
		}
	});
}

function bindListeners(): void {
	if (channel) {
		channel.addEventListener('message', (ev) => {
			const msg = ev.data;
			const accountId = getAccountId();
			if (accountId == null || msg.accountId !== accountId) return;
			const normalized = normalizeAntennaHighlightRecord(msg.record);
			if (normalized === null) return;
			if (normalized.updatedAt < recordRef.value.updatedAt) return;
			localDirty = msg.dirty === true;
			recordRef.value = normalized;
		});
	}
	if (!storageListenerBound && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
		storageListenerBound = true;
		window.addEventListener('storage', (ev) => {
			const accountId = getAccountId();
			if (accountId == null || ev.key !== storageKey(accountId)) return;
			const next = readStoredEntry(accountId);
			localDirty = next.dirty;
			recordRef.value = next.record;
		});
	}
}

bindListeners();

export const classicAntennaHighlightRecord: Readonly<ShallowRef<AntennaHighlightSyncRecord>> = recordRef;

export function isClassicAntennaHighlightEnabled(antennaId: string | null | undefined): boolean {
	if (!antennaId) return false;
	return recordRef.value.byId[antennaId] === true;
}

export function setClassicAntennaHighlightEnabled(antennaId: string, enabled: boolean): void {
	const accountId = getAccountId();
	if (accountId == null || !antennaId) return;
	const next = setAntennaHighlightInRecord(recordRef.value, antennaId, enabled);
	if (next === null) return;
	applyLocalRecord(accountId, next, true, true);
	enqueueUpload(accountId, next);
}

export function removeClassicAntennaHighlight(antennaId: string): void {
	setClassicAntennaHighlightEnabled(antennaId, false);
}

export function pruneClassicAntennaHighlights(validAntennaIds: Iterable<string>): void {
	const accountId = getAccountId();
	if (accountId == null) return;
	const next = pruneAntennaHighlightRecord(recordRef.value, validAntennaIds);
	if (next === null) return;
	applyLocalRecord(accountId, next, true, true);
	enqueueUpload(accountId, next);
}

export async function reconcileClassicAntennaHighlightScopeRecord(scopeRecord: Record<string, unknown>): Promise<void> {
	const accountId = getAccountId();
	if (accountId == null) return;
	const merged = mergeAntennaHighlightRecordsLww(
		recordRef.value,
		scopeRecord[ANTENNA_HIGHLIGHT_REGISTRY_KEY],
		localDirty,
	);
	if (merged.changed) {
		applyLocalRecord(accountId, merged.record, false, true);
	}
	if (merged.shouldUploadLocal) {
		enqueueUpload(accountId, merged.record);
		await uploadQueue;
	}
}

export function handleClassicAntennaHighlightRegistryUpdated(payload: { scope?: string[]; key: string; value: unknown }): void {
	const accountId = getAccountId();
	if (accountId == null) return;
	if (!isAntennaHighlightRegistryScope(payload.scope) || payload.key !== ANTENNA_HIGHLIGHT_REGISTRY_KEY) return;
	const incoming = normalizeAntennaHighlightRecord(payload.value);
	if (
		incoming !== null
		&& lastUploadedRecord !== null
		&& incoming.updatedAt === lastUploadedRecord.updatedAt
		&& sameAntennaHighlightById(incoming.byId, lastUploadedRecord.byId)
	) {
		return;
	}
	const merged = mergeAntennaHighlightRecordsLww(recordRef.value, payload.value, localDirty);
	if (merged.changed) {
		applyLocalRecord(accountId, merged.record, false, true);
	}
	if (merged.shouldUploadLocal) {
		enqueueUpload(accountId, merged.record);
	}
}

export function resetClassicAntennaHighlightForTest(accountId?: string | null): void {
	testAccountIdOverride = accountId;
	lastUploadedRecord = null;
	uploadQueue = Promise.resolve();
	const stored = readStoredEntry(getAccountId());
	localDirty = stored.dirty;
	recordRef.value = stored.record;
}
