/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

const IDB_NAME = 'keyval-store';
const IDB_STORE = 'keyval';
const FALLBACK_PREFIX = 'idbfallback::';
const RELOAD_CHANNEL_NAME = 'native:reload';

let signingOutFlag = false;
let reloadChannel: BroadcastChannel | null = null;
let reloadListenerBound = false;

export function markSigningOut(): void {
	signingOutFlag = true;
}

export function isSigningOut(): boolean {
	return signingOutFlag;
}

export function resetSigningOutForTests(): void {
	signingOutFlag = false;
	reloadListenerBound = false;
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
		ch.postMessage(path ?? null);
	} catch {
	}
}

export function bindReloadBroadcastChannel(): void {
	if (reloadListenerBound) return;
	const ch = getReloadChannel();
	if (!ch) return;
	reloadListenerBound = true;
	try {
		ch.addEventListener('message', (ev: MessageEvent<unknown>) => {
			if (ev.data !== null && typeof ev.data === 'string' && ev.data.length > 0) {
				window.location.href = ev.data;
			} else {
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

function openKeyvalStore(mode: IDBTransactionMode): Promise<IDBObjectStore | null> {
	if (typeof window === 'undefined' || !window.indexedDB || typeof window.indexedDB.open !== 'function') {
		return Promise.resolve(null);
	}
	return new Promise((resolve) => {
		try {
			const req = window.indexedDB.open(IDB_NAME, 1);
			req.onupgradeneeded = () => {
				if (!req.result.objectStoreNames.contains(IDB_STORE)) {
					req.result.createObjectStore(IDB_STORE);
				}
			};
			req.onsuccess = () => {
				try {
					const db = req.result;
					if (!db.objectStoreNames.contains(IDB_STORE)) {
						db.close();
						resolve(null);
						return;
					}
					const tx = db.transaction(IDB_STORE, mode);
					tx.oncomplete = () => {
						try { db.close(); } catch {}
					};
					tx.onabort = () => {
						try { db.close(); } catch {}
					};
					tx.onerror = () => {
						try { db.close(); } catch {}
					};
					resolve(tx.objectStore(IDB_STORE));
				} catch {
					resolve(null);
				}
			};
			req.onerror = () => resolve(null);
		} catch {
			resolve(null);
		}
	});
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
	const store = await openKeyvalStore('readonly');
	if (!store) return readFallbackJson(fallbackKey);
	return new Promise((resolve) => {
		try {
			const req = store.get(key);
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
	const store = await openKeyvalStore('readwrite');
	if (!store) {
		writeFallbackJson(fallbackKey, value);
		return;
	}
	return new Promise((resolve) => {
		try {
			const req = store.put(value, key);
			req.onsuccess = () => {
				if (typeof window !== 'undefined') {
					try {
						window.localStorage.removeItem(fallbackKey);
					} catch {
					}
				}
				resolve();
			};
			req.onerror = () => {
				writeFallbackJson(fallbackKey, value);
				resolve();
			};
		} catch {
			writeFallbackJson(fallbackKey, value);
			resolve();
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
	const store = await openKeyvalStore('readwrite');
	if (!store) return;
	return new Promise((resolve) => {
		try {
			const req = store.clear();
			req.onsuccess = () => resolve();
			req.onerror = () => resolve();
		} catch {
			resolve();
		}
	});
}
