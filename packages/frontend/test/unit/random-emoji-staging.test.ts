/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { markEmojiImageLoaded, resetKnownLoadedEmojiUrlsForTest } from '@@/js/emoji-picker-viewport.js';
import { resolveCustomEmojiRenderUrl } from '@@/js/emoji-render-url.js';
import {
	PINNED_EMOJI_GROUP,
	PINNED_EMOJI_PREFETCH_CAP,
	RECENT_EMOJI_GROUP,
	RECENT_EMOJI_PREFETCH_CAP,
	createRandomEmojiStagingController,
	prefetchTransientImageLowPriority,
} from '@@/js/random-emoji-staging.js';
import type { WarmupImageLike } from '@@/js/random-emoji-staging.js';
import type { WarmupTaskSpec } from '@@/js/warmup-scheduler.js';
import { createRandomEmojiDeck } from '@/utility/random-emoji-deck.js';
import type * as Misskey from 'misskey-js';
import type { UnicodeEmojiDef } from '@@/js/emojilist.js';

function makeEmoji(name: string, overrides: Partial<Misskey.entities.EmojiSimple> = {}): Misskey.entities.EmojiSimple {
	return {
		name,
		aliases: [],
		category: null,
		url: `https://cdn.example/${name}.png`,
		...overrides,
	};
}

function makeUnicode(char: string, name: string): UnicodeEmojiDef {
	return {
		char,
		name,
		category: 'Faces' as UnicodeEmojiDef['category'],
	};
}

describe('resolveCustomEmojiRenderUrl', () => {
	test('bypasses proxy for /emoji paths and original local emojis, proxies others, and applies static URL option', () => {
		const getProxied = vi.fn((url: string, type?: string, mustOrigin?: boolean, noFallback?: boolean) => (
			`https://proxy.example/?url=${encodeURIComponent(url)}&type=${type ?? 'none'}&o=${mustOrigin}&nf=${noFallback}`
		));
		const getStatic = vi.fn((url: string) => `${url}&static=1`);

		expect(resolveCustomEmojiRenderUrl({
			rawUrl: null,
			isLocal: true,
			getProxiedImageUrl: getProxied,
		})).toBeUndefined();

		expect(resolveCustomEmojiRenderUrl({
			rawUrl: '/emoji/wave.webp',
			isLocal: false,
			getProxiedImageUrl: getProxied,
			getStaticImageUrl: getStatic,
		})).toBe('/emoji/wave.webp');

		expect(resolveCustomEmojiRenderUrl({
			rawUrl: 'https://cdn.example/raw.png',
			isLocal: true,
			useOriginalSize: true,
			getProxiedImageUrl: getProxied,
		})).toBe('https://cdn.example/raw.png');

		expect(resolveCustomEmojiRenderUrl({
			rawUrl: 'https://cdn.example/anim.gif',
			isLocal: true,
			disableShowingAnimatedImages: true,
			getProxiedImageUrl: getProxied,
			getStaticImageUrl: getStatic,
		})).toBe('https://proxy.example/?url=https%3A%2F%2Fcdn.example%2Fanim.gif&type=emoji&o=false&nf=true&static=1');
	});
});

describe('prefetchTransientImageLowPriority', () => {
	test('sets async decoding and low fetchPriority and clears handlers on load, error, and abort', async () => {
		const created: WarmupImageLike[] = [];
		const factory = () => {
			const img: WarmupImageLike = {
				decoding: 'auto',
				src: '',
				fetchPriority: '',
				onload: null,
				onerror: null,
			};
			created.push(img);
			return img;
		};

		const okController = new AbortController();
		const okPromise = prefetchTransientImageLowPriority('https://cdn.example/ok.png', okController.signal, factory);
		expect(created[0]!.decoding).toBe('async');
		expect(created[0]!.fetchPriority).toBe('low');
		created[0]!.onload?.call(created[0] as unknown as GlobalEventHandlers, new Event('load'));
		await okPromise;
		expect(created[0]!.onload).toBeNull();
		expect(created[0]!.onerror).toBeNull();

		const abortController = new AbortController();
		const abortPromise = prefetchTransientImageLowPriority('https://cdn.example/abort.png', abortController.signal, factory);
		abortController.abort();
		await abortPromise;
		expect(created[1]!.src).toBe('');
		expect(created[1]!.onload).toBeNull();
		expect(created[1]!.onerror).toBeNull();
	});
});

