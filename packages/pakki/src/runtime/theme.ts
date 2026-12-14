/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { isSafeMode } from '@@/js/config.js';
import type { PakkiContrastLevel, PakkiFontPreset, PakkiThemeData, PakkiViewportMode } from '@/runtime/types.js';
import { getPakkiBootThemeCache, getPakkiTheme, isPakkiBuiltinTheme } from '@/core/pakki-palette.js';
import { commitPref, getPref, getStoreVal, notifyLockedPrefChange, setStoreVal, subscribeAnyPref, subscribeStoreKey } from '@/runtime/preferences.js';
import { pakkiStorage } from '@/runtime/storage.js';
import { resolveViewportMode } from '@/core/viewport.js';
import { compileTheme, toHexColorString } from '@/runtime/theme-compiler.js';
import { revealPakkiTheme } from '@/ui/pakki-theme-motion.js';

let previewTheme: PakkiThemeData | null = null;
let overrideTheme: PakkiThemeData | null = null;
let lastAppliedThemeKey: string | PakkiThemeData | null = null;
let lastAppliedBootKey: string | null = null;
let stopListeners: (() => void) | null = null;
const appliedThemeCssVars = new Set<string>();
const builtInPalettes = new Map<string, ReturnType<typeof compileTheme>>();
const themeListeners = new Set<() => void>();

export function applyThemeCssVars(theme: PakkiThemeData, paletteKey?: string): void {
	if (typeof window === 'undefined') return;
	const html = window.document.documentElement;
	const cached = paletteKey ? builtInPalettes.get(paletteKey) : undefined;
	const compiled = cached ?? compileTheme(theme);
	if (paletteKey && !cached) builtInPalettes.set(paletteKey, compiled);
	const scheme = theme.base === 'dark' ? 'dark' : 'light';
	html.dataset.colorScheme = scheme;
	html.style.setProperty('color-scheme', scheme);

	const nextVars = new Set<string>();
	for (const [key, value] of Object.entries(compiled)) {
		if (value) {
			const varName = `--MI_THEME-${key}`;
			nextVars.add(varName);
			appliedThemeCssVars.add(varName);
			if (html.style.getPropertyValue(varName) !== value) html.style.setProperty(varName, value);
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

	for (const el of [html, body]) {
		const data = el.dataset;
		if (data.ui !== 'pakki') data.ui = 'pakki';
		if (data.pakkiThemePreview !== String(isPreview)) data.pakkiThemePreview = String(isPreview);
		if (data.pakkiCustomTheme !== String(activeCustomTheme != null)) data.pakkiCustomTheme = String(activeCustomTheme != null);
		if (data.pakkiFont !== font) data.pakkiFont = font;
		if (data.pakkiContrast !== contrast) data.pakkiContrast = contrast;
	}
	if (body.dataset.pakkiAnimate !== String(animation)) body.dataset.pakkiAnimate = String(animation);
	if (body.dataset.pakkiTimelineManaged !== String(opts.isTimelineRoute)) body.dataset.pakkiTimelineManaged = String(opts.isTimelineRoute);
	if (body.dataset.pakkiViewport !== viewport) body.dataset.pakkiViewport = viewport;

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

	const themeKey = activeCustomTheme ?? `${darkMode}:${contrast}`;
	if (lastAppliedThemeKey !== themeKey) {
		applyThemeCssVars(activeCustomTheme ?? getPakkiTheme(darkMode, contrast), typeof themeKey === 'string' ? themeKey : undefined);
		lastAppliedThemeKey = themeKey;
		lastAppliedBootKey = null;
	}
	if (isPreview) return;

	const bootKey = `${darkMode}:${contrast}:${font}`;
	if (lastAppliedBootKey !== bootKey) {
		lastAppliedBootKey = bootKey;
		const baseBoot = getPakkiBootThemeCache(darkMode, contrast);
		if (activeCustomTheme) {
			for (const key of ['bg', 'fg', 'accent', 'htmlThemeColor'] as const) {
				const color = html.style.getPropertyValue(`--MI_THEME-${key}`);
				if (color) baseBoot[key] = toHexColorString(color);
			}
		}
		pakkiStorage.setItemAsJson('pakkiBootTheme', { ...baseBoot, font });
		pakkiStorage.setItem('colorScheme', baseBoot.colorScheme);
		pakkiStorage.setItem('darkMode', darkMode ? 'true' : 'false');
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
