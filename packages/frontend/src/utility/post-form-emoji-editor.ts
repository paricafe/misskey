/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { tokenizeInlinePostFormText } from '@@/js/post-form-emoji-editor.js';
import type { EditorInlineToken } from '@@/js/post-form-emoji-editor.js';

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

export type EditorToken = EditorInlineToken;

export function tokenizePostFormText(text: string, hasEmoji: (emojiName: string) => boolean): EditorToken[] {
	return tokenizeInlinePostFormText<never>(text, hasEmoji);
}
