/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { watch } from 'vue';
import type * as Misskey from 'misskey-js';
import { resolveCustomEmojiRenderUrl } from '@@/js/emoji-render-url.js';
import { getSharedOffthreadComputeClient } from '@@/js/offthread-compute-client.js';
import { createRandomEmojiStagingController } from '@@/js/random-emoji-staging.js';
import type { AcquireInitialBatchOptions, InitialBatchResult } from '@@/js/random-emoji-staging.js';
import {
	customEmojiFolderRoot,
	customEmojiNamesByCategory,
	customEmojis,
	customEmojisReady,
} from '@/custom-emojis.js';
import { prefer } from '@/preferences.js';
import { store } from '@/store.js';
import { getProxiedImageUrl, getStaticImageUrl } from '@/utility/media-proxy.js';
import { createRandomEmojiDeck } from '@/utility/random-emoji-deck.js';
import {
	cancelFrontendWarmupGroup,
	enqueueFrontendWarmup,
} from '@/utility/route-warmup.js';

function getPinnedReactionEmojis(): readonly string[] {
	const paletteId = prefer.s.emojiPaletteForReaction;
	const palettes = prefer.s.emojiPalettes;
	if (paletteId == null) return palettes[0]?.emojis ?? [];
	return palettes.find((p) => p.id === paletteId)?.emojis ?? [];
}

function getPinnedMainEmojis(): readonly string[] {
	const paletteId = prefer.s.emojiPaletteForMain;
	const palettes = prefer.s.emojiPalettes;
	if (paletteId == null) return palettes[0]?.emojis ?? [];
	return palettes.find((p) => p.id === paletteId)?.emojis ?? [];
}

function resolveClassicEmojiUrl(emoji: Misskey.entities.EmojiSimple): string | undefined {
	return resolveCustomEmojiRenderUrl({
		rawUrl: emoji.url,
		isLocal: true,
		disableShowingAnimatedImages: prefer.s.disableShowingAnimatedImages,
		getProxiedImageUrl,
		getStaticImageUrl,
	});
}

const classicEmojiListIds = new WeakMap<readonly Misskey.entities.EmojiSimple[], number>();
let nextClassicEmojiListId = 1;

export function getClassicEmojiListVersion(list: readonly Misskey.entities.EmojiSimple[]): number {
	const existing = classicEmojiListIds.get(list);
	if (existing !== undefined) return existing;
	const assigned = nextClassicEmojiListId++;
	classicEmojiListIds.set(list, assigned);
	return assigned;
}

const controller = createRandomEmojiStagingController<Misskey.entities.EmojiSimple>({
	getCustomEmojis: () => customEmojis.value,
	getMutedEmojis: () => prefer.s.mutingEmojis,
	isShowRandomEnabled: () => prefer.s.emojiPickerShowRandom,
	getPinnedReactionEmojis,
	getPinnedMainEmojis,
	getRecentlyUsedEmojis: () => store.s.recentlyUsedEmojis,
	resolveEmojiUrl: resolveClassicEmojiUrl,
	createStagingDeck: (pool) => createRandomEmojiDeck(pool),
	enqueueWarmup: enqueueFrontendWarmup,
	cancelGroup: cancelFrontendWarmupGroup,
	warmCatalog: () => {
		void customEmojiFolderRoot.value;
		void customEmojiNamesByCategory.value;
		const emojis = customEmojis.value;
		if (emojis.length > 0) {
			const client = getSharedOffthreadComputeClient();
			client.syncCustomCatalog(getClassicEmojiListVersion(emojis), emojis);
			client.ensureWorkerReady();
		}
	},
});

let initialized = false;
let catalogIntentActivated = false;
let stopWatchers: Array<() => void> = [];
const activeWorkerHolds = new Map<number, () => void>();

