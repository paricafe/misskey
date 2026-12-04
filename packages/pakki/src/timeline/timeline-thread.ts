/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';
import { getCachedThreadConversation } from '@/timeline/thread-conversation-cache.js';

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
): PakkiThreadNode | null {
	const includedIds = new Set<string>();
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
		return null;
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

	return rootCandidates[0] ?? null;
}

export function buildTimelineThreadEntries<T extends Misskey.entities.Note>(
	notes: readonly T[],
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
				const tree = buildGroupThreadTree(
					[single],
					rootId,
					new Set([single.id]),
					noteById,
					parentIdById,
				);
				return [{ id: single.id, note: single, threadTree: tree }];
			}
		}
		return [{ id: single.id, note: single, threadTree: null }];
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

		const cachedConv = getCachedThreadConversation(n.id);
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
				if (isWithinSamePageBounds(ancIdx, memberIdx, ancNote.createdAt, member.createdAt)) {
					absorbedStandaloneIds.add(ancId);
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
			const tree = buildGroupThreadTree(
				cluster.notes,
				cluster.rootId,
				cluster.pageReplyIds,
				noteById,
				parentIdById,
			);
			entries.push({
				id: cluster.headNote.id,
				note: cluster.headNote,
				threadTree: tree,
			});
			continue;
		}

		entries.push({ id: note.id, note, threadTree: null });
	}

	return entries;
}
