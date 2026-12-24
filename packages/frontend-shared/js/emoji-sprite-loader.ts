/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { buildEmojiSpriteLayout } from './emoji-sprite-layout.js';
import type {
	EmojiSpriteLayout,
	EmojiSpriteSourceItem,
} from './emoji-sprite-layout.js';

export type EmojiSpriteSheetStatus = 'idle' | 'loading' | 'loaded' | 'failed';

const layoutCache = new WeakMap<readonly EmojiSpriteSourceItem[], EmojiSpriteLayout>();
const sheetStatusByUrl = new Map<string, EmojiSpriteSheetStatus>();
const failureListenersByUrl = new Map<string, Set<() => void>>();
const loadedListenersByUrl = new Map<string, Set<() => void>>();

function notifyOneShotListeners(map: Map<string, Set<() => void>>, sheetUrl: string): void {
	const listeners = map.get(sheetUrl);
	if (!listeners) return;
	map.delete(sheetUrl);
	for (const listener of [...listeners]) {
		listener();
	}
}

export function getCachedEmojiSpriteLayout(
	emojis: readonly EmojiSpriteSourceItem[],
): EmojiSpriteLayout {
	const cached = layoutCache.get(emojis);
	if (cached) return cached;
	const built = buildEmojiSpriteLayout(emojis);
	layoutCache.set(emojis, built);
	return built;
}

export function getEmojiSpriteSheetStatus(sheetUrl: string): EmojiSpriteSheetStatus {
	return sheetStatusByUrl.get(sheetUrl) ?? 'idle';
}

export function preloadEmojiSpriteSheet(sheetUrl: string): EmojiSpriteSheetStatus {
	if (!sheetUrl) return 'failed';
	if (typeof Image !== 'function') return 'failed';
	const existing = sheetStatusByUrl.get(sheetUrl);
	if (existing && existing !== 'idle') {
		return existing;
	}
	sheetStatusByUrl.set(sheetUrl, 'loading');
	const img = new Image();
	img.decoding = 'async';
	img.onload = () => {
		if (sheetStatusByUrl.get(sheetUrl) === 'loading') {
			sheetStatusByUrl.set(sheetUrl, 'loaded');
			notifyOneShotListeners(loadedListenersByUrl, sheetUrl);
		}
	};
	img.onerror = () => {
		if (sheetStatusByUrl.get(sheetUrl) === 'loading') {
			sheetStatusByUrl.set(sheetUrl, 'failed');
			loadedListenersByUrl.delete(sheetUrl);
			notifyOneShotListeners(failureListenersByUrl, sheetUrl);
		}
	};
	img.src = sheetUrl;
	return sheetStatusByUrl.get(sheetUrl) ?? 'loading';
}

export function subscribeEmojiSpriteFailures(
	sheetUrls: Iterable<string>,
	listener: () => void,
): () => void {
	const attached: Array<{ url: string; set: Set<() => void> }> = [];
	let alreadyFailed = false;
	const unique = new Set<string>();
	for (const url of sheetUrls) {
		if (!url || unique.has(url)) continue;
		unique.add(url);
		if (sheetStatusByUrl.get(url) === 'failed') {
			alreadyFailed = true;
			continue;
		}
		let set = failureListenersByUrl.get(url);
		if (!set) {
			set = new Set();
			failureListenersByUrl.set(url, set);
		}
		set.add(listener);
		attached.push({ url, set });
	}
	if (alreadyFailed) {
		listener();
	}
	return () => {
		for (let i = 0; i < attached.length; i++) {
			const entry = attached[i]!;
			entry.set.delete(listener);
			if (entry.set.size === 0 && failureListenersByUrl.get(entry.url) === entry.set) {
				failureListenersByUrl.delete(entry.url);
			}
		}
	};
}

export function subscribeEmojiSpriteLoaded(
	sheetUrl: string,
	listener: () => void,
): () => void {
	if (!sheetUrl) return () => {};
	const status = sheetStatusByUrl.get(sheetUrl);
	if (status === 'loaded') {
		listener();
		return () => {};
	}
	if (status === 'failed') {
		return () => {};
	}
	let set = loadedListenersByUrl.get(sheetUrl);
	if (!set) {
		set = new Set();
		loadedListenersByUrl.set(sheetUrl, set);
	}
	set.add(listener);
	return () => {
		set.delete(listener);
		if (set.size === 0 && loadedListenersByUrl.get(sheetUrl) === set) {
			loadedListenersByUrl.delete(sheetUrl);
		}
	};
}

export function resetEmojiSpriteLoaderForTest(): void {
	sheetStatusByUrl.clear();
	failureListenersByUrl.clear();
	loadedListenersByUrl.clear();
}
