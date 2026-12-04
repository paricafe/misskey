/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useSyncExternalStore } from 'react';
import type * as Misskey from 'misskey-js';
import { host, version } from '@@/js/config.js';
import { idbGet, idbSet } from '@/core/idb.js';
import {
	applyPakkiLocksToProfile,
	createPakkiLockPolicy,
	createPakkiProfileFromExisting,
	isPakkiLockedPrefKey,
	type PakkiPreferencesProfile,
	type PakkiPrefRecord,
} from '@/core/pakki-locks.js';
import { pakkiStorage } from '@/core/storage.js';
import type {
	PakkiContrastLevel,
	PakkiFontPreset,
	PakkiNoteVisibility,
	PakkiReactionAcceptance,
	PakkiTimelineFilter,
	PakkiTimelineSrc,
} from '@/core/types.js';

export type PakkiPrefMap = {
	accounts: [host: string, user: { id: string; username: string }][];
	pinnedUserLists: Misskey.entities.UserList[];
	pinnedAntennas: Misskey.entities.Antenna[];
	uploadFolder: string | null;
	emojiPalettes: { id: string; name: string; emojis: string[] }[];
	emojiPaletteForReaction: string | null;
	emojiPaletteForMain: string | null;
	syncDeviceDarkMode: boolean;
	defaultNoteVisibility: PakkiNoteVisibility;
	defaultNoteLocalOnly: boolean;
	keepCw: boolean;
	rememberNoteVisibility: boolean;
	pakkiNavPrimaryIds: string[] | null;
	pakkiMobileDrawerIds: string[] | null;
	pakkiFont: PakkiFontPreset;
	pakkiContrast: PakkiContrastLevel;
	nsfw: 'respect' | 'force' | 'ignore';
	animation: boolean;
	animatedMfm: boolean;
	showReactionsCount: boolean;
	imageNewTab: boolean;
	disableShowingAnimatedImages: boolean;
	emojiStyle: 'native' | 'fluentEmoji' | 'twemoji';
	useBlurEffectForModal: boolean;
	enableHighQualityImagePlaceholders: boolean;
	showClipButtonInNoteFooter: boolean;
	reactionsDisplaySize: 'small' | 'medium' | 'large';
	limitWidthOfReaction: boolean;
	mediaListWithOneImageAppearance: 'expand' | '16_9' | '1_1' | '2_3';
	showMediaListByGridInWideArea: boolean;
	useGroupedNotifications: boolean;
	enablePullToRefresh: boolean;
	useNativeUiForVideoAudioPlayer: boolean;
	keepOriginalFilename: boolean;
	contextMenu: 'app' | 'appWithShift' | 'native';
	skipNoteRender: boolean;
	showSoftWordMutedWord: boolean;
	makeEveryTextElementsSelectable: boolean;
	showNavbarSubButtons: boolean;
	mutingEmojis: string[];
	defaultLike: string;
	enableTranslateButton: boolean;
	alwaysCollapseRenotes: boolean;
	disableReactionsViewer: boolean;
	emojiAutoSpacing: boolean;
	renderEmojiInPostForm: boolean;
	'chat.showSenderName': boolean;
	'chat.sendOnEnter': boolean;
	dataSaver: {
		media: boolean;
		avatar: boolean;
		urlPreviewThumbnail: boolean;
		disableUrlPreview: boolean;
		code?: boolean;
	};
	advancedMfm: boolean;
	useStickyIcons: boolean;
	noteClickToOpen: boolean;
	collapseNotesRepliedTo: boolean;
	collapseEverything: boolean;
	collapseRenotes: boolean;
	showDetailTimeWhenHover: boolean;
	loadRawImages: boolean;
	highlightSensitiveMedia: boolean;
	confirmOnReact: boolean;
	showAvailableReactionsFirstInNote: boolean;
	expandUrlPreviewAutomatically: boolean;
	enableInfiniteScroll: boolean;
};

export type PakkiTimelineState = {
	src: PakkiTimelineSrc;
	userList: Misskey.entities.UserList | null;
	filter: PakkiTimelineFilter;
};

export type PakkiDeviceStoreState = {
	darkMode: boolean;
	tl: PakkiTimelineState;
	visibility: PakkiNoteVisibility;
	localOnly: boolean;
	reactionAcceptance: PakkiReactionAcceptance;
	recentlyUsedEmojis: string[];
	recentlyUsedUsers: string[];
	mutedAds: string[];
	postFormWithHashtags: boolean;
	postFormHashtags: string;
	keepScreenOn: boolean;
	realtimeMode: boolean;
	showStoragePersistenceSuggestion: boolean;
	enablePreferencesAutoCloudBackup: boolean;
	showPreferencesAutoCloudBackupSuggestion: boolean;
};

