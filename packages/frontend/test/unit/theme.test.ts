/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, assert, beforeEach, describe, test, vi } from 'vitest';
import type { Theme } from '@@/js/theme.js';
import { isIOSStandalonePWA, observeDeviceDarkMode } from '@@/js/device-dark-mode.js';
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
		themeManager.cacheBootTheme(replacementTheme);
		assert.strictEqual(document.documentElement.dataset.colorScheme, 'light');
		assert.isNotNull(window.localStorage.getItem('themes:bootDark'));

		themeManager.updateTheme(replacementTheme);
		assert.strictEqual(startViewTransition.mock.calls.length, 1);

		themeManager.updateTheme(primaryTheme, { animate: false });
		assert.strictEqual(startViewTransition.mock.calls.length, 1);
		assert.strictEqual(window.localStorage.getItem('colorScheme'), 'light');
		assert.strictEqual(window.localStorage.getItem('darkMode'), 'false');
		assert.isNotNull(window.localStorage.getItem('themes:bootLight'));
		assert.isNotNull(window.localStorage.getItem('themes:bootDark'));
	});

	test('ignores skipped ViewTransition ready and finished rejections and cleans up state', async () => {
		const rejections: unknown[] = [];
		const onUnhandled = (ev: PromiseRejectionEvent) => {
			rejections.push(ev.reason);
		};
		window.addEventListener('unhandledrejection', onUnhandled);
		try {
			for (const err of [
				new DOMException('Skipping view transition because document visibility state has become hidden.', 'InvalidStateError'),
				new DOMException('Transition was skipped', 'AbortError'),
			]) {
				Object.defineProperty(document, 'startViewTransition', {
					configurable: true,
					value: vi.fn((cb: () => Promise<void>) => {
						const ready = Promise.reject(err);
						const updateCallbackDone = Promise.resolve().then(cb);
						const finished = updateCallbackDone.then(() => Promise.reject(err));
						return { ready, updateCallbackDone, finished, skipTransition: vi.fn() };
					}),
				});
				const { themeManager } = await loadThemeModule();
				const events: string[] = [];
				themeManager.on('themeChanged', () => { events.push('themeChanged'); });

				themeManager.updateTheme(primaryTheme, { animate: false });
				events.length = 0;
				themeManager.updateTheme(replacementTheme);
				await new Promise(resolve => setTimeout(resolve, 20));
				assert.strictEqual(document.documentElement.classList.contains('_themeChanging_'), false);
				assert.deepStrictEqual(events, ['themeChanged']);
			}
			assert.deepStrictEqual(rejections, []);
		} finally {
			window.removeEventListener('unhandledrejection', onUnhandled);
		}
	});

	test('propagates real update callback errors from runViewTransition while cleaning up ThemeManager state', async () => {
		const { runViewTransition } = await import('@@/js/view-transition.js');
		const callbackErr = new Error('update boom');
		const fakeDoc = {
			startViewTransition: vi.fn((cb: () => Promise<void>) => {
				const updateCallbackDone = Promise.resolve().then(cb);
				const ready = Promise.reject(new DOMException('skipped', 'AbortError'));
				const finished = updateCallbackDone.then(() => {});
				return { ready, updateCallbackDone, finished, skipTransition: vi.fn() };
			}),
		};
		const { finished } = runViewTransition(fakeDoc as unknown as Document, () => { throw callbackErr; });
		let caught: unknown;
		try {
			await finished;
		} catch (err) {
			caught = err;
		}
		assert.strictEqual(caught, callbackErr);
	});

	test('filters out iOS standalone PWA exit-snapshot and spring-resume pulses while syncing genuine OS switches fast without focus gating', () => {
		vi.useFakeTimers();
		const hasFocusSpy = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
		try {
			assert.strictEqual(isIOSStandalonePWA({ userAgent: 'Mozilla/5.0 (iPhone)', standalone: true }), true);
			assert.strictEqual(isIOSStandalonePWA({ userAgent: 'Mozilla/5.0 (iPhone)', standalone: false }), false);

			const media = Object.assign(new window.EventTarget(), { matches: true });
			let currentDark = true;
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
				isIOSStandalone: true,
				isEnabled: () => true,
				getCurrentDarkMode: () => currentDark,
				onApply: (darkMode, meta) => {
					currentDark = darkMode;
					applied.push({ darkMode, animate: meta.animate });
				},
			});

			// 1. Swipe-out exit snapshot probe: .light fires while still 'visible', then app enters background within 120ms -> discarded
			media.matches = false;
			media.dispatchEvent(Object.assign(new window.Event('change'), { matches: false }));
			vi.advanceTimersByTime(120);
			isHidden = true;
			document.dispatchEvent(new window.Event('visibilitychange'));
			vi.advanceTimersByTime(2000);
			assert.strictEqual(currentDark, true);
			assert.strictEqual(applied.length, 0);

			// 1b. Kernel freezes WebContent mid-snapshot before visibilitychange(hidden): wall clock jumps 5s on thaw, then trait restores -> discarded
			isHidden = false;
			document.dispatchEvent(new window.Event('visibilitychange'));
			media.matches = true;
			media.dispatchEvent(Object.assign(new window.Event('change'), { matches: true }));
			vi.advanceTimersByTime(1000);
			media.matches = false;
			media.dispatchEvent(Object.assign(new window.Event('change'), { matches: false }));
			vi.setSystemTime(Date.now() + 5000);
			vi.advanceTimersByTime(340);
			assert.strictEqual(currentDark, true);
			assert.strictEqual(applied.length, 0);
			media.matches = true;
			media.dispatchEvent(Object.assign(new window.Event('change'), { matches: true }));
			vi.advanceTimersByTime(600);
			assert.strictEqual(currentDark, true);
			assert.strictEqual(applied.length, 0);

			// 2. Switching back from multitasking (OS still Dark): matchMedia lags at false for 400ms across iOS spring zoom before restoring true -> zero flash
			isHidden = true;
			document.dispatchEvent(new window.Event('visibilitychange'));
			media.matches = false;
			isHidden = false;
			document.dispatchEvent(new window.Event('visibilitychange'));
			vi.advanceTimersByTime(400);
			assert.strictEqual(currentDark, true);
			assert.strictEqual(applied.length, 0);
			media.matches = true;
			media.dispatchEvent(Object.assign(new window.Event('change'), { matches: true }));
			vi.advanceTimersByTime(1000);
			assert.strictEqual(currentDark, true);
			assert.strictEqual(applied.length, 0);

			// 3. Genuine OS switch Dark -> Light while hidden, then warm resume (even with hasFocus() === false and mid-flight focus event) -> syncs in ~500ms without ViewTransition
			isHidden = true;
			document.dispatchEvent(new window.Event('visibilitychange'));
			media.matches = false;
			isHidden = false;
			document.dispatchEvent(new window.Event('visibilitychange'));
			vi.advanceTimersByTime(250);
			window.dispatchEvent(new window.Event('focus'));
			vi.advanceTimersByTime(260);
			assert.strictEqual(currentDark, false);
			assert.deepStrictEqual(applied, [{ darkMode: false, animate: false }]);

			// 4. Genuine OS switch Light -> Dark while hidden, then warm resume -> snaps in ~100ms inside iOS open animation
			isHidden = true;
			document.dispatchEvent(new window.Event('visibilitychange'));
			media.matches = true;
			isHidden = false;
			document.dispatchEvent(new window.Event('visibilitychange'));
			vi.advanceTimersByTime(110);
			assert.strictEqual(currentDark, true);
			assert.deepStrictEqual(applied, [
				{ darkMode: false, animate: false },
				{ darkMode: true, animate: false },
			]);

			// 5. Genuine in-app Control Center toggle while continuously visible (>1.6s after resume) -> settles in ~340ms with smooth animation
			vi.advanceTimersByTime(2000);
			media.matches = false;
			media.dispatchEvent(Object.assign(new window.Event('change'), { matches: false }));
			vi.advanceTimersByTime(360);
			assert.strictEqual(currentDark, false);
			assert.deepStrictEqual(applied, [
				{ darkMode: false, animate: false },
				{ darkMode: true, animate: false },
				{ darkMode: false, animate: true },
			]);

			controller.dispose();
		} finally {
			hasFocusSpy.mockRestore();
			vi.useRealTimers();
		}
	});
});
