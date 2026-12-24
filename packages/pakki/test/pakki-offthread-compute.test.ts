/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	compileCustomEmojiIndex,
	compileUnicodeEmojiIndex,
	parseMfmBatchItems,
	searchCompiledCustomEmojis,
	searchCompiledUnicodeEmojis,
} from '@@/js/offthread-compute-core.js';
import type {
	CompiledCustomEmojiIndex,
	CompiledUnicodeEmojiIndex,
	WorkerRequestMessage,
	WorkerResponseMessage,
} from '@@/js/offthread-compute-core.js';
import { disposeOffthreadComputeClientForTest } from '@@/js/offthread-compute-client.js';
import {
	PakkiEmojiPicker,
	PakkiEmojiPickerProvider,
	resetPakkiEmojiPickerRuntimeForTest,
	resetPakkiEmojiPickersForTest,
	searchPakkiEmojis,
} from '../src/emoji/index.js';
import {
	clearMfmParseCacheForTest,
	hasPakkiMfmCached,
	parseMfmCached,
	seedPakkiSpeculativeMfmAstBatch,
} from '../src/mfm/mfm-context.js';
import type * as Misskey from 'misskey-js';

function makeEmoji(name: string, aliases: string[] = []): Misskey.entities.EmojiSimple {
	return {
		aliases,
		name,
		category: null,
		url: `https://example.com/emoji/${name}.png`,
	};
}

function setInputVal(input: HTMLInputElement, value: string) {
	const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
	setter?.call(input, value);
	input.dispatchEvent(new window.Event('input', { bubbles: true }));
}

describe('pakki offthread compute integration', () => {
	const roots: Root[] = [];
	const containers: HTMLElement[] = [];

	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
		for (const root of roots.splice(0)) {
			act(() => root.unmount());
		}
		for (const el of containers.splice(0)) {
			el.remove();
		}
		clearMfmParseCacheForTest();
		disposeOffthreadComputeClientForTest();
		resetPakkiEmojiPickersForTest();
		resetPakkiEmojiPickerRuntimeForTest();
	});

	it('searches 12,000 custom emojis and unicode indexes via compiled cache', () => {
		const emojis = Array.from({ length: 12_000 }, (_, i) => makeEmoji(`pk_${i}`, i % 4 === 0 ? [`alias_${i}`] : []));
		emojis.push(makeEmoji('special_neko', ['cat_friend']));

		const result = searchPakkiEmojis('special_neko', {
			customEmojis: emojis,
			additionalUnicodeEmojiIndexes: {
				'ja-JP': {
					'🐱': ['neko_jp'],
				},
			},
		});
		expect(result.custom.map((item) => item.name)).toEqual(['special_neko']);

		const jpResult = searchPakkiEmojis('neko_jp', {
			customEmojis: emojis,
			additionalUnicodeEmojiIndexes: {
				'ja-JP': {
					'🐱': ['neko_jp'],
				},
			},
		});
		expect(jpResult.unicode.map((item) => item.char)).toEqual(['🐱']);
	});

	it('uses Web Worker for PakkiEmojiPicker search and handles fast Enter before worker replies', async () => {
		vi.useFakeTimers();
		let customVersion = -1;
		let customIndex: CompiledCustomEmojiIndex | null = null;
		let unicodeBaseVersion = -1;
		let unicodeExtraVersion = -1;
		let unicodeBase: readonly { name: string; char: string }[] = [];
		let unicodeIndex: CompiledUnicodeEmojiIndex | null = null;
		const pendingReplies: Array<() => void> = [];

		class MockWorker {
			public onmessage: ((ev: MessageEvent<WorkerResponseMessage>) => void) | null = null;
			public onerror: ((ev: Event) => void) | null = null;
			public postMessage(msg: WorkerRequestMessage) {
				if (msg.type === 'sync-custom') {
					customVersion = msg.version;
					customIndex = compileCustomEmojiIndex(msg.emojis);
				} else if (msg.type === 'sync-unicode') {
					if (msg.base) {
						unicodeBase = msg.base;
						unicodeBaseVersion = msg.baseVersion;
					}
					unicodeExtraVersion = msg.extraVersion;
					unicodeIndex = compileUnicodeEmojiIndex(unicodeBase, msg.additionalIndexes ?? []);
				} else if (msg.type === 'search') {
					pendingReplies.push(() => {
						const customIndices = msg.includeCustom && customIndex && customVersion === msg.customVersion
							? searchCompiledCustomEmojis(customIndex, msg.query, msg.max)
							: [];
						const unicodeIndices = msg.includeUnicode
							&& unicodeIndex
							&& unicodeBaseVersion === msg.unicodeBaseVersion
							&& unicodeExtraVersion === msg.unicodeExtraVersion
							? searchCompiledUnicodeEmojis(unicodeIndex, msg.query, msg.max)
							: [];
						this.onmessage?.({
							data: {
								type: 'search-result',
								reqId: msg.reqId,
								customVersion: msg.customVersion,
								unicodeBaseVersion: msg.unicodeBaseVersion,
								unicodeExtraVersion: msg.unicodeExtraVersion,
								customIndices,
								unicodeIndices,
							},
						} as MessageEvent<WorkerResponseMessage>);
					});
				}
			}
			public terminate() {}
		}

		vi.stubGlobal('Worker', MockWorker);

		const onChosen = vi.fn();
		const container = window.document.createElement('div');
		window.document.body.appendChild(container);
		containers.push(container);
		const root = createRoot(container);
		roots.push(root);
		act(() => {
			root.render(createElement(PakkiEmojiPickerProvider, {
				value: { customEmojis: [makeEmoji('blobcat'), makeEmoji('other_emoji')] },
			}, createElement(PakkiEmojiPicker, { onChosen })));
		});

		const input = container.querySelector('input[type="search"]') as HTMLInputElement;
		act(() => {
			setInputVal(input, 'blob');
		});
		act(() => {
			input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
		});
		expect(onChosen).toHaveBeenCalledWith(':blobcat:');

		await act(async () => {
			vi.advanceTimersByTime(45);
		});
		expect(pendingReplies).toHaveLength(1);
		await act(async () => {
			pendingReplies.shift()!();
			await Promise.resolve();
		});
		expect(container.querySelector('button[title="blobcat"]')).not.toBeNull();

		act(() => {
			setInputVal(input, 'other');
		});
		expect(container.querySelector('button[title="blobcat"]')).toBeNull();

		act(() => {
			root.render(createElement(PakkiEmojiPickerProvider, {
				value: { customEmojis: [makeEmoji('doggy')] },
			}, createElement(PakkiEmojiPicker, { onChosen })));
		});
		act(() => {
			setInputVal(input, 'dogg');
		});
		act(() => {
			input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
		});
		expect(onChosen).toHaveBeenLastCalledWith(':doggy:');
	});

	it('seeds Pakki speculative MFM AST cache from batch parse output', () => {
		const results = parseMfmBatchItems([
			{ mode: 'full', text: '**pakki batch note**' },
			{ mode: 'simple', text: 'alice :blobcat:' },
		]);
		seedPakkiSpeculativeMfmAstBatch(results);
		expect(hasPakkiMfmCached('**pakki batch note**', false)).toBe(true);
		expect(hasPakkiMfmCached('alice :blobcat:', true)).toBe(true);
		expect(parseMfmCached('**pakki batch note**', false).length).toBeGreaterThan(0);
	});
});
