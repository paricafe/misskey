/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { notifyCopyChanged } from './copy.js';
import { setPakkiMotionEnabled } from './motion.js';
import { applyPakkiThemeToDocument, clampPakkiFontSizeStep } from './palette.js';
import { readJson, readString, removeKey, writeJson, writeString } from './storage.js';
import type { PakkiEmojiStyle } from './emojis.js';
import type { PakkiContrastLevel, PakkiFontPreset } from './palette.js';

export type PakkiRealtimeMode = 'realtime' | 'manual';
export type PakkiVisibility = 'public' | 'home' | 'followers' | 'specified';

export type PakkiPreferencesSnapshot = {
	darkMode: boolean;
	contrast: PakkiContrastLevel;
	font: PakkiFontPreset;
	fontSize: number;
	animation: boolean;
	emojiStyle: PakkiEmojiStyle;
	advancedMfm: boolean;
	animatedMfm: boolean;
	disableAnimatedImages: boolean;
	realtimeMode: PakkiRealtimeMode;
	showNsfw: boolean;
	wideOverride: boolean;
	defaultVisibility: PakkiVisibility;
	sendOnEnter: boolean;
	alwaysCollapseRenotes: boolean;
	disableReactionsViewer: boolean;
	enableTranslateButton: boolean;
	collapseLongNotes: boolean;
	lang: string | null;
};

export type PakkiPreferencesStore = {
	subscribe: (listener: () => void) => () => void;
	getSnapshot: () => PakkiPreferencesSnapshot;
	setDarkMode: (darkMode: boolean) => void;
	toggleDarkMode: () => void;
	setContrast: (contrast: PakkiContrastLevel) => void;
	setFont: (font: PakkiFontPreset) => void;
	setFontSize: (fontSize: number) => void;
	setAnimation: (animation: boolean) => void;
	updatePreferences: (patch: Partial<PakkiPreferencesSnapshot>) => void;
	syncToDocument: () => void;
	dispose: () => void;
};

type StoredPrefs = Partial<PakkiPreferencesSnapshot>;

let serifFontLoaded = false;

function ensureSerifFontLoaded(font: PakkiFontPreset): void {
	if (font !== 'serif' || serifFontLoaded || typeof window === 'undefined') return;
	serifFontLoaded = true;
	void import('../styles/pakki-cjk-font.css');
}

function isContrastLevel(value: unknown): value is PakkiContrastLevel {
	return value === 'high' || value === 'medium' || value === 'low';
}

function isFontPreset(value: unknown): value is PakkiFontPreset {
	return value === 'serif' || value === 'sans' || value === 'system';
}

function isEmojiStyle(value: unknown): value is PakkiEmojiStyle {
	return value === 'twemoji' || value === 'fluent' || value === 'native';
}

function isVisibility(value: unknown): value is PakkiVisibility {
	return value === 'public' || value === 'home' || value === 'followers' || value === 'specified';
}

function detectInitialDarkMode(storedDark: unknown): boolean {
	if (typeof storedDark === 'boolean') return storedDark;
	const rawDark = readString('darkMode');
	if (rawDark === 'true') return true;
	if (rawDark === 'false') return false;
	const rawScheme = readString('colorScheme');
	if (rawScheme === 'dark') return true;
	if (rawScheme === 'light') return false;
	if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
		return window.matchMedia('(prefers-color-scheme: dark)').matches;
	}
	return false;
}

function readInitialFontSize(storedFontSize: unknown): number {
	if (typeof storedFontSize === 'number') return clampPakkiFontSizeStep(storedFontSize);
	const raw = readString('fontSize');
	if (raw != null) {
		const parsed = Number.parseInt(raw, 10);
		if (Number.isFinite(parsed)) return clampPakkiFontSizeStep(parsed);
	}
	return 1;
}

