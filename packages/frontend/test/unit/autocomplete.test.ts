/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, assert, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import { emojilist, searchExactUnicodeEmojis } from '@@/js/emojilist.js';
import { getTextareaCaretCoordinates } from '@@/js/textarea-caret.js';
import {
	compileCustomEmojiIndex,
	searchCompiledCustomEmojis,
} from '@@/js/offthread-compute-core.js';

const { apiMock, customEmojisRef } = vi.hoisted(() => ({
	apiMock: vi.fn(),
	customEmojisRef: { value: [] as { name: string; aliases: string[]; category: string | null; url: string }[] },
}));

vi.mock('@/utility/misskey-api.js', () => ({ misskeyApi: apiMock }));
vi.mock('@/os.js', () => ({ claimZIndex: () => 100, selectUser: vi.fn() }));
vi.mock('@/custom-emojis.js', async () => {
	const { shallowRef } = await import('vue');
	const customEmojis = shallowRef(customEmojisRef.value);
	return { customEmojis };
});
vi.mock('@/store.js', () => ({
	store: { s: { additionalUnicodeEmojiIndexes: {}, recentlyUsedEmojis: [] }, set: vi.fn() },
}));
vi.mock('@/preferences.js', async () => {
	const { ref } = await import('vue');
	return { prefer: { r: { emojiStyle: ref('twemoji') }, s: {} } };
});

describe('emoji autocomplete', () => {
	const rank = (query: string, items: Array<{ name: string; aliases?: string[] }>) => {
		const index = compileCustomEmojiIndex(items.map((item) => ({ name: item.name, aliases: item.aliases ?? [] })));
		return searchCompiledCustomEmojis(index, query.toLowerCase(), 30, query).map((i) => items[i]!);
	};

	test('名前の完全一致は名前の前方一致より優先される', () => {
		const result = rank('foooo', [{ name: 'foooobaaar' }, { name: 'foooo' }]);
		assert.equal(result[0].name, 'foooo');
	});

	test('名前の前方一致は名前の部分一致より優先される', () => {
		const result = rank('baaa', [{ name: 'foooobaaar' }, { name: 'baaar' }]);
		assert.equal(result[0].name, 'baaar');
	});

	test('名前の完全一致はタグの完全一致より優先される', () => {
		const result = rank('foooo', [{ name: 'baaar', aliases: ['foooo'] }, { name: 'foooo' }]);
		assert.equal(result[0].name, 'foooo');
	});

	test('名前の前方一致はタグの前方一致より優先される', () => {
		const result = rank('foo', [{ name: 'baaar', aliases: ['foooo'] }, { name: 'foooo' }]);
		assert.equal(result[0].name, 'foooo');
	});

	test('名前の部分一致はタグの部分一致より優先される', () => {
		const result = rank('oooo', [{ name: 'baaar', aliases: ['foooo'] }, { name: 'foooo' }]);
		assert.equal(result[0].name, 'foooo');
	});
});

