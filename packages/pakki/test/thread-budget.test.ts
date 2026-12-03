/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { compactPakkiThreadTree } from '../src/core/thread-budget.js';
import type { PakkiThreadNode } from '../src/core/timeline-thread.js';
import type { entities } from 'misskey-js';

function makeNote(id: string, userId: string, createdAt: string): entities.Note {
	return {
		id,
		createdAt,
		text: `Note ${id}`,
		cw: null,
		userId,
		user: {
			id: userId,
			name: userId,
			username: userId,
			host: null,
			avatarUrl: `/avatar/@${userId}`,
			avatarBlurhash: null,
			avatarDecorations: [],
			isBot: false,
			isCat: false,
			emojis: {},
			onlineStatus: 'online',
		},
		replyId: null,
		reply: null,
		renoteId: null,
		renote: null,
		visibility: 'public',
		localOnly: false,
		reactionAcceptance: null,
		renoteCount: 0,
		repliesCount: 0,
		reactionCount: 0,
		reactions: {},
		reactionEmojis: {},
		emojis: {},
		fileIds: [],
		files: [],
		tags: [],
		visibleUserIds: [],
		mentions: [],
	};
}

function node(id: string, userId: string, createdAt: string, children: PakkiThreadNode[] = []): PakkiThreadNode {
	return {
		note: makeNote(id, userId, createdAt),
		isPageReply: true,
		hasCollapsedGapAbove: false,
		gapFetchNoteId: null,
		gapUpperBoundId: null,
		children,
	};
}

describe('pakki thread structural budget compaction', () => {
	test('ranks root-author branches first, collapses excess siblings, and folds long serial chains', () => {
		const deepChain = node('c1', 'bob', '2026-12-01T10:01:00.000Z', [
			node('c2', 'bob', '2026-12-01T10:02:00.000Z', [
				node('c3', 'bob', '2026-12-01T10:03:00.000Z', [
					node('c4', 'bob', '2026-12-01T10:04:00.000Z'),
				]),
			]),
		]);
		const authorBranch = node('a1', 'alice', '2026-12-01T10:00:30.000Z');
		const newerOther = node('d1', 'carol', '2026-12-01T10:05:00.000Z');
		const olderOther = node('e1', 'dave', '2026-12-01T10:00:10.000Z');

		const root = node('root', 'alice', '2026-12-01T10:00:00.000Z', [
			olderOther,
			deepChain,
			authorBranch,
			newerOther,
		]);

		const compacted = compactPakkiThreadTree(root, {
			maxVisibleSiblingBranches: 2,
			maxSerialChainNodes: 2,
			maxBranchDepth: 2,
		});

		expect(compacted.children.map((c) => c.note.id)).toEqual(['a1', 'd1']);
		expect(compacted.collapsedSiblings.map((c) => c.note.id)).toEqual(['c1', 'e1']);

		const compactedLinear = compactPakkiThreadTree(
			node('r', 'alice', '2026-12-01T10:00:00.000Z', [deepChain]),
			{ maxSerialChainNodes: 2, maxBranchDepth: 2 },
		);
		expect(compactedLinear.note.id).toBe('r');
		expect(compactedLinear.children.map((c) => c.note.id)).toEqual(['c4']);
		expect(compactedLinear.children[0].inlineCollapsedAbove.map((n) => n.id)).toEqual(['c1', 'c2', 'c3']);
	});
});
