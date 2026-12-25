/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { isEmojiImageKnownLoaded, markEmojiImageLoaded } from './emoji-picker-viewport.js';
import type { WarmupTaskSpec } from './warmup-scheduler.js';

export const RANDOM_STAGE_PREFETCH_COUNT = 8;
export const INITIAL_RANDOM_BATCH = 32;
export const PINNED_EMOJI_PREFETCH_CAP = 16;
export const RECENT_EMOJI_PREFETCH_CAP = 24;
export const RANDOM_STAGE_INTER_TASK_DELAY_MS = 200;

export const RANDOM_STAGE_GROUP = 'emoji:random-stage';
export const PINNED_EMOJI_GROUP = 'emoji:pinned';
export const RECENT_EMOJI_GROUP = 'emoji:recent';
export const EMOJI_CATALOG_CPU_GROUP = 'emoji:catalog-cpu';

export type StagingEmojiLike = {
	name: string;
	url: string;
	isSensitive?: boolean;
};

export type StagingDeckEntry<T> = {
	seq: number;
	emoji: T;
};

export type StagingEmojiDeck<T> = {
	draw: (count: number) => StagingDeckEntry<T>[];
	reset: (nextPool?: readonly T[]) => void;
	getPoolSize: () => number;
};

export type WarmupImageLike = {
	decoding: 'async' | 'sync' | 'auto';
	src: string;
	fetchPriority?: string;
	onload: HTMLImageElement['onload'];
	onerror: HTMLImageElement['onerror'];
	setAttribute?: (name: string, value: string) => void;
};

export function prefetchTransientImageLowPriority(
	url: string,
	signal: AbortSignal,
	createImage?: () => WarmupImageLike,
): Promise<void> {
	if (!url || signal.aborted) return Promise.resolve();
	const factory = createImage ?? (() => (typeof Image !== 'undefined' ? new Image() : null));
	const image = factory();
	if (!image) return Promise.resolve();

	return new Promise<void>((resolve) => {
		let settled = false;
		let img: WarmupImageLike | null = image;

		const cleanup = (aborted: boolean) => {
			if (settled) return;
			settled = true;
			signal.removeEventListener('abort', onAbort);
			if (img) {
				img.onload = null;
				img.onerror = null;
				if (aborted) {
					img.src = '';
				}
				img = null;
			}
			resolve();
		};

		const onAbort = () => cleanup(true);
		signal.addEventListener('abort', onAbort, { once: true });

		image.decoding = 'async';
		if ('fetchPriority' in image) {
			image.fetchPriority = 'low';
		} else {
			image.setAttribute?.('fetchpriority', 'low');
		}
		image.onload = () => {
			markEmojiImageLoaded(url);
			cleanup(false);
		};
		image.onerror = () => cleanup(false);
		image.src = url;
	});
}

export type AcquireInitialBatchOptions<TPoolItem> = {
	showRandom: boolean;
	targetNoteId: string | null;
	poolVersion: string;
	fullPool: readonly TPoolItem[] | (() => readonly TPoolItem[]);
	isUnicodeItem: (item: TPoolItem) => boolean;
	createDeck: (pool: readonly TPoolItem[]) => StagingEmojiDeck<TPoolItem>;
};

export type InitialBatchResult<TPoolItem> = {
	items: StagingDeckEntry<TPoolItem>[];
	deck: StagingEmojiDeck<TPoolItem>;
	usingCustomPool: boolean;
};

export type RandomEmojiStagingOptions<TEmoji extends StagingEmojiLike> = {
	getCustomEmojis: () => readonly TEmoji[];
	getMutedEmojis: () => readonly string[];
	isShowRandomEnabled: () => boolean;
	getPinnedReactionEmojis: () => readonly string[];
	getPinnedMainEmojis?: () => readonly string[];
	getRecentlyUsedEmojis?: () => readonly string[];
	resolveEmojiUrl: (emoji: TEmoji) => string | undefined;
	createStagingDeck: (pool: readonly TEmoji[]) => StagingEmojiDeck<TEmoji>;
	enqueueWarmup: (spec: WarmupTaskSpec) => void;
	cancelGroup: (groupPrefix: string) => void;
	warmCatalog?: () => void;
	prefetchImage?: (url: string, signal: AbortSignal) => Promise<void>;
	initialBatchSize?: number;
	stageCount?: number;
	pinnedCap?: number;
	recentCap?: number;
	interTaskDelayMs?: number;
};

export type RandomEmojiStagingController = {
	scheduleStaging: () => void;
	schedulePinnedWarmup: () => void;
	scheduleRecentWarmup: () => void;
	scheduleCatalogCpuWarmup: () => void;
	notifyPickerOpened: () => number;
	ensurePickerSessionOpen: () => number;
	notifyPickerClosed: (opts: { superseded: boolean; sessionToken?: number }) => void;
	acquireInitialBatch: <TPoolItem>(opts: AcquireInitialBatchOptions<TPoolItem>) => InitialBatchResult<TPoolItem>;
	dispose: () => void;
};

