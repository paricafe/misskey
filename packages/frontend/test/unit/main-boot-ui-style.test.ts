/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { resolveMainBootUiStyle } from '@/boot/resolve-ui-style.js';

describe('resolveMainBootUiStyle', () => {
	test('lets explicit ?ui= override visitor fallback and ?zen', () => {
		expect(resolveMainBootUiStyle({
			defaultUi: 'universal',
			hasAccount: false,
			searchParams: new URLSearchParams('ui=deck'),
			pathname: '/',
			useSimpleUiForNonRootPages: false,
		})).toBe('deck');

		expect(resolveMainBootUiStyle({
			defaultUi: 'universal',
			hasAccount: true,
			searchParams: new URLSearchParams('zen=1&ui=deck'),
			pathname: '/',
			useSimpleUiForNonRootPages: false,
		})).toBe('deck');
	});

	test('falls back from deck to zen on non-root pages when useSimpleUiForNonRootPages is enabled', () => {
		expect(resolveMainBootUiStyle({
			defaultUi: 'deck',
			hasAccount: true,
			searchParams: new URLSearchParams(''),
			pathname: '/notes/abc',
			useSimpleUiForNonRootPages: true,
		})).toBe('zen');

		expect(resolveMainBootUiStyle({
			defaultUi: 'deck',
			hasAccount: true,
			searchParams: new URLSearchParams(''),
			pathname: '/',
			useSimpleUiForNonRootPages: true,
		})).toBe('deck');

		// Explicit ?ui=deck still wins over deck.useSimpleUiForNonRootPages.
		expect(resolveMainBootUiStyle({
			defaultUi: 'deck',
			hasAccount: true,
			searchParams: new URLSearchParams('ui=deck'),
			pathname: '/notes/abc',
			useSimpleUiForNonRootPages: true,
		})).toBe('deck');
	});

	test('defaults unauthenticated visitors to visitor unless ?zen or ?ui is set', () => {
		expect(resolveMainBootUiStyle({
			defaultUi: 'deck',
			hasAccount: false,
			searchParams: new URLSearchParams(''),
			pathname: '/',
			useSimpleUiForNonRootPages: true,
		})).toBe('visitor');

		expect(resolveMainBootUiStyle({
			defaultUi: 'universal',
			hasAccount: false,
			searchParams: new URLSearchParams('zen'),
			pathname: '/',
			useSimpleUiForNonRootPages: false,
		})).toBe('zen');
	});
});
