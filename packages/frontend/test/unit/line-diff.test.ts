/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { createApp } from 'vue';
import { diffLines, diffLinesWithContext } from '@@/js/line-diff.js';
import MkCodeDiff from '@/components/MkCodeDiff.vue';

function referenceLcsEditCount(a: string[], b: string[]): number {
	const m = a.length;
	const n = b.length;
	const dp: number[][] = Array.from({ length: m + 1 }, () => Array<number>(n + 1).fill(0));
	for (let i = m - 1; i >= 0; i--) {
		for (let j = n - 1; j >= 0; j--) {
			dp[i]![j] = a[i] === b[j]
				? dp[i + 1]![j + 1]! + 1
				: Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
		}
	}
	return m + n - 2 * dp[0]![0]!;
}

function reconstruct(rows: ReturnType<typeof diffLines>) {
	const left: string[] = [];
	const right: string[] = [];
	for (const row of rows) {
		if (row.kind === 'same') {
			left.push(row.text);
			right.push(row.text);
		} else if (row.kind === 'del') {
			left.push(row.text);
		} else {
			right.push(row.text);
		}
	}
	return { left, right };
}

describe('shared line-diff primitive and MkCodeDiff', () => {
	test('handles empty, identical, insert, delete, and replace ordering', () => {
		expect(diffLines('', '')).toEqual([]);
		expect(diffLines('', 'a\nb')).toEqual([
			{ kind: 'add', right: 1, text: 'a' },
			{ kind: 'add', right: 2, text: 'b' },
		]);
		expect(diffLines('a\nb', '')).toEqual([
			{ kind: 'del', left: 1, text: 'a' },
			{ kind: 'del', left: 2, text: 'b' },
		]);
		expect(diffLines('a\nb\nc', 'a\nb\nc')).toEqual([
			{ kind: 'same', left: 1, right: 1, text: 'a' },
			{ kind: 'same', left: 2, right: 2, text: 'b' },
			{ kind: 'same', left: 3, right: 3, text: 'c' },
		]);
		expect(diffLines('head\nold\ntail', 'head\nnew\ntail')).toEqual([
			{ kind: 'same', left: 1, right: 1, text: 'head' },
			{ kind: 'del', left: 2, text: 'old' },
			{ kind: 'add', right: 2, text: 'new' },
			{ kind: 'same', left: 3, right: 3, text: 'tail' },
		]);
	});

	test('folds unchanged regions into hunks and keeps exact minimal diff over 500 lines', () => {
		const oldLines = Array.from({ length: 500 }, (_, i) => `  "field_${i}": ${i},`);
		const newLines = [...oldLines];
		newLines[250] = '  "field_250": 999999,';
		const rows = diffLinesWithContext(oldLines.join('\n'), newLines.join('\n'), 2);
		expect(rows).toEqual([
			{ kind: 'hunk', key: 'h_0', skipped: 248 },
			{ kind: 'same', left: 249, right: 249, text: '  "field_248": 248,' },
			{ kind: 'same', left: 250, right: 250, text: '  "field_249": 249,' },
			{ kind: 'del', left: 251, text: '  "field_250": 250,' },
			{ kind: 'add', right: 251, text: '  "field_250": 999999,' },
			{ kind: 'same', left: 252, right: 252, text: '  "field_251": 251,' },
			{ kind: 'same', left: 253, right: 253, text: '  "field_252": 252,' },
			{ kind: 'hunk', key: 'h_254', skipped: 247 },
		]);
	});

	test('matches reference DP LCS minimal edit distance across randomized sequences', () => {
		let seed = 0x12345678;
		const nextInt = (max: number) => {
			seed = (seed * 1664525 + 1013904223) >>> 0;
			return seed % max;
		};
		const alphabet = ['a', 'b', 'c', 'd'];

		for (let trial = 0; trial < 80; trial++) {
			const a = Array.from({ length: nextInt(35) }, () => alphabet[nextInt(alphabet.length)]!);
			const b = Array.from({ length: nextInt(35) }, () => alphabet[nextInt(alphabet.length)]!);
			const rows = diffLines(a.join('\n'), b.join('\n'));
			const rebuilt = reconstruct(rows);
			expect(rebuilt.left).toEqual(a);
			expect(rebuilt.right).toEqual(b);
			const editCount = rows.filter((row) => row.kind !== 'same').length;
			expect(editCount).toBe(referenceLcsEditCount(a, b));
		}
	});

	test('falls back safely past MAX_MYERS_EDIT_DISTANCE while preserving trimmed prefix and suffix', () => {
		const a = ['keep-start', ...Array.from({ length: 1100 }, (_, i) => `old-${i}`), 'keep-end'];
		const b = ['keep-start', ...Array.from({ length: 1100 }, (_, i) => `new-${i}`), 'keep-end'];
		const rows = diffLines(a.join('\n'), b.join('\n'));
		expect(rows[0]).toEqual({ kind: 'same', left: 1, right: 1, text: 'keep-start' });
		expect(rows.at(-1)).toEqual({ kind: 'same', left: 1102, right: 1102, text: 'keep-end' });
		const rebuilt = reconstruct(rows);
		expect(rebuilt.left).toEqual(a);
		expect(rebuilt.right).toEqual(b);
	});

	test('renders MkCodeDiff with compatible CodeDiff props', () => {
		const container = window.document.createElement('div');
		const app = createApp(MkCodeDiff, {
			oldString: 'a\nb\nc',
			newString: 'a\nd\nc',
			context: 5,
			hideHeader: true,
			language: 'javascript',
			maxHeight: '300px',
		});
		app.mount(container);
		expect(container.textContent).toContain('b');
		expect(container.textContent).toContain('d');
		expect(container.firstElementChild?.getAttribute('style')).toContain('max-height: 300px');
		app.unmount();
	});
});
