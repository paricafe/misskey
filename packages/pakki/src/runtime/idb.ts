/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { sanitizeSameOriginPath } from '@/runtime/safe-url.js';

const IDB_NAME = 'keyval-store';
const IDB_STORE = 'keyval';
const FALLBACK_PREFIX = 'idbfallback::';
const RELOAD_CHANNEL_NAME = 'native:reload';

let signingOutFlag = false;
let reloadChannel: BroadcastChannel | null = null;
let reloadListenerBound = false;
let crossTabReloadInFlight = false;
type CrossTabHistoryRewindHook = (onReady: () => void, isCancelled?: () => boolean) => void;
let crossTabHistoryRewindHook: CrossTabHistoryRewindHook | null = null;
let cachedIdbFactory: IDBFactory | null = null;
let cachedDb: IDBDatabase | null = null;
let cachedDbPromise: Promise<IDBDatabase | null> | null = null;
let dbOpenGeneration = 0;

function resetCachedKeyvalDb(closeExisting = true): void {
	dbOpenGeneration += 1;
	const db = cachedDb;
	cachedDb = null;
	cachedDbPromise = null;
	cachedIdbFactory = null;
	if (closeExisting && db) {
		try {
			db.close();
		} catch {
		}
	}
}

export function closeCachedKeyvalDb(): void {
	resetCachedKeyvalDb(true);
}

export function markSigningOut(): void {
	signingOutFlag = true;
}

export function isSigningOut(): boolean {
	return signingOutFlag;
}

export function resetSigningOutForTests(): void {
	signingOutFlag = false;
	reloadListenerBound = false;
	crossTabReloadInFlight = false;
	resetCachedKeyvalDb();
	if (reloadChannel) {
		try {
			reloadChannel.close();
		} catch {
		}
		reloadChannel = null;
	}
}

function getReloadChannel(): BroadcastChannel | null {
	if (typeof window === 'undefined' || typeof window.BroadcastChannel !== 'function') return null;
	if (!reloadChannel) {
		try {
			reloadChannel = new window.BroadcastChannel(RELOAD_CHANNEL_NAME);
		} catch {
			return null;
		}
	}
	return reloadChannel;
}

export function postReloadSignal(path: string | null): void {
	const ch = getReloadChannel();
	if (!ch) return;
	try {
		ch.postMessage(path ? sanitizeSameOriginPath(path) : null);
	} catch {
	}
}

export function registerCrossTabHistoryRewind(hook: CrossTabHistoryRewindHook | null): void {
	crossTabHistoryRewindHook = hook;
}

function defaultCrossTabResetHistory(onReady: () => void): void {
	try {
		window.history.replaceState(null, '', '/');
	} catch {
	}
	onReady();
}

function navigateToSafePath(safePath: string): void {
	closeCachedKeyvalDb();
	if (typeof window.location.replace === 'function') {
		window.location.replace(safePath);
	} else {
		window.location.href = safePath;
	}
}

export function bindReloadBroadcastChannel(): void {
	if (reloadListenerBound) return;
	const ch = getReloadChannel();
	if (!ch) return;
	reloadListenerBound = true;
	try {
		ch.addEventListener('message', (ev: MessageEvent<unknown>) => {
			let hasStoredAccount = false;
			try {
				hasStoredAccount = window.localStorage.getItem('account') !== null;
			} catch {
				hasStoredAccount = false;
			}
			if (!hasStoredAccount && (ev.data === '/' || window.location.pathname !== '/')) {
				signingOutFlag = true;
			}
			const safePath = ev.data !== null && typeof ev.data === 'string' && ev.data.length > 0
				? sanitizeSameOriginPath(ev.data)
				: null;
			if (safePath === '/') {
				if (crossTabReloadInFlight) return;
				crossTabReloadInFlight = true;
				const runReset = crossTabHistoryRewindHook ?? defaultCrossTabResetHistory;
				try {
					runReset(() => {
						crossTabReloadInFlight = false;
						navigateToSafePath(safePath);
					});
				} catch {
					crossTabReloadInFlight = false;
					navigateToSafePath(safePath);
				}
			} else if (safePath) {
				navigateToSafePath(safePath);
			} else {
				closeCachedKeyvalDb();
				window.location.reload();
			}
		});
	} catch {
	}
}

