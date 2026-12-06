/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useSyncExternalStore } from 'react';
import { apiUrl, host, isSafeMode, version } from '@@/js/config.js';
import { ACCOUNT_DEVICE_STATE_KEY } from '@@/js/stored-accounts.js';
import type * as Misskey from 'misskey-js';
import type { PakkiNoteVisibility } from '@/runtime/types.js';
import type { PakkiPreferencesProfile, PakkiPrefRecord } from '@/core/pakki-locks.js';
import type { PakkiDeviceStoreState, PakkiPluginConfigField, PakkiPluginEntry, PakkiPrefMap, PakkiSoundEventKey, PakkiSoundPreset, PakkiStatusBarItem, PakkiTimelineState } from '@/runtime/pref-defaults.js';
import {
	applyPakkiLocksToProfile,
	createPakkiLockPolicy,
	createPakkiProfileFromExisting,
	isPakkiLockedPrefKey,
	
} from '@/core/pakki-locks.js';
import { idbGet, idbSet, isSigningOut } from '@/runtime/idb.js';
import {
	bindLegacyDeviceBroadcastChannel,
	queueLegacyAccountDevicePatch,
	readLegacyAccountDeviceFields,
} from '@/runtime/legacy-device-sync.js';
import {
	DEFAULT_PREFS,
	
} from '@/runtime/pref-defaults.js';
import { pakkiStorage } from '@/runtime/storage.js';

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
	const storedDark = pakkiStorage.getItem('darkMode');
	const prefersDark = typeof window !== 'undefined'
		&& typeof window.matchMedia === 'function'
		&& window.matchMedia('(prefers-color-scheme: dark)').matches;
	if (!syncDeviceDarkMode) {
		if (storedScheme === 'dark' || storedDark === 'true') return true;
		if (storedScheme === 'light' || storedDark === 'false') return false;
	}
	return prefersDark;
}

function getCurrentAccountId(): string | null {
	const acc = pakkiStorage.getItemAsJson<{ id?: string }>('account');
	return acc?.id ?? null;
}

function readProfile(): PakkiPreferencesProfile {
	const pakkiRaw = pakkiStorage.getItemAsJson<PakkiPreferencesProfile>('preferences:pakki');
	if (pakkiRaw && pakkiRaw.preferences) {
		return pakkiRaw;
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
const prefMetaListeners = new Map<string, Set<() => void>>();
const anyPrefListeners = new Set<() => void>();
const TAB_ID = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
	? crypto.randomUUID()
	: String(Math.random());

function notifyPrefMetaListeners(key: string): void {
	const set = prefMetaListeners.get(key);
	if (set) {
		for (const fn of [...set]) fn();
	}
}

function notifyPrefListeners(key: string): void {
	const set = prefListeners.get(key);
	if (set) {
		for (const fn of [...set]) fn();
	}
	notifyPrefMetaListeners(key);
	for (const fn of [...anyPrefListeners]) fn();
}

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
		syncDeviceDarkMode: syncDevice,
		lang: pakkiStorage.getItem('lang') ?? 'en-US',
		menuDisplay: resolveRecordValue(cachedProfile.preferences.menuDisplay, accountId, DEFAULT_PREFS.menuDisplay),
		customCss: pakkiStorage.getItem('customCss') ?? resolveRecordValue(cachedProfile.preferences.customCss, accountId, ''),
		safeMode: isSafeMode,
		like: null,
		showPreview: false,
		mutedAds: [],
		additionalUnicodeEmojiIndexes: {},
		accountTokens: {},
		accountInfos: {},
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
		enablePreferencesAutoCloudBackup: pakkiStorage.getItem('pakki:autoCloudBackup') === 'true',
		showPreferencesAutoCloudBackupSuggestion: pakkiStorage.getItem('miux:pakki:hideAutoBackup' as never) !== 'true',
	};
}

