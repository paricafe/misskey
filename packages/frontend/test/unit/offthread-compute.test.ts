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
import { enqueueClassicMfmWarmup } from '@/utility/mfm-warmup.js';
import * as routeWarmup from '@/utility/route-warmup.js';
import { customEmojiNamesByCategory, customEmojis } from '@/custom-emojis.js';
import { disposeClassicEmojiWarmup, initClassicEmojiWarmup, warmClassicEmojiSearchIntent } from '@/utility/emoji-warmup.js';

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
});