function readFallbackJson(fallbackKey: string): unknown {
	if (typeof window === 'undefined') return undefined;
	try {
		const raw = window.localStorage.getItem(fallbackKey);
		if (raw === null) return undefined;
		return JSON.parse(raw) as unknown;
	} catch {
		return undefined;
	}
}

function writeFallbackJson(fallbackKey: string, value: unknown): void {
	if (typeof window === 'undefined' || signingOutFlag) return;
	try {
		window.localStorage.setItem(fallbackKey, JSON.stringify(value));
	} catch {
	}
}

type OpenedKeyval = {
	store: IDBObjectStore;
	tx: IDBTransaction;
};

function getKeyvalDb(): Promise<IDBDatabase | null> {
	if (typeof window === 'undefined' || !window.indexedDB || typeof window.indexedDB.open !== 'function') {
		return Promise.resolve(null);
	}
	if (cachedDbPromise && cachedIdbFactory === window.indexedDB) {
		return cachedDbPromise;
	}
	resetCachedKeyvalDb();
	const factory = window.indexedDB;
	const generation = ++dbOpenGeneration;
	cachedIdbFactory = factory;
	const pending = new Promise<IDBDatabase | null>((resolve) => {
		try {
			const req = factory.open(IDB_NAME, 1);
			req.onupgradeneeded = () => {
				if (!req.result.objectStoreNames.contains(IDB_STORE)) {
					req.result.createObjectStore(IDB_STORE);
				}
			};
			req.onsuccess = () => {
				let db: IDBDatabase | null = null;
				try {
					const openedDb = req.result;
					db = openedDb;
					if (generation !== dbOpenGeneration) {
						try { openedDb.close(); } catch {}
						resolve(null);
						return;
					}
					if (!openedDb.objectStoreNames.contains(IDB_STORE)) {
						try { openedDb.close(); } catch {}
						resetCachedKeyvalDb(false);
						resolve(null);
						return;
					}
					cachedDb = openedDb;
					openedDb.onversionchange = () => {
						if (cachedDb === openedDb) resetCachedKeyvalDb(true);
						else {
							try { openedDb.close(); } catch {}
						}
					};
					openedDb.onclose = () => {
						if (cachedDb === openedDb) resetCachedKeyvalDb(false);
					};
					resolve(openedDb);
				} catch {
					if (db) {
						try { db.close(); } catch {}
					}
					if (generation === dbOpenGeneration) resetCachedKeyvalDb(false);
					resolve(null);
				}
			};
			req.onerror = () => {
				if (generation === dbOpenGeneration) resetCachedKeyvalDb(false);
				resolve(null);
			};
			req.onblocked = () => {
				if (generation === dbOpenGeneration) resetCachedKeyvalDb(false);
				resolve(null);
			};
		} catch {
			if (generation === dbOpenGeneration) resetCachedKeyvalDb(false);
			resolve(null);
		}
	});
	if (generation === dbOpenGeneration) {
		cachedDbPromise = pending;
	}
	return pending;
}

async function openKeyvalStore(mode: IDBTransactionMode): Promise<OpenedKeyval | null> {
	for (let attempt = 0; attempt < 2; attempt++) {
		const db = await getKeyvalDb();
		if (!db) return null;
		try {
			const tx = db.transaction(IDB_STORE, mode);
			return { store: tx.objectStore(IDB_STORE), tx };
		} catch {
			if (cachedDb === db) {
				resetCachedKeyvalDb(true);
			}
		}
	}
	return null;
}

