/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type Promiseable<T> = {
	[K in keyof T]: Promise<T[K]> | T[K];
};

function isThenable(value: unknown): value is PromiseLike<unknown> {
	return value != null
		&& (typeof value === 'object' || typeof value === 'function')
		&& typeof (value as PromiseLike<unknown>).then === 'function';
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	if (value == null || typeof value !== 'object') return false;
	const ctor = (value as { constructor?: unknown }).constructor;
	return ctor === Object;
}

function resolvePlainObject(obj: Record<string, unknown>): Record<string, unknown> | Promise<Record<string, unknown>> {
	let promiseKeys: string[] | undefined;
	let promises: unknown[] | undefined;

	for (const key in obj) {
		if (!Object.hasOwn(obj, key)) continue;
		const value = obj[key];
		if (isThenable(value)) {
			if (promiseKeys == null) {
				promiseKeys = [key];
				promises = [value];
			} else {
				promiseKeys.push(key);
				promises!.push(value);
			}
		} else if (isPlainObject(value)) {
			const resolved = resolvePlainObject(value);
			if (resolved !== value) {
				if (promiseKeys == null) {
					promiseKeys = [key];
					promises = [resolved];
				} else {
					promiseKeys.push(key);
					promises!.push(resolved);
				}
			}
		}
	}

	if (promises == null) {
		return obj;
	}

	return Promise.all(promises).then(resolvedValues => {
		const target: Record<string, unknown> = { ...obj };
		for (let i = 0; i < promiseKeys!.length; i++) {
			target[promiseKeys![i]] = resolvedValues[i];
		}
		return target;
	});
}

export function awaitAll<T>(obj: Promiseable<T>): Promise<T> {
	const resolved = resolvePlainObject(obj as Record<string, unknown>);
	if (resolved === (obj as unknown)) {
		return Promise.resolve({ ...obj } as T);
	}
	return resolved as Promise<T>;
}
