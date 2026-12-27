/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as mfm from 'mfm-js';

export type CompactCustomEmojiItem = {
	name: string;
	aliases: readonly string[];
};

export type CompactUnicodeEmojiItem = {
	name: string;
	char: string;
};

export type MfmBatchParseItem = {
	mode: 'full' | 'simple';
	text: string;
};

export type MfmBatchParseResult = {
	mode: 'full' | 'simple';
	text: string;
	ast: mfm.MfmNode[];
};

export type WorkerRequestMessage =
	| {
		type: 'sync-custom';
		version: number;
		emojis: readonly CompactCustomEmojiItem[];
	}
	| {
		type: 'sync-unicode';
		baseVersion: number;
		extraVersion: number;
		base?: readonly CompactUnicodeEmojiItem[];
		additionalIndexes?: readonly Record<string, readonly string[]>[];
	}
	| {
		type: 'search';
		reqId: number;
		query: string;
		rawQuery?: string;
		max: number;
		customVersion: number;
		unicodeBaseVersion: number;
		unicodeExtraVersion: number;
		includeCustom: boolean;
		includeUnicode: boolean;
	}
	| {
		type: 'parse-mfm-batch';
		reqId: number;
		items: readonly MfmBatchParseItem[];
	};

export type WorkerResponseMessage =
	| {
		type: 'search-result';
		reqId: number;
		customVersion: number;
		unicodeBaseVersion: number;
		unicodeExtraVersion: number;
		customIndices: number[];
		unicodeIndices: number[];
	}
	| {
		type: 'parse-mfm-batch-result';
		reqId: number;
		results: MfmBatchParseResult[];
	};

export type CompiledCustomEmojiEntry = {
	idx: number;
	lowerName: string;
	nameMask: number;
	lowerAliases: string[];
	combinedMask: number;
};

export type CompiledCustomEmojiIndex = {
	entries: CompiledCustomEmojiEntry[];
	exactCaseNameMap: Map<string, number>;
	exactNameMap: Map<string, number>;
	exactAliasMap: Map<string, number[]>;
};

export type CompiledUnicodeEmojiEntry = {
	idx: number;
	lowerName: string;
	nameMask: number;
};

export type CompiledUnicodeEmojiIndex = {
	entries: CompiledUnicodeEmojiEntry[];
	exactNameMap: Map<string, number>;
	exactExtraMap: Map<string, number[]>;
	indexCount: number;
	extraByIndex: Array<Array<{ idx: number; words: string[]; mask: number }>>;
};

export function computeAsciiMask(value: string): number {
	let mask = 0;
	for (let i = 0; i < value.length; i++) {
		const code = value.charCodeAt(i);
		if (code >= 97 && code <= 122) {
			mask |= 1 << (code - 97);
		} else if (code >= 65 && code <= 90) {
			mask |= 1 << (code - 65);
		} else if (code >= 48 && code <= 57) {
			mask |= 1 << 26;
		} else if (code === 95) {
			mask |= 1 << 27;
		} else if (code === 45) {
			mask |= 1 << 28;
		} else if (code === 46) {
			mask |= 1 << 29;
		} else if (code >= 128) {
			mask |= 1 << 30;
		} else if (code !== 32) {
			mask |= 1 << 31;
		}
	}
	return mask;
}

export function toCompactCustomEmojis(
	emojis: readonly { name: string; aliases?: readonly string[] }[],
): CompactCustomEmojiItem[] {
	const out = new Array<CompactCustomEmojiItem>(emojis.length);
	for (let i = 0; i < emojis.length; i++) {
		const item = emojis[i]!;
		out[i] = {
			name: item.name,
			aliases: item.aliases && item.aliases.length > 0 ? [...item.aliases] : [],
		};
	}
	return out;
}

