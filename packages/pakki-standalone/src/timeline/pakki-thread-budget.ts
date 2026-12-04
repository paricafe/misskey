/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';
import type { PakkiThreadNode } from '@/timeline/timeline-thread.js';

export const DEFAULT_MAX_VISIBLE_SIBLING_BRANCHES = 2;
export const DEFAULT_MAX_SERIAL_CHAIN_NODES = 3;
export const DEFAULT_MAX_BRANCH_DEPTH = 2;

export type PakkiThreadBudgetOptions = {
	maxVisibleSiblingBranches?: number;
	maxSerialChainNodes?: number;
	maxBranchDepth?: number;
};

export type PakkiThreadDisplayNode = {
	note: Misskey.entities.Note;
	isPageReply: boolean;
	hasCollapsedGapAbove: boolean;
	gapFetchNoteId: string | null;
	gapUpperBoundId: string | null;
	inlineCollapsedAbove: Misskey.entities.Note[];
	children: PakkiThreadDisplayNode[];
	collapsedSiblings: PakkiThreadDisplayNode[];
	truncatedDescendantCount: number;
	fullThreadNoteCount: number;
};

type TailContinuation = {
	children: PakkiThreadDisplayNode[];
	collapsedSiblings: PakkiThreadDisplayNode[];
	truncatedDescendantCount: number;
};

function parseTimestampMs(createdAt: string): number {
	const ms = Date.parse(createdAt);
	return Number.isFinite(ms) ? ms : 0;
}

function compareNotesOldestFirst(a: Misskey.entities.Note, b: Misskey.entities.Note): number {
	const ta = Date.parse(a.createdAt);
	const tb = Date.parse(b.createdAt);
	if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) {
		return ta - tb;
	}
	return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function collectSubtreeMetrics(
	root: PakkiThreadNode,
): {
	subtreeCounts: Map<PakkiThreadNode, number>;
	latestActivityByNode: Map<PakkiThreadNode, number>;
} {
	const subtreeCounts = new Map<PakkiThreadNode, number>();
	const latestActivityByNode = new Map<PakkiThreadNode, number>();

	const visit = (node: PakkiThreadNode): { count: number; latestMs: number } => {
		let count = 1;
		let latestMs = parseTimestampMs(node.note.createdAt);
		for (const child of node.children) {
			const childMetrics = visit(child);
			count += childMetrics.count;
			if (childMetrics.latestMs > latestMs) {
				latestMs = childMetrics.latestMs;
			}
		}
		subtreeCounts.set(node, count);
		latestActivityByNode.set(node, latestMs);
		return { count, latestMs };
	};

	visit(root);
	return { subtreeCounts, latestActivityByNode };
}

