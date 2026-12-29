/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createApp, h, nextTick, ref, vShow, withDirectives } from 'vue';
import type { Ref } from 'vue';
import {
	computeVirtualEmojiGridWindow,
	computeVirtualHorizontalStripWindow,
	createEmojiPickerScrollController,
	markEmojiImageLoaded,
	measureEmojiGridMetrics,
	resetKnownLoadedEmojiUrlsForTest,
} from '@@/js/emoji-picker-viewport.js';
import { preferReactive, preferState } from '../setup.unit.js';
import MkCustomEmoji from '@/components/global/MkCustomEmoji.vue';
import MkEmojiPicker from '@/components/MkEmojiPicker.vue';
import MkEmojiPickerSection from '@/components/MkEmojiPicker.section.vue';
import { DI } from '@/di.js';
import { customEmojiFolderRoot, customEmojiNamesByCategory, customEmojis, customEmojisMap } from '@/custom-emojis.js';
import { notifyClassicPickerClosed, notifyClassicPickerOpened } from '@/utility/emoji-warmup.js';
import { buildRandomEmojiPool } from '@/utility/random-emoji-deck.js';

vi.mock('@/utility/random-emoji-deck.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@/utility/random-emoji-deck.js')>();
	return {
		...actual,
		buildRandomEmojiPool: vi.fn(actual.buildRandomEmojiPool),
	};
});
vi.mock('@/custom-emojis.js', async () => {
	const { shallowReactive, shallowRef, ref } = await import('vue');
	return {
		customEmojis: shallowRef([]),
		customEmojisMap: shallowReactive(new Map()),
		customEmojiNamesByCategory: ref(new Map()),
		customEmojiFolderRoot: ref({ value: '', category: '', children: [] }),
		customEmojisReady: Promise.resolve(),
		ensureCustomEmojisCatalog: vi.fn(async () => {}),
	};
});
vi.mock('@/router.js', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/store.js', async () => {
	const { ref } = await import('vue');
	return {
		store: {
			s: { recentlyUsedEmojis: [] },
			r: {
				recentlyUsedEmojis: ref([]),
				additionalUnicodeEmojiIndexes: ref([]),
			},
		},
	};
});
vi.mock('@/components/MkCustomEmojiDetailedDialog.vue', () => ({ default: {} }));
vi.mock('@/os.js', () => ({}));
vi.mock('@/utility/emoji-palette.js', () => ({ addToEmojiPalette: vi.fn() }));
vi.mock('@/i.js', () => ({ $i: null }));
vi.mock('@/i18n.js', () => ({
	updateI18n: vi.fn(),
	i18n: {
		ts: {
			other: 'Other',
			search: 'Search',
			goBack: 'Back',
			more: 'More',
			recentUsed: 'Recent',
			customEmojis: 'Custom',
			emoji: 'Emoji',
			settings: 'Settings',
			_emojiPalette: { showRandomEmojis: 'Random' },
		},
	},
}));
vi.mock('@/utility/media-proxy.js', () => ({
	getProxiedImageUrl: (url: string) => url,
	getStaticImageUrl: (url: string) => url,
}));

const apps: ReturnType<typeof createApp>[] = [];
const containers: HTMLElement[] = [];

function mountApp(rootComp: Parameters<typeof createApp>[0], setupProvide?: (app: ReturnType<typeof createApp>) => void) {
	const root = document.createElement('div');
	document.body.appendChild(root);
	const app = createApp(rootComp);
	app.directive('panel', {});
	app.directive('tooltip', {});
	app.component('MkCustomEmoji', MkCustomEmoji);
	app.component('MkEmoji', { props: ['emoji'], template: '<span>{{ emoji }}</span>' });
	setupProvide?.(app);
	app.mount(root);
	apps.push(app);
	containers.push(root);
	return { root, app };
}

const mutableCategoryMap = customEmojiNamesByCategory as unknown as Ref<Map<string, string[]>>;
const mutableFolderRoot = customEmojiFolderRoot as unknown as Ref<{
	value: string;
	category: string;
	children: Array<{ value: string; category: string; children: never[] }>;
}>;

