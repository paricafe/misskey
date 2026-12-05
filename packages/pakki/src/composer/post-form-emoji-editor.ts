/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type EditorToken =
	| {
		type: 'text';
		value: string;
		start: number;
		end: number;
	}
	| {
		type: 'emoji';
		name: string;
		raw: string;
		start: number;
		end: number;
	};

export type EditorSelectionRange = {
	start: number;
	end: number;
};

export type EditorHistorySnapshot = {
	text: string;
	start: number;
	end: number;
};

const URL_REGEX = /^https?:\/\/[a-zA-Z0-9._~:/?#[\]@!$&'()*+,;=%-]+/;

function isAsciiAlphaNum(code: number): boolean {
	return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isEmojiNameChar(code: number): boolean {
	return isAsciiAlphaNum(code) || code === 95 || code === 43 || code === 45;
}

function findExcludedEnd(text: string, index: number): number {
	const ch = text[index];

	if (ch === '`' && (index === 0 || text[index - 1] === '\n') && text.startsWith('```', index)) {
		const headerEnd = text.indexOf('\n', index + 3);
		if (headerEnd !== -1) {
			let lineStart = headerEnd + 1;
			while (lineStart <= text.length) {
				const lineEnd = text.indexOf('\n', lineStart);
				const effectiveEnd = lineEnd === -1 ? text.length : lineEnd;
				if (text.slice(lineStart, effectiveEnd) === '```') {
					return effectiveEnd;
				}
				if (lineEnd === -1) break;
				lineStart = lineEnd + 1;
			}
		}
	}

	if (ch === '`') {
		const closeIdx = text.indexOf('`', index + 1);
		if (closeIdx > index + 1) {
			const nlIdx = text.indexOf('\n', index + 1);
			if (nlIdx === -1 || nlIdx > closeIdx) {
				return closeIdx + 1;
			}
		}
	}

	if (ch === '<' && text.startsWith('<plain>', index)) {
		const closeIdx = text.indexOf('</plain>', index + 7);
		if (closeIdx !== -1) {
			return closeIdx + 8;
		}
	}

	if (ch === '\\') {
		if (text.startsWith('\\[', index)) {
			const closeIdx = text.indexOf('\\]', index + 2);
			if (closeIdx > index + 2) {
				return closeIdx + 2;
			}
		} else if (text.startsWith('\\(', index)) {
			const closeIdx = text.indexOf('\\)', index + 2);
			if (closeIdx > index + 2) {
				const nlIdx = text.indexOf('\n', index + 2);
				if (nlIdx === -1 || nlIdx > closeIdx) {
					return closeIdx + 2;
				}
			}
		}
	}

	if (ch === 'h' && (text.startsWith('https://', index) || text.startsWith('http://', index))) {
		const match = URL_REGEX.exec(text.slice(index));
		if (match && match[0].length > 8) {
			return index + match[0].length;
		}
	}

	return -1;
}

export function tokenizePostFormText(text: string, hasEmoji: (name: string) => boolean): EditorToken[] {
	const tokens: EditorToken[] = [];
	let textStart = 0;
	let i = 0;

	const pushText = (end: number) => {
		if (end <= textStart) return;
		const value = text.slice(textStart, end);
		const prev = tokens.at(-1);
		if (prev && prev.type === 'text') {
			prev.value += value;
			prev.end = end;
		} else {
			tokens.push({ type: 'text', value, start: textStart, end });
		}
	};

	while (i < text.length) {
		const excludedEnd = findExcludedEnd(text, i);
		if (excludedEnd > i) {
			i = excludedEnd;
			continue;
		}

		if (text[i] === ':') {
			let j = i + 1;
			while (j < text.length && isEmojiNameChar(text.charCodeAt(j))) {
				j++;
			}
			if (j > i + 1 && j < text.length && text[j] === ':') {
				const name = text.slice(i + 1, j);
				const nextCode = j + 1 < text.length ? text.charCodeAt(j + 1) : -1;
				if (!isAsciiAlphaNum(nextCode) && hasEmoji(name)) {
					pushText(i);
					tokens.push({
						type: 'emoji',
						name,
						raw: text.slice(i, j + 1),
						start: i,
						end: j + 1,
					});
					i = j + 1;
					textStart = i;
					continue;
				}
				i = j;
				continue;
			}
		}

		i++;
	}

	pushText(text.length);
	return tokens;
}

type ExpectedDomNode =
	| { kind: 'text'; value: string }
	| { kind: 'br'; sentinel: boolean }
	| { kind: 'img'; raw: string; src: string };

function buildExpectedDomNodes(
	tokens: EditorToken[],
	resolveEmojiUrl: (name: string) => string | null,
): ExpectedDomNode[] {
	const expected: ExpectedDomNode[] = [];

	const pushTextChunk = (chunk: string) => {
		if (chunk.length === 0) return;
		const prev = expected.at(-1);
		if (prev && prev.kind === 'text') {
			prev.value += chunk;
		} else {
			expected.push({ kind: 'text', value: chunk });
		}
	};

	for (const token of tokens) {
		if (token.type === 'emoji') {
			const url = resolveEmojiUrl(token.name);
			if (url) {
				expected.push({ kind: 'img', raw: token.raw, src: url });
			} else {
				pushTextChunk(token.raw);
			}
		} else {
			const lines = token.value.replace(/\r\n?/g, '\n').split('\n');
			for (let idx = 0; idx < lines.length; idx++) {
				if (idx > 0) {
					expected.push({ kind: 'br', sentinel: false });
				}
				pushTextChunk(lines[idx]);
			}
		}
	}

	const last = expected.at(-1);
	if (last && last.kind === 'br' && !last.sentinel) {
		expected.push({ kind: 'br', sentinel: true });
	}

	return expected;
}

export function domMatchesTokens(
	root: HTMLElement,
	tokens: EditorToken[],
	resolveEmojiUrl: (name: string) => string | null,
): boolean {
	const expected = buildExpectedDomNodes(tokens, resolveEmojiUrl);
	const actual = root.childNodes;
	if (actual.length !== expected.length) return false;

	for (let i = 0; i < expected.length; i++) {
		const exp = expected[i];
		const node = actual[i];
		if (exp.kind === 'text') {
			if (node.nodeType !== Node.TEXT_NODE || (node as Text).data !== exp.value) return false;
		} else if (exp.kind === 'br') {
			if (node.nodeType !== Node.ELEMENT_NODE) return false;
			const el = node as HTMLElement;
			if (el.tagName !== 'BR') return false;
			if ((el.dataset.sentinel === 'true') !== exp.sentinel) return false;
		} else {
			if (node.nodeType !== Node.ELEMENT_NODE) return false;
			const el = node as HTMLElement;
			if (el.tagName !== 'IMG') return false;
			if (el.dataset.emoji !== exp.raw) return false;
			if (el.getAttribute('src') !== exp.src) return false;
		}
	}

	return true;
}

export function buildEditorFragment(
	doc: Document,
	tokens: EditorToken[],
	resolveEmojiUrl: (name: string) => string | null,
	onImageError?: (name: string, url: string) => void,
): DocumentFragment {
	const fragment = doc.createDocumentFragment();
	const expected = buildExpectedDomNodes(tokens, resolveEmojiUrl);

	for (const item of expected) {
		if (item.kind === 'text') {
			fragment.appendChild(doc.createTextNode(item.value));
		} else if (item.kind === 'br') {
			const br = doc.createElement('br');
			if (item.sentinel) {
				br.dataset.sentinel = 'true';
			}
			fragment.appendChild(br);
		} else {
			const img = doc.createElement('img');
			img.src = item.src;
			img.alt = item.raw;
			img.title = item.raw;
			img.dataset.emoji = item.raw;
			img.decoding = 'async';
			img.draggable = false;
			if (onImageError) {
				const emojiName = item.raw.slice(1, -1);
				const imageUrl = item.src;
				img.addEventListener('error', () => onImageError(emojiName, imageUrl), { once: true });
			}
			fragment.appendChild(img);
		}
	}

	return fragment;
}

function isBlockElement(tagName: string): boolean {
	return tagName === 'DIV' || tagName === 'P' || tagName === 'LI';
}

function isEmptyLineBlock(el: HTMLElement): boolean {
	return el.childNodes.length === 1
		&& el.firstChild?.nodeType === Node.ELEMENT_NODE
		&& (el.firstChild as HTMLElement).tagName === 'BR';
}

function walkEditorDom(
	root: HTMLElement,
	targetNode?: Node,
	targetOffset?: number,
): { text: string; offset: number | null } {
	const chunks: string[] = [];
	let length = 0;
	let foundOffset: number | null = null;

	if (
		root.childNodes.length === 1
		&& root.firstChild?.nodeType === Node.ELEMENT_NODE
		&& (root.firstChild as HTMLElement).tagName === 'BR'
	) {
		if (targetNode === root || targetNode === root.firstChild) {
			foundOffset = 0;
		}
		return { text: '', offset: foundOffset };
	}

	const visitChildren = (container: Node) => {
		const children = container.childNodes;
		for (let i = 0; i < children.length; i++) {
			if (targetNode === container && targetOffset === i && foundOffset === null) {
				foundOffset = length;
			}

			const child = children[i];
			if (child.nodeType === Node.TEXT_NODE) {
				const rawText = (child as Text).data;
				if (targetNode === child && foundOffset === null) {
					const prefix = rawText.slice(0, Math.min(targetOffset ?? 0, rawText.length)).replace(/\r\n?/g, '\n');
					foundOffset = length + prefix.length;
				}
				const normalized = rawText.replace(/\r\n?/g, '\n');
				if (normalized.length > 0) {
					chunks.push(normalized);
					length += normalized.length;
				}
			} else if (child.nodeType === Node.ELEMENT_NODE) {
				const el = child as HTMLElement;
				const tag = el.tagName;
				if (tag === 'IMG') {
					const emoji = el.dataset.emoji;
					if (emoji) {
						if (targetNode === el && foundOffset === null) {
							foundOffset = (targetOffset ?? 0) > 0 ? length + emoji.length : length;
						}
						chunks.push(emoji);
						length += emoji.length;
					}
				} else if (tag === 'BR') {
					if (el.dataset.sentinel === 'true') {
						if (targetNode === el && foundOffset === null) {
							foundOffset = length;
						}
					} else {
						if (targetNode === el && foundOffset === null) {
							foundOffset = (targetOffset ?? 0) > 0 ? length + 1 : length;
						}
						chunks.push('\n');
						length += 1;
					}
				} else if (isBlockElement(tag)) {
					const prev = i > 0 ? children[i - 1] : null;
					const prevWasRealBr = prev != null
						&& prev.nodeType === Node.ELEMENT_NODE
						&& (prev as HTMLElement).tagName === 'BR'
						&& (prev as HTMLElement).dataset.sentinel !== 'true';
					if (i > 0 && !prevWasRealBr) {
						chunks.push('\n');
						length += 1;
					}
					if (isEmptyLineBlock(el)) {
						if ((targetNode === el || targetNode === el.firstChild) && foundOffset === null) {
							foundOffset = length;
						}
					} else {
						visitChildren(el);
					}
				} else {
					visitChildren(el);
				}
			}
		}

		if (targetNode === container && targetOffset === children.length && foundOffset === null) {
			foundOffset = length;
		}
	};

	visitChildren(root);

	return {
		text: chunks.join(''),
		offset: foundOffset,
	};
}

export function serializeEditorDom(root: HTMLElement): string {
	return walkEditorDom(root).text;
}

export function getDomSelectionOffsets(root: HTMLElement, selection: Selection | null): EditorSelectionRange | null {
	if (!selection || selection.rangeCount === 0) return null;
	const range = selection.getRangeAt(0);
	if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) {
		return null;
	}

	const start = walkEditorDom(root, range.startContainer, range.startOffset).offset;
	const end = range.collapsed
		? start
		: walkEditorDom(root, range.endContainer, range.endOffset).offset;

	if (start == null || end == null) return null;
	return start <= end ? { start, end } : { start: end, end: start };
}

export function resolveDomPositionFromOffset(root: HTMLElement, targetOffset: number): { node: Node; offset: number } {
	const clamped = Math.max(0, targetOffset);
	const children = root.childNodes;
	let pos = 0;

	for (let i = 0; i < children.length; i++) {
		const child = children[i];
		if (child.nodeType === Node.TEXT_NODE) {
			const len = (child as Text).data.length;
			if (clamped <= pos + len) {
				return { node: child, offset: clamped - pos };
			}
			pos += len;
		} else if (child.nodeType === Node.ELEMENT_NODE) {
			const el = child as HTMLElement;
			if (el.tagName === 'IMG' && el.dataset.emoji) {
				const len = el.dataset.emoji.length;
				if (clamped <= pos) {
					return { node: root, offset: i };
				}
				if (clamped <= pos + len) {
					return { node: root, offset: i + 1 };
				}
				pos += len;
			} else if (el.tagName === 'BR') {
				if (el.dataset.sentinel === 'true') {
					return { node: root, offset: i };
				}
				if (clamped <= pos) {
					return { node: root, offset: i };
				}
				if (clamped === pos + 1) {
					const next = children[i + 1];
					if (next && next.nodeType === Node.TEXT_NODE) {
						return { node: next, offset: 0 };
					}
					return { node: root, offset: i + 1 };
				}
				pos += 1;
			}
		}
	}

	const last = children[children.length - 1];
	if (last && last.nodeType === Node.ELEMENT_NODE && (last as HTMLElement).tagName === 'BR' && (last as HTMLElement).dataset.sentinel === 'true') {
		return { node: root, offset: children.length - 1 };
	}
	return { node: root, offset: children.length };
}

export function insertTextAtCaret(
	target: HTMLInputElement | HTMLTextAreaElement | { insertText: (text: string) => void },
	text: string,
): string | null {
	if ('insertText' in target) {
		target.insertText(text);
		return null;
	}
	const start = target.selectionStart ?? target.value.length;
	const end = target.selectionEnd ?? start;
	const next = `${target.value.slice(0, start)}${text}${target.value.slice(end)}`;
	target.value = next;
	const caret = start + text.length;
	target.setSelectionRange(caret, caret);
	target.dispatchEvent(new Event('input', { bubbles: true }));
	return next;
}

function classifySingleCodePointEdit(
	prev: EditorHistorySnapshot,
	next: EditorHistorySnapshot,
): 'insert' | 'delete' | null {
	if (prev.start !== prev.end || next.start !== next.end) return null;

	const delta = next.text.length - prev.text.length;
	if (delta > 0 && delta <= 2) {
		if (next.start !== prev.start + delta) return null;
		const inserted = next.text.slice(prev.start, next.start);
		if ([...inserted].length !== 1) return null;
		const expected = prev.text.slice(0, prev.start) + inserted + prev.text.slice(prev.start);
		return expected === next.text ? 'insert' : null;
	}

	if (delta < 0 && delta >= -2) {
		const removedLen = -delta;
		const deleteAt = next.start;
		if (deleteAt !== prev.start - removedLen && deleteAt !== prev.start) return null;
		const deleted = prev.text.slice(deleteAt, deleteAt + removedLen);
		if ([...deleted].length !== 1) return null;
		const expected = prev.text.slice(0, deleteAt) + prev.text.slice(deleteAt + removedLen);
		return expected === next.text ? 'delete' : null;
	}

	return null;
}

export class EditorHistory {
	private entries: EditorHistorySnapshot[] = [];
	private index = -1;
	private lastPushAt = 0;
	private lastEditKind: 'insert' | 'delete' | null = null;
	private readonly maxEntries: number;
	private readonly coalesceMs: number;

	constructor(initial: EditorHistorySnapshot, options?: { maxEntries?: number; coalesceMs?: number }) {
		this.maxEntries = options?.maxEntries ?? 100;
		this.coalesceMs = options?.coalesceMs ?? 400;
		this.entries.push({ ...initial });
		this.index = 0;
	}

	public push(snapshot: EditorHistorySnapshot, options?: { coalesce?: boolean; now?: number }): void {
		const current = this.entries[this.index];
		if (current && current.text === snapshot.text) {
			current.start = snapshot.start;
			current.end = snapshot.end;
			return;
		}

		const editKind = current ? classifySingleCodePointEdit(current, snapshot) : null;

		const now = options?.now ?? Date.now();
		if (
			options?.coalesce
			&& editKind !== null
			&& editKind === this.lastEditKind
			&& this.index > 0
			&& (now - this.lastPushAt) < this.coalesceMs
		) {
			this.entries = this.entries.slice(0, this.index + 1);
			this.entries[this.index] = { ...snapshot };
			this.lastPushAt = now;
			return;
		}

		this.entries = this.entries.slice(0, this.index + 1);
		this.entries.push({ ...snapshot });
		if (this.entries.length > this.maxEntries) {
			this.entries.shift();
		}
		this.index = this.entries.length - 1;
		this.lastPushAt = now;
		this.lastEditKind = options?.coalesce ? editKind : null;
	}

	public undo(): EditorHistorySnapshot | null {
		if (this.index <= 0) return null;
		this.index--;
		this.lastPushAt = 0;
		this.lastEditKind = null;
		return { ...this.entries[this.index] };
	}

	public redo(): EditorHistorySnapshot | null {
		if (this.index >= this.entries.length - 1) return null;
		this.index++;
		this.lastPushAt = 0;
		this.lastEditKind = null;
		return { ...this.entries[this.index] };
	}
}
