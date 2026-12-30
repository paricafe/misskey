/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const unicodeEmojiCategories = ['face', 'people', 'animals_and_nature', 'food_and_drink', 'activity', 'travel_and_places', 'objects', 'symbols', 'flags'] as const;

export type UnicodeEmojiDef = {
	name: string;
	char: string;
	category: typeof unicodeEmojiCategories[number];
};

import _emojilist from '@misskey-dev/emoji-data/emojilist.json';

export const emojilist: UnicodeEmojiDef[] = _emojilist.map(x => ({
	name: x[1] as string,
	char: x[0] as string,
	category: unicodeEmojiCategories[x[2] as number],
}));

const _emojiLookupMap = new Map<string, UnicodeEmojiDef>();
const _emojiByName = new Map<string, UnicodeEmojiDef>();
const _indexByChar = new Map<string, number>();
const _charGroupByCategory = new Map<string, string[]>();
for (let i = 0; i < emojilist.length; i++) {
	const emo = emojilist[i];
	_emojiLookupMap.set(emo.char, emo);
	if (!_emojiByName.has(emo.name)) {
		_emojiByName.set(emo.name, emo);
	}
	_indexByChar.set(emo.char, i);

	const catList = _charGroupByCategory.get(emo.category);
	if (catList !== undefined) {
		catList.push(emo.char);
	} else {
		_charGroupByCategory.set(emo.category, [emo.char]);
	}
}

// Mirror forceColorizeEmoji(char) priority for callers omitting \uFE0F without allocating per lookup.
for (let i = 0; i < emojilist.length; i++) {
	const emo = emojilist[i];
	if (!emo.char.includes('\uFE0F')) continue;
	const cps = Array.from(emo.char);
	if (cps.length >= 2 && cps[1] === '\uFE0F') {
		let hasOtherFe0f = false;
		for (let j = 2; j < cps.length; j++) {
			if (cps[j] === '\uFE0F') {
				hasOtherFe0f = true;
				break;
			}
		}
		if (!hasOtherFe0f) {
			const uncolorized = cps[0] + cps.slice(2).join('');
			_emojiLookupMap.set(uncolorized, emo);
			_indexByChar.set(uncolorized, i);
		}
	} else if (cps.length === 1 && cps[0] === '\uFE0F') {
		_emojiLookupMap.set('', emo);
		_indexByChar.set('', i);
	}
}

export const emojiCharByCategory = _charGroupByCategory;

export function getUnicodeEmojiByName(name: string): UnicodeEmojiDef | null {
	return _emojiByName.get(name) ?? null;
}

export function getUnicodeEmojiOrNull(char: string): UnicodeEmojiDef | null {
	return _emojiLookupMap.get(char) ?? null;
}

export function getUnicodeEmoji(char: string): UnicodeEmojiDef | string {
	return getUnicodeEmojiOrNull(char) ?? char;
}

export function isSupportedEmoji(char: string): boolean {
	return _emojiLookupMap.has(char);
}

export function getEmojiName(char: string): string {
	const idx = _indexByChar.get(char);
	return idx === undefined ? char : emojilist[idx].name;
}

export function colorizeEmoji(char: string) {
	const cp0 = char.codePointAt(0);
	if (cp0 === undefined) return char;
	const nextIdx = cp0 > 0xffff ? 2 : 1;
	return nextIdx === char.length ? `${char}\uFE0F` : char;
}

export interface CustomEmojiFolderTree {
	value: string;
	category: string;
	children: CustomEmojiFolderTree[];
}

export type ExactUnicodeEmojiMatch = {
	emoji: string;
	name: string;
	aliasOf?: string;
};

type ExtraExactEntry = {
	uni: UnicodeEmojiDef;
	keyword: string;
};

let _nonFlagEmojis: UnicodeEmojiDef[] | null = null;
let _nonFlagExactNameMap: Map<string, UnicodeEmojiDef[]> | null = null;
const _compiledExtraExactCache = new WeakMap<Record<string, readonly string[]>, Map<string, ExtraExactEntry[]>>();

function getNonFlagEmojis(): UnicodeEmojiDef[] {
	if (_nonFlagEmojis) return _nonFlagEmojis;
	const list: UnicodeEmojiDef[] = [];
	const nameMap = new Map<string, UnicodeEmojiDef[]>();
	for (let i = 0; i < emojilist.length; i++) {
		const emo = emojilist[i]!;
		if (emo.category === 'flags') continue;
		list.push(emo);
		const lowerName = emo.name.toLowerCase();
		const bucket = nameMap.get(lowerName);
		if (bucket) {
			bucket.push(emo);
		} else {
			nameMap.set(lowerName, [emo]);
		}
	}
	_nonFlagEmojis = list;
	_nonFlagExactNameMap = nameMap;
	return list;
}

function getNonFlagExactNameMap(): Map<string, UnicodeEmojiDef[]> {
	if (!_nonFlagExactNameMap) getNonFlagEmojis();
	return _nonFlagExactNameMap!;
}

function getCompiledExtraExactMap(index: Record<string, readonly string[]>): Map<string, ExtraExactEntry[]> {
	const cached = _compiledExtraExactCache.get(index);
	if (cached) return cached;
	const map = new Map<string, ExtraExactEntry[]>();
	const nonFlags = getNonFlagEmojis();
	for (let i = 0; i < nonFlags.length; i++) {
		const uni = nonFlags[i]!;
		const keywords = index[uni.char];
		if (!keywords || keywords.length === 0) continue;
		const seenLowerForChar = new Set<string>();
		for (let k = 0; k < keywords.length; k++) {
			const keyword = keywords[k]!;
			const lowerKw = keyword.toLowerCase();
			if (seenLowerForChar.has(lowerKw)) continue;
			seenLowerForChar.add(lowerKw);
			const bucket = map.get(lowerKw);
			if (bucket) {
				bucket.push({ uni, keyword });
			} else {
				map.set(lowerKw, [{ uni, keyword }]);
			}
		}
	}
	_compiledExtraExactCache.set(index, map);
	return map;
}

export function searchExactUnicodeEmojis(
	query: string | null | undefined,
	additionalUnicodeIndexes?: Record<string, Record<string, readonly string[]>> | readonly Record<string, readonly string[]>[],
	max = 30,
): ExactUnicodeEmojiMatch[] {
	if (!query || max <= 0) return [];
	const lowerQ = query.toLowerCase();
	const out: ExactUnicodeEmojiMatch[] = [];
	const seen = new Set<string>();

	const baseMatches = getNonFlagExactNameMap().get(lowerQ);
	if (baseMatches) {
		for (let i = 0; i < baseMatches.length; i++) {
			const uni = baseMatches[i]!;
			if (seen.has(uni.char)) continue;
			seen.add(uni.char);
			out.push({ emoji: uni.char, name: uni.name });
			if (out.length >= max) return out;
		}
	}

	if (additionalUnicodeIndexes) {
		const dicts = Array.isArray(additionalUnicodeIndexes)
			? additionalUnicodeIndexes
			: Object.values(additionalUnicodeIndexes);
		for (let d = 0; d < dicts.length; d++) {
			const matches = getCompiledExtraExactMap(dicts[d]!).get(lowerQ);
			if (!matches) continue;
			for (let i = 0; i < matches.length; i++) {
				const { uni, keyword } = matches[i]!;
				if (seen.has(uni.char)) continue;
				seen.add(uni.char);
				out.push({ emoji: uni.char, name: keyword, aliasOf: uni.name });
				if (out.length >= max) return out;
			}
		}
	}

	return out;
}
