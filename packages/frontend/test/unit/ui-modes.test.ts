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