export function toCompactUnicodeEmojis(
	emojis: readonly { name: string; char: string }[],
): CompactUnicodeEmojiItem[] {
	const out = new Array<CompactUnicodeEmojiItem>(emojis.length);
	for (let i = 0; i < emojis.length; i++) {
		const item = emojis[i]!;
		out[i] = {
			name: item.name,
			char: item.char,
		};
	}
	return out;
}

export function compileCustomEmojiIndex(
	emojis: readonly CompactCustomEmojiItem[],
): CompiledCustomEmojiIndex {
	const entries = new Array<CompiledCustomEmojiEntry>(emojis.length);
	const exactCaseNameMap = new Map<string, number>();
	const exactNameMap = new Map<string, number>();
	const exactAliasMap = new Map<string, number[]>();

	for (let i = 0; i < emojis.length; i++) {
		const raw = emojis[i]!;
		const lowerName = raw.name.toLowerCase();
		const nameMask = computeAsciiMask(lowerName);
		let combinedMask = nameMask;
		if (!exactCaseNameMap.has(raw.name)) {
			exactCaseNameMap.set(raw.name, i);
		}
		if (!exactNameMap.has(lowerName)) {
			exactNameMap.set(lowerName, i);
		}
		const lowerAliases: string[] = [];
		for (let a = 0; a < raw.aliases.length; a++) {
			const alias = raw.aliases[a]!;
			const lowerAlias = alias.toLowerCase();
			lowerAliases.push(lowerAlias);
			combinedMask |= computeAsciiMask(lowerAlias);
			let bucket = exactAliasMap.get(lowerAlias);
			if (!bucket) {
				bucket = [];
				exactAliasMap.set(lowerAlias, bucket);
			}
			if (bucket[bucket.length - 1] !== i) {
				bucket.push(i);
			}
		}
		entries[i] = {
			idx: i,
			lowerName,
			nameMask,
			lowerAliases,
			combinedMask,
		};
	}

	return {
		entries,
		exactCaseNameMap,
		exactNameMap,
		exactAliasMap,
	};
}

function mergeIndexBuckets(buckets: readonly (readonly number[])[], max: number): number[] {
	const seen = new Set<number>();
	const out: number[] = [];
	for (let b = 0; b < buckets.length && out.length < max; b++) {
		const list = buckets[b]!;
		for (let i = 0; i < list.length && out.length < max; i++) {
			const idx = list[i]!;
			if (!seen.has(idx)) {
				seen.add(idx);
				out.push(idx);
			}
		}
	}
	return out;
}

