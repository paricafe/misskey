/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';

export const SAME_PAGE_MAX_INDEX_DISTANCE = 15;
export const SAME_PAGE_MAX_TIME_GAP_MS = 24 * 60 * 60 * 1000;

function isPureRenote(note: Misskey.entities.Note): boolean {
	return (
		note.renoteId != null &&
		note.text == null &&
		!note.cw &&
		(note.files?.length ?? 0) === 0 &&
		note.poll == null
	);
}

export function deduplicateTimelineReplyParents<T extends Misskey.entities.Note>(notes: readonly T[]): T[] {
	if (notes.length < 2) return [...notes];

	const indexById = new Map<string, number>();
	for (let i = 0; i < notes.length; i++) {
		if (!isPureRenote(notes[i]) && !indexById.has(notes[i].id)) {
			indexById.set(notes[i].id, i);
		}
	}

	const hiddenParentIds = new Set<string>();
	for (let i = 0; i < notes.length; i++) {
		const note = notes[i];
		if (hiddenParentIds.has(note.id) || isPureRenote(note)) continue;
		if (!note.replyId || !note.reply) continue;

		const parentIndex = indexById.get(note.replyId);
		if (parentIndex == null || parentIndex <= i) continue;
		if (parentIndex - i > SAME_PAGE_MAX_INDEX_DISTANCE) continue;

		const childMs = Date.parse(note.createdAt);
		const parentMs = Date.parse(notes[parentIndex].createdAt);
		if (Number.isNaN(childMs) || Number.isNaN(parentMs)) continue;
		if (Math.abs(childMs - parentMs) > SAME_PAGE_MAX_TIME_GAP_MS) continue;

		hiddenParentIds.add(note.replyId);
	}

	if (hiddenParentIds.size === 0) return [...notes];
	return notes.filter((note) => isPureRenote(note) || !hiddenParentIds.has(note.id));
}