let deviceStore: PakkiDeviceStoreState = readDeviceStoreInitial();
const storeListeners = new Map<string, Set<() => void>>();
const anyStoreListeners = new Set<() => void>();
const remoteSyncedDeviceFields = new Set<string>();

let restoreSuggestionFlag = false;
const restoreSuggestionListeners = new Set<() => void>();

export function getShouldSuggestRestoreBackup(): boolean {
	return restoreSuggestionFlag;
}

export function setShouldSuggestRestoreBackup(next: boolean): void {
	if (restoreSuggestionFlag === next) return;
	restoreSuggestionFlag = next;
	for (const fn of [...restoreSuggestionListeners]) fn();
}

export function hideRestoreBackupSuggestion(): void {
	pakkiStorage.setItem('hidePreferencesRestoreSuggestion', 'true');
	setShouldSuggestRestoreBackup(false);
}

export function subscribeRestoreBackupSuggestion(listener: () => void): () => void {
	restoreSuggestionListeners.add(listener);
	return () => restoreSuggestionListeners.delete(listener);
}

let prefsBc: BroadcastChannel | null = null;
if (typeof window !== 'undefined' && typeof window.BroadcastChannel === 'function') {
	try {
		prefsBc = new window.BroadcastChannel('preferences:pakki');
		prefsBc.addEventListener('message', (ev: MessageEvent<{ type?: string; tabId?: string }>) => {
			if (ev.data?.type === 'preferencesUpdate' && ev.data.tabId !== TAB_ID) {
				reloadPreferencesFromStorage();
			}
		});
	} catch {
		prefsBc = null;
	}
}

function persistProfileUpdate(): void {
	pakkiStorage.setItemAsJson('preferences:pakki', cachedProfile);
	pakkiStorage.setItem('latestPreferencesUpdate', String(cachedProfile.modifiedAt));
	try {
		prefsBc?.postMessage({ type: 'preferencesUpdate', tabId: TAB_ID, timestamp: Date.now() });
	} catch (err) {
		console.warn('[pakki] Failed to broadcast preference update:', err);
	}
}

export function reloadPreferencesFromStorage(): void {
	remoteSyncedDeviceFields.clear();
	cachedProfile = readProfile();
	deviceStore = readDeviceStoreInitial();
	for (const set of prefListeners.values()) {
		for (const fn of [...set]) fn();
	}
	for (const set of prefMetaListeners.values()) {
		for (const fn of [...set]) fn();
	}
	for (const fn of [...anyPrefListeners]) fn();
	for (const set of storeListeners.values()) {
		for (const fn of [...set]) fn();
	}
	for (const fn of [...anyStoreListeners]) fn();
}

export function getDefaultAnyPref<T = unknown>(key: string): T {
	return (DEFAULT_PREFS as Record<string, unknown>)[key] as T;
}

export function getAnyPref<T = unknown>(key: string): T {
	if (isPakkiLockedPrefKey(key)) {
		const getter = lockPolicy[key as keyof typeof lockPolicy];
		if (getter) return getter() as unknown as T;
	}
	if (key === 'fontSize') {
		const raw = pakkiStorage.getItem('fontSize');
		if (raw != null && !Number.isNaN(Number(raw))) return Number(raw) as unknown as T;
	}
	if (key === 'useSystemFont') {
		const raw = pakkiStorage.getItem('useSystemFont');
		if (raw != null) return (raw === 'true') as unknown as T;
	}
	return resolveRecordValue(
		cachedProfile.preferences[key],
		getCurrentAccountId(),
		getDefaultAnyPref<T>(key),
	);
}

export function getPref<K extends keyof PakkiPrefMap>(key: K): PakkiPrefMap[K] {
	return getAnyPref<PakkiPrefMap[K]>(key);
}

