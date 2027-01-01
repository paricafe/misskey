/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	ANTENNA_HIGHLIGHT_REGISTRY_KEY,
	mergeAntennaHighlightRecordsLww,
} from '@@/js/antenna-keyword-highlight.js';
import type { AntennaHighlightSyncRecord } from '@@/js/antenna-keyword-highlight.js';
import { startPakkiRegistrySync } from './registry-sync.js';
import { isPakkiLockedPrefKey } from '@/core/pakki-locks.js';
import { pakkiI18n } from '@/core/runtime.js';
import { pakkiToast } from '@/overlays/PakkiOverlayHost.js';
import {
	applySyncedPakkiAntennaHighlight,
	getPakkiAntennaHighlightRecord,
} from '@/runtime/antenna-highlight.js';
import { pakkiApi, PakkiApiError } from '@/runtime/api.js';
import { emitGlobalEvent, subscribeGlobalEvent } from '@/runtime/global-events.js';
import { isSigningOut } from '@/runtime/idb.js';
import { applySyncedPreference, getAnyPref, getSyncedPreference, refreshPreferencesBeforeWrite } from '@/runtime/preferences.js';
import { getAccount } from '@/runtime/session.js';
import { pakkiStorage } from '@/runtime/storage.js';
import { syncablePreferences, validSyncedPreference } from '@/runtime/syncable-preferences.js';

const scope = ['client', 'preferences', 'sync'];
const prefix = 'pakki:';
type Update = { value: unknown; updatedAt: number };
type Stop = { enabled: false; updatedAt: number };
type SyncRecord = Update | Stop;
const writes = new Map<string, Promise<void>>();

function same(a: unknown, b: unknown): boolean {
	return Object.is(a, b) || JSON.stringify(a) === JSON.stringify(b);
}

function isSyncRecord(value: unknown): value is SyncRecord {
	if (!value || typeof value !== 'object' || !('updatedAt' in value) || !Number.isSafeInteger(value.updatedAt)) return false;
	if ('enabled' in value) return value.enabled === false && !('value' in value);
	return 'value' in value;
}

async function write(id: string, key: string, request: Promise<void>) {
	const name = id + ':' + key;
	writes.set(name, request);
	try {
		await request;
	} finally {
		writes.delete(name);
	}
}

export async function setPreferenceSyncEnabled(key: string, enabled: boolean): Promise<boolean> {
	const account = getAccount();
	if (!account?.token || !syncablePreferences.includes(key) || isPakkiLockedPrefKey(key)) return false;
	const { id, token } = account;
	const current = () => {
		const stored = pakkiStorage.getItemAsJson<{ id: string; token: string }>('account');
		return !isSigningOut() && getAccount()?.id === id && getAccount()?.token === token && stored?.id === id && stored.token === token;
	};
	try {
		const name = id + ':' + key;
		while (writes.has(name)) await writes.get(name);
		if (!current()) return false;
		refreshPreferencesBeforeWrite();
		const previous = getSyncedPreference(key);
		if (Boolean(previous) === enabled) return enabled;
		const value = getAnyPref(key);
		if (enabled && !validSyncedPreference(key, value)) throw new Error('Invalid preference value');
		const updatedAt = Math.max(Date.now(), (previous?.[2].syncUpdatedAt ?? 0) + 1);
		// Registry removal has no stream event. Replace the payload so every device also stops writing.
		const record: SyncRecord = enabled ? { value, updatedAt } : { enabled: false, updatedAt };
		await write(id, key, pakkiApi<void>('i/registry/set', { scope, key: prefix + key, value: record }, token));
		if (!current()) return false;
		refreshPreferencesBeforeWrite();
		const latest = getAnyPref(key);
		const changed = enabled && !same(value, latest);
		applySyncedPreference(key, id, latest, enabled ? updatedAt : null, changed ? updatedAt + 1 : undefined);
		emitGlobalEvent('preferenceSyncEdited');
		return enabled;
	} catch (error) {
		if (!current()) return false;
		console.warn('[pakki] Could not change preference sync', error);
		pakkiToast(pakkiI18n.ts._pakki.preferenceSyncToggleFailed);
		return Boolean(getSyncedPreference(key));
	}
}

