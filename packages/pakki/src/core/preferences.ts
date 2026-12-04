/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useSyncExternalStore } from 'react';
import { host, version } from '@@/js/config.js';
import { isSigningOut } from '@/core/idb.js';
import {
	bindLegacyDeviceBroadcastChannel,
	queueLegacyAccountDevicePatch,
	readLegacyAccountDeviceFields,
} from '@/core/legacy-device-sync.js';
import {
	applyPakkiLocksToProfile,
	createPakkiLockPolicy,
	createPakkiProfileFromExisting,
	isPakkiLockedPrefKey,
	type PakkiPreferencesProfile,
	type PakkiPrefRecord,
} from '@/core/pakki-locks.js';
import {
	DEFAULT_PREFS,
	type PakkiDeviceStoreState,
	type PakkiPluginConfigField,
	type PakkiPluginEntry,
	type PakkiPrefMap,
	type PakkiSoundEventKey,
	type PakkiSoundPreset,
	type PakkiStatusBarItem,
	type PakkiTimelineState,
} from '@/core/pref-defaults.js';
import { pakkiStorage } from '@/core/storage.js';
import type { PakkiNoteVisibility } from '@/core/types.js';

export type {
	PakkiDeviceStoreState,
	PakkiPluginConfigField,
	PakkiPluginEntry,
	PakkiPrefMap,
	PakkiSoundEventKey,
	PakkiSoundPreset,
	PakkiStatusBarItem,
	PakkiTimelineState,
};

function readInitialDarkMode(syncDeviceDarkMode: boolean): boolean {
	const storedScheme = pakkiStorage.getItem('colorScheme');
	const storedDark = pakkiStorage.getItem('darkMode' as never);
	const prefersDark = typeof window !== 'undefined'
		&& typeof window.matchMedia === 'function'
		&& window.matchMedia('(prefers-color-scheme: dark)').matches;
	if (!syncDeviceDarkMode) {
		if (storedScheme === 'dark' || storedDark === 'true') return true;
		if (storedScheme === 'light' || storedDark === 'false') return false;
	}
	if (syncDeviceDarkMode) return prefersDark;
	return prefersDark;
}

function getCurrentAccountId(): string | null {
	const acc = pakkiStorage.getItemAsJson<{ id?: string }>('account');
	return acc?.id ?? null;
}

function readProfile(): PakkiPreferencesProfile {
	const pakkiRaw = pakkiStorage.getItemAsJson<PakkiPreferencesProfile>('preferences:pakki');
	if (pakkiRaw && pakkiRaw.preferences) {
		return applyPakkiLocksToProfile(pakkiRaw);
	}
	const baseRaw = pakkiStorage.getItemAsJson<PakkiPreferencesProfile>('preferences') ?? null;
	const created = createPakkiProfileFromExisting(baseRaw);
	if (!isSigningOut()) {
		pakkiStorage.setItemAsJson('preferences:pakki', created);
	}
	return created;
}

function resolveRecordValue<T>(
	records: PakkiPrefRecord[] | undefined,
	accountId: string | null,
	fallback: T,
): T {
	if (!Array.isArray(records) || records.length === 0) return fallback;
	const exact = accountId
		? records.find(([s]) => s?.server === host && s?.account === accountId)
		: undefined;
	if (exact) return exact[1] as T;
	const byServer = records.find(([s]) => s?.server === host && s?.account == null);
	if (byServer) return byServer[1] as T;
	const globalRec = records.find(([s]) => s?.server == null && s?.account == null && s?.device == null);
	if (globalRec) return globalRec[1] as T;
	return (records[0]?.[1] as T) ?? fallback;
}

let cachedProfile: PakkiPreferencesProfile = readProfile();
const lockPolicy = createPakkiLockPolicy();
const prefListeners = new Map<string, Set<() => void>>();
const anyPrefListeners = new Set<() => void>();

function visibilityStorageKey(accountId: string | null): `miux:${string}` {
	return accountId ? `miux:pakki:visibility:${accountId}` : 'miux:pakki:visibility';
}

