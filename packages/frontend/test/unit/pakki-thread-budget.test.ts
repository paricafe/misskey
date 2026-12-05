/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import type * as Misskey from 'misskey-js';
import type { PakkiThreadNode } from '@/utility/timeline-thread.js';
import {
	compactPakkiThreadTree,
	DEFAULT_MAX_BRANCH_DEPTH,
	DEFAULT_MAX_SERIAL_CHAIN_NODES,
	DEFAULT_MAX_VISIBLE_SIBLING_BRANCHES,
} from '@/utility/pakki-thread-budget.js';
import type { PakkiThreadDisplayNode } from '@/utility/pakki-thread-budget.js';

function makeNote(
	id: string,
	createdAtMs: number,
	userId = 'u-root',
	overrides: Partial<Misskey.entities.Note> = {},
): Misskey.entities.Note {
	return {
		id,
		createdAt: new Date(createdAtMs).toISOString(),
		userId,
		user: { id: userId, username: `user_${userId}`, host: null } as never,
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

function makeNode(
	note: Misskey.entities.Note,
	children: PakkiThreadNode[] = [],
	overrides: Partial<Omit<PakkiThreadNode, 'note' | 'children'>> = {},
): PakkiThreadNode {
	return {
		note,
		isPageReply: overrides.isPageReply ?? true,
		hasCollapsedGapAbove: overrides.hasCollapsedGapAbove ?? false,
		gapFetchNoteId: overrides.gapFetchNoteId ?? null,
		gapUpperBoundId: overrides.gapUpperBoundId ?? null,
		children,
	};
}

function collectMaxVisibleBranchDepth(node: PakkiThreadDisplayNode, depth = 0): number {
	let maxDepth = depth;
	if (node.children.length > 1 || node.collapsedSiblings.length > 0) {
		for (const child of [...node.children, ...node.collapsedSiblings]) {
			maxDepth = Math.max(maxDepth, collectMaxVisibleBranchDepth(child, depth + 1));
		}
	} else if (node.children.length === 1) {
		maxDepth = Math.max(maxDepth, collectMaxVisibleBranchDepth(node.children[0], depth));
	}
	return maxDepth;
}

describe('compactPakkiThreadTree', () => {
	const t0 = Date.UTC(2026, 6, 1, 12, 0, 0);

	test('exposes Scheme 1 default budgets', () => {
		expect(DEFAULT_MAX_VISIBLE_SIBLING_BRANCHES).toBe(2);
		expect(DEFAULT_MAX_SERIAL_CHAIN_NODES).toBe(3);
		expect(DEFAULT_MAX_BRANCH_DEPTH).toBe(2);
	});

	test('preserves small trees within serial and sibling budgets unchanged', () => {
		const nodeC1 = makeNode(makeNote('C1', t0 + 30_000, 'u-bob'));
		const nodeC2 = makeNode(makeNote('C2', t0 + 40_000, 'u-carol'));
		const nodeB = makeNode(makeNote('B', t0 + 20_000, 'u-root'), [nodeC1, nodeC2]);
		const root = makeNode(makeNote('A', t0, 'u-root'), [nodeB], { isPageReply: false });

		const compacted = compactPakkiThreadTree(root);
		expect(compacted.note.id).toBe('A');
		expect(compacted.fullThreadNoteCount).toBe(4);
		expect(compacted.children.map((c) => c.note.id)).toEqual(['B']);
		const bDisplay = compacted.children[0];
		expect(bDisplay.inlineCollapsedAbove).toEqual([]);
		expect(bDisplay.children.map((c) => c.note.id)).toEqual(['C1', 'C2']);
		expect(bDisplay.collapsedSiblings).toEqual([]);
		expect(bDisplay.truncatedDescendantCount).toBe(0);
	});

	test('prioritizes root-author self-replies and latest subtree activity while keeping visible siblings oldest-first', () => {
		const bOldest = makeNode(makeNote('b-bob', t0 + 10_000, 'u-bob'));
		const bSelf = makeNode(makeNote('b-self', t0 + 15_000, 'u-root'));
		const bMid = makeNode(makeNote('b-carol', t0 + 20_000, 'u-carol'));
		const bNewest = makeNode(makeNote('b-dave', t0 + 30_000, 'u-dave'));
		const root = makeNode(makeNote('root', t0, 'u-root'), [bOldest, bSelf, bMid, bNewest], {
			isPageReply: false,
		});

		const compacted = compactPakkiThreadTree(root);
		expect(compacted.children.map((c) => c.note.id)).toEqual(['b-self', 'b-dave']);
		expect(compacted.collapsedSiblings.map((c) => c.note.id)).toEqual(['b-carol', 'b-bob']);
	});

	test('ranks an older branch above newer leaf siblings when it has a newer descendant reply', () => {
		const oldBranchChild = makeNode(makeNote('r-old-leaf', t0 + 50_000, 'u-eve'));
		const oldBranch = makeNode(makeNote('r-old', t0 + 10_000, 'u-bob'), [oldBranchChild]);
		const midBranch = makeNode(makeNote('r-mid', t0 + 25_000, 'u-carol'));
		const newBranch = makeNode(makeNote('r-new', t0 + 35_000, 'u-dave'));
		const root = makeNode(makeNote('root', t0, 'u-root'), [oldBranch, midBranch, newBranch], {
			isPageReply: false,
		});

		const compacted = compactPakkiThreadTree(root);
		expect(compacted.children.map((c) => c.note.id)).toEqual(['r-old', 'r-new']);
		expect(compacted.collapsedSiblings.map((c) => c.note.id)).toEqual(['r-mid']);
	});

	test('when all siblings are root-author self-replies, keeps the two newest active visible oldest-first', () => {
		const s1 = makeNode(makeNote('self-1', t0 + 10_000, 'u-root'));
		const s2 = makeNode(makeNote('self-2', t0 + 20_000, 'u-root'));
		const s3 = makeNode(makeNote('self-3', t0 + 30_000, 'u-root'));
		const root = makeNode(makeNote('root', t0, 'u-root'), [s1, s2, s3], { isPageReply: false });

		const compacted = compactPakkiThreadTree(root);
		expect(compacted.children.map((c) => c.note.id)).toEqual(['self-2', 'self-3']);
		expect(compacted.collapsedSiblings.map((c) => c.note.id)).toEqual(['self-1']);
	});

	test('folds middle nodes of long gap-free serial chains inline and preserves fork turning points', () => {
		const e = makeNode(makeNote('E', t0 + 40_000, 'u-root'));
		const d = makeNode(makeNote('D', t0 + 30_000, 'u-root'), [e]);
		const c = makeNode(makeNote('C', t0 + 20_000, 'u-root'), [d]);
		const b = makeNode(makeNote('B', t0 + 10_000, 'u-root'), [c]);
		const a = makeNode(makeNote('A', t0, 'u-root'), [b], { isPageReply: false });

		const compactedSerial = compactPakkiThreadTree(a);
		expect(compactedSerial.note.id).toBe('A');
		expect(compactedSerial.inlineCollapsedAbove).toEqual([]);
		expect(compactedSerial.children.map((x) => x.note.id)).toEqual(['E']);
		expect(compactedSerial.children[0].inlineCollapsedAbove.map((n) => n.id)).toEqual(['B', 'C', 'D']);

		const forkL = makeNode(makeNote('F1', t0 + 41_000, 'u-bob'));
		const forkR = makeNode(makeNote('F2', t0 + 42_000, 'u-carol'));
		const dFork = makeNode(makeNote('D', t0 + 30_000, 'u-root'), [forkL, forkR]);
		const cLead = makeNode(makeNote('C', t0 + 20_000, 'u-root'), [dFork]);
		const bLead = makeNode(makeNote('B', t0 + 10_000, 'u-root'), [cLead]);
		const aLead = makeNode(makeNote('A', t0, 'u-root'), [bLead], { isPageReply: false });

		const compactedLead = compactPakkiThreadTree(aLead);
		expect(compactedLead.children.map((x) => x.note.id)).toEqual(['D']);
		const dDisplay = compactedLead.children[0];
		expect(dDisplay.inlineCollapsedAbove.map((n) => n.id)).toEqual(['B', 'C']);
		expect(dDisplay.children.map((x) => x.note.id)).toEqual(['F1', 'F2']);
	});

	test('preserves server-gap boundaries without swallowing server-collapsed gaps into inline folds', () => {
		const e = makeNode(makeNote('E', t0 + 50_000, 'u-root'));
		const d = makeNode(makeNote('D', t0 + 40_000, 'u-root'), [e]);
		const c = makeNode(makeNote('C', t0 + 30_000, 'u-root'), [d]);
		const b = makeNode(makeNote('B', t0 + 20_000, 'u-root'), [c], {
			hasCollapsedGapAbove: true,
			gapFetchNoteId: 'E',
			gapUpperBoundId: 'A',
		});
		const a = makeNode(makeNote('A', t0, 'u-root'), [b], { isPageReply: false });

		const compacted = compactPakkiThreadTree(a);
		expect(compacted.children.map((x) => x.note.id)).toEqual(['B']);
		const bDisplay = compacted.children[0];
		expect(bDisplay.hasCollapsedGapAbove).toBe(true);
		expect(bDisplay.gapFetchNoteId).toBe('E');
		expect(bDisplay.gapUpperBoundId).toBe('A');
		expect(bDisplay.inlineCollapsedAbove).toEqual([]);
		expect(bDisplay.children.map((x) => x.note.id)).toEqual(['E']);
		expect(bDisplay.children[0].inlineCollapsedAbove.map((n) => n.id)).toEqual(['C', 'D']);
	});

	test('truncates 3rd-level forks with descendant count and full thread total', () => {
		const d1Leaf = makeNode(makeNote('d1a', t0 + 60_000, 'u-eve'));
		const d1 = makeNode(makeNote('d1', t0 + 50_000, 'u-dave'), [d1Leaf]);
		const d2 = makeNode(makeNote('d2', t0 + 55_000, 'u-eve'));
		const c1 = makeNode(makeNote('c1', t0 + 40_000, 'u-carol'));
		const c2 = makeNode(makeNote('c2', t0 + 45_000, 'u-carol'), [d1, d2]);
		const b1 = makeNode(makeNote('b1', t0 + 20_000, 'u-bob'));
		const b2 = makeNode(makeNote('b2', t0 + 30_000, 'u-bob'), [c1, c2]);
		const root = makeNode(makeNote('root', t0, 'u-root'), [b1, b2], { isPageReply: false });

		const compacted = compactPakkiThreadTree(root);
		expect(compacted.fullThreadNoteCount).toBe(8);
		expect(collectMaxVisibleBranchDepth(compacted)).toBe(2);
		const b2Display = compacted.children[1];
		expect(b2Display.children.map((c) => c.note.id)).toEqual(['c1', 'c2']);
		const c2Display = b2Display.children[1];
		expect(c2Display.children).toEqual([]);
		expect(c2Display.collapsedSiblings).toEqual([]);
		expect(c2Display.truncatedDescendantCount).toBe(3);
		expect(c2Display.fullThreadNoteCount).toBe(8);
	});

	test('allows serial continuation at depth 2 and truncates only at a subsequent fork', () => {
		const e1 = makeNode(makeNote('e1', t0 + 80_000, 'u-eve'));
		const e2 = makeNode(makeNote('e2', t0 + 85_000, 'u-frank'));
		const d3 = makeNode(makeNote('d3', t0 + 70_000, 'u-dave'), [e1, e2]);
		const d2 = makeNode(makeNote('d2', t0 + 60_000, 'u-dave'), [d3]);
		const d1 = makeNode(makeNote('d1', t0 + 50_000, 'u-dave'), [d2]);
		const c1 = makeNode(makeNote('c1', t0 + 40_000, 'u-carol'), [d1]);
		const c2 = makeNode(makeNote('c2', t0 + 45_000, 'u-carol'));
		const b1 = makeNode(makeNote('b1', t0 + 20_000, 'u-bob'));
		const b2 = makeNode(makeNote('b2', t0 + 30_000, 'u-bob'), [c1, c2]);
		const root = makeNode(makeNote('root', t0, 'u-root'), [b1, b2], { isPageReply: false });

		const compacted = compactPakkiThreadTree(root);
		expect(collectMaxVisibleBranchDepth(compacted)).toBe(2);
		const c1Display = compacted.children[1].children[0];
		expect(c1Display.note.id).toBe('c1');
		expect(c1Display.children.map((x) => x.note.id)).toEqual(['d3']);
		const d3Display = c1Display.children[0];
		expect(d3Display.inlineCollapsedAbove.map((n) => n.id)).toEqual(['d1', 'd2']);
		expect(d3Display.children).toEqual([]);
		expect(d3Display.truncatedDescendantCount).toBe(2);
		expect(d3Display.fullThreadNoteCount).toBe(10);
	});
});
