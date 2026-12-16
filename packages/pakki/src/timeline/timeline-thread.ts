/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { getPakkiCachedThreadConversation } from './thread-lookup.js';
import type * as Misskey from 'misskey-js';

export const SAME_PAGE_MAX_INDEX_DISTANCE = 15;
export const SAME_PAGE_MAX_TIME_GAP_MS = 24 * 60 * 60 * 1000;

export type PakkiThreadNode = {
	note: Misskey.entities.Note;
	isPageReply: boolean;
	hasCollapsedGapAbove: boolean;
	gapFetchNoteId: string | null;
	gapUpperBoundId: string | null;
	children: PakkiThreadNode[];
};

export type PakkiTimelineEntry<T extends Misskey.entities.Note = Misskey.entities.Note> = {
	id: string;
	note: T;
	threadTree: PakkiThreadNode | null;
};

function isPureRenote(note: Misskey.entities.Note): boolean {
	return (
		note.renoteId != null &&
		note.text == null &&
		!note.cw &&
		(note.files?.length ?? 0) === 0 &&
		note.poll == null
	);
}

function compareNotesOldestFirst(a: Misskey.entities.Note, b: Misskey.entities.Note): number {
	const ta = Date.parse(a.createdAt);
	const tb = Date.parse(b.createdAt);
	if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) {
		return ta - tb;
	}
	return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function isWithinSamePageBounds(
	ancestorIndex: number,
	descendantIndex: number,
	ancestorCreatedAt: string,
	descendantCreatedAt: string,
): boolean {
	if (ancestorIndex <= descendantIndex) return false;
	if (ancestorIndex - descendantIndex > SAME_PAGE_MAX_INDEX_DISTANCE) return false;
	const aMs = Date.parse(ancestorCreatedAt);
	const dMs = Date.parse(descendantCreatedAt);
	if (Number.isNaN(aMs) || Number.isNaN(dMs)) return false;
	return Math.abs(dMs - aMs) <= SAME_PAGE_MAX_TIME_GAP_MS;
}

function registerKnownNote(
	note: Misskey.entities.Note,
	noteById: Map<string, Misskey.entities.Note>,
	parentIdById: Map<string, string>,
	visited: Set<string>,
): void {
	if (!noteById.has(note.id)) {
		noteById.set(note.id, note);
	}
	if (note.replyId && !parentIdById.has(note.id)) {
		parentIdById.set(note.id, note.replyId);
	}
	if (visited.has(note.id)) return;
	visited.add(note.id);

	if (note.reply) {
		registerKnownNote(note.reply, noteById, parentIdById, visited);
	}
	if (note.threadRoot) {
		registerKnownNote(note.threadRoot, noteById, parentIdById, visited);
	}
}

function resolveGroupRootId(
	note: Misskey.entities.Note,
	noteById: Map<string, Misskey.entities.Note>,
	parentIdById: Map<string, string>,
): string | null {
	if (!note.replyId || !note.reply) return null;

	const seen = new Set<string>([note.id]);
	let current: Misskey.entities.Note | undefined = note;
	let topKnownId = note.replyId;
	let discoveredThreadRoot: string | null = note.threadRoot?.id ?? null;

	while (current) {
		if (current.threadRoot?.id) {
			discoveredThreadRoot = current.threadRoot.id;
		}
		const pid = parentIdById.get(current.id) ?? current.replyId ?? null;
		if (!pid) {
			topKnownId = current.id;
			break;
		}
		topKnownId = pid;
		if (seen.has(pid)) break;
		seen.add(pid);
		current = noteById.get(pid);
	}

	return discoveredThreadRoot ?? topKnownId;
}

function collectAncestorIdsForNote(
	noteId: string,
	parentIdById: Map<string, string>,
	rootId: string,
): string[] {
	const chain: string[] = [];
	const seen = new Set<string>([noteId]);
	let curId: string | undefined = parentIdById.get(noteId);
	while (curId && !seen.has(curId)) {
		seen.add(curId);
		chain.push(curId);
		if (curId === rootId) break;
		curId = parentIdById.get(curId);
	}
	return chain;
}

