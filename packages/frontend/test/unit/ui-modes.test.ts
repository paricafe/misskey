/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';
import { openInstanceMenu } from '@/ui/_common_/common.js';

const uiModeSpies = vi.hoisted(() => ({
	setItem: vi.fn(),
	removeItem: vi.fn(),
	unisonReload: vi.fn(),
}));

vi.mock('@/local-storage.js', () => ({
	miLocalStorage: {
		getItem: vi.fn(() => null),
		setItem: uiModeSpies.setItem,
		removeItem: uiModeSpies.removeItem,
	},
}));

vi.mock('@/utility/unison-reload.js', () => ({
	unisonReload: uiModeSpies.unisonReload,
}));

afterEach(() => {
	uiModeSpies.setItem.mockReset();
	uiModeSpies.removeItem.mockReset();
	uiModeSpies.unisonReload.mockReset();
	document.getElementById('splash')?.remove();
	document.getElementById('ui-switch-splash-style')?.remove();
	vi.restoreAllMocks();
});

describe('ui-modes', () => {
	test('maps raw ui storage values, normalizes pakki-standalone, and switches cleanly', async () => {
		const { createSwitchUiMenuItems, getCurrentUiMode, switchUiMode } = await import('@/ui/ui-modes.js');

		expect(getCurrentUiMode(null)).toBe('default');
		expect(getCurrentUiMode('default')).toBe('default');
		expect(getCurrentUiMode('deck')).toBe('deck');
		expect(getCurrentUiMode('pakki')).toBe('pakki');
		expect(getCurrentUiMode('pakki-standalone')).toBe('pakki');

		const items = createSwitchUiMenuItems('pakki');
		expect(items).toHaveLength(3);
		expect(items.map((item) => 'active' in item ? item.active : false)).toEqual([false, false, true]);

		const standaloneItems = createSwitchUiMenuItems('pakki-standalone');
		expect(standaloneItems).toHaveLength(3);
		expect(standaloneItems.map((item) => 'active' in item ? item.active : false)).toEqual([false, false, true]);

		const replaceStateSpy = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});

		switchUiMode('pakki');
		expect(document.getElementById('splash')?.getAttribute('data-ui-switch-splash')).toBe('true');
		expect(uiModeSpies.removeItem).toHaveBeenCalledWith('ui_temp');
		expect(uiModeSpies.removeItem).toHaveBeenCalledWith('pakkiBetaNoticeSeen');
		expect(uiModeSpies.setItem).toHaveBeenCalledWith('ui', 'pakki');
		expect(replaceStateSpy).toHaveBeenCalledWith(null, '', '/');
		expect(uiModeSpies.unisonReload).toHaveBeenCalledWith('/', true);

		switchUiMode('default');
		expect(uiModeSpies.setItem).toHaveBeenCalledWith('ui', 'default');
		expect(uiModeSpies.removeItem).toHaveBeenCalledWith('pakkiBootTheme');
		expect(uiModeSpies.unisonReload).toHaveBeenCalledTimes(2);
		expect(uiModeSpies.unisonReload).toHaveBeenLastCalledWith('/', true);
	});

	test('ignores re-entrant switchUiMode calls while async history rewind is pending', async () => {
		const { registerUiSwitchHistoryRewind, switchUiMode } = await import('@/ui/ui-modes.js');
		const rewindRef: { release: (() => void) | null } = { release: null };
		const rewindSpy = vi.fn((onReady: () => void) => {
			rewindRef.release = onReady;
		});
		registerUiSwitchHistoryRewind(rewindSpy);
		try {
			switchUiMode('pakki');
			switchUiMode('default');
			expect(rewindSpy).toHaveBeenCalledTimes(1);
			expect(document.getElementById('splash')?.getAttribute('data-ui-switch-splash')).toBe('true');
			expect(uiModeSpies.unisonReload).not.toHaveBeenCalled();

			rewindRef.release?.();
			expect(uiModeSpies.unisonReload).toHaveBeenCalledTimes(1);
			expect(uiModeSpies.unisonReload).toHaveBeenCalledWith('/', true);

			// BFCache cycle (pagehide -> pageshow with persisted=true) cleans up the switch splash overlay.
			window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: true }));
			expect(document.getElementById('splash')).not.toBeNull();
			window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
			expect(document.getElementById('splash')).toBeNull();
		} finally {
			registerUiSwitchHistoryRewind(null);
		}
	});

	test('cancels late rewind navigation after splash timeout expires', async () => {
		vi.useFakeTimers();
		const { registerUiSwitchHistoryRewind, switchUiMode } = await import('@/ui/ui-modes.js');
		const rewindCallbacks: Array<() => void> = [];
		registerUiSwitchHistoryRewind((onReady) => {
			rewindCallbacks.push(onReady);
		});
		try {
			switchUiMode('pakki');
			expect(rewindCallbacks).toHaveLength(1);

			// Advance past 10s splash safety timeout.
			vi.advanceTimersByTime(10_100);
			expect(document.getElementById('splash')).toBeNull();

			// Late rewind completion from the timed-out attempt must NOT trigger navigation.
			rewindCallbacks[0]?.();
			expect(uiModeSpies.unisonReload).not.toHaveBeenCalled();
		} finally {
			registerUiSwitchHistoryRewind(null);
			vi.useRealTimers();
		}
	});

	test('cleans up switch splash and lock when storage or reload throws', async () => {
		const { switchUiMode } = await import('@/ui/ui-modes.js');
		uiModeSpies.setItem.mockImplementationOnce(() => {
			throw new Error('storage full');
		});
		expect(() => switchUiMode('pakki')).toThrow('storage full');
		expect(document.getElementById('splash')).toBeNull();

		uiModeSpies.unisonReload.mockImplementationOnce(() => {
			throw new Error('nav aborted');
		});
		expect(() => switchUiMode('pakki')).toThrow('nav aborted');
		expect(document.getElementById('splash')).toBeNull();

		// Lock is released so a subsequent retry succeeds.
		switchUiMode('default');
		expect(uiModeSpies.unisonReload).toHaveBeenLastCalledWith('/', true);
	});

	test('uses cached pakkiBootTheme colors only when matching active color scheme and syncs colorScheme on switch', async () => {
		const { showUiSwitchSplash, hideUiSwitchSplash } = await import('@@/js/ui-switch-splash.js');
		const { switchUiMode } = await import('@/ui/ui-modes.js');
		localStorage.setItem('colorScheme', 'dark');
		localStorage.setItem('pakkiBootTheme', JSON.stringify({
			id: 'pakki-dark-low',
			colorScheme: 'dark',
			contrast: 'low',
			bg: '#18181c',
			fg: '#d0d0d8',
			accent: '#9a9aa8',
			htmlThemeColor: '#18181c',
		}));
		try {
			showUiSwitchSplash('pakki');
			const splash = document.getElementById('splash');
			const spinner = document.getElementById('splashSpinner');
			expect(splash?.style.backgroundColor).toBe('#18181c');
			expect(spinner?.style.color).toBe('#9a9aa8');

			// Active document light mode overrides stale dark pakkiBootTheme and falls back to light neutral palette.
			document.documentElement.dataset.colorScheme = 'light';
			showUiSwitchSplash('pakki');
			expect(document.getElementById('splash')?.style.backgroundColor).toBe('#f8f8fa');

			// Switching from Classic dark mode to Pakki syncs document colorScheme into localStorage.
			document.documentElement.dataset.colorScheme = 'dark';
			uiModeSpies.setItem.mockClear();
			switchUiMode('pakki');
			expect(uiModeSpies.setItem).toHaveBeenCalledWith('colorScheme', 'dark');
		} finally {
			hideUiSwitchSplash();
			delete document.documentElement.dataset.colorScheme;
			localStorage.removeItem('pakkiBootTheme');
			localStorage.removeItem('colorScheme');
		}
	});

	test('includes switchUi submenu and ads entry in instance menu', () => {
		const popupSpy = vi.spyOn(os, 'popupMenu').mockImplementation(() => ({ dispose: vi.fn() }) as never);
		try {
			const fakeEvent = { target: null, currentTarget: null } as unknown as PointerEvent;
			openInstanceMenu(fakeEvent);
			expect(popupSpy).toHaveBeenCalledOnce();
			const menuItems = popupSpy.mock.calls[0]?.[0] ?? [];
			expect(menuItems.some((item) => item && 'to' in item && item.to === '/ads')).toBe(true);
			const switchUiItem = menuItems.find((item) => item && 'text' in item && item.text === i18n.ts.switchUi);
			expect(switchUiItem).toBeDefined();
			expect(switchUiItem && 'children' in switchUiItem ? switchUiItem.children?.length : 0).toBe(3);
		} finally {
			popupSpy.mockRestore();
		}
	});
});
