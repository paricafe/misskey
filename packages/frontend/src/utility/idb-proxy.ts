/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	get as iget,
	set as iset,
	del as idel,
	clear as iclear,
} from 'idb-keyval';
import { miLocalStorage } from '@/local-storage.js';

const PREFIX = 'idbfallback::';

const hasIndexedDbApi = typeof window !== 'undefined' ? !!(window.indexedDB && typeof window.indexedDB.open === 'function') : true;
let idbAvailable = hasIndexedDbApi;
const writtenFallbackKeys = new Set<string>();

if (!idbAvailable) {
	console.error('indexedDB is unavailable. It will use localStorage.');
}

function isQuotaError(err: unknown): boolean {
	return typeof err === 'object' && err !== null && 'name' in err && (err as { name?: unknown }).name === 'QuotaExceededError';
}

function handleIdbError(err: unknown): void {
	if (isQuotaError(err)) {
		console.error('idb quota error', err);
		return;
	}
	if (idbAvailable) {
		console.error('idb error', err);
		console.error('indexedDB is unavailable. It will use localStorage.');
		idbAvailable = false;
	}
}

export async function get(key: string) {
	const fallbackKey = `${PREFIX}${key}` as const;
	if (miLocalStorage.getItem(fallbackKey) !== null) {
		return miLocalStorage.getItemAsJson(fallbackKey);
	}
	if (idbAvailable) {
		try {
			return await iget(key);
		} catch (err) {
			handleIdbError(err);
		}
	}
	return miLocalStorage.getItemAsJson(fallbackKey);
}

export async function set(key: string, val: any) {
	const fallbackKey = `${PREFIX}${key}` as const;
	let shouldClearStaleIdb = false;
	if (idbAvailable) {
		try {
			await iset(key, val);
			writtenFallbackKeys.delete(fallbackKey);
			miLocalStorage.removeItem(fallbackKey);
			return;
		} catch (err) {
			handleIdbError(err);
			shouldClearStaleIdb = hasIndexedDbApi && isQuotaError(err);
		}
	}
	miLocalStorage.setItemAsJson(fallbackKey, val);
	writtenFallbackKeys.add(fallbackKey);
	if (shouldClearStaleIdb) {
		try {
			await idel(key);
		} catch {
		}
	}
}

export async function del(key: string) {
	if (hasIndexedDbApi) {
		try {
			await idel(key);
		} catch (err) {
			handleIdbError(err);
		}
	}
	writtenFallbackKeys.delete(`${PREFIX}${key}`);
	miLocalStorage.removeItem(`${PREFIX}${key}`);
}

export async function clear() {
	if (hasIndexedDbApi) {
		try {
			await iclear();
		} catch (err) {
			handleIdbError(err);
		}
	}
	if (typeof window !== 'undefined') {
		const fallbackKeys = new Set<string>(writtenFallbackKeys);
		for (const k of Object.keys(window.localStorage)) {
			if (k.startsWith(PREFIX)) fallbackKeys.add(k);
		}
		if (typeof window.localStorage.key === 'function') {
			for (let i = 0; i < window.localStorage.length; i++) {
				const k = window.localStorage.key(i);
				if (k != null && k.startsWith(PREFIX)) fallbackKeys.add(k);
			}
		}
		for (const k of fallbackKeys) {
			window.localStorage.removeItem(k);
		}
		writtenFallbackKeys.clear();
	}
}
