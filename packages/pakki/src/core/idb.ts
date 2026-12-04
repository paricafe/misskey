/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

const IDB_NAME = 'keyval-store';
const IDB_STORE = 'keyval';

function openKeyvalStore(mode: IDBTransactionMode): Promise<IDBObjectStore | null> {
	if (typeof window === 'undefined' || !window.indexedDB) {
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
						resolve(null);
						return;
					}
					const tx = db.transaction(IDB_STORE, mode);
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
	const store = await openKeyvalStore('readonly');
	if (!store) return undefined;
	return new Promise((resolve) => {
		try {
			const req = store.get(key);
			req.onsuccess = () => resolve(req.result);
			req.onerror = () => resolve(undefined);
		} catch {
			resolve(undefined);
		}
	});
}

export async function idbSet(key: IDBValidKey, value: unknown): Promise<void> {
	const store = await openKeyvalStore('readwrite');
	if (!store) return;
	return new Promise((resolve) => {
		try {
			const req = store.put(value, key);
			req.onsuccess = () => resolve();
			req.onerror = () => resolve();
		} catch {
			resolve();
		}
	});
}

export async function idbClearKeyval(): Promise<void> {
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
