/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import type * as Misskey from 'misskey-js';
import {
	SAME_PAGE_MAX_INDEX_DISTANCE,
	SAME_PAGE_MAX_TIME_GAP_MS,
	deduplicateTimelineReplyParents,
} from '@/utility/timeline-thread.js';

function makeNote(
	id: string,
	createdAtMs: number,
	overrides: Partial<Misskey.entities.Note> = {},
): Misskey.entities.Note {
	return {
		id,
		createdAt: new Date(createdAtMs).toISOString(),
		userId: 'u1',
		user: { id: 'u1', username: 'alice', host: null } as never,
		text: `note ${id}`,
		cw: null,
		visibility: 'public',
		localOnly: false,
		reactionAcceptance: null,
		renoteCount: 0,
		repliesCount: 0,
		reactionCount: 0,
		reactions: {},
		reactionEmojis: {},
		fileIds: [],
		files: [],
		replyId: null,
		renoteId: null,
		...overrides,
	} as unknown as Misskey.entities.Note;
}

describe('deduplicateTimelineReplyParents', () => {
	const now = Date.UTC(2026, 5, 1, 12, 0, 0);

	test('hides same-page immediate parent promoted into reply card within index and 24h bounds', () => {
		const parent = makeNote('parent', now - 60_000);
		const filler = makeNote('filler', now - 30_000);
		const child = makeNote('child', now, { replyId: parent.id, reply: parent });

		const result = deduplicateTimelineReplyParents([child, filler, parent]);
		expect(result.map((n) => n.id)).toEqual(['child', 'filler']);
	});

	test('keeps parent visible when gap exceeds 24 hours so old posts stay in place', () => {
		const oldParent = makeNote('old-parent', now - SAME_PAGE_MAX_TIME_GAP_MS - 1_000);
		const child = makeNote('child', now, { replyId: oldParent.id, reply: oldParent });

		const result = deduplicateTimelineReplyParents([child, oldParent]);
		expect(result.map((n) => n.id)).toEqual(['child', 'old-parent']);
	});

	test('keeps parent visible when separated by more than SAME_PAGE_MAX_INDEX_DISTANCE posts', () => {
		const farParent = makeNote('far-parent', now - 60_000);
		const fillers = Array.from({ length: SAME_PAGE_MAX_INDEX_DISTANCE }, (_, idx) => (
			makeNote(`filler-${idx}`, now - (idx + 1) * 1_000)
		));
		const child = makeNote('child', now, { replyId: farParent.id, reply: farParent });

		const result = deduplicateTimelineReplyParents([child, ...fillers, farParent]);
		expect(result.some((n) => n.id === 'far-parent')).toBe(true);
	});

	test('does not hide parent if reply object is missing or if wrapper is a pure renote', () => {
		const parent = makeNote('parent', now - 10_000);
		const unhydratedChild = makeNote('child', now, { replyId: parent.id, reply: null });
		const renoteOfParent = makeNote('rn-1', now - 5_000, {
			renoteId: parent.id,
			renote: parent,
			text: null,
		});

		const res1 = deduplicateTimelineReplyParents([unhydratedChild, parent]);
		expect(res1.map((n) => n.id)).toEqual(['child', 'parent']);

		const hydratedChild = makeNote('child-hydrated', now, { replyId: parent.id, reply: parent });
		const res2 = deduplicateTimelineReplyParents([hydratedChild, renoteOfParent, parent]);
		expect(res2.map((n) => n.id)).toEqual(['child-hydrated', 'rn-1']);
	});

	test('hides immediate parent B in [C, B, A] chain while keeping A visible when B is hidden', () => {
		const rootA = makeNote('A', now - 120_000);
		const midB = makeNote('B', now - 60_000, { replyId: 'A', reply: rootA });
		const childC = makeNote('C', now, { replyId: 'B', reply: midB, threadRoot: rootA });

		const result = deduplicateTimelineReplyParents([childC, midB, rootA]);
		expect(result.map((n) => n.id)).toEqual(['C', 'A']);
	});
});
