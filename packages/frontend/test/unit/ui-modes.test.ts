/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { beforeEach, describe, expect, test, vi } from 'vitest';

const reloadSpy = vi.fn();

vi.mock('@/utility/unison-reload.js', () => ({
	unisonReload: () => reloadSpy(),
}));

import { UI_MODES, createSwitchUiMenuItems, getCurrentUiMode, switchUiMode } from '@/ui/ui-modes.js';

describe('ui-modes', () => {
	beforeEach(() => {
		window.localStorage.clear();
		window.history.replaceState({}, '', '/');
		reloadSpy.mockReset();
	});

	test('normalizes known UI modes and falls back to default', () => {
		expect(UI_MODES).toEqual(['default', 'deck', 'pakki', 'pakki-standalone']);
		expect(getCurrentUiMode('default')).toBe('default');
		expect(getCurrentUiMode('deck')).toBe('deck');
		expect(getCurrentUiMode('pakki')).toBe('pakki');
		expect(getCurrentUiMode('pakki-standalone')).toBe('pakki-standalone');
		expect(getCurrentUiMode(null)).toBe('default');
		expect(getCurrentUiMode('unknown')).toBe('default');
	});

	test('builds 4 switch menu items with exact active flag', () => {
		const items = createSwitchUiMenuItems('pakki-standalone');
		expect(items).toHaveLength(4);
		expect(items.map((item) => ('active' in item ? item.active : false))).toEqual([false, false, false, true]);
	});

	test('switchUiMode stores target, clears pakkiBootTheme when returning to classic Vue, strips query overrides, and reloads', () => {
		window.localStorage.setItem('pakkiBootTheme', '{"bg":"#0c0c0e"}');
		window.history.replaceState({}, '', '/timeline?ui=pakki&pakki=standalone&tab=local');

		switchUiMode('default');

		expect(window.localStorage.getItem('ui')).toBe('default');
		expect(window.localStorage.getItem('pakkiBootTheme')).toBeNull();
		expect(window.location.search).toBe('?tab=local');
		expect(reloadSpy).toHaveBeenCalledTimes(1);
	});

	test('switchUiMode keeps pakkiBootTheme when switching between pakki modes', () => {
		window.localStorage.setItem('pakkiBootTheme', '{"bg":"#0c0c0e"}');

		switchUiMode('pakki');

		expect(window.localStorage.getItem('ui')).toBe('pakki');
		expect(window.localStorage.getItem('pakkiBootTheme')).toBe('{"bg":"#0c0c0e"}');
		expect(reloadSpy).toHaveBeenCalledTimes(1);
	});
});
