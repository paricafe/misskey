/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { tokenizeInlinePostFormText } from '@@/js/post-form-emoji-editor.js';
import { getEditorMfm } from './post-form-mfm.js';
import type { EditorInlineToken } from '@@/js/post-form-emoji-editor.js';
import type { EditorMfm } from './post-form-mfm.js';

export {
	EditorHistory,
	buildEditorFragment,
	clampEditorSelection,
	consumeClosingEmojiTail,
	domMatchesTokens,
	getDomSelectionOffsets,
	getEditorNodeOffset,
	getEmojiEditOffset,
	isInlineTokenExpanded,
	isOffsetInsideToken,
	resolveDomPositionFromOffset,
	serializeEditorDom,
	syncEditorDom,
} from '@@/js/post-form-emoji-editor.js';

export type {
	EditorEmojiToken,
	EditorHistorySnapshot,
	EditorSelectionRange,
	EditorTextToken,
} from '@@/js/post-form-emoji-editor.js';

export type EditorToken = EditorInlineToken<EditorMfm>;

export function tokenizePostFormText(text: string, hasEmoji: (emojiName: string) => boolean): EditorToken[] {
	return tokenizeInlinePostFormText(text, hasEmoji, getEditorMfm(text));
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
