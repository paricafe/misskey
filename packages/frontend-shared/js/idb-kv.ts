/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const MAX_IDB_FALLBACK_BYTES = 128 * 1024;
const DEFAULT_DB_NAME = 'keyval-store';
const DEFAULT_STORE_NAME = 'keyval';
const DEFAULT_FALLBACK_PREFIX = 'idbfallback::';
const DEFAULT_RETRY_COOLDOWN_MS = 30_000;

export type IdbKvFallbackStorage = {
	getItem: (key: string) => string | null;
	setItem: (key: string, value: string) => void;
	removeItem: (key: string) => void;
};

export type ResilientIdbKvStoreOptions = {
	dbName?: string;
	storeName?: string;
	fallbackPrefix?: string;
	retryCooldownMs?: number;
	maxFallbackBytes?: number;
	logErrors?: boolean;
	swallowFallbackWriteError?: boolean;
	shouldSkipWrite?: () => boolean;
	fallbackStorage?: IdbKvFallbackStorage;
};

export type ResilientIdbKvStore = {
	get: (key: IDBValidKey) => Promise<unknown>;
	set: (key: IDBValidKey, val: unknown) => Promise<void>;
	del: (key: IDBValidKey) => Promise<void>;
	clear: () => Promise<void>;
	closeDb: () => void;
	resetForTests: () => void;
};

class IdbOpenAbortedError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'IdbOpenAbortedError';
	}
}