describe('createRandomEmojiStagingController', () => {
	test('stages at most 8 unique URLs at 200ms spacing, locks initial 32 across open resets, filters disallowed staged entries, and avoids seq collisions', () => {
		const customEmojis = Array.from({ length: 40 }, (_, i) => makeEmoji(`e${i}`));
		customEmojis[1] = makeEmoji('e1', { url: customEmojis[0]!.url });
		let showRandom = true;
		let muted: string[] = [];
		const enqueued: WarmupTaskSpec[] = [];
		const canceled: string[] = [];

		let seed = 42;
		const nextRand = () => {
			seed = (seed * 48271) % 2147483647;
			return (seed - 1) / 2147483646;
		};

		const controller = createRandomEmojiStagingController({
			getCustomEmojis: () => customEmojis,
			getMutedEmojis: () => muted,
			isShowRandomEnabled: () => showRandom,
			getPinnedReactionEmojis: () => [':e2:', ':e3:', '😀'],
			resolveEmojiUrl: (emoji) => emoji.url,
			createStagingDeck: (pool) => createRandomEmojiDeck(pool, nextRand),
			enqueueWarmup: (spec) => enqueued.push(spec),
			cancelGroup: (group) => canceled.push(group),
			prefetchImage: async () => {},
		});

		controller.schedulePinnedWarmup();
		const pinnedTasks = enqueued.filter((t) => t.group === 'emoji:pinned');
		expect(pinnedTasks.map((t) => t.id)).toEqual([
			'emoji:pinned:https://cdn.example/e2.png',
			'emoji:pinned:https://cdn.example/e3.png',
		]);

		controller.scheduleStaging();
		const stageTasks = enqueued.filter((t) => t.group === 'emoji:random-stage');
		expect(stageTasks.length).toBeGreaterThan(0);
		expect(stageTasks.length).toBeLessThanOrEqual(8);
		expect(new Set(stageTasks.map((t) => t.id)).size).toBe(stageTasks.length);
		expect(stageTasks.every((t) => t.interTaskDelayMs === 200 && t.priority === 1 && t.lane === 'idle')).toBe(true);

		const allowedPool = customEmojis.slice(5);
		const token = controller.notifyPickerOpened();
		expect(canceled).toContain('emoji:random-stage');

		const firstOpen = controller.acquireInitialBatch({
			showRandom: true,
			targetNoteId: 'note-1',
			poolVersion: 'v1',
			fullPool: allowedPool,
			isUnicodeItem: (item) => 'char' in item,
			createDeck: (pool) => createRandomEmojiDeck(pool, nextRand),
		});
		expect(firstOpen.items).toHaveLength(32);
		expect(firstOpen.usingCustomPool).toBe(true);
		const names = firstOpen.items.map((entry) => entry.emoji.name);
		expect(new Set(names).size).toBe(32);
		for (const name of names) {
			expect(allowedPool.some((item) => item.name === name)).toBe(true);
		}

		const resetDuringSameOpen = controller.acquireInitialBatch({
			showRandom: true,
			targetNoteId: 'note-1',
			poolVersion: 'v1',
			fullPool: allowedPool,
			isUnicodeItem: (item) => 'char' in item,
			createDeck: (pool) => createRandomEmojiDeck(pool, nextRand),
		});
		expect(resetDuringSameOpen.items).toEqual(firstOpen.items);

		const more = firstOpen.deck.draw(5);
		expect(more.map((entry) => entry.seq)).toEqual([33, 34, 35, 36, 37]);

		enqueued.length = 0;
		controller.notifyPickerClosed({ superseded: true, sessionToken: token });
		expect(enqueued).toHaveLength(0);

		muted = [':e0:'];
		const nextToken = controller.notifyPickerOpened();
		controller.notifyPickerClosed({ superseded: false, sessionToken: nextToken });
		controller.notifyPickerClosed({ superseded: false, sessionToken: nextToken });
		expect(enqueued.filter((t) => t.group === 'emoji:random-stage').length).toBeGreaterThan(0);
		const firstBatchIds = new Set(stageTasks.map((t) => t.id));
		expect(enqueued.every((t) => !firstBatchIds.has(t.id))).toBe(true);

		showRandom = false;
		enqueued.length = 0;
		controller.scheduleStaging();
		expect(enqueued).toHaveLength(0);
		const disabled = controller.acquireInitialBatch({
			showRandom: false,
			targetNoteId: 'note-1',
			poolVersion: 'v1',
			fullPool: [makeUnicode('😀', 'grinning')],
			isUnicodeItem: (item) => 'char' in item,
			createDeck: (pool) => createRandomEmojiDeck(pool, nextRand),
		});
		expect(disabled.items).toHaveLength(0);
	});

	test('restores full pool on subsequent scroll cycles so staged emojis appear again after first round', () => {
		const pool = Array.from({ length: 32 }, (_, i) => makeEmoji(`p${i}`));
		const enqueued: WarmupTaskSpec[] = [];
		let seed = 7;
		const nextRand = () => {
			seed = (seed * 48271) % 2147483647;
			return (seed - 1) / 2147483646;
		};
		const controller = createRandomEmojiStagingController({
			getCustomEmojis: () => pool,
			getMutedEmojis: () => [],
			isShowRandomEnabled: () => true,
			getPinnedReactionEmojis: () => [],
			resolveEmojiUrl: (emoji) => emoji.url,
			createStagingDeck: (items) => createRandomEmojiDeck(items, nextRand),
			enqueueWarmup: (spec) => enqueued.push(spec),
			cancelGroup: () => {},
			prefetchImage: async () => {},
		});

		controller.scheduleStaging();
		controller.notifyPickerOpened();
		const batch = controller.acquireInitialBatch({
			showRandom: true,
			targetNoteId: null,
			poolVersion: 'v1',
			fullPool: pool,
			isUnicodeItem: (item) => 'char' in item,
			createDeck: (items) => createRandomEmojiDeck(items, nextRand),
		});
		expect(batch.items).toHaveLength(32);
		expect(new Set(batch.items.map((x) => x.emoji.name)).size).toBe(32);
		const stagedNames = new Set(batch.items.slice(0, 8).map((x) => x.emoji.name));

		const more = batch.deck.draw(128);
		expect(more[0]!.seq).toBe(33);
		expect(more[more.length - 1]!.seq).toBe(160);
		const seenStagedAgain = more.filter((x) => stagedNames.has(x.emoji.name)).length;
		expect(seenStagedAgain).toBeGreaterThan(0);
	});

	test('warms up to 16 pinned per palette and 24 recent custom emojis while skipping known loaded URLs', () => {
		const pool = Array.from({ length: 60 }, (_, i) => makeEmoji(`e${i}`));
		const enqueued: WarmupTaskSpec[] = [];
		markEmojiImageLoaded('https://cdn.example/e0.png');
		markEmojiImageLoaded('https://cdn.example/e20.png');

		const controller = createRandomEmojiStagingController({
			getCustomEmojis: () => pool,
			getMutedEmojis: () => [':e2:'],
			isShowRandomEnabled: () => true,
			getPinnedReactionEmojis: () => Array.from({ length: 20 }, (_, i) => `:e${i}:`),
			getPinnedMainEmojis: () => Array.from({ length: 20 }, (_, i) => `:e${i + 15}:`),
			getRecentlyUsedEmojis: () => ['😀', ...Array.from({ length: 30 }, (_, i) => `:e${i + 20}:`)],
			resolveEmojiUrl: (emoji) => emoji.url,
			createStagingDeck: (items) => createRandomEmojiDeck(items),
			enqueueWarmup: (spec) => enqueued.push(spec),
			cancelGroup: () => {},
			prefetchImage: async () => {},
		});

		expect(PINNED_EMOJI_PREFETCH_CAP).toBe(16);
		expect(RECENT_EMOJI_PREFETCH_CAP).toBe(24);

		controller.schedulePinnedWarmup();
		const pinnedTasks = enqueued.filter((t) => t.group === PINNED_EMOJI_GROUP);
		expect(pinnedTasks.some((t) => t.id.endsWith('/e0.png'))).toBe(false);
		expect(pinnedTasks.some((t) => t.id.endsWith('/e2.png'))).toBe(false);
		expect(pinnedTasks.some((t) => t.id.endsWith('/e1.png'))).toBe(true);
		expect(pinnedTasks.some((t) => t.id.endsWith('/e30.png'))).toBe(true);
		expect(pinnedTasks.length).toBeLessThanOrEqual(PINNED_EMOJI_PREFETCH_CAP * 2);

		enqueued.length = 0;
		controller.scheduleRecentWarmup();
		const recentTasks = enqueued.filter((t) => t.group === RECENT_EMOJI_GROUP);
		expect(recentTasks).toHaveLength(RECENT_EMOJI_PREFETCH_CAP);
		expect(recentTasks.some((t) => t.id.endsWith('/e20.png'))).toBe(false);
		expect(recentTasks.some((t) => t.id.endsWith('/e21.png'))).toBe(true);
		expect(recentTasks.every((t) => t.lane === 'idle' && t.priority === 1 && t.mode === 'once')).toBe(true);
	});

	test('evaluates lazy fullPool factory only once per locked open session', () => {
		const pool = Array.from({ length: 40 }, (_, i) => makeEmoji(`l${i}`));
		const fullPoolFactory = vi.fn(() => pool);
		const controller = createRandomEmojiStagingController({
			getCustomEmojis: () => pool,
			getMutedEmojis: () => [],
			isShowRandomEnabled: () => true,
			getPinnedReactionEmojis: () => [],
			resolveEmojiUrl: (emoji) => emoji.url,
			createStagingDeck: (items) => createRandomEmojiDeck(items),
			enqueueWarmup: () => {},
			cancelGroup: () => {},
			prefetchImage: async () => {},
		});

		controller.notifyPickerOpened();
		const first = controller.acquireInitialBatch({
			showRandom: true,
			targetNoteId: 'note-1',
			poolVersion: 'v1',
			fullPool: fullPoolFactory,
			isUnicodeItem: (item) => 'char' in item,
			createDeck: (items) => createRandomEmojiDeck(items),
		});
		const second = controller.acquireInitialBatch({
			showRandom: true,
			targetNoteId: 'note-1',
			poolVersion: 'v1',
			fullPool: fullPoolFactory,
			isUnicodeItem: (item) => 'char' in item,
			createDeck: (items) => createRandomEmojiDeck(items),
		});
		const third = controller.acquireInitialBatch({
			showRandom: true,
			targetNoteId: 'note-1',
			poolVersion: 'v1',
			fullPool: fullPoolFactory,
			isUnicodeItem: (item) => 'char' in item,
			createDeck: (items) => createRandomEmojiDeck(items),
		});

		expect(fullPoolFactory).toHaveBeenCalledTimes(1);
		expect(first.items).toHaveLength(32);
		expect(second.items).toEqual(first.items);
		expect(third.items).toEqual(first.items);
	});
});

afterEach(() => {
	resetKnownLoadedEmojiUrlsForTest();
});
