/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useSyncExternalStore } from 'react';
import { apiUrl, host, isSafeMode, version } from '@@/js/config.js';
import { BACKGROUND_API_TIMEOUT_MS } from '@@/js/network.js';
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
import { emitGlobalEvent } from '@/runtime/global-events.js';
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
	if (pakkiRaw?.preferences && pakkiRaw.independentThemes) return pakkiRaw;
	const baseRaw = pakkiStorage.getItemAsJson<PakkiPreferencesProfile>('preferences');
	if (pakkiRaw?.preferences) {
		// Legacy profiles copied the active themes along with the theme library.
		for (const key of ['lightTheme', 'darkTheme']) {
			const original = baseRaw?.preferences?.[key];
			const saved = pakkiRaw.preferences[key];
			if (!Array.isArray(original) || !Array.isArray(saved)) continue;
			const inherited = new Set(original.map(record => JSON.stringify(record)));
			for (const record of saved) {
				if (Array.isArray(record) && inherited.has(JSON.stringify(record))) record[1] = null;
			}
		}
		pakkiRaw.independentThemes = true;
		if (!isSigningOut()) pakkiStorage.setItemAsJson('preferences:pakki', pakkiRaw);
		return pakkiRaw;
	}
	const created = createPakkiProfileFromExisting(baseRaw ?? null);
	// The default UI persists false even for untouched haptics. Only seed a new Pakki profile without it.
	delete created.preferences['experimental.enableHapticFeedback'];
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
		? records.find(([s]) => s?.server === host && s?.account === accountId && s?.device == null)
		: undefined;
	if (exact) return exact[1] as T;
	const byServer = records.find(([s]) => s?.server === host && s?.account == null && s?.device == null);
	if (byServer) return byServer[1] as T;
	const globalRec = records.find(([s]) => s?.server == null && s?.account == null && s?.device == null);
	if (globalRec) return globalRec[1] as T;
	return fallback;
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

function notifyPrefListeners(...keys: string[]): void {
	for (const key of keys) {
		const set = prefListeners.get(key);
		if (set) {
			for (const fn of [...set]) fn();
		}
		notifyPrefMetaListeners(key);
	}
	for (const fn of [...anyPrefListeners]) fn();
}

function visibilityStorageKey(accountId: string | null): `miux:${string}` {
	return accountId ? `miux:pakki:visibility:${accountId}` : 'miux:pakki:visibility';
}

function localOnlyStorageKey(accountId: string | null): `miux:${string}` {
	return accountId ? `miux:pakki:localOnly:${accountId}` : 'miux:pakki:localOnly';
}

let layoutAccountId = getCurrentAccountId();

function timelineStorageKey(): `miux:${string}` {
	return layoutAccountId ? `miux:pakki:tl:${layoutAccountId}` : 'miux:pakki:guestTl';
}