function buildGroupThreadTree(
	groupNotes: readonly Misskey.entities.Note[],
	rootId: string,
	pageReplyIds: ReadonlySet<string>,
	noteById: Map<string, Misskey.entities.Note>,
	parentIdById: Map<string, string>,
	extraIncludedIds?: ReadonlySet<string>,
): PakkiThreadNode[] {
	const includedIds = new Set<string>(extraIncludedIds);
	const rootNote = noteById.get(rootId) ?? null;
	if (rootNote) {
		includedIds.add(rootNote.id);
	}

	for (const item of groupNotes) {
		includedIds.add(item.id);
		if (item.reply) {
			includedIds.add(item.reply.id);
		}
		if (item.threadRoot) {
			includedIds.add(item.threadRoot.id);
		}
	}

	if (rootNote && includedIds.size === 1) {
		return [];
	}

	const nodeMap = new Map<string, PakkiThreadNode>();
	for (const id of includedIds) {
		const n = noteById.get(id);
		if (!n) continue;
		nodeMap.set(id, {
			note: n,
			isPageReply: pageReplyIds.has(id),
			hasCollapsedGapAbove: false,
			gapFetchNoteId: null,
			gapUpperBoundId: null,
			children: [],
		});
	}

	const findNearestIncludedAncestor = (startId: string): { ancestorId: string | null; bridgedDirect: boolean } => {
		const seen = new Set<string>([startId]);
		let curId: string | undefined = parentIdById.get(startId);
		let steps = 0;
		while (curId && !seen.has(curId)) {
			seen.add(curId);
			steps++;
			if (nodeMap.has(curId)) {
				return { ancestorId: curId, bridgedDirect: steps === 1 };
			}
			curId = parentIdById.get(curId);
		}
		if (rootNote && nodeMap.has(rootNote.id) && startId !== rootNote.id) {
			return { ancestorId: rootNote.id, bridgedDirect: false };
		}
		return { ancestorId: null, bridgedDirect: true };
	};

	const findFetchLeafIdForNode = (startId: string): string => {
		if (pageReplyIds.has(startId)) return startId;
		const seen = new Set<string>([startId]);
		const queue: string[] = [startId];
		while (queue.length > 0) {
			const cur = queue.shift()!;
			for (const [cid, pid] of parentIdById.entries()) {
				if (pid !== cur || seen.has(cid)) continue;
				seen.add(cid);
				if (pageReplyIds.has(cid)) return cid;
				if (nodeMap.has(cid)) queue.push(cid);
			}
		}
		return startId;
	};

	const rootCandidates: PakkiThreadNode[] = [];
	for (const [id, node] of nodeMap.entries()) {
		if (rootNote && id === rootNote.id) {
			rootCandidates.push(node);
			continue;
		}
		const { ancestorId, bridgedDirect } = findNearestIncludedAncestor(id);
		if (ancestorId && nodeMap.has(ancestorId)) {
			const parentNode = nodeMap.get(ancestorId)!;
			parentNode.children.push(node);
			if (!bridgedDirect) {
				node.hasCollapsedGapAbove = true;
				node.gapUpperBoundId = ancestorId;
				node.gapFetchNoteId = findFetchLeafIdForNode(id);
			}
		} else {
			rootCandidates.push(node);
			const rawParentId = parentIdById.get(id);
			if (rawParentId) {
				node.hasCollapsedGapAbove = true;
				node.gapUpperBoundId = null;
				node.gapFetchNoteId = findFetchLeafIdForNode(id);
			}
		}
	}

	const reachable = new Set<string>();
	const markReachable = (start: PakkiThreadNode) => {
		const stack = [start];
		while (stack.length > 0) {
			const cur = stack.pop()!;
			if (reachable.has(cur.note.id)) continue;
			reachable.add(cur.note.id);
			for (const child of cur.children) {
				stack.push(child);
			}
		}
	};
	for (const top of rootCandidates) {
		markReachable(top);
	}
	for (const [id, node] of nodeMap.entries()) {
		if (reachable.has(id)) continue;
		rootCandidates.push(node);
		markReachable(node);
	}

	const sortChildren = (node: PakkiThreadNode): void => {
		if (node.children.length > 1) {
			node.children.sort((a, b) => compareNotesOldestFirst(a.note, b.note));
		}
		for (const child of node.children) {
			sortChildren(child);
		}
	};
	rootCandidates.sort((a, b) => compareNotesOldestFirst(a.note, b.note));
	for (const top of rootCandidates) {
		sortChildren(top);
	}

	return rootCandidates;
}

