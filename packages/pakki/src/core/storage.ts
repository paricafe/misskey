/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type PakkiStorageKey =
	| 'account'
	| 'accounts'
	| 'v'
	| 'lang'
	| 'darkMode'
	| 'colorScheme'
	| 'fontSize'
	| 'ui'
	| 'ui_temp'
	| 'pakkiBootTheme'
	| 'pakkiRuntime'
	| 'pakkiStandalonePrefs'
	| 'preferences'
	| 'pakkiNavPrimaryIds'
	| 'pakkiMobileDrawerIds'
	| 'pakkiPinnedTimelineSources'
	| 'pakkiTimelineFilters'
	| 'pakkiWideOverride'
	| 'federatedDmLastRead'
	| 'chatMessageDrafts'
	| 'pakkiComposerDraft'
	| 'pakkiRecentReactions';

function resolveStorage(override?: Storage): Storage | null {
	if (override) return override;
	if (typeof window === 'undefined') return null;
	try {
		return window.localStorage;
	} catch {
		return null;
	}
}

export function readString(key: PakkiStorageKey, storageOverride?: Storage): string | null {
	const storage = resolveStorage(storageOverride);
	if (!storage) return null;
	try {
		return storage.getItem(key);
	} catch {
		return null;
	}
}

export function writeString(key: PakkiStorageKey, value: string, storageOverride?: Storage): void {
	const storage = resolveStorage(storageOverride);
	if (!storage) return;
	try {
		storage.setItem(key, value);
	} catch {
	}
}

export function removeKey(key: PakkiStorageKey, storageOverride?: Storage): void {
	const storage = resolveStorage(storageOverride);
	if (!storage) return;
	try {
		storage.removeItem(key);
	} catch {
	}
}

export function readJson<T>(key: PakkiStorageKey, storageOverride?: Storage): T | null {
	const raw = readString(key, storageOverride);
	if (!raw) return null;
	try {
		return JSON.parse(raw) as T;
	} catch {
		return null;
	}
}

export function writeJson(key: PakkiStorageKey, value: unknown, storageOverride?: Storage): void {
	writeString(key, JSON.stringify(value), storageOverride);
}
