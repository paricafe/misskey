/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const ANTENNA_KEYWORD_GROUPS_MAX = 100;
export const ANTENNA_KEYWORDS_PER_GROUP_MAX = 16;
export const ANTENNA_KEYWORD_LENGTH_MAX = 128;

export const ANTENNA_HIGHLIGHT_REGISTRY_SCOPE = ['client', 'preferences', 'sync'] as const;
export const ANTENNA_HIGHLIGHT_REGISTRY_KEY = 'shared:antennaHighlight';

export type AntennaHighlightSyncRecord = {
	byId: Record<string, boolean>;
	updatedAt: number;
};

export type AntennaHighlightSourceLike = {
	readonly keywords: readonly (readonly string[])[];
	readonly caseSensitive: boolean;
};

export type AntennaHighlightNoteLike = {
	readonly text?: string | null;
	readonly cw?: string | null;
};

export type CompiledHighlightKeyword = {
	readonly raw: string;
	readonly needle: string;
};

type CompiledHighlightGroup = {
	readonly matchNeedles: readonly string[];
	readonly sortedVisualKeywords: readonly CompiledHighlightKeyword[];
};

export type CompiledAntennaHighlight = {
	readonly caseSensitive: boolean;
	readonly uniqueKeywords: readonly CompiledHighlightKeyword[];
	readonly groups: readonly CompiledHighlightGroup[];
	readonly prefilterRegex: RegExp | null;
};

export type TextHighlightRange = readonly [start: number, end: number];

export type TextHighlightSegment = {
	readonly text: string;
	readonly highlighted: boolean;
};

type CachedCompiledEntry = {
	readonly keywordsRef: AntennaHighlightSourceLike['keywords'];
	readonly caseSensitive: boolean;
	readonly compiled: CompiledAntennaHighlight;
	readonly comboCache: Map<string, readonly CompiledHighlightKeyword[]>;
};

