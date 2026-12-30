/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useMemo } from 'react';
import { diffLinesWithContext } from '@@/js/line-diff.js';
import { cx, h } from '../../../shell/h.js';
import styles from './pakki-admin-shared.module.scss';

export type PakkiCodeDiffProps = {
	oldString: string;
	newString: string;
	context?: number;
	maxHeight?: string;
	className?: string;
};

export function PakkiCodeDiff({
	oldString,
	newString,
	context = 5,
	maxHeight = '300px',
	className,
}: PakkiCodeDiffProps) {
	const visibleRows = useMemo(
		() => diffLinesWithContext(oldString, newString, context),
		[context, newString, oldString],
	);

	return h('div', {
		className: cx(styles.codeDiffWrap, className),
		style: maxHeight ? { maxHeight } : undefined,
		'data-pakki-code-diff': 'true',
	},
	visibleRows.map((row, idx) => {
		if (row.kind === 'hunk') {
			return h('div', { key: row.key, className: styles.codeDiffHunk }, '...');
		}
		return h('div', {
			key: `d_${idx}`,
			className: cx(
				styles.codeDiffLine,
				row.kind === 'add' && styles.codeDiffAdd,
				row.kind === 'del' && styles.codeDiffDel,
			),
		},
		h('span', { className: styles.codeDiffNum }, row.kind === 'add' ? '' : String(row.left)),
		h('span', { className: styles.codeDiffNum }, row.kind === 'del' ? '' : String(row.right)),
		h('span', null, row.kind === 'add' ? '+' : row.kind === 'del' ? '-' : ' '),
		h('span', null, row.text),
		);
	}),
	);
}