export function isIdbQuotaError(err: unknown): boolean {
	if (typeof err !== 'object' || err === null) return false;
	const rec = err as { name?: unknown; code?: unknown; message?: unknown };
	if (rec.name === 'QuotaExceededError' || rec.name === 'NS_ERROR_DOM_QUOTA_REACHED') return true;
	if (rec.code === 22 || rec.code === 1014) return true;
	return typeof rec.message === 'string' && /quota/i.test(rec.message);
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

function isExpendableStorageKey(k: string, fallbackPrefix: string): boolean {
	return k === 'emojis'
		|| k === 'bootloaderLocales'
		|| k.startsWith('mk_widget_')
		|| k === `${fallbackPrefix}emojis`
		|| k.startsWith(`${fallbackPrefix}pizzax::base::cache::`);
}

function evictExpendableLocalStorage(preserveKey: string, fallbackPrefix: string): boolean {
	let evicted = false;
	try {
		const storage = window.localStorage;
		const targets = new Set<string>();
		for (const fixedKey of ['emojis', 'bootloaderLocales', `${fallbackPrefix}emojis`]) {
			if (fixedKey !== preserveKey && storage.getItem(fixedKey) !== null) {
				targets.add(fixedKey);
			}
		}
		if (typeof storage.length === 'number' && typeof storage.key === 'function') {
			for (let i = 0; i < storage.length; i++) {
				const k = storage.key(i);
				if (k && k !== preserveKey && isExpendableStorageKey(k, fallbackPrefix)) {
					targets.add(k);
				}
			}
		}
		for (const k of Object.keys(storage)) {
			if (k !== preserveKey && isExpendableStorageKey(k, fallbackPrefix)) {
				targets.add(k);
			}
		}
		for (const k of targets) {
			storage.removeItem(k);
			evicted = true;
		}
	} catch {
	}
	return evicted;
}

function createDefaultFallbackStorage(fallbackPrefix: string): IdbKvFallbackStorage {
	return {
		getItem: (key: string): string | null => {
			if (typeof window === 'undefined') return null;
			try {
				return window.localStorage.getItem(key);
			} catch {
				return null;
			}
		},
		setItem: (key: string, value: string): void => {
			if (typeof window === 'undefined') return;
			try {
				window.localStorage.setItem(key, value);
			} catch (err) {
				if (isIdbQuotaError(err) && evictExpendableLocalStorage(key, fallbackPrefix)) {
					window.localStorage.setItem(key, value);
					return;
				}
				throw err;
			}
		},
		removeItem: (key: string): void => {
			if (typeof window === 'undefined') return;
			try {
				window.localStorage.removeItem(key);
			} catch {
			}
		},
	};
}

function getCurrentIndexedDbFactory(): IDBFactory | null {
	if (typeof window === 'undefined') return null;
	const candidate = window.indexedDB;
	if (!candidate || typeof candidate.open !== 'function') return null;
	return candidate;
}

export function createResilientIdbKvStore(options: ResilientIdbKvStoreOptions = {}): ResilientIdbKvStore {
	const dbName = options.dbName ?? DEFAULT_DB_NAME;
	const storeName = options.storeName ?? DEFAULT_STORE_NAME;
	const fallbackPrefix = options.fallbackPrefix ?? DEFAULT_FALLBACK_PREFIX;
	const retryCooldownMs = options.retryCooldownMs ?? DEFAULT_RETRY_COOLDOWN_MS;
	const maxFallbackBytes = options.maxFallbackBytes ?? MAX_IDB_FALLBACK_BYTES;
	const logErrors = options.logErrors ?? false;
	const swallowFallbackWriteError = options.swallowFallbackWriteError ?? false;
	const shouldSkipWrite = options.shouldSkipWrite;
	const fallbackStorage = options.fallbackStorage ?? createDefaultFallbackStorage(fallbackPrefix);

	let lastObservedFactory: IDBFactory | null = getCurrentIndexedDbFactory();
	let idbDisabledUntil = lastObservedFactory ? 0 : Number.POSITIVE_INFINITY;
	let loggedIdbFallback = !lastObservedFactory;
	let cachedIdbFactory: IDBFactory | null = null;
	let cachedDb: IDBDatabase | null = null;
	let cachedDbPromise: Promise<IDBDatabase> | null = null;
	let dbOpenGeneration = 0;

	const writtenFallbackKeys = new Set<string>();
	const memoryOnlyKeys = new Set<string>();
	const memoryCache = new Map<string, unknown>();
	const inFlightReads = new Map<string, Promise<unknown>>();

	if (!lastObservedFactory && logErrors) {
		console.error('indexedDB is unavailable. It will use localStorage.');
	}

	const resetConnection = (closeExisting: boolean): void => {
		dbOpenGeneration += 1;
		const existingDb = cachedDb;
		cachedDb = null;
		cachedDbPromise = null;
		cachedIdbFactory = null;
		if (closeExisting && existingDb) {
			try {
				existingDb.close();
			} catch {
			}
		}
	};

	const syncFactory = (): IDBFactory | null => {
		const factory = getCurrentIndexedDbFactory();
		if (factory !== lastObservedFactory) {
			resetConnection(true);
			idbDisabledUntil = factory ? 0 : Number.POSITIVE_INFINITY;
			lastObservedFactory = factory;
		}
		return factory;
	};

	const isIdbActive = (factory: IDBFactory | null): factory is IDBFactory => {
		return factory !== null && Date.now() >= idbDisabledUntil;
	};

	const handleIdbError = (err: unknown): void => {
		if (err instanceof IdbOpenAbortedError) return;
		if (isIdbQuotaError(err)) {
			if (logErrors) console.error('idb quota error', err);
			return;
		}
		idbDisabledUntil = Date.now() + retryCooldownMs;
		if (logErrors && !loggedIdbFallback) {
			loggedIdbFallback = true;
			console.error('idb error', err);
			console.error('indexedDB is unavailable. It will use localStorage.');
		}
	};

	const readFallbackJson = (fallbackKey: string): { found: boolean; value: unknown } => {
		try {
			const raw = fallbackStorage.getItem(fallbackKey);
			if (raw === null) return { found: false, value: undefined };
			return { found: true, value: JSON.parse(raw) as unknown };
		} catch {
			return { found: false, value: undefined };
		}
	};

	const removeFallbackItem = (fallbackKey: string): void => {
		writtenFallbackKeys.delete(fallbackKey);
		try {
			fallbackStorage.removeItem(fallbackKey);
		} catch {
		}
	};

	const getDb = (factory: IDBFactory): Promise<IDBDatabase> => {
		if (cachedDbPromise && cachedIdbFactory === factory) {
			return cachedDbPromise;
		}
		resetConnection(true);
		const generation = ++dbOpenGeneration;
		cachedIdbFactory = factory;
		const pending = new Promise<IDBDatabase>((resolve, reject) => {
			try {
				const req = factory.open(dbName, 1);
				req.onupgradeneeded = () => {
					if (!req.result.objectStoreNames.contains(storeName)) {
						req.result.createObjectStore(storeName);
					}
				};
				req.onsuccess = () => {
					let openedDb: IDBDatabase | null = null;
					try {
						openedDb = req.result;
						if (generation !== dbOpenGeneration) {
							try {
								openedDb.close();
							} catch {
							}
							reject(new IdbOpenAbortedError('IndexedDB open invalidated'));
							return;
						}
						if (!openedDb.objectStoreNames.contains(storeName)) {
							try {
								openedDb.close();
							} catch {
							}
							resetConnection(false);
							reject(new Error(`IndexedDB object store "${storeName}" is missing`));
							return;
						}
						const activeDb = openedDb;
						cachedDb = activeDb;
						activeDb.onversionchange = () => {
							if (cachedDb === activeDb) {
								resetConnection(true);
							} else {
								try {
									activeDb.close();
								} catch {
								}
							}
						};
						activeDb.onclose = () => {
							if (cachedDb === activeDb) {
								resetConnection(false);
							}
						};
						resolve(activeDb);
					} catch (err) {
						if (openedDb) {
							try {
								openedDb.close();
							} catch {
							}
						}
						if (generation === dbOpenGeneration) resetConnection(false);
						reject(err);
					}
				};
				req.onerror = () => {
					if (generation === dbOpenGeneration) resetConnection(false);
					reject(req.error ?? new Error('IndexedDB open failed'));
				};
				req.onblocked = () => {
					if (generation === dbOpenGeneration) resetConnection(false);
					reject(new IdbOpenAbortedError('IndexedDB open blocked'));
				};
			} catch (err) {
				if (generation === dbOpenGeneration) resetConnection(false);
				reject(err);
			}
		});
		if (generation === dbOpenGeneration) {
			cachedDbPromise = pending;
		}
		return pending;
	};

	const openTransaction = async (
		factory: IDBFactory,
		mode: IDBTransactionMode,
	): Promise<{ store: IDBObjectStore; tx: IDBTransaction }> => {
		let lastErr: unknown;
		for (let attempt = 0; attempt < 2; attempt++) {
			const db = await getDb(factory);
			try {
				const tx = db.transaction(storeName, mode);
				return { store: tx.objectStore(storeName), tx };
			} catch (err) {
				lastErr = err;
				if (cachedDb === db) {
					resetConnection(true);
				}
			}
		}
		throw lastErr ?? new Error('Failed to open IndexedDB transaction');
	};

	const rawGet = async (factory: IDBFactory, key: IDBValidKey): Promise<unknown> => {
		const { store } = await openTransaction(factory, 'readonly');
		return await new Promise<unknown>((resolve, reject) => {
			try {
				const req = store.get(key);
				req.onsuccess = () => resolve(req.result);
				req.onerror = () => reject(req.error ?? new Error('IndexedDB get failed'));
			} catch (err) {
				reject(err);
			}
		});
	};

	const runWriteOp = async (
		factory: IDBFactory,
		execute: (store: IDBObjectStore) => IDBRequest,
		errorLabel: string,
	): Promise<void> => {
		const { store, tx } = await openTransaction(factory, 'readwrite');
		const hasTxEvents = typeof tx.addEventListener === 'function';
		await new Promise<void>((resolve, reject) => {
			let settled = false;
			let reqErr: unknown;
			const finishOk = () => {
				if (settled) return;
				settled = true;
				resolve();
			};
			const finishErr = (err: unknown) => {
				if (settled) return;
				settled = true;
				reject(err);
			};
			if (hasTxEvents) {
				tx.addEventListener('complete', finishOk, { once: true });
				tx.addEventListener('abort', () => finishErr(tx.error ?? reqErr ?? new Error(`${errorLabel} aborted`)), { once: true });
				tx.addEventListener('error', () => finishErr(tx.error ?? reqErr ?? new Error(errorLabel)), { once: true });
			}
			try {
				const req = execute(store);
				req.onsuccess = () => {
					if (!hasTxEvents) finishOk();
				};
				req.onerror = () => {
					reqErr = req.error ?? new Error(errorLabel);
					if (!hasTxEvents) finishErr(reqErr);
				};
			} catch (err) {
				finishErr(err);
			}
		});
	};

	const rawSet = async (factory: IDBFactory, key: IDBValidKey, val: unknown): Promise<void> => {
		await runWriteOp(factory, (store) => store.put(val, key), 'IndexedDB put failed');
	};

	const rawDel = async (factory: IDBFactory, key: IDBValidKey): Promise<void> => {
		await runWriteOp(factory, (store) => store.delete(key), 'IndexedDB delete failed');
	};

	const rawClear = async (factory: IDBFactory): Promise<void> => {
		await runWriteOp(factory, (store) => store.clear(), 'IndexedDB clear failed');
	};

	const safeRawDel = async (factory: IDBFactory | null, key: IDBValidKey): Promise<void> => {
		if (!factory) return;
		try {
			await rawDel(factory, key);
		} catch {
		}
	};

	const get = async (key: IDBValidKey): Promise<unknown> => {
		const factory = syncFactory();
		const keyStr = String(key);
		if (memoryOnlyKeys.has(keyStr) && memoryCache.has(keyStr)) {
			return memoryCache.get(keyStr);
		}
		const pending = inFlightReads.get(keyStr);
		if (pending) {
			return await pending;
		}

		const readPromise = (async () => {
			const fallbackKey = `${fallbackPrefix}${keyStr}`;
			const initialFallback = readFallbackJson(fallbackKey);
			if (initialFallback.found) {
				return initialFallback.value;
			}
			if (isIdbActive(factory)) {
				try {
					const val = await rawGet(factory, key);
					idbDisabledUntil = 0;
					return val;
				} catch (err) {
					handleIdbError(err);
				}
			}
			return readFallbackJson(fallbackKey).value;
		})().finally(() => {
			inFlightReads.delete(keyStr);
		});

		inFlightReads.set(keyStr, readPromise);
		return await readPromise;
	};

	const set = async (key: IDBValidKey, val: unknown): Promise<void> => {
		if (shouldSkipWrite?.()) return;
		const factory = syncFactory();
		const keyStr = String(key);
		const fallbackKey = `${fallbackPrefix}${keyStr}`;
		let shouldClearStaleIdb = false;

		memoryCache.delete(keyStr);
		inFlightReads.delete(keyStr);

		if ((keyStr === 'emojisEtag' || keyStr === 'lastEmojisFetchedAt') && memoryOnlyKeys.has('emojis')) {
			removeFallbackItem(fallbackKey);
			await safeRawDel(factory, key);
			if (shouldSkipWrite?.()) return;
			memoryOnlyKeys.add(keyStr);
			memoryCache.set(keyStr, val);
			return;
		}

		if (isIdbActive(factory)) {
			try {
				await rawSet(factory, key, val);
				idbDisabledUntil = 0;
				memoryOnlyKeys.delete(keyStr);
				removeFallbackItem(fallbackKey);
				return;
			} catch (err) {
				handleIdbError(err);
				shouldClearStaleIdb = factory !== null && isIdbQuotaError(err);
			}
		}

		if (shouldSkipWrite?.()) return;

		let serialized: string | undefined;
		try {
			serialized = JSON.stringify(val);
		} catch (err) {
			if (swallowFallbackWriteError) return;
			throw err;
		}

		if (isRegenerableCacheKey(keyStr) && (serialized === undefined || getUtf8ByteLength(serialized) > maxFallbackBytes)) {
			memoryOnlyKeys.add(keyStr);
			removeFallbackItem(fallbackKey);
			memoryCache.set(keyStr, val);
			if (shouldClearStaleIdb) {
				await safeRawDel(factory, key);
			}
			if (keyStr === 'emojis') {
				memoryOnlyKeys.delete('emojisEtag');
				memoryOnlyKeys.delete('lastEmojisFetchedAt');
				memoryCache.delete('emojisEtag');
				memoryCache.delete('lastEmojisFetchedAt');
				removeFallbackItem(`${fallbackPrefix}emojisEtag`);
				removeFallbackItem(`${fallbackPrefix}lastEmojisFetchedAt`);
				await safeRawDel(factory, 'emojisEtag');
				await safeRawDel(factory, 'lastEmojisFetchedAt');
			}
			return;
		}

		memoryOnlyKeys.delete(keyStr);
		try {
			fallbackStorage.setItem(fallbackKey, serialized ?? 'null');
			writtenFallbackKeys.add(fallbackKey);
		} catch (err) {
			if (swallowFallbackWriteError) return;
			throw err;
		}

		if (shouldClearStaleIdb) {
			await safeRawDel(factory, key);
		}
	};

	const del = async (key: IDBValidKey): Promise<void> => {
		const factory = syncFactory();
		const keyStr = String(key);
		memoryOnlyKeys.delete(keyStr);
		memoryCache.delete(keyStr);
		inFlightReads.delete(keyStr);
		if (factory) {
			try {
				await rawDel(factory, key);
			} catch (err) {
				handleIdbError(err);
			}
		}
		removeFallbackItem(`${fallbackPrefix}${keyStr}`);
	};

	const clear = async (): Promise<void> => {
		const factory = syncFactory();
		memoryOnlyKeys.clear();
		memoryCache.clear();
		inFlightReads.clear();
		if (factory) {
			try {
				await rawClear(factory);
			} catch (err) {
				handleIdbError(err);
			}
		}
		if (typeof window !== 'undefined') {
			const fallbackKeys = new Set<string>(writtenFallbackKeys);
			try {
				for (const k of Object.keys(window.localStorage)) {
					if (k.startsWith(fallbackPrefix)) fallbackKeys.add(k);
				}
				if (typeof window.localStorage.key === 'function') {
					for (let i = 0; i < window.localStorage.length; i++) {
						const k = window.localStorage.key(i);
						if (k != null && k.startsWith(fallbackPrefix)) fallbackKeys.add(k);
					}
				}
			} catch {
			}
			for (const k of fallbackKeys) {
				removeFallbackItem(k);
			}
			writtenFallbackKeys.clear();
		}
	};

	const closeDb = (): void => {
		inFlightReads.clear();
		resetConnection(true);
	};

	const resetForTests = (): void => {
		inFlightReads.clear();
		memoryOnlyKeys.clear();
		memoryCache.clear();
		writtenFallbackKeys.clear();
		resetConnection(true);
		lastObservedFactory = getCurrentIndexedDbFactory();
		idbDisabledUntil = lastObservedFactory ? 0 : Number.POSITIVE_INFINITY;
		loggedIdbFallback = !lastObservedFactory;
	};

	return {
		get,
		set,
		del,
		clear,
		closeDb,
		resetForTests,
	};
}
