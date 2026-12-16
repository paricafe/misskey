/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

const BASE83_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~';
const BASE83_TABLE = new Int8Array(128).fill(-1);
for (let i = 0; i < BASE83_CHARS.length; i++) {
	BASE83_TABLE[BASE83_CHARS.charCodeAt(i)] = i;
}

const MAX_AVG_COLOR_CACHE = 2048;
const avgColorCache = new Map<string, string>();

export function extractAvgColorFromBlurhash(hash: string) {
	if (typeof hash !== 'string' || hash.length < 6) return undefined;

	const cached = avgColorCache.get(hash);
	if (cached !== undefined) return cached;

	let acc = 0;
	for (let i = 2; i < 6; i++) {
		const code = hash.charCodeAt(i);
		const digit = code < 128 ? BASE83_TABLE[code] : -1;
		if (digit < 0) return undefined;
		acc = acc * 83 + digit;
	}
	if (acc > 0xffffff) return undefined;
	const color = '#' + acc.toString(16).padStart(6, '0');
	if (avgColorCache.size >= MAX_AVG_COLOR_CACHE) {
		avgColorCache.clear();
	}
	avgColorCache.set(hash, color);
	return color;
}