function wrapDeckWithSeqOffset<TPoolItem>(
	baseDeck: StagingEmojiDeck<TPoolItem>,
	initialSeq: number,
	firstCycleRemaining?: number,
	createFullDeck?: () => StagingEmojiDeck<TPoolItem>,
): StagingEmojiDeck<TPoolItem> {
	let nextSeq = initialSeq;
	let currentDeck = baseDeck;
	let remainingBeforeFull = firstCycleRemaining ?? Number.POSITIVE_INFINITY;
	let switchedToFull = firstCycleRemaining === undefined || !createFullDeck;

	return {
		draw(count: number): StagingDeckEntry<TPoolItem>[] {
			if (count <= 0) return [];
			const out: StagingDeckEntry<TPoolItem>[] = [];
			let left = count;
			if (!switchedToFull && remainingBeforeFull > 0) {
				const take = Math.min(left, remainingBeforeFull);
				const part = currentDeck.draw(take);
				for (let i = 0; i < part.length; i++) {
					out.push({ seq: ++nextSeq, emoji: part[i]!.emoji });
				}
				left -= part.length;
				remainingBeforeFull -= part.length;
				if (part.length < take) {
					remainingBeforeFull = 0;
				}
			}
			if (!switchedToFull && remainingBeforeFull <= 0 && createFullDeck) {
				currentDeck = createFullDeck();
				switchedToFull = true;
			}
			if (left > 0) {
				const part = currentDeck.draw(left);
				for (let i = 0; i < part.length; i++) {
					out.push({ seq: ++nextSeq, emoji: part[i]!.emoji });
				}
			}
			return out;
		},
		reset(nextPool?: readonly TPoolItem[]) {
			nextSeq = 0;
			remainingBeforeFull = Number.POSITIVE_INFINITY;
			switchedToFull = true;
			currentDeck.reset(nextPool);
		},
		getPoolSize: () => currentDeck.getPoolSize(),
	};
}