export function createPakkiPreferencesStore(): PakkiPreferencesStore {
	const listeners = new Set<() => void>();
	const stored = readJson<StoredPrefs>('pakkiStandalonePrefs');

	let snapshot: PakkiPreferencesSnapshot = {
		darkMode: detectInitialDarkMode(stored?.darkMode),
		contrast: isContrastLevel(stored?.contrast) ? stored.contrast : 'medium',
		font: isFontPreset(stored?.font) ? stored.font : 'serif',
		fontSize: readInitialFontSize(stored?.fontSize),
		animation: typeof stored?.animation === 'boolean' ? stored.animation : true,
		emojiStyle: isEmojiStyle(stored?.emojiStyle) ? stored.emojiStyle : 'twemoji',
		advancedMfm: typeof stored?.advancedMfm === 'boolean' ? stored.advancedMfm : true,
		animatedMfm: typeof stored?.animatedMfm === 'boolean' ? stored.animatedMfm : true,
		disableAnimatedImages: typeof stored?.disableAnimatedImages === 'boolean' ? stored.disableAnimatedImages : false,
		realtimeMode: stored?.realtimeMode === 'manual' ? 'manual' : 'realtime',
		showNsfw: typeof stored?.showNsfw === 'boolean' ? stored.showNsfw : false,
		wideOverride: typeof stored?.wideOverride === 'boolean' ? stored.wideOverride : false,
		defaultVisibility: isVisibility(stored?.defaultVisibility) ? stored.defaultVisibility : 'public',
		sendOnEnter: typeof stored?.sendOnEnter === 'boolean' ? stored.sendOnEnter : false,
		alwaysCollapseRenotes: typeof stored?.alwaysCollapseRenotes === 'boolean' ? stored.alwaysCollapseRenotes : false,
		disableReactionsViewer: typeof stored?.disableReactionsViewer === 'boolean' ? stored.disableReactionsViewer : false,
		enableTranslateButton: typeof stored?.enableTranslateButton === 'boolean' ? stored.enableTranslateButton : false,
		collapseLongNotes: typeof stored?.collapseLongNotes === 'boolean' ? stored.collapseLongNotes : true,
		lang: typeof stored?.lang === 'string' ? stored.lang : readString('lang'),
	};

	const syncSideEffects = () => {
		setPakkiMotionEnabled(snapshot.animation);
		ensureSerifFontLoaded(snapshot.font);
		applyPakkiThemeToDocument(snapshot);
		if (snapshot.lang) {
			writeString('lang', snapshot.lang);
		}
		notifyCopyChanged();
		writeJson('pakkiStandalonePrefs', snapshot);
	};

	const update = (patch: Partial<PakkiPreferencesSnapshot>) => {
		const nextFontSize = patch.fontSize !== undefined ? clampPakkiFontSizeStep(patch.fontSize) : snapshot.fontSize;
		const next: PakkiPreferencesSnapshot = {
			...snapshot,
			...patch,
			fontSize: nextFontSize,
		};
		const unchanged = (Object.keys(next) as Array<keyof PakkiPreferencesSnapshot>)
			.every((k) => next[k] === snapshot[k]);
		if (unchanged) return;
		snapshot = next;
		syncSideEffects();
		for (const listener of listeners) {
			listener();
		}
	};

	syncSideEffects();

	return {
		subscribe: (listener) => {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		getSnapshot: () => snapshot,
		setDarkMode: (darkMode) => update({ darkMode }),
		toggleDarkMode: () => update({ darkMode: !snapshot.darkMode }),
		setContrast: (contrast) => update({ contrast }),
		setFont: (font) => update({ font }),
		setFontSize: (fontSize) => update({ fontSize }),
		setAnimation: (animation) => update({ animation }),
		updatePreferences: update,
		syncToDocument: () => {
			syncSideEffects();
		},
		dispose: () => {
			listeners.clear();
		},
	};
}

export function switchPakkiRuntimeMode(target: 'legacy-pakki' | 'universal'): void {
	if (typeof window === 'undefined') return;
	const url = new URL(window.location.href);
	url.searchParams.delete('pakki');
	url.searchParams.delete('ui');

	if (target === 'legacy-pakki') {
		writeString('ui', 'pakki');
		writeString('pakkiRuntime', 'legacy');
		url.searchParams.set('pakki', 'legacy');
	} else {
		writeString('ui', 'default');
		removeKey('pakkiBootTheme');
		removeKey('pakkiRuntime');
	}
	window.location.assign(`${url.pathname}${url.search}${url.hash}`);
}