const DEFAULT_PREFS: PakkiPrefMap = {
	accounts: [],
	pinnedUserLists: [],
	pinnedAntennas: [],
	uploadFolder: null,
	emojiPalettes: [],
	emojiPaletteForReaction: null,
	emojiPaletteForMain: null,
	syncDeviceDarkMode: true,
	defaultNoteVisibility: 'public',
	defaultNoteLocalOnly: false,
	keepCw: true,
	rememberNoteVisibility: false,
	pakkiNavPrimaryIds: null,
	pakkiMobileDrawerIds: null,
	pakkiFont: 'serif',
	pakkiContrast: 'medium',
	nsfw: 'respect',
	animation: true,
	animatedMfm: true,
	showReactionsCount: true,
	imageNewTab: false,
	disableShowingAnimatedImages: false,
	emojiStyle: 'twemoji',
	useBlurEffectForModal: true,
	enableHighQualityImagePlaceholders: true,
	showClipButtonInNoteFooter: false,
	reactionsDisplaySize: 'medium',
	limitWidthOfReaction: true,
	mediaListWithOneImageAppearance: 'expand',
	showMediaListByGridInWideArea: false,
	useGroupedNotifications: true,
	enablePullToRefresh: true,
	useNativeUiForVideoAudioPlayer: false,
	keepOriginalFilename: true,
	contextMenu: 'app',
	skipNoteRender: false,
	showSoftWordMutedWord: false,
	makeEveryTextElementsSelectable: true,
	showNavbarSubButtons: true,
	mutingEmojis: [],
	defaultLike: '❤️',
	enableTranslateButton: false,
	alwaysCollapseRenotes: false,
	disableReactionsViewer: false,
	emojiAutoSpacing: true,
	renderEmojiInPostForm: true,
	'chat.showSenderName': false,
	'chat.sendOnEnter': false,
	dataSaver: {
		media: false,
		avatar: false,
		urlPreviewThumbnail: false,
		disableUrlPreview: false,
		code: false,
	},
	advancedMfm: true,
	useStickyIcons: true,
	noteClickToOpen: true,
	collapseNotesRepliedTo: false,
	collapseEverything: false,
	collapseRenotes: true,
	showDetailTimeWhenHover: true,
	loadRawImages: false,
	highlightSensitiveMedia: false,
	confirmOnReact: false,
	showAvailableReactionsFirstInNote: false,
	expandUrlPreviewAutomatically: false,
	enableInfiniteScroll: true,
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
	return createPakkiProfileFromExisting(baseRaw);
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
		mutedAds: [],
		postFormWithHashtags: false,
		postFormHashtags: '',
		keepScreenOn: false,
		realtimeMode: true,
		showStoragePersistenceSuggestion: pakkiStorage.getItem('miux:pakki:hideStoragePersist' as never) !== 'true',
		enablePreferencesAutoCloudBackup: false,
		showPreferencesAutoCloudBackupSuggestion: pakkiStorage.getItem('miux:pakki:hideAutoBackup' as never) !== 'true',
	};
}

let deviceStore: PakkiDeviceStoreState = readDeviceStoreInitial();
const storeListeners = new Map<keyof PakkiDeviceStoreState, Set<() => void>>();
const anyStoreListeners = new Set<() => void>();

export function reloadPreferencesFromStorage(): void {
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
	if (isPakkiLockedPrefKey(key)) return;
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
	deviceStore = {
		...deviceStore,
		[key]: value,
	};
	if (key === 'tl') {
		pakkiStorage.setItemAsJson('miux:pakki:tl', value);
	} else if (key === 'visibility') {
		const accountId = getCurrentAccountId();
		pakkiStorage.setItem(visibilityStorageKey(accountId), String(value));
		if (accountId) void persistLegacyAccountDeviceField(accountId, 'visibility', value);
	} else if (key === 'localOnly') {
		const accountId = getCurrentAccountId();
		pakkiStorage.setItem(localOnlyStorageKey(accountId), String(Boolean(value)));
		if (accountId) void persistLegacyAccountDeviceField(accountId, 'localOnly', Boolean(value));
	} else if (key === 'recentlyUsedEmojis') {
		pakkiStorage.setItemAsJson('miux:pakki:recentEmojis', value);
	} else if (key === 'darkMode') {
		const isDark = Boolean(value);
		pakkiStorage.setItem('darkMode' as never, isDark ? 'true' : 'false');
		pakkiStorage.setItem('colorScheme', isDark ? 'dark' : 'light');
	}
	const set = storeListeners.get(key);
	if (set) {
		for (const fn of set) fn();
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

export async function persistLegacyAccountDeviceField(
	accountId: string,
	key: 'visibility' | 'localOnly',
	value: unknown,
): Promise<void> {
	const idbKey = `pizzax::base::${accountId}`;
	const prev = (await idbGet(idbKey)) as Record<string, unknown> | undefined;
	await idbSet(idbKey, { ...(prev && typeof prev === 'object' ? prev : {}), [key]: value });
}

export async function hydrateLegacyAccountDeviceStore(accountIdOverride?: string | null): Promise<void> {
	const accountId = accountIdOverride === undefined ? getCurrentAccountId() : accountIdOverride;
	if (!accountId) return;
	const visKey = visibilityStorageKey(accountId);
	const locKey = localOnlyStorageKey(accountId);
	const hasVis = pakkiStorage.getItem(visKey) != null;
	const hasLoc = pakkiStorage.getItem(locKey) != null;
	if (hasVis && hasLoc) return;

	const raw = (await idbGet(`pizzax::base::${accountId}`)) as { visibility?: unknown; localOnly?: unknown } | undefined;
	if (!raw || typeof raw !== 'object') return;

	let changed = false;
	const patch: Partial<PakkiDeviceStoreState> = {};
	if (!hasVis && isValidVisibility(raw.visibility)) {
		pakkiStorage.setItem(visKey, raw.visibility);
		patch.visibility = raw.visibility;
		changed = true;
	}
	if (!hasLoc && typeof raw.localOnly === 'boolean') {
		pakkiStorage.setItem(locKey, String(raw.localOnly));
		patch.localOnly = raw.localOnly;
		changed = true;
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
