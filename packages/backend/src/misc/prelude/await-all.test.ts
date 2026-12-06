/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { awaitAll } from './await-all.js';

class CustomBox {
	constructor(public readonly value: number) {}
}

describe('awaitAll', () => {
	test('returns a shallow copy at top level while preserving identity of nested synchronous plain objects', async () => {
		const nested = { count: 42, label: 'ok' };
		const input = { a: 1, b: 'two', nested };

		const result = await awaitAll(input);

		expect(result).toStrictEqual(input);
		expect(result).not.toBe(input);
		expect(result.nested).toBe(nested);
	});

	test('resolves nested plain objects containing promises while preserving sibling plain objects', async () => {
		const staticSubtree = { untouched: true, items: [1, 2, 3] };
		const result = await awaitAll({
			top: Promise.resolve('hello'),
			deep: {
				level1: {
					value: Promise.resolve(123),
				},
				syncField: 'keep',
			},
			staticSubtree,
		});

		expect(result.top).toBe('hello');
		expect(result.deep).toEqual({
			level1: { value: 123 },
			syncField: 'keep',
		});
		expect(result.staticSubtree).toBe(staticSubtree);
	});

	test('resolves thenable objects alongside regular promises', async () => {
		const customThenable: PromiseLike<string> = {
			then(onfulfilled) {
				return Promise.resolve('from-thenable').then(onfulfilled);
			},
		};

		const result = await awaitAll({
			t: customThenable as unknown as Promise<string>,
			p: Promise.resolve(99),
		});

		expect(result).toEqual({ t: 'from-thenable', p: 99 });
	});

	test('propagates rejections from top-level and nested promises', async () => {
		await expect(awaitAll({
			ok: 1,
			fail: Promise.reject(new Error('top-level boom')),
		})).rejects.toThrow('top-level boom');

		await expect(awaitAll({
			nested: {
				inner: Promise.reject(new Error('nested boom')),
			},
		})).rejects.toThrow('nested boom');
	});

	test('leaves Date, Array, Map, Set, custom instances, and Object.create(null) untouched when sync', async () => {
		const date = new Date('2026-01-01T00:00:00Z');
		const list = [Promise.resolve(1), 2];
		const map = new Map<string, number>([['a', 1]]);
		const set = new Set<string>(['x']);
		const box = new CustomBox(7);
		const nullProto = Object.assign(Object.create(null) as Record<string, unknown>, { key: 'val' });

		const result = await awaitAll({
			date,
			list,
			map,
			set,
			box,
			nullProto,
		});

		expect(result.date).toBe(date);
		expect(result.list).toBe(list);
		expect(result.map).toBe(map);
		expect(result.set).toBe(set);
		expect(result.box).toBe(box);
		expect(result.nullProto).toBe(nullProto);
		expect(Object.getPrototypeOf(result.nullProto)).toBeNull();
	});
});