function readTimelineState(): PakkiTimelineState {
	const saved = pakkiStorage.getItemAsJson<Partial<PakkiTimelineState>>(timelineStorageKey());
	const stored = saved ?? pakkiStorage.getItemAsJson<Partial<PakkiTimelineState>>('miux:pakki:tl');
	let src = typeof stored?.src === 'string' ? stored.src : 'home';
	let userList = saved?.userList ?? null;
	// The legacy record has no owner. Recover private sources only from this account's pins.
	if (!saved && src !== 'home' && src !== 'local' && src !== 'global') {
		if (!layoutAccountId || layoutAccountId !== getCurrentAccountId()) {
			src = 'home';
		} else if (src.startsWith('list:')) {
			userList = getPref('pinnedUserLists').find(list => `list:${list.id}` === src) ?? null;
			if (!userList) src = 'home';
		} else if (src.startsWith('antenna:')) {
			if (!getPref('pinnedAntennas').some(antenna => `antenna:${antenna.id}` === src)) src = 'home';
		} else if (src.startsWith('channel:')) {
			if (!getPref('pinnedChannels').some(channel => `channel:${channel.id}` === src)) src = 'home';
		} else {
			src = 'home';
		}
	}
	return {
		src,
		userList,
		filter: {
			withReplies: stored?.filter?.withReplies ?? true,
			withRenotes: stored?.filter?.withRenotes ?? true,
			withSensitive: stored?.filter?.withSensitive ?? true,
			onlyFiles: stored?.filter?.onlyFiles ?? false,
		},
	};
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
		mutedAds: [],
		additionalUnicodeEmojiIndexes: {},
		accountTokens: {},
		accountInfos: {},
		tl: readTimelineState(),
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
const locallyModifiedGlobalDeviceFields = new Set<'accountTokens' | 'accountInfos'>();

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

const navKeys = ['pakkiNavPrimaryIds', 'pakkiMobileDrawerIds', 'pakkiNavMoreIds'] as const;

export type PakkiNavLayout = {
	primary: string[] | null;
	drawer: string[] | null;
	more?: string[] | null;
};

function isNavPreference(key: string) {
	return key === 'pakkiNavPrimaryIds' || key === 'pakkiMobileDrawerIds' || key === 'pakkiNavMoreIds';
}

// Older versions shared these two preferences. Claim the device layout once, never for a guest.
function migrateLegacyNavPreferences(): void {
	if (isSigningOut() || !layoutAccountId || layoutAccountId !== getCurrentAccountId()) return;
	const updated = { ...cachedProfile.preferences };
	let changed = false;
	for (const key of navKeys) {
		const records = updated[key];
		if (!Array.isArray(records)) continue;
		const legacy = records.filter(([s]) => s?.account == null && s?.device == null && (s?.server == null || s.server === host));
		if (!legacy.length) continue;
		const entry = legacy.find(([s]) => s?.server === host) ?? legacy[0];
		const scoped = records.filter(record => !legacy.includes(record));
		if (Array.isArray(entry[1]) && !scoped.some(([s]) => s?.server === host && s.account === layoutAccountId)) {
			scoped.push([{ server: host, account: layoutAccountId }, entry[1], entry[2] ?? {}]);
		}
		updated[key] = scoped;
		changed = true;
	}
	if (!changed) return;
	cachedProfile = { ...cachedProfile, version, modifiedAt: Date.now(), preferences: updated };
	persistProfileUpdate();
}

migrateLegacyNavPreferences();

export function reloadPreferencesFromStorage(): void {
	remoteSyncedDeviceFields.clear();
	locallyModifiedGlobalDeviceFields.clear();
	cachedProfile = readProfile();
	migrateLegacyNavPreferences();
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
	const records = cachedProfile.preferences[key];
	const accountId = layoutAccountId;
	if (key === 'pinnedUserLists' || key === 'pinnedAntennas' || key === 'pinnedChannels' || isNavPreference(key)) {
		// Never use another account's first record as the seed for layout sync.
		const own = layoutAccountId && Array.isArray(records) && records.find(([scope]) => scope?.server === host && scope?.account === layoutAccountId);
		return own && Array.isArray(own[1]) ? own[1] as T : getDefaultAnyPref<T>(key);
	}
	return resolveRecordValue(records, accountId, getDefaultAnyPref<T>(key));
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
		if (deviceStore.customCss !== value) {
			deviceStore = { ...deviceStore, customCss: value };
			const set = storeListeners.get('customCss');
			if (set) {
				for (const fn of [...set]) fn();
			}
			for (const fn of [...anyStoreListeners]) fn();
		}
	}
}

function updatePrefRecords(key: string, value: unknown, accountId: string | null) {
	const existing = cachedProfile.preferences[key] ?? [];
	const isAccountDep = key === 'pinnedUserLists' || key === 'pinnedAntennas' || key === 'pinnedChannels' || isNavPreference(key)
		|| key === 'uploadFolder' || key === 'watermarkPresets' || key === 'defaultWatermarkPresetId' || key === 'imageFramePresets';
	const hasAccountOverride = Boolean(
		accountId && existing.some(([s]) => s?.server === host && s?.account === accountId && (s?.device ?? null) === null),
	);
	const hasServerScope = !hasAccountOverride && existing.some(
		([s]) => s?.server === host && s?.account == null && (s?.device ?? null) === null,
	);
	const targetScope: { server?: string; account?: string } = (isAccountDep || hasAccountOverride) && accountId
		? { server: host, account: accountId }
		: (hasServerScope ? { server: host } : {});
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
	return nextRecords;
}

