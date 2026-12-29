/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi, afterEach } from 'vitest';

vi.mock('mfm-js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('mfm-js')>();
	return {
		...actual,
		parse: vi.fn(actual.parse),
		parseSimple: vi.fn(actual.parseSimple),
	};
});

vi.mock('@@/js/offthread-compute-core.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@@/js/offthread-compute-core.js')>();
	return {
		...actual,
		compileCustomEmojiIndex: vi.fn(actual.compileCustomEmojiIndex),
		compileUnicodeEmojiIndex: vi.fn(actual.compileUnicodeEmojiIndex),
	};
});

import * as mfm from 'mfm-js';
import { emojilist } from '@@/js/emojilist.js';
import {
	clearMfmAstCachesForTest,
	hasMfmCached,
	parseMfmCached,
	seedSpeculativeMfmAstBatch,
} from '@@/js/mfm-renderer.js';
import {
	compileCustomEmojiIndex,
	compileUnicodeEmojiIndex,
	parseMfmBatchItems,
	searchCompiledCustomEmojis,
	searchCompiledUnicodeEmojis,
	toCompactCustomEmojis,
	toCompactUnicodeEmojis,
} from '@@/js/offthread-compute-core.js';
import type {
	CompactCustomEmojiItem,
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
import { createWarmupScheduler } from '@@/js/warmup-scheduler.js';
import { enqueueClassicMfmWarmup } from '@/utility/mfm-warmup.js';
import * as routeWarmup from '@/utility/route-warmup.js';
import { customEmojiNamesByCategory, customEmojis } from '@/custom-emojis.js';
import {
	disposeClassicEmojiWarmup,
	ensureClassicPickerSessionOpen,
	initClassicEmojiWarmup,
	notifyClassicPickerClosed,
	notifyClassicPickerOpened,
	warmClassicEmojiSearchIntent,
} from '@/utility/emoji-warmup.js';

function make12kCustomEmojis(): CompactCustomEmojiItem[] {
	const items: CompactCustomEmojiItem[] = [
		{ name: 'zz_cat_sub', aliases: ['neko'] },
		{ name: 'alpha_alias', aliases: ['my_cat_sub_alias'] },
		{ name: 'cat_prefix', aliases: [] },
		{ name: 'beta_alias_prefix', aliases: ['caterpillar'] },
		{ name: 'exact_alias_holder', aliases: ['cat'] },
		{ name: 'Cat', aliases: ['CAT'] },
		{ name: 'happy_cat_party', aliases: [] },
		{ name: 'party_emoji', aliases: ['happy_kitty'] },
		{ name: 'happy_mix', aliases: ['my_cat_tag'] },
		{ name: 'neko_chan', aliases: ['にゃんこ', 'kawaii_cat'] },
	];
	for (let i = items.length; i < 12_000; i++) {
		const grp = i % 17;
		items.push({
			name: `guild_${grp}_emoji_${i}`,
			aliases: i % 5 === 0 ? [`alias_${i}`, `tag_${grp}`] : i % 3 === 0 ? [`alt_${i}`] : [],
		});
	}
	return items;
}

function refSearchCustom(emojis: readonly CompactCustomEmojiItem[], normalizedQuery: string, max = 100): number[] {
	const seen = new Set<number>();
	const out: number[] = [];
	const add = (idx: number) => {
		if (!seen.has(idx) && out.length < max) {
			seen.add(idx);
			out.push(idx);
		}
	};
	if (normalizedQuery.includes(' ')) {
		const kws = normalizedQuery.split(' ').filter((k) => k.length > 0);
		if (kws.length === 0) return [];
		const exact = emojis.findIndex((item) => item.name.toLowerCase() === normalizedQuery);
		if (exact >= 0) add(exact);
		for (let i = 0; i < emojis.length && out.length < max; i++) {
			if (i === exact) continue;
			const ln = emojis[i]!.name.toLowerCase();
			if (kws.every((k) => ln.includes(k))) add(i);
		}
		for (let i = 0; i < emojis.length && out.length < max; i++) {
			if (i === exact) continue;
			const ln = emojis[i]!.name.toLowerCase();
			const la = emojis[i]!.aliases.map((a) => a.toLowerCase());
			if (kws.every((k) => ln.includes(k) || la.some((a) => a.includes(k)))) add(i);
		}
		return out;
	}
	const exact = emojis.findIndex((item) => item.name.toLowerCase() === normalizedQuery);
	if (exact >= 0) add(exact);
	for (let i = 0; i < emojis.length && out.length < max; i++) {
		if (emojis[i]!.aliases.some((a) => a.toLowerCase() === normalizedQuery)) add(i);
	}
	for (let i = 0; i < emojis.length && out.length < max; i++) {
		if (emojis[i]!.name.toLowerCase().startsWith(normalizedQuery)) add(i);
	}
	for (let i = 0; i < emojis.length && out.length < max; i++) {
		if (emojis[i]!.aliases.some((a) => a.toLowerCase().startsWith(normalizedQuery))) add(i);
	}
	for (let i = 0; i < emojis.length && out.length < max; i++) {
		if (emojis[i]!.name.toLowerCase().includes(normalizedQuery)) add(i);
	}
	for (let i = 0; i < emojis.length && out.length < max; i++) {
		if (emojis[i]!.aliases.some((a) => a.toLowerCase().includes(normalizedQuery))) add(i);
	}
	return out;
}

function createFakeWorkerBridge(options?: { deferResponses?: boolean }) {
	let customVersion = -1;
	let customIndex: CompiledCustomEmojiIndex | null = null;
	let unicodeBaseVersion = -1;
	let unicodeExtraVersion = -1;
	let unicodeBase: readonly { name: string; char: string }[] = [];
	let unicodeIndex: CompiledUnicodeEmojiIndex | null = null;

	const sentMessages: WorkerRequestMessage[] = [];
	const deferredQueue: Array<() => void> = [];
	const terminated = vi.fn();

	const worker = {
		onmessage: null as ((ev: MessageEvent<WorkerResponseMessage>) => void) | null,
		onerror: null as ((ev: Event) => void) | null,
		postMessage(msg: WorkerRequestMessage) {
			structuredClone(msg);
			sentMessages.push(msg);
			const process = () => {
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
					const customIndices = msg.includeCustom && customIndex && customVersion === msg.customVersion
						? searchCompiledCustomEmojis(customIndex, msg.query, msg.max)
						: [];
					const unicodeIndices = msg.includeUnicode
						&& unicodeIndex
						&& unicodeBaseVersion === msg.unicodeBaseVersion
						&& unicodeExtraVersion === msg.unicodeExtraVersion
						? searchCompiledUnicodeEmojis(unicodeIndex, msg.query, msg.max)
						: [];
					worker.onmessage?.({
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
				} else if (msg.type === 'parse-mfm-batch') {
					worker.onmessage?.({
						data: {
							type: 'parse-mfm-batch-result',
							reqId: msg.reqId,
							results: parseMfmBatchItems(msg.items),
						},
					} as MessageEvent<WorkerResponseMessage>);
				}
			};
			if (options?.deferResponses && (msg.type === 'search' || msg.type === 'parse-mfm-batch')) {
				deferredQueue.push(process);
			} else if (msg.type === 'sync-custom' || msg.type === 'sync-unicode') {
				process();
			} else {
				queueMicrotask(process);
			}
		},
		terminate: terminated,
	};

	return {
		worker: worker as unknown as Worker,
		rawWorker: worker,
		sentMessages,
		deferredQueue,
		terminated,
	};
}

describe('offthread compute core and client', () => {
	afterEach(() => {
		vi.useRealTimers();
		clearMfmAstCachesForTest();
		disposeOffthreadComputeClientForTest();
		vi.restoreAllMocks();
	});

	test('matches reference tiered search across 12,000 custom emojis and unicode indexes within latency budget', () => {
		const custom = make12kCustomEmojis();
		const compileStart = performance.now();
		const customIndex = compileCustomEmojiIndex(custom);
		const compileMs = performance.now() - compileStart;

		const queries = ['cat', 'neko', 'happy cat', 'guild_3', 'emoji_999', 'tag_5', 'にゃんこ', 'alias_120'];
		const queryTimings: number[] = [];
		for (const q of queries) {
			const start = performance.now();
			const actual = searchCompiledCustomEmojis(customIndex, q, 100);
			const elapsed = performance.now() - start;
			queryTimings.push(elapsed);
			const expected = refSearchCustom(custom, q, 100);
			expect(actual).toEqual(expected);
			expect(elapsed).toBeLessThan(25);
		}
		expect(compileMs).toBeLessThan(500);
		console.info(`[p4a-bench] custom12k compile=${compileMs.toFixed(2)}ms avgQuery=${(queryTimings.reduce((a, b) => a + b, 0) / queryTimings.length).toFixed(3)}ms`);

		const unicodeCompact = toCompactUnicodeEmojis(emojilist);
		const unicodeIndex = compileUnicodeEmojiIndex(unicodeCompact, [
			{
				'🐱': ['nekoneko_prefix', '猫'],
				'😺': ['my_nekoneko_sub', '笑顔の猫'],
				'😸': ['neko', 'smile_cat'],
			},
		]);
		const nekoHits = searchCompiledUnicodeEmojis(unicodeIndex, 'nekoneko', 100).map((idx) => emojilist[idx]!.char);
		expect(nekoHits).toEqual(['🐱', '😺']);
		const jpMulti = searchCompiledUnicodeEmojis(unicodeIndex, 'neko smile', 100).map((idx) => emojilist[idx]!.char);
		expect(jpMulti).toContain('😸');
		const kanjiHit = searchCompiledUnicodeEmojis(unicodeIndex, '猫', 100).map((idx) => emojilist[idx]!.char);
		expect(kanjiHit).toContain('🐱');
	});

	test('syncs 12k custom emojis once per version and coalesces superseded searches', async () => {
		const bridge = createFakeWorkerBridge({ deferResponses: true });
		const client = createOffthreadComputeClient({ createWorker: () => bridge.worker });
		const custom = make12kCustomEmojis();

		client.syncCustomCatalog(1, custom);
		const p1 = client.searchEmojis({ query: 'cat', customVersion: 1, customEmojis: custom, unicodeBase: emojilist });
		const p2 = client.searchEmojis({ query: 'neko', customVersion: 1, customEmojis: custom, unicodeBase: emojilist });
		const p3 = client.searchEmojis({ query: 'happy cat', customVersion: 1, customEmojis: custom, unicodeBase: emojilist });

		expect(await p1).toBeNull();
		expect(await p2).toBeNull();

		for (const flush of bridge.deferredQueue.splice(0)) {
			flush();
		}

		const res3 = await p3;
		expect(res3).not.toBeNull();
		expect(res3!.customIndices.map((idx) => custom[idx]!.name)).toEqual(['happy_cat_party', 'happy_mix']);
		expect(bridge.sentMessages.filter((m) => m.type === 'sync-custom')).toHaveLength(1);
		expect(bridge.sentMessages.filter((m) => m.type === 'sync-unicode')).toHaveLength(1);

		const p4 = client.searchEmojis({ query: 'cat', customVersion: 1, customEmojis: custom, unicodeBase: emojilist });
		for (const flush of bridge.deferredQueue.splice(0)) {
			flush();
		}
		expect((await p4)!.customIndices.length).toBeGreaterThan(0);
		expect(bridge.sentMessages.filter((m) => m.type === 'sync-custom')).toHaveLength(1);

		const nextCustom = [...custom, { name: 'cat_brand_new', aliases: [] }];
		const p5 = client.searchEmojis({ query: 'cat_brand_new', customVersion: 2, customEmojis: nextCustom, unicodeBase: emojilist });
		for (const flush of bridge.deferredQueue.splice(0)) {
			flush();
		}
		expect((await p5)!.customIndices.map((idx) => nextCustom[idx]!.name)).toEqual(['cat_brand_new']);
		expect(bridge.sentMessages.filter((m) => m.type === 'sync-custom')).toHaveLength(2);
		client.dispose();
	});

	test('falls back transparently when Worker is unavailable or errors mid-flight', async () => {
		const fallbackClient = createOffthreadComputeClient({ createWorker: () => null });
		const custom = toCompactCustomEmojis([{ name: 'blobcat', aliases: ['neko'] }]);
		const searchRes = await fallbackClient.searchEmojis({ query: 'blob', customVersion: 1, customEmojis: custom, unicodeBase: emojilist });
		expect(searchRes?.customIndices).toEqual([0]);
		const batchRes = await fallbackClient.parseMfmBatch([{ mode: 'full', text: '**hello** :blobcat:' }]);
		expect(batchRes).toHaveLength(1);
		expect(batchRes[0]!.ast.length).toBeGreaterThan(0);
		expect(fallbackClient.isUsingWorker()).toBe(false);
		fallbackClient.dispose();

		const bridge = createFakeWorkerBridge({ deferResponses: true });
		const crashingClient = createOffthreadComputeClient({ createWorker: () => bridge.worker });
		const inflightSearch = crashingClient.searchEmojis({ query: 'neko', customVersion: 1, customEmojis: custom });
		const inflightBatch = crashingClient.parseMfmBatch([{ mode: 'full', text: '_fallback_' }]);
		bridge.rawWorker.onerror?.(new Event('error'));
		expect(crashingClient.isUsingWorker()).toBe(false);
		expect(bridge.terminated).toHaveBeenCalledTimes(1);
		expect((await inflightSearch)?.customIndices).toEqual([0]);
		expect((await inflightBatch)[0]?.ast.length).toBeGreaterThan(0);
		crashingClient.dispose();

		const bridge2 = createFakeWorkerBridge({ deferResponses: true });
		const noFallbackClient = createOffthreadComputeClient({ createWorker: () => bridge2.worker });
		const speculative = noFallbackClient.parseMfmBatch([{ mode: 'full', text: '_skip_' }], { allowMainThreadFallback: false });
		bridge2.rawWorker.onerror?.(new Event('error'));
		expect(await speculative).toEqual([]);
		expect(await noFallbackClient.parseMfmBatch([{ mode: 'full', text: '_skip2_' }], { allowMainThreadFallback: false })).toEqual([]);
		noFallbackClient.dispose();
	});

	test('preserves multi-index priority, dedups before cap, prefers exact case, and clones reactive Proxy additional indexes', async () => {
		const caseIndex = compileCustomEmojiIndex([
			{ name: 'Cat', aliases: [] },
			{ name: 'cat', aliases: [] },
		]);
		expect(searchCompiledCustomEmojis(caseIndex, 'cat', 10, 'cat')).toEqual([1, 0]);
		expect(searchCompiledCustomEmojis(caseIndex, 'cat', 10, 'Cat')).toEqual([0, 1]);

		const dupAliasItems: CompactCustomEmojiItem[] = [];
		for (let i = 0; i < 50; i++) {
			dupAliasItems.push({ name: `exact_${i}`, aliases: ['neko', 'NEKO'] });
		}
		for (let i = 0; i < 50; i++) {
			dupAliasItems.push({ name: `pref_${i}`, aliases: ['nekoprefix'] });
		}
		expect(searchCompiledCustomEmojis(compileCustomEmojiIndex(dupAliasItems), 'neko', 100)).toHaveLength(100);

		const orderedUnicode = compileUnicodeEmojiIndex(
			[
				{ name: 'first_emoji', char: '🇦' },
				{ name: 'second_emoji', char: '🇧' },
			],
			[
				{ '🇧': ['alpha_word'] },
				{ '🇦': ['alpha_word'] },
			],
		);
		expect(searchCompiledUnicodeEmojis(orderedUnicode, 'alpha', 10)).toEqual([1, 0]);
		expect(searchCompiledUnicodeEmojis(orderedUnicode, 'alpha_word', 10)).toEqual([1, 0]);

		const dedupUnicode = compileUnicodeEmojiIndex(
			[
				{ name: 'alpha', char: '🇦' },
				{ name: 'beta', char: '🇧' },
				{ name: 'gamma', char: '🇬' },
			],
			[
				{ '🇦': ['my_sub_hit'] },
				{ '🇦': ['my_sub_hit'], '🇧': ['my_sub_hit'], '🇬': ['my_sub_hit'] },
			],
		);
		expect(searchCompiledUnicodeEmojis(dedupUnicode, 'sub_hit', 2)).toEqual([0, 1]);

		const bridge = createFakeWorkerBridge();
		const client = createOffthreadComputeClient({ createWorker: () => bridge.worker });
		const proxiedWords = new Proxy(['nekoneko'], {});
		const proxiedIndex = new Proxy({ '🐱': proxiedWords }, {});
		const res = await client.searchEmojis({
			query: 'nekoneko',
			unicodeBase: emojilist,
			additionalUnicodeIndexes: [proxiedIndex],
		});
		expect(res?.unicodeIndices.map((idx) => emojilist[idx]!.char)).toContain('🐱');
		client.dispose();
	});

	test('pre-parses 40 notes via batch worker message and hits main-thread cache with zero mfm.parse calls', async () => {
		const bridge = createFakeWorkerBridge();
		const client = createOffthreadComputeClient({ createWorker: () => bridge.worker });
		const notes = Array.from({ length: 40 }, (_, i) => `Note **#${i}** with https://example.com/${i} :cat:`);

		const results = await client.parseMfmBatch(
			notes.map((text) => ({ mode: 'full' as const, text })),
		);
		expect(results).toHaveLength(40);
		seedSpeculativeMfmAstBatch(results);

		const parseMock = vi.mocked(mfm.parse);
		parseMock.mockClear();
		for (const text of notes) {
			expect(hasMfmCached(text, false)).toBe(true);
			expect(parseMfmCached(text).length).toBeGreaterThan(0);
		}
		expect(parseMock).not.toHaveBeenCalled();
		client.dispose();
	});

	test('places exact localized keyword matches ahead of prefix matches before max truncation', () => {
		const base = [
			...Array.from({ length: 35 }, (_, i) => ({
				name: `house_prefix_${i}`,
				char: String.fromCodePoint(0x1f3e1 + (i % 10)) + String(i),
			})),
			{ name: 'dwelling_icon', char: '🏠' },
		];
		const localizedMap: Record<string, string[]> = {
			'🏠': ['house', '家', 'building'],
		};
		for (let i = 0; i < 35; i++) {
			localizedMap[base[i]!.char] = [`housework_${i}`, `家庭_${i}`];
		}
		const index = compileUnicodeEmojiIndex(base, [localizedMap]);

		const asciiHits = searchCompiledUnicodeEmojis(index, 'house', 30);
		expect(asciiHits).toHaveLength(30);
		expect(asciiHits[0]).toBe(35);

		const cjkHits = searchCompiledUnicodeEmojis(index, '家', 30);
		expect(cjkHits).toHaveLength(30);
		expect(cjkHits[0]).toBe(35);
	});

	test('registers catalogs lazily without booting Worker until ensureWorkerReady or search, and routes MFM warmup to chunked CPU while idle', async () => {
		const bridge = createFakeWorkerBridge();
		const createWorker = vi.fn(() => bridge.worker);
		const client = createOffthreadComputeClient({ createWorker });
		const custom = [{ name: 'lazy_cat', aliases: [] }];

		client.syncCustomCatalog(1, custom);
		client.syncUnicodeCatalog(emojilist, []);
		expect(client.canUseWorker()).toBe(true);
		expect(client.isWorkerRunning()).toBe(false);
		expect(createWorker).not.toHaveBeenCalled();

		const sharedSpy = vi.spyOn(offthreadClientModule, 'getSharedOffthreadComputeClient').mockReturnValue(client);
		const chunkedSpy = vi.spyOn(routeWarmup, 'enqueueFrontendChunkedCpu').mockImplementation(() => {});
		const idleSpy = vi.spyOn(routeWarmup, 'enqueueFrontendWarmup').mockImplementation(() => {});

		enqueueClassicMfmWarmup('tl:home', ['**lazy**']);
		expect(chunkedSpy).toHaveBeenCalledTimes(1);
		expect(idleSpy).not.toHaveBeenCalled();
		expect(createWorker).not.toHaveBeenCalled();

		expect(client.ensureWorkerReady()).toBe(true);
		expect(client.isWorkerRunning()).toBe(true);
		expect(createWorker).toHaveBeenCalledTimes(1);
		expect(bridge.sentMessages.filter((m) => m.type === 'sync-custom')).toHaveLength(1);
		expect(bridge.sentMessages.filter((m) => m.type === 'sync-unicode')).toHaveLength(1);

		enqueueClassicMfmWarmup('tl:local', ['**with worker**']);
		expect(chunkedSpy).toHaveBeenCalledTimes(1);
		expect(idleSpy).toHaveBeenCalledTimes(1);
		const idleSpec = idleSpy.mock.calls[0]![0];
		await idleSpec.run(new AbortController().signal);
		expect(bridge.sentMessages.some((m) => m.type === 'parse-mfm-batch')).toBe(true);

		sharedSpy.mockRestore();
		chunkedSpy.mockRestore();
		idleSpy.mockRestore();
		client.dispose();
	});

	test('keeps Classic emoji catalog and worker cold on initClassicEmojiWarmup until warmClassicEmojiSearchIntent fires', () => {
		const bridge = createFakeWorkerBridge();
		const createWorker = vi.fn(() => bridge.worker);
		const client = createOffthreadComputeClient({ createWorker });
		const sharedSpy = vi.spyOn(offthreadClientModule, 'getSharedOffthreadComputeClient').mockReturnValue(client);
		const enqueueSpy = vi.spyOn(routeWarmup, 'enqueueFrontendWarmup').mockImplementation(() => {});
		const prevEmojis = customEmojis.value;
		customEmojis.value = [{
			name: 'intent_cat',
			aliases: [],
			category: 'cats',
			url: 'https://example.com/intent_cat.png',
		}];

		try {
			const categorySpy = vi.spyOn(customEmojiNamesByCategory, 'value', 'get');
			initClassicEmojiWarmup();
			expect(createWorker).not.toHaveBeenCalled();
			expect(client.isWorkerRunning()).toBe(false);
			expect(enqueueSpy.mock.calls.some(([spec]) => spec.group === 'emoji:catalog-cpu')).toBe(false);
			expect(categorySpy).not.toHaveBeenCalled();

			warmClassicEmojiSearchIntent();
			expect(createWorker).toHaveBeenCalledTimes(1);
			expect(client.isWorkerRunning()).toBe(true);
			expect(bridge.sentMessages.filter((m) => m.type === 'sync-custom')).toHaveLength(1);
			expect(categorySpy).toHaveBeenCalled();
			categorySpy.mockRestore();
		} finally {
			disposeClassicEmojiWarmup();
			customEmojis.value = prevEmojis;
			sharedSpy.mockRestore();
			enqueueSpy.mockRestore();
			client.dispose();
		}
	});

	test('auto-recycles idle worker after 300s, clears fallback indexes, and rebuilds from retained memory sources with zero re-sync calls', async () => {
		vi.useFakeTimers();
		const bridges: ReturnType<typeof createFakeWorkerBridge>[] = [];
		const createWorker = vi.fn(() => {
			const b = createFakeWorkerBridge();
			bridges.push(b);
			return b.worker;
		});
		const client = createOffthreadComputeClient({ createWorker });
		const custom = [{ name: 'recycle_cat', aliases: ['neko'] }];
		const extra = [{ '🐱': ['recycle_neko'] }];

		client.syncCustomCatalog(1, custom);
		client.syncUnicodeCatalog(emojilist, extra);

		const compileCustomMock = vi.mocked(compileCustomEmojiIndex);
		const compileUnicodeMock = vi.mocked(compileUnicodeEmojiIndex);
		compileCustomMock.mockClear();
		compileUnicodeMock.mockClear();

		expect(client.searchEmojisSync({ query: 'recycle_cat', customVersion: 1, customEmojis: custom, unicodeBase: emojilist, additionalUnicodeIndexes: extra })?.customIndices).toEqual([0]);
		expect(client.searchEmojisSync({ query: 'recycle_cat', customVersion: 1, customEmojis: custom, unicodeBase: emojilist, additionalUnicodeIndexes: extra })?.customIndices).toEqual([0]);
		expect(compileCustomMock).toHaveBeenCalledTimes(1);
		expect(compileUnicodeMock).toHaveBeenCalledTimes(1);

		const firstRes = await client.searchEmojis({ query: 'recycle_neko', customVersion: 1, customEmojis: custom, unicodeBase: emojilist, additionalUnicodeIndexes: extra });
		expect(firstRes?.unicodeIndices.map((idx) => emojilist[idx]!.char)).toContain('🐱');
		expect(createWorker).toHaveBeenCalledTimes(1);
		expect(client.isWorkerRunning()).toBe(true);

		vi.advanceTimersByTime(299_999);
		expect(client.isWorkerRunning()).toBe(true);
		expect(bridges[0]!.terminated).not.toHaveBeenCalled();

		vi.advanceTimersByTime(1);
		expect(client.isWorkerRunning()).toBe(false);
		expect(client.canUseWorker()).toBe(true);
		expect(bridges[0]!.terminated).toHaveBeenCalledTimes(1);
		expect(bridges[0]!.rawWorker.onmessage).toBeNull();
		expect(bridges[0]!.rawWorker.onerror).toBeNull();

		compileCustomMock.mockClear();
		compileUnicodeMock.mockClear();
		expect(client.searchEmojisSync({ query: 'recycle_cat', customVersion: 1, customEmojis: custom, unicodeBase: emojilist, additionalUnicodeIndexes: extra })?.customIndices).toEqual([0]);
		expect(compileCustomMock).toHaveBeenCalledTimes(1);
		expect(compileUnicodeMock).toHaveBeenCalledTimes(1);

		const rebuiltRes = await client.searchEmojis({ query: 'neko' });
		expect(rebuiltRes).toEqual({ customIndices: [], unicodeIndices: [] });
		const rebuiltResCustom = await client.searchEmojis({ query: 'recycle_cat', customVersion: 1, customEmojis: custom, unicodeBase: emojilist, additionalUnicodeIndexes: extra });
		expect(rebuiltResCustom?.customIndices).toEqual([0]);
		const rebuiltResUnicode = await client.searchEmojis({ query: 'recycle_neko', customVersion: 1, customEmojis: custom, unicodeBase: emojilist, additionalUnicodeIndexes: extra });
		expect(rebuiltResUnicode?.unicodeIndices.map((idx) => emojilist[idx]!.char)).toContain('🐱');
		expect(createWorker).toHaveBeenCalledTimes(2);
		expect(bridges[1]!.sentMessages.filter((m) => m.type === 'sync-custom')).toHaveLength(1);
		expect(bridges[1]!.sentMessages.filter((m) => m.type === 'sync-unicode')).toHaveLength(1);
		client.dispose();
	});

	test('rebuilds worker cleanly from retained references without passing catalogs again on search', async () => {
		vi.useFakeTimers();
		const bridges: ReturnType<typeof createFakeWorkerBridge>[] = [];
		const client = createOffthreadComputeClient({
			createWorker: () => {
				const b = createFakeWorkerBridge();
				bridges.push(b);
				return b.worker;
			},
			idleTimeoutMs: 1_000,
		});
		const custom = [{ name: 'retained_cat', aliases: [] }];
		client.syncCustomCatalog(7, custom);
		client.syncUnicodeCatalog(emojilist, [{ '🐱': ['retained_neko'] }]);
		expect(client.ensureWorkerReady()).toBe(true);
		expect(bridges[0]!.sentMessages.filter((m) => m.type === 'sync-custom')).toHaveLength(1);
		expect(bridges[0]!.sentMessages.filter((m) => m.type === 'sync-unicode')).toHaveLength(1);

		vi.advanceTimersByTime(1_000);
		expect(client.isWorkerRunning()).toBe(false);

		expect(client.ensureWorkerReady()).toBe(true);
		expect(bridges).toHaveLength(2);
		expect(bridges[1]!.sentMessages.filter((m) => m.type === 'sync-custom')).toHaveLength(1);
		expect(bridges[1]!.sentMessages.filter((m) => m.type === 'sync-unicode')).toHaveLength(1);
		client.dispose();
	});

	test('protects worker during retainWorker holds, picker open sessions, superseded replacements, and dispose cleanup', () => {
		vi.useFakeTimers();
		const bridges: ReturnType<typeof createFakeWorkerBridge>[] = [];
		const client = createOffthreadComputeClient({
			createWorker: () => {
				const b = createFakeWorkerBridge();
				bridges.push(b);
				return b.worker;
			},
			idleTimeoutMs: 300_000,
			hiddenIdleTimeoutMs: 60_000,
		});
		const sharedSpy = vi.spyOn(offthreadClientModule, 'getSharedOffthreadComputeClient').mockReturnValue(client);
		const enqueueSpy = vi.spyOn(routeWarmup, 'enqueueFrontendWarmup').mockImplementation(() => {});
		const prevEmojis = customEmojis.value;
		customEmojis.value = [{
			name: 'held_cat',
			aliases: [],
			category: 'cats',
			url: 'https://example.com/held_cat.png',
		}];

		try {
			const token1 = notifyClassicPickerOpened();
			expect(client.isWorkerRunning()).toBe(true);
			vi.advanceTimersByTime(600_000);
			expect(client.isWorkerRunning()).toBe(true);

			const token2 = notifyClassicPickerOpened();
			expect(token2).not.toBe(token1);
			notifyClassicPickerClosed({ superseded: true, sessionToken: token1 });
			vi.advanceTimersByTime(600_000);
			expect(client.isWorkerRunning()).toBe(true);

			expect(ensureClassicPickerSessionOpen()).toBe(token2);
			notifyClassicPickerClosed({ superseded: false, sessionToken: token2 });
			notifyClassicPickerClosed({ superseded: false, sessionToken: token2 });
			vi.advanceTimersByTime(299_999);
			expect(client.isWorkerRunning()).toBe(true);
			vi.advanceTimersByTime(1);
			expect(client.isWorkerRunning()).toBe(false);

			notifyClassicPickerOpened();
			expect(client.isWorkerRunning()).toBe(true);
			disposeClassicEmojiWarmup();
			vi.advanceTimersByTime(300_000);
			expect(client.isWorkerRunning()).toBe(false);

			const releaseA = client.retainWorker();
			const releaseB = client.retainWorker();
			expect(client.ensureWorkerReady()).toBe(true);
			releaseA();
			releaseA();
			vi.advanceTimersByTime(400_000);
			expect(client.isWorkerRunning()).toBe(true);
			releaseB();
			vi.advanceTimersByTime(300_000);
			expect(client.isWorkerRunning()).toBe(false);
		} finally {
			disposeClassicEmojiWarmup();
			customEmojis.value = prevEmojis;
			sharedSpy.mockRestore();
			enqueueSpy.mockRestore();
			client.dispose();
		}
	});

	test('prevents idle termination while search or MFM batch requests are in flight and re-arms after settlement or clear', async () => {
		vi.useFakeTimers();
		const bridge = createFakeWorkerBridge({ deferResponses: true });
		const client = createOffthreadComputeClient({
			createWorker: () => bridge.worker,
			idleTimeoutMs: 5_000,
		});
		const custom = [{ name: 'inflight_cat', aliases: [] }];

		const pSearch = client.searchEmojis({ query: 'inflight', customVersion: 1, customEmojis: custom });
		const pMfm = client.parseMfmBatch([{ mode: 'full', text: '**inflight**' }]);
		vi.advanceTimersByTime(20_000);
		expect(client.isWorkerRunning()).toBe(true);
		expect(bridge.terminated).not.toHaveBeenCalled();

		bridge.deferredQueue.shift()!();
		expect((await pSearch)?.customIndices).toEqual([0]);
		vi.advanceTimersByTime(20_000);
		expect(client.isWorkerRunning()).toBe(true);

		bridge.deferredQueue.shift()!();
		expect(await pMfm).toHaveLength(1);
		vi.advanceTimersByTime(4_999);
		expect(client.isWorkerRunning()).toBe(true);
		vi.advanceTimersByTime(1);
		expect(client.isWorkerRunning()).toBe(false);

		const pCleared = client.searchEmojis({ query: 'clearme', customVersion: 1, customEmojis: custom });
		expect(await client.searchEmojis({ query: '' })).toEqual({ customIndices: [], unicodeIndices: [] });
		expect(await pCleared).toBeNull();
		vi.advanceTimersByTime(5_000);
		expect(client.isWorkerRunning()).toBe(false);
		client.dispose();
	});

	test('accelerates recycle to 60s on visibilitychange hidden and pagehide without thrashing on quick switch', () => {
		vi.useFakeTimers();
		let visibility: DocumentVisibilityState = 'visible';
		vi.spyOn(window.document, 'visibilityState', 'get').mockImplementation(() => visibility);
		vi.spyOn(window.document, 'hidden', 'get').mockImplementation(() => visibility === 'hidden');

		const docAddSpy = vi.spyOn(window.document, 'addEventListener');
		const docRemoveSpy = vi.spyOn(window.document, 'removeEventListener');
		const winAddSpy = vi.spyOn(window, 'addEventListener');
		const winRemoveSpy = vi.spyOn(window, 'removeEventListener');

		const bridges: ReturnType<typeof createFakeWorkerBridge>[] = [];
		const client = createOffthreadComputeClient({
			createWorker: () => {
				const b = createFakeWorkerBridge();
				bridges.push(b);
				return b.worker;
			},
		});

		expect(docAddSpy.mock.calls.filter(([type]) => type === 'visibilitychange')).toHaveLength(1);
		expect(winAddSpy.mock.calls.filter(([type]) => type === 'pagehide')).toHaveLength(1);

		expect(client.ensureWorkerReady()).toBe(true);
		vi.advanceTimersByTime(120_000);
		visibility = 'hidden';
		window.document.dispatchEvent(new Event('visibilitychange'));
		expect(client.isWorkerRunning()).toBe(true);

		vi.advanceTimersByTime(59_999);
		expect(client.isWorkerRunning()).toBe(true);
		vi.advanceTimersByTime(1);
		expect(client.isWorkerRunning()).toBe(false);

		expect(client.ensureWorkerReady()).toBe(true);
		expect(docAddSpy.mock.calls.filter(([type]) => type === 'visibilitychange')).toHaveLength(1);
		expect(winAddSpy.mock.calls.filter(([type]) => type === 'pagehide')).toHaveLength(1);

		visibility = 'visible';
		window.document.dispatchEvent(new Event('visibilitychange'));
		window.dispatchEvent(new Event('pagehide'));
		vi.advanceTimersByTime(59_999);
		expect(client.isWorkerRunning()).toBe(true);
		vi.advanceTimersByTime(1);
		expect(client.isWorkerRunning()).toBe(false);

		visibility = 'visible';
		window.document.dispatchEvent(new Event('visibilitychange'));
		expect(client.ensureWorkerReady()).toBe(true);
		vi.advanceTimersByTime(280_000);
		visibility = 'hidden';
		window.document.dispatchEvent(new Event('visibilitychange'));
		vi.advanceTimersByTime(19_999);
		expect(client.isWorkerRunning()).toBe(true);
		vi.advanceTimersByTime(1);
		expect(client.isWorkerRunning()).toBe(false);

		client.dispose();
		expect(docRemoveSpy.mock.calls.filter(([type]) => type === 'visibilitychange')).toHaveLength(1);
		expect(winRemoveSpy.mock.calls.filter(([type]) => type === 'pagehide')).toHaveLength(1);
	});

	test('serializes concurrent search and MFM requests on fresh worker right after idle recycle and ignores detached old worker', async () => {
		vi.useFakeTimers();
		const bridges: ReturnType<typeof createFakeWorkerBridge>[] = [];
		const client = createOffthreadComputeClient({
			createWorker: () => {
				const b = createFakeWorkerBridge({ deferResponses: true });
				bridges.push(b);
				return b.worker;
			},
			idleTimeoutMs: 500,
		});
		const custom = [{ name: 'serial_cat', aliases: [] }];
		client.syncCustomCatalog(1, custom);
		client.syncUnicodeCatalog(emojilist, []);
		expect(client.ensureWorkerReady()).toBe(true);
		const oldOnMessage = bridges[0]!.rawWorker.onmessage;
		const oldOnError = bridges[0]!.rawWorker.onerror;

		vi.advanceTimersByTime(500);
		expect(client.isWorkerRunning()).toBe(false);
		expect(oldOnMessage).not.toBeNull();
		expect(bridges[0]!.rawWorker.onmessage).toBeNull();
		expect(bridges[0]!.rawWorker.onerror).toBeNull();

		const pSearch = client.searchEmojis({ query: 'serial', customVersion: 1, customEmojis: custom, unicodeBase: emojilist });
		const pBatch = client.parseMfmBatch([{ mode: 'full', text: '**after recycle**' }]);
		expect(bridges).toHaveLength(2);
		expect(bridges[1]!.sentMessages.map((m) => m.type)).toEqual([
			'sync-custom',
			'sync-unicode',
			'search',
			'parse-mfm-batch',
		]);

		oldOnError?.(new Event('error'));
		expect(client.isWorkerRunning()).toBe(true);

		for (const flush of bridges[1]!.deferredQueue.splice(0)) {
			flush();
		}
		expect((await pSearch)?.customIndices).toEqual([0]);
		expect(await pBatch).toHaveLength(1);
		client.dispose();
	});

	test('falls back to chunked CPU MFM warmup when worker idle-recycles before idle callback runs', async () => {
		vi.useFakeTimers();
		const bridge = createFakeWorkerBridge();
		const createWorker = vi.fn(() => bridge.worker);
		const client = createOffthreadComputeClient({
			createWorker,
			idleTimeoutMs: 50,
		});
		const scheduler = createWarmupScheduler({ initialDelayMs: 0 });
		const sharedSpy = vi.spyOn(offthreadClientModule, 'getSharedOffthreadComputeClient').mockReturnValue(client);
		const enqueueSpy = vi.spyOn(routeWarmup, 'enqueueFrontendWarmup').mockImplementation((spec) => scheduler.enqueue(spec));
		const chunkedSpy = vi.spyOn(routeWarmup, 'enqueueFrontendChunkedCpu').mockImplementation((spec) => scheduler.enqueueChunkedCpu(spec));

		try {
			expect(client.ensureWorkerReady()).toBe(true);
			enqueueClassicMfmWarmup('tl:race', ['**recycled fallback**']);
			expect(enqueueSpy).toHaveBeenCalledTimes(1);
			expect(chunkedSpy).not.toHaveBeenCalled();

			vi.advanceTimersByTime(50);
			expect(client.isWorkerRunning()).toBe(false);

			await vi.advanceTimersByTimeAsync(400);
			expect(chunkedSpy).toHaveBeenCalledTimes(1);
			expect(chunkedSpy.mock.calls[0]![0].id).toBe('tl:race:chunked');
			expect(hasMfmCached('**recycled fallback**', false)).toBe(true);
			expect(createWorker).toHaveBeenCalledTimes(1);
		} finally {
			scheduler.dispose();
			sharedSpy.mockRestore();
			enqueueSpy.mockRestore();
			chunkedSpy.mockRestore();
			client.dispose();
		}
	});
});
