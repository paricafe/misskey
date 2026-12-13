/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type PakkiPrefScope = {
	server?: string | null;
	account?: string | null;
	device?: string | null;
};

export type PakkiPrefMeta = {
	sync?: boolean;
	syncUpdatedAt?: number;
	syncPendingAt?: number;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type PakkiPrefRecord = [scope: PakkiPrefScope, value: any, meta: PakkiPrefMeta];

export type PakkiPreferencesProfile = {
	id: string;
	version: string;
	type: 'main';
	modifiedAt: number;
	name: string;
	independentThemes?: boolean;
	preferences: Record<string, PakkiPrefRecord[]>;
};

export type PakkiLockPolicy = Record<string, (() => unknown) | undefined>;

export type PakkiSettingsSearchItem = {
	id: string;
	parentId?: string;
	path?: string;
	prefKey?: string;
	keywords: string[];
};

function cloneValue<T>(value: T): T {
	if (value == null || typeof value !== 'object') return value;
	try {
		return globalThis.structuredClone(value);
	} catch {
		return JSON.parse(JSON.stringify(value)) as T;
	}
}

function createPrefId(): string {
	if (typeof globalThis.crypto?.randomUUID === 'function') {
		return globalThis.crypto.randomUUID().slice(0, 10);
	}
	return Math.random().toString(36).slice(2, 12);
}

export function isSystemPrefersReducedMotion(): boolean {
	return typeof window !== 'undefined'
		&& typeof window.matchMedia === 'function'
		&& window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function getPreferencesStorageKey(isPakki: boolean): 'preferences:pakki' | 'preferences' {
	return isPakki ? 'preferences:pakki' : 'preferences';
}

export function getPreferencesSyncGroup(isPakki: boolean): 'pakki' | 'default' {
	return isPakki ? 'pakki' : 'default';
}

export function createPakkiLockPolicy(): PakkiLockPolicy {
	return {
		overridedDeviceKind: () => null,
		showAvatarDecorations: () => false,
		alwaysConfirmFollow: () => false,
		showTitlebar: () => false,
		highlightSensitiveMedia: () => false,
		confirmWhenRevealingSensitiveMedia: () => false,
		advancedMfm: () => true,
		enableInfiniteScroll: () => true,
		showFixedPostForm: () => false,
		showFixedPostFormInChannel: () => false,
		collapseRenotes: () => true,
		instanceTicker: () => 'none',
		showNoteActionsOnlyHover: () => false,
		confirmOnReact: () => false,
		loadRawImages: () => false,
		useReactionPickerForContextMenu: () => false,
		showAvailableReactionsFirstInNote: () => false,
		enableQuickAddMfmFunction: () => false,
		notificationPosition: () => 'close',
		animation: () => !isSystemPrefersReducedMotion(),
		squareAvatars: () => true,
		forceShowAds: () => false,
		defaultFollowWithReplies: () => true,
		serverDisconnectedBehavior: () => 'ignore',
		'sound.notUseSound': () => true,
		'sound.masterVolume': () => 0,
		showDetailTimeWhenHover: () => true,
		noteClickToOpen: () => true,
		enableFallbackReactButton: () => true,
		enableMFMCheatsheet: () => false,
		enableUndoClearPostForm: () => false,
		collapseNotesRepliedTo: () => false,
		collapseEverything: () => false,
		emojiAutoSpacing: () => true,
		renderEmojiInPostForm: () => true,
		autoSpacing: () => true,
		defaultLike: () => '❤️',
	};
}

export const PAKKI_LOCKED_KEYS: readonly string[] = Object.freeze(Object.keys(createPakkiLockPolicy()));

const PAKKI_LOCKED_KEY_SET = new Set<string>(PAKKI_LOCKED_KEYS);

export function isPakkiLockedPrefKey(key: string): boolean {
	return PAKKI_LOCKED_KEY_SET.has(key);
}

export function applyPakkiLocksToProfile<T extends { preferences: Record<string, PakkiPrefRecord[]> }>(
	profile: T,
	policy: PakkiLockPolicy = createPakkiLockPolicy(),
): T {
	if (!profile.preferences || typeof profile.preferences !== 'object' || Array.isArray(profile.preferences)) {
		profile.preferences = {};
	}
	for (const key of Object.keys(policy)) {
		const getter = policy[key];
		if (typeof getter !== 'function') continue;
		const lockedValue = cloneValue(getter());
		const existingRecords = profile.preferences[key];
		if (existingRecords == null || existingRecords.length === 0) {
			profile.preferences[key] = [[{}, cloneValue(lockedValue), {}]];
			continue;
		}
		for (const record of existingRecords) {
			record[1] = cloneValue(lockedValue);
			if (record[2]?.sync) {
				delete record[2].sync;
			}
		}
	}
	return profile;
}

function formatPakkiProfileName(existingName: string | null | undefined): string {
	const trimmed = existingName?.trim() ?? '';
	if (trimmed === '') return 'Pakki';
	return trimmed.endsWith('(Pakki)') ? trimmed : `${trimmed} (Pakki)`;
}

export function createPakkiProfileFromExisting(
	existing: PakkiPreferencesProfile | null,
	versionOverride?: string,
): PakkiPreferencesProfile {
	const fallbackVersion = typeof _VERSION_ !== 'undefined' ? _VERSION_ : '0.0.0';
	const resolvedVersion = versionOverride ?? fallbackVersion;
	const cloned: PakkiPreferencesProfile = existing
		? cloneValue(existing)
		: {
			id: createPrefId(),
			version: resolvedVersion,
			type: 'main',
			modifiedAt: Date.now(),
			name: '',
			preferences: {},
		};
	if (!cloned.preferences || typeof cloned.preferences !== 'object' || Array.isArray(cloned.preferences)) {
		cloned.preferences = {};
	}
	cloned.id = createPrefId();
	cloned.version = resolvedVersion;
	cloned.type = 'main';
	cloned.modifiedAt = Date.now();
	cloned.name = formatPakkiProfileName(existing?.name);
	delete cloned.preferences.lightTheme;
	delete cloned.preferences.darkTheme;
	cloned.independentThemes = true;
	return applyPakkiLocksToProfile(cloned);
}

const REMOVED_SETTINGS_PATHS = new Set([
	'/settings/sounds',
	'/settings/statusbar',
	'/settings/deck',
	'/settings/plugin',
]);

const REMOVED_SETTINGS_IDS = new Set([
	'sounds',
	'statusbar',
	'deck',
	'plugin',
]);

function resolveItemPath<T extends PakkiSettingsSearchItem>(item: T, byId: Map<string, T>): string | undefined {
	let path = item.path;
	for (
		let current = item.parentId ? byId.get(item.parentId) : undefined;
		current != null;
		current = current.parentId ? byId.get(current.parentId) : undefined
	) {
		path ??= current.path;
	}
	return path;
}

export function filterSettingsSearchIndexForPakki<T extends PakkiSettingsSearchItem>(items: readonly T[]): T[] {
	const byId = new Map(items.map((item) => [item.id, item]));
	return items.filter((item) => {
		if (item.prefKey === 'useStickyIcons' || (item.prefKey != null && isPakkiLockedPrefKey(item.prefKey))) {
			return false;
		}
		if (REMOVED_SETTINGS_IDS.has(item.id)) {
			return false;
		}
		const effectivePath = resolveItemPath(item, byId);
		if (effectivePath != null && REMOVED_SETTINGS_PATHS.has(effectivePath)) {
			return false;
		}
		return true;
	});
}
