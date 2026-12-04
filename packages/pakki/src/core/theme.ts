/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { compileTheme, getPakkiBootThemeCache, getPakkiTheme, toHexColorString } from '@/core/palette.js';
import { commitPref, getPref, getStoreVal, setStoreVal, subscribeAnyPref, subscribeStoreKey } from '@/core/preferences.js';
import { pakkiStorage } from '@/core/storage.js';
import type { PakkiContrastLevel, PakkiFontPreset, PakkiThemeData, PakkiViewportMode } from '@/core/types.js';

let previewTheme: PakkiThemeData | null = null;
let lastAppliedScheme: boolean | null = null;
let lastAppliedContrast: PakkiContrastLevel | null = null;
let stopListeners: (() => void) | null = null;
const themeListeners = new Set<() => void>();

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
	body.style.setProperty(
		'--MI-minBottomSpacing',
		viewport === 'mobile' ? 'var(--MI-minBottomSpacingMobile)' : '0px',
	);

	if (isPreview && previewTheme) {
		applyThemeCssVars(previewTheme);
	} else if (lastAppliedScheme !== darkMode || lastAppliedContrast !== contrast) {
		lastAppliedScheme = darkMode;
		lastAppliedContrast = contrast;
		const bootCache = getPakkiBootThemeCache(darkMode, contrast);
		pakkiStorage.setItemAsJson('pakkiBootTheme', bootCache);
		pakkiStorage.setItem('colorScheme', bootCache.colorScheme);
		pakkiStorage.setItem('darkMode' as never, darkMode ? 'true' : 'false');
		applyThemeCssVars(getPakkiTheme(darkMode, contrast));
	}
}

export function initThemeRuntime(getTimelineRoute: () => boolean): () => void {
	stopListeners?.();
	lastAppliedScheme = null;
	lastAppliedContrast = null;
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

	const onSync = () => applyPakkiDocumentState({ isTimelineRoute: getTimelineRoute() });
	const unsubDark = subscribeStoreKey('darkMode', onSync);
	const unsubPrefs = subscribeAnyPref(onSync);

	stopListeners = () => {
		mql?.removeEventListener('change', onSystemDarkChange);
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
	lastAppliedScheme = null;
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