export function compactPakkiThreadTree(
	root: PakkiThreadNode,
	options?: PakkiThreadBudgetOptions,
): PakkiThreadDisplayNode {
	const maxVisibleSiblingBranches = Math.max(
		1,
		options?.maxVisibleSiblingBranches ?? DEFAULT_MAX_VISIBLE_SIBLING_BRANCHES,
	);
	const maxSerialChainNodes = Math.max(
		2,
		options?.maxSerialChainNodes ?? DEFAULT_MAX_SERIAL_CHAIN_NODES,
	);
	const maxBranchDepth = Math.max(
		0,
		options?.maxBranchDepth ?? DEFAULT_MAX_BRANCH_DEPTH,
	);

	const rootAuthorId = root.note.userId;
	const { subtreeCounts, latestActivityByNode } = collectSubtreeMetrics(root);
	const fullThreadNoteCount = subtreeCounts.get(root) ?? 1;

	const compareBranchPriority = (a: PakkiThreadNode, b: PakkiThreadNode): number => {
		const aIsRootAuthor = a.note.userId === rootAuthorId;
		const bIsRootAuthor = b.note.userId === rootAuthorId;
		if (aIsRootAuthor !== bIsRootAuthor) {
			return aIsRootAuthor ? -1 : 1;
		}
		const aLatest = latestActivityByNode.get(a) ?? 0;
		const bLatest = latestActivityByNode.get(b) ?? 0;
		if (bLatest !== aLatest) {
			return bLatest - aLatest;
		}
		return a.note.id > b.note.id ? -1 : a.note.id < b.note.id ? 1 : 0;
	};

	const compactNode = (startNode: PakkiThreadNode, branchDepth: number): PakkiThreadDisplayNode => {
		const run: PakkiThreadNode[] = [startNode];
		let cur = startNode;
		while (cur.children.length === 1 && !cur.children[0].hasCollapsedGapAbove) {
			cur = cur.children[0];
			run.push(cur);
		}

		const compactTailContinuation = (tail: PakkiThreadNode): TailContinuation => {
			if (tail.children.length === 0) {
				return {
					children: [],
					collapsedSiblings: [],
					truncatedDescendantCount: 0,
				};
			}
			if (tail.children.length === 1) {
				return {
					children: [compactNode(tail.children[0], branchDepth)],
					collapsedSiblings: [],
					truncatedDescendantCount: 0,
				};
			}
			if (branchDepth >= maxBranchDepth) {
				const tailSubtreeCount = subtreeCounts.get(tail) ?? 1;
				return {
					children: [],
					collapsedSiblings: [],
					truncatedDescendantCount: Math.max(0, tailSubtreeCount - 1),
				};
			}
			const ranked = [...tail.children].sort(compareBranchPriority);
			const visibleRaw = ranked
				.slice(0, maxVisibleSiblingBranches)
				.sort((a, b) => compareNotesOldestFirst(a.note, b.note));
			const hiddenRaw = ranked.slice(maxVisibleSiblingBranches);
			return {
				children: visibleRaw.map((child) => compactNode(child, branchDepth + 1)),
				collapsedSiblings: hiddenRaw.map((child) => compactNode(child, branchDepth + 1)),
				truncatedDescendantCount: 0,
			};
		};

		const tail = run[run.length - 1];
		const tailContinuation = compactTailContinuation(tail);

		if (run.length > maxSerialChainNodes) {
			const head = run[0];
			const inlineMiddle = run.slice(1, run.length - 1).map((node) => node.note);
			const tailDisplay: PakkiThreadDisplayNode = {
				note: tail.note,
				isPageReply: tail.isPageReply,
				hasCollapsedGapAbove: false,
				gapFetchNoteId: null,
				gapUpperBoundId: null,
				inlineCollapsedAbove: inlineMiddle,
				children: tailContinuation.children,
				collapsedSiblings: tailContinuation.collapsedSiblings,
				truncatedDescendantCount: tailContinuation.truncatedDescendantCount,
				fullThreadNoteCount,
			};
			return {
				note: head.note,
				isPageReply: head.isPageReply,
				hasCollapsedGapAbove: head.hasCollapsedGapAbove,
				gapFetchNoteId: head.gapFetchNoteId,
				gapUpperBoundId: head.gapUpperBoundId,
				inlineCollapsedAbove: [],
				children: [tailDisplay],
				collapsedSiblings: [],
				truncatedDescendantCount: 0,
				fullThreadNoteCount,
			};
		}

		let nextDisplay: PakkiThreadDisplayNode | null = null;
		for (let i = run.length - 1; i >= 0; i--) {
			const src = run[i];
			const isTail = i === run.length - 1;
			nextDisplay = {
				note: src.note,
				isPageReply: src.isPageReply,
				hasCollapsedGapAbove: src.hasCollapsedGapAbove,
				gapFetchNoteId: src.gapFetchNoteId,
				gapUpperBoundId: src.gapUpperBoundId,
				inlineCollapsedAbove: [],
				children: isTail ? tailContinuation.children : [nextDisplay!],
				collapsedSiblings: isTail ? tailContinuation.collapsedSiblings : [],
				truncatedDescendantCount: isTail ? tailContinuation.truncatedDescendantCount : 0,
				fullThreadNoteCount,
			};
		}
		return nextDisplay!;
	};

	return compactNode(root, 0);
}