const MENTION_TOKEN_RE = /(`[^`\r\n]+`|<https?:\/\/[^\s>]+>|https?:\/\/[.,a-z0-9_/:%#@$&?!~=+-]+)|(?<![a-z0-9_])@[a-z0-9_]+(?:[.-]+[a-z0-9_]+)*(?:@[a-z0-9_]+(?:[.-]+[a-z0-9_]+)*)?/gi;
const CRLF_OR_CR_RE = /\r\n|\r/g;
const PREFILTER_THRESHOLD = 24;
const COMBO_CACHE_MAX = 64;
const FORBIDDEN_RECORD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const compiledCache = new WeakMap<object, CachedCompiledEntry>();

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isAntennaHighlightRegistryScope(scope: readonly string[] | undefined | null): boolean {
	return scope?.length === 3
		&& scope[0] === ANTENNA_HIGHLIGHT_REGISTRY_SCOPE[0]
		&& scope[1] === ANTENNA_HIGHLIGHT_REGISTRY_SCOPE[1]
		&& scope[2] === ANTENNA_HIGHLIGHT_REGISTRY_SCOPE[2];
}

export function normalizeAntennaHighlightRecord(raw: unknown): AntennaHighlightSyncRecord | null {
	if (!isPlainObject(raw)) return null;
	const { byId, updatedAt } = raw;
	if (typeof updatedAt !== 'number' || !Number.isFinite(updatedAt) || updatedAt < 0) return null;
	if (!isPlainObject(byId)) return null;
	const cleanById: Record<string, boolean> = {};
	for (const key of Object.keys(byId)) {
		if (FORBIDDEN_RECORD_KEYS.has(key)) continue;
		const val = byId[key];
		if (typeof val !== 'boolean') return null;
		if (key.length > 0 && val) {
			cleanById[key] = true;
		}
	}
	return { byId: cleanById, updatedAt };
}

export function sameAntennaHighlightById(a: Record<string, boolean>, b: Record<string, boolean>): boolean {
	const aKeys = Object.keys(a).filter((key) => a[key] === true);
	const bKeys = Object.keys(b).filter((key) => b[key] === true);
	if (aKeys.length !== bKeys.length) return false;
	for (let i = 0; i < aKeys.length; i++) {
		if (b[aKeys[i]!] !== true) return false;
	}
	return true;
}

export function setAntennaHighlightInRecord(
	current: AntennaHighlightSyncRecord,
	antennaId: string,
	enabled: boolean,
	now = Date.now(),
): AntennaHighlightSyncRecord | null {
	if (!antennaId || FORBIDDEN_RECORD_KEYS.has(antennaId)) return null;
	if (Boolean(current.byId[antennaId]) === enabled) return null;
	const nextById: Record<string, boolean> = {};
	for (const key of Object.keys(current.byId)) {
		if (!FORBIDDEN_RECORD_KEYS.has(key) && current.byId[key] === true) {
			nextById[key] = true;
		}
	}
	if (enabled) {
		nextById[antennaId] = true;
	} else {
		delete nextById[antennaId];
	}
	return {
		byId: nextById,
		updatedAt: Math.max(now, current.updatedAt + 1),
	};
}

export function removeAntennaHighlightFromRecord(
	current: AntennaHighlightSyncRecord,
	antennaId: string,
	now = Date.now(),
): AntennaHighlightSyncRecord | null {
	return setAntennaHighlightInRecord(current, antennaId, false, now);
}

export function pruneAntennaHighlightRecord(
	current: AntennaHighlightSyncRecord,
	validAntennaIds: Iterable<string>,
	now = Date.now(),
): AntennaHighlightSyncRecord | null {
	const validSet = new Set(validAntennaIds);
	const nextById: Record<string, boolean> = {};
	let removed = false;
	for (const key of Object.keys(current.byId)) {
		if (current.byId[key] !== true) continue;
		if (validSet.has(key) && !FORBIDDEN_RECORD_KEYS.has(key)) {
			nextById[key] = true;
		} else {
			removed = true;
		}
	}
	if (!removed) return null;
	return {
		byId: nextById,
		updatedAt: Math.max(now, current.updatedAt + 1),
	};
}

export function mergeAntennaHighlightRecordsLww(
	local: AntennaHighlightSyncRecord,
	remoteRaw: unknown,
	localDirty: boolean,
): { record: AntennaHighlightSyncRecord; shouldUploadLocal: boolean; changed: boolean } {
	if (remoteRaw === undefined) {
		if (Object.keys(local.byId).length > 0 || local.updatedAt > 0) {
			if (localDirty) {
				return { record: local, shouldUploadLocal: true, changed: false };
			}
			return { record: { byId: {}, updatedAt: 0 }, shouldUploadLocal: false, changed: true };
		}
		return { record: local, shouldUploadLocal: false, changed: false };
	}
	const remote = normalizeAntennaHighlightRecord(remoteRaw);
	if (remote === null) {
		return { record: local, shouldUploadLocal: false, changed: false };
	}
	if (localDirty && local.updatedAt > remote.updatedAt) {
		const shouldUploadLocal = local.updatedAt !== remote.updatedAt || !sameAntennaHighlightById(local.byId, remote.byId);
		return { record: local, shouldUploadLocal, changed: false };
	}
	const changed = local.updatedAt !== remote.updatedAt || !sameAntennaHighlightById(local.byId, remote.byId);
	return { record: remote, shouldUploadLocal: false, changed };
}

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripInlineMentions(segment: string): string {
	if (!segment.includes('@')) return segment;
	return segment.replace(MENTION_TOKEN_RE, (_full, preserved: string | undefined) => preserved ?? '\n');
}

export function stripMentionsForAntenna(input: string): string {
	if (!input.includes('@')) return input;
	const hasFence = input.includes('```');
	const hasPlain = /<plain>/i.test(input);
	if (!hasFence && !hasPlain) return stripInlineMentions(input);

	const lower = hasPlain ? input.toLowerCase() : '';
	let out = '';
	let cursor = 0;
	let fenceSearchFrom = 0;
	let canHaveFence = hasFence;
	let canHavePlain = hasPlain;

	while (cursor < input.length) {
		let fenceStart = -1;
		let fenceEnd = -1;
		if (canHaveFence) {
			let searchFrom = Math.max(cursor, fenceSearchFrom);
			while (searchFrom < input.length) {
				const idx = input.indexOf('```', searchFrom);
				if (idx === -1) {
					canHaveFence = false;
					break;
				}
				const atLineStart = idx === 0 || input[idx - 1] === '\n' || input[idx - 1] === '\r';
				const lineBreak = input.indexOf('\n', idx + 3);
				if (!atLineStart) {
					searchFrom = idx + 3;
					fenceSearchFrom = searchFrom;
					continue;
				}
				if (lineBreak === -1) {
					canHaveFence = false;
					break;
				}
				let closeSearch = lineBreak + 1;
				let foundClose = -1;
				while (closeSearch < input.length) {
					const closeIdx = input.indexOf('```', closeSearch);
					if (closeIdx === -1) {
						canHaveFence = false;
						break;
					}
					const closeAtLineStart = input[closeIdx - 1] === '\n' || input[closeIdx - 1] === '\r';
					const afterClose = closeIdx + 3;
					const closeAtLineEnd = afterClose === input.length || input[afterClose] === '\n' || input[afterClose] === '\r';
					if (closeAtLineStart && closeAtLineEnd) {
						foundClose = afterClose;
						break;
					}
					closeSearch = closeIdx + 3;
				}
				if (foundClose !== -1) {
					fenceStart = idx;
					fenceEnd = foundClose;
				} else {
					canHaveFence = false;
				}
				break;
			}
		}

		let plainStart = -1;
		let plainEnd = -1;
		if (canHavePlain) {
			const idx = lower.indexOf('<plain>', cursor);
			if (idx === -1) {
				canHavePlain = false;
			} else {
				const closeIdx = lower.indexOf('</plain>', idx + 7);
				if (closeIdx === -1) {
					canHavePlain = false;
				} else {
					plainStart = idx;
					plainEnd = closeIdx + 8;
				}
			}
		}

		let blockStart = -1;
		let blockEnd = -1;
		if (fenceStart !== -1 && (plainStart === -1 || fenceStart < plainStart)) {
			blockStart = fenceStart;
			blockEnd = fenceEnd;
		} else if (plainStart !== -1) {
			blockStart = plainStart;
			blockEnd = plainEnd;
		}

		if (blockStart === -1) {
			out += stripInlineMentions(input.slice(cursor));
			break;
		}
		out += stripInlineMentions(input.slice(cursor, blockStart));
		out += input.slice(blockStart, blockEnd);
		cursor = blockEnd;
	}

	return out;
}

