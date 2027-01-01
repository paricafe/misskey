/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type Keys = (
	'v' |
	'lastVersion' |
	'instance' |
	'instanceCachedAt' |
	'instanceHtmlGeneratedAt' |
	'instanceApiFetchedAt' |
	'account' |
	'latestDonationInfoShownAt' |
	'neverShowDonationInfo' |
	'neverShowLocalOnlyInfo' |
	'modifiedVersionMustProminentlyOfferInAgplV3Section13Read' |
	'lastUsed' |
	'lang' |
	'drafts' |
	'hashtags' |
	'darkMode' |
	'colorScheme' |
	'useSystemFont' |
	'defaultFontFace' |
	'fontSize' |
	'ui' |
	'ui_temp' |
	'bootloaderLocales' |
	'theme' |
	'themeId' |
	'themeCachedVersion' |
	'pakkiBootTheme' |
	'customCss' |
	'chatMessageDrafts' |
	`chatMessageDrafts:${string}` |
	'scratchpad' |
	'debug' |
	'preferences' |
	`antennaHighlight:${string}` |
	'latestPreferencesUpdate' |
	'hidePreferencesRestoreSuggestion' |
	'isSafeMode' |
	`miux:${string}` |
	`ui:folder:${string}` |
	`themes:${string}` |
	`aiscript:${string}` |
	'lastEmojisFetchedAt' |
	'emojis' |
	`channelLastReadedAt:${string}` |
	`federatedDmLastRead:${string}` |
	`federatedDmReadAllAt:${string}` |
	`federatedDmUnreadOverrides:${string}` |
	`federatedDmActiveReadAll:${string}` |
	`idbfallback::${string}`
);

export function isStorageQuotaError(err: unknown): boolean {
	if (typeof err !== 'object' || err === null) return false;
	const rec = err as { name?: unknown; code?: unknown; message?: unknown };
	if (rec.name === 'QuotaExceededError' || rec.name === 'NS_ERROR_DOM_QUOTA_REACHED') return true;
	if (rec.code === 22 || rec.code === 1014) return true;
	return typeof rec.message === 'string' && /quota/i.test(rec.message);
}

function isExpendableLocalStorageKey(k: string): boolean {
	return k === 'emojis'
		|| k === 'bootloaderLocales'
		|| k.startsWith('mk_widget_')
		|| k === 'idbfallback::emojis'
		|| k.startsWith('idbfallback::pizzax::base::cache::');
}

export function evictExpendableLocalStorageCaches(preserveKey?: string): boolean {
	let evicted = false;
	try {
		const storage = window.localStorage;
		const expendableKeys = new Set<string>();
		for (const fixedKey of ['emojis', 'bootloaderLocales', 'idbfallback::emojis']) {
			if (fixedKey !== preserveKey && storage.getItem(fixedKey) !== null) {
				expendableKeys.add(fixedKey);
			}
		}
		if (typeof storage.length === 'number' && typeof storage.key === 'function') {
			for (let i = 0; i < storage.length; i++) {
				const k = storage.key(i);
				if (k && k !== preserveKey && isExpendableLocalStorageKey(k)) {
					expendableKeys.add(k);
				}
			}
		}
		for (const k of Object.keys(storage)) {
			if (k !== preserveKey && isExpendableLocalStorageKey(k)) {
				expendableKeys.add(k);
			}
		}
		for (const k of expendableKeys) {
			storage.removeItem(k);
			evicted = true;
		}
	} catch {
	}
	return evicted;
}

export const miLocalStorage = {
	getItem: (key: Keys): string | null => {
		return window.localStorage.getItem(key);
	},
	setItem: (key: Keys, value: string): void => {
		try {
			window.localStorage.setItem(key, value);
		} catch (err) {
			if (isStorageQuotaError(err) && evictExpendableLocalStorageCaches(key)) {
				window.localStorage.setItem(key, value);
				return;
			}
			throw err;
		}
	},
	trySetItem: (key: Keys, value: string): boolean => {
		try {
			miLocalStorage.setItem(key, value);
			return true;
		} catch (err) {
			if (isStorageQuotaError(err)) return false;
			throw err;
		}
	},
	removeItem: (key: Keys): void => {
		window.localStorage.removeItem(key);
	},
	getItemAsJson: (key: Keys): any | undefined => {
		const item = miLocalStorage.getItem(key);
		if (item === null) {
			return undefined;
		}
		return JSON.parse(item);
	},
	setItemAsJson: (key: Keys, value: any): void => {
		miLocalStorage.setItem(key, JSON.stringify(value));
	},
	trySetItemAsJson: (key: Keys, value: any): boolean => {
		return miLocalStorage.trySetItem(key, JSON.stringify(value));
	},
};