// BroadcastChannel can lag a write from another tab, including one in the same millisecond.
export function refreshPreferencesBeforeWrite(): void {
	const latest = pakkiStorage.getItemAsJson<PakkiPreferencesProfile>('preferences:pakki');
	if (latest?.preferences && latest.modifiedAt >= cachedProfile.modifiedAt) cachedProfile = latest;
}

export function commitPakkiNavLayout({ primary, drawer, more = null }: PakkiNavLayout): boolean {
	if (isSigningOut() || !layoutAccountId || layoutAccountId !== getCurrentAccountId()) return false;
	refreshPreferencesBeforeWrite();
	cachedProfile = {
		...cachedProfile,
		version,
		modifiedAt: Date.now(),
		preferences: {
			...cachedProfile.preferences,
			pakkiNavPrimaryIds: updatePrefRecords('pakkiNavPrimaryIds', primary, layoutAccountId),
			pakkiMobileDrawerIds: updatePrefRecords('pakkiMobileDrawerIds', drawer, layoutAccountId),
			pakkiNavMoreIds: updatePrefRecords('pakkiNavMoreIds', more, layoutAccountId),
		},
	};
	persistProfileUpdate();
	notifyPrefListeners(...navKeys);
	return true;
}

export function commitAnyPref(key: string, value: unknown): void {
	if (isSigningOut() || isPakkiLockedPrefKey(key)) return;
	const accountId = getCurrentAccountId();
	const isTimelinePin = key === 'pinnedUserLists' || key === 'pinnedAntennas' || key === 'pinnedChannels';
	if (accountId !== layoutAccountId || (!accountId && (isTimelinePin || isNavPreference(key)))) return;
	refreshPreferencesBeforeWrite();
	const nextRecords = updatePrefRecords(key, value, accountId);
	const synced = getSyncedPreference(key);
	if (synced) {
		const idx = nextRecords.findIndex(([scope]) => scope === synced[0]);
		const meta = synced[2];
		const syncPendingAt = Math.max(Date.now(), (meta.syncPendingAt ?? meta.syncUpdatedAt ?? 0) + 1);
		nextRecords[idx] = [synced[0], value, { ...meta, syncPendingAt }];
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
	if (synced) emitGlobalEvent('preferenceSyncEdited');
	if (isTimelinePin) emitGlobalEvent('timelineLayoutEdited');
}

export function commitPref<K extends keyof PakkiPrefMap>(key: K, value: PakkiPrefMap[K]): void {
	commitAnyPref(key, value);
}

export function resetAnyPref(key: string): void {
	commitAnyPref(key, getDefaultAnyPref(key));
}

function accountRecord(key: string, accountId: string | null): PakkiPrefRecord | undefined {
	const records = cachedProfile.preferences[key];
	if (!accountId || !Array.isArray(records)) return undefined;
	return records.find(([s]) => s?.server === host && s.account === accountId && s.device == null);
}

export function getSyncedPreference(key: string): PakkiPrefRecord | undefined {
	const record = accountRecord(key, layoutAccountId);
	return record?.[2]?.sync && record[2].syncUpdatedAt != null ? record : undefined;
}

export function getPrefMeta(key: string): { isAccountOverrided: boolean; isSyncEnabled: boolean } {
	if (isPakkiLockedPrefKey(key)) {
		return { isAccountOverrided: false, isSyncEnabled: false };
	}
	return {
		isAccountOverrided: Boolean(accountRecord(key, layoutAccountId)),
		isSyncEnabled: Boolean(getSyncedPreference(key)),
	};
}

// A synced value belongs to this account. Never write it into another account's fallback.
export function applySyncedPreference(key: string, accountId: string, value: unknown, updatedAt: number | null, pendingAt?: number, expectedPendingAt?: number): void {
	if (isSigningOut() || accountId !== layoutAccountId || accountId !== getCurrentAccountId() || isPakkiLockedPrefKey(key)) return;
	refreshPreferencesBeforeWrite();
	const records = [...(cachedProfile.preferences[key] ?? [])];
	const previous = accountRecord(key, accountId);
	const prevPendingAt = previous?.[2]?.syncPendingAt ?? 0;
	if (updatedAt != null && prevPendingAt > updatedAt && (expectedPendingAt == null || prevPendingAt !== expectedPendingAt)) {
		emitGlobalEvent('preferenceSyncEdited');
		return;
	}
	if (updatedAt === null && previous) value = previous[1];
	const meta = updatedAt == null ? {} : { sync: true, syncUpdatedAt: updatedAt, syncPendingAt: pendingAt };
	const next: PakkiPrefRecord = [{ server: host, account: accountId }, value, meta];
	if (previous) records[records.indexOf(previous)] = next;
	else records.push(next);
	cachedProfile = {
		...cachedProfile,
		modifiedAt: Date.now(),
		preferences: { ...cachedProfile.preferences, [key]: records },
	};
	persistProfileUpdate();
	notifyPrefListeners(key);
}

export function setAccountOverride(key: string, enabled: boolean): void {
	const accountId = getCurrentAccountId();
	if (!accountId || accountId !== layoutAccountId || isSigningOut() || isPakkiLockedPrefKey(key)) return;
	refreshPreferencesBeforeWrite();
	if (getSyncedPreference(key)) return;
	const records = [...(cachedProfile.preferences[key] ?? [])];
	const idx = records.findIndex(([s]) => s?.server === host && s?.account === accountId && s.device == null);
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

async function callAccountRegistry(
	endpoint: string,
	body: Record<string, unknown>,
	options?: { background?: boolean; signal?: AbortSignal },
): Promise<unknown> {
	const acc = pakkiStorage.getItemAsJson<{ id: string; token?: string }>('account');
	if (!acc?.token || acc.id !== layoutAccountId || isSigningOut()) throw new Error('Not signed in');
	const controller = options?.background ? new window.AbortController() : null;
	const onExternalAbort = () => controller?.abort(options?.signal?.reason);
	if (controller && options?.signal) {
		if (options.signal.aborted) {
			controller.abort(options.signal.reason);
		} else {
			options.signal.addEventListener('abort', onExternalAbort, { once: true });
		}
	}
	const timeoutId = controller
		? window.setTimeout(() => controller.abort(new Error('Request timed out')), BACKGROUND_API_TIMEOUT_MS)
		: null;
	try {
		const res = await window.fetch(`${apiUrl}/${endpoint}`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ ...body, i: acc.token }),
			signal: controller?.signal ?? options?.signal,
			...(options?.background ? { priority: 'low' as const } : {}),
		});
		if (res.status === 204) return undefined;
		if (!res.ok) {
			const errJson = await res.json().catch(() => null);
			throw new Error(errJson?.error?.message ?? `HTTP ${res.status}`);
		}
		return await res.json();
	} finally {
		if (timeoutId !== null) window.clearTimeout(timeoutId);
		if (controller && options?.signal) {
			options.signal.removeEventListener('abort', onExternalAbort);
		}
	}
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