function localOnlyStorageKey(accountId: string | null): `miux:${string}` {
	return accountId ? `miux:pakki:localOnly:${accountId}` : 'miux:pakki:localOnly';
}

const VALID_VISIBILITIES: readonly PakkiNoteVisibility[] = ['public', 'home', 'followers', 'specified'];

function isValidVisibility(v: unknown): v is PakkiNoteVisibility {
	return typeof v === 'string' && (VALID_VISIBILITIES as readonly string[]).includes(v);
}

function readDeviceStoreInitial(): PakkiDeviceStoreState {
	const accountId = getCurrentAccountId();
	const syncDevice = resolveRecordValue(
		cachedProfile.preferences.syncDeviceDarkMode,
		accountId,
		DEFAULT_PREFS.syncDeviceDarkMode,
	);
	const storedTl = pakkiStorage.getItemAsJson<Partial<PakkiTimelineState>>('miux:pakki:tl');
	const storedEmojis = pakkiStorage.getItemAsJson<string[]>('miux:pakki:recentEmojis');
	const rawVis = pakkiStorage.getItem(visibilityStorageKey(accountId)) ?? pakkiStorage.getItem('miux:pakki:visibility');
	const defaultVis = resolveRecordValue(
		cachedProfile.preferences.defaultNoteVisibility,
		accountId,
		DEFAULT_PREFS.defaultNoteVisibility,
	);
	const rawLocal = pakkiStorage.getItem(localOnlyStorageKey(accountId)) ?? pakkiStorage.getItem('miux:pakki:localOnly');
	const defaultLocal = resolveRecordValue(
		cachedProfile.preferences.defaultNoteLocalOnly,
		accountId,
		DEFAULT_PREFS.defaultNoteLocalOnly,
	);
	return {
		darkMode: readInitialDarkMode(syncDevice),
		tl: {
			src: storedTl?.src ?? 'home',
			userList: storedTl?.userList ?? null,
			filter: {
				withReplies: storedTl?.filter?.withReplies ?? true,
				withRenotes: storedTl?.filter?.withRenotes ?? true,
				withSensitive: storedTl?.filter?.withSensitive ?? true,
				onlyFiles: storedTl?.filter?.onlyFiles ?? false,
			},
		},
		visibility: isValidVisibility(rawVis) ? rawVis : defaultVis,
		localOnly: rawLocal != null ? rawLocal === 'true' : Boolean(defaultLocal),
		reactionAcceptance: 'nonSensitiveOnly',
		recentlyUsedEmojis: Array.isArray(storedEmojis) ? storedEmojis : [],
		recentlyUsedUsers: [],
		postFormWithHashtags: false,
		postFormHashtags: '',
		keepScreenOn: false,
		realtimeMode: true,
		showStoragePersistenceSuggestion: pakkiStorage.getItem('miux:pakki:hideStoragePersist' as never) !== 'true',
		enablePreferencesAutoCloudBackup: pakkiStorage.getItem('pakki:autoCloudBackup' as never) === 'true',
		showPreferencesAutoCloudBackupSuggestion: pakkiStorage.getItem('miux:pakki:hideAutoBackup' as never) !== 'true',
	};
}

let deviceStore: PakkiDeviceStoreState = readDeviceStoreInitial();
const storeListeners = new Map<keyof PakkiDeviceStoreState, Set<() => void>>();
const anyStoreListeners = new Set<() => void>();
const remoteSyncedDeviceFields = new Set<string>();

export function reloadPreferencesFromStorage(): void {
	remoteSyncedDeviceFields.clear();
	cachedProfile = readProfile();
	deviceStore = readDeviceStoreInitial();
	for (const fn of anyPrefListeners) fn();
	for (const fn of anyStoreListeners) fn();
}