export function createRandomEmojiStagingController<TEmoji extends StagingEmojiLike>(
	opts: RandomEmojiStagingOptions<TEmoji>,
): RandomEmojiStagingController {
	const initialBatchSize = opts.initialBatchSize ?? INITIAL_RANDOM_BATCH;
	const stageCount = opts.stageCount ?? RANDOM_STAGE_PREFETCH_COUNT;
	const pinnedCap = opts.pinnedCap ?? PINNED_EMOJI_PREFETCH_CAP;
	const recentCap = opts.recentCap ?? RECENT_EMOJI_PREFETCH_CAP;
	const interTaskDelayMs = opts.interTaskDelayMs ?? RANDOM_STAGE_INTER_TASK_DELAY_MS;
	const prefetchImage = opts.prefetchImage ?? ((url, signal) => prefetchTransientImageLowPriority(url, signal));

	const refIds = new WeakMap<readonly TEmoji[], number>();
	let nextRefId = 1;
	let stagingDeck: StagingEmojiDeck<TEmoji> | null = null;
	let stagingSignature = '';
	let stagedCandidates: TEmoji[] = [];
	let batchId = 0;
	let isOpen = false;
	let activeSessionToken = 0;
	let lastClosedSessionToken = -1;
	let lockedBatch: {
		sessionToken: number;
		lockKey: string;
		result: InitialBatchResult<unknown>;
	} | null = null;

	const getRefId = (list: readonly TEmoji[]): number => {
		const existing = refIds.get(list);
		if (existing !== undefined) return existing;
		const assigned = nextRefId++;
		refIds.set(list, assigned);
		return assigned;
	};

	const scheduleStaging = (): void => {
		if (isOpen || !opts.isShowRandomEnabled()) return;
		const customEmojis = opts.getCustomEmojis();
		if (customEmojis.length === 0) return;
		const muted = opts.getMutedEmojis();
		const mutedSet = muted.length > 0 ? new Set(muted) : null;
		const eligible: TEmoji[] = [];
		for (let i = 0; i < customEmojis.length; i++) {
			const emoji = customEmojis[i]!;
			if (emoji.isSensitive) continue;
			if (mutedSet?.has(`:${emoji.name}:`)) continue;
			eligible.push(emoji);
		}
		if (eligible.length === 0) {
			stagedCandidates = [];
			opts.cancelGroup(RANDOM_STAGE_GROUP);
			return;
		}
		const sig = `${getRefId(customEmojis)}:${customEmojis.length}:${muted.join('\0')}`;
		if (!stagingDeck || stagingSignature !== sig) {
			stagingSignature = sig;
			stagingDeck = opts.createStagingDeck(eligible);
		}
		const drawn = stagingDeck.draw(Math.min(stageCount, eligible.length));
		stagedCandidates = drawn.map((entry) => entry.emoji);
		const currentBatchId = ++batchId;
		opts.cancelGroup(RANDOM_STAGE_GROUP);

		const seenUrls = new Set<string>();
		let enqueued = 0;
		for (let i = 0; i < stagedCandidates.length && enqueued < stageCount; i++) {
			const url = opts.resolveEmojiUrl(stagedCandidates[i]!);
			if (!url || seenUrls.has(url)) continue;
			seenUrls.add(url);
			const idx = enqueued++;
			opts.enqueueWarmup({
				id: `emoji:random:${currentBatchId}:${idx}`,
				group: RANDOM_STAGE_GROUP,
				lane: 'idle',
				priority: 1,
				mode: 'repeatable',
				resource: 'network',
				interTaskDelayMs,
				run: (signal) => prefetchImage(url, signal),
			});
		}
	};

	const enqueueCustomEmojiList = (
		rawList: readonly string[],
		cap: number,
		group: string,
		idPrefix: string,
		seenUrls: Set<string>,
	): void => {
		if (rawList.length === 0 || cap <= 0) return;
		const customEmojis = opts.getCustomEmojis();
		if (customEmojis.length === 0) return;
		const muted = opts.getMutedEmojis();
		const mutedSet = muted.length > 0 ? new Set(muted) : null;
		const byName = new Map<string, TEmoji>();
		for (const emoji of customEmojis) {
			byName.set(emoji.name, emoji);
		}
		let enqueued = 0;
		for (let i = 0; i < rawList.length && enqueued < cap; i++) {
			const raw = rawList[i] ?? '';
			if (!raw.startsWith(':') || !raw.endsWith(':')) continue;
			if (mutedSet?.has(raw)) continue;
			const name = raw.slice(1, -1);
			const emoji = byName.get(name);
			if (!emoji) continue;
			const url = opts.resolveEmojiUrl(emoji);
			if (!url || seenUrls.has(url) || isEmojiImageKnownLoaded(url)) continue;
			seenUrls.add(url);
			enqueued++;
			opts.enqueueWarmup({
				id: `${idPrefix}${url}`,
				group,
				lane: 'idle',
				priority: 1,
				mode: 'once',
				resource: 'network',
				interTaskDelayMs,
				run: (signal) => prefetchImage(url, signal),
			});
		}
	};

	const schedulePinnedWarmup = (): void => {
		const seenUrls = new Set<string>();
		enqueueCustomEmojiList(opts.getPinnedReactionEmojis(), pinnedCap, PINNED_EMOJI_GROUP, 'emoji:pinned:', seenUrls);
		const mainPinned = opts.getPinnedMainEmojis?.();
		if (mainPinned) {
			enqueueCustomEmojiList(mainPinned, pinnedCap, PINNED_EMOJI_GROUP, 'emoji:pinned:', seenUrls);
		}
	};

	const scheduleRecentWarmup = (): void => {
		const recent = opts.getRecentlyUsedEmojis?.();
		if (!recent || recent.length === 0) return;
		enqueueCustomEmojiList(recent, recentCap, RECENT_EMOJI_GROUP, 'emoji:recent:', new Set<string>());
	};

	const scheduleCatalogCpuWarmup = (): void => {
		if (!opts.warmCatalog || opts.getCustomEmojis().length === 0) return;
		opts.enqueueWarmup({
			id: 'prep:emoji-catalog',
			group: EMOJI_CATALOG_CPU_GROUP,
			lane: 'idle',
			priority: 1,
			mode: 'repeatable',
			resource: 'cpu',
			run: async (signal) => {
				if (signal.aborted) return;
				opts.warmCatalog?.();
			},
		});
	};

	const notifyPickerOpened = (): number => {
		isOpen = true;
		activeSessionToken += 1;
		lockedBatch = null;
		opts.cancelGroup(RANDOM_STAGE_GROUP);
		return activeSessionToken;
	};

	const ensurePickerSessionOpen = (): number => {
		if (!isOpen) {
			return notifyPickerOpened();
		}
		return activeSessionToken;
	};

	const notifyPickerClosed = ({ superseded, sessionToken }: { superseded: boolean; sessionToken?: number }): void => {
		if (sessionToken !== undefined && sessionToken !== activeSessionToken) return;
		if (lastClosedSessionToken === activeSessionToken) return;
		lastClosedSessionToken = activeSessionToken;
		lockedBatch = null;
		isOpen = false;
		if (!superseded) {
			scheduleStaging();
		}
	};

	const acquireInitialBatch = <TPoolItem>({
		showRandom,
		targetNoteId,
		poolVersion,
		fullPool,
		isUnicodeItem,
		createDeck,
	}: AcquireInitialBatchOptions<TPoolItem>): InitialBatchResult<TPoolItem> => {
		opts.cancelGroup(RANDOM_STAGE_GROUP);
		if (!showRandom) {
			if (lockedBatch?.sessionToken === activeSessionToken) {
				lockedBatch = null;
			}
			return {
				items: [],
				deck: createDeck([]),
				usingCustomPool: false,
			};
		}

		const sessionToken = ensurePickerSessionOpen();
		const lockKey = `${showRandom ? 1 : 0}:${targetNoteId ?? ''}:${poolVersion}`;
		if (lockedBatch && lockedBatch.sessionToken === sessionToken && lockedBatch.lockKey === lockKey) {
			return lockedBatch.result as InitialBatchResult<TPoolItem>;
		}

		const resolvedPool = typeof fullPool === 'function' ? fullPool() : fullPool;
		const fullPoolSet = new Set<TPoolItem>(resolvedPool);
		const validStaged: TPoolItem[] = [];
		const stagedSet = new Set<TPoolItem>();
		if (stagedCandidates.length > 0) {
			for (let i = 0; i < stagedCandidates.length && validStaged.length < initialBatchSize; i++) {
				const candidate = stagedCandidates[i] as unknown as TPoolItem;
				if (!fullPoolSet.has(candidate) || stagedSet.has(candidate)) continue;
				stagedSet.add(candidate);
				validStaged.push(candidate);
			}
			stagedCandidates = [];
		}

		const combined: TPoolItem[] = [...validStaged];
		const deficit = Math.max(0, initialBatchSize - combined.length);
		let deckForMore: StagingEmojiDeck<TPoolItem>;
		let firstCycleRemaining: number | undefined;
		let createFullDeck: (() => StagingEmojiDeck<TPoolItem>) | undefined;

		if (validStaged.length > 0) {
			const remainderPool = resolvedPool.filter((item) => !stagedSet.has(item));
			const remainderDeck = createDeck(remainderPool);
			let drawnFromRemainder = 0;
			if (deficit > 0 && remainderPool.length > 0) {
				const extra = remainderDeck.draw(Math.min(deficit, remainderPool.length));
				drawnFromRemainder = extra.length;
				for (let i = 0; i < extra.length; i++) {
					combined.push(extra[i]!.emoji);
				}
			}
			const stillMissing = Math.max(0, initialBatchSize - combined.length);
			if (stillMissing > 0 && resolvedPool.length > 0) {
				const wrapDeck = createDeck(resolvedPool);
				const extra = wrapDeck.draw(stillMissing);
				for (let i = 0; i < extra.length; i++) {
					combined.push(extra[i]!.emoji);
				}
				deckForMore = wrapDeck;
			} else if (remainderPool.length > drawnFromRemainder) {
				deckForMore = remainderDeck;
				firstCycleRemaining = remainderPool.length - drawnFromRemainder;
				createFullDeck = () => createDeck(resolvedPool);
			} else {
				deckForMore = createDeck(resolvedPool);
			}
		} else {
			const freshDeck = createDeck(resolvedPool);
			if (deficit > 0 && resolvedPool.length > 0) {
				const drawn = freshDeck.draw(deficit);
				for (let i = 0; i < drawn.length; i++) {
					combined.push(drawn[i]!.emoji);
				}
			}
			deckForMore = freshDeck;
		}

		const items: StagingDeckEntry<TPoolItem>[] = combined.map((emoji, idx) => ({
			seq: idx + 1,
			emoji,
		}));
		const result: InitialBatchResult<TPoolItem> = {
			items,
			deck: wrapDeckWithSeqOffset(deckForMore, items.length, firstCycleRemaining, createFullDeck),
			usingCustomPool: resolvedPool.length > 0 && !isUnicodeItem(resolvedPool[0]!),
		};
		lockedBatch = {
			sessionToken,
			lockKey,
			result: result as InitialBatchResult<unknown>,
		};
		return result;
	};

	const dispose = (): void => {
		lockedBatch = null;
		stagedCandidates = [];
		stagingDeck = null;
		stagingSignature = '';
		isOpen = false;
		opts.cancelGroup(RANDOM_STAGE_GROUP);
		opts.cancelGroup(PINNED_EMOJI_GROUP);
		opts.cancelGroup(RECENT_EMOJI_GROUP);
		opts.cancelGroup(EMOJI_CATALOG_CPU_GROUP);
	};

	return {
		scheduleStaging,
		schedulePinnedWarmup,
		scheduleRecentWarmup,
		scheduleCatalogCpuWarmup,
		notifyPickerOpened,
		ensurePickerSessionOpen,
		notifyPickerClosed,
		acquireInitialBatch,
		dispose,
	};
}
