/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as mfm from 'mfm-js';
import { LruCache } from '@/core/caches.js';

const MAX_MFM_CACHE_ENTRIES = 1200;

const parsedCache = new LruCache<string, mfm.MfmNode[]>(MAX_MFM_CACHE_ENTRIES);

export function parseMfmCached(text: string, plain = false): mfm.MfmNode[] {
	const key = `${plain ? '1' : '0'}:${text}`;
	const hit = parsedCache.get(key);
	if (hit) return hit;
	const nodes = plain ? mfm.parseSimple(text) : mfm.parse(text);
	parsedCache.set(key, nodes);
	return nodes;
}

export function clearMfmCache(): void {
	parsedCache.clear();
}
