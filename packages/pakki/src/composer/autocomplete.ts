/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { emojilist, getEmojiName } from '@@/js/emojilist.js';
import { MFM_PARAMS, MFM_TAGS } from '@@/js/const.js';
import { pakkiI18n } from '../core/runtime.js';
import { pakkiStorage } from '../core/storage.js';
import { searchPakkiEmojis } from '../emoji/emoji-catalog.js';
import type * as Misskey from 'misskey-js';

export type PakkiSuggestionType = 'user' | 'hashtag' | 'emoji' | 'mfmTag' | 'mfmParam';

export type PakkiAutocompleteCompleteInfo = {
	user: {
		payload: Misskey.entities.User;
		query: string | null;
	};
	hashtag: {
		payload: string;
		query: string;
	};
	emoji: {
		payload: string;
		query: string;
	};
	emojiComplete: {
		payload: string;
		query: string;
	};
	mfmTag: {
		payload: string;
		query: string;
	};
	mfmParam: {
		payload: string;
		query: {
			tag: string;
			params: string[];
		};
	};
};

export type PakkiAutocompleteMode = keyof PakkiAutocompleteCompleteInfo;

export type PakkiAutocompleteMatch =
	| { type: 'user'; query: string | null }
	| { type: 'hashtag'; query: string }
	| { type: 'emoji'; query: string }
	| { type: 'emojiComplete'; query: string }
	| { type: 'mfmTag'; query: string }
	| { type: 'mfmParam'; query: { tag: string; params: string[] } };

export type PakkiEditableAutocompleteTarget = {
	readonly element: HTMLElement;
	readonly value: string;
	readonly selectionStart: number | null;
	focus: () => void;
	setSelectionRange: (start: number, end: number) => void;
	getCaretClientRect?: () => { x: number; y: number } | null;
};

export type PakkiAutocompleteTarget =
	| HTMLInputElement
	| HTMLTextAreaElement
	| PakkiEditableAutocompleteTarget;

export type PakkiAutocompleteEmojiDef = {
	emoji: string;
	name: string;
	aliasOf?: string;
	isCustomEmoji?: boolean;
};

export type PakkiAutocompleteCompletionResult<T extends PakkiAutocompleteMode = PakkiAutocompleteMode> = {
	type: T;
	value: PakkiAutocompleteCompleteInfo[T]['payload'];
};

export type PakkiAutocompleteRuntimeHooks = {
	emojiAutoSpacing?: boolean;
	recentUsers?: readonly Misskey.entities.User[];
	pinnedUsers?: readonly Misskey.entities.User[];
	searchUsers?: (username: string, host?: string) => Promise<Misskey.entities.User[]>;
	searchHashtags?: (query: string) => Promise<string[]>;
	selectUser?: () => Promise<Misskey.entities.UserLite | null>;
	onTextChange?: (nextText: string) => void;
};

const MIRROR_STYLE_PROPS = [
	'direction',
	'boxSizing',
	'width',
	'height',
	'overflowX',
	'overflowY',
	'borderTopWidth',
	'borderRightWidth',
	'borderBottomWidth',
	'borderLeftWidth',
	'borderStyle',
	'paddingTop',
	'paddingRight',
	'paddingBottom',
	'paddingLeft',
	'fontStyle',
	'fontVariant',
	'fontWeight',
	'fontStretch',
	'fontSize',
	'fontSizeAdjust',
	'lineHeight',
	'fontFamily',
	'textAlign',
	'textTransform',
	'textIndent',
	'textDecoration',
	'letterSpacing',
	'wordSpacing',
	'tabSize',
	'MozTabSize',
] as const;

export function toAsciiHost(host: string): string {
	const trimmed = host.trim();
	if (!trimmed) return trimmed;
	try {
		const parsed = new URL(`http://${trimmed}`);
		return parsed.port ? `${parsed.hostname}:${parsed.port}` : parsed.hostname;
	} catch {
		return trimmed;
	}
}