export function truncateByCodePoints(str: string, maxLength: number): string {
	if (str.length <= maxLength) return str;

	let index = 0;
	for (let count = 0; count < maxLength && index < str.length; count++) {
		index += str.codePointAt(index)! > 0xffff ? 2 : 1;
	}
	return str.slice(0, index);
}

function compareKeywords(a: CompiledHighlightKeyword, b: CompiledHighlightKeyword): number {
	return b.needle.length - a.needle.length || (a.needle < b.needle ? -1 : a.needle > b.needle ? 1 : 0);
}

function getOrCompileEntry(antenna: AntennaHighlightSourceLike): CachedCompiledEntry {
	const cached = compiledCache.get(antenna);
	if (cached && cached.keywordsRef === antenna.keywords && cached.caseSensitive === antenna.caseSensitive) {
		return cached;
	}

	const uniqueByNeedle = new Map<string, CompiledHighlightKeyword>();
	const uniqueMatchNeedles = new Set<string>();
	const groups: CompiledHighlightGroup[] = [];

	for (let g = 0; g < antenna.keywords.length; g++) {
		const rawGroup = antenna.keywords[g]!;
		const matchNeedles: string[] = [];
		const groupVisualByNeedle = new Map<string, CompiledHighlightKeyword>();

		for (let w = 0; w < rawGroup.length; w++) {
			const rawWord = rawGroup[w]!;
			if (!rawWord) continue;
			const truncated = truncateByCodePoints(rawWord, ANTENNA_KEYWORD_LENGTH_MAX);
			const matchNeedle = antenna.caseSensitive ? truncated : truncated.toLowerCase();
			matchNeedles.push(matchNeedle);
			uniqueMatchNeedles.add(matchNeedle);

			if (truncated.trim().length > 0) {
				const cleanRaw = truncated.replace(CRLF_OR_CR_RE, '\n');
				const visualNeedle = antenna.caseSensitive ? cleanRaw : cleanRaw.toLowerCase();
				let kw = uniqueByNeedle.get(visualNeedle);
				if (!kw) {
					kw = { raw: cleanRaw, needle: visualNeedle };
					uniqueByNeedle.set(visualNeedle, kw);
				}
				groupVisualByNeedle.set(visualNeedle, kw);
			}

			if (matchNeedles.length >= ANTENNA_KEYWORDS_PER_GROUP_MAX) break;
		}

		if (matchNeedles.length > 0) {
			const sortedVisualKeywords = Array.from(groupVisualByNeedle.values()).sort(compareKeywords);
			groups.push({ matchNeedles, sortedVisualKeywords });
		}
		if (groups.length >= ANTENNA_KEYWORD_GROUPS_MAX) break;
	}

	const prefilterRegex = uniqueMatchNeedles.size > PREFILTER_THRESHOLD
		? new RegExp(Array.from(uniqueMatchNeedles, escapeRegExp).join('|'))
		: null;

	const entry: CachedCompiledEntry = {
		keywordsRef: antenna.keywords,
		caseSensitive: antenna.caseSensitive,
		compiled: {
			caseSensitive: antenna.caseSensitive,
			uniqueKeywords: Array.from(uniqueByNeedle.values()).sort(compareKeywords),
			groups,
			prefilterRegex,
		},
		comboCache: new Map(),
	};
	compiledCache.set(antenna, entry);
	return entry;
}

