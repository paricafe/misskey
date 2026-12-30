/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as offthreadCoreModule from '@@/js/offthread-compute-core.js';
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
import * as offthreadClientModule from '@@/js/offthread-compute-client.js';
import {
	createOffthreadComputeClient,
	disposeOffthreadComputeClientForTest,
} from '@@/js/offthread-compute-client.js';
import { resetPakkiApiRuntime, setPakkiApiRuntime } from '../src/core/api-client.js';
import type { PakkiApiRuntime } from '../src/core/api-client.js';
import { createWarmupScheduler } from '@@/js/warmup-scheduler.js';
import { setCustomEmojis } from '../src/runtime/session.js';
import * as pakkiWarmup from '../src/core/pakki-warmup.js';
import {
	disposePakkiEmojiWarmup,
	ensurePakkiPickerSessionOpen,
	initPakkiEmojiWarmup,
	notifyPakkiPickerClosed,
	notifyPakkiPickerOpened,
	warmPakkiEmojiSearchIntent,
} from '../src/emoji/pakki-emoji-warmup.js';
import { usePakkiPaginator } from '../src/pages/shared/use-pakki-paginator.js';
import {
	PakkiEmojiPicker,
	PakkiEmojiPickerProvider,
	resetPakkiEmojiPickerRuntimeForTest,
	resetPakkiEmojiPickersForTest,
	searchPakkiEmojis,
} from '../src/emoji/index.js';
import { searchAutocompleteExactUnicodeEmojis } from '../src/composer/autocomplete.js';
import { emojilist } from '@@/js/emojilist.js';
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

	it('defers Pakki offthread worker boot until search intent and uses chunked CPU MFM warmup before worker startup', async () => {
		const sentMessages: WorkerRequestMessage[] = [];
		const fakeWorker = {
			onmessage: null as ((ev: MessageEvent<WorkerResponseMessage>) => void) | null,
			onerror: null as ((ev: Event) => void) | null,
			postMessage(msg: WorkerRequestMessage) {
				sentMessages.push(msg);
			},
			terminate: vi.fn(),
		} as unknown as Worker;
		const createWorker = vi.fn(() => fakeWorker);
		const client = createOffthreadComputeClient({ createWorker });
		const sharedSpy = vi.spyOn(offthreadClientModule, 'getSharedOffthreadComputeClient').mockReturnValue(client);
		const chunkedSpy = vi.spyOn(pakkiWarmup, 'enqueuePakkiChunkedCpu').mockImplementation(() => {});
		const idleSpy = vi.spyOn(pakkiWarmup, 'enqueuePakkiWarmup').mockImplementation(() => {});

		try {
			setCustomEmojis([makeEmoji('pakki_lazy_cat')]);
			initPakkiEmojiWarmup();
			expect(createWorker).not.toHaveBeenCalled();
			expect(client.isWorkerRunning()).toBe(false);
			expect(idleSpy.mock.calls.some(([spec]) => spec.group === 'emoji:catalog-cpu')).toBe(false);

			const container = document.createElement('div');
			document.body.appendChild(container);
			const root = createRoot(container);
			const Probe = () => {
				usePakkiPaginator({
					endpoint: 'notes/timeline',
					params: {},
					allowSpeculativePrefetch: true,
					fetcher: async () => [{
						id: 'n1',
						createdAt: '2026-01-01T00:00:00.000Z',
						text: '**pakki chunked**',
					}],
				});
				return null;
			};
			await act(async () => {
				root.render(createElement(Probe));
				await Promise.resolve();
			});
			expect(createWorker).not.toHaveBeenCalled();
			expect(idleSpy.mock.calls.some(([spec]) => spec.group === 'prep:mfm')).toBe(false);
			root.unmount();
			container.remove();

			warmPakkiEmojiSearchIntent();
			expect(createWorker).toHaveBeenCalledTimes(1);
			expect(client.isWorkerRunning()).toBe(true);
			expect(sentMessages.filter((m) => m.type === 'sync-custom')).toHaveLength(1);
		} finally {
			disposePakkiEmojiWarmup();
			setCustomEmojis([]);
			sharedSpy.mockRestore();
			chunkedSpy.mockRestore();
			idleSpy.mockRestore();
			client.dispose();
		}
	});

	it('holds worker lease while Pakki picker session is open and releases cleanly on close, supersede, and dispose', () => {
		vi.useFakeTimers();
		const terminated = vi.fn();
		const fakeWorker = {
			onmessage: null as ((ev: MessageEvent<WorkerResponseMessage>) => void) | null,
			onerror: null as ((ev: Event) => void) | null,
			postMessage: vi.fn(),
			terminate: terminated,
		} as unknown as Worker;
		const client = createOffthreadComputeClient({
			createWorker: () => fakeWorker,
			idleTimeoutMs: 300_000,
			hiddenIdleTimeoutMs: 60_000,
		});
		const sharedSpy = vi.spyOn(offthreadClientModule, 'getSharedOffthreadComputeClient').mockReturnValue(client);
		const idleSpy = vi.spyOn(pakkiWarmup, 'enqueuePakkiWarmup').mockImplementation(() => {});

		try {
			setCustomEmojis([makeEmoji('pakki_hold_cat')]);
			const token1 = notifyPakkiPickerOpened();
			expect(client.isWorkerRunning()).toBe(true);
			vi.advanceTimersByTime(600_000);
			expect(client.isWorkerRunning()).toBe(true);

			const token2 = notifyPakkiPickerOpened();
			notifyPakkiPickerClosed({ superseded: true, sessionToken: token1 });
			vi.advanceTimersByTime(600_000);
			expect(client.isWorkerRunning()).toBe(true);

			expect(ensurePakkiPickerSessionOpen()).toBe(token2);
			notifyPakkiPickerClosed({ superseded: false, sessionToken: token2 });
			vi.advanceTimersByTime(299_999);
			expect(client.isWorkerRunning()).toBe(true);
			vi.advanceTimersByTime(1);
			expect(client.isWorkerRunning()).toBe(false);
			expect(terminated).toHaveBeenCalledTimes(1);

			notifyPakkiPickerOpened();
			expect(client.isWorkerRunning()).toBe(true);
			disposePakkiEmojiWarmup();
			vi.advanceTimersByTime(300_000);
			expect(client.isWorkerRunning()).toBe(false);
		} finally {
			disposePakkiEmojiWarmup();
			setCustomEmojis([]);
			sharedSpy.mockRestore();
			idleSpy.mockRestore();
			client.dispose();
		}
	});

	it('falls back to Pakki chunked CPU MFM warmup when worker idle-recycles before idle task executes', async () => {
		vi.useFakeTimers();
		const fakeWorker = {
			onmessage: null as ((ev: MessageEvent<WorkerResponseMessage>) => void) | null,
			onerror: null as ((ev: Event) => void) | null,
			postMessage: vi.fn(),
			terminate: vi.fn(),
		} as unknown as Worker;
		const createWorker = vi.fn(() => fakeWorker);
		const client = createOffthreadComputeClient({
			createWorker,
			idleTimeoutMs: 50,
		});
		const scheduler = createWarmupScheduler({ initialDelayMs: 0 });
		const sharedSpy = vi.spyOn(offthreadClientModule, 'getSharedOffthreadComputeClient').mockReturnValue(client);
		const idleSpy = vi.spyOn(pakkiWarmup, 'enqueuePakkiWarmup').mockImplementation((spec) => scheduler.enqueue(spec));
		const chunkedSpy = vi.spyOn(pakkiWarmup, 'enqueuePakkiChunkedCpu').mockImplementation((spec) => scheduler.enqueueChunkedCpu(spec));

		const container = document.createElement('div');
		document.body.appendChild(container);
		const root = createRoot(container);
		try {
			setPakkiApiRuntime({
				request: async () => [{
					id: 'n9',
					createdAt: '2026-01-01T00:00:00.000Z',
					text: '**pakki recycled fallback**',
				}],
				requestGet: async () => [],
				connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
				subscribeNote: () => () => {},
			} as PakkiApiRuntime);
			expect(client.ensureWorkerReady()).toBe(true);
			let fetchCalls = 0;
			let latestHandle: { prefetchOlder?: () => void } | null = null;
			const Probe = () => {
				latestHandle = usePakkiPaginator({
					endpoint: 'notes/timeline',
					params: {},
					allowSpeculativePrefetch: true,
					historyCache: false,
					fetcher: async () => {
						fetchCalls += 1;
						return [{
							id: 'n10',
							createdAt: '2026-01-01T00:00:00.000Z',
							text: '**head**',
						}];
					},
				});
				return null;
			};
			await act(async () => {
				root.render(createElement(Probe));
				await Promise.resolve();
			});
			await act(async () => {
				await Promise.resolve();
				await Promise.resolve();
			});
			expect(fetchCalls).toBe(1);
			expect(latestHandle).not.toBeNull();
			act(() => {
				latestHandle!.prefetchOlder?.();
			});
			const prefetchTask = idleSpy.mock.calls.find(([spec]) => spec.id.startsWith('page:older:pakki:'))?.[0];
			expect(prefetchTask).toBeDefined();
			await act(async () => {
				await prefetchTask!.run(new AbortController().signal);
			});
			scheduler.cancel(prefetchTask!.id);

			const mfmTask = idleSpy.mock.calls.find(([spec]) => spec.group === 'prep:mfm')?.[0];
			expect(mfmTask).toBeDefined();

			vi.advanceTimersByTime(50);
			expect(client.isWorkerRunning()).toBe(false);

			await vi.advanceTimersByTimeAsync(400);
			expect(chunkedSpy).toHaveBeenCalledTimes(1);
			expect(chunkedSpy.mock.calls[0]![0].id).toBe(`${mfmTask!.id}:chunked`);
			expect(hasPakkiMfmCached('**pakki recycled fallback**', false)).toBe(true);
			expect(createWorker).toHaveBeenCalledTimes(1);
		} finally {
			act(() => root.unmount());
			container.remove();
			resetPakkiApiRuntime();
			scheduler.dispose();
			sharedSpy.mockRestore();
			idleSpy.mockRestore();
			chunkedSpy.mockRestore();
			client.dispose();
		}
	});

	it('recycles shared fallback search index on idle timeout and reuses exact unicode shortcode lookup', () => {
		vi.useFakeTimers();
		const compileCustomSpy = vi.spyOn(offthreadCoreModule, 'compileCustomEmojiIndex');
		const compileUnicodeSpy = vi.spyOn(offthreadCoreModule, 'compileUnicodeEmojiIndex');
		const client = createOffthreadComputeClient({
			createWorker: () => null,
			idleTimeoutMs: 300_000,
			hiddenIdleTimeoutMs: 60_000,
		});
		const sharedSpy = vi.spyOn(offthreadClientModule, 'getSharedOffthreadComputeClient').mockReturnValue(client);
		try {
			const emojis = [makeEmoji('idle_neko', ['cat_idle'])];
			const extra = { en: { '🐱': ['NekoWord'] } };
			const first = searchPakkiEmojis('idle_neko', {
				customEmojis: emojis,
				additionalUnicodeEmojiIndexes: extra,
			});
			expect(first.custom.map((item) => item.name)).toEqual(['idle_neko']);
			expect(compileCustomSpy).toHaveBeenCalledTimes(1);
			expect(compileUnicodeSpy).toHaveBeenCalledTimes(1);

			expect(searchPakkiEmojis('nekoword', {
				customEmojis: emojis,
				additionalUnicodeEmojiIndexes: extra,
			}).unicode.map((item) => item.char)).toEqual(['🐱']);
			expect(compileCustomSpy).toHaveBeenCalledTimes(1);
			expect(compileUnicodeSpy).toHaveBeenCalledTimes(1);

			vi.advanceTimersByTime(300_000);

			const afterRecycle = searchPakkiEmojis('cat_idle', { customEmojis: emojis });
			expect(afterRecycle.custom.map((item) => item.name)).toEqual(['idle_neko']);
			expect(compileCustomSpy).toHaveBeenCalledTimes(2);
			expect(compileUnicodeSpy).toHaveBeenCalledTimes(2);

			const flag = emojilist.find((e) => e.category === 'flags')!;
			const cat = emojilist.find((e) => e.name === 'cat' && e.category !== 'flags')!;
			expect(searchAutocompleteExactUnicodeEmojis(flag.name)).toEqual([]);
			expect(searchAutocompleteExactUnicodeEmojis('CAT', { en: { [flag.char]: ['cat'] } })).toEqual([
				{ emoji: cat.char, name: cat.name },
			]);
		} finally {
			sharedSpy.mockRestore();
			compileCustomSpy.mockRestore();
			compileUnicodeSpy.mockRestore();
			client.dispose();
		}
	});
});
