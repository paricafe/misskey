/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { Packed } from './json-schema.js';

export const getNoteSummary = (note: Packed<'Note'>): string => {
	if (note.deletedAt) return '(❌⛔)';
	if (note.isHidden) return '(⛔)';
	let summary = note.cw != null ? `CW: ${note.cw}` : (note.text ?? '');
	if (note.files?.length) summary += ` (📎${note.files.length})`;
	if (note.poll) summary += ' (📊)';
	if (note.replyId) summary += `\n\nRE: ${note.reply && !note.cw ? getNoteSummary(note.reply) : '...'}`;
	if (note.renoteId) summary += `\n\nRN: ${note.renote && !note.cw ? getNoteSummary(note.renote) : '...'}`;
	return summary.trim();
};
