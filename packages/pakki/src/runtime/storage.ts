/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type StorageKey =
	| 'v'
	| 'lastVersion'
	| 'instance'
	| 'instanceCachedAt'
	| 'instanceHtmlGeneratedAt'
	| 'instanceApiFetchedAt'
	| 'account'
	| 'darkMode'
	| 'colorScheme'
	| 'useSystemFont'
	| 'defaultFontFace'
	| 'fontSize'
	| 'ui'
	| 'ui_temp'
	| 'locale'
	| 'bootloaderLocales'
	| 'lang'
	| 'theme'
	| 'themeId'
	| 'themeCachedVersion'
	| 'pakkiBootTheme'
	| 'customCss'
	| 'chatMessageDrafts'
	| 'federatedDmLastRead'
	| 'drafts'
	| 'hashtags'
	| 'scratchpad'
	| 'debug'
	| 'preferences'
	| 'preferences:pakki'
	| `antennaHighlight:${string}`
	| 'latestPreferencesUpdate'
	| 'hidePreferencesRestoreSuggestion'
	| 'isSafeMode'
	| 'lastUsed'
	| 'lastEmojisFetchedAt'
	| 'emojis'
	| 'modifiedVersionMustProminentlyOfferInAgplV3Section13Read'
	| 'neverShowLocalOnlyInfo'
	| 'pakki:autoCloudBackup'
	| `miux:${string}`
	| `ui:folder:${string}`
	| `themes:${string}`
	| `channelLastReadedAt:${string}`
	| `idbfallback::${string}`;

export const pakkiStorage = {
	getItem(key: StorageKey): string | null {
		try {
			return window.localStorage.getItem(key);
		} catch {
			return null;
		}
	},
	setItem(key: StorageKey, value: string): void {
		try {
			window.localStorage.setItem(key, value);
		} catch {
		}
	},
	removeItem(key: StorageKey): void {
		try {
			window.localStorage.removeItem(key);
		} catch {
		}
	},
	getItemAsJson<T = unknown>(key: StorageKey): T | undefined {
		const item = this.getItem(key);
		if (item === null) return undefined;
		try {
			return JSON.parse(item) as T;
		} catch {
			return undefined;
		}
	},
	setItemAsJson(key: StorageKey, value: unknown): void {
		try {
			this.setItem(key, JSON.stringify(value));
		} catch {
		}
	},
};