export function compileAntennaHighlight(antenna: AntennaHighlightSourceLike): CompiledAntennaHighlight {
	return getOrCompileEntry(antenna).compiled;
}

export function resolveNoteMatchedKeywords(
	antenna: AntennaHighlightSourceLike | null | undefined,
	note: AntennaHighlightNoteLike | null | undefined,
	options?: { enabled?: boolean; isRenote?: boolean },
): readonly CompiledHighlightKeyword[] | null {
	if (options?.enabled === false || antenna == null || options?.isRenote === true || note == null) {
		return null;
	}
	const rawText = note.text ?? '';
	const rawCw = note.cw ?? '';
	if (rawText === '' && rawCw === '') {
		return null;
	}

	const entry = getOrCompileEntry(antenna);
	const { compiled } = entry;
	if (compiled.groups.length === 0 || compiled.uniqueKeywords.length === 0) {
		return null;
	}

	const combined = stripMentionsForAntenna(`${rawText}\n${rawCw}`);
	const haystack = compiled.caseSensitive ? combined : combined.toLowerCase();

	if (compiled.prefilterRegex !== null && !compiled.prefilterRegex.test(haystack)) {
		return null;
	}

	let matchedGroupIndices: number[] | null = null;
	let firstMatchedVisualGroup = -1;
	for (let i = 0; i < compiled.groups.length; i++) {
		const group = compiled.groups[i]!;
		let allHit = true;
		for (let j = 0; j < group.matchNeedles.length; j++) {
			if (!haystack.includes(group.matchNeedles[j]!)) {
				allHit = false;
				break;
			}
		}
		if (!allHit || group.sortedVisualKeywords.length === 0) continue;
		if (firstMatchedVisualGroup === -1) {
			firstMatchedVisualGroup = i;
		} else if (matchedGroupIndices === null) {
			matchedGroupIndices = [firstMatchedVisualGroup, i];
		} else {
			matchedGroupIndices.push(i);
		}
	}

	if (firstMatchedVisualGroup === -1) {
		return null;
	}
	if (matchedGroupIndices === null) {
		return compiled.groups[firstMatchedVisualGroup]!.sortedVisualKeywords;
	}

	const comboKey = matchedGroupIndices.join(',');
	const cachedCombo = entry.comboCache.get(comboKey);
	if (cachedCombo) {
		return cachedCombo;
	}

	const mergedMap = new Map<string, CompiledHighlightKeyword>();
	for (let i = 0; i < matchedGroupIndices.length; i++) {
		const visualList = compiled.groups[matchedGroupIndices[i]!]!.sortedVisualKeywords;
		for (let j = 0; j < visualList.length; j++) {
			const kw = visualList[j]!;
			mergedMap.set(kw.needle, kw);
		}
	}
	const sorted = Array.from(mergedMap.values()).sort(compareKeywords);
	if (entry.comboCache.size >= COMBO_CACHE_MAX) {
		const oldest = entry.comboCache.keys().next().value;
		if (oldest !== undefined) entry.comboCache.delete(oldest);
	}
	entry.comboCache.set(comboKey, sorted);
	return sorted;
}

