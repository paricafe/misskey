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