export function searchCompiledCustomEmojis(
	index: CompiledCustomEmojiIndex,
	normalizedQuery: string,
	max = 100,
	rawQuery?: string,
): number[] {
	if (!normalizedQuery || max <= 0) return [];
	const { entries, exactCaseNameMap, exactNameMap, exactAliasMap } = index;
	const exactIdx = (rawQuery !== undefined ? exactCaseNameMap.get(rawQuery) : undefined)
		?? exactCaseNameMap.get(normalizedQuery)
		?? exactNameMap.get(normalizedQuery);

	if (normalizedQuery.includes(' ')) {
		const keywords = normalizedQuery.split(' ').filter((kw) => kw.length > 0);
		if (keywords.length === 0) return [];
		const queryMask = computeAsciiMask(normalizedQuery);
		const nameBucket: number[] = [];
		const aliasBucket: number[] = [];
		if (exactIdx !== undefined) {
			nameBucket.push(exactIdx);
			if (nameBucket.length >= max) return nameBucket;
		}
		for (let i = 0; i < entries.length; i++) {
			const entry = entries[i]!;
			if (entry.idx === exactIdx) continue;
			if ((entry.combinedMask & queryMask) !== queryMask) continue;
			let allInName = (entry.nameMask & queryMask) === queryMask;
			if (allInName) {
				for (let k = 0; k < keywords.length; k++) {
					if (!entry.lowerName.includes(keywords[k]!)) {
						allInName = false;
						break;
					}
				}
			}
			if (allInName) {
				nameBucket.push(entry.idx);
				if (nameBucket.length >= max) break;
				continue;
			}
			if (aliasBucket.length >= max) continue;
			let allInNameOrAlias = true;
			for (let k = 0; k < keywords.length; k++) {
				const kw = keywords[k]!;
				if (entry.lowerName.includes(kw)) continue;
				let foundInAlias = false;
				for (let a = 0; a < entry.lowerAliases.length; a++) {
					if (entry.lowerAliases[a]!.includes(kw)) {
						foundInAlias = true;
						break;
					}
				}
				if (!foundInAlias) {
					allInNameOrAlias = false;
					break;
				}
			}
			if (allInNameOrAlias) {
				aliasBucket.push(entry.idx);
			}
		}
		return mergeIndexBuckets([nameBucket, aliasBucket], max);
	}

	const queryMask = computeAsciiMask(normalizedQuery);
	const exactBucket: number[] = [];
	const seenTop = new Set<number>();
	if (exactIdx !== undefined) {
		exactBucket.push(exactIdx);
		seenTop.add(exactIdx);
	}
	const rawAliasExact = exactAliasMap.get(normalizedQuery) ?? [];
	const aliasExact: number[] = [];
	for (let i = 0; i < rawAliasExact.length; i++) {
		const idx = rawAliasExact[i]!;
		if (!seenTop.has(idx)) {
			seenTop.add(idx);
			aliasExact.push(idx);
		}
	}
	if (seenTop.size >= max) {
		return mergeIndexBuckets([exactBucket, aliasExact], max);
	}

	const nameStarts: number[] = [];
	const aliasStarts: number[] = [];
	const nameIncludes: number[] = [];
	const aliasIncludes: number[] = [];
	const seenAliasStarts = new Set<number>(seenTop);
	const seenNameIncludes = new Set<number>(seenTop);
	const seenAliasIncludes = new Set<number>(seenTop);

	for (let i = 0; i < entries.length; i++) {
		const entry = entries[i]!;
		if (seenTop.has(entry.idx)) continue;
		if ((entry.combinedMask & queryMask) !== queryMask) continue;
		const canHitName = (entry.nameMask & queryMask) === queryMask;
		if (canHitName) {
			if (entry.lowerName.startsWith(normalizedQuery)) {
				if (nameStarts.length < max) {
					nameStarts.push(entry.idx);
				}
			} else if (nameIncludes.length < max && !seenNameIncludes.has(entry.idx) && entry.lowerName.includes(normalizedQuery)) {
				seenNameIncludes.add(entry.idx);
				nameIncludes.push(entry.idx);
			}
		}
		const aliases = entry.lowerAliases;
		if (aliases.length > 0 && (aliasStarts.length < max || aliasIncludes.length < max)) {
			let bestTier = 0;
			for (let a = 0; a < aliases.length; a++) {
				const alias = aliases[a]!;
				if (alias.startsWith(normalizedQuery)) {
					if (alias !== normalizedQuery) {
						bestTier = 2;
						break;
					}
				} else if (bestTier < 1 && alias.includes(normalizedQuery)) {
					bestTier = 1;
				}
			}
			if (bestTier === 2 && aliasStarts.length < max && !seenAliasStarts.has(entry.idx)) {
				seenAliasStarts.add(entry.idx);
				aliasStarts.push(entry.idx);
			} else if (bestTier === 1 && aliasIncludes.length < max && !seenAliasIncludes.has(entry.idx)) {
				seenAliasIncludes.add(entry.idx);
				aliasIncludes.push(entry.idx);
			}
		}
	}

	return mergeIndexBuckets([exactBucket, aliasExact, nameStarts, aliasStarts, nameIncludes, aliasIncludes], max);
}