function isHighSurrogate(code: number): boolean {
	return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
	return code >= 0xdc00 && code <= 0xdfff;
}

function isInsideSurrogatePair(str: string, offset: number): boolean {
	return offset > 0
		&& offset < str.length
		&& isHighSurrogate(str.charCodeAt(offset - 1))
		&& isLowSurrogate(str.charCodeAt(offset));
}

function pushCoalescedRange(
	out: [number, number][],
	start: number,
	end: number,
	state: { hasActive: boolean; curStart: number; curEnd: number },
): void {
	if (!state.hasActive) {
		state.hasActive = true;
		state.curStart = start;
		state.curEnd = end;
		return;
	}
	if (start <= state.curEnd) {
		if (end > state.curEnd) state.curEnd = end;
		return;
	}
	out.push([state.curStart, state.curEnd]);
	state.curStart = start;
	state.curEnd = end;
}

function flushCoalescedRange(
	out: [number, number][],
	state: { hasActive: boolean; curStart: number; curEnd: number },
): void {
	if (state.hasActive) {
		out.push([state.curStart, state.curEnd]);
		state.hasActive = false;
	}
}

function buildLowerOffsetMaps(text: string, lowerLength: number): {
	lowerToOrigStart: Int32Array;
	lowerToOrigEnd: Int32Array;
} {
	const lowerToOrigStart = new Int32Array(lowerLength + 1);
	const lowerToOrigEnd = new Int32Array(lowerLength + 1);
	let origIdx = 0;
	let lowIdx = 0;
	while (origIdx < text.length) {
		const cp = text.codePointAt(origIdx)!;
		const origStep = cp > 0xffff ? 2 : 1;
		const origNext = origIdx + origStep;
		const chLower = text.slice(origIdx, origNext).toLowerCase();
		const lowNext = lowIdx + chLower.length;
		lowerToOrigStart[lowIdx] = origIdx;
		lowerToOrigEnd[lowIdx] = origIdx;
		for (let k = lowIdx + 1; k < lowNext; k++) {
			lowerToOrigStart[k] = origIdx;
			lowerToOrigEnd[k] = origNext;
		}
		origIdx = origNext;
		lowIdx = lowNext;
	}
	lowerToOrigStart[lowerLength] = text.length;
	lowerToOrigEnd[lowerLength] = text.length;
	return { lowerToOrigStart, lowerToOrigEnd };
}

