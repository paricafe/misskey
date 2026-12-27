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
const IDB_RETRY_COOLDOWN_MS = 30_000;
export const MAX_IDB_FALLBACK_BYTES = 128 * 1024;

const hasIndexedDbApi = typeof window !== 'undefined' ? !!(window.indexedDB && typeof window.indexedDB.open === 'function') : true;
let idbDisabledUntil = hasIndexedDbApi ? 0 : Number.POSITIVE_INFINITY;
let loggedIdbFallback = !hasIndexedDbApi;
const writtenFallbackKeys = new Set<string>();
const memoryOnlyKeys = new Set<string>();
const memoryCache = new Map<string, unknown>();
const inFlightReads = new Map<string, Promise<unknown>>();

if (!hasIndexedDbApi) {
	console.error('indexedDB is unavailable. It will use localStorage.');
}

function isQuotaError(err: unknown): boolean {
	if (typeof err !== 'object' || err === null) return false;
	const rec = err as { name?: unknown; code?: unknown; message?: unknown };
	if (rec.name === 'QuotaExceededError' || rec.name === 'NS_ERROR_DOM_QUOTA_REACHED') return true;
	if (rec.code === 22 || rec.code === 1014) return true;
	return typeof rec.message === 'string' && /quota/i.test(rec.message);
}

function readFallbackJson(fallbackKey: `idbfallback::${string}`): { found: boolean; value: unknown } {
	const raw = miLocalStorage.getItem(fallbackKey);
	if (raw === null) return { found: false, value: undefined };
	return { found: true, value: JSON.parse(raw) };
}

function isIdbActive(): boolean {
	return hasIndexedDbApi && Date.now() >= idbDisabledUntil;
}

function handleIdbError(err: unknown): void {
	if (isQuotaError(err)) {
		console.error('idb quota error', err);
		return;
	}
	idbDisabledUntil = Date.now() + IDB_RETRY_COOLDOWN_MS;
	if (!loggedIdbFallback) {
		loggedIdbFallback = true;
		console.error('idb error', err);
		console.error('indexedDB is unavailable. It will use localStorage.');
	}
}

function getUtf8ByteLength(raw: string): number {
	if (typeof TextEncoder !== 'undefined') {
		return new TextEncoder().encode(raw).byteLength;
	}
	return raw.length * 2;
}

function isRegenerableCacheKey(key: string): boolean {
	return key === 'emojis' || key.startsWith('pizzax::base::cache::');
}

export async function get(key: string) {
	if (memoryCache.has(key)) {
		return memoryCache.get(key);
	}
	const pending = inFlightReads.get(key);
	if (pending) {
		return pending;
	}

	const readPromise = (async () => {
		const fallbackKey = `${PREFIX}${key}` as const;
		const initialFallback = readFallbackJson(fallbackKey);
		if (initialFallback.found) {
			memoryCache.set(key, initialFallback.value);
			return initialFallback.value;
		}
		if (isIdbActive()) {
			try {
				const val = await iget(key);
				idbDisabledUntil = 0;
				memoryCache.set(key, val);
				return val;
			} catch (err) {
				handleIdbError(err);
			}
		}
		const fallback = readFallbackJson(fallbackKey);
		if (fallback.found) {
			memoryCache.set(key, fallback.value);
		}
		return fallback.value;
	})().finally(() => {
		inFlightReads.delete(key);
	});

	inFlightReads.set(key, readPromise);
	return readPromise;
}

export async function set(key: string, val: any): Promise<void> {
	const fallbackKey = `${PREFIX}${key}` as const;
	let shouldClearStaleIdb = false;
	memoryCache.delete(key);
	inFlightReads.delete(key);
	if ((key === 'emojisEtag' || key === 'lastEmojisFetchedAt') && memoryOnlyKeys.has('emojis')) {
		writtenFallbackKeys.delete(fallbackKey);
		miLocalStorage.removeItem(fallbackKey);
		if (hasIndexedDbApi) {
			try {
				await idel(key);
			} catch {
			}
		}
		memoryCache.set(key, val);
		return;
	}
	if (isIdbActive()) {
		try {
			await iset(key, val);
			idbDisabledUntil = 0;
			memoryOnlyKeys.delete(key);
			writtenFallbackKeys.delete(fallbackKey);
			miLocalStorage.removeItem(fallbackKey);
			memoryCache.set(key, val);
			return;
		} catch (err) {
			handleIdbError(err);
			shouldClearStaleIdb = hasIndexedDbApi && isQuotaError(err);
		}
	}
	const serialized = JSON.stringify(val);
	if (isRegenerableCacheKey(key) && (serialized === undefined || getUtf8ByteLength(serialized) > MAX_IDB_FALLBACK_BYTES)) {
		memoryOnlyKeys.add(key);
		writtenFallbackKeys.delete(fallbackKey);
		miLocalStorage.removeItem(fallbackKey);
		memoryCache.set(key, val);
		if (shouldClearStaleIdb) {
			try {
				await idel(key);
			} catch {
			}
		}
		if (key === 'emojis') {
			memoryCache.delete('emojisEtag');
			memoryCache.delete('lastEmojisFetchedAt');
			writtenFallbackKeys.delete(`${PREFIX}emojisEtag`);
			writtenFallbackKeys.delete(`${PREFIX}lastEmojisFetchedAt`);
			miLocalStorage.removeItem(`${PREFIX}emojisEtag`);
			miLocalStorage.removeItem(`${PREFIX}lastEmojisFetchedAt`);
			if (hasIndexedDbApi) {
				try {
					await idel('emojisEtag');
				} catch {
				}
				try {
					await idel('lastEmojisFetchedAt');
				} catch {
				}
			}
		}
		return;
	}
	memoryOnlyKeys.delete(key);
	miLocalStorage.setItem(fallbackKey, serialized ?? 'null');
	writtenFallbackKeys.add(fallbackKey);
	memoryCache.set(key, val);
	if (shouldClearStaleIdb) {
		try {
			await idel(key);
		} catch {
		}
	}
}

export async function del(key: string) {
	memoryOnlyKeys.delete(key);
	memoryCache.delete(key);
	inFlightReads.delete(key);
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
	memoryOnlyKeys.clear();
	memoryCache.clear();
	inFlightReads.clear();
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
