/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useMemo } from 'react';
import { cx, h } from '../../../shell/h.js';
import styles from './pakki-admin-shared.module.scss';

type DiffRow =
	| { kind: 'same'; left: number; right: number; text: string }
	| { kind: 'del'; left: number; text: string }
	| { kind: 'add'; right: number; text: string };

function buildLineDiff(oldText: string, newText: string): DiffRow[] {
	const a = oldText.split('\n');
	const b = newText.split('\n');
	const m = a.length;
	const n = b.length;

	if (m * n > 40_000) {
		const fallback: DiffRow[] = [];
		a.forEach((line, idx) => fallback.push({ kind: 'del', left: idx + 1, text: line }));
		b.forEach((line, idx) => fallback.push({ kind: 'add', right: idx + 1, text: line }));
		return fallback;
	}

	const dp: number[][] = Array.from({ length: m + 1 }, () => Array<number>(n + 1).fill(0));
	for (let i = m - 1; i >= 0; i -= 1) {
		for (let j = n - 1; j >= 0; j -= 1) {
			dp[i]![j] = a[i] === b[j]
				? (dp[i + 1]![j + 1] ?? 0) + 1
				: Math.max(dp[i + 1]![j] ?? 0, dp[i]![j + 1] ?? 0);
		}
	}

	const out: DiffRow[] = [];
	let i = 0;
	let j = 0;
	while (i < m && j < n) {
		if (a[i] === b[j]) {
			out.push({ kind: 'same', left: i + 1, right: j + 1, text: a[i] ?? '' });
			i += 1;
			j += 1;
		} else if ((dp[i + 1]![j] ?? 0) >= (dp[i]![j + 1] ?? 0)) {
			out.push({ kind: 'del', left: i + 1, text: a[i] ?? '' });
			i += 1;
		} else {
			out.push({ kind: 'add', right: j + 1, text: b[j] ?? '' });
			j += 1;
		}
	}
	while (i < m) {
		out.push({ kind: 'del', left: i + 1, text: a[i] ?? '' });
		i += 1;
	}
	while (j < n) {
		out.push({ kind: 'add', right: j + 1, text: b[j] ?? '' });
		j += 1;
	}
	return out;
}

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
	const visibleRows = useMemo(() => {
		const raw = buildLineDiff(oldString, newString);
		const keep = new Array<boolean>(raw.length).fill(false);
		raw.forEach((row, idx) => {
			if (row.kind !== 'same') {
				const start = Math.max(0, idx - context);
				const end = Math.min(raw.length - 1, idx + context);
				for (let k = start; k <= end; k += 1) {
					keep[k] = true;
				}
			}
		});
		if (keep.every((v) => !v)) {
			return raw;
		}
		const result: Array<DiffRow | { kind: 'hunk'; key: string }> = [];
		let skipping = false;
		raw.forEach((row, idx) => {
			if (keep[idx]) {
				skipping = false;
				result.push(row);
			} else if (!skipping) {
				skipping = true;
				result.push({ kind: 'hunk', key: `h_${idx}` });
			}
		});
		return result;
	}, [context, newString, oldString]);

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