export function compileUnicodeEmojiIndex(
	base: readonly CompactUnicodeEmojiItem[],
	additionalIndexes: readonly Record<string, readonly string[]>[] = [],
): CompiledUnicodeEmojiIndex {
	const entries = new Array<CompiledUnicodeEmojiEntry>(base.length);
	const exactNameMap = new Map<string, number>();
	const exactExtraMap = new Map<string, number[]>();
	const extraByIndex = additionalIndexes.map(() => [] as Array<{ idx: number; words: string[]; mask: number }>);

	for (let i = 0; i < base.length; i++) {
		const raw = base[i]!;
		const lowerName = raw.name.toLowerCase();
		const nameMask = computeAsciiMask(lowerName);
		if (!exactNameMap.has(lowerName)) {
			exactNameMap.set(lowerName, i);
		}
		entries[i] = {
			idx: i,
			lowerName,
			nameMask,
		};
		for (let s = 0; s < additionalIndexes.length; s++) {
			const words = additionalIndexes[s]?.[raw.char];
			if (!words || words.length === 0) continue;
			const lowered = new Array<string>(words.length);
			let mask = 0;
			for (let w = 0; w < words.length; w++) {
				const lowerWord = words[w]!.toLowerCase();
				lowered[w] = lowerWord;
				mask |= computeAsciiMask(lowerWord);
			}
			extraByIndex[s]!.push({ idx: i, words: lowered, mask });
		}
	}

	for (let s = 0; s < extraByIndex.length; s++) {
		const list = extraByIndex[s]!;
		for (let j = 0; j < list.length; j++) {
			const item = list[j]!;
			for (let w = 0; w < item.words.length; w++) {
				const lowerWord = item.words[w]!;
				const bucket = exactExtraMap.get(lowerWord);
				if (bucket) {
					if (!bucket.includes(item.idx)) bucket.push(item.idx);
				} else {
					exactExtraMap.set(lowerWord, [item.idx]);
				}
			}
		}
	}

	return {
		entries,
		exactNameMap,
		exactExtraMap,
		indexCount: additionalIndexes.length,
		extraByIndex,
	};
}

