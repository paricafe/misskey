/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';
import { resolveCustomEmojiRenderUrl } from '@@/js/emoji-render-url.js';
import { getSharedOffthreadComputeClient } from '@@/js/offthread-compute-client.js';
import { createRandomEmojiStagingController } from '@@/js/random-emoji-staging.js';
import type { AcquireInitialBatchOptions, InitialBatchResult } from '@@/js/random-emoji-staging.js';
import { cancelPakkiWarmupGroup, enqueuePakkiWarmup } from '@/core/pakki-warmup.js';
import { getProxiedImageUrl, getStaticImageUrl } from '@/host/media-and-emoji-helpers.js';
import { getPref, subscribeAnyPref } from '@/runtime/preferences.js';
import { getCustomEmojis, getEmojiVersion, subscribeSession } from '@/runtime/session.js';
import { buildPakkiCustomEmojiCatalog, createPakkiRandomEmojiDeck } from './emoji-catalog.js';

function getPinnedReactionEmojis(): readonly string[] {
	const palettes = getPref('emojiPalettes');
	const reactionPaletteId = getPref('emojiPaletteForReaction');
	if (reactionPaletteId == null) {
		return palettes[0]?.emojis ?? getPref('emojiPalette');
	}
	return palettes.find((p) => p.id === reactionPaletteId)?.emojis ?? [];
}

function resolvePakkiEmojiUrl(emoji: Misskey.entities.EmojiSimple): string | undefined {
	return resolveCustomEmojiRenderUrl({
		rawUrl: emoji.url,
		isLocal: true,
		disableShowingAnimatedImages: getPref('disableShowingAnimatedImages'),
		getProxiedImageUrl,
		getStaticImageUrl,
	});
}

const pakkiEmojiListIds = new WeakMap<readonly Misskey.entities.EmojiSimple[], number>();
let nextPakkiEmojiListId = 1;

export function getPakkiEmojiListVersion(list: readonly Misskey.entities.EmojiSimple[]): number {
	const existing = pakkiEmojiListIds.get(list);
	if (existing !== undefined) return existing;
	const assigned = nextPakkiEmojiListId++;
	pakkiEmojiListIds.set(list, assigned);
	return assigned;
}

const controller = createRandomEmojiStagingController<Misskey.entities.EmojiSimple>({
	getCustomEmojis: () => getCustomEmojis(),
	getMutedEmojis: () => getPref('mutingEmojis'),
	isShowRandomEnabled: () => getPref('emojiPickerShowRandom'),
	getPinnedReactionEmojis,
	resolveEmojiUrl: resolvePakkiEmojiUrl,
	createStagingDeck: (pool) => createPakkiRandomEmojiDeck(pool),
	enqueueWarmup: enqueuePakkiWarmup,
	cancelGroup: cancelPakkiWarmupGroup,
	warmCatalog: () => {
		const emojis = getCustomEmojis();
		if (emojis.length > 0) {
			buildPakkiCustomEmojiCatalog(emojis);
			getSharedOffthreadComputeClient().syncCustomCatalog(getPakkiEmojiListVersion(emojis), emojis);
		}
	},
});

let initialized = false;
let unsubscribeSession: (() => void) | null = null;
let unsubscribePref: (() => void) | null = null;
let lastEmojiVersion = -1;
let lastPrefSignature = '';

function readPrefSignature(): string {
	const showRandom = getPref('emojiPickerShowRandom');
	const muted = getPref('mutingEmojis');
	const disableAnim = getPref('disableShowingAnimatedImages');
	const reactionPaletteId = getPref('emojiPaletteForReaction') ?? '';
	const pinned = getPinnedReactionEmojis();
	return `${showRandom ? 1 : 0}|${disableAnim ? 1 : 0}|${reactionPaletteId}|${muted.join('\0')}|${pinned.join('\0')}`;
}

function triggerWarmupFromCurrentState(): void {
	if (getCustomEmojis().length === 0) return;
	controller.scheduleCatalogCpuWarmup();
	controller.schedulePinnedWarmup();
	controller.scheduleStaging();
}

export function initPakkiEmojiWarmup(): void {
	if (initialized) {
		triggerWarmupFromCurrentState();
		return;
	}
	initialized = true;
	lastEmojiVersion = getEmojiVersion();
	lastPrefSignature = readPrefSignature();
	triggerWarmupFromCurrentState();

	unsubscribeSession = subscribeSession(() => {
		const nextVersion = getEmojiVersion();
		if (nextVersion === lastEmojiVersion) return;
		lastEmojiVersion = nextVersion;
		triggerWarmupFromCurrentState();
	});
	unsubscribePref = subscribeAnyPref(() => {
		const nextSig = readPrefSignature();
		if (nextSig === lastPrefSignature) return;
		lastPrefSignature = nextSig;
		if (getCustomEmojis().length === 0) return;
		controller.schedulePinnedWarmup();
		if (getPref('emojiPickerShowRandom')) {
			controller.scheduleStaging();
		} else {
			cancelPakkiWarmupGroup('emoji:random-stage');
		}
	});
}

export function notifyPakkiPickerOpened(): number {
	return controller.notifyPickerOpened();
}

export function ensurePakkiPickerSessionOpen(): number {
	return controller.ensurePickerSessionOpen();
}

export function notifyPakkiPickerClosed(opts: { superseded: boolean; sessionToken?: number }): void {
	controller.notifyPickerClosed(opts);
}

export function acquirePakkiInitialRandomBatch<TPoolItem>(
	opts: AcquireInitialBatchOptions<TPoolItem>,
): InitialBatchResult<TPoolItem> {
	return controller.acquireInitialBatch(opts);
}

export function disposePakkiEmojiWarmup(): void {
	initialized = false;
	unsubscribeSession?.();
	unsubscribeSession = null;
	unsubscribePref?.();
	unsubscribePref = null;
	lastEmojiVersion = -1;
	lastPrefSignature = '';
	controller.dispose();
}