beforeEach(() => {
	customEmojis.value = [];
	customEmojisMap.clear();
	mutableCategoryMap.value = new Map();
	mutableFolderRoot.value = { value: '', category: '', children: [] };
	resetKnownLoadedEmojiUrlsForTest();
});

afterEach(() => {
	notifyClassicPickerClosed({ superseded: false });
	customEmojis.value = [];
	customEmojisMap.clear();
	mutableCategoryMap.value = new Map();
	mutableFolderRoot.value = { value: '', category: '', children: [] };
	for (const app of apps.splice(0)) app.unmount();
	for (const el of containers.splice(0)) el.remove();
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe('emoji-picker-viewport utilities', () => {
	test('preserves total scroll height invariant across virtual grid positions', () => {
		const totalItems = 1000;
		const columns = 7;
		const rowHeight = 45;
		const totalRows = Math.ceil(totalItems / columns);
		const expectedHeight = totalRows * rowHeight;

		const positions = [500, 0, -250, -3000, -9000];
		for (const bodyTop of positions) {
			const win = computeVirtualEmojiGridWindow({
				totalItems,
				columns,
				rowHeight,
				padTop: 8,
				bodyTop,
				scrollerTop: 0,
				scrollerHeight: 360,
			});
			const startRow = Math.floor(win.topPadPx / rowHeight);
			const endRow = totalRows - Math.floor(win.bottomPadPx / rowHeight);
			expect(win.totalRows).toBe(totalRows);
			expect(win.topPadPx + (endRow - startRow) * rowHeight + win.bottomPadPx).toBe(expectedHeight);
			expect(win.startIndex).toBe(startRow * columns);
			expect(win.endIndex).toBe(Math.min(totalItems, endRow * columns));
		}

		const tailWin = computeVirtualEmojiGridWindow({
			totalItems: 100,
			columns: 7,
			rowHeight: 45,
			padTop: 8,
			bodyTop: -780,
			scrollerTop: 0,
			scrollerHeight: 360,
		});
		expect(tailWin.endIndex).toBe(100);
		expect(tailWin.startIndex).toBe(91);

		const singleRowBody = document.createElement('div');
		for (let i = 0; i < 2; i++) {
			const btn = document.createElement('button');
			Object.defineProperty(btn, 'offsetHeight', { configurable: true, value: 45 });
			Object.defineProperty(btn, 'offsetTop', { configurable: true, value: 8 });
			singleRowBody.appendChild(btn);
		}
		expect(measureEmojiGridMetrics(singleRowBody, 7, 45).columns).toBe(7);
	});

	test('keeps hidden keep-alive headers unrevealed and settles fast scrolling after delay', () => {
		vi.useFakeTimers();
		let ioCallback: IntersectionObserverCallback | null = null;
		const observed: Element[] = [];
		class MockIO {
			constructor(cb: IntersectionObserverCallback) {
				ioCallback = cb;
			}
			observe(el: Element) {
				observed.push(el);
			}
			unobserve() {}
			disconnect() {}
		}
		vi.stubGlobal('IntersectionObserver', MockIO);
		let roCallback: ResizeObserverCallback | null = null;
		class MockRO {
			constructor(cb: ResizeObserverCallback) {
				roCallback = cb;
			}
			observe() {}
			disconnect() {}
		}
		vi.stubGlobal('ResizeObserver', MockRO);

		let nowMs = 100;
		const controller = createEmojiPickerScrollController({
			headerRootMarginPx: 120,
			fastVelocityPxPerMs: 1.5,
			fastJumpPx: 180,
			settleDelayMs: 75,
			now: () => nowMs,
		});

		const scroller = document.createElement('div');
		Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 0 });
		vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue({ top: 0, bottom: 300, left: 0, right: 300, width: 300, height: 300, x: 0, y: 0, toJSON: () => {} });

		const nearHeader = document.createElement('header');
		vi.spyOn(nearHeader, 'getBoundingClientRect').mockReturnValue({ top: 40, bottom: 70, left: 0, right: 300, width: 300, height: 30, x: 0, y: 40, toJSON: () => {} });
		const farHeader = document.createElement('header');
		vi.spyOn(farHeader, 'getBoundingClientRect').mockReturnValue({ top: 900, bottom: 930, left: 0, right: 300, width: 300, height: 30, x: 0, y: 900, toJSON: () => {} });

		const nearReveal = vi.fn();
		const farReveal = vi.fn();
		controller.setActive(false);
		controller.attachScroller(scroller);
		controller.observeHeader(nearHeader, nearReveal);
		controller.observeHeader(farHeader, farReveal);
		expect(nearReveal).not.toHaveBeenCalled();
		expect(farReveal).not.toHaveBeenCalled();

		Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 300 });
		controller.setActive(true);
		expect(nearReveal).toHaveBeenCalledOnce();
		expect(farReveal).not.toHaveBeenCalled();
		expect(observed).toContain(farHeader);

		ioCallback!([{ isIntersecting: true, target: farHeader } as unknown as IntersectionObserverEntry], {} as IntersectionObserver);
		expect(farReveal).toHaveBeenCalledOnce();

		const changes: boolean[] = [];
		controller.subscribe(() => changes.push(controller.isFastScrolling()));
		scroller.scrollTop = 0;
		scroller.dispatchEvent(new Event('scroll'));
		nowMs += 20;
		scroller.scrollTop = 300;
		scroller.dispatchEvent(new Event('scroll'));
		expect(controller.isFastScrolling()).toBe(true);

		vi.advanceTimersByTime(75);
		expect(controller.isFastScrolling()).toBe(false);
		expect(changes[changes.length - 1]).toBe(false);

		const notifiedBeforeHide = changes.length;
		controller.setActive(false);
		expect(roCallback).not.toBeNull();
		roCallback!([], {} as ResizeObserver);
		scroller.dispatchEvent(new Event('scroll'));
		controller.notifyLayoutChanged();
		controller.reset();
		expect(changes.length).toBe(notifiedBeforeHide);

		controller.setActive(true);
		const unrevealedHeader = document.createElement('header');
		const unrevealedSpy = vi.spyOn(unrevealedHeader, 'getBoundingClientRect').mockReturnValue({ top: 1000, bottom: 1030, left: 0, right: 300, width: 300, height: 30, x: 0, y: 1000, toJSON: () => {} });
		controller.observeHeader(unrevealedHeader, vi.fn());
		unrevealedSpy.mockClear();
		const extraHeader = document.createElement('header');
		const extraSpy = vi.spyOn(extraHeader, 'getBoundingClientRect').mockReturnValue({ top: 1200, bottom: 1230, left: 0, right: 300, width: 300, height: 30, x: 0, y: 1200, toJSON: () => {} });
		controller.observeHeader(extraHeader, vi.fn());
		expect(extraSpy).toHaveBeenCalledTimes(1);
		expect(unrevealedSpy).toHaveBeenCalledTimes(0);

		const beforeLayoutNotify = changes.length;
		controller.notifyLayoutChanged();
		vi.advanceTimersByTime(25);
		expect(changes.length).toBeGreaterThan(beforeLayoutNotify);
		controller.dispose();
	});
});

