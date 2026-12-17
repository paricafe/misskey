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

	it('ignores iOS background multitasking light-snapshot probes and silently syncs genuine changes on resume', () => {
		vi.useFakeTimers();
		let isHidden = false;
		const hiddenSpy = vi.spyOn(doc, 'hidden', 'get').mockImplementation(() => isHidden);
		const visSpy = vi.spyOn(doc, 'visibilityState', 'get').mockImplementation(() => isHidden ? 'hidden' : 'visible');
		try {
			setStoreVal('darkMode', true);
			media.matches = true;
			applyPakkiDocumentState({ isTimelineRoute: true });
			start.mockClear();
			expect(html.dataset.colorScheme).toBe('dark');
			expect(window.localStorage.getItem('colorScheme')).toBe('dark');

			// Simulate iOS willResignActive (window blur) -> bogus light trait probe -> entering background
			window.dispatchEvent(new window.Event('blur'));
			systemMode(false);
			expect(getStoreVal('darkMode')).toBe(true);
			expect(html.dataset.colorScheme).toBe('dark');
			expect(window.localStorage.getItem('colorScheme')).toBe('dark');

			isHidden = true;
			doc.dispatchEvent(new window.Event('visibilitychange'));
			systemMode(false);
			vi.advanceTimersByTime(500);
			expect(getStoreVal('darkMode')).toBe(true);
			expect(html.dataset.colorScheme).toBe('dark');
			expect(window.localStorage.getItem('colorScheme')).toBe('dark');
			expect(start).not.toHaveBeenCalled();

			// Simulate returning from iOS multitasking with transient false -> true trait sync
			isHidden = false;
			doc.dispatchEvent(new window.Event('visibilitychange'));
			window.dispatchEvent(new window.Event('focus'));
			systemMode(false);
			vi.advanceTimersByTime(40);
			systemMode(true);
			vi.advanceTimersByTime(300);
			expect(getStoreVal('darkMode')).toBe(true);
			expect(html.dataset.colorScheme).toBe('dark');
			expect(window.localStorage.getItem('colorScheme')).toBe('dark');
			expect(start).not.toHaveBeenCalled();

			// Simulate user genuinely changing OS to light mode while app was hidden, then resuming
			isHidden = true;
			doc.dispatchEvent(new window.Event('visibilitychange'));
			media.matches = false;
			isHidden = false;
			doc.dispatchEvent(new window.Event('visibilitychange'));
			vi.advanceTimersByTime(200);
			expect(getStoreVal('darkMode')).toBe(false);
			expect(html.dataset.colorScheme).toBe('light');
			expect(start).not.toHaveBeenCalled();
		} finally {
			hiddenSpy.mockRestore();
			visSpy.mockRestore();
			vi.useRealTimers();
		}
	});
});
