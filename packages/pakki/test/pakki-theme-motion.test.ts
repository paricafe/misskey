/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import './setup-runtime-i18n.js';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PakkiHostProvider } from '@/core/host-context.js';
import { setPakkiMotionEnabledGetter } from '@/core/pakki-motion.js';
import { createStandalonePakkiBridge } from '@/host/create-pakki-bridge.js';
import * as overlays from '@/overlays/PakkiOverlayHost.js';
import { commitPref, getPref, getStoreVal, setStoreVal, subscribeStoreKey } from '@/runtime/preferences.js';
import { applyPakkiDocumentState, initThemeRuntime, togglePakkiDarkMode } from '@/runtime/theme.js';
import { PakkiGlobalChrome } from '@/shell/PakkiGlobalChrome.js';
import { revealPakkiTheme } from '@/ui/pakki-theme-motion.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const doc = window.document;
const html = doc.documentElement;
const originalTransition = Object.getOwnPropertyDescriptor(doc, 'startViewTransition');
const originalFollow = getStoreVal('syncDeviceDarkMode');
const originalDark = getStoreVal('darkMode');
const media = Object.assign(new window.EventTarget(), { matches: false });
const start = vi.fn((update: () => Promise<void>) => ({
	finished: Promise.resolve().then(update),
	skipTransition: vi.fn(),
}));
let stop: () => void;

function systemMode(matches: boolean) {
	media.matches = matches;
	media.dispatchEvent(Object.assign(new window.Event('change'), { matches }));
}

