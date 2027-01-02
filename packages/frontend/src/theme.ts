/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { ref, nextTick } from 'vue';
import { EventEmitter } from 'eventemitter3';
import lightTheme from '@@/themes/_light.json5';
import darkTheme from '@@/themes/_dark.json5';
import { version } from '@@/js/config.js';
import { getBuiltinThemes, themeProps, compile } from '@@/js/theme.js';
import { runViewTransition } from '@@/js/view-transition.js';
import type { Theme, CompiledTheme } from '@@/js/theme.js';
import type { ViewTransitionLike } from '@@/js/view-transition.js';
import { deepClone } from '@/utility/clone.js';
import { isStorageQuotaError, miLocalStorage } from '@/local-storage.js';
import type { Keys as LocalStorageKey } from '@/local-storage.js';
import { $i } from '@/i.js';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';
import { prefer } from '@/preferences.js';

function tryStoreThemeCache(key: LocalStorageKey, value: string): boolean {
	if (typeof miLocalStorage.trySetItem === 'function') {
		return miLocalStorage.trySetItem(key, value);
	}
	try {
		miLocalStorage.setItem(key, value);
		return true;
	} catch (err) {
		if (typeof isStorageQuotaError === 'function' && isStorageQuotaError(err)) {
			return false;
		}
		throw err;
	}
}

type ThemeManagerEvents = {
	'themeChanging': () => void;
	'themeChanged': () => void;
	'previewStateChanged': (isPreview: boolean) => void;
	'requestUpdateThemeCache': (theme: Theme, compiled: CompiledTheme) => void;
};

class ThemeManager extends EventEmitter<ThemeManagerEvents> {
	private _theme: Theme | null = null;
	get theme() { return this._theme; }
	private _compiledTheme: CompiledTheme | null = null;
	get compiledTheme() { return this._compiledTheme; }

	private _currentTheme: Theme | null = null;
	get currentTheme() { return this._currentTheme; }
	get currentThemeId() { return this._currentTheme?.id; }
	private _currentCompiledTheme: CompiledTheme | null = null;
	get currentCompiledTheme() { return this._currentCompiledTheme; }

	private _isPreviewMode = false;
	get isPreviewMode() { return this._isPreviewMode; }
	set isPreviewMode(value: boolean) {
		if (this._isPreviewMode !== value) {
			this._isPreviewMode = value;
			this.emit('previewStateChanged', value);
		}
	}

	private appliedThemeProps = new Map<string, string>();
	private appliedColorScheme: string | null = null;
	private appliedHtmlThemeColor: string | null = null;
	private activeTransition: ViewTransitionLike | null = null;

	constructor() {
		super();
	}

	public updateTheme(newTheme: Theme, options?: { animate?: boolean }) {
		if (newTheme.id === this.theme?.id && version === miLocalStorage.getItem('themeCachedVersion')) return;

		const isInitialApply = this._theme == null;
		this.isPreviewMode = false;

		this._theme = deepClone(newTheme);
		const compiled = this.compile(newTheme);
		this._compiledTheme = compiled;

		this._currentTheme = deepClone(this.theme);
		this._currentCompiledTheme = { ...compiled };

		this.applyTheme(options?.animate ?? !isInitialApply);
	}

	public previewTheme(theme: Theme) {
		this.isPreviewMode = true;

		this._currentTheme = deepClone(theme);
		this._currentCompiledTheme = this.compile(theme);

		this.applyTheme();
	}

	public clearPreview() {
		this.isPreviewMode = false;

		this._currentTheme = deepClone(this.theme);
		this._currentCompiledTheme = this.compiledTheme ? { ...this.compiledTheme } : null;

		this.applyTheme();
	}

	public cacheBootTheme(theme: Theme) {
		const scheme = theme.base === 'dark' ? 'dark' : 'light';
		const storageKey = scheme === 'dark' ? 'themes:bootDark' : 'themes:bootLight';
		const compiled = theme.id === this._theme?.id && this._compiledTheme != null
			? this._compiledTheme
			: this.compile(theme);
		tryStoreThemeCache(storageKey, JSON.stringify(compiled));
	}

	private compile(theme: Theme) {
		if (theme.base != null) {
			const base = theme.base === darkTheme.id ? darkTheme : theme.base === lightTheme.id ? lightTheme : null;
			if (base) {
				return compile({
					...theme,
					props: { ...base.props, ...theme.props },
				});
			}
		}

		return compile(theme);
	}

