/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useMemo } from 'react';
import { ThreadBranch } from '@/note/ThreadBranch.js';
import styles from '@/note/thread-card.module.scss';
import { compactPakkiThreadTree } from '@/timeline/pakki-thread-budget.js';
import type { PakkiThreadNode } from '@/timeline/timeline-thread.js';

export const ThreadCard = memo(({
	tree,
	mock = false,
	sensitiveAllowed = true,
}: {
	tree: PakkiThreadNode;
	mock?: boolean;
	sensitiveAllowed?: boolean;
}) => {
	const compacted = useMemo(() => compactPakkiThreadTree(tree), [tree]);

	return (
		<div
			className={styles.threadCard}
			data-pakki-thread-card="true"
			data-pakki-thread-root-id={tree.note.id}
		>
			<ThreadBranch node={compacted} isRoot mock={mock} sensitiveAllowed={sensitiveAllowed} />
		</div>
	);
});
