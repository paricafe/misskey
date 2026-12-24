/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getEmojiSpriteCssPosition } from '@@/js/emoji-sprite-layout.js';
import { resetEmojiSpriteLoaderForTest } from '@@/js/emoji-sprite-loader.js';
import { PakkiEmojiPickerSection } from '../src/emoji/PakkiEmojiPickerSection.js';
import { buildPakkiCustomEmojiCatalog } from '../src/emoji/emoji-catalog.js';
import type * as Misskey from 'misskey-js';

type FakeImageInstance = {
	src: string;
	decoding: string;
	onload: (() => void) | null;
	onerror: (() => void) | null;
};

describe('PakkiEmojiPickerSection sprite rendering', () => {
	const roots: Root[] = [];
	const containers: HTMLElement[] = [];
	const createdImages: FakeImageInstance[] = [];

	beforeEach(() => {
		createdImages.length = 0;
		resetEmojiSpriteLoaderForTest();
		vi.stubGlobal('Image', class FakeImage {
			public decoding = '';
			public onload: (() => void) | null = null;
			public onerror: (() => void) | null = null;
			private _src = '';
			constructor() {
				createdImages.push(this);
			}
			get src() {
				return this._src;
			}
			set src(value: string) {
				this._src = value;
			}
		});
	});

	afterEach(() => {
		for (const root of roots.splice(0)) {
			act(() => root.unmount());
		}
		for (const el of containers.splice(0)) {
			el.remove();
		}
		resetEmojiSpriteLoaderForTest();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it('renders 1:1 sprite tiles, upgrades on focus with zero flicker, and falls back to img on 404', () => {
		const emojis: Misskey.entities.EmojiSimple[] = [
			{ name: 'alpha', category: 'Group', aliases: [], url: 'https://example.com/alpha.gif' },
			{ name: 'beta', category: 'Group', aliases: [], url: 'https://example.com/beta.png' },
		];
		const catalog = buildPakkiCustomEmojiCatalog(emojis);
		const alphaEntry = catalog.spriteLayout.entriesByName.get('alpha')!;
		const betaEntry = catalog.spriteLayout.entriesByName.get('beta')!;
		const expectedPos = getEmojiSpriteCssPosition(betaEntry);

		const container = window.document.createElement('div');
		window.document.body.appendChild(container);
		containers.push(container);
		const root = createRoot(container);
		roots.push(root);

		act(() => {
			root.render(createElement(PakkiEmojiPickerSection, {
				emojis: [':alpha:', ':beta:'],
				initialShown: true,
				hasChildSection: false,
				customEmojisMap: catalog.customEmojisMap,
				spriteLayout: catalog.spriteLayout,
				onChosen: () => {},
			}, 'Group'));
		});

		expect(createdImages).toHaveLength(1);
		expect(createdImages[0]!.src).toBe(alphaEntry.sheetUrl);

		const body = container.querySelector('section > div')!;
		expect(body.querySelectorAll('img')).toHaveLength(0);
		const tiles = body.querySelectorAll<HTMLElement>('button[data-emoji] > span > span');
		expect(tiles).toHaveLength(2);
		expect(tiles[1]!.style.backgroundImage).toContain(betaEntry.sheetUrl);
		expect(tiles[1]!.style.backgroundSize).toBe(expectedPos.backgroundSize);
		expect(tiles[1]!.style.backgroundPosition).toBe(expectedPos.backgroundPosition);

		const alphaBtn = body.querySelector<HTMLButtonElement>('button[data-emoji=":alpha:"]')!;
		act(() => {
			alphaBtn.dispatchEvent(new window.FocusEvent('focusin', { bubbles: true }));
		});
		const liveImg = alphaBtn.querySelector('img')!;
		expect(liveImg).not.toBeNull();
		expect(liveImg.style.opacity).toBe('0');
		expect(tiles[0]!.style.opacity).toBe('1');

		act(() => {
			liveImg.dispatchEvent(new window.Event('load'));
		});
		expect(liveImg.style.opacity).toBe('1');
		expect(tiles[0]!.style.opacity).toBe('0');

		act(() => {
			alphaBtn.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }));
			alphaBtn.dispatchEvent(new window.MouseEvent('mouseout', { bubbles: true }));
		});
		expect(alphaBtn.querySelector('img')).not.toBeNull();
		expect(alphaBtn.querySelector('img')!.style.opacity).toBe('1');

		const betaBtn = body.querySelector<HTMLButtonElement>('button[data-emoji=":beta:"]')!;
		act(() => {
			betaBtn.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }));
		});
		const betaLiveImg = betaBtn.querySelector('img')!;
		act(() => {
			betaLiveImg.dispatchEvent(new window.Event('load'));
		});
		act(() => {
			betaBtn.dispatchEvent(new window.MouseEvent('mouseout', { bubbles: true }));
		});
		expect(alphaBtn.querySelector('img')!.style.opacity).toBe('1');
		expect(tiles[0]!.style.opacity).toBe('0');
		expect(betaBtn.querySelector('img')!.style.opacity).toBe('1');

		act(() => {
			createdImages[0]!.onerror?.();
		});
		expect(body.querySelectorAll('button[data-emoji] > span > span')).toHaveLength(0);
		expect(body.querySelectorAll('button[data-emoji] img')).toHaveLength(2);
	});

	it('unmounts retained live animated img when sheet finishes loading and resets opacity on re-hover', () => {
		const emojis: Misskey.entities.EmojiSimple[] = [
			{ name: 'warm', category: 'Warm', aliases: [], url: 'https://example.com/warm.gif' },
		];
		const catalog = buildPakkiCustomEmojiCatalog(emojis);
		const container = window.document.createElement('div');
		window.document.body.appendChild(container);
		containers.push(container);
		const root = createRoot(container);
		roots.push(root);

		act(() => {
			root.render(createElement(PakkiEmojiPickerSection, {
				emojis: [':warm:'],
				initialShown: true,
				hasChildSection: false,
				customEmojisMap: catalog.customEmojisMap,
				spriteLayout: catalog.spriteLayout,
				onChosen: () => {},
			}, 'Warm'));
		});

		const btn = container.querySelector<HTMLButtonElement>('button[data-emoji=":warm:"]')!;
		act(() => {
			btn.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }));
		});
		act(() => {
			btn.querySelector('img')!.dispatchEvent(new window.Event('load'));
		});
		act(() => {
			btn.dispatchEvent(new window.MouseEvent('mouseout', { bubbles: true }));
		});
		expect(btn.querySelector('img')!.style.opacity).toBe('1');

		act(() => {
			createdImages[0]!.onload?.();
		});
		expect(btn.querySelector('img')).toBeNull();

		act(() => {
			btn.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }));
		});
		expect(btn.querySelector('img')!.style.opacity).toBe('0');
		expect(btn.querySelector<HTMLElement>('span > span')!.style.opacity).toBe('1');
	});

	it('does not preload sprite sheets for collapsed headers or all-muted categories', () => {
		const emojis: Misskey.entities.EmojiSimple[] = [
			{ name: 'm1', category: 'Muted', aliases: [], url: 'https://example.com/m1.png' },
			{ name: 'm2', category: 'Muted', aliases: [], url: 'https://example.com/m2.png' },
		];
		const catalog = buildPakkiCustomEmojiCatalog(emojis);
		const container = window.document.createElement('div');
		window.document.body.appendChild(container);
		containers.push(container);
		const root = createRoot(container);
		roots.push(root);

		act(() => {
			root.render(createElement(PakkiEmojiPickerSection, {
				emojis: [':m1:', ':m2:'],
				initialShown: false,
				hasChildSection: false,
				customEmojisMap: catalog.customEmojisMap,
				spriteLayout: catalog.spriteLayout,
				mutingEmojis: [':m1:', ':m2:'],
				onChosen: () => {},
			}, 'Muted'));
		});

		const headerBtn = container.querySelector('button[aria-expanded]')!;
		act(() => {
			headerBtn.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }));
			headerBtn.dispatchEvent(new window.FocusEvent('focusin', { bubbles: true }));
		});
		expect(createdImages).toHaveLength(0);

		act(() => {
			(headerBtn as HTMLButtonElement).click();
		});
		expect(createdImages).toHaveLength(0);
	});
});