describe('MkAutocomplete component', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		sessionStorage.clear();
		apiMock.mockReset();
	});

	afterEach(() => {
		cleanup();
		vi.useRealTimers();
	});

	test('highlights first literal emoji match without HTML parsing', async () => {
		const { customEmojis } = await import('@/custom-emojis.js');
		customEmojis.value = [
			{ name: 'a<b>$$c$$', aliases: [], category: null, url: 'https://example.com/1.png' },
			{ name: 'aaaa', aliases: [], category: null, url: 'https://example.com/2.png' },
		];
		const { default: MkAutocomplete } = await import('@/components/MkAutocomplete.vue');
		const textarea = document.createElement('textarea');
		const result = render(MkAutocomplete, {
			props: { type: 'emoji', q: '<b>$$', textarea, close: vi.fn(), x: 0, y: 0 },
			global: { stubs: { MkCustomEmoji: true, MkEmoji: true, MkUserName: true } },
		});
		for (let i = 0; i < 6; i++) {
			await Promise.resolve();
			await nextTick();
		}
		const bolds = result.container.querySelector('li')!.querySelectorAll('b');
		expect(bolds).toHaveLength(1);
		expect(bolds[0].textContent).toBe('<b>$$');
		expect(result.container.querySelector('li')?.textContent).toBe('a<b>$$c$$');
		await result.rerender({ type: 'emoji', q: 'aa', textarea, close: vi.fn(), x: 0, y: 0 });
		for (let i = 0; i < 6; i++) {
			await Promise.resolve();
			await nextTick();
		}
		const firstItem = result.container.querySelector('li')!;
		const bolds2 = firstItem.querySelectorAll('b');
		expect(bolds2).toHaveLength(1);
		expect(bolds2[0].textContent).toBe('aa');
		expect(firstItem.textContent).toBe('aaaa');
	});

	test('debounces remote user queries and ignores out-of-order stale responses', async () => {
		const first = Promise.withResolvers<unknown[]>();
		const second = Promise.withResolvers<unknown[]>();
		apiMock
			.mockReturnValueOnce(first.promise)
			.mockReturnValueOnce(second.promise);
		const { default: MkAutocomplete } = await import('@/components/MkAutocomplete.vue');
		const textarea = document.createElement('textarea');
		const result = render(MkAutocomplete, {
			props: { type: 'user', q: 'a', textarea, close: vi.fn(), x: 0, y: 0 },
			global: { stubs: { MkCustomEmoji: true, MkEmoji: true, MkUserName: true } },
		});
		await nextTick();
		await result.rerender({ type: 'user', q: 'al', textarea, close: vi.fn(), x: 0, y: 0 });
		await nextTick();
		await vi.advanceTimersByTimeAsync(150);
		expect(apiMock).toHaveBeenCalledTimes(1);
		expect(apiMock).toHaveBeenCalledWith('users/search-by-username-and-host', expect.objectContaining({ username: 'al' }));

		await result.rerender({ type: 'user', q: 'alice', textarea, close: vi.fn(), x: 0, y: 0 });
		await nextTick();
		await vi.advanceTimersByTimeAsync(150);
		expect(apiMock).toHaveBeenCalledTimes(2);

		second.resolve([{ id: '2', username: 'alice', host: null, avatarUrl: '' }]);
		await second.promise;
		await nextTick();
		expect(result.container.textContent).toContain('@alice');

		first.resolve([{ id: '1', username: 'alex', host: null, avatarUrl: '' }]);
		await first.promise;
		await nextTick();
		expect(result.container.textContent).toContain('@alice');
		expect(result.container.textContent).not.toContain('@alex');
	});

	test('returns cached hashtags immediately without remote fetch', async () => {
		sessionStorage.setItem('autocomplete:hashtag:miss', JSON.stringify(['misskey', 'misskey_dev']));
		const { default: MkAutocomplete } = await import('@/components/MkAutocomplete.vue');
		const textarea = document.createElement('textarea');
		const result = render(MkAutocomplete, {
			props: { type: 'hashtag', q: 'miss', textarea, close: vi.fn(), x: 0, y: 0 },
			global: { stubs: { MkCustomEmoji: true, MkEmoji: true, MkUserName: true } },
		});
		await nextTick();
		await nextTick();
		expect(apiMock).not.toHaveBeenCalled();
		expect(result.container.textContent).toContain('misskey');
		expect(result.container.textContent).toContain('misskey_dev');
	});

	test('clears highlight when async hashtag results replace the selected candidate and follows it if still present', async () => {
		const { miLocalStorage } = await import('@/local-storage.js');
		miLocalStorage.setItem('hashtags', JSON.stringify(['mint']));
		const firstSearch = Promise.withResolvers<string[]>();
		const secondSearch = Promise.withResolvers<string[]>();
		apiMock
			.mockReturnValueOnce(firstSearch.promise)
			.mockReturnValueOnce(secondSearch.promise);

		const { default: MkAutocomplete } = await import('@/components/MkAutocomplete.vue');
		const textarea = document.createElement('textarea');
		document.body.appendChild(textarea);
		const close = vi.fn();
		const onDone = vi.fn();
		const result = render(MkAutocomplete, {
			props: { type: 'hashtag', q: '', textarea, close, x: 0, y: 0, onDone },
			global: { stubs: { MkCustomEmoji: true, MkEmoji: true, MkUserName: true } },
		});
		try {
			await nextTick();
			await nextTick();

			// Type 'm' -> starts debounced search while '#mint' is still displayed.
			await result.rerender({ type: 'hashtag', q: 'm', textarea, close, x: 0, y: 0, onDone });
			await nextTick();
			await vi.advanceTimersByTimeAsync(150);

			// Press ArrowDown to select 'mint' before async response lands.
			textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
			expect(result.container.querySelector('[data-selected="true"]')?.textContent).toBe('mint');

			// Async search returns ['misskey'] (mint gone) -> highlight clears, focus returns to textarea, Enter does NOT insert misskey.
			firstSearch.resolve(['misskey']);
			await firstSearch.promise;
			await nextTick();
			await nextTick();
			expect(result.container.querySelector('[data-selected="true"]')).toBeNull();
			expect(document.activeElement).toBe(textarea);

			textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
			expect(onDone).not.toHaveBeenCalled();
			expect(close).toHaveBeenCalledTimes(1);

			// Re-test when selected item stays in new results at a shifted index -> highlight follows 'misskey'.
			await result.rerender({ type: 'hashtag', q: 'mi', textarea, close, x: 0, y: 0, onDone });
			await nextTick();
			await vi.advanceTimersByTimeAsync(150);
			textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
			expect(result.container.querySelector('[data-selected="true"]')?.textContent).toBe('misskey');

			secondSearch.resolve(['minerva', 'misskey']);
			await secondSearch.promise;
			await nextTick();
			await nextTick();
			expect(result.container.querySelector('[data-selected="true"]')?.textContent).toBe('misskey');
			(document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
			expect(onDone).toHaveBeenCalledWith({ type: 'hashtag', value: 'misskey' });
		} finally {
			textarea.remove();
		}
	});

	test('ranks exact Unicode emoji match ahead of 30 custom prefix matches in MkAutocomplete', async () => {
		const { customEmojis } = await import('@/custom-emojis.js');
		customEmojis.value = [
			{
				name: 'black_cat',
				aliases: ['cat'],
				category: null,
				url: 'https://example.com/black_cat.png',
			},
			...Array.from({ length: 29 }, (_, i) => ({
				name: `cat_${i}`,
				aliases: [],
				category: null,
				url: `https://example.com/cat_${i}.png`,
			})),
		] as never;
		const { default: MkAutocomplete } = await import('@/components/MkAutocomplete.vue');
		const textarea = document.createElement('textarea');
		document.body.appendChild(textarea);
		const result = render(MkAutocomplete, {
			props: { type: 'emoji', q: 'cat', textarea, close: vi.fn(), x: 0, y: 0, onDone: vi.fn() },
			global: { stubs: { MkCustomEmoji: true, MkEmoji: true, MkUserName: true } },
		});
		try {
			for (let i = 0; i < 12; i++) {
				await Promise.resolve();
				await nextTick();
			}
			const items = Array.from(result.container.querySelectorAll('li'));
			expect(items.length).toBeGreaterThanOrEqual(2);
			expect(items[0]?.textContent).toContain('cat');
			expect(items[0]?.textContent).not.toContain('cat_0');
			expect(items[1]?.textContent).toContain('black_cat');
		} finally {
			textarea.remove();
			customEmojis.value = [];
		}
	});

	test('matches exact unicode shortcodes with flags excluded, casing preserved, aliasOf set, and max respected', async () => {
		const flagEmoji = emojilist.find((e) => e.category === 'flags')!;
		const catEmoji = emojilist.find((e) => e.name === 'cat' && e.category !== 'flags')!;
		const dogEmoji = emojilist.find((e) => e.name === 'dog' && e.category !== 'flags')!;
		const [firstExtra, secondExtra] = emojilist.indexOf(catEmoji) < emojilist.indexOf(dogEmoji)
			? [catEmoji, dogEmoji]
			: [dogEmoji, catEmoji];
		const extra = {
			custom: {
				[flagEmoji.char]: ['cat'],
				[catEmoji.char]: ['CatAlias', 'catalias'],
				[dogEmoji.char]: ['CatAlias', 'CAT'],
			},
		};

		expect(searchExactUnicodeEmojis(null, extra)).toEqual([]);
		expect(searchExactUnicodeEmojis(flagEmoji.name, extra)).toEqual([]);
		expect(searchExactUnicodeEmojis('cat', extra)).toEqual([
			{ emoji: catEmoji.char, name: catEmoji.name },
			{ emoji: dogEmoji.char, name: 'CAT', aliasOf: dogEmoji.name },
		]);
		expect(searchExactUnicodeEmojis('catalias', extra, 1)).toEqual([
			{ emoji: firstExtra.char, name: 'CatAlias', aliasOf: firstExtra.name },
		]);
		expect(searchExactUnicodeEmojis('catalias', extra, 5)).toEqual([
			{ emoji: firstExtra.char, name: 'CatAlias', aliasOf: firstExtra.name },
			{ emoji: secondExtra.char, name: 'CatAlias', aliasOf: secondExtra.name },
		]);

		const { store } = await import('@/store.js');
		const prevExtra = store.s.additionalUnicodeEmojiIndexes;
		store.s.additionalUnicodeEmojiIndexes = extra;
		const { default: MkAutocomplete } = await import('@/components/MkAutocomplete.vue');
		const textarea = document.createElement('textarea');
		try {
			const result = render(MkAutocomplete, {
				props: { type: 'emojiComplete', q: 'CATALIAS', textarea, close: vi.fn(), x: 0, y: 0 },
				global: { stubs: { MkCustomEmoji: true, MkEmoji: true, MkUserName: true } },
			});
			await nextTick();
			await nextTick();
			const texts = Array.from(result.container.querySelectorAll('li')).map((el) => el.textContent);
			expect(texts).toEqual([`CatAlias(${firstExtra.name})`, `CatAlias(${secondExtra.name})`]);
		} finally {
			store.s.additionalUnicodeEmojiIndexes = prevExtra;
		}
	});
});