function applyLegacyMirroredPref(key: string, value: unknown): void {
	if (typeof window === 'undefined') return;
	if (key === 'fontSize' && typeof value === 'number') {
		const cl = window.document.documentElement.classList;
		for (const existing of [...cl]) {
			if (existing.startsWith('f-')) cl.remove(existing);
		}
		cl.add(`f-${value}`);
		pakkiStorage.setItem('fontSize', String(value));
	} else if (key === 'useSystemFont' && typeof value === 'boolean') {
		pakkiStorage.setItem('useSystemFont', String(value));
		window.document.documentElement.classList.toggle('useSystemFont', value);
	} else if (key === 'customCss' && typeof value === 'string') {
		pakkiStorage.setItem('customCss', value);
	}
}

export function commitAnyPref(key: string, value: unknown): void {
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
	applyLegacyMirroredPref(key, value);
	persistProfileUpdate();
	notifyPrefListeners(key);
}

export function commitPref<K extends keyof PakkiPrefMap>(key: K, value: PakkiPrefMap[K]): void {
	commitAnyPref(key, value);
}

export function resetAnyPref(key: string): void {
	commitAnyPref(key, getDefaultAnyPref(key));
}

export function getPrefMeta(key: string): { isAccountOverrided: boolean; isSyncEnabled: boolean } {
	if (isPakkiLockedPrefKey(key)) {
		return { isAccountOverrided: false, isSyncEnabled: false };
	}
	const accountId = getCurrentAccountId();
	const records = cachedProfile.preferences[key] ?? [];
	const isAccountOverrided = accountId != null
		&& records.some(([s]) => s?.server === host && s?.account === accountId);
	const syncIdx = records.find(([, , meta]) => meta && typeof (meta as { sync?: unknown }).sync === 'boolean');
	const isSyncEnabled = Boolean((syncIdx?.[2] as { sync?: boolean } | undefined)?.sync);
	return { isAccountOverrided, isSyncEnabled };
}

export function setAccountOverride(key: string, enabled: boolean): void {
	const accountId = getCurrentAccountId();
	if (!accountId || isSigningOut() || isPakkiLockedPrefKey(key)) return;
	const records = [...(cachedProfile.preferences[key] ?? [])];
	const idx = records.findIndex(([s]) => s?.server === host && s?.account === accountId);
	if (enabled) {
		if (idx < 0) {
			records.unshift([{ server: host, account: accountId }, getAnyPref(key), {}]);
		}
	} else if (idx >= 0) {
		records.splice(idx, 1);
	}
	cachedProfile = {
		...cachedProfile,
		modifiedAt: Date.now(),
		preferences: { ...cachedProfile.preferences, [key]: records },
	};
	persistProfileUpdate();
	notifyPrefListeners(key);
}

