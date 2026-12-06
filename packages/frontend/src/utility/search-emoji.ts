/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type EmojiDef = {
	emoji: string;
	name: string;
	url: string;
	aliasOf?: string;
} | {
	emoji: string;
	name: string;
	aliasOf?: string;
	isCustomEmoji?: true;
};
type EmojiScore = { emoji: EmojiDef, score: number };

type IndexedEmojiDb = {
	length: number;
	first: EmojiDef | undefined;
	last: EmojiDef | undefined;
	entries: EmojiDef[];
	names: string[];
	charMasks: Uint32Array;
	byName: Map<string, EmojiDef[]>;
	byFirstChar: Map<string, number[]>;
};

const emojiDbIndexCache = new WeakMap<EmojiDef[], IndexedEmojiDb>();

function computeCharMask(str: string): number {
	let mask = 0;
	for (let i = 0; i < str.length; i++) {
		mask |= 1 << (str.charCodeAt(i) & 31);
	}
	return mask;
}

function getEmojiDbIndex(emojiDb: EmojiDef[]): IndexedEmojiDb {
	const len = emojiDb.length;
	const first = len > 0 ? emojiDb[0] : undefined;
	const last = len > 0 ? emojiDb[len - 1] : undefined;
	const cached = emojiDbIndexCache.get(emojiDb);
	if (cached !== undefined && cached.length === len && cached.first === first && cached.last === last) {
		return cached;
	}

	const names = new Array<string>(len);
	const charMasks = new Uint32Array(len);
	const byName = new Map<string, EmojiDef[]>();
	const byFirstChar = new Map<string, number[]>();

	for (let i = 0; i < len; i++) {
		const entry = emojiDb[i];
		const name = entry.name;
		names[i] = name;
		charMasks[i] = computeCharMask(name);

		let nameBucket = byName.get(name);
		if (nameBucket === undefined) {
			nameBucket = [entry];
			byName.set(name, nameBucket);
		} else {
			nameBucket.push(entry);
		}

		if (name.length > 0) {
			const c0 = name[0];
			let prefixBucket = byFirstChar.get(c0);
			if (prefixBucket === undefined) {
				prefixBucket = [i];
				byFirstChar.set(c0, prefixBucket);
			} else {
				prefixBucket.push(i);
			}
		}
	}

	const index: IndexedEmojiDb = {
		length: len,
		first,
		last,
		entries: emojiDb,
		names,
		charMasks,
		byName,
		byFirstChar,
	};
	emojiDbIndexCache.set(emojiDb, index);
	return index;
}

