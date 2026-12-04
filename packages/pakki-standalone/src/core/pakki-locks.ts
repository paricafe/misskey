/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { version } from '@@/js/config.js';

export type PakkiPrefScope = {
	server?: string | null;
	account?: string | null;
	device?: string | null;
};

export type PakkiPrefMeta = {
	sync?: boolean;
};

export type PakkiPrefRecord = [scope: PakkiPrefScope, value: unknown, meta: PakkiPrefMeta];

export type PakkiPreferencesProfile = {
	id: string;
	version: string;
	type: 'main';
	modifiedAt: number;
	name: string;
	preferences: Record<string, PakkiPrefRecord[]>;
};

export type PakkiLockPolicy = Record<string, () => unknown>;

export type PakkiSettingsSearchItem = {
	id: string;
	parentId?: string;
	path?: string;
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

export function createPrefId(): string {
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
		pakkiSoundEnabled: () => false,
		pakkiSoundMasterVolume: () => 0,
		pakkiPlugins: () => [],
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

export const PAKKI_LOCKED_KEYS = Object.freeze(Object.keys(createPakkiLockPolicy())) as readonly string[];

const PAKKI_LOCKED_KEY_SET = new Set<string>(PAKKI_LOCKED_KEYS);

export function isPakkiLockedPrefKey(key: string): boolean {
	return PAKKI_LOCKED_KEY_SET.has(key);
}

export function applyPakkiLocksToProfile<T extends PakkiPreferencesProfile>(
	profile: T,
	policy: PakkiLockPolicy = createPakkiLockPolicy(),
): T {
	delete (profile as unknown as Record<string, unknown>).accounts;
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
): PakkiPreferencesProfile {
	const cloned: PakkiPreferencesProfile = existing
		? cloneValue(existing)
		: {
			id: createPrefId(),
			version,
			type: 'main',
			modifiedAt: Date.now(),
			name: '',
			preferences: {},
		};
	delete (cloned as unknown as Record<string, unknown>).accounts;
	if (!cloned.preferences || typeof cloned.preferences !== 'object' || Array.isArray(cloned.preferences)) {
		cloned.preferences = {};
	}
	cloned.id = createPrefId();
	cloned.version = version;
	cloned.type = 'main';
	cloned.modifiedAt = Date.now();
	cloned.name = formatPakkiProfileName(existing?.name);
	return applyPakkiLocksToProfile(cloned);
}

const REMOVED_SETTINGS_PATHS = new Set([
	'/settings/sounds',
	'/settings/statusbar',
	'/settings/deck',
	'/settings/plugin',
	'/settings/plugins',
	'/settings/avatar-decoration',
	'/settings/navbar',
	'/settings/theme/install',
	'/settings/theme/manage',
]);

const REMOVED_EMOJI_PALETTE_SIGNATURES = new Set([
	'emoji,picker,default',
]);

const REMOVED_THEME_SIGNATURES = new Set([
	'light,theme',
	'dark,theme',
	'sync,themes,devices',
]);

const REMOVED_PREF_KEYWORD_SIGNATURES = new Set([
	'device,type,kind,smartphone,tablet,desktop',
	'realtimemode',
	'polling,interval',
	'titlebar,show',
	'avatar,icon,decoration,show',
	'follow,confirm,always',
	'highlight,sensitive,nsfw,image,photo,picture,media,thumbnail',
	'sensitive,nsfw,media,image,photo,picture,attachment,confirm',
	'mfm,enable,show,advanced',
	'auto,load,auto,more,scroll',
	'post,form,timeline',
	'post,form,timeline,channel',
	'renote',
	'hover,show,footer,action',
	'reaction,confirm',
	'image,photo,picture,media,thumbnail,quality,raw,attachment',
	'reaction,picker,contextmenu,open',
	'reaction,order',
	'ticker,information,label,instance,server,host,federation',
	'mfm,enable,show,advanced,picker,form,function,fn',
	'position',
	'stack,axis,direction',
	'animation,motion,reduce',
	'font,size',
	'font,system,native',
	'avatar,icon,square',
	'follow,replies',
	'server,disconnect,reconnect,reload,streaming',
	'ad,show',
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
		const effectivePath = resolveItemPath(item, byId);
		if (effectivePath != null && REMOVED_SETTINGS_PATHS.has(effectivePath)) {
			return false;
		}
		if (effectivePath === '/settings/preferences' && item.parentId != null) {
			if (REMOVED_PREF_KEYWORD_SIGNATURES.has(item.keywords.join(','))) {
				return false;
			}
		}
		if (effectivePath === '/settings/emoji-palette' && item.parentId != null) {
			if (REMOVED_EMOJI_PALETTE_SIGNATURES.has(item.keywords.join(','))) {
				return false;
			}
		}
		if (effectivePath === '/settings/theme' && item.parentId != null) {
			if (REMOVED_THEME_SIGNATURES.has(item.keywords.join(','))) {
				return false;
			}
		}
		return true;
	});
}
