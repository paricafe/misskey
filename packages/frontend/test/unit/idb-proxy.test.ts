/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { beforeEach, describe, expect, test, vi } from 'vitest';

type MockBehavior = {
	onGet?: (key: IDBValidKey) => Promise<unknown>;
	onSet?: (key: IDBValidKey, value: unknown) => Promise<void>;
	onDel?: (key: IDBValidKey) => Promise<void>;
	onClear?: () => Promise<void>;
};

let behavior: MockBehavior = {};
const igetMock = vi.fn();
const isetMock = vi.fn();
const idelMock = vi.fn();
const iclearMock = vi.fn();
const dbCloseMock = vi.fn();
let activeDb: {
	objectStoreNames: { contains: (name: string) => boolean };
	close: ReturnType<typeof vi.fn>;
	transaction: (storeName: string, mode: IDBTransactionMode) => unknown;
	onversionchange: (() => void) | null;
	onclose: (() => void) | null;
} | null = null;

function installFakeIndexedDb() {
	activeDb = {
		objectStoreNames: { contains: (name: string) => name === 'keyval' },
		close: dbCloseMock,
		onversionchange: null,
		onclose: null,
		transaction: () => {
			const listeners = new Map<string, Array<() => void>>();
			const tx = {
				error: null as unknown,
				addEventListener: (type: string, cb: () => void) => {
					const list = listeners.get(type) ?? [];
					list.push(cb);
					listeners.set(type, list);
				},
				emit: (type: string) => {
					for (const cb of listeners.get(type) ?? []) cb();
				},
				objectStore: () => ({
					get: (key: IDBValidKey) => {
						const req: { result?: unknown; error?: unknown; onsuccess: (() => void) | null; onerror: (() => void) | null } = {
							onsuccess: null,
							onerror: null,
						};
						Promise.resolve()
							.then(() => (behavior.onGet ? behavior.onGet(key) : igetMock(key)))
							.then(
								(val) => {
									req.result = val;
									req.onsuccess?.();
								},
								(err) => {
									req.error = err;
									req.onerror?.();
								},
							);
						return req;
					},
					put: (val: unknown, key: IDBValidKey) => {
						const req: { error?: unknown; onsuccess: (() => void) | null; onerror: (() => void) | null } = {
							onsuccess: null,
							onerror: null,
						};
						Promise.resolve()
							.then(() => (behavior.onSet ? behavior.onSet(key, val) : isetMock(key, val)))
							.then(
								() => {
									req.onsuccess?.();
									tx.emit('complete');
								},
								(err) => {
									req.error = err;
									tx.error = err;
									req.onerror?.();
									tx.emit('error');
								},
							);
						return req;
					},
					delete: (key: IDBValidKey) => {
						const req: { error?: unknown; onsuccess: (() => void) | null; onerror: (() => void) | null } = {
							onsuccess: null,
							onerror: null,
						};
						Promise.resolve()
							.then(() => (behavior.onDel ? behavior.onDel(key) : idelMock(key)))
							.then(
								() => {
									req.onsuccess?.();
									tx.emit('complete');
								},
								(err) => {
									req.error = err;
									tx.error = err;
									req.onerror?.();
									tx.emit('error');
								},
							);
						return req;
					},
					clear: () => {
						const req: { error?: unknown; onsuccess: (() => void) | null; onerror: (() => void) | null } = {
							onsuccess: null,
							onerror: null,
						};
						Promise.resolve()
							.then(() => (behavior.onClear ? behavior.onClear() : iclearMock()))
							.then(
								() => {
									req.onsuccess?.();
									tx.emit('complete');
								},
								(err) => {
									req.error = err;
									tx.error = err;
									req.onerror?.();
									tx.emit('error');
								},
							);
						return req;
					},
				}),
			};
			return tx;
		},
	};

	const openFn = vi.fn(() => {
		const req: {
			result: typeof activeDb;
			error: unknown;
			onupgradeneeded: (() => void) | null;
			onsuccess: (() => void) | null;
			onerror: (() => void) | null;
			onblocked: (() => void) | null;
		} = {
			result: activeDb,
			error: null,
			onupgradeneeded: null,
			onsuccess: null,
			onerror: null,
			onblocked: null,
		};
		queueMicrotask(() => req.onsuccess?.());
		return req;
	});

	Object.defineProperty(window, 'indexedDB', {
		configurable: true,
		value: { open: openFn },
	});
	return openFn;
}

