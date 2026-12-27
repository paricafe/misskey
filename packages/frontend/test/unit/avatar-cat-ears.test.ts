/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test } from 'vitest';
import { cleanup, render } from '@testing-library/vue';
import MkAvatar from '@/components/global/MkAvatar.vue';
import { preferState } from '../setup.unit.js';

function makeCatUser(isCat: boolean) {
	return {
		id: 'cat-1',
		username: 'nyan',
		host: null,
		name: 'Nyan',
		avatarUrl: 'https://media.misskey.test/nyan.webp',
		avatarBlurhash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
		avatarDecorations: [],
		isCat,
		isBot: false,
		emojis: {},
		onlineStatus: 'online',
		badgeRoles: [],
	} as never;
}

describe('MkAvatar cat ear layering', () => {
	const initialHighQualityPlaceholders = preferState.enableHighQualityImagePlaceholders;

	afterEach(() => {
		preferState.enableHighQualityImagePlaceholders = initialHighQualityPlaceholders;
		cleanup();
	});

	test.each([true, false])('orders cat ears behind avatar image, decorations, and online indicator (blurhash=%s)', (useBlurhash) => {
		preferState.enableHighQualityImagePlaceholders = useBlurhash;

		const view = render(MkAvatar, {
			props: {
				user: makeCatUser(true),
				indicator: true,
				forceShowDecoration: true,
				decorations: [{
					url: 'https://media.misskey.test/deco.png',
					angle: 0.25,
					flipH: true,
					offsetX: 0.1,
					offsetY: -0.2,
				}],
			},
			global: {
				directives: {
					'user-preview': {},
					tooltip: {},
				},
			},
		});

		const root = view.container.firstElementChild as HTMLElement;
		const children = Array.from(root.children) as HTMLElement[];
		expect(children.length).toBe(4);

		const [earsEl, avatarLayerEl, indicatorEl, decorationEl] = children;
		expect(earsEl.children.length).toBe(2);
		expect(earsEl.querySelector('img')).toBeNull();

		if (useBlurhash) {
			expect(avatarLayerEl.tagName).toBe('DIV');
			expect(avatarLayerEl.querySelector('img')?.getAttribute('src')).toBe('https://media.misskey.test/nyan.webp');
		} else {
			expect(avatarLayerEl.tagName).toBe('IMG');
			expect(avatarLayerEl.getAttribute('src')).toBe('https://media.misskey.test/nyan.webp');
		}

		expect(earsEl.compareDocumentPosition(avatarLayerEl) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
		expect(avatarLayerEl.compareDocumentPosition(indicatorEl) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
		expect(avatarLayerEl.compareDocumentPosition(decorationEl) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);

		expect(decorationEl.tagName).toBe('IMG');
		expect(decorationEl.getAttribute('src')).toBe('https://media.misskey.test/deco.png');
		expect(decorationEl.style.rotate).toBe('90deg');
		expect(decorationEl.style.scale).toBe('-1 1');
		expect(decorationEl.style.translate).toBe('10% -20%');
	});

	test('omits cat ears container when user is not flagged as cat', () => {
		preferState.enableHighQualityImagePlaceholders = true;

		const view = render(MkAvatar, {
			props: {
				user: makeCatUser(false),
			},
			global: {
				directives: {
					'user-preview': {},
					tooltip: {},
				},
			},
		});

		const root = view.container.firstElementChild as HTMLElement;
		expect(root.children.length).toBe(1);
		expect(root.firstElementChild?.tagName).toBe('DIV');
		expect(root.firstElementChild?.querySelector('img')?.getAttribute('src')).toBe('https://media.misskey.test/nyan.webp');
	});
});
