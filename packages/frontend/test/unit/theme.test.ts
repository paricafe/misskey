/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, assert, beforeEach, describe, test, vi } from 'vitest';
import type { Theme } from '@@/js/theme.js';
import { isIOSWebKit, observeDeviceDarkMode, resolveInitialSyncedDarkMode } from '@@/js/device-dark-mode.js';
import lightTheme from '@@/themes/_light.json5';
import darkTheme from '@@/themes/_dark.json5';

vi.mock('@/i18n.js', () => ({
	i18n: {
		ts: {
			_theme: {
				alreadyInstalled: 'already installed',
				invalid: 'invalid',
			},
		},
	},
	updateI18n: vi.fn(),
}));

vi.mock('@/os.js', () => ({
	alert: vi.fn(),
}));

const cloneTheme = <T>(value: T): T => structuredClone(value);

const createTheme = (base: 'light' | 'dark', options: {
	id: string;
	name: string;
	accent: string;
	bg: string;
	fg: string;
}): Theme => {
	const builtin = base === 'dark' ? darkTheme : lightTheme;

	return {
		id: options.id,
		name: options.name,
		author: 'tester',
		base,
		props: {
			...cloneTheme(builtin.props),
			accent: options.accent,
			bg: options.bg,
			fg: options.fg,
		},
	};
};

const primaryTheme = createTheme('light', {
	id: 'primary-theme',
	name: 'Primary Theme',
	accent: '#224488',
	bg: '#faf7f2',
	fg: '#1a1a1a',
});

const previewTheme = createTheme('dark', {
	id: 'preview-theme',
	name: 'Preview Theme',
	accent: '#55aa33',
	bg: '#101820',
	fg: '#f4f4f4',
});

const replacementTheme = createTheme('dark', {
	id: 'replacement-theme',
	name: 'Replacement Theme',
	accent: '#bb5500',
	bg: '#18110f',
	fg: '#f6e7df',
});

const loadThemeModule = async () => {
	vi.resetModules();
	return await import('@/theme.js');
};

const resetDocument = () => {
	window.localStorage.clear();
	document.head.innerHTML = '<meta name="theme-color" content="#000000">';
	document.documentElement.className = '';
	document.documentElement.removeAttribute('data-color-scheme');
	document.documentElement.style.cssText = '';
	Reflect.deleteProperty(document, 'startViewTransition');
	Object.defineProperty(document, 'visibilityState', {
		configurable: true,
		value: 'visible',
	});
};