describe('Pakki theme changes', () => {
	beforeEach(() => {
		media.matches = false;
		const matchMedia = window.matchMedia.bind(window);
		vi.spyOn(window, 'matchMedia').mockImplementation(query => query === '(prefers-color-scheme: dark)' ? media as MediaQueryList : matchMedia(query));
		Object.defineProperty(doc, 'startViewTransition', { configurable: true, value: start });
		setPakkiMotionEnabledGetter(() => true);
		setStoreVal('syncDeviceDarkMode', true);
		setStoreVal('darkMode', false);
		stop = initThemeRuntime(() => true);
	});

	afterEach(() => {
		stop();
		vi.restoreAllMocks();
		start.mockClear();
		if (originalTransition) Object.defineProperty(doc, 'startViewTransition', originalTransition);
		else Reflect.deleteProperty(doc, 'startViewTransition');
		setStoreVal('syncDeviceDarkMode', originalFollow);
		setStoreVal('darkMode', originalDark);
		setPakkiMotionEnabledGetter(null);
	});

	it('starts without animating and sweeps only actual changes, including resuming system mode', async () => {
		systemMode(false);
		expect(start).not.toHaveBeenCalled();
		systemMode(true);
		expect(html.dataset.colorScheme).toBe('light');
		expect(html.dataset.pakkiThemeSweep).toBe('true');
		await start.mock.results[0]!.value.finished;
		expect(html.dataset.colorScheme).toBe('dark');
		expect(html.dataset.pakkiThemeSweep).toBeUndefined();
		expect(html.classList.contains('_themeChanging_')).toBe(false);
		setStoreVal('syncDeviceDarkMode', false);
		systemMode(false);
		expect(start).toHaveBeenCalledTimes(1);
		setStoreVal('syncDeviceDarkMode', true);
		await start.mock.results[1]!.value.finished;
		expect(html.dataset.colorScheme).toBe('light');
	});

	it('keeps unrelated document attributes stable through a theme sweep', async () => {
		const changed = vi.fn();
		const observer = new window.MutationObserver(changed);
		observer.observe(html, {
			attributes: true, subtree: true,
			attributeFilter: ['data-ui', 'data-pakki-contrast', 'data-pakki-font', 'data-pakki-viewport', 'data-pakki-timeline-managed'],
		});
		try {
			await togglePakkiDarkMode();
			expect(html.dataset.colorScheme).toBe('dark');
			expect(observer.takeRecords()).toHaveLength(0);
			expect(changed).not.toHaveBeenCalled();
		} finally {
			observer.disconnect();
		}
	});

	it('discards a system change superseded before its update callback runs', async () => {
		const changed = vi.fn();
		const unsubscribe = subscribeStoreKey('darkMode', changed);
		try {
			systemMode(true);
			systemMode(false);
			await start.mock.results[0]!.value.finished;
			expect(changed).not.toHaveBeenCalled();
			expect(html.dataset.colorScheme).toBe('light');
		} finally {
			unsubscribe();
		}
	});

	it('keeps d confirmation, disabling system sync only when accepted and updating both settings sources', async () => {
		const bridge = createStandalonePakkiBridge();
		const el = doc.body.appendChild(doc.createElement('div'));
		const root = createRoot(el);
		const confirm = vi.spyOn(overlays, 'pakkiConfirm').mockResolvedValueOnce({ canceled: true }).mockResolvedValueOnce({ canceled: false });
		const press = (repeat = false) => window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'd', repeat }));
		try {
			act(() => root.render(createElement(PakkiHostProvider, { bridge }, createElement(PakkiGlobalChrome))));
			await act(async () => { press(); press(); });
			expect(confirm).toHaveBeenCalledTimes(1);
			expect(start).not.toHaveBeenCalled();
			expect(getPref('syncDeviceDarkMode')).toBe(true);
			await act(async () => { press(); });
			expect(confirm).toHaveBeenCalledTimes(2);
			expect(start).toHaveBeenCalledTimes(1);
			expect(getStoreVal('syncDeviceDarkMode')).toBe(false);
			expect(getPref('syncDeviceDarkMode')).toBe(false);
			expect(html.dataset.colorScheme).toBe('dark');
			await act(async () => { press(true); });
			expect(start).toHaveBeenCalledTimes(1);
			await act(async () => { press(); });
			expect(confirm).toHaveBeenCalledTimes(2);
			expect(start).toHaveBeenCalledTimes(2);
			expect(html.dataset.colorScheme).toBe('light');
		} finally {
			act(() => root.unmount());
			el.remove();
			bridge.dispose();
		}
	});

	it('preserves a clicked button origin and orders rapid reversals before removing the transition styles', async () => {
		const button = doc.body.appendChild(doc.createElement('button'));
		vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(new DOMRect(56, 104, 40, 40));
		const first = togglePakkiDarkMode(button);
		expect(html.style.getPropertyValue('--pakki-theme-point')).toBe('76px 124px');
		expect(html.dataset.pakkiThemeSweep).toBeUndefined();
		const second = togglePakkiDarkMode();
		expect(start.mock.results[0]!.value.skipTransition).toHaveBeenCalledOnce();
		await Promise.all([first, second]);
		expect(getStoreVal('darkMode')).toBe(false);
		expect(html.style.getPropertyValue('--pakki-theme-point')).toBe('');
		expect(html.dataset.pakkiThemeSweep).toBeUndefined();
		button.remove();
	});

	it('applies immediately with reduced motion, in hidden tabs and without view transitions', async () => {
		setPakkiMotionEnabledGetter(() => false);
		systemMode(true);
		expect(html.dataset.colorScheme).toBe('dark');
		setPakkiMotionEnabledGetter(() => true);
		const hidden = vi.spyOn(doc, 'hidden', 'get').mockReturnValue(true);
		await togglePakkiDarkMode();
		expect(html.dataset.colorScheme).toBe('light');
		hidden.mockRestore();
		Object.defineProperty(doc, 'startViewTransition', { value: undefined });
		await togglePakkiDarkMode();
		expect(html.dataset.colorScheme).toBe('dark');
		expect(start).not.toHaveBeenCalled();
	});

	it('restores transition state if the theme update itself fails', async () => {
		await expect(revealPakkiTheme(undefined, () => { throw new Error('apply'); })).rejects.toThrow('apply');
		expect(html.classList.contains('_themeChanging_')).toBe(false);
		expect(html.dataset.pakkiThemeSweep).toBeUndefined();
	});

	it('ignores skipped ViewTransition ready and finished rejections without swallowing callback InvalidStateError', async () => {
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
				Object.defineProperty(doc, 'startViewTransition', {
					configurable: true,
					value: vi.fn((update: () => Promise<void>) => {
						const ready = Promise.reject(err);
						const updateCallbackDone = Promise.resolve().then(update);
						const finished = updateCallbackDone.then(() => Promise.reject(err));
						return { ready, updateCallbackDone, finished, skipTransition: vi.fn() };
					}),
				});

				await expect(revealPakkiTheme(undefined, () => {
					html.dataset.colorScheme = 'dark';
				})).resolves.toBeUndefined();
				await new Promise(resolve => setTimeout(resolve, 10));
				expect(html.classList.contains('_themeChanging_')).toBe(false);
				expect(html.dataset.pakkiThemeSweep).toBeUndefined();
				expect(html.style.getPropertyValue('--pakki-theme-point')).toBe('');
				expect(html.dataset.colorScheme).toBe('dark');
			}

			Object.defineProperty(doc, 'startViewTransition', {
				configurable: true,
				value: vi.fn((update: () => Promise<void>) => {
					const ready = Promise.reject(new DOMException('Skipping view transition because document visibility state has become hidden.', 'InvalidStateError'));
					const updateCallbackDone = Promise.resolve().then(update);
					const finished = updateCallbackDone.then(() => Promise.reject(new DOMException('Transition was skipped', 'AbortError')));
					return { ready, updateCallbackDone, finished, skipTransition: vi.fn() };
				}),
			});
			systemMode(true);
			await new Promise(resolve => setTimeout(resolve, 20));
			expect(html.classList.contains('_themeChanging_')).toBe(false);
			expect(rejections).toEqual([]);

			const callbackErr = new DOMException('Real DOM state error', 'InvalidStateError');
			Object.defineProperty(doc, 'startViewTransition', {
				configurable: true,
				value: vi.fn((update: () => Promise<void>) => {
					const updateCallbackDone = Promise.resolve().then(update);
					const ready = updateCallbackDone.then(() => {});
					const finished = updateCallbackDone.then(() => {});
					return { ready, updateCallbackDone, finished, skipTransition: vi.fn() };
				}),
			});
			await expect(revealPakkiTheme(undefined, () => { throw callbackErr; })).rejects.toBe(callbackErr);
			expect(html.classList.contains('_themeChanging_')).toBe(false);
		} finally {
			window.removeEventListener('unhandledrejection', onUnhandled);
		}
	});

	it('applies device customCss over stale preference customCss and stays synced on pref updates', () => {
		try {
			commitPref('customCss', 'html { tab-size: 12; }');
			expect(getStoreVal('customCss')).toBe('html { tab-size: 12; }');
			expect(doc.getElementById('pakki-custom-css')?.textContent).toBe('html { tab-size: 12; }');

			setStoreVal('customCss', 'html { tab-size: 9; }');
			applyPakkiDocumentState({ isTimelineRoute: true });
			expect(doc.getElementById('pakki-custom-css')?.textContent).toBe('html { tab-size: 9; }');

			commitPref('autoSpacing', !getPref('autoSpacing'));
			expect(doc.getElementById('pakki-custom-css')?.textContent).toBe('html { tab-size: 9; }');
		} finally {
			commitPref('customCss', '');
			setStoreVal('customCss', '');
		}
	});

	it('suppresses iOS standalone PWA multitasking light bounces and syncs genuine background OS switches fast without focus gating', () => {
		vi.useFakeTimers();
		stop();
		Object.defineProperty(window.navigator, 'standalone', { value: true, configurable: true });
		const focusSpy = vi.spyOn(doc, 'hasFocus').mockReturnValue(false);
		let isHidden = false;
		const hiddenSpy = vi.spyOn(doc, 'hidden', 'get').mockImplementation(() => isHidden);
		const visSpy = vi.spyOn(doc, 'visibilityState', 'get').mockImplementation(() => isHidden ? 'hidden' : 'visible');
		try {
			media.matches = true;
			setStoreVal('darkMode', true);
			stop = initThemeRuntime(() => true);
			start.mockClear();
			expect(html.dataset.colorScheme).toBe('dark');
			expect(window.localStorage.getItem('colorScheme')).toBe('dark');

			// 1. Swipe out without window.blur while visibilityState is still 'visible', then enter background within 180ms -> discarded
			systemMode(false);
			vi.advanceTimersByTime(180);
			isHidden = true;
			doc.dispatchEvent(new window.Event('visibilitychange'));
			vi.advanceTimersByTime(3000);
			expect(getStoreVal('darkMode')).toBe(true);
			expect(html.dataset.colorScheme).toBe('dark');
			expect(window.localStorage.getItem('colorScheme')).toBe('dark');

			// 2. Resume to foreground with matchMedia lagging at false for 400ms across iOS spring zoom before restoring true -> zero flash
			isHidden = false;
			doc.dispatchEvent(new window.Event('visibilitychange'));
			vi.advanceTimersByTime(400);
			expect(getStoreVal('darkMode')).toBe(true);
			expect(html.dataset.colorScheme).toBe('dark');
			systemMode(true);
			vi.advanceTimersByTime(1000);
			expect(getStoreVal('darkMode')).toBe(true);
			expect(html.dataset.colorScheme).toBe('dark');
			expect(window.localStorage.getItem('colorScheme')).toBe('dark');
			expect(start).not.toHaveBeenCalled();

			// 3. Genuine OS switch Dark -> Light while backgrounded, then warm resume with hasFocus() === false -> settles in ~500ms without ViewTransition
			isHidden = true;
			doc.dispatchEvent(new window.Event('visibilitychange'));
			media.matches = false;
			isHidden = false;
			doc.dispatchEvent(new window.Event('visibilitychange'));
			vi.advanceTimersByTime(520);
			expect(getStoreVal('darkMode')).toBe(false);
			expect(html.dataset.colorScheme).toBe('light');
			expect(start).not.toHaveBeenCalled();

			// 4. Genuine OS switch Light -> Dark while backgrounded, then warm resume -> snaps in ~100ms without ViewTransition
			isHidden = true;
			doc.dispatchEvent(new window.Event('visibilitychange'));
			media.matches = true;
			isHidden = false;
			doc.dispatchEvent(new window.Event('visibilitychange'));
			vi.advanceTimersByTime(110);
			expect(getStoreVal('darkMode')).toBe(true);
			expect(html.dataset.colorScheme).toBe('dark');
			expect(start).not.toHaveBeenCalled();
		} finally {
			Reflect.deleteProperty(window.navigator as Navigator & { standalone?: boolean }, 'standalone');
			focusSpy.mockRestore();
			hiddenSpy.mockRestore();
			visSpy.mockRestore();
			vi.useRealTimers();
		}
	});
});
