/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { beforeEach, expect, test, vi } from 'vitest';
import { nextTick } from 'vue';

const mocks = vi.hoisted(() => ({
	loadFontStyle: vi.fn().mockResolvedValue(undefined),
	storage: new Map<string, string>(),
}));

vi.mock('@/utility/load-font.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@/utility/load-font.js')>();
	return {
		...actual,
		loadFontStyle: mocks.loadFontStyle,
	};
});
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

test('loads only the selected weight or size variant module and normalizes legacy bare multi-option storage keys', async () => {
	const { getDefaultFontSettings } = await import('@/utility/font-settings.js');
	const settings = getDefaultFontSettings();

	settings.value.fontFace = 'chillroundgothic';
	await nextTick();
	expect(mocks.loadFontStyle).toHaveBeenLastCalledWith('chillroundgothic_N');

	settings.value.fontFaceType = 'B';
	await nextTick();
	expect(document.documentElement.classList.contains('default-font-chillroundgothic_N')).toBe(false);
	expect(document.documentElement.classList.contains('default-font-chillroundgothic_B')).toBe(true);
	expect(mocks.loadFontStyle).toHaveBeenLastCalledWith('chillroundgothic_B');

	settings.value.fontFace = 'fusion-pixel';
	await nextTick();
	expect(document.documentElement.classList.contains('default-font-fusion-pixel_12')).toBe(true);
	expect(mocks.loadFontStyle).toHaveBeenLastCalledWith('fusion-pixel_12');

	settings.value.fontFaceType = '8';
	await nextTick();
	expect(document.documentElement.classList.contains('default-font-fusion-pixel_8')).toBe(true);
	expect(mocks.loadFontStyle).toHaveBeenLastCalledWith('fusion-pixel_8');

	const actualLoader = await vi.importActual<typeof import('@/utility/load-font.js')>('@/utility/load-font.js');
	expect(actualLoader.resolveFontStyleId('default')).toBeNull();
	expect(actualLoader.resolveFontStyleId('system-ui')).toBeNull();
	expect(actualLoader.resolveFontStyleId('chillroundgothic')).toBe('chillroundgothic_N');
	expect(actualLoader.resolveFontStyleId('chillroundgothic_')).toBe('chillroundgothic_N');
	expect(actualLoader.resolveFontStyleId('chillroundgothic_H')).toBe('chillroundgothic_N');
	expect(actualLoader.resolveFontStyleId('fusion-pixel')).toBe('fusion-pixel_12');
	expect(actualLoader.resolveFontStyleId('fusion-pixel_99')).toBe('fusion-pixel_12');
	expect(actualLoader.resolveFontStyleId('fusion-pixel_10')).toBe('fusion-pixel_10');

	mocks.storage.set('defaultFontFace', 'chillroundgothic');
	const legacyChill = getDefaultFontSettings();
	expect(legacyChill.value.fontFace).toBe('chillroundgothic');
	expect(legacyChill.value.fontFaceType).toBe('N');

	mocks.storage.set('defaultFontFace', 'fusion-pixel_');
	const legacyPixel = getDefaultFontSettings();
	expect(legacyPixel.value.fontFace).toBe('fusion-pixel');
	expect(legacyPixel.value.fontFaceType).toBe('12');
});

test('localizes and slices every custom Classic font preset into existing woff2 unicode-range chunks with zero external URLs', async () => {
	const { getDefaultFontSettings } = await import('@/utility/font-settings.js');
	const { resolveFontStyleId } = await vi.importActual<typeof import('@/utility/load-font.js')>('@/utility/load-font.js');

	const stylesDir = path.resolve(import.meta.dirname, '../../src/styles-font');
	const fontsDir = path.resolve(import.meta.dirname, '../../../backend/assets/fonts');

	const settings = getDefaultFontSettings();
	for (const font of settings.value.fontList) {
		settings.value.fontFace = font.id;
		await nextTick();
		const options = settings.value.availableTypes;
		const candidateIds = options.length === 0
			? [font.id]
			: options.map((opt) => `${font.id}_${opt.id}`);

		for (const candidateId of candidateIds) {
			const resolved = resolveFontStyleId(candidateId);
			if (resolved === null) continue;
			const scssPath = path.join(stylesDir, `${resolved}.scss`);
			expect(fs.existsSync(scssPath)).toBe(true);
			const scssText = fs.readFileSync(scssPath, 'utf8');
			expect(scssText).toContain(`html.default-font-${resolved}`);
		}
	}

	const scssFiles = fs.readdirSync(stylesDir).filter((f) => f.endsWith('.scss'));
	expect(scssFiles.length).toBeGreaterThanOrEqual(19);

	let totalFontFaces = 0;
	for (const file of scssFiles) {
		const scssText = fs.readFileSync(path.join(stylesDir, file), 'utf8');
		expect(scssText).not.toMatch(/https?:\/\//i);
		expect(scssText).not.toMatch(/@import\s+url\(/i);
		expect(scssText).not.toContain('.ttf');

		for (const match of scssText.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
			totalFontFaces += 1;
			const body = match[1];
			expect(body).toMatch(/font-display:\s*swap\b/i);
			expect(body).toMatch(/unicode-range:\s*U\+/i);
			const urlMatch = body.match(/url\(['"]\/static-assets\/fonts\/([^'"]+\/chunks\/[0-9a-f]{32,64}\.woff2)['"]\)/i);
			expect(urlMatch).not.toBeNull();
			expect(fs.existsSync(path.join(fontsDir, urlMatch![1]))).toBe(true);
		}
	}
	expect(totalFontFaces).toBeGreaterThan(2000);

	for (const entry of fs.readdirSync(fontsDir, { withFileTypes: true })) {
		if (!entry.isDirectory()) continue;
		const familyDir = path.join(fontsDir, entry.name);
		if (!fs.existsSync(path.join(familyDir, 'chunks'))) continue;
		const hasLicense = fs.existsSync(path.join(familyDir, 'OFL.txt'))
			|| fs.existsSync(path.join(familyDir, 'LICENSE.txt'));
		expect(hasLicense).toBe(true);
	}
});