describe('getTextareaCaretCoordinates', () => {
	test('computes border-box, content-box, normal lineHeight fallback, Firefox overflowY, and clamps position cleanly', () => {
		const textarea = document.createElement('textarea');
		textarea.value = 'hello world';
		textarea.style.boxSizing = 'border-box';
		textarea.style.borderTopWidth = '2px';
		textarea.style.borderLeftWidth = '3px';
		textarea.style.fontSize = '14px';
		textarea.style.lineHeight = 'normal';
		document.body.appendChild(textarea);

		const input = document.createElement('input');
		input.value = 'a b';
		input.style.boxSizing = 'border-box';
		input.style.height = '40px';
		input.style.paddingTop = '4px';
		input.style.paddingBottom = '4px';
		input.style.borderTopWidth = '1px';
		input.style.borderBottomWidth = '1px';
		input.style.lineHeight = '16px';
		document.body.appendChild(input);

		const observed: { style: CSSStyleDeclaration | null; text: string | null } = { style: null, text: null };
		const origAppend = document.body.appendChild.bind(document.body);
		const appendSpy = vi.spyOn(document.body, 'appendChild').mockImplementation(<T extends Node>(node: T): T => {
			const res = origAppend(node);
			if (node instanceof HTMLDivElement && node.id === 'input-textarea-caret-position-mirror-div') {
				observed.style = node.style;
				Object.defineProperty(node, 'remove', {
					configurable: true,
					value: () => {
						observed.text = node.textContent;
						HTMLElement.prototype.remove.call(node);
					},
				});
			}
			return res;
		});

		try {
			const taCoords = getTextareaCaretCoordinates(textarea, 999);
			expect(taCoords).toEqual({ top: 2, left: 3, height: 14 });
			expect(document.getElementById('input-textarea-caret-position-mirror-div')).toBeNull();
			expect(observed.text).toBe('hello world.');

			const inputCoords = getTextareaCaretCoordinates(input, -5);
			expect(inputCoords).toEqual({ top: 1, left: 0, height: 16 });
			expect(observed.style?.whiteSpace).toBe('nowrap');
			expect(observed.style?.lineHeight).toBe('30px');

			input.style.boxSizing = 'content-box';
			input.style.height = '28px';
			getTextareaCaretCoordinates(input, 2);
			expect(observed.style?.lineHeight).toBe('28px');
			expect(observed.text).toBe('a\u00a0b');

			input.style.boxSizing = 'border-box';
			input.style.height = 'auto';
			getTextareaCaretCoordinates(input, 1);
			expect(observed.style?.lineHeight).toBe('16px');

			Object.defineProperty(window, 'mozInnerScreenX', { configurable: true, value: 0 });
			Object.defineProperty(textarea, 'scrollHeight', { configurable: true, value: 200 });
			textarea.style.height = '100px';
			getTextareaCaretCoordinates(textarea, 3);
			expect(observed.style?.overflowY).toBe('scroll');
		} finally {
			appendSpy.mockRestore();
			Reflect.deleteProperty(window, 'mozInnerScreenX');
			textarea.remove();
			input.remove();
			expect(document.getElementById('input-textarea-caret-position-mirror-div')).toBeNull();
		}
	});
});