describe('ThemeManager', () => {
	beforeEach(() => {
		resetDocument();
	});

	afterEach(() => {
		window.localStorage.clear();
	});

	test('通常テーマ適用後のプレビューは現在テーマのみを切り替え、キャッシュは保持する', async () => {
		const { themeManager, isPreviewMode } = await loadThemeModule();

		themeManager.updateTheme(primaryTheme);
		const cachedTheme = window.localStorage.getItem('theme');
		const cachedThemeId = window.localStorage.getItem('themeId');

		themeManager.previewTheme(previewTheme);

		assert.strictEqual(themeManager.theme?.id, primaryTheme.id);
		assert.strictEqual(themeManager.currentTheme?.id, previewTheme.id);
		assert.strictEqual(themeManager.currentThemeId, previewTheme.id);
		assert.strictEqual(themeManager.isPreviewMode, true);
		assert.strictEqual(isPreviewMode.value, true);
		assert.strictEqual(document.documentElement.dataset.colorScheme, 'dark');
		assert.strictEqual(document.documentElement.style.getPropertyValue('--MI_THEME-accent'), themeManager.currentCompiledTheme?.accent);
		assert.strictEqual(window.localStorage.getItem('theme'), cachedTheme);
		assert.strictEqual(window.localStorage.getItem('themeId'), cachedThemeId);
	});

	test('プレビュー解除で元のテーマと DOM 状態が復元される', async () => {
		const { themeManager, isPreviewMode } = await loadThemeModule();

		themeManager.updateTheme(primaryTheme);
		const originalCompiledThemeColor = themeManager.currentCompiledTheme?.htmlThemeColor;

		themeManager.previewTheme(previewTheme);
		const previewCompiledThemeColor = themeManager.currentCompiledTheme?.htmlThemeColor;
		assert.strictEqual(themeManager.currentTheme?.id, previewTheme.id);
		assert.notStrictEqual(previewCompiledThemeColor, originalCompiledThemeColor);

		themeManager.clearPreview();

		assert.strictEqual(themeManager.theme?.id, primaryTheme.id);
		assert.strictEqual(themeManager.currentTheme?.id, primaryTheme.id);
		assert.strictEqual(themeManager.currentCompiledTheme?.htmlThemeColor, originalCompiledThemeColor);
		assert.strictEqual(themeManager.isPreviewMode, false);
		assert.strictEqual(isPreviewMode.value, false);
		assert.strictEqual(document.documentElement.dataset.colorScheme, 'light');
		assert.strictEqual(document.documentElement.style.getPropertyValue('--MI_THEME-accent'), themeManager.currentCompiledTheme?.accent);
		assert.strictEqual(document.head.querySelector('meta[name="theme-color"]')?.getAttribute('content'), originalCompiledThemeColor);
		assert.strictEqual(window.localStorage.getItem('themeId'), primaryTheme.id);
	});

	test('プレビュー中に通常テーマを更新するとプレビューを抜けて新しい通常テーマが適用される', async () => {
		const { themeManager, isPreviewMode } = await loadThemeModule();

		themeManager.updateTheme(primaryTheme);
		themeManager.previewTheme(previewTheme);
		themeManager.updateTheme(replacementTheme);

		assert.strictEqual(themeManager.theme?.id, replacementTheme.id);
		assert.strictEqual(themeManager.currentTheme?.id, replacementTheme.id);
		assert.strictEqual(themeManager.isPreviewMode, false);
		assert.strictEqual(isPreviewMode.value, false);
		assert.strictEqual(document.documentElement.dataset.colorScheme, 'dark');
		assert.strictEqual(document.documentElement.style.getPropertyValue('--MI_THEME-accent'), themeManager.currentCompiledTheme?.accent);
		assert.strictEqual(window.localStorage.getItem('themeId'), replacementTheme.id);
	});

	test('themeChanging と themeChanged はプレビュー適用と復帰のたびに発火する', async () => {
		const { themeManager } = await loadThemeModule();
		const events: string[] = [];

		themeManager.on('themeChanging', () => {
			events.push('themeChanging');
		});
		themeManager.on('themeChanged', () => {
			events.push('themeChanged');
		});

		themeManager.updateTheme(primaryTheme);
		themeManager.previewTheme(previewTheme);
		themeManager.clearPreview();

		assert.deepStrictEqual(events, [
			'themeChanging',
			'themeChanged',
			'themeChanging',
			'themeChanged',
			'themeChanging',
			'themeChanged',
		]);
	});

	test('skips startViewTransition on initial cold apply and uses it on subsequent theme switches', async () => {
		const startViewTransition = vi.fn((cb: () => Promise<void>) => {
			void cb();
			return { finished: Promise.resolve() };
		});
		Object.defineProperty(document, 'startViewTransition', {
			configurable: true,
			value: startViewTransition,
		});
		const { themeManager } = await loadThemeModule();

		themeManager.updateTheme(primaryTheme);
		assert.strictEqual(startViewTransition.mock.calls.length, 0);

		themeManager.updateTheme(replacementTheme);
		assert.strictEqual(startViewTransition.mock.calls.length, 1);

		themeManager.updateTheme(primaryTheme, { animate: false });
		assert.strictEqual(startViewTransition.mock.calls.length, 1);
		assert.strictEqual(window.localStorage.getItem('colorScheme'), 'light');
		assert.isNotNull(window.localStorage.getItem('themes:bootLight'));
		assert.isNotNull(window.localStorage.getItem('themes:bootDark'));
	});

	test('holds cached dark scheme on iOS cold launch and ignores background multitasking light probes', () => {
		vi.useFakeTimers();
		try {
			assert.strictEqual(isIOSWebKit({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X)' }), true);
			assert.strictEqual(isIOSWebKit({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 5 }), true);
			assert.strictEqual(isIOSWebKit({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 0 }), false);

			const coldIOS = resolveInitialSyncedDarkMode({
				prefersDark: false,
				storedDarkHint: true,
				isIOS: true,
			});
			assert.deepStrictEqual(coldIOS, {
				darkMode: true,
				holdInitialDarkForIOSSettle: true,
			});

			const media = Object.assign(new window.EventTarget(), { matches: false });
			let currentDark = coldIOS.darkMode;
			const applied: Array<{ darkMode: boolean; animate: boolean }> = [];
			let isHidden = false;
			Object.defineProperty(document, 'visibilityState', {
				configurable: true,
				get: () => isHidden ? 'hidden' : 'visible',
			});
			Object.defineProperty(document, 'hidden', {
				configurable: true,
				get: () => isHidden,
			});

			const controller = observeDeviceDarkMode({
				mediaQuery: media as unknown as MediaQueryList,
				holdInitialDarkForIOSSettle: coldIOS.holdInitialDarkForIOSSettle,
				isEnabled: () => true,
				getCurrentDarkMode: () => currentDark,
				onApply: (darkMode, meta) => {
					currentDark = darkMode;
					applied.push({ darkMode, animate: meta.animate });
				},
			});

			// iOS WebContent finishes delivering dark UITraitCollection shortly after launch: zero light flash
			media.matches = true;
			media.dispatchEvent(Object.assign(new window.Event('change'), { matches: true }));
			vi.advanceTimersByTime(600);
			assert.strictEqual(currentDark, true);
			assert.strictEqual(applied.length, 0);

			// Background multitasking light snapshot probe while hidden -> ignored
			isHidden = true;
			document.dispatchEvent(new window.Event('visibilitychange'));
			media.matches = false;
			media.dispatchEvent(Object.assign(new window.Event('change'), { matches: false }));
			vi.advanceTimersByTime(300);
			assert.strictEqual(currentDark, true);
			assert.strictEqual(applied.length, 0);

			// Returning from multitasking with transient false -> true trait bounce -> ignored
			isHidden = false;
			document.dispatchEvent(new window.Event('visibilitychange'));
			media.dispatchEvent(Object.assign(new window.Event('change'), { matches: false }));
			vi.advanceTimersByTime(30);
			media.matches = true;
			media.dispatchEvent(Object.assign(new window.Event('change'), { matches: true }));
			vi.advanceTimersByTime(300);
			assert.strictEqual(currentDark, true);
			assert.strictEqual(applied.length, 0);

			controller.dispose();
		} finally {
			vi.useRealTimers();
		}
	});
});