	private applyTheme(animate = true) {
		if (this.currentTheme == null || this.currentCompiledTheme == null) return;

		if (animate && prefer.s.animation !== false && window.document.startViewTransition != null && window.document.visibilityState === 'visible') {
			if (this.activeTransition != null) {
				try {
					this.activeTransition.skipTransition?.();
				} catch {
				}
			}
			window.document.documentElement.classList.add('_themeChanging_');
			let currentTransition: ViewTransitionLike | null = null;
			const onVisibilityChange = () => {
				if (window.document.visibilityState === 'hidden') {
					currentTransition?.skipTransition?.();
				}
			};
			try {
				window.document.addEventListener('visibilitychange', onVisibilityChange);
				const { transition } = runViewTransition(
					window.document,
					async () => {
						this.updateAttributes();
						await nextTick();
					},
					() => {
						if (currentTransition == null) return;
						window.document.removeEventListener('visibilitychange', onVisibilityChange);
						if (this.activeTransition === currentTransition) {
							this.activeTransition = null;
							window.document.documentElement.classList.remove('_themeChanging_');
						}
						this.emit('themeChanged');
					},
				);
				currentTransition = transition;
				this.activeTransition = transition;
			} catch (err) {
				console.error(err);

				window.document.removeEventListener('visibilitychange', onVisibilityChange);
				this.activeTransition = null;
				window.document.documentElement.classList.remove('_themeChanging_');
				this.updateAttributes();
				this.emit('themeChanged');
			}
		} else {
			this.updateAttributes();
			this.emit('themeChanged');
		}

		if (!this.isPreviewMode) {
			this.emit('requestUpdateThemeCache', this.currentTheme, this.currentCompiledTheme);
		}
	}

	private updateAttributes() {
		if (!this.currentTheme || !this.currentCompiledTheme) return;

		const root = window.document.documentElement;
		const rootStyle = root.style;
		const colorScheme = this.currentTheme.base === 'dark' ? 'dark' : 'light';
		if (this.appliedColorScheme !== colorScheme) {
			root.dataset.colorScheme = colorScheme;
			rootStyle.setProperty('color-scheme', colorScheme);
			this.appliedColorScheme = colorScheme;
		}

		const nextHtmlThemeColor = this.currentCompiledTheme['htmlThemeColor'];
		if (nextHtmlThemeColor !== this.appliedHtmlThemeColor) {
			for (const tag of window.document.head.children) {
				if (tag.tagName === 'META' && tag.getAttribute('name') === 'theme-color') {
					tag.setAttribute('content', nextHtmlThemeColor);
					break;
				}
			}
			this.appliedHtmlThemeColor = nextHtmlThemeColor;
		}

		for (let i = 0; i < themeProps.length; i++) {
			const key = themeProps[i];
			const value = this.currentCompiledTheme[key];
			const nextVal = value ? value.toString() : '';
			const prevVal = this.appliedThemeProps.get(key) ?? '';
			if (nextVal !== prevVal) {
				if (nextVal !== '') {
					rootStyle.setProperty(`--MI_THEME-${key}`, nextVal);
					this.appliedThemeProps.set(key, nextVal);
				} else {
					rootStyle.removeProperty(`--MI_THEME-${key}`);
					this.appliedThemeProps.delete(key);
				}
			}
		}

		this.emit('themeChanging');
	}
}

export const themeManager = new ThemeManager();
export const isPreviewMode = ref(false);

themeManager.on('requestUpdateThemeCache', (theme, props) => {
	const scheme = theme.base === 'dark' ? 'dark' : 'light';
	const serialized = JSON.stringify(props);
	tryStoreThemeCache('theme', serialized);
	tryStoreThemeCache(scheme === 'dark' ? 'themes:bootDark' : 'themes:bootLight', serialized);
	tryStoreThemeCache('themeId', theme.id);
	tryStoreThemeCache('themeCachedVersion', version);
	tryStoreThemeCache('colorScheme', scheme);
	tryStoreThemeCache('darkMode', scheme === 'dark' ? 'true' : 'false');
});

themeManager.on('previewStateChanged', (preview) => {
	isPreviewMode.value = preview;
});

export async function addTheme(theme: Theme): Promise<void> {
	if ($i == null) return;
	const builtinThemes = await getBuiltinThemes();
	if (builtinThemes.some(t => t.id === theme.id)) {
		throw new Error('builtin theme');
	}
	const themes = prefer.s.themes;
	if (themes.some(t => t.id === theme.id)) {
		throw new Error('already exists');
	}
	prefer.commit('themes', [...themes, theme]);
}

export async function removeTheme(theme: Theme): Promise<void> {
	if ($i == null) return;
	const themes = prefer.s.themes.filter(t => t.id !== theme.id);
	prefer.commit('themes', themes);
}

export async function installTheme(code: string): Promise<void> {
	const { parseThemeCode } = await import('@@/js/theme-code.js');
	const theme = parseThemeCode(code);
	if (theme == null) return;
	await addTheme(theme);
}

export function clearAppliedThemeCache() {
	miLocalStorage.removeItem('theme');
	miLocalStorage.removeItem('themes:bootDark');
	miLocalStorage.removeItem('themes:bootLight');
	miLocalStorage.removeItem('themeId');
	miLocalStorage.removeItem('themeCachedVersion');
}

export function handleThemeInstallError(err: unknown) {
	if (err instanceof Error) {
		let message = '';
		switch (err.message.toLowerCase()) {
			case 'this theme is already installed':
			case 'already exists':
			case 'builtin theme':
				message = i18n.ts._theme.alreadyInstalled;
				break;
			default:
				message = i18n.ts._theme.invalid;
				break;
		}

		os.alert({
			type: 'error',
			text: message,
		});
	}

	console.error(err);
}