export function getPref<K extends keyof PakkiPrefMap>(key: K): PakkiPrefMap[K] {
	if (isPakkiLockedPrefKey(key)) {
		const getter = lockPolicy[key];
		if (getter) return getter() as PakkiPrefMap[K];
	}
	return resolveRecordValue(
		cachedProfile.preferences[key],
		getCurrentAccountId(),
		DEFAULT_PREFS[key],
	);
}

export function commitPref<K extends keyof PakkiPrefMap>(key: K, value: PakkiPrefMap[K]): void {
	if (isSigningOut() || isPakkiLockedPrefKey(key)) return;
	const existing = cachedProfile.preferences[key] ?? [];
	const accountId = getCurrentAccountId();
	const isAccountDep = key === 'pinnedUserLists' || key === 'pinnedAntennas' || key === 'uploadFolder';
	const targetScope = isAccountDep && accountId ? { server: host, account: accountId } : {};
	const nextRecords = [...existing];
	const idx = nextRecords.findIndex(([s]) => (
		(s?.server ?? null) === (targetScope.server ?? null)
		&& (s?.account ?? null) === (targetScope.account ?? null)
		&& (s?.device ?? null) === null
	));
	if (idx >= 0) {
		nextRecords[idx] = [nextRecords[idx][0], value, nextRecords[idx][2] ?? {}];
	} else {
		nextRecords.push([targetScope, value, {}]);
	}
	cachedProfile = {
		...cachedProfile,
		version,
		modifiedAt: Date.now(),
		preferences: {
			...cachedProfile.preferences,
			[key]: nextRecords,
		},
	};
	pakkiStorage.setItemAsJson('preferences:pakki', cachedProfile);
	pakkiStorage.setItem('latestPreferencesUpdate', String(cachedProfile.modifiedAt));
	const set = prefListeners.get(key);
	if (set) {
		for (const fn of set) fn();
	}
	for (const fn of anyPrefListeners) fn();
}

export function notifyLockedPrefChange(key: keyof PakkiPrefMap): void {
	if (!isPakkiLockedPrefKey(key)) return;
	applyPakkiLocksToProfile(cachedProfile, lockPolicy);
	const set = prefListeners.get(key);
	if (set) {
		for (const fn of set) fn();
	}
	for (const fn of anyPrefListeners) fn();
}

export function subscribePref(key: keyof PakkiPrefMap, listener: () => void): () => void {
	let set = prefListeners.get(key);
	if (!set) {
		set = new Set();
		prefListeners.set(key, set);
	}
	set.add(listener);
	return () => {
		set?.delete(listener);
	};
}

export function subscribeAnyPref(listener: () => void): () => void {
	anyPrefListeners.add(listener);
	return () => anyPrefListeners.delete(listener);
}

export function usePref<K extends keyof PakkiPrefMap>(key: K): PakkiPrefMap[K] {
	return useSyncExternalStore(
		(cb) => subscribePref(key, cb),
		() => getPref(key),
		() => getPref(key),
	);
}

export function getStoreVal<K extends keyof PakkiDeviceStoreState>(key: K): PakkiDeviceStoreState[K] {
	return deviceStore[key];
}

export function setStoreVal<K extends keyof PakkiDeviceStoreState>(key: K, value: PakkiDeviceStoreState[K]): void {
	if (isSigningOut() || key === 'realtimeMode') return;
	deviceStore = {
		...deviceStore,
		[key]: value,
	};
	if (key === 'tl') {
		pakkiStorage.setItemAsJson('miux:pakki:tl', value);
	} else if (key === 'visibility') {
		const accountId = getCurrentAccountId();
		pakkiStorage.setItem(visibilityStorageKey(accountId), String(value));
		if (accountId) void queueLegacyAccountDevicePatch(accountId, { visibility: value as PakkiNoteVisibility });
	} else if (key === 'localOnly') {
		const accountId = getCurrentAccountId();
		pakkiStorage.setItem(localOnlyStorageKey(accountId), String(Boolean(value)));
		if (accountId) void queueLegacyAccountDevicePatch(accountId, { localOnly: Boolean(value) });
	} else if (key === 'recentlyUsedEmojis') {
		pakkiStorage.setItemAsJson('miux:pakki:recentEmojis', value);
	} else if (key === 'darkMode') {
		const isDark = Boolean(value);
		pakkiStorage.setItem('darkMode' as never, isDark ? 'true' : 'false');
		pakkiStorage.setItem('colorScheme', isDark ? 'dark' : 'light');
	} else if (key === 'enablePreferencesAutoCloudBackup') {
		pakkiStorage.setItem('pakki:autoCloudBackup' as never, value ? 'true' : 'false');
	}
	const set = storeListeners.get(key);
	if (set) {
		for (const fn of set) fn();
	}
	for (const fn of anyStoreListeners) fn();
}

