/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type Cloneable = string | number | boolean | null | undefined | { [key: string]: Cloneable } | { [key: number]: Cloneable } | { [key: symbol]: Cloneable } | Cloneable[];

export function deepClone<T extends Cloneable>(x: T): T {
	if (typeof x !== 'object' || x === null) {
		return x;
	}
	if (Array.isArray(x)) {
		const len = x.length;
		const out = new Array(len);
		for (let i = 0; i < len; i++) {
			const item = x[i];
			out[i] = typeof item === 'object' && item !== null ? deepClone(item) : item;
		}
		return out as T;
	}
	const obj = {} as Record<string | number | symbol, Cloneable>;
	for (const k in x) {
		if (!Object.prototype.hasOwnProperty.call(x, k)) continue;
		const v = (x as Record<string, Cloneable>)[k];
		obj[k] = v === undefined || typeof v !== 'object' || v === null ? v : deepClone(v);
	}
	return obj as T;
}
