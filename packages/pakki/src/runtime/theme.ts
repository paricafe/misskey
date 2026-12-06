/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { isSafeMode } from '@@/js/config.js';
import type { PakkiContrastLevel, PakkiFontPreset, PakkiThemeData, PakkiViewportMode } from '@/runtime/types.js';
import { getPakkiBootThemeCache, getPakkiTheme } from '@/core/pakki-palette.js';
import { commitPref, getPref, getStoreVal, notifyLockedPrefChange, setStoreVal, subscribeAnyPref, subscribeStoreKey } from '@/runtime/preferences.js';
import { pakkiStorage } from '@/runtime/storage.js';
import { compileTheme, toHexColorString } from '@/runtime/theme-compiler.js';

let previewTheme: PakkiThemeData | null = null;
let overrideTheme: PakkiThemeData | null = null;
let lastAppliedThemeKey: string | null = null;
let lastAppliedBootKey: string | null = null;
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

function applyCustomCssStyle(css: string): void {
	if (typeof window === 'undefined' || isSafeMode) return;
	let styleEl = window.document.getElementById('pakki-custom-css') as HTMLStyleElement | null;
	if (!css || css.trim().length === 0) {
		styleEl?.remove();
		return;
	}
	if (!styleEl) {
		styleEl = window.document.createElement('style');
		styleEl.id = 'pakki-custom-css';
		window.document.head.appendChild(styleEl);
	}
	if (styleEl.textContent !== css) {
		styleEl.textContent = css;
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
	const activeCustomTheme = previewTheme ?? overrideTheme;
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

	html.style.setProperty('--MI-modalBgFilter', getPref('useBlurEffectForModal') ? 'blur(4px)' : 'none');
	if (getPref('useBlurEffect')) {
		html.style.removeProperty('--MI-blur');
	} else {
		html.style.setProperty('--MI-blur', 'none');
	}
	html.style.setProperty('--MI-textAutospace', getPref('autoSpacing') ? 'normal' : 'no-autospace');
	body.style.setProperty(
		'--MI-minBottomSpacing',
		viewport === 'mobile' ? 'var(--MI-minBottomSpacingMobile)' : '0px',
	);
	html.classList.toggle('useSystemFont', Boolean(getPref('useSystemFont')));
	applyCustomCssStyle(getPref('customCss'));

	if (activeCustomTheme) {
		applyThemeCssVars(activeCustomTheme);
		return;
	}

	const paletteTheme = getPakkiTheme(darkMode, contrast) as PakkiThemeData;
	const themeKey = `${darkMode}:${contrast}`;
	const bootKey = `${themeKey}:${font}`;
	if (lastAppliedBootKey !== bootKey) {
		lastAppliedBootKey = bootKey;
		const baseBoot = getPakkiBootThemeCache(darkMode, contrast);
		pakkiStorage.setItemAsJson('pakkiBootTheme', { ...baseBoot, font });
		pakkiStorage.setItem('colorScheme', baseBoot.colorScheme);
		pakkiStorage.setItem('darkMode', darkMode ? 'true' : 'false');
	}
	if (lastAppliedThemeKey !== themeKey) {
		lastAppliedThemeKey = themeKey;
		applyThemeCssVars(paletteTheme);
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
		for (const fn of [...themeListeners]) fn();
	};
	reducedMotionMql?.addEventListener('change', onReducedMotionChange);

	const onSync = () => applyPakkiDocumentState({ isTimelineRoute: getTimelineRoute() });
	const unsubDark = subscribeStoreKey('darkMode', onSync);
	const unsubCss = subscribeStoreKey('customCss', ( () => {
		applyCustomCssStyle(getStoreVal('customCss'));
	}));
	const unsubPrefs = subscribeAnyPref(onSync);

	stopListeners = () => {
		mql?.removeEventListener('change', onSystemDarkChange);
		reducedMotionMql?.removeEventListener('change', onReducedMotionChange);
		unsubDark();
		unsubCss();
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
	for (const fn of [...themeListeners]) fn();
}

export function setPakkiContrastLevel(level: PakkiContrastLevel): void {
	commitPref('pakkiContrast', level);
	for (const fn of [...themeListeners]) fn();
}

export function setPakkiFontPreset(preset: PakkiFontPreset): void {
	commitPref('pakkiFont', preset);
	for (const fn of [...themeListeners]) fn();
}

export function setPreviewTheme(theme: PakkiThemeData | null): void {
	previewTheme = theme;
	lastAppliedThemeKey = null;
	lastAppliedBootKey = null;
	if (typeof window !== 'undefined') {
		applyPakkiDocumentState({ isTimelineRoute: window.document.body.dataset.pakkiTimelineManaged === 'true' });
	}
	for (const fn of [...themeListeners]) fn();
}

export function applyCustomSavedTheme(theme: PakkiThemeData | null): void {
	overrideTheme = theme;
	lastAppliedThemeKey = null;
	lastAppliedBootKey = null;
	if (typeof window !== 'undefined') {
		applyPakkiDocumentState({ isTimelineRoute: window.document.body.dataset.pakkiTimelineManaged === 'true' });
	}
	for (const fn of [...themeListeners]) fn();
}

export function isThemePreviewMode(): boolean {
	return previewTheme != null;
}

export function subscribeThemeRuntime(listener: () => void): () => void {
	themeListeners.add(listener);
	return () => themeListeners.delete(listener);
}