export function setRememberedPublishState(visibility: PakkiNoteVisibility, localOnly?: boolean): void {
	if (isSigningOut()) return;
	const accountId = getCurrentAccountId();
	const patchState: Partial<PakkiDeviceStoreState> = { visibility };
	pakkiStorage.setItem(visibilityStorageKey(accountId), visibility);
	if (localOnly !== undefined) {
		patchState.localOnly = localOnly;
		pakkiStorage.setItem(localOnlyStorageKey(accountId), String(localOnly));
	}
	deviceStore = {
		...deviceStore,
		...patchState,
	};
	if (accountId) {
		void queueLegacyAccountDevicePatch(accountId, {
			visibility,
			...(localOnly !== undefined ? { localOnly } : {}),
		});
	}
	for (const fn of storeListeners.get('visibility') ?? []) fn();
	if (localOnly !== undefined) {
		for (const fn of storeListeners.get('localOnly') ?? []) fn();
	}
	for (const fn of anyStoreListeners) fn();
}

export function subscribeStoreKey(key: keyof PakkiDeviceStoreState, listener: () => void): () => void {
	let set = storeListeners.get(key);
	if (!set) {
		set = new Set();
		storeListeners.set(key, set);
	}
	set.add(listener);
	return () => {
		set?.delete(listener);
	};
}

export function subscribeAnyStore(listener: () => void): () => void {
	anyStoreListeners.add(listener);
	return () => anyStoreListeners.delete(listener);
}

export function useStoreVal<K extends keyof PakkiDeviceStoreState>(key: K): PakkiDeviceStoreState[K] {
	return useSyncExternalStore(
		(cb) => subscribeStoreKey(key, cb),
		() => getStoreVal(key),
		() => getStoreVal(key),
	);
}

function applyRemoteDeviceAccountField(key: 'visibility' | 'localOnly', value: unknown): void {
	if (isSigningOut()) return;
	const accountId = getCurrentAccountId();
	if (accountId) remoteSyncedDeviceFields.add(`${accountId}:${key}`);
	if (key === 'visibility' && isValidVisibility(value)) {
		if (accountId) pakkiStorage.setItem(visibilityStorageKey(accountId), value);
		if (deviceStore.visibility === value) return;
		deviceStore = { ...deviceStore, visibility: value };
		for (const fn of storeListeners.get('visibility') ?? []) fn();
		for (const fn of anyStoreListeners) fn();
	} else if (key === 'localOnly' && typeof value === 'boolean') {
		if (accountId) pakkiStorage.setItem(localOnlyStorageKey(accountId), String(value));
		if (deviceStore.localOnly === value) return;
		deviceStore = { ...deviceStore, localOnly: value };
		for (const fn of storeListeners.get('localOnly') ?? []) fn();
		for (const fn of anyStoreListeners) fn();
	}
}

export function initLegacyDeviceLiveSync(): void {
	bindLegacyDeviceBroadcastChannel((userId, key, value) => {
		if (isSigningOut() || userId !== getCurrentAccountId()) return;
		applyRemoteDeviceAccountField(key, value);
	});
}