export async function idbGet(key: IDBValidKey): Promise<any> {
	const fallbackKey = `${FALLBACK_PREFIX}${String(key)}`;
	if (typeof window !== 'undefined') {
		try {
			if (window.localStorage.getItem(fallbackKey) !== null) {
				return readFallbackJson(fallbackKey);
			}
		} catch {
		}
	}
	const opened = await openKeyvalStore('readonly');
	if (!opened) return readFallbackJson(fallbackKey);
	return new Promise((resolve) => {
		try {
			const req = opened.store.get(key);
			req.onsuccess = () => resolve(req.result);
			req.onerror = () => resolve(readFallbackJson(fallbackKey));
		} catch {
			resolve(readFallbackJson(fallbackKey));
		}
	});
}

export async function idbSet(key: IDBValidKey, value: unknown): Promise<void> {
	if (signingOutFlag) return;
	const fallbackKey = `${FALLBACK_PREFIX}${String(key)}`;
	const opened = await openKeyvalStore('readwrite');
	if (!opened) {
		writeFallbackJson(fallbackKey, value);
		return;
	}
	const { store, tx } = opened;
	const hasTxEvents = typeof tx.addEventListener === 'function';
	return new Promise((resolve) => {
		let settled = false;
		const finishSuccess = () => {
			if (settled) return;
			settled = true;
			if (!signingOutFlag && typeof window !== 'undefined') {
				try {
					window.localStorage.removeItem(fallbackKey);
				} catch {
				}
			}
			resolve();
		};
		const finishFallback = () => {
			if (settled) return;
			settled = true;
			writeFallbackJson(fallbackKey, value);
			resolve();
		};
		if (hasTxEvents) {
			tx.addEventListener('complete', finishSuccess, { once: true });
			tx.addEventListener('abort', finishFallback, { once: true });
			tx.addEventListener('error', finishFallback, { once: true });
		}
		try {
			const req = store.put(value, key);
			req.onsuccess = () => {
				if (!hasTxEvents) finishSuccess();
			};
			req.onerror = finishFallback;
		} catch {
			finishFallback();
		}
	});
}

export async function idbDel(key: IDBValidKey): Promise<void> {
	const fallbackKey = `${FALLBACK_PREFIX}${String(key)}`;
	if (typeof window !== 'undefined') {
		try {
			window.localStorage.removeItem(fallbackKey);
		} catch {
		}
	}
	const opened = await openKeyvalStore('readwrite');
	if (!opened) return;
	const { store, tx } = opened;
	const hasTxEvents = typeof tx.addEventListener === 'function';
	return new Promise((resolve) => {
		let settled = false;
		const finish = () => {
			if (settled) return;
			settled = true;
			resolve();
		};
		if (hasTxEvents) {
			tx.addEventListener('complete', finish, { once: true });
			tx.addEventListener('abort', finish, { once: true });
			tx.addEventListener('error', finish, { once: true });
		}
		try {
			const req = store.delete(key);
			req.onsuccess = () => {
				if (!hasTxEvents) finish();
			};
			req.onerror = finish;
		} catch {
			finish();
		}
	});
}

export async function idbClearKeyval(): Promise<void> {
	if (typeof window !== 'undefined') {
		try {
			for (let i = window.localStorage.length - 1; i >= 0; i--) {
				const k = window.localStorage.key(i);
				if (k && k.startsWith(FALLBACK_PREFIX)) {
					window.localStorage.removeItem(k);
				}
			}
		} catch {
		}
	}
	const opened = await openKeyvalStore('readwrite');
	if (!opened) return;
	const { store, tx } = opened;
	const hasTxEvents = typeof tx.addEventListener === 'function';
	return new Promise((resolve) => {
		let settled = false;
		const finish = () => {
			if (settled) return;
			settled = true;
			resolve();
		};
		if (hasTxEvents) {
			tx.addEventListener('complete', finish, { once: true });
			tx.addEventListener('abort', finish, { once: true });
			tx.addEventListener('error', finish, { once: true });
		}
		try {
			const req = store.clear();
			req.onsuccess = () => {
				if (!hasTxEvents) finish();
			};
			req.onerror = finish;
		} catch {
			finish();
		}
	});
}