describe('idb-proxy', () => {
	beforeEach(() => {
		vi.resetModules();
		behavior = {};
		igetMock.mockReset();
		isetMock.mockReset();
		idelMock.mockReset();
		iclearMock.mockReset();
		dbCloseMock.mockReset();
		window.localStorage.clear();
		installFakeIndexedDb();
	});

	test('reads directly from IndexedDB without writing an idb-test probe key', async () => {
		igetMock.mockResolvedValueOnce([{ name: 'cat' }]);
		const idb = await import('@/utility/idb-proxy.js');

		await expect(idb.get('emojis')).resolves.toEqual([{ name: 'cat' }]);
		expect(igetMock).toHaveBeenCalledWith('emojis');
		expect(isetMock).not.toHaveBeenCalled();
	});

	test('falls back lazily to localStorage when an IndexedDB operation fails', async () => {
		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			igetMock.mockRejectedValueOnce(new Error('IDB blocked'));

			const idb = await import('@/utility/idb-proxy.js');

			await expect(idb.get('emojis')).resolves.toBeUndefined();
			await idb.set('lastEmojisFetchedAt', 12345);
			expect(isetMock).not.toHaveBeenCalled();
			expect(window.localStorage.getItem('idbfallback::lastEmojisFetchedAt')).toBe('12345');

			await idb.del('lastEmojisFetchedAt');
			expect(window.localStorage.getItem('idbfallback::lastEmojisFetchedAt')).toBeNull();
			expect(idelMock).toHaveBeenCalledWith('lastEmojisFetchedAt');
		} finally {
			errorSpy.mockRestore();
		}
	});

	test('reads latest fallback value immediately after QuotaExceededError and clears both stores on clear()', async () => {
		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			const quotaError = new DOMException('Quota exceeded', 'QuotaExceededError');
			isetMock.mockRejectedValueOnce(quotaError);
			igetMock.mockResolvedValue({ token: 'stale-idb-token' });
			const idb = await import('@/utility/idb-proxy.js');

			await idb.set('accounts', { token: 'fresh-token' });
			expect(idelMock).toHaveBeenCalledWith('accounts');
			await expect(idb.get('accounts')).resolves.toEqual({ token: 'fresh-token' });

			await expect(idb.get('otherKey')).resolves.toEqual({ token: 'stale-idb-token' });

			isetMock.mockResolvedValueOnce(undefined);
			await idb.set('accounts', { token: 'idb-restored-token' });
			expect(window.localStorage.getItem('idbfallback::accounts')).toBeNull();

			isetMock.mockRejectedValueOnce(quotaError);
			await idb.set('emojis', [{ name: 'cat' }]);
			iclearMock.mockResolvedValueOnce(undefined);
			await idb.clear();

			expect(iclearMock).toHaveBeenCalledTimes(1);
			expect(window.localStorage.getItem('idbfallback::emojis')).toBeNull();
		} finally {
			errorSpy.mockRestore();
		}
	});

	test('preserves existing IndexedDB data if both IndexedDB and localStorage hit QuotaExceededError', async () => {
		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
		const setItemSpy = vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
			throw new DOMException('localStorage quota exceeded', 'QuotaExceededError');
		});
		try {
			const quotaError = new DOMException('IDB quota exceeded', 'QuotaExceededError');
			isetMock.mockRejectedValueOnce(quotaError);
			igetMock.mockResolvedValue({ token: 'existing-token' });

			const idb = await import('@/utility/idb-proxy.js');

			await expect(idb.set('accounts', { token: 'new-token' })).rejects.toThrow();
			expect(idelMock).not.toHaveBeenCalled();
			await expect(idb.get('accounts')).resolves.toEqual({ token: 'existing-token' });
		} finally {
			setItemSpy.mockRestore();
			errorSpy.mockRestore();
		}
	});

	test('skips dumping oversized regenerable cache blobs into localStorage, purges stale IDB on quota error, preserves durable device state, and retries IndexedDB after cooldown', async () => {
		vi.useFakeTimers();
		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			const quotaError = new DOMException('IDB quota exceeded', 'QuotaExceededError');
			isetMock.mockRejectedValueOnce(quotaError);
			const idb = await import('@/utility/idb-proxy.js');

			const hugeCatalog = Array.from({ length: 2000 }, (_, i) => ({
				name: `custom_emoji_${i}`,
				url: `https://cdn.example.com/emojis/custom_emoji_${i}.webp`,
			}));
			await expect(idb.set('emojis', hugeCatalog)).resolves.toBeUndefined();
			expect(window.localStorage.getItem('idbfallback::emojis')).toBeNull();
			expect(idelMock).toHaveBeenCalledWith('emojis');
			await expect(idb.get('emojis')).resolves.toEqual(hugeCatalog);

			await idb.set('emojisEtag', 'W/"new-etag"');
			await idb.set('lastEmojisFetchedAt', 55555);
			expect(window.localStorage.getItem('idbfallback::emojisEtag')).toBeNull();
			expect(window.localStorage.getItem('idbfallback::lastEmojisFetchedAt')).toBeNull();
			expect(isetMock).not.toHaveBeenCalledWith('emojisEtag', 'W/"new-etag"');
			await expect(idb.get('emojisEtag')).resolves.toBe('W/"new-etag"');

			isetMock.mockRejectedValueOnce(new Error('IDB transient disconnect'));
			const largeDurableDeviceState = {
				accountTokens: { 'example.com/u1': 'tok-secret-1', 'example.com/u2': 'tok-secret-2' },
				additionalUnicodeEmojiIndexes: { 'ja-JP': { house: ['x'.repeat(150_000)] } },
			};
			await expect(idb.set('pizzax::base', largeDurableDeviceState)).resolves.toBeUndefined();
			expect(window.localStorage.getItem('idbfallback::pizzax::base')).not.toBeNull();

			isetMock.mockResolvedValue(undefined);
			await vi.advanceTimersByTimeAsync(31_000);
			await expect(idb.set('emojis', [{ name: 'small' }])).resolves.toBeUndefined();
			await expect(idb.set('lastEmojisFetchedAt', 99999)).resolves.toBeUndefined();
			expect(isetMock).toHaveBeenCalledWith('lastEmojisFetchedAt', 99999);
			expect(window.localStorage.getItem('idbfallback::lastEmojisFetchedAt')).toBeNull();
		} finally {
			errorSpy.mockRestore();
			vi.useRealTimers();
		}
	});

	test('does not retain values in memoryCache during normal IndexedDB mode while coalescing concurrent reads', async () => {
		const idb = await import('@/utility/idb-proxy.js');
		const firstCatalog = [{ name: 'cat' }];
		const secondCatalog = [{ name: 'dog' }];
		isetMock.mockResolvedValue(undefined);
		await idb.set('emojis', firstCatalog);

		const deferred = Promise.withResolvers<unknown>();
		igetMock.mockReturnValueOnce(deferred.promise);
		const r1 = idb.get('emojis');
		const r2 = idb.get('emojis');
		await vi.waitFor(() => expect(igetMock).toHaveBeenCalledTimes(1));
		deferred.resolve(secondCatalog);
		await expect(Promise.all([r1, r2])).resolves.toEqual([secondCatalog, secondCatalog]);

		const thirdCatalog = [{ name: 'fox' }];
		igetMock.mockResolvedValueOnce(thirdCatalog);
		await expect(idb.get('emojis')).resolves.toEqual(thirdCatalog);
		expect(igetMock).toHaveBeenCalledTimes(2);
	});

	test('closes cached connection on versionchange and reopens on next access', async () => {
		const openFn = installFakeIndexedDb();
		igetMock.mockResolvedValueOnce('first').mockResolvedValueOnce('second');
		const idb = await import('@/utility/idb-proxy.js');

		await expect(idb.get('k')).resolves.toBe('first');
		expect(openFn).toHaveBeenCalledTimes(1);

		activeDb?.onversionchange?.();
		expect(dbCloseMock).toHaveBeenCalledTimes(1);

		await expect(idb.get('k')).resolves.toBe('second');
		expect(openFn).toHaveBeenCalledTimes(2);
	});
});