export async function hydrateLegacyAccountDeviceStore(accountIdOverride?: string | null): Promise<void> {
	if (isSigningOut()) return;
	const accountId = accountIdOverride === undefined ? getCurrentAccountId() : accountIdOverride;
	if (!accountId) return;
	const raw = await readLegacyAccountDeviceFields(accountId);
	if (!raw || isSigningOut()) return;

	const visKey = visibilityStorageKey(accountId);
	const locKey = localOnlyStorageKey(accountId);
	let changed = false;
	const patch: Partial<PakkiDeviceStoreState> = {};
	if (!remoteSyncedDeviceFields.has(`${accountId}:visibility`) && isValidVisibility(raw.visibility)) {
		pakkiStorage.setItem(visKey, raw.visibility);
		if (deviceStore.visibility !== raw.visibility) {
			patch.visibility = raw.visibility;
			changed = true;
		}
	}
	if (!remoteSyncedDeviceFields.has(`${accountId}:localOnly`) && typeof raw.localOnly === 'boolean') {
		pakkiStorage.setItem(locKey, String(raw.localOnly));
		if (deviceStore.localOnly !== raw.localOnly) {
			patch.localOnly = raw.localOnly;
			changed = true;
		}
	}
	if (changed) {
		deviceStore = { ...deviceStore, ...patch };
		if (patch.visibility !== undefined) {
			for (const fn of storeListeners.get('visibility') ?? []) fn();
		}
		if (patch.localOnly !== undefined) {
			for (const fn of storeListeners.get('localOnly') ?? []) fn();
		}
		for (const fn of anyStoreListeners) fn();
	}
}

export function getPakkiPreferencesProfile(): PakkiPreferencesProfile {
	let cloned: PakkiPreferencesProfile;
	try {
		cloned = globalThis.structuredClone(cachedProfile);
	} catch {
		cloned = JSON.parse(JSON.stringify(cachedProfile)) as PakkiPreferencesProfile;
	}
	delete (cloned as unknown as Record<string, unknown>).accounts;
	return cloned;
}

export function importPakkiPreferencesProfile(incoming: PakkiPreferencesProfile): PakkiPreferencesProfile {
	const normalized: PakkiPreferencesProfile = applyPakkiLocksToProfile({
		id: typeof incoming.id === 'string' && incoming.id ? incoming.id : cachedProfile.id,
		version: typeof incoming.version === 'string' && incoming.version ? incoming.version : version,
		type: 'main',
		modifiedAt: Date.now(),
		name: typeof incoming.name === 'string' ? incoming.name : cachedProfile.name,
		preferences: incoming.preferences && typeof incoming.preferences === 'object' ? { ...incoming.preferences } : {},
	});
	cachedProfile = normalized;
	pakkiStorage.setItemAsJson('preferences:pakki', normalized);
	pakkiStorage.setItem('latestPreferencesUpdate', String(normalized.modifiedAt));
	deviceStore = readDeviceStoreInitial();
	for (const set of prefListeners.values()) {
		for (const fn of set) fn();
	}
	for (const fn of anyPrefListeners) fn();
	for (const fn of anyStoreListeners) fn();
	return getPakkiPreferencesProfile();
}

export function resetPakkiPreferencesProfile(): PakkiPreferencesProfile {
	const fresh = createPakkiProfileFromExisting(null);
	cachedProfile = fresh;
	pakkiStorage.setItemAsJson('preferences:pakki', fresh);
	pakkiStorage.setItem('latestPreferencesUpdate', String(fresh.modifiedAt));
	deviceStore = readDeviceStoreInitial();
	for (const set of prefListeners.values()) {
		for (const fn of set) fn();
	}
	for (const fn of anyPrefListeners) fn();
	for (const fn of anyStoreListeners) fn();
	return getPakkiPreferencesProfile();
}

export function renamePakkiPreferencesProfile(name: string): void {
	if (isSigningOut()) return;
	cachedProfile = {
		...cachedProfile,
		name,
		modifiedAt: Date.now(),
	};
	pakkiStorage.setItemAsJson('preferences:pakki', cachedProfile);
	pakkiStorage.setItem('latestPreferencesUpdate', String(cachedProfile.modifiedAt));
	for (const fn of anyPrefListeners) fn();
}