export function getTextareaCaretCoordinates(
	element: HTMLTextAreaElement | HTMLInputElement,
	position: number,
): { top: number; left: number; height: number } {
	if (typeof window === 'undefined' || !window.document?.body) {
		return { top: 0, left: 0, height: 0 };
	}

	const isInput = element.nodeName === 'INPUT';
	const div = window.document.createElement('div');
	div.id = 'input-textarea-caret-position-mirror-div';
	window.document.body.appendChild(div);

	try {
		const style = div.style;
		const computed = window.getComputedStyle(element);

		style.whiteSpace = isInput ? 'nowrap' : 'pre-wrap';
		if (!isInput) {
			style.wordWrap = 'break-word';
		}
		style.position = 'absolute';
		style.visibility = 'hidden';

		const computedRecord = computed as unknown as Record<string, string>;
		const styleRecord = style as unknown as Record<string, string>;
		for (const prop of MIRROR_STYLE_PROPS) {
			if (isInput && prop === 'lineHeight') {
				if (computed.boxSizing === 'border-box') {
					const height = Number.parseInt(computed.height, 10);
					const outerHeight =
						(Number.parseInt(computed.paddingTop, 10) || 0)
						+ (Number.parseInt(computed.paddingBottom, 10) || 0)
						+ (Number.parseInt(computed.borderTopWidth, 10) || 0)
						+ (Number.parseInt(computed.borderBottomWidth, 10) || 0);
					const targetHeight = outerHeight + (Number.parseInt(computed.lineHeight, 10) || 0);
					if (height > targetHeight) {
						style.lineHeight = `${height - outerHeight}px`;
					} else if (height === targetHeight) {
						style.lineHeight = computed.lineHeight;
					} else {
						style.lineHeight = '0';
					}
				} else {
					style.lineHeight = computed.height;
				}
			} else {
				const value = computedRecord[prop];
				if (typeof value === 'string') {
					styleRecord[prop] = value;
				}
			}
		}

		style.overflow = 'hidden';

		const safePos = Math.max(0, Math.min(position, element.value.length));
		div.textContent = element.value.substring(0, safePos);
		if (isInput) {
			div.textContent = div.textContent.replace(/\s/g, '\u00a0');
		}

		const span = window.document.createElement('span');
		span.textContent = element.value.substring(safePos) || '.';
		div.appendChild(span);

		const borderTop = Number.parseInt(computed.borderTopWidth, 10) || 0;
		const borderLeft = Number.parseInt(computed.borderLeftWidth, 10) || 0;
		const lineHeight = Number.parseInt(computed.lineHeight, 10)
			|| Number.parseInt(computed.fontSize, 10)
			|| 16;

		return {
			top: span.offsetTop + borderTop,
			left: span.offsetLeft + borderLeft,
			height: lineHeight,
		};
	} finally {
		div.remove();
	}
}

export function isNativeAutocompleteInput(
	target: PakkiAutocompleteTarget,
): target is HTMLInputElement | HTMLTextAreaElement {
	return 'tagName' in target;
}