export function switchLayoutAccount(accountId: string | null): void {
	if (accountId === layoutAccountId) return;
	layoutAccountId = accountId;
	migrateLegacyNavPreferences();
	deviceStore = { ...deviceStore, tl: readTimelineState() };
	for (const key of new Set([...prefListeners.keys(), ...prefMetaListeners.keys()])) {
		for (const fn of [...(prefListeners.get(key) ?? [])]) fn();
		notifyPrefMetaListeners(key);
	}
	for (const fn of [...(storeListeners.get('tl') ?? [])]) fn();
	for (const fn of [...anyStoreListeners]) fn();
}

export function setAnyStoreVal(key: string, value: unknown): void {
	if (isSigningOut() || key === 'realtimeMode') return;
	deviceStore = {
		...deviceStore,
		[key]: value,
	};
	if (key === 'tl') {
		pakkiStorage.setItemAsJson(timelineStorageKey(), value);
	} else if (key === 'visibility') {
		const accountId = getCurrentAccountId();
		if (accountId) remoteSyncedDeviceFields.add(`${accountId}:visibility`);
		pakkiStorage.setItem(visibilityStorageKey(accountId), String(value));
		if (accountId) void queueLegacyAccountDevicePatch(accountId, { visibility: value as PakkiNoteVisibility });
	} else if (key === 'localOnly') {
		const accountId = getCurrentAccountId();
		if (accountId) remoteSyncedDeviceFields.add(`${accountId}:localOnly`);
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
		locallyModifiedGlobalDeviceFields.add(key);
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
		remoteSyncedDeviceFields.add(`${accountId}:visibility`);
		if (localOnly !== undefined) {
			remoteSyncedDeviceFields.add(`${accountId}:localOnly`);
		}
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
	if (accountIdOverride === undefined && getCurrentAccountId() !== accountId) return;

	const changedKeys = new Set<string>();
	const patch: Partial<PakkiDeviceStoreState> = {};

	if (accountState && typeof accountState === 'object') {
		if (
			!locallyModifiedGlobalDeviceFields.has('accountTokens')
			&& accountState.accountTokens !== undefined
			&& accountState.accountTokens !== deviceStore.accountTokens
		) {
			patch.accountTokens = accountState.accountTokens;
			changedKeys.add('accountTokens');
		}
		if (
			!locallyModifiedGlobalDeviceFields.has('accountInfos')
			&& accountState.accountInfos !== undefined
			&& accountState.accountInfos !== deviceStore.accountInfos
		) {
			patch.accountInfos = accountState.accountInfos;
			changedKeys.add('accountInfos');
		}
	}

	if (raw) {
		const visKey = visibilityStorageKey(accountId);
		const locKey = localOnlyStorageKey(accountId);
		if (!remoteSyncedDeviceFields.has(`${accountId}:visibility`) && isValidVisibility(raw.visibility)) {
			pakkiStorage.setItem(visKey, raw.visibility);
			if (deviceStore.visibility !== raw.visibility) {
				patch.visibility = raw.visibility;
				changedKeys.add('visibility');
			}
		}
		if (!remoteSyncedDeviceFields.has(`${accountId}:localOnly`) && typeof raw.localOnly === 'boolean') {
			pakkiStorage.setItem(locKey, String(raw.localOnly));
			if (deviceStore.localOnly !== raw.localOnly) {
				patch.localOnly = raw.localOnly;
				changedKeys.add('localOnly');
			}
		}
	}

	if (changedKeys.size > 0) {
		deviceStore = { ...deviceStore, ...patch };
		for (const key of changedKeys) {
			for (const fn of [...(storeListeners.get(key) ?? [])]) fn();
		}
		for (const fn of [...anyStoreListeners]) fn();
	}
}

function stripLocalSyncState(profile: PakkiPreferencesProfile): void {
	for (const records of Object.values(profile.preferences)) {
		if (!Array.isArray(records)) continue;
		for (const record of records) {
			if (!record?.[2]) continue;
			delete record[2].syncPendingAt;
			delete record[2].syncUpdatedAt;
		}
	}
}

export function getPakkiPreferencesProfile(): PakkiPreferencesProfile {
	let cloned: PakkiPreferencesProfile;
	try {
		cloned = globalThis.structuredClone(cachedProfile);
	} catch {
		cloned = JSON.parse(JSON.stringify(cachedProfile)) as PakkiPreferencesProfile;
	}
	if (cloned.preferences && typeof cloned.preferences === 'object') {
		delete (cloned.preferences as Record<string, unknown>).accounts;
		stripLocalSyncState(cloned);
	}
	delete (cloned as unknown as Record<string, unknown>).accounts;
	return cloned;
}

export function importPakkiPreferencesProfile(incoming: PakkiPreferencesProfile, preserveOtherAccounts = false): PakkiPreferencesProfile {
	const normalized: PakkiPreferencesProfile = applyPakkiLocksToProfile({
		id: typeof incoming.id === 'string' && incoming.id ? incoming.id : cachedProfile.id,
		version: typeof incoming.version === 'string' && incoming.version ? incoming.version : version,
		type: 'main',
		modifiedAt: Date.now(),
		name: typeof incoming.name === 'string' ? incoming.name : cachedProfile.name,
		independentThemes: true,
		preferences: incoming.preferences && typeof incoming.preferences === 'object' ? structuredClone(incoming.preferences) : {},
	});
	stripLocalSyncState(normalized);
	if (preserveOtherAccounts) {
		for (const [key, records] of Object.entries(cachedProfile.preferences)) {
			const others = records.filter(record => !belongsToBackup(record));
			if (others.length) normalized.preferences[key] = [...(normalized.preferences[key] ?? []), ...others];
		}
	}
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
	if (isSigningOut() || layoutAccountId !== getCurrentAccountId()) return;
	refreshPreferencesBeforeWrite();
	cachedProfile = {
		...cachedProfile,
		name,
		modifiedAt: Date.now(),
	};
	persistProfileUpdate();
	for (const fn of [...anyPrefListeners]) fn();
}

function belongsToBackup([scope]: PakkiPrefRecord): boolean {
	return (scope?.server == null || scope.server === host) && (scope?.account == null || scope.account === layoutAccountId);
}

function filterCloudProfile(profile: PakkiPreferencesProfile): void {
	for (const [key, records] of Object.entries(profile.preferences)) {
		const selected = Array.isArray(records) && records.filter(belongsToBackup);
		if (selected && selected.length > 0) profile.preferences[key] = selected;
		else delete profile.preferences[key];
	}
}

export async function cloudBackup(): Promise<void> {
	refreshPreferencesBeforeWrite();
	const profile = getPakkiPreferencesProfile();
	filterCloudProfile(profile);
	await callAccountRegistry('i/registry/set', {
		scope: ['client', 'preferences', 'backups'],
		key: profile.name || 'Pakki Default',
		value: profile,
	});
}

export async function listCloudBackups(options?: { background?: boolean; signal?: AbortSignal }): Promise<Array<{ name: string }>> {
	const keys = (await callAccountRegistry('i/registry/keys', {
		scope: ['client', 'preferences', 'backups'],
	}, options)) as string[];
	return Array.isArray(keys) ? keys.map((name) => ({ name })) : [];
}

export async function deleteCloudBackup(name: string): Promise<void> {
	await callAccountRegistry('i/registry/remove', {
		scope: ['client', 'preferences', 'backups'],
		key: name,
	});
}

export async function restoreCloudBackup(name: string): Promise<void> {
	const accountId = layoutAccountId;
	const fetched = (await callAccountRegistry('i/registry/get', {
		scope: ['client', 'preferences', 'backups'],
		key: name,
	})) as PakkiPreferencesProfile;
	if (!accountId || accountId !== layoutAccountId || accountId !== getCurrentAccountId()) throw new Error('Account changed');
	filterCloudProfile(fetched);
	refreshPreferencesBeforeWrite();
	importPakkiPreferencesProfile(fetched, true);
	pakkiStorage.setItem('hidePreferencesRestoreSuggestion', 'true');
	setStoreVal('enablePreferencesAutoCloudBackup', true);
	setShouldSuggestRestoreBackup(false);
}

export async function checkRestoreBackupSuggestion(
	accountCreatedAt?: string | null,
	options?: { background?: boolean; signal?: AbortSignal },
): Promise<void> {
	const expectedId = getCurrentAccountId();
	if (!expectedId || !accountCreatedAt) return;
	if (new Date(accountCreatedAt).getTime() > Date.now() - 1000 * 60 * 30) {
		pakkiStorage.setItem('hidePreferencesRestoreSuggestion', 'true');
		return;
	}
	if (pakkiStorage.getItem('hidePreferencesRestoreSuggestion') === 'true') return;
	try {
		const backups = await listCloudBackups(options);
		if (getCurrentAccountId() !== expectedId || options?.signal?.aborted) return;
		if (backups.length === 0) {
			pakkiStorage.setItem('hidePreferencesRestoreSuggestion', 'true');
		} else {
			setShouldSuggestRestoreBackup(true);
		}
	} catch (err) {
		if (!options?.signal?.aborted) {
			console.warn('[pakki] Failed to check cloud backup restore suggestion:', err);
		}
	}
}
