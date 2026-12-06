/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useMemo } from 'react';
import { cx, h } from '../shell/h.js';
import { compactPakkiThreadTree } from '../timeline/pakki-thread-budget.js';
import { PakkiThreadBranch } from './PakkiThreadBranch.js';
import styles from './pakki-thread-card.module.scss';
import type { PakkiThreadNode } from '../timeline/timeline-thread.js';

export type PakkiThreadCardProps = {
	tree: PakkiThreadNode;
	mock?: boolean;
	className?: string;
};

export function PakkiThreadCard({
	tree,
	mock = false,
	className,
}: PakkiThreadCardProps) {
	const compactedTree = useMemo(() => compactPakkiThreadTree(tree), [tree]);

	return h('div', {
		className: cx(styles.threadCard, className),
		'data-pakki-thread-card': 'true',
		'data-pakki-thread-root-id': tree.note.id,
	},
	h(PakkiThreadBranch, {
		node: compactedTree,
		isRoot: true,
		mock,
	}),
	);
}