function retainWorkerForSession(sessionToken: number): void {
	if (activeWorkerHolds.has(sessionToken)) return;
	const nextRelease = getSharedOffthreadComputeClient().retainWorker();
	for (const [prevToken, prevRelease] of activeWorkerHolds) {
		activeWorkerHolds.delete(prevToken);
		prevRelease();
	}
	activeWorkerHolds.set(sessionToken, nextRelease);
}

function releaseWorkerForSession(sessionToken?: number): void {
	if (sessionToken !== undefined) {
		const release = activeWorkerHolds.get(sessionToken);
		if (release) {
			activeWorkerHolds.delete(sessionToken);
			release();
		}
		return;
	}
	for (const [token, release] of activeWorkerHolds) {
		activeWorkerHolds.delete(token);
		release();
	}
}

export function warmClassicEmojiSearchIntent(): void {
	catalogIntentActivated = true;
	const emojis = customEmojis.value;
	if (emojis.length > 0) {
		void customEmojiFolderRoot.value;
		void customEmojiNamesByCategory.value;
		const client = getSharedOffthreadComputeClient();
		client.syncCustomCatalog(getClassicEmojiListVersion(emojis), emojis);
		client.ensureWorkerReady();
	} else {
		controller.scheduleCatalogCpuWarmup();
	}
}

function triggerWarmupFromCurrentState(): void {
	const emojis = customEmojis.value;
	if (emojis.length === 0) return;
	getSharedOffthreadComputeClient().syncCustomCatalog(getClassicEmojiListVersion(emojis), emojis);
	if (catalogIntentActivated) {
		controller.scheduleCatalogCpuWarmup();
	}
	controller.schedulePinnedWarmup();
	controller.scheduleRecentWarmup();
	controller.scheduleStaging();
}

export function initClassicEmojiWarmup(): void {
	if (initialized) {
		triggerWarmupFromCurrentState();
		return;
	}
	initialized = true;
	void customEmojisReady.then(() => {
		if (!initialized) return;
		triggerWarmupFromCurrentState();
	});
	stopWatchers = [
		watch(customEmojis, () => {
			triggerWarmupFromCurrentState();
		}),
		watch(
			[
				prefer.r.emojiPickerShowRandom,
				prefer.r.mutingEmojis,
				prefer.r.disableShowingAnimatedImages,
				prefer.r.emojiPaletteForReaction,
				prefer.r.emojiPaletteForMain,
				prefer.r.emojiPalettes,
			],
			() => {
				if (customEmojis.value.length === 0) return;
				controller.schedulePinnedWarmup();
				controller.scheduleRecentWarmup();
				if (prefer.s.emojiPickerShowRandom) {
					controller.scheduleStaging();
				} else {
					cancelFrontendWarmupGroup('emoji:random-stage');
				}
			},
		),
		watch(store.r.recentlyUsedEmojis, () => {
			if (customEmojis.value.length === 0) return;
			controller.scheduleRecentWarmup();
		}),
	];
}

export function notifyClassicPickerOpened(): number {
	warmClassicEmojiSearchIntent();
	const sessionToken = controller.notifyPickerOpened();
	retainWorkerForSession(sessionToken);
	return sessionToken;
}

export function ensureClassicPickerSessionOpen(): number {
	const sessionToken = controller.ensurePickerSessionOpen();
	retainWorkerForSession(sessionToken);
	return sessionToken;
}

export function notifyClassicPickerClosed(opts: { superseded: boolean; sessionToken?: number }): void {
	controller.notifyPickerClosed(opts);
	releaseWorkerForSession(opts.sessionToken);
}

export function acquireClassicInitialRandomBatch<TPoolItem>(
	opts: AcquireInitialBatchOptions<TPoolItem>,
): InitialBatchResult<TPoolItem> {
	return controller.acquireInitialBatch(opts);
}

export function disposeClassicEmojiWarmup(): void {
	initialized = false;
	catalogIntentActivated = false;
	for (const stop of stopWatchers) stop();
	stopWatchers = [];
	releaseWorkerForSession();
	controller.dispose();
}
