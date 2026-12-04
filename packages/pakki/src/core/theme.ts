/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { compileTheme, getPakkiBootThemeCache, getPakkiTheme, toHexColorString } from '@/core/palette.js';
import { commitPref, getPref, getStoreVal, notifyLockedPrefChange, setStoreVal, subscribeAnyPref, subscribeStoreKey } from '@/core/preferences.js';
import { pakkiStorage } from '@/core/storage.js';
import type { PakkiContrastLevel, PakkiFontPreset, PakkiThemeData, PakkiViewportMode } from '@/core/types.js';

let previewTheme: PakkiThemeData | null = null;
let lastAppliedThemeKey: string | null = null;
let lastAppliedBootKey: string | null = null;
let stopListeners: (() => void) | null = null;
const themeListeners = new Set<() => void>();

export const MIN_FONT_SIZE = 0;
export const MAX_FONT_SIZE = 10;
export const DEFAULT_FONT_SIZE = 1;

export function clampFontSize(raw: unknown): number {
	if (raw == null) return DEFAULT_FONT_SIZE;
	if (typeof raw === 'string' && raw.trim() === '') return DEFAULT_FONT_SIZE;
	const parsed = typeof raw === 'number' ? raw : Number(raw);
	if (!Number.isFinite(parsed)) return DEFAULT_FONT_SIZE;
	return Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, Math.round(parsed)));
}

function applyFontSizeClass(level: number): void {
	if (typeof window === 'undefined') return;
	const html = window.document.documentElement;
	for (const cls of Array.from(html.classList)) {
		if (cls.startsWith('f-')) {
			html.classList.remove(cls);
		}
	}
	html.classList.add(`f-${level}`);
}

export function getFontSize(): number {
	if (typeof window === 'undefined') return DEFAULT_FONT_SIZE;
	return clampFontSize(pakkiStorage.getItem('fontSize'));
}

export function hydrateFontSize(): number {
	const level = getFontSize();
	applyFontSizeClass(level);
	return level;
}

export function applyFontSize(n: number): number {
	const level = clampFontSize(n);
	if (typeof window !== 'undefined') {
		pakkiStorage.setItem('fontSize', String(level));
		applyFontSizeClass(level);
	}
	for (const fn of themeListeners) fn();
	return level;
}

export function isSmartphoneDevice(): boolean {
	if (typeof window === 'undefined') return false;
	const ua = window.navigator?.userAgent ?? '';
	return /iphone|ipod|android.*mobile|windows phone/i.test(ua);
}

export function resolveViewportMode(width: number = window.innerWidth): PakkiViewportMode {
	if (isSmartphoneDevice() || width < 720) return 'mobile';
	if (width < 1200) return 'compact';
	return 'desktop';
}

export function applyThemeCssVars(theme: PakkiThemeData): void {
	if (typeof window === 'undefined') return;
	const html = window.document.documentElement;
	const compiled = compileTheme(theme);
	const scheme = theme.base === 'dark' ? 'dark' : 'light';
	html.dataset.colorScheme = scheme;
	html.style.setProperty('color-scheme', scheme);

	for (const [key, value] of Object.entries(compiled)) {
		if (value) {
			html.style.setProperty(`--MI_THEME-${key}`, value);
		} else {
			html.style.removeProperty(`--MI_THEME-${key}`);
		}
	}

	const themeColor = compiled.htmlThemeColor ? toHexColorString(compiled.htmlThemeColor) : '';
	if (themeColor) {
		for (const tag of Array.from(window.document.head.children)) {
			if (tag.tagName === 'META' && tag.getAttribute('name') === 'theme-color') {
				tag.setAttribute('content', themeColor);
				break;
			}
		}
	}
}

