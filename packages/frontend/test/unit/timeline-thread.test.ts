/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import type * as Misskey from 'misskey-js';
import {
	SAME_PAGE_MAX_INDEX_DISTANCE,
	SAME_PAGE_MAX_TIME_GAP_MS,
	buildTimelineThreadEntries,
} from '@/utility/timeline-thread.js';
import type { PakkiThreadNode } from '@/utility/timeline-thread.js';
import {
	clearThreadConversationCache,
	fetchThreadConversation,
} from '@/utility/thread-conversation-cache.js';

const { misskeyApiMock } = vi.hoisted(() => ({
	misskeyApiMock: vi.fn(),
}));

vi.mock('@/utility/misskey-api.js', () => ({
	misskeyApi: misskeyApiMock,
}));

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

function flattenNodeIds(node: PakkiThreadNode): string[] {
	return [node.note.id, ...node.children.flatMap(flattenNodeIds)];
}

afterEach(() => {
	clearThreadConversationCache();
	misskeyApiMock.mockReset();
});

describe('buildTimelineThreadEntries', () => {
	const now = Date.UTC(2026, 5, 1, 12, 0, 0);

	test('absorbs same-page immediate parent into reply thread within index and 24h bounds', () => {
		const parent = makeNote('parent', now - 60_000);
		const filler = makeNote('filler', now - 30_000);
		const child = makeNote('child', now, { replyId: parent.id, reply: parent });

		const result = buildTimelineThreadEntries([child, filler, parent]);
		expect(result.map((entry) => entry.id)).toEqual(['child', 'filler']);
		expect(result[0].threadTree?.note.id).toBe('parent');
		expect(result[0].threadTree?.isPageReply).toBe(false);
		expect(result[0].threadTree?.children.map((c) => c.note.id)).toEqual(['child']);
		expect(result[0].threadTree?.children[0].isPageReply).toBe(true);
		expect(result[1].threadTree).toBeNull();
	});

	test('keeps standalone parent visible when time gap exceeds 24 hours', () => {
		const oldParent = makeNote('old-parent', now - SAME_PAGE_MAX_TIME_GAP_MS - 1_000);
		const child = makeNote('child', now, { replyId: oldParent.id, reply: oldParent });

		const result = buildTimelineThreadEntries([child, oldParent]);
		expect(result.map((entry) => entry.id)).toEqual(['child', 'old-parent']);
		expect(result[0].threadTree?.note.id).toBe('old-parent');
		expect(result[1].threadTree).toBeNull();
	});

	test('keeps standalone parent visible when separated by more than SAME_PAGE_MAX_INDEX_DISTANCE posts', () => {
		const farParent = makeNote('far-parent', now - 60_000);
		const fillers = Array.from({ length: SAME_PAGE_MAX_INDEX_DISTANCE }, (_, idx) => (
			makeNote(`filler-${idx}`, now - (idx + 1) * 1_000)
		));
		const child = makeNote('child', now, { replyId: farParent.id, reply: farParent });

		const result = buildTimelineThreadEntries([child, ...fillers, farParent]);
		expect(result.some((entry) => entry.id === 'far-parent')).toBe(true);
	});

	test('keeps unhydrated reply unmerged and preserves pure renotes untouched', () => {
		const parent = makeNote('parent', now - 10_000);
		const unhydratedChild = makeNote('child', now, { replyId: parent.id, reply: null });
		const renoteOfParent = makeNote('rn-1', now - 5_000, {
			renoteId: parent.id,
			renote: parent,
			text: null,
		});

		const res1 = buildTimelineThreadEntries([unhydratedChild, parent]);
		expect(res1.map((entry) => entry.id)).toEqual(['child', 'parent']);
		expect(res1[0].threadTree).toBeNull();

		const hydratedChild = makeNote('child-hydrated', now, { replyId: parent.id, reply: parent });
		const res2 = buildTimelineThreadEntries([hydratedChild, renoteOfParent, parent]);
		expect(res2.map((entry) => entry.id)).toEqual(['child-hydrated', 'rn-1']);
		expect(res2[1].threadTree).toBeNull();
	});

	test('merges contiguous [C, B, A] chain so root A appears only once on the page', () => {
		const rootA = makeNote('A', now - 120_000);
		const midB = makeNote('B', now - 60_000, { replyId: 'A', reply: rootA });
		const childC = makeNote('C', now, { replyId: 'B', reply: midB, threadRoot: rootA });

		const result = buildTimelineThreadEntries([childC, midB, rootA]);
		expect(result.map((entry) => entry.id)).toEqual(['C']);
		const tree = result[0].threadTree!;
		expect(tree.note.id).toBe('A');
		expect(tree.children).toHaveLength(1);
		expect(tree.children[0].note.id).toBe('B');
		expect(tree.children[0].hasCollapsedGapAbove).toBe(false);
		expect(tree.children[0].children[0].note.id).toBe('C');
		expect(tree.children[0].children[0].hasCollapsedGapAbove).toBe(false);
	});

	test('merges multi-gap serial chain root ... r1 ... r2 with independent collapsible gaps', async () => {
		const root = makeNote('root', now - 600_000);
		const hiddenA = makeNote('hidden-a', now - 500_000, { replyId: 'root', reply: null });
		const m1 = makeNote('m1', now - 400_000, { replyId: 'hidden-a', reply: null });
		const r1 = makeNote('r1', now - 300_000, { replyId: 'm1', reply: m1, threadRoot: root });
		const hiddenB = makeNote('hidden-b', now - 200_000, { replyId: 'r1', reply: null });
		const m2 = makeNote('m2', now - 100_000, { replyId: 'hidden-b', reply: null });
		const r2 = makeNote('r2', now, { replyId: 'm2', reply: m2, threadRoot: root });

		misskeyApiMock.mockResolvedValueOnce([m2, hiddenB, r1, m1, hiddenA, root]);
		await fetchThreadConversation('r2');

		const result = buildTimelineThreadEntries([r2, r1, root]);
		expect(result.map((entry) => entry.id)).toEqual(['r2']);
		const tree = result[0].threadTree!;
		expect(flattenNodeIds(tree)).toEqual(['root', 'm1', 'r1', 'm2', 'r2']);
		const gap1Node = tree.children[0];
		expect(gap1Node.note.id).toBe('m1');
		expect(gap1Node.hasCollapsedGapAbove).toBe(true);
		expect(gap1Node.gapUpperBoundId).toBe('root');
		expect(gap1Node.gapFetchNoteId).toBe('r1');
		const r1Node = gap1Node.children[0];
		expect(r1Node.note.id).toBe('r1');
		expect(r1Node.isPageReply).toBe(true);
		expect(r1Node.hasCollapsedGapAbove).toBe(false);
		const gap2Node = r1Node.children[0];
		expect(gap2Node.note.id).toBe('m2');
		expect(gap2Node.hasCollapsedGapAbove).toBe(true);
		expect(gap2Node.gapUpperBoundId).toBe('r1');
		expect(gap2Node.gapFetchNoteId).toBe('r2');
		const r2Node = gap2Node.children[0];
		expect(r2Node.note.id).toBe('r2');
		expect(r2Node.isPageReply).toBe(true);
		expect(r2Node.hasCollapsedGapAbove).toBe(false);
	});

	test('merges uncached multi-reply serial chain with leading collapsed gap', () => {
		const root = makeNote('root', now - 400_000);
		const m1 = makeNote('m1', now - 300_000, { replyId: 'hidden-a', reply: null });
		const r1 = makeNote('r1', now - 200_000, { replyId: 'm1', reply: m1, threadRoot: root });
		const m2 = makeNote('m2', now - 100_000, { replyId: 'r1', reply: r1 });
		const r2 = makeNote('r2', now, { replyId: 'm2', reply: m2, threadRoot: root });

		const result = buildTimelineThreadEntries([r2, r1, root]);
		expect(result.map((entry) => entry.id)).toEqual(['r2']);
		const tree = result[0].threadTree!;
		expect(flattenNodeIds(tree)).toEqual(['root', 'm1', 'r1', 'm2', 'r2']);
		const gapNode = tree.children[0];
		expect(gapNode.note.id).toBe('m1');
		expect(gapNode.hasCollapsedGapAbove).toBe(true);
		expect(gapNode.gapUpperBoundId).toBe('root');
		expect(gapNode.gapFetchNoteId).toBe('r1');
		expect(gapNode.children[0].children[0].note.id).toBe('m2');
		expect(gapNode.children[0].children[0].hasCollapsedGapAbove).toBe(false);
	});

	test('merges parallel and nested sub-thread replies under a single root card ordered oldest-first', () => {
		const root = makeNote('root', now - 200_000);
		const r1 = makeNote('r1', now - 120_000, { replyId: 'root', reply: root, threadRoot: root });
		const r2 = makeNote('r2', now - 60_000, { replyId: 'root', reply: root, threadRoot: root });
		const r2a = makeNote('r2a', now, { replyId: 'r2', reply: r2, threadRoot: root });
		const filler = makeNote('filler', now - 30_000);

		const result = buildTimelineThreadEntries([r2a, filler, r2, r1, root]);
		expect(result.map((entry) => entry.id)).toEqual(['r2a', 'filler']);
		const tree = result[0].threadTree!;
		expect(tree.note.id).toBe('root');
		expect(tree.children.map((c) => c.note.id)).toEqual(['r1', 'r2']);
		expect(tree.children[0].isPageReply).toBe(true);
		expect(tree.children[1].isPageReply).toBe(true);
		expect(tree.children[1].children.map((c) => c.note.id)).toEqual(['r2a']);
	});
});
