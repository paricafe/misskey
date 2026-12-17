/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

const twemojiSvgBase = '/twemoji';
const fluentEmojiPngBase = '/fluent-emoji';

const MAX_EMOJI_PATH_CACHE = 4096;
const twemojiPathCache = new Map<string, string>();
const fluentEmojiPathCache = new Map<string, string>();

// Twemoji omits FE0F on eye-in-speech-bubble (1f441-200d-1f5e8.svg) while Fluent Emoji keeps it.
const TWEMOJI_SLUG_OVERRIDES: Record<string, string> = {
	'1f441-fe0f-200d-1f5e8-fe0f': '1f441-200d-1f5e8',
	'1f441-fe0f-200d-1f5e8': '1f441-200d-1f5e8',
	'1f441-200d-1f5e8-fe0f': '1f441-200d-1f5e8',
};

function charToCodeSlug(char: string): string {
	let hasZwj = false;
	for (let i = 0; i < char.length;) {
		const cp = char.codePointAt(i)!;
		if (cp === 0x200d) {
			hasZwj = true;
			break;
		}
		i += cp > 0xffff ? 2 : 1;
	}
	let fileName = '';
	for (let i = 0; i < char.length;) {
		const cp = char.codePointAt(i)!;
		i += cp > 0xffff ? 2 : 1;
		if (!hasZwj && cp === 0xfe0f) continue;
		const hex = cp.toString(16);
		fileName = fileName === '' ? hex : `${fileName}-${hex}`;
	}
	return fileName;
}

export function char2twemojiFilePath(char: string): string {
	const cached = twemojiPathCache.get(char);
	if (cached !== undefined) return cached;
	const slug = charToCodeSlug(char);
	const result = `${twemojiSvgBase}/${TWEMOJI_SLUG_OVERRIDES[slug] ?? slug}.svg`;
	if (twemojiPathCache.size >= MAX_EMOJI_PATH_CACHE) twemojiPathCache.clear();
	twemojiPathCache.set(char, result);
	return result;
}

export function char2fluentEmojiFilePath(char: string): string {
	const cached = fluentEmojiPathCache.get(char);
	if (cached !== undefined) return cached;
	const firstCp = char.codePointAt(0);
	const result = firstCp != null && ((firstCp >= 0x1f100 && firstCp <= 0x1f1ff) || firstCp.toString(16).startsWith('1f1'))
		? char2twemojiFilePath(char)
		: `${fluentEmojiPngBase}/${charToCodeSlug(char)}.png`;
	if (fluentEmojiPathCache.size >= MAX_EMOJI_PATH_CACHE) fluentEmojiPathCache.clear();
	fluentEmojiPathCache.set(char, result);
	return result;
}
