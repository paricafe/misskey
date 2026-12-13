/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as mfm from 'mfm-js';
import { MFM_TAGS } from '@@/js/const.js';

export type EditorMfm = {
	type: 'mfm';
	raw: string;
	start: number;
	end: number;
};

// mfm-js requires an ASCII separator. Limit corrections to the keyboard commit
// so a later edit cannot change a pasted example or an existing draft.
export function normalizeTypedMfmSpaces(text: string, caret: number, input: string | null): string {
	if (!input || !/[ \u00a0\u3000]/u.test(input) || !/[\u00a0\u3000]/u.test(text)) return text;
	return text.replace(/\$\[([a-z0-9_]+)(?:\.[a-z0-9_.,=-]+)?[\u00a0\u3000]/giu, (raw, tag: string, start: number) => {
		const separator = start + raw.length - 1;
		if (separator < caret - input.length || separator >= caret || !MFM_TAGS.includes(tag)) return raw;
		return raw.slice(0, -1) + ' ';
	});
}

// mfm-js normalizes equivalent spellings and drops duplicate arguments. Walk the
// parsed children against the original delimiters, never serialize over a draft.
function sourceEnd(text: string, start: number, node: mfm.MfmNode): number {
	const match = (value: string) => text.startsWith(value, start) ? start + value.length : -1;
	if (node.type === 'text') return match(node.props.text);
	if (node.type === 'quote') {
		let end = start;
		do {
			end = text.indexOf('\n', end + 1);
			if (end < 0) return text.length;
		} while (text[end + 1] === '>');
		return end;
	}
	if (node.type === 'blockCode') {
		const header = text.indexOf('\n', start);
		return header < 0 ? -1 : match(text.slice(start, header + 1) + node.props.code + '\n```');
	}
	if (node.type === 'plain' || node.type === 'mathBlock') {
		const close = node.type === 'plain' ? '</plain>' : '\\]';
		const end = text.indexOf(close, start);
		return end < 0 ? -1 : end + close.length;
	}
	if (!node.children) return match(mfm.toString(node));

	let open: string;
	let close: string;
	if (node.type === 'fn' && text.startsWith('$[', start)) {
		open = text.slice(start, text.indexOf(' ', start) + 1);
		close = ']';
	} else if (node.type === 'link') {
		open = node.props.silent ? '?[' : '[';
		close = '](' + node.props.url + ')';
	} else if (text[start] === '<') {
		open = text.slice(start, text.indexOf('>', start) + 1);
		close = '</' + open.slice(1);
	} else {
		const size = node.type === 'fn' ? 3 : node.type === 'italic' ? 1 : 2;
		open = close = text.slice(start, start + size);
	}
	let pos = match(open);
	if (!open || pos < 0) return -1;
	if (node.type === 'center' && text[pos] === '\n') pos++;
	for (const child of node.children) {
		pos = sourceEnd(text, pos, child);
		if (pos < 0) return -1;
	}
	if (node.type === 'center' && text[pos] === '\n') pos++;
	if (node.type === 'link' && text.startsWith('](<', pos)) close = '](<' + node.props.url + '>)';
	return text.startsWith(close, pos) ? pos + close.length : -1;
}

export function getMfmEditOffset(raw: string): number {
	if (raw.startsWith('$[')) return raw.length - 1;
	if (raw.startsWith('>')) return raw.startsWith('> ') && raw.length > 2 ? 2 : 1;
	if (raw.startsWith('[') || raw.startsWith('?[')) return raw.lastIndexOf('](');
	const closing = /(?:<\/\w+>|\n```|\*{3}|\*\*|__|~~|\\[\])])$/u.exec(raw);
	return closing?.index ?? raw.length - 1;
}

export function getEditorMfm(text: string): EditorMfm[] {
	if (!/\$\[|[*_`]|~~|<|\]\(|\\[[(]|^>/m.test(text)) return [];
	const ranges: EditorMfm[] = [];
	let offset = 0;
	for (const node of mfm.parse(text)) {
		const breaks = node.type === 'quote' ? 2 : mfm.isMfmBlock(node) ? 1 : 0;
		for (let i = 0; i < breaks && text[offset] === '\n'; i++) offset++;
		const start = offset;
		const end = sourceEnd(text, start, node);
		if (end <= start) break;
		offset = end;
		for (let i = 0; i < breaks && text[offset] === '\n'; i++) offset++;

		switch (node.type) {
			case 'text':
			case 'unicodeEmoji':
			case 'emojiCode':
			case 'url':
			case 'mention':
			case 'hashtag':
			case 'search':
				continue;
			case 'fn':
				if (!MFM_TAGS.includes(node.props.name)) continue;
		}
		ranges.push({ type: 'mfm', start, end, raw: text.slice(start, end) });
	}
	return ranges;
}
