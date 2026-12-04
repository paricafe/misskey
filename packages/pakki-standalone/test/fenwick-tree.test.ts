/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { FenwickTree, VirtualLayoutEngine } from '@/timeline/fenwick-tree.js';

describe('FenwickTree & VirtualLayoutEngine', () => {
	test('computes prefix sums and lowerBound accurately across dynamic updates', () => {
		const tree = new FenwickTree();
		tree.buildFrom([100, 150, 200, 50]);
		expect(tree.total).toBe(500);
		expect(tree.prefixSum(2)).toBe(250);
		expect(tree.lowerBound(250)).toBe(2);
		expect(tree.lowerBound(251)).toBe(2);

		tree.set(1, 300);
		expect(tree.total).toBe(650);
		expect(tree.prefixSum(2)).toBe(400);
		expect(tree.lowerBound(400)).toBe(2);
	});

	test('VirtualLayoutEngine tracks measured heights, range overscan, and scroll anchors', () => {
		const engine = new VirtualLayoutEngine(200);
		engine.updateIds(['a', 'b', 'c', 'd', 'e']);
		expect(engine.totalHeight).toBe(1000);

		expect(engine.measure('b', 320)).toBe(true);
		expect(engine.measure('b', 320.2)).toBe(false);
		expect(engine.totalHeight).toBe(1120);
		expect(engine.offset(2)).toBe(520);

		const range = engine.range(550, 300, 100);
		expect(range.start).toBe(1);
		expect(range.end).toBeGreaterThanOrEqual(4);
		expect(range.topSpacer).toBe(200);

		const anchor = engine.anchor(540);
		expect(anchor).toEqual({ id: 'c', offset: 20 });
		engine.updateIds(['x', 'a', 'b', 'c', 'd', 'e']);
		expect(engine.position(anchor!)).toBe(740);
	});
});
