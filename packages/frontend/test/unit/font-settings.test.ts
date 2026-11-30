/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { beforeEach, expect, test, vi } from 'vitest';
import { nextTick } from 'vue';

const mocks = vi.hoisted(() => ({
	loadFontStyle: vi.fn().mockResolvedValue(undefined),
	storage: new Map<string, string>(),
}));

vi.mock('@/utility/load-font.js', () => ({ loadFontStyle: mocks.loadFontStyle }));
vi.mock('@/local-storage.js', () => ({
	miLocalStorage: {
		getItem: (key: string) => mocks.storage.get(key) ?? null,
		setItem: (key: string, value: string) => mocks.storage.set(key, value),
		removeItem: (key: string) => mocks.storage.delete(key),
	},
}));
vi.mock('@/i18n.js', () => ({
	i18n: {
		ts: {
			default: 'Default',
			useSystemFont: 'System UI',
		},
	},
}));

beforeEach(() => {
	mocks.storage.clear();
	mocks.loadFontStyle.mockClear();
	document.documentElement.className = '';
});

test('uses Misskey default above system font by default and clears override when reset to default', async () => {
	const { getDefaultFontSettings } = await import('@/utility/font-settings.js');
	const settings = getDefaultFontSettings();

	expect(settings.value.fontList[0]).toEqual({ id: 'default', name: 'Default' });
	expect(settings.value.fontList[1]).toEqual({ id: 'system-ui', name: 'System UI' });
	expect(settings.value.fontFace).toBe('default');

	settings.value.fontFace = 'system-ui';
	await nextTick();
	expect(document.documentElement.classList.contains('default-font-system-ui')).toBe(true);
	expect(mocks.storage.get('defaultFontFace')).toBe('system-ui');

	mocks.loadFontStyle.mockClear();
	settings.value.fontFace = 'default';
	await nextTick();
	expect(document.documentElement.classList.contains('default-font-system-ui')).toBe(false);
	expect(document.documentElement.classList.contains('default-font-default')).toBe(false);
	expect(mocks.storage.has('defaultFontFace')).toBe(false);
	expect(mocks.loadFontStyle).not.toHaveBeenCalled();

	settings.value.fontFace = 'chillroundgothic';
	await nextTick();
	expect(document.documentElement.classList.contains('default-font-chillroundgothic_N')).toBe(true);

	mocks.loadFontStyle.mockClear();
	settings.value.fontFace = 'default';
	await nextTick();
	expect(settings.value.fontFaceType).toBe('');
	expect(document.documentElement.classList.contains('default-font-chillroundgothic_N')).toBe(false);
	expect(document.documentElement.classList.contains('default-font-default')).toBe(false);
	expect(mocks.storage.has('defaultFontFace')).toBe(false);
	expect(mocks.loadFontStyle).not.toHaveBeenCalled();
});

test('reapplies a multi-option font after switching to a single-option font and back', async () => {
	const { getDefaultFontSettings } = await import('@/utility/font-settings.js');
	const settings = getDefaultFontSettings();

	settings.value.fontFace = 'chillroundgothic';
	await nextTick();
	expect(document.documentElement.classList.contains('default-font-chillroundgothic_N')).toBe(true);
	expect(mocks.storage.get('defaultFontFace')).toBe('chillroundgothic_N');

	settings.value.fontFace = 'lxgw-wenkai';
	await nextTick();
	expect(document.documentElement.classList.contains('default-font-lxgw-wenkai')).toBe(true);
	expect(settings.value.fontFaceType).toBe('');

	settings.value.fontFace = 'chillroundgothic';
	await nextTick();
	expect(document.documentElement.classList.contains('default-font-chillroundgothic_N')).toBe(true);
	expect(mocks.storage.get('defaultFontFace')).toBe('chillroundgothic_N');
});