export function parseAutocompleteTrigger(
	fullText: string,
	caretPos: number,
	onlyType: readonly PakkiSuggestionType[] = ['user', 'hashtag', 'emoji', 'mfmTag', 'mfmParam'],
): PakkiAutocompleteMatch | null {
	const text = fullText.substring(0, Math.max(0, caretPos)).split('\n').pop() ?? '';
	const mentionCandidate = text.split(/[^a-zA-Z0-9_@.-]+/).pop() ?? '';

	const mentionIndex = mentionCandidate.lastIndexOf('@');
	const hashtagIndex = text.lastIndexOf('#');
	const emojiIndex = text.lastIndexOf(':');
	const mfmTagIndex = text.lastIndexOf('$');
	const mfmParamIndex = text.lastIndexOf('.');

	const max = Math.max(mentionIndex, hashtagIndex, emojiIndex, mfmTagIndex);
	if (max === -1) {
		return null;
	}

	const afterLastMfmParam = text.split(/\$\[[a-zA-Z]+/).pop();
	const maybeMention = mentionIndex !== -1;
	const isHashtag = hashtagIndex !== -1;
	const isMfmParam = mfmParamIndex !== -1
		&& Boolean(afterLastMfmParam?.includes('.'))
		&& !afterLastMfmParam?.includes(' ');
	const isMfmTag = mfmTagIndex !== -1 && !isMfmParam;
	const isEmoji = emojiIndex !== -1 && (text.split(/:[a-z0-9_+-]+:/).pop() ?? '').includes(':');
	const isEmojiCompleteToUnicode = !isEmoji && emojiIndex === text.length - 1;

	if (maybeMention && onlyType.includes('user')) {
		const mentionIndexAlt = mentionCandidate.lastIndexOf('@', mentionIndex - 1);
		const mentionIndexLeft = (mentionIndexAlt !== -1 && mentionIndexAlt !== mentionIndex - 1)
			? mentionIndexAlt
			: mentionIndex;
		const isMention = mentionIndexLeft === 0 || '_@.-'.includes(mentionCandidate[mentionIndexLeft - 1] ?? '');

		if (isMention) {
			const username = mentionCandidate.substring(mentionIndexLeft + 1);
			if (username !== '' && /^[a-zA-Z0-9_@.-]+$/.test(username)) {
				return { type: 'user', query: username };
			}
			if (username === '') {
				return { type: 'user', query: null };
			}
		}
	}

	if (isHashtag && onlyType.includes('hashtag')) {
		const hashtag = text.substring(hashtagIndex + 1);
		if (!hashtag.includes(' ')) {
			return { type: 'hashtag', query: hashtag };
		}
	}

	if (isEmoji && onlyType.includes('emoji')) {
		const emoji = text.substring(emojiIndex + 1);
		if (!emoji.includes(' ')) {
			return { type: 'emoji', query: emoji };
		}
	}

	if (isEmojiCompleteToUnicode && onlyType.includes('emoji')) {
		const openIdx = text.lastIndexOf(':', text.length - 2);
		if (openIdx !== -1) {
			const emoji = text.substring(openIdx + 1, text.length - 1);
			if (emoji.length > 0 && !emoji.includes(' ')) {
				return { type: 'emojiComplete', query: emoji };
			}
		}
	}

	if (isMfmTag && onlyType.includes('mfmTag')) {
		const mfmTag = text.substring(mfmTagIndex + 1);
		if (!mfmTag.includes(' ')) {
			return { type: 'mfmTag', query: mfmTag.replace('[', '') };
		}
	}

	if (isMfmParam && onlyType.includes('mfmParam')) {
		const mfmParam = text.substring(mfmParamIndex + 1);
		if (!mfmParam.includes(' ')) {
			return {
				type: 'mfmParam',
				query: {
					tag: text.substring(mfmTagIndex + 2, mfmParamIndex),
					params: mfmParam.split(','),
				},
			};
		}
	}

	return null;
}

export function applyAutocompleteCompletion(
	source: string,
	caretPos: number,
	completion: PakkiAutocompleteCompletionResult,
	options?: { emojiAutoSpacing?: boolean },
): { text: string; caret: number } {
	const safeCaret = Math.max(0, Math.min(caretPos, source.length));
	const before = source.substring(0, safeCaret);
	const after = source.substring(safeCaret);

	if (completion.type === 'user') {
		const user = completion.value as Misskey.entities.User;
		const tokenStart = before.search(/[a-zA-Z0-9_@.-]+$/);
		const mentionIndex = before.lastIndexOf('@');
		const mentionIndexAlt = mentionIndex > 0 ? before.lastIndexOf('@', mentionIndex - 1) : -1;
		const atIndex = (
			tokenStart !== -1
			&& mentionIndexAlt >= tokenStart
			&& mentionIndexAlt !== mentionIndex - 1
		)
			? mentionIndexAlt
			: mentionIndex;
		const trimmedBefore = atIndex >= 0 ? before.substring(0, atIndex) : before;
		const acct = user.host == null ? user.username : `${user.username}@${toAsciiHost(user.host)}`;
		const nextText = `${trimmedBefore}@${acct} ${after}`;
		return {
			text: nextText,
			caret: trimmedBefore.length + acct.length + 2,
		};
	}

	if (completion.type === 'hashtag') {
		const tag = completion.value as string;
		const hashIndex = before.lastIndexOf('#');
		const trimmedBefore = hashIndex >= 0 ? before.substring(0, hashIndex) : before;
		const nextText = `${trimmedBefore}#${tag} ${after}`;
		return {
			text: nextText,
			caret: trimmedBefore.length + tag.length + 2,
		};
	}

	if (completion.type === 'emoji') {
		const emoji = completion.value as string;
		const colonIndex = before.lastIndexOf(':');
		const trimmedBefore = colonIndex >= 0 ? before.substring(0, colonIndex) : before;
		const autoSpacing = options?.emojiAutoSpacing ?? true;
		if (autoSpacing) {
			const needSpaceBefore = trimmedBefore.length > 0 && !trimmedBefore.endsWith(' ');
			const needSpaceAfter = !after.startsWith(' ');
			const nextText = `${trimmedBefore}${needSpaceBefore ? ' ' : ''}${emoji}${needSpaceAfter ? ' ' : ''}${after}`;
			const caret = trimmedBefore.length
				+ (needSpaceBefore ? 1 : 0)
				+ emoji.length
				+ (needSpaceAfter ? 1 : 0);
			return { text: nextText, caret };
		}
		return {
			text: `${trimmedBefore}${emoji}${after}`,
			caret: trimmedBefore.length + emoji.length,
		};
	}

	if (completion.type === 'emojiComplete') {
		const emoji = completion.value as string;
		const openColon = before.lastIndexOf(':', before.length - 2);
		const trimmedBefore = openColon >= 0 ? before.substring(0, openColon) : before;
		return {
			text: `${trimmedBefore}${emoji}${after}`,
			caret: trimmedBefore.length + emoji.length,
		};
	}

	if (completion.type === 'mfmTag') {
		const tag = completion.value as string;
		const dollarIndex = before.lastIndexOf('$');
		const trimmedBefore = dollarIndex >= 0 ? before.substring(0, dollarIndex) : before;
		const nextText = `${trimmedBefore}$[${tag} ]${after}`;
		return {
			text: nextText,
			caret: trimmedBefore.length + tag.length + 3,
		};
	}

	if (completion.type === 'mfmParam') {
		const param = completion.value as string;
		const dotIndex = before.lastIndexOf('.');
		const trimmedBefore = dotIndex >= 0 ? before.substring(0, dotIndex) : before;
		const nextText = `${trimmedBefore}.${param}${after}`;
		return {
			text: nextText,
			caret: trimmedBefore.length + param.length + 1,
		};
	}

	return { text: source, caret: safeCaret };
}

export { getPakkiEmojiListVersion } from '../emoji/pakki-emoji-warmup.js';

function computeEmojiMatchTier(name: string, aliasOf: string | undefined, lowerQ: string): number {
	const lowerName = name.toLowerCase();
	if (lowerName === lowerQ) return aliasOf ? 1 : 0;
	if (lowerName.startsWith(lowerQ)) return aliasOf ? 3 : 2;
	if (lowerName.includes(lowerQ)) return 4;
	return 5;
}

export function mapEmojiSearchResultsToAutocompleteDefs(
	query: string,
	customMatches: readonly Misskey.entities.EmojiSimple[],
	unicodeMatches: readonly (typeof emojilist)[number][],
	additionalUnicodeEmojiIndexes?: Record<string, Record<string, string[]>>,
	max = 30,
): PakkiAutocompleteEmojiDef[] {
	const lowerQ = query.toLowerCase();
	const seen = new Set<string>();
	const ranked: Array<{ def: PakkiAutocompleteEmojiDef; tier: number; order: number }> = [];
	let order = 0;

	let customCount = 0;
	for (const custom of customMatches) {
		const key = `:${custom.name}:`;
		if (seen.has(key)) continue;
		seen.add(key);
		let bestTier = computeEmojiMatchTier(custom.name, undefined, lowerQ);
		let matchedAlias: string | undefined;
		if (custom.aliases) {
			for (const alias of custom.aliases) {
				const aliasTier = computeEmojiMatchTier(alias, custom.name, lowerQ);
				if (aliasTier < bestTier) {
					bestTier = aliasTier;
					matchedAlias = alias;
				}
			}
		}
		const name = matchedAlias ?? custom.name;
		const aliasOf = matchedAlias ? custom.name : undefined;
		ranked.push({
			def: {
				emoji: key,
				name,
				aliasOf,
				isCustomEmoji: true,
			},
			tier: bestTier,
			order: order++,
		});
		if (++customCount >= max) break;
	}

	let unicodeCount = 0;
	for (const uni of unicodeMatches) {
		if (uni.category === 'flags') continue;
		if (seen.has(uni.char)) continue;
		seen.add(uni.char);
		let bestTier = computeEmojiMatchTier(uni.name, undefined, lowerQ);
		let matchedKeyword: string | undefined;
		if (additionalUnicodeEmojiIndexes) {
			for (const index of Object.values(additionalUnicodeEmojiIndexes)) {
				const kws = index[uni.char];
				if (!kws) continue;
				for (const kw of kws) {
					const kwTier = computeEmojiMatchTier(kw, uni.name, lowerQ);
					if (kwTier < bestTier) {
						bestTier = kwTier;
						matchedKeyword = kw;
					}
				}
			}
		}
		const name = matchedKeyword ?? uni.name;
		const aliasOf = matchedKeyword ? getEmojiName(uni.char) : undefined;
		ranked.push({
			def: {
				emoji: uni.char,
				name,
				aliasOf,
			},
			tier: bestTier,
			order: order++,
		});
		if (++unicodeCount >= max) break;
	}

	ranked.sort((a, b) => a.tier - b.tier || a.order - b.order);
	return ranked.slice(0, max).map((entry) => entry.def);
}

export function searchAutocompleteEmojis(
	query: string | null,
	opts: {
		customEmojis: readonly Misskey.entities.EmojiSimple[];
		additionalUnicodeEmojiIndexes?: Record<string, Record<string, string[]>>;
		recentlyUsedEmojis?: readonly string[];
		max?: number;
	},
): PakkiAutocompleteEmojiDef[] {
	const max = opts.max ?? 30;
	if (!query || query === '') {
		const recents = opts.recentlyUsedEmojis ?? [];
		const customMap = new Map(opts.customEmojis.map((e) => [`:${e.name}:`, e]));
		const out: PakkiAutocompleteEmojiDef[] = [];
		for (const key of recents) {
			const custom = customMap.get(key);
			if (custom) {
				out.push({ emoji: `:${custom.name}:`, name: custom.name, isCustomEmoji: true });
			} else {
				const uni = emojilist.find((e) => e.char === key && e.category !== 'flags');
				if (uni) {
					out.push({ emoji: uni.char, name: uni.name });
				}
			}
			if (out.length >= max) break;
		}
		return out;
	}

	const lowerQ = query.toLowerCase();
	const result = searchPakkiEmojis(lowerQ, {
		customEmojis: opts.customEmojis,
		additionalUnicodeEmojiIndexes: opts.additionalUnicodeEmojiIndexes,
		max,
	});
	return mapEmojiSearchResultsToAutocompleteDefs(
		lowerQ,
		result.custom,
		result.unicode,
		opts.additionalUnicodeEmojiIndexes,
		max,
	);
}

export function searchAutocompleteExactUnicodeEmojis(
	query: string | null,
	additionalUnicodeEmojiIndexes?: Record<string, Record<string, string[]>>,
	max = 30,
): PakkiAutocompleteEmojiDef[] {
	if (!query) return [];
	const lowerQ = query.toLowerCase();
	const matched = new Map<string, PakkiAutocompleteEmojiDef>();

	for (const uni of emojilist) {
		if (uni.category === 'flags') continue;
		if (uni.name === lowerQ) {
			matched.set(uni.char, { emoji: uni.char, name: uni.name });
			if (matched.size >= max) return Array.from(matched.values());
		}
	}

	if (additionalUnicodeEmojiIndexes) {
		for (const index of Object.values(additionalUnicodeEmojiIndexes)) {
			for (const uni of emojilist) {
				if (uni.category === 'flags' || matched.has(uni.char)) continue;
				const exactKw = index[uni.char]?.find((kw) => kw.toLowerCase() === lowerQ);
				if (exactKw) {
					matched.set(uni.char, {
						emoji: uni.char,
						name: exactKw,
						aliasOf: uni.name,
					});
					if (matched.size >= max) return Array.from(matched.values());
				}
			}
		}
	}

	return Array.from(matched.values());
}

export function getAutocompleteMfmTags(query: string): string[] {
	if (!query) return [...MFM_TAGS];
	return MFM_TAGS.filter((tag) => tag.startsWith(query));
}

export function getAutocompleteMfmParams(query: { tag: string; params: string[] }): string[] {
	const available = MFM_PARAMS[query.tag] ?? [];
	const tail = query.params.at(-1) ?? '';
	if (tail === '') return [...available];
	return available.filter((param) => param.startsWith(tail));
}

export function recordPakkiHashtagHistory(hashtags: readonly string[]): void {
	if (hashtags.length === 0) return;
	const existing = pakkiStorage.getJson<string[]>('hashtags') ?? [];
	const next: string[] = [];
	const seen = new Set<string>();
	for (const tag of [...hashtags, ...existing]) {
		if (typeof tag !== 'string' || !tag || seen.has(tag)) continue;
		seen.add(tag);
		next.push(tag);
	}
	pakkiStorage.setJson('hashtags', next);
}

export { pakkiI18n };
