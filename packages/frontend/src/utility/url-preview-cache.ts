/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { SummalyResult } from '@misskey-dev/summaly';

const MAX_URL_PREVIEW_CACHE = 256;
const URL_PREVIEW_TTL_MS = 5 * 60 * 1000;

type CacheEntry = {
	value: SummalyResult | null;
	expiresAt: number;
};

const cache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<SummalyResult | null>>();

export function getCachedUrlPreview(key: string): SummalyResult | null | undefined {
	const entry = cache.get(key);
	if (!entry) return undefined;
	if (Date.now() > entry.expiresAt) {
		cache.delete(key);
		return undefined;
	}
	cache.delete(key);
	cache.set(key, entry);
	return entry.value;
}

export function fetchUrlPreviewCached(
	key: string,
	fetcher: () => Promise<SummalyResult | null>,
): Promise<SummalyResult | null> {
	const hit = getCachedUrlPreview(key);
	if (hit !== undefined) {
		return Promise.resolve(hit);
	}

	const pending = inFlight.get(key);
	if (pending) return pending;

	const promise = fetcher()
		.then((res) => {
			if (cache.size >= MAX_URL_PREVIEW_CACHE) {
				const oldest = cache.keys().next().value;
				if (oldest !== undefined) cache.delete(oldest);
			}
			cache.set(key, {
				value: res,
				expiresAt: Date.now() + URL_PREVIEW_TTL_MS,
			});
			return res;
		})
		.finally(() => {
			inFlight.delete(key);
		});

	inFlight.set(key, promise);
	return promise;
}

export function clearUrlPreviewCache(): void {
	cache.clear();
	inFlight.clear();
}
