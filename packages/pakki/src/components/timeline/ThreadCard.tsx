/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useMemo } from 'react';
import { compactPakkiThreadTree } from '../../core/thread-budget.js';
import { NoteCard } from '../note/NoteCard.js';
import styles from './thread.module.scss';
import { ThreadBranch } from './ThreadBranch.js';
import { ThreadFold } from './ThreadFold.js';
import type { PakkiThreadDisplayNode } from '../../core/thread-budget.js';
import type { PakkiThreadNode } from '../../core/timeline-thread.js';

function collectVisibleNoteIds(node: PakkiThreadDisplayNode, out: Set<string>): void {
	out.add(node.note.id);
	for (const item of node.inlineCollapsedAbove) {
		out.add(item.id);
	}
	for (const child of node.children) {
		collectVisibleNoteIds(child, out);
	}
	for (const sib of node.collapsedSiblings) {
		collectVisibleNoteIds(sib, out);
	}
}

export function ThreadCard(props: {
	tree: PakkiThreadNode;
}) {
	const displayTree = useMemo(() => compactPakkiThreadTree(props.tree), [props.tree]);
	const skipNoteIds = useMemo(() => {
		const ids = new Set<string>();
		collectVisibleNoteIds(displayTree, ids);
		return ids;
	}, [displayTree]);

	const hasBranches = displayTree.children.length > 0
		|| displayTree.collapsedSiblings.length > 0
		|| displayTree.truncatedDescendantCount > 0;

	return (
		<section className={styles.threadCard} data-pakki-thread-card="true">
			<ThreadFold
				inlineNotes={displayTree.inlineCollapsedAbove}
				hasCollapsedGapAbove={displayTree.hasCollapsedGapAbove}
				gapFetchNoteId={displayTree.gapFetchNoteId}
				gapUpperBoundId={displayTree.gapUpperBoundId}
				skipNoteIds={skipNoteIds}
			/>

			<div className={styles.rootWrap}>
				{hasBranches ? <div className={styles.rootStem} data-pakki-thread-root-stem="true" aria-hidden="true" /> : null}
				<NoteCard note={displayTree.note} embedded />
			</div>

			{hasBranches ? (
				<ThreadBranch
					branches={displayTree.children}
					collapsedSiblings={displayTree.collapsedSiblings}
					rootNoteId={displayTree.note.id}
					fullThreadNoteCount={displayTree.fullThreadNoteCount}
					truncatedDescendantCount={displayTree.truncatedDescendantCount}
					skipNoteIds={skipNoteIds}
				/>
			) : null}
		</section>
	);
}
