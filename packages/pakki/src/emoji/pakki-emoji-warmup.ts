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
import { getPref, getStoreVal, subscribeAnyPref, subscribeStoreKey } from '@/runtime/preferences.js';
import { getCustomEmojis, getEmojiVersion, subscribeSession } from '@/runtime/session.js';
import {
	buildPakkiCustomEmojiCatalog,
	createPakkiRandomEmojiDeck,
	getPakkiEmojiPickerRuntime,
	readPersistedPakkiRecentlyUsedEmojis,
	subscribePakkiEmojiPickerRuntime,
} from './emoji-catalog.js';

function getPinnedReactionEmojis(): readonly string[] {
	const palettes = getPref('emojiPalettes');
	const reactionPaletteId = getPref('emojiPaletteForReaction');
	if (reactionPaletteId == null) {
		return palettes[0]?.emojis ?? getPref('emojiPalette');
	}
	return palettes.find((p) => p.id === reactionPaletteId)?.emojis ?? [];
}

function getPinnedMainEmojis(): readonly string[] {
	const palettes = getPref('emojiPalettes');
	const mainPaletteId = getPref('emojiPaletteForMain');
	if (mainPaletteId == null) {
		return palettes[0]?.emojis ?? getPref('emojiPalette');
	}
	return palettes.find((p) => p.id === mainPaletteId)?.emojis ?? [];
}

function getRecentlyUsedEmojis(): readonly string[] {
	const runtimeRecent = getPakkiEmojiPickerRuntime().recentlyUsedEmojis;
	if (runtimeRecent !== undefined) return runtimeRecent;
	const storeRecent = getStoreVal('recentlyUsedEmojis');
	return storeRecent.length > 0 ? storeRecent : readPersistedPakkiRecentlyUsedEmojis();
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
	getPinnedMainEmojis,
	getRecentlyUsedEmojis,
	resolveEmojiUrl: resolvePakkiEmojiUrl,
	createStagingDeck: (pool) => createPakkiRandomEmojiDeck(pool),
	enqueueWarmup: enqueuePakkiWarmup,
	cancelGroup: cancelPakkiWarmupGroup,
	warmCatalog: () => {
		const emojis = getCustomEmojis();
		if (emojis.length > 0) {
			buildPakkiCustomEmojiCatalog(emojis);
			const client = getSharedOffthreadComputeClient();
			client.syncCustomCatalog(getPakkiEmojiListVersion(emojis), emojis);
			client.ensureWorkerReady();
		}
	},
});

let initialized = false;
let catalogIntentActivated = false;
let unsubscribeSession: (() => void) | null = null;
let unsubscribePref: (() => void) | null = null;
let unsubscribeStore: (() => void) | null = null;
let unsubscribeRuntime: (() => void) | null = null;
let lastEmojiVersion = -1;
let lastPrefSignature = '';
let lastRecentSignature = '';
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

export function warmPakkiEmojiSearchIntent(): void {
	catalogIntentActivated = true;
	const emojis = getCustomEmojis();
	if (emojis.length > 0) {
		buildPakkiCustomEmojiCatalog(emojis);
		const client = getSharedOffthreadComputeClient();
		client.syncCustomCatalog(getPakkiEmojiListVersion(emojis), emojis);
		client.ensureWorkerReady();
	} else {
		controller.scheduleCatalogCpuWarmup();
	}
}

function readPrefSignature(): string {
	const showRandom = getPref('emojiPickerShowRandom');
	const muted = getPref('mutingEmojis');
	const disableAnim = getPref('disableShowingAnimatedImages');
	const reactionPaletteId = getPref('emojiPaletteForReaction') ?? '';
	const mainPaletteId = getPref('emojiPaletteForMain') ?? '';
	const pinnedReaction = getPinnedReactionEmojis();
	const pinnedMain = getPinnedMainEmojis();
	const recent = getRecentlyUsedEmojis();
	return `${showRandom ? 1 : 0}|${disableAnim ? 1 : 0}|${reactionPaletteId}|${mainPaletteId}|${muted.join('\0')}|${pinnedReaction.join('\0')}|${pinnedMain.join('\0')}|${recent.join('\0')}`;
}

function triggerWarmupFromCurrentState(): void {
	const emojis = getCustomEmojis();
	if (emojis.length === 0) return;
	getSharedOffthreadComputeClient().syncCustomCatalog(getPakkiEmojiListVersion(emojis), emojis);
	if (catalogIntentActivated) {
		controller.scheduleCatalogCpuWarmup();
	}
	controller.schedulePinnedWarmup();
	controller.scheduleRecentWarmup();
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
	lastRecentSignature = getRecentlyUsedEmojis().join('\0');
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
		lastRecentSignature = getRecentlyUsedEmojis().join('\0');
		if (getCustomEmojis().length === 0) return;
		controller.schedulePinnedWarmup();
		controller.scheduleRecentWarmup();
		if (getPref('emojiPickerShowRandom')) {
			controller.scheduleStaging();
		} else {
			cancelPakkiWarmupGroup('emoji:random-stage');
		}
	});
	const handleRecentChanged = () => {
		const nextRecentSig = getRecentlyUsedEmojis().join('\0');
		if (nextRecentSig === lastRecentSignature) return;
		lastRecentSignature = nextRecentSig;
		lastPrefSignature = readPrefSignature();
		if (getCustomEmojis().length === 0) return;
		controller.scheduleRecentWarmup();
	};
	unsubscribeStore = subscribeStoreKey('recentlyUsedEmojis', handleRecentChanged);
	unsubscribeRuntime = subscribePakkiEmojiPickerRuntime(handleRecentChanged);
}

export function notifyPakkiPickerOpened(): number {
	warmPakkiEmojiSearchIntent();
	const sessionToken = controller.notifyPickerOpened();
	retainWorkerForSession(sessionToken);
	return sessionToken;
}

export function ensurePakkiPickerSessionOpen(): number {
	const sessionToken = controller.ensurePickerSessionOpen();
	retainWorkerForSession(sessionToken);
	return sessionToken;
}

export function notifyPakkiPickerClosed(opts: { superseded: boolean; sessionToken?: number }): void {
	controller.notifyPickerClosed(opts);
	releaseWorkerForSession(opts.sessionToken);
}

export function acquirePakkiInitialRandomBatch<TPoolItem>(
	opts: AcquireInitialBatchOptions<TPoolItem>,
): InitialBatchResult<TPoolItem> {
	return controller.acquireInitialBatch(opts);
}

export function disposePakkiEmojiWarmup(): void {
	initialized = false;
	catalogIntentActivated = false;
	unsubscribeSession?.();
	unsubscribeSession = null;
	unsubscribePref?.();
	unsubscribePref = null;
	unsubscribeStore?.();
	unsubscribeStore = null;
	unsubscribeRuntime?.();
	unsubscribeRuntime = null;
	lastEmojiVersion = -1;
	lastPrefSignature = '';
	lastRecentSignature = '';
	releaseWorkerForSession();
	controller.dispose();
}