export function applyPakkiDocumentState(opts: {
	isTimelineRoute: boolean;
	viewport?: PakkiViewportMode;
}): void {
	if (typeof window === 'undefined') return;
	const html = window.document.documentElement;
	const body = window.document.body;
	const darkMode = getStoreVal('darkMode');
	const contrast = getPref('pakkiContrast');
	const font = getPref('pakkiFont');
	const animation = getPref('animation');
	const viewport = opts.viewport ?? resolveViewportMode();
	const isPreview = previewTheme != null;

	html.dataset.ui = 'pakki';
	body.dataset.ui = 'pakki';
	html.dataset.pakkiThemePreview = isPreview ? 'true' : 'false';
	body.dataset.pakkiThemePreview = isPreview ? 'true' : 'false';
	body.dataset.pakkiAnimate = animation ? 'true' : 'false';
	body.dataset.pakkiTimelineManaged = opts.isTimelineRoute ? 'true' : 'false';
	body.dataset.pakkiViewport = viewport;
	html.dataset.pakkiFont = font;
	body.dataset.pakkiFont = font;
	html.dataset.pakkiContrast = contrast;
	body.dataset.pakkiContrast = contrast;
	applyFontSizeClass(getFontSize());
	html.style.setProperty('--MI-textAutospace', getPref('autoSpacing') ? 'normal' : 'no-autospace');
	html.style.setProperty('--MI-modalBgFilter', getPref('useBlurEffectForModal') ? 'blur(4px)' : 'none');
	if (getPref('useBlurEffect')) {
		html.style.removeProperty('--MI-blur');
	} else {
		html.style.setProperty('--MI-blur', 'none');
	}
	html.classList.toggle('forceSelectableAll', Boolean(getPref('makeEveryTextElementsSelectable')));
	body.style.setProperty(
		'--MI-minBottomSpacing',
		viewport === 'mobile' ? 'var(--MI-minBottomSpacingMobile)' : '0px',
	);

	if (isPreview && previewTheme) {
		applyThemeCssVars(previewTheme);
	} else {
		const resolvedTheme = getPakkiTheme(darkMode, contrast);
		const themeKey = `${darkMode}:${contrast}`;
		const bootKey = `${themeKey}:${font}`;
		if (lastAppliedBootKey !== bootKey) {
			lastAppliedBootKey = bootKey;
			const baseBoot = getPakkiBootThemeCache(darkMode, contrast);
			const bootCache = {
				...baseBoot,
				font,
			};
			pakkiStorage.setItemAsJson('pakkiBootTheme', bootCache);
			pakkiStorage.setItem('colorScheme', bootCache.colorScheme);
			pakkiStorage.setItem('darkMode' as never, darkMode ? 'true' : 'false');
		}
		if (lastAppliedThemeKey !== themeKey) {
			lastAppliedThemeKey = themeKey;
			applyThemeCssVars(resolvedTheme);
		}
	}
}

export function initThemeRuntime(getTimelineRoute: () => boolean): () => void {
	stopListeners?.();
	lastAppliedThemeKey = null;
	lastAppliedBootKey = null;
	applyPakkiDocumentState({ isTimelineRoute: getTimelineRoute() });

	const mql = typeof window.matchMedia === 'function'
		? window.matchMedia('(prefers-color-scheme: dark)')
		: null;
	const onSystemDarkChange = (ev: MediaQueryListEvent) => {
		if (getPref('syncDeviceDarkMode')) {
			setStoreVal('darkMode', ev.matches);
		}
	};
	mql?.addEventListener('change', onSystemDarkChange);

	const reducedMotionMql = typeof window.matchMedia === 'function'
		? window.matchMedia('(prefers-reduced-motion: reduce)')
		: null;
	const onReducedMotionChange = () => {
		notifyLockedPrefChange('animation');
		for (const fn of themeListeners) fn();
	};
	reducedMotionMql?.addEventListener('change', onReducedMotionChange);

	const onSync = () => applyPakkiDocumentState({ isTimelineRoute: getTimelineRoute() });
	const unsubDark = subscribeStoreKey('darkMode', onSync);
	const unsubPrefs = subscribeAnyPref(onSync);

	stopListeners = () => {
		mql?.removeEventListener('change', onSystemDarkChange);
		reducedMotionMql?.removeEventListener('change', onReducedMotionChange);
		unsubDark();
		unsubPrefs();
	};
	return stopListeners;
}

export function togglePakkiDarkMode(): void {
	const next = !getStoreVal('darkMode');
	if (getPref('syncDeviceDarkMode')) {
		commitPref('syncDeviceDarkMode', false);
	}
	setStoreVal('darkMode', next);
	for (const fn of themeListeners) fn();
}

export function setPakkiContrastLevel(level: PakkiContrastLevel): void {
	commitPref('pakkiContrast', level);
	for (const fn of themeListeners) fn();
}

export function setPakkiFontPreset(preset: PakkiFontPreset): void {
	commitPref('pakkiFont', preset);
	for (const fn of themeListeners) fn();
}

export function setPreviewTheme(theme: PakkiThemeData | null): void {
	previewTheme = theme;
	lastAppliedThemeKey = null;
	lastAppliedBootKey = null;
	applyPakkiDocumentState({ isTimelineRoute: window.document.body.dataset.pakkiTimelineManaged === 'true' });
	for (const fn of themeListeners) fn();
}

export function isThemePreviewMode(): boolean {
	return previewTheme != null;
}

export function subscribeThemeRuntime(listener: () => void): () => void {
	themeListeners.add(listener);
	return () => themeListeners.delete(listener);
}