function collectThreadTreeIds(node: PakkiThreadNode, out = new Set<string>()): Set<string> {
	out.add(node.note.id);
	for (const child of node.children) {
		collectThreadTreeIds(child, out);
	}
	return out;
}

function areThreadNodesEqual(a: PakkiThreadNode, b: PakkiThreadNode): boolean {
	if (
		a.note !== b.note
		|| a.isPageReply !== b.isPageReply
		|| a.hasCollapsedGapAbove !== b.hasCollapsedGapAbove
		|| a.gapFetchNoteId !== b.gapFetchNoteId
		|| a.gapUpperBoundId !== b.gapUpperBoundId
		|| a.children.length !== b.children.length
	) {
		return false;
	}
	for (let i = 0; i < a.children.length; i++) {
		if (!areThreadNodesEqual(a.children[i]!, b.children[i]!)) {
			return false;
		}
	}
	return true;
}

function stabilizeTimelineEntries<T extends Misskey.entities.Note>(
	nextEntries: PakkiTimelineEntry<T>[],
	prevEntries?: readonly PakkiTimelineEntry<T>[],
): PakkiTimelineEntry<T>[] {
	if (!prevEntries || prevEntries.length === 0 || nextEntries.length === 0) {
		return nextEntries;
	}
	const prevById = new Map<string, PakkiTimelineEntry<T>>();
	for (const prev of prevEntries) {
		prevById.set(prev.id, prev);
	}
	for (let i = 0; i < nextEntries.length; i++) {
		const cur = nextEntries[i]!;
		const prev = prevById.get(cur.id);
		if (!prev) continue;
		if (cur.threadTree && prev.threadTree && areThreadNodesEqual(prev.threadTree, cur.threadTree)) {
			cur.threadTree = prev.threadTree;
		}
		if (prev.note === cur.note && prev.threadTree === cur.threadTree) {
			nextEntries[i] = prev;
		}
	}
	return nextEntries;
}