export function startPakkiPreferenceSync() {
	const accepts = (key: string) => key === ANTENNA_HIGHLIGHT_REGISTRY_KEY
		|| (key.startsWith(prefix) && syncablePreferences.includes(key.slice(prefix.length)));
	return startPakkiRegistrySync<SyncRecord | AntennaHighlightSyncRecord>(scope, accepts, ({ id, current, stale, schedule, save }) => {
		const dispose = subscribeGlobalEvent('preferenceSyncEdited', () => schedule(100));
		const failed = new Set<string>();
		let uploading: { name: string; record: Update } | undefined;
		let uploadingAntennaHighlight: AntennaHighlightSyncRecord | undefined;
		const interrupted = new Map<string, { record: Update; stop: Stop }>();

		function ignoreUpdate(name: string, value: unknown) {
			if (name === ANTENNA_HIGHLIGHT_REGISTRY_KEY && uploadingAntennaHighlight !== undefined && same(value, uploadingAntennaHighlight)) {
				return true;
			}
			if (uploading?.name !== name) return false;
			if (same(value, uploading.record)) return true;
			if (isSyncRecord(value) && 'enabled' in value) {
				interrupted.set(name, { record: uploading.record, stop: { enabled: false, updatedAt: value.updatedAt } });
			}
			return false;
		}

		async function reconcile(registry: Record<string, unknown>) {
			refreshPreferencesBeforeWrite();
			for (const key of syncablePreferences) {
				if (stale()) return;
				if (isPakkiLockedPrefKey(key) || writes.has(id + ':' + key)) continue;
				const local = getSyncedPreference(key);
				const name = prefix + key;
				const raw = registry[name];
				if (raw !== undefined && !isSyncRecord(raw)) continue;
				let remote = raw;
				const conflict = interrupted.get(name);
				if (conflict) {
					// Only undo our own late upload. A later explicit re-enable must survive.
					if (remote && 'value' in remote && remote.updatedAt === conflict.record.updatedAt && same(remote.value, conflict.record.value)) {
						await write(id, key, save(name, conflict.stop));
						if (!current()) return;
						remote = conflict.stop;
					}
					interrupted.delete(name);
				}
				if (remote === undefined || 'enabled' in remote) {
					if (local) applySyncedPreference(key, id, local[1], null);
					continue;
				}
				if (!validSyncedPreference(key, remote.value)) continue;
				const pendingAt = local?.[2].syncPendingAt;
				if (local && pendingAt && pendingAt > remote.updatedAt && !same(local[1], remote.value)) {
					if (!validSyncedPreference(key, local[1])) continue;
					uploading = { name, record: { value: local[1], updatedAt: pendingAt } };
					try {
						await write(id, key, save(name, uploading.record));
						failed.delete(key);
					} catch (error) {
						if (!current()) return;
						if (!failed.has(key)) pakkiToast(pakkiI18n.ts._pakki.preferenceSyncSaveFailed);
						failed.add(key);
						if (error instanceof PakkiApiError && [400, 413, 422].includes(error.status)) {
							console.warn('[pakki] Registry rejected preference', key, error.status);
							continue;
						}
						throw error;
					} finally {
						uploading = undefined;
					}
					if (!current()) return;
					refreshPreferencesBeforeWrite();
					const latest = getSyncedPreference(key);
					if (latest?.[2].syncPendingAt === pendingAt && !interrupted.has(name)) applySyncedPreference(key, id, local[1], pendingAt);
					else schedule();
				} else if (pendingAt || local?.[2].syncUpdatedAt !== remote.updatedAt || !same(local[1], remote.value)) {
					const matchingPendingAt = local && pendingAt && pendingAt > remote.updatedAt && same(local[1], remote.value)
						? pendingAt
						: undefined;
					applySyncedPreference(key, id, remote.value, remote.updatedAt, undefined, matchingPendingAt);
					failed.delete(key);
				}
			}
			if (!stale()) {
				const localAntenna = getPakkiAntennaHighlightRecord(id);
				const merged = mergeAntennaHighlightRecordsLww(
					localAntenna.record,
					registry[ANTENNA_HIGHLIGHT_REGISTRY_KEY],
					localAntenna.dirty,
				);
				if (merged.shouldUploadLocal) {
					uploadingAntennaHighlight = merged.record;
					try {
						await write(id, ANTENNA_HIGHLIGHT_REGISTRY_KEY, save(ANTENNA_HIGHLIGHT_REGISTRY_KEY, merged.record));
					} catch (error) {
						if (!current()) return;
						if (error instanceof PakkiApiError && [400, 413, 422].includes(error.status)) {
							console.warn('[pakki] Registry rejected antenna highlight', error.status);
						} else {
							throw error;
						}
					} finally {
						uploadingAntennaHighlight = undefined;
					}
					if (!current()) return;
					const latest = getPakkiAntennaHighlightRecord(id);
					if (latest.record.updatedAt === merged.record.updatedAt) {
						applySyncedPakkiAntennaHighlight(id, merged.record, false);
					} else {
						schedule();
					}
				} else if (merged.changed || localAntenna.dirty) {
					applySyncedPakkiAntennaHighlight(id, merged.record, false);
				}
			}
		}

		return { reconcile, dispose, ignoreUpdate };
	});
}
