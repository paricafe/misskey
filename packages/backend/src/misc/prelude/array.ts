/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { Predicate } from './relation.js';

export const countIf = <T>(f: Predicate<T>, xs: T[]): number => xs.filter(f).length;
export const count = <T>(a: T, xs: T[]): number => countIf(x => x === a, xs);
export const concat = <T>(xss: T[][]): T[] => ([] as T[]).concat(...xss);
export const intersperse = <T>(sep: T, xs: T[]): T[] => concat(xs.map(x => [sep, x])).slice(1);
export const erase = <T>(a: T, xs: T[]): T[] => xs.filter(x => x !== a);
export const difference = <T>(xs: T[], ys: T[]): T[] => xs.filter(x => !ys.includes(x));
export const unique = <T>(xs: T[]): T[] => [...new Set(xs)];
export const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);
export const maximum = (xs: number[]): number => Math.max(...xs);
export const lessThan = (xs: number[], ys: number[]): boolean => {
	for (let i = 0; i < Math.min(xs.length, ys.length); i++) {
		if (xs[i] !== ys[i]) return xs[i] < ys[i];
	}
	return xs.length < ys.length;
};
export const takeWhile = <T>(f: Predicate<T>, xs: T[]): T[] => {
	const ys: T[] = [];
	for (const x of xs) {
		if (!f(x)) break;
		ys.push(x);
	}
	return ys;
};
export const cumulativeSum = (xs: number[]): number[] => {
	const ys = Array.from(xs);
	for (let i = 1; i < ys.length; i++) ys[i] += ys[i - 1];
	return ys;
};
export const toArray = <T>(x: T | T[] | undefined): T[] => Array.isArray(x) ? x : x != null ? [x] : [];
export const toSingle = <T>(x: T | T[] | undefined): T | undefined => Array.isArray(x) ? x[0] : x;