export function buildTimelineThreadEntries<T extends Misskey.entities.Note>(
	notes: readonly T[],
	prevEntries?: readonly PakkiTimelineEntry<T>[],
): PakkiTimelineEntry<T>[] {
	if (notes.length === 0) return [];
	if (notes.length === 1) {
		const single = notes[0];
		if (!isPureRenote(single) && single.replyId && single.reply) {
			const noteById = new Map<string, Misskey.entities.Note>();
			const parentIdById = new Map<string, string>();
			const visited = new Set<string>();
			registerKnownNote(single, noteById, parentIdById, visited);
			const rootId = resolveGroupRootId(single, noteById, parentIdById);
			if (rootId) {
				const trees = buildGroupThreadTree(
					[single],
					rootId,
					new Set([single.id]),
					noteById,
					parentIdById,
				);
				return stabilizeTimelineEntries([{ id: single.id, note: single, threadTree: trees[0] ?? null }], prevEntries);
			}
		}
		return stabilizeTimelineEntries([{ id: single.id, note: single, threadTree: null }], prevEntries);
	}

	const noteById = new Map<string, Misskey.entities.Note>();
	const parentIdById = new Map<string, string>();
	const indexById = new Map<string, number>();
	const visited = new Set<string>();

	for (let i = 0; i < notes.length; i++) {
		const n = notes[i];
		if (isPureRenote(n)) continue;
		if (!indexById.has(n.id)) {
			indexById.set(n.id, i);
		}
		registerKnownNote(n, noteById, parentIdById, visited);

		const cachedConv = getPakkiCachedThreadConversation(n.id);
		if (cachedConv) {
			for (let j = 0; j < cachedConv.length; j++) {
				const anc = cachedConv[j];
				registerKnownNote(anc, noteById, parentIdById, visited);
				if (j > 0 && !parentIdById.has(anc.id)) {
					parentIdById.set(anc.id, cachedConv[j - 1].id);
				}
			}
			const deepest = cachedConv[cachedConv.length - 1];
			if (deepest && !parentIdById.has(n.id)) {
				parentIdById.set(n.id, deepest.id);
			}
		}
	}

	type ReplyCluster = {
		rootId: string;
		headIndex: number;
		headNote: T;
		notes: T[];
		pageReplyIds: Set<string>;
		extraIncludedIds: Set<string>;
	};

	const clustersByRoot = new Map<string, ReplyCluster>();
	const noteClusterRoot = new Map<string, string>();

	for (let i = 0; i < notes.length; i++) {
		const note = notes[i];
		if (isPureRenote(note)) continue;
		const rootId = resolveGroupRootId(note, noteById, parentIdById);
		if (!rootId) continue;

		noteClusterRoot.set(note.id, rootId);
		let cluster = clustersByRoot.get(rootId);
		if (!cluster) {
			cluster = {
				rootId,
				headIndex: i,
				headNote: note,
				notes: [],
				pageReplyIds: new Set<string>(),
				extraIncludedIds: new Set<string>(),
			};
			clustersByRoot.set(rootId, cluster);
		}
		cluster.notes.push(note);
		cluster.pageReplyIds.add(note.id);
	}

	const absorbedStandaloneIds = new Set<string>();
	for (const cluster of clustersByRoot.values()) {
		for (const member of cluster.notes) {
			const memberIdx = indexById.get(member.id);
			if (memberIdx == null) continue;
			const ancestorIds = collectAncestorIdsForNote(member.id, parentIdById, cluster.rootId);
			if (!ancestorIds.includes(cluster.rootId)) {
				ancestorIds.push(cluster.rootId);
			}
			for (const ancId of ancestorIds) {
				if (ancId === member.id || noteClusterRoot.has(ancId) || absorbedStandaloneIds.has(ancId)) {
					continue;
				}
				const ancIdx = indexById.get(ancId);
				if (ancIdx == null) continue;
				const ancNote = notes[ancIdx];
				if (noteById.has(ancId) && isWithinSamePageBounds(ancIdx, memberIdx, ancNote.createdAt, member.createdAt)) {
					absorbedStandaloneIds.add(ancId);
					cluster.extraIncludedIds.add(ancId);
				}
			}
		}
	}

	const entries: PakkiTimelineEntry<T>[] = [];
	const emittedClusterRoots = new Set<string>();

	for (let i = 0; i < notes.length; i++) {
		const note = notes[i];
		if (isPureRenote(note)) {
			entries.push({ id: note.id, note, threadTree: null });
			continue;
		}
		if (absorbedStandaloneIds.has(note.id)) {
			continue;
		}

		const clusterRoot = noteClusterRoot.get(note.id);
		if (clusterRoot) {
			if (emittedClusterRoots.has(clusterRoot)) {
				continue;
			}
			emittedClusterRoots.add(clusterRoot);
			const cluster = clustersByRoot.get(clusterRoot)!;
			const trees = buildGroupThreadTree(
				cluster.notes,
				cluster.rootId,
				cluster.pageReplyIds,
				noteById,
				parentIdById,
				cluster.extraIncludedIds,
			);
			if (trees.length === 0) {
				for (const item of cluster.notes) {
					entries.push({ id: item.id, note: item, threadTree: null });
				}
			} else if (trees.length === 1) {
				entries.push({
					id: cluster.headNote.id,
					note: cluster.headNote,
					threadTree: trees[0]!,
				});
			} else {
				const mappedTrees = trees.map((tree) => {
					const treeIds = collectThreadTreeIds(tree);
					const headNote = cluster.notes.find((item) => treeIds.has(item.id)) ?? (tree.note as T);
					const headIdx = indexById.get(headNote.id) ?? i;
					return { headNote, headIdx, tree };
				});
				mappedTrees.sort((a, b) => a.headIdx - b.headIdx);
				for (const mapped of mappedTrees) {
					entries.push({
						id: mapped.headNote.id,
						note: mapped.headNote,
						threadTree: mapped.tree,
					});
				}
			}
			continue;
		}

		entries.push({ id: note.id, note, threadTree: null });
	}

	return stabilizeTimelineEntries(entries, prevEntries);
}