describe('Classic emoji picker viewport components', () => {
	test('defers cold custom emoji until loaded and aborts unloaded img on unmount', async () => {
		const coldUrl = 'https://example.com/cold.gif';
		const warmUrl = 'https://example.com/warm.webp';
		customEmojisMap.set('cold', { name: 'cold', aliases: [], category: null, url: coldUrl });
		customEmojisMap.set('warm', { name: 'warm', aliases: [], category: null, url: warmUrl });
		markEmojiImageLoaded(warmUrl);

		const coldDeferred = mountApp({
			render: () => h(MkCustomEmoji, { name: 'cold', deferLoad: true }),
		});
		expect(coldDeferred.root.querySelector('img')).toBeNull();
		expect(coldDeferred.root.querySelector('[data-deferred-emoji="true"]')).not.toBeNull();

		const warmDeferred = mountApp({
			render: () => h(MkCustomEmoji, { name: 'warm', deferLoad: true }),
		});
		expect(warmDeferred.root.querySelector('img')?.getAttribute('src')).toBe(warmUrl);

		const mountedAbort = mountApp({
			render: () => h(MkCustomEmoji, { name: 'cold', cancelOnUnmount: true }),
		});
		const img = mountedAbort.root.querySelector('img')!;
		expect(img.getAttribute('src')).toBe(coldUrl);
		mountedAbort.app.unmount();
		apps.pop();
		expect(img.getAttribute('src') || '').toBe('');
	});

	test('aborts in-flight img when switched back to deferred and retries errored emoji on retryEpoch bump', async () => {
		const retryUrl = 'https://example.com/retry.gif';
		customEmojisMap.set('retry', { name: 'retry', aliases: [], category: null, url: retryUrl });

		const deferFlag = ref(false);
		const retryEpoch = ref(0);
		const { root } = mountApp({
			render: () => h(MkCustomEmoji, { name: 'retry', deferLoad: deferFlag.value, cancelOnUnmount: true }),
		}, (app) => {
			app.provide(DI.emojiPickerRetryEpoch, retryEpoch);
		});

		const img = root.querySelector('img')!;
		expect(img.getAttribute('src')).toBe(retryUrl);
		deferFlag.value = true;
		await nextTick();
		expect(root.querySelector('[data-deferred-emoji="true"]')).not.toBeNull();
		expect(img.getAttribute('src') || '').toBe('');
		img.dispatchEvent(new Event('error'));
		await nextTick();
		expect(root.querySelector('[data-deferred-emoji="true"]')).not.toBeNull();
		expect(root.textContent).toBe('');

		deferFlag.value = false;
		await nextTick();
		const activeImg = root.querySelector('img')!;
		expect(activeImg.getAttribute('src')).toBe(retryUrl);
		activeImg.dispatchEvent(new Event('error'));
		await nextTick();
		expect(root.textContent).toBe(':retry:');

		retryEpoch.value += 1;
		await nextTick();
		expect(root.querySelector('img')?.getAttribute('src')).toBe(retryUrl);
	});

	test('virtualizes an expanded 1000-emoji section with spacer elements', async () => {
		const names: string[] = [];
		for (let i = 0; i < 1000; i++) {
			const name = `emo_${i}`;
			customEmojisMap.set(name, { name, aliases: [], category: 'Big', url: `https://example.com/${name}.webp` });
			names.push(`:${name}:`);
		}

		const controller = createEmojiPickerScrollController();
		const { root } = mountApp({
			render: () => h(MkEmojiPickerSection, {
				emojis: names,
				initialShown: true,
				hasChildSection: false,
			}),
		}, (app) => {
			app.provide(DI.emojiPickerScrollController, controller);
		});

		await nextTick();
		const buttons = root.querySelectorAll('button.item');
		expect(buttons.length).toBeGreaterThan(0);
		expect(buttons.length).toBeLessThan(120);
		const spacers = root.querySelectorAll<HTMLElement>('.virtual-spacer');
		expect(spacers.length).toBeGreaterThanOrEqual(1);
		controller.dispose();
	});

	test('computeVirtualHorizontalStripWindow caps mounted items across an 800-item random strip', () => {
		const initial = computeVirtualHorizontalStripWindow({
			itemCount: 800,
			itemStridePx: 36,
			scrollLeft: 0,
			viewportWidth: 0,
		});
		expect(initial.startIndex).toBe(0);
		expect(initial.endIndex).toBe(24);
		expect(initial.leadingSpacerPx).toBe(0);
		expect(initial.trailingSpacerPx).toBe((800 - 24) * 36);

		const mid = computeVirtualHorizontalStripWindow({
			itemCount: 800,
			itemStridePx: 36,
			scrollLeft: 36 * 500,
			viewportWidth: 360,
			overscan: 8,
		});
		expect(mid.endIndex - mid.startIndex).toBe(26);
		expect(mid.startIndex).toBe(492);
		expect(mid.endIndex).toBe(518);
		expect(mid.leadingSpacerPx + (mid.endIndex - mid.startIndex) * 36 + mid.trailingSpacerPx).toBe(800 * 36);
	});

	test('re-measures random track clientWidth after v-show unhide on reopen without rebuilding locked batch', async () => {
		class NoopIO {
			observe() {}
			unobserve() {}
			disconnect() {}
		}
		class NoopRO {
			observe() {}
			disconnect() {}
		}
		vi.stubGlobal('IntersectionObserver', NoopIO);
		vi.stubGlobal('ResizeObserver', NoopRO);

		const prevState = {
			emojiPickerScale: preferState.emojiPickerScale,
			emojiPickerWidth: preferState.emojiPickerWidth,
			emojiPickerHeight: preferState.emojiPickerHeight,
			emojiPickerShowRandom: preferState.emojiPickerShowRandom,
			emojiPalettes: preferState.emojiPalettes,
			emojiPaletteForReaction: preferState.emojiPaletteForReaction,
			emojiPaletteForMain: preferState.emojiPaletteForMain,
		};
		const prevReactive = {
			emojiPickerScale: preferReactive.emojiPickerScale,
			emojiPickerWidth: preferReactive.emojiPickerWidth,
			emojiPickerHeight: preferReactive.emojiPickerHeight,
			emojiPickerShowRandom: preferReactive.emojiPickerShowRandom,
		};

		preferState.emojiPickerScale = 1;
		preferState.emojiPickerWidth = 2;
		preferState.emojiPickerHeight = 2;
		preferState.emojiPickerShowRandom = true;
		preferState.emojiPalettes = [{ id: 'default', emojis: [] }];
		preferState.emojiPaletteForReaction = null;
		preferState.emojiPaletteForMain = null;
		preferReactive.emojiPickerScale = ref(1);
		preferReactive.emojiPickerWidth = ref(2);
		preferReactive.emojiPickerHeight = ref(2);
		preferReactive.emojiPickerShowRandom = ref(true);

		const list = Array.from({ length: 40 }, (_, i) => {
			const emoji = { name: `reopen_${i}`, aliases: [], category: null, url: `https://example.com/reopen_${i}.webp` };
			customEmojisMap.set(emoji.name, emoji);
			return emoji;
		});
		customEmojis.value = list;

		let trackWidth = 288;
		const origClientWidth = Object.getOwnPropertyDescriptor(window.HTMLElement.prototype, 'clientWidth')!;
		vi.spyOn(window.HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
			if (this.classList.contains('random-track')) {
				let cur: HTMLElement | null = this;
				while (cur) {
					if (cur.style.display === 'none') return 0;
					cur = cur.parentElement;
				}
				return trackWidth;
			}
			return origClientWidth.get ? origClientWidth.get.call(this) : 0;
		});

		const poolSpy = vi.mocked(buildRandomEmojiPool);
		poolSpy.mockClear();

		const active = ref(false);
		const visible = ref(false);
		const pickerRef = ref<{ reset: () => void; trimOnClose: () => void } | null>(null);

		try {
			const { root } = mountApp({
				render: () => withDirectives(
					h('div', [h(MkEmojiPicker, { ref: pickerRef, active: active.value })]),
					[[vShow, visible.value]],
				),
			});
			await nextTick();

			const countRandomItems = () => root.querySelectorAll('.random-track .random-item').length;

			notifyClassicPickerOpened();
			active.value = true;
			await nextTick();
			visible.value = true;
			await nextTick();
			pickerRef.value?.reset();
			await nextTick();
			expect(countRandomItems()).toBe(16);
			const callsAfterFirstOpen = poolSpy.mock.calls.length;
			expect(callsAfterFirstOpen).toBe(1);

			active.value = false;
			visible.value = false;
			pickerRef.value?.trimOnClose();
			notifyClassicPickerClosed({ superseded: false });
			await nextTick();

			notifyClassicPickerOpened();
			active.value = true;
			await nextTick();
			visible.value = true;
			await nextTick();
			pickerRef.value?.reset();
			await nextTick();
			expect(countRandomItems()).toBe(16);
			expect(poolSpy.mock.calls.length).toBe(callsAfterFirstOpen + 1);

			active.value = false;
			visible.value = false;
			pickerRef.value?.trimOnClose();
			notifyClassicPickerClosed({ superseded: false });
			await nextTick();

			trackWidth = 360;
			notifyClassicPickerOpened();
			active.value = true;
			await nextTick();
			visible.value = true;
			await nextTick();
			pickerRef.value?.reset();
			await nextTick();
			expect(countRandomItems()).toBe(18);
			expect(poolSpy.mock.calls.length).toBe(callsAfterFirstOpen + 2);
		} finally {
			for (const [k, v] of Object.entries(prevState)) {
				if (v === undefined) delete preferState[k];
				else preferState[k] = v;
			}
			for (const [k, v] of Object.entries(prevReactive)) {
				if (v === undefined) delete preferReactive[k];
				else preferReactive[k] = v;
			}
		}
	});

	test('collapses expanded custom emoji sections on trimOnClose even when v-memo caches category nodes', async () => {
		class NoopIO {
			observe() {}
			unobserve() {}
			disconnect() {}
		}
		class NoopRO {
			observe() {}
			disconnect() {}
		}
		vi.stubGlobal('IntersectionObserver', NoopIO);
		vi.stubGlobal('ResizeObserver', NoopRO);

		const prevState = {
			emojiPickerScale: preferState.emojiPickerScale,
			emojiPickerWidth: preferState.emojiPickerWidth,
			emojiPickerHeight: preferState.emojiPickerHeight,
			emojiPickerShowRandom: preferState.emojiPickerShowRandom,
			emojiPalettes: preferState.emojiPalettes,
			emojiPaletteForReaction: preferState.emojiPaletteForReaction,
			emojiPaletteForMain: preferState.emojiPaletteForMain,
		};
		const prevReactive = {
			emojiPickerScale: preferReactive.emojiPickerScale,
			emojiPickerWidth: preferReactive.emojiPickerWidth,
			emojiPickerHeight: preferReactive.emojiPickerHeight,
			emojiPickerShowRandom: preferReactive.emojiPickerShowRandom,
		};
		preferState.emojiPickerScale = 1;
		preferState.emojiPickerWidth = 2;
		preferState.emojiPickerHeight = 2;
		preferState.emojiPickerShowRandom = false;
		preferState.emojiPalettes = [{ id: 'default', emojis: [] }];
		preferState.emojiPaletteForReaction = null;
		preferState.emojiPaletteForMain = null;
		preferReactive.emojiPickerScale = ref(1);
		preferReactive.emojiPickerWidth = ref(2);
		preferReactive.emojiPickerHeight = ref(2);
		preferReactive.emojiPickerShowRandom = ref(false);

		const emoji = { name: 'cat_wave', aliases: [], category: 'Cats', url: 'https://example.com/cat_wave.webp' };
		customEmojisMap.set(emoji.name, emoji);
		customEmojis.value = [emoji];
		mutableCategoryMap.value = new Map([['Cats', [':cat_wave:']]]);
		mutableFolderRoot.value = {
			value: '',
			category: '',
			children: [{ value: 'Cats', category: 'Cats', children: [] }],
		};

		try {
			const pickerRef = ref<{ reset: () => void; trimOnClose: () => void } | null>(null);
			const { root } = mountApp({
				render: () => h(MkEmojiPicker, { ref: pickerRef, active: true }),
			});
			await nextTick();

			const catsHeader = Array.from(root.querySelectorAll<HTMLElement>('.group section > header'))
				.find((el) => el.textContent?.includes('Cats'));
			expect(catsHeader).toBeDefined();
			expect(root.querySelector('button[data-emoji=":cat_wave:"]')).toBeNull();

			catsHeader!.click();
			await nextTick();
			expect(root.querySelector('button[data-emoji=":cat_wave:"]')).not.toBeNull();

			pickerRef.value?.trimOnClose();
			await nextTick();
			expect(root.querySelector('button[data-emoji=":cat_wave:"]')).toBeNull();
		} finally {
			for (const [k, v] of Object.entries(prevState)) {
				if (v === undefined) delete preferState[k];
				else preferState[k] = v;
			}
			for (const [k, v] of Object.entries(prevReactive)) {
				if (v === undefined) delete preferReactive[k];
				else preferReactive[k] = v;
			}
		}
	});

	test('progressively reveals custom emoji categories beyond 16 on the next animation frame', async () => {
		class NoopIO {
			observe() {}
			unobserve() {}
			disconnect() {}
		}
		class NoopRO {
			observe() {}
			disconnect() {}
		}
		vi.stubGlobal('IntersectionObserver', NoopIO);
		vi.stubGlobal('ResizeObserver', NoopRO);

		const rafCallbacks: FrameRequestCallback[] = [];
		const origRaf = window.requestAnimationFrame;
		const origCancelRaf = window.cancelAnimationFrame;
		window.requestAnimationFrame = (cb: FrameRequestCallback) => {
			rafCallbacks.push(cb);
			return rafCallbacks.length;
		};
		window.cancelAnimationFrame = () => {};

		const prevState = {
			emojiPickerScale: preferState.emojiPickerScale,
			emojiPickerWidth: preferState.emojiPickerWidth,
			emojiPickerHeight: preferState.emojiPickerHeight,
			emojiPickerShowRandom: preferState.emojiPickerShowRandom,
			emojiPalettes: preferState.emojiPalettes,
			emojiPaletteForReaction: preferState.emojiPaletteForReaction,
			emojiPaletteForMain: preferState.emojiPaletteForMain,
		};
		const prevReactive = {
			emojiPickerScale: preferReactive.emojiPickerScale,
			emojiPickerWidth: preferReactive.emojiPickerWidth,
			emojiPickerHeight: preferReactive.emojiPickerHeight,
			emojiPickerShowRandom: preferReactive.emojiPickerShowRandom,
		};
		preferState.emojiPickerScale = 1;
		preferState.emojiPickerWidth = 2;
		preferState.emojiPickerHeight = 2;
		preferState.emojiPickerShowRandom = false;
		preferState.emojiPalettes = [{ id: 'default', emojis: [] }];
		preferState.emojiPaletteForReaction = null;
		preferState.emojiPaletteForMain = null;
		preferReactive.emojiPickerScale = ref(1);
		preferReactive.emojiPickerWidth = ref(2);
		preferReactive.emojiPickerHeight = ref(2);
		preferReactive.emojiPickerShowRandom = ref(false);

		const categories = Array.from({ length: 22 }, (_, i) => `Cat${i}`);
		const emojis = categories.map((cat, i) => ({
			name: `e_${i}`,
			aliases: [],
			category: cat,
			url: `https://example.com/e_${i}.webp`,
		}));
		customEmojisMap.clear();
		for (const emoji of emojis) customEmojisMap.set(emoji.name, emoji);
		customEmojis.value = emojis;
		mutableCategoryMap.value = new Map(categories.map((cat, i) => [cat, [`:e_${i}:`]]));
		mutableFolderRoot.value = {
			value: '',
			category: '',
			children: categories.map((cat) => ({ value: cat, category: cat, children: [] })),
		};

		try {
			const { root } = mountApp({
				render: () => h(MkEmojiPicker, { active: true }),
			});
			await nextTick();

			const countCatHeaders = () => Array.from(root.querySelectorAll<HTMLElement>('.group section > header'))
				.filter((el) => el.textContent?.includes('Cat')).length;

			expect(countCatHeaders()).toBe(16);
			expect(rafCallbacks.length).toBeGreaterThan(0);

			for (const cb of rafCallbacks.splice(0)) cb(16);
			await nextTick();
			expect(countCatHeaders()).toBe(22);
		} finally {
			window.requestAnimationFrame = origRaf;
			window.cancelAnimationFrame = origCancelRaf;
			for (const [k, v] of Object.entries(prevState)) {
				if (v === undefined) delete preferState[k];
				else preferState[k] = v;
			}
			for (const [k, v] of Object.entries(prevReactive)) {
				if (v === undefined) delete preferReactive[k];
				else preferReactive[k] = v;
			}
		}
	});
});
