/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { isSafeMode } from '@@/js/config.js';
import type { PakkiContrastLevel, PakkiFontPreset, PakkiThemeData, PakkiViewportMode } from '@/runtime/types.js';
import { getPakkiBootThemeCache, getPakkiTheme } from '@/core/pakki-palette.js';
import { commitPref, getPref, getStoreVal, notifyLockedPrefChange, setStoreVal, subscribeAnyPref, subscribeStoreKey } from '@/runtime/preferences.js';
import { pakkiStorage } from '@/runtime/storage.js';
import { resolveViewportMode } from '@/core/viewport.js';
import { compileTheme, toHexColorString } from '@/runtime/theme-compiler.js';
import { revealPakkiTheme } from '@/ui/pakki-theme-motion.js';

let previewTheme: PakkiThemeData | null = null;
let overrideTheme: PakkiThemeData | null = null;
let lastAppliedThemeKey: string | null = null;
let lastAppliedBootKey: string | null = null;
let stopListeners: (() => void) | null = null;
const appliedThemeCssVars = new Set<string>();
const themeListeners = new Set<() => void>();

function isPakkiBuiltinTheme(theme: PakkiThemeData | null | undefined): boolean {
	if (!theme || !theme.props || typeof theme.props !== 'object') return true;
	const id = typeof theme.id === 'string' ? theme.id : '';
	return id === 'pakki-light'
		|| id === 'pakki-dark'
		|| id.startsWith('pakki-light-')
		|| id.startsWith('pakki-dark-');
}

export function applyThemeCssVars(theme: PakkiThemeData): void {
	if (typeof window === 'undefined') return;
	const html = window.document.documentElement;
	const compiled = compileTheme(theme);
	const scheme = theme.base === 'dark' ? 'dark' : 'light';
	html.dataset.colorScheme = scheme;
	html.style.setProperty('color-scheme', scheme);

	const nextVars = new Set<string>();
	for (const [key, value] of Object.entries(compiled)) {
		if (value) {
			const varName = `--MI_THEME-${key}`;
			nextVars.add(varName);
			appliedThemeCssVars.add(varName);
			html.style.setProperty(varName, value);
		}
	}
	for (const varName of appliedThemeCssVars) {
		if (!nextVars.has(varName)) {
			html.style.removeProperty(varName);
			appliedThemeCssVars.delete(varName);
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
	const schemeBase = darkMode ? 'dark' : 'light';
	const savedPrefTheme = darkMode ? getPref('darkTheme') : getPref('lightTheme');
	if (overrideTheme && savedPrefTheme && savedPrefTheme.id !== overrideTheme.id && overrideTheme.base === schemeBase) {
		overrideTheme = null;
	}
	const persistedCustomTheme = savedPrefTheme && !isPakkiBuiltinTheme(savedPrefTheme) ? savedPrefTheme : null;
	const scopedOverride = overrideTheme && overrideTheme.base === schemeBase ? overrideTheme : null;
	const activeCustomTheme = previewTheme ?? scopedOverride ?? persistedCustomTheme;
	const isPreview = previewTheme != null;

	html.dataset.ui = 'pakki';
	body.dataset.ui = 'pakki';
	html.dataset.pakkiThemePreview = isPreview ? 'true' : 'false';
	body.dataset.pakkiThemePreview = isPreview ? 'true' : 'false';
	html.dataset.pakkiCustomTheme = activeCustomTheme != null ? 'true' : 'false';
	body.dataset.pakkiCustomTheme = activeCustomTheme != null ? 'true' : 'false';
	body.dataset.pakkiAnimate = animation ? 'true' : 'false';
	body.dataset.pakkiTimelineManaged = opts.isTimelineRoute ? 'true' : 'false';
	body.dataset.pakkiViewport = viewport;
	html.dataset.pakkiFont = font;
	body.dataset.pakkiFont = font;
	html.dataset.pakkiContrast = contrast;
	body.dataset.pakkiContrast = contrast;

	html.style.setProperty('--MI-modalBgFilter', getPref('useBlurEffectForModal') ? 'blur(4px)' : 'none');
	const useBlur = getPref('useBlurEffect');
	body.toggleAttribute('data-pakki-no-blur', !useBlur);
	if (useBlur) {
		html.style.removeProperty('--MI-blur');
	} else {
		html.style.setProperty('--MI-blur', 'none');
	}
	html.style.setProperty('--MI-textAutospace', getPref('autoSpacing') ? 'normal' : 'no-autospace');
	html.classList.toggle('useSystemFont', Boolean(getPref('useSystemFont')));
	applyCustomCssStyle(getPref('customCss'));

	if (activeCustomTheme) {
		lastAppliedThemeKey = null;
		lastAppliedBootKey = null;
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
	let followSystem = getPref('syncDeviceDarkMode');
	let pendingMode: boolean | null = null;
	const onSystemDarkChange = ({ matches }: MediaQueryList | MediaQueryListEvent) => {
		if (!followSystem || pendingMode === matches) return;
		pendingMode = null;
		if (getStoreVal('darkMode') === matches) return;
		pendingMode = matches;
		void revealPakkiTheme(undefined, () => {
			if (pendingMode !== matches) return;
			pendingMode = null;
			setStoreVal('darkMode', matches);
		});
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

	const onSync = () => {
		const next = getPref('syncDeviceDarkMode');
		if (followSystem !== next) {
			followSystem = next;
			pendingMode = null;
			if (followSystem && mql) onSystemDarkChange(mql);
		}
		applyPakkiDocumentState({ isTimelineRoute: getTimelineRoute() });
	};
	const unsubDark = subscribeStoreKey('darkMode', onSync);
	const unsubCss = subscribeStoreKey('customCss', ( () => {
		applyCustomCssStyle(getStoreVal('customCss'));
	}));
	const unsubPrefs = subscribeAnyPref(onSync);

	stopListeners = () => {
		pendingMode = null;
		mql?.removeEventListener('change', onSystemDarkChange);
		reducedMotionMql?.removeEventListener('change', onReducedMotionChange);
		unsubDark();
		unsubCss();
		unsubPrefs();
	};
	return stopListeners;
}

export function togglePakkiDarkMode(origin?: HTMLElement): Promise<void> {
	if (getPref('syncDeviceDarkMode')) {
		setStoreVal('syncDeviceDarkMode', false);
	}
	return revealPakkiTheme(origin, () => setStoreVal('darkMode', !getStoreVal('darkMode')));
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
