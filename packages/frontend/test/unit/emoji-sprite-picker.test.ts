/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineComponent, h, nextTick } from 'vue';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { getEmojiSpriteCssPosition } from '@@/js/emoji-sprite-layout.js';
import { resetEmojiSpriteLoaderForTest } from '@@/js/emoji-sprite-loader.js';
import { customEmojis, customEmojiSpriteLayout } from '@/custom-emojis.js';
import MkEmojiPickerSection from '@/components/MkEmojiPicker.section.vue';

type FakeImageInstance = {
	src: string;
	decoding: string;
	onload: (() => void) | null;
	onerror: (() => void) | null;
};

describe('Classic MkEmojiPicker.section sprite rendering', () => {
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
		customEmojis.value = [
			{ name: 'alpha', category: 'Group', aliases: [], url: 'https://example.com/alpha.gif' },
			{ name: 'beta', category: 'Group', aliases: [], url: 'https://example.com/beta.png' },
		];
	});

	afterEach(() => {
		cleanup();
		customEmojis.value = [];
		resetEmojiSpriteLoaderForTest();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	test('renders 1:1 sprite tiles, upgrades to live animated img with zero flicker, and falls back on 404', async () => {
		const MkCustomEmojiStub = defineComponent({
			props: {
				name: { type: String, required: true },
			},
			setup(props) {
				return () => h('img', { class: 'fallback-custom-emoji', 'data-name': props.name });
			},
		});

		const { container } = render(MkEmojiPickerSection, {
			props: {
				emojis: [':alpha:', ':beta:'],
				initialShown: true,
				hasChildSection: false,
			},
			global: {
				directives: {
					panel: {},
				},
				stubs: {
					MkCustomEmoji: MkCustomEmojiStub,
					MkEmoji: true,
				},
			},
		});
		await nextTick();

		const alphaEntry = customEmojiSpriteLayout.value.entriesByName.get('alpha')!;
		const betaEntry = customEmojiSpriteLayout.value.entriesByName.get('beta')!;
		const expectedPos = getEmojiSpriteCssPosition(betaEntry);

		expect(createdImages).toHaveLength(1);
		expect(createdImages[0]!.src).toBe(alphaEntry.sheetUrl);

		const body = container.querySelector('.body')!;
		expect(body.querySelectorAll('img')).toHaveLength(0);
		const tiles = body.querySelectorAll<HTMLElement>('.emoji-sprite-tile');
		expect(tiles).toHaveLength(2);
		expect(tiles[1]!.style.backgroundImage).toContain(betaEntry.sheetUrl);
		expect(tiles[1]!.style.backgroundSize).toBe(expectedPos.backgroundSize);
		expect(tiles[1]!.style.backgroundPosition).toBe(expectedPos.backgroundPosition);

		const alphaBtn = body.querySelector<HTMLButtonElement>('button[data-emoji=":alpha:"]')!;
		expect(alphaBtn.getAttribute('aria-label')).toBe(':alpha:');
		await fireEvent.focus(alphaBtn);
		await nextTick();

		const liveImg = alphaBtn.querySelector<HTMLImageElement>('img.emoji-sprite-live')!;
		expect(liveImg).not.toBeNull();
		expect(liveImg.style.opacity).toBe('0');
		expect(alphaBtn.querySelector<HTMLElement>('.emoji-sprite-tile')!.style.opacity).toBe('1');

		await fireEvent.load(liveImg);
		await nextTick();
		expect(liveImg.style.opacity).toBe('1');
		expect(alphaBtn.querySelector<HTMLElement>('.emoji-sprite-tile')!.style.opacity).toBe('0');

		await fireEvent.pointerEnter(alphaBtn);
		await fireEvent.pointerLeave(alphaBtn);
		await nextTick();
		expect(alphaBtn.querySelector('img.emoji-sprite-live')).not.toBeNull();
		expect(alphaBtn.querySelector<HTMLImageElement>('img.emoji-sprite-live')!.style.opacity).toBe('1');

		const betaBtn = body.querySelector<HTMLButtonElement>('button[data-emoji=":beta:"]')!;
		await fireEvent.pointerEnter(betaBtn);
		await nextTick();
		const betaLiveImg = betaBtn.querySelector<HTMLImageElement>('img.emoji-sprite-live')!;
		await fireEvent.load(betaLiveImg);
		await nextTick();
		await fireEvent.pointerLeave(betaBtn);
		await nextTick();

		expect(alphaBtn.querySelector<HTMLImageElement>('img.emoji-sprite-live')!.style.opacity).toBe('1');
		expect(alphaBtn.querySelector<HTMLElement>('.emoji-sprite-tile')!.style.opacity).toBe('0');
		expect(betaBtn.querySelector<HTMLImageElement>('img.emoji-sprite-live')!.style.opacity).toBe('1');

		createdImages[0]!.onerror?.();
		await nextTick();
		expect(body.querySelectorAll('.emoji-sprite-tile')).toHaveLength(0);
		expect(body.querySelectorAll('img.fallback-custom-emoji')).toHaveLength(2);
	});

	test('unmounts retained live animated img on sheet load and resets opacity on re-hover', async () => {
		const { container } = render(MkEmojiPickerSection, {
			props: {
				emojis: [':alpha:', ':beta:'],
				initialShown: true,
				hasChildSection: false,
			},
			global: {
				directives: {
					panel: {},
				},
				stubs: {
					MkCustomEmoji: true,
					MkEmoji: true,
				},
			},
		});
		await nextTick();

		const alphaBtn = container.querySelector<HTMLButtonElement>('button[data-emoji=":alpha:"]')!;
		await fireEvent.focus(alphaBtn);
		await nextTick();
		const liveImg = alphaBtn.querySelector<HTMLImageElement>('img.emoji-sprite-live')!;
		await fireEvent.load(liveImg);
		await nextTick();
		await fireEvent.blur(alphaBtn);
		await nextTick();
		expect(alphaBtn.querySelector<HTMLImageElement>('img.emoji-sprite-live')!.style.opacity).toBe('1');

		createdImages[0]!.onload?.();
		await nextTick();
		expect(alphaBtn.querySelector('img.emoji-sprite-live')).toBeNull();

		await fireEvent.pointerEnter(alphaBtn);
		await nextTick();
		expect(alphaBtn.querySelector<HTMLImageElement>('img.emoji-sprite-live')!.style.opacity).toBe('0');
		expect(alphaBtn.querySelector<HTMLElement>('.emoji-sprite-tile')!.style.opacity).toBe('1');
	});
});