async function callAccountRegistry(endpoint: string, body: Record<string, unknown>): Promise<unknown> {
	const acc = pakkiStorage.getItemAsJson<{ token?: string }>('account');
	if (!acc?.token) throw new Error('Not signed in');
	const res = await window.fetch(`${apiUrl}/${endpoint}`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ ...body, i: acc.token }),
	});
	if (res.status === 204) return undefined;
	const json = await res.json().catch(() => null);
	if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`);
	return json;
}

export async function setSyncEnabled(key: string, enabled: boolean): Promise<boolean> {
	const accountId = getCurrentAccountId();
	if (!accountId || isSigningOut() || isPakkiLockedPrefKey(key)) return false;
	const syncKey = `pakki:${key}`;
	const records = [...(cachedProfile.preferences[key] ?? [])];
	let idx = records.findIndex(([s]) => s?.server == null && s?.account == null && s?.device == null);
	if (idx < 0) {
		records.push([{}, getAnyPref(key), {}]);
		idx = records.length - 1;
	}
	const prevMeta = (records[idx][2] ?? {}) as Record<string, unknown>;
	records[idx] = [records[idx][0], records[idx][1], { ...prevMeta, sync: enabled }];
	cachedProfile = {
		...cachedProfile,
		modifiedAt: Date.now(),
		preferences: { ...cachedProfile.preferences, [key]: records },
	};
	persistProfileUpdate();
	notifyPrefMetaListeners(key);

	try {
		if (enabled) {
			await callAccountRegistry('i/registry/set', {
				scope: ['client', 'preferences', 'sync'],
				key: syncKey,
				value: { value: getAnyPref(key), updatedAt: Date.now() },
			});
		} else {
			await callAccountRegistry('i/registry/remove', {
				scope: ['client', 'preferences', 'sync'],
				key: syncKey,
			}).catch((err) => {
				console.warn('[pakki] Failed to remove preference sync key:', err);
			});
		}
	} catch (err) {
		console.warn('[pakki] Failed to update preference sync state:', err);
	}
	return enabled;
}

export function subscribePref(key: string, listener: () => void): () => void {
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

export function subscribePrefMeta(key: string, listener: () => void): () => void {
	let set = prefMetaListeners.get(key);
	if (!set) {
		set = new Set();
		prefMetaListeners.set(key, set);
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

export function notifyLockedPrefChange(key: keyof PakkiPrefMap): void {
	if (!isPakkiLockedPrefKey(key)) return;
	applyPakkiLocksToProfile(cachedProfile, lockPolicy);
	notifyPrefListeners(key);
}

export function usePref<K extends keyof PakkiPrefMap>(key: K): PakkiPrefMap[K] {
	return useSyncExternalStore(
		(cb) => subscribePref(key, cb),
		() => getPref(key),
		() => getPref(key),
	);
}

export function getAnyStoreVal<T = unknown>(key: string): T {
	return (deviceStore as Record<string, unknown>)[key] as T;
}

export function getStoreVal<K extends keyof PakkiDeviceStoreState>(key: K): PakkiDeviceStoreState[K] {
	return deviceStore[key];
}

export function setAnyStoreVal(key: string, value: unknown): void {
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
		pakkiStorage.setItem('darkMode', isDark ? 'true' : 'false');
		pakkiStorage.setItem('colorScheme', isDark ? 'dark' : 'light');
	} else if (key === 'customCss') {
		pakkiStorage.setItem('customCss', String(value ?? ''));
	} else if (key === 'lang' && typeof value === 'string') {
		pakkiStorage.setItem('lang', value);
	} else if (key === 'syncDeviceDarkMode') {
		commitPref('syncDeviceDarkMode', Boolean(value));
	} else if (key === 'enablePreferencesAutoCloudBackup') {
		pakkiStorage.setItem('pakki:autoCloudBackup', value ? 'true' : 'false');
	} else if (key === 'accountTokens' || key === 'accountInfos') {
		void idbGet(ACCOUNT_DEVICE_STATE_KEY).then((prev) => {
			const base = prev && typeof prev === 'object' ? { ...(prev as Record<string, unknown>) } : {};
			base[key] = value;
			return idbSet(ACCOUNT_DEVICE_STATE_KEY, base);
		});
	}
	const set = storeListeners.get(key);
	if (set) {
		for (const fn of [...set]) fn();
	}
	for (const fn of [...anyStoreListeners]) fn();
}

export function setStoreVal<K extends keyof PakkiDeviceStoreState>(key: K, value: PakkiDeviceStoreState[K]): void {
	setAnyStoreVal(key, value);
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
	for (const fn of [...(storeListeners.get('visibility') ?? [])]) fn();
	if (localOnly !== undefined) {
		for (const fn of [...(storeListeners.get('localOnly') ?? [])]) fn();
	}
	for (const fn of [...anyStoreListeners]) fn();
}

export function subscribeStoreKey(key: string, listener: () => void): () => void {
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
		for (const fn of [...(storeListeners.get('visibility') ?? [])]) fn();
		for (const fn of [...anyStoreListeners]) fn();
	} else if (key === 'localOnly' && typeof value === 'boolean') {
		if (accountId) pakkiStorage.setItem(localOnlyStorageKey(accountId), String(value));
		if (deviceStore.localOnly === value) return;
		deviceStore = { ...deviceStore, localOnly: value };
		for (const fn of [...(storeListeners.get('localOnly') ?? [])]) fn();
		for (const fn of [...anyStoreListeners]) fn();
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
	const [raw, accountState] = await Promise.all([
		readLegacyAccountDeviceFields(accountId),
		idbGet(ACCOUNT_DEVICE_STATE_KEY) as Promise<{
			accountTokens?: Record<string, string>;
			accountInfos?: Record<string, Misskey.entities.MeDetailed>;
		} | undefined>,
	]);
	if (isSigningOut()) return;

	if (accountState && typeof accountState === 'object') {
		deviceStore = {
			...deviceStore,
			accountTokens: accountState.accountTokens ?? deviceStore.accountTokens,
			accountInfos: accountState.accountInfos ?? deviceStore.accountInfos,
		};
	}

	if (!raw) return;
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
			for (const fn of [...(storeListeners.get('visibility') ?? [])]) fn();
		}
		if (patch.localOnly !== undefined) {
			for (const fn of [...(storeListeners.get('localOnly') ?? [])]) fn();
		}
		for (const fn of [...anyStoreListeners]) fn();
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
	persistProfileUpdate();
	reloadPreferencesFromStorage();
	return getPakkiPreferencesProfile();
}

export function resetPakkiPreferencesProfile(): PakkiPreferencesProfile {
	const fresh = createPakkiProfileFromExisting(null);
	cachedProfile = fresh;
	persistProfileUpdate();
	reloadPreferencesFromStorage();
	return getPakkiPreferencesProfile();
}

export function renamePakkiPreferencesProfile(name: string): void {
	if (isSigningOut()) return;
	cachedProfile = {
		...cachedProfile,
		name,
		modifiedAt: Date.now(),
	};
	persistProfileUpdate();
	for (const fn of [...anyPrefListeners]) fn();
}

export async function cloudBackup(): Promise<void> {
	await callAccountRegistry('i/registry/set', {
		scope: ['client', 'preferences', 'backups'],
		key: cachedProfile.name,
		value: getPakkiPreferencesProfile(),
	});
}

export async function listCloudBackups(): Promise<Array<{ name: string }>> {
	const keys = (await callAccountRegistry('i/registry/keys', {
		scope: ['client', 'preferences', 'backups'],
	})) as string[];
	return Array.isArray(keys) ? keys.map((name) => ({ name })) : [];
}

export async function deleteCloudBackup(name: string): Promise<void> {
	await callAccountRegistry('i/registry/remove', {
		scope: ['client', 'preferences', 'backups'],
		key: name,
	});
}

export async function restoreCloudBackup(name: string): Promise<void> {
	const fetched = (await callAccountRegistry('i/registry/get', {
		scope: ['client', 'preferences', 'backups'],
		key: name,
	})) as PakkiPreferencesProfile;
	importPakkiPreferencesProfile(fetched);
	pakkiStorage.setItem('hidePreferencesRestoreSuggestion', 'true');
	setStoreVal('enablePreferencesAutoCloudBackup', true);
	setShouldSuggestRestoreBackup(false);
}

export async function checkRestoreBackupSuggestion(accountCreatedAt?: string | null): Promise<void> {
	if (!getCurrentAccountId() || !accountCreatedAt) return;
	if (new Date(accountCreatedAt).getTime() > Date.now() - 1000 * 60 * 30) {
		pakkiStorage.setItem('hidePreferencesRestoreSuggestion', 'true');
		return;
	}
	if (pakkiStorage.getItem('hidePreferencesRestoreSuggestion') === 'true') return;
	try {
		const backups = await listCloudBackups();
		if (backups.length === 0) {
			pakkiStorage.setItem('hidePreferencesRestoreSuggestion', 'true');
		} else {
			setShouldSuggestRestoreBackup(true);
		}
	} catch (err) {
		console.warn('[pakki] Failed to check cloud backup restore suggestion:', err);
	}
}