export function searchEmoji(query: string | null, emojiDb: EmojiDef[], max = 30): EmojiDef[] {
	if (!query || max <= 0 || emojiDb.length === 0) {
		return [];
	}

	const idx = getEmojiDbIndex(emojiDb);
	const matched = new Map<string, EmojiScore>();
	const qLen = query.length;

	// 1 & 2: O(1) exact name matches (non-alias first, then alias)
	const exactBucket = idx.byName.get(query);
	if (exactBucket !== undefined) {
		for (let i = 0; i < exactBucket.length && matched.size < max; i++) {
			const x = exactBucket[i];
			if (!x.aliasOf) {
				matched.set(x.emoji, { emoji: x, score: qLen + 3 });
			}
		}
		if (matched.size < max) {
			for (let i = 0; i < exactBucket.length && matched.size < max; i++) {
				const x = exactBucket[i];
				if (!matched.has(x.emoji)) {
					matched.set(x.emoji, { emoji: x, score: qLen + 2 });
				}
			}
		}
	}

	// 3 & 4: prefix matches scanned over the first-char bucket only
	if (matched.size < max) {
		const prefixBucket = idx.byFirstChar.get(query[0]);
		if (prefixBucket !== undefined) {
			const aliasPrefixes: EmojiDef[] = [];
			for (let i = 0; i < prefixBucket.length && matched.size < max; i++) {
				const entryIdx = prefixBucket[i];
				if (!idx.names[entryIdx].startsWith(query)) continue;
				const x = idx.entries[entryIdx];
				if (!x.aliasOf) {
					if (!matched.has(x.emoji)) {
						matched.set(x.emoji, { emoji: x, score: qLen + 1 });
					}
				} else {
					aliasPrefixes.push(x);
				}
			}
			for (let i = 0; i < aliasPrefixes.length && matched.size < max; i++) {
				const x = aliasPrefixes[i];
				if (!matched.has(x.emoji)) {
					matched.set(x.emoji, { emoji: x, score: qLen });
				}
			}
		}
	}

	const qMask = computeCharMask(query);

	// 5: substring matches accelerated by 32-bit character bitmask
	if (matched.size < max) {
		const { names, charMasks, entries } = idx;
		for (let i = 0; i < entries.length && matched.size < max; i++) {
			if ((charMasks[i] & qMask) !== qMask) continue;
			if (names[i].includes(query)) {
				const x = entries[i];
				if (!matched.has(x.emoji)) {
					matched.set(x.emoji, { emoji: x, score: qLen - 1 });
				}
			}
		}
	}

	// 6: fuzzy fallback for queries longer than 3 chars
	if (matched.size < max && qLen > 3) {
		const queryChars = [...query];
		const minHits = Math.ceil(queryChars.length / 2);
		const hitEmojis = new Map<string, EmojiScore>();
		const { names, entries } = idx;

		for (let i = 0; i < entries.length; i++) {
			const name = names[i];
			let pos = 0;
			let hit = 0;
			for (let cIdx = 0; cIdx < queryChars.length; cIdx++) {
				pos = name.indexOf(queryChars[cIdx], pos);
				if (pos <= -1) break;
				hit++;
			}

			if (hit > minHits) {
				const x = entries[i];
				if (hit - 2 > (matched.get(x.emoji)?.score ?? 0)) {
					hitEmojis.set(x.emoji, { emoji: x, score: hit - 2 });
				}
			}
		}

		if (hitEmojis.size > 0) {
			const topFuzzy = [...hitEmojis.values()]
				.sort((x, y) => y.score - x.score)
				.slice(0, 6);
			for (let i = 0; i < topFuzzy.length; i++) {
				const it = topFuzzy[i];
				matched.set(it.emoji.emoji, it);
			}
		}
	}

	const sorted = [...matched.values()].sort((x, y) => y.score - x.score);
	const limit = Math.min(max, sorted.length);
	const res = new Array<EmojiDef>(limit);
	for (let i = 0; i < limit; i++) {
		res[i] = sorted[i].emoji;
	}
	return res;
}

export function searchEmojiExact(query: string | null, emojiDb: EmojiDef[], max = 30): EmojiDef[] {
	if (!query || max <= 0 || emojiDb.length === 0) {
		return [];
	}

	const idx = getEmojiDbIndex(emojiDb);
	const exactBucket = idx.byName.get(query);
	if (exactBucket === undefined) {
		return [];
	}

	const matched = new Map<string, EmojiScore>();
	for (let i = 0; i < exactBucket.length && matched.size < max; i++) {
		const x = exactBucket[i];
		if (!x.aliasOf) {
			matched.set(x.name, { emoji: x, score: query.length + 3 });
		}
	}

	if (matched.size < max) {
		for (let i = 0; i < exactBucket.length && matched.size < max; i++) {
			const x = exactBucket[i];
			const key = x.aliasOf ?? x.name;
			if (!matched.has(key)) {
				matched.set(key, { emoji: x, score: query.length + 2 });
			}
		}
	}

	const sorted = [...matched.values()].sort((x, y) => y.score - x.score);
	const limit = Math.min(max, sorted.length);
	const res = new Array<EmojiDef>(limit);
	for (let i = 0; i < limit; i++) {
		res[i] = sorted[i].emoji;
	}
	return res;
}