export function findMergedHighlightRanges(
	text: string,
	keywords: readonly CompiledHighlightKeyword[] | null | undefined,
	caseSensitive: boolean,
): TextHighlightRange[] {
	if (text === '' || !keywords || keywords.length === 0) return [];

	const rawRanges: [number, number][] = [];

	if (caseSensitive) {
		for (let i = 0; i < keywords.length; i++) {
			const needle = keywords[i]!.needle;
			if (needle === '') continue;
			const state = { hasActive: false, curStart: 0, curEnd: 0 };
			let pos = 0;
			while (pos <= text.length - needle.length) {
				const idx = text.indexOf(needle, pos);
				if (idx === -1) break;
				const matchEnd = idx + needle.length;
				if (!isInsideSurrogatePair(text, idx) && !isInsideSurrogatePair(text, matchEnd)) {
					pushCoalescedRange(rawRanges, idx, matchEnd, state);
				}
				pos = idx + 1;
			}
			flushCoalescedRange(rawRanges, state);
		}
	} else {
		const lower = text.toLowerCase();
		if (lower.length === text.length) {
			for (let i = 0; i < keywords.length; i++) {
				const needle = keywords[i]!.needle;
				if (needle === '') continue;
				const state = { hasActive: false, curStart: 0, curEnd: 0 };
				let pos = 0;
				while (pos <= lower.length - needle.length) {
					const idx = lower.indexOf(needle, pos);
					if (idx === -1) break;
					const matchEnd = idx + needle.length;
					if (!isInsideSurrogatePair(text, idx) && !isInsideSurrogatePair(text, matchEnd)) {
						pushCoalescedRange(rawRanges, idx, matchEnd, state);
					}
					pos = idx + 1;
				}
				flushCoalescedRange(rawRanges, state);
			}
		} else {
			const { lowerToOrigStart, lowerToOrigEnd } = buildLowerOffsetMaps(text, lower.length);
			for (let i = 0; i < keywords.length; i++) {
				const needle = keywords[i]!.needle;
				if (needle === '') continue;
				const state = { hasActive: false, curStart: 0, curEnd: 0 };
				let pos = 0;
				while (pos <= lower.length - needle.length) {
					const idx = lower.indexOf(needle, pos);
					if (idx === -1) break;
					const lowEnd = idx + needle.length;
					const origStart = lowerToOrigStart[idx]!;
					const origEnd = lowerToOrigEnd[lowEnd]!;
					if (origEnd > origStart && !isInsideSurrogatePair(text, origStart) && !isInsideSurrogatePair(text, origEnd)) {
						pushCoalescedRange(rawRanges, origStart, origEnd, state);
					}
					pos = idx + 1;
				}
				flushCoalescedRange(rawRanges, state);
			}
		}
	}

	if (rawRanges.length <= 1) {
		return rawRanges;
	}

	rawRanges.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
	const merged: TextHighlightRange[] = [];
	let curStart = rawRanges[0]![0];
	let curEnd = rawRanges[0]![1];
	for (let i = 1; i < rawRanges.length; i++) {
		const nextStart = rawRanges[i]![0];
		const nextEnd = rawRanges[i]![1];
		if (nextStart <= curEnd) {
			if (nextEnd > curEnd) curEnd = nextEnd;
		} else {
			merged.push([curStart, curEnd]);
			curStart = nextStart;
			curEnd = nextEnd;
		}
	}
	merged.push([curStart, curEnd]);
	return merged;
}

export function sliceTextByHighlightRanges(
	text: string,
	keywords: readonly CompiledHighlightKeyword[] | null | undefined,
	caseSensitive: boolean,
): TextHighlightSegment[] | null {
	const ranges = findMergedHighlightRanges(text, keywords, caseSensitive);
	if (ranges.length === 0) return null;

	const segments: TextHighlightSegment[] = [];
	let cursor = 0;
	for (let i = 0; i < ranges.length; i++) {
		const [start, end] = ranges[i]!;
		if (start > cursor) {
			segments.push({ text: text.slice(cursor, start), highlighted: false });
		}
		segments.push({ text: text.slice(start, end), highlighted: true });
		cursor = end;
	}
	if (cursor < text.length) {
		segments.push({ text: text.slice(cursor), highlighted: false });
	}
	return segments;
}

export function hasHighlightMatch(
	text: string,
	keywords: readonly CompiledHighlightKeyword[] | null | undefined,
	caseSensitive: boolean,
): boolean {
	return findMergedHighlightRanges(text, keywords, caseSensitive).length > 0;
}