export function searchCompiledUnicodeEmojis(
	index: CompiledUnicodeEmojiIndex,
	normalizedQuery: string,
	max = 100,
): number[] {
	if (!normalizedQuery || max <= 0) return [];
	const { entries, exactNameMap, exactExtraMap, indexCount, extraByIndex } = index;
	const exactIdx = exactNameMap.get(normalizedQuery);
	const rawExtraExact = exactExtraMap.get(normalizedQuery);

	if (normalizedQuery.includes(' ')) {
		const keywords = normalizedQuery.split(' ').filter((kw) => kw.length > 0);
		if (keywords.length === 0) return [];
		const queryMask = computeAsciiMask(normalizedQuery);
		const seen = new Set<number>();
		const out: number[] = [];
		const pushUnique = (idx: number) => {
			if (!seen.has(idx) && out.length < max) {
				seen.add(idx);
				out.push(idx);
			}
		};
		if (exactIdx !== undefined) {
			pushUnique(exactIdx);
			if (out.length >= max) return out;
		}
		if (rawExtraExact) {
			for (let i = 0; i < rawExtraExact.length; i++) {
				pushUnique(rawExtraExact[i]!);
				if (out.length >= max) return out;
			}
		}
		for (let i = 0; i < entries.length; i++) {
			const entry = entries[i]!;
			if (seen.has(entry.idx)) continue;
			if ((entry.nameMask & queryMask) !== queryMask) continue;
			let allInName = true;
			for (let k = 0; k < keywords.length; k++) {
				if (!entry.lowerName.includes(keywords[k]!)) {
					allInName = false;
					break;
				}
			}
			if (allInName) {
				pushUnique(entry.idx);
				if (out.length >= max) return out;
			}
		}
		for (let s = 0; s < indexCount && out.length < max; s++) {
			const list = extraByIndex[s]!;
			for (let i = 0; i < list.length && out.length < max; i++) {
				const item = list[i]!;
				if (seen.has(item.idx)) continue;
				if ((item.mask & queryMask) !== queryMask) continue;
				let allMatch = true;
				for (let k = 0; k < keywords.length; k++) {
					const kw = keywords[k]!;
					let found = false;
					for (let w = 0; w < item.words.length; w++) {
						if (item.words[w]!.includes(kw)) {
							found = true;
							break;
						}
					}
					if (!found) {
						allMatch = false;
						break;
					}
				}
				if (allMatch) {
					pushUnique(item.idx);
				}
			}
		}
		return out;
	}

	const queryMask = computeAsciiMask(normalizedQuery);
	const exactBucket: number[] = [];
	const extraExact: number[] = [];
	const seenTop = new Set<number>();
	if (exactIdx !== undefined) {
		exactBucket.push(exactIdx);
		seenTop.add(exactIdx);
		if (seenTop.size >= max) return exactBucket;
	}
	if (rawExtraExact) {
		for (let i = 0; i < rawExtraExact.length; i++) {
			const idx = rawExtraExact[i]!;
			if (!seenTop.has(idx)) {
				seenTop.add(idx);
				extraExact.push(idx);
				if (seenTop.size >= max) {
					return mergeIndexBuckets([exactBucket, extraExact], max);
				}
			}
		}
	}

	const nameStarts: number[] = [];
	const nameIncludes: number[] = [];
	for (let i = 0; i < entries.length; i++) {
		const entry = entries[i]!;
		if (seenTop.has(entry.idx)) continue;
		if ((entry.nameMask & queryMask) !== queryMask) continue;
		if (entry.lowerName.startsWith(normalizedQuery)) {
			nameStarts.push(entry.idx);
			seenTop.add(entry.idx);
			if (seenTop.size >= max) {
				return mergeIndexBuckets([exactBucket, extraExact, nameStarts], max);
			}
		} else if (nameIncludes.length < max && entry.lowerName.includes(normalizedQuery)) {
			nameIncludes.push(entry.idx);
		}
	}

	const indexStarts: number[] = [];
	const indexIncludes: number[] = [];
	const seenIndexStarts = new Set<number>(seenTop);
	const seenIndexIncludes = new Set<number>(seenTop);
	for (let i = 0; i < nameIncludes.length; i++) {
		seenIndexIncludes.add(nameIncludes[i]!);
	}
	for (let s = 0; s < indexCount && seenIndexStarts.size < max; s++) {
		const list = extraByIndex[s]!;
		for (let i = 0; i < list.length && seenIndexStarts.size < max; i++) {
			const item = list[i]!;
			if (seenTop.has(item.idx)) continue;
			if ((item.mask & queryMask) !== queryMask) continue;
			let bestTier = 0;
			for (let w = 0; w < item.words.length; w++) {
				const word = item.words[w]!;
				if (word.startsWith(normalizedQuery)) {
					bestTier = 2;
					break;
				} else if (bestTier < 1 && word.includes(normalizedQuery)) {
					bestTier = 1;
				}
			}
			if (bestTier === 2) {
				if (!seenIndexStarts.has(item.idx)) {
					seenIndexStarts.add(item.idx);
					indexStarts.push(item.idx);
				}
			} else if (bestTier === 1 && indexIncludes.length < max && !seenIndexStarts.has(item.idx) && !seenIndexIncludes.has(item.idx)) {
				seenIndexIncludes.add(item.idx);
				indexIncludes.push(item.idx);
			}
		}
	}

	return mergeIndexBuckets([exactBucket, extraExact, nameStarts, indexStarts, nameIncludes, indexIncludes], max);
}

export function parseMfmBatchItems(
	items: readonly MfmBatchParseItem[],
): MfmBatchParseResult[] {
	const results: MfmBatchParseResult[] = [];
	for (let i = 0; i < items.length; i++) {
		const item = items[i]!;
		if (!item.text) continue;
		try {
			const ast = item.mode === 'simple' ? mfm.parseSimple(item.text) : mfm.parse(item.text);
			results.push({
				mode: item.mode,
				text: item.text,
				ast,
			});
		} catch {
		}
	}
	return results;
}
