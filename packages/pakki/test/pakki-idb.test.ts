/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { closeCachedKeyvalDb, idbGet, resetSigningOutForTests } from '@/runtime/idb.js';

type FakeOpenRequest = {
	result: FakeDb;
	onupgradeneeded: (() => void) | null;
	onsuccess: (() => void) | null;
	onerror: (() => void) | null;
	onblocked: (() => void) | null;
};

type FakeDb = {
	objectStoreNames: { contains: (name: string) => boolean };
	close: ReturnType<typeof vi.fn>;
	transaction: ReturnType<typeof vi.fn>;
	onversionchange: (() => void) | null;
	onclose: (() => void) | null;
};

function createFakeDb(value: unknown = 'ok', hasStore = true): FakeDb {
	return {
		objectStoreNames: { contains: (name: string) => hasStore && name === 'keyval' },
		close: vi.fn(),
		transaction: vi.fn(() => ({
			objectStore: () => ({
				get: () => {
					const req: { result?: unknown; onsuccess: (() => void) | null; onerror: (() => void) | null } = {
						onsuccess: null,
						onerror: null,
					};
					queueMicrotask(() => {
						req.result = value;
						req.onsuccess?.();
					});
					return req;
				},
			}),
		})),
		onversionchange: null,
		onclose: null,
	};
}

describe('pakki runtime idb connection lifecycle', () => {
	const originalIndexedDb = window.indexedDB;

	afterEach(() => {
		resetSigningOutForTests();
		Object.defineProperty(window, 'indexedDB', {
			configurable: true,
			writable: true,
			value: originalIndexedDb,
		});
		window.localStorage.clear();
	});

	test('closes stale connection when closeCachedKeyvalDb is called while open is in flight', async () => {
		const requests: FakeOpenRequest[] = [];
		const db1 = createFakeDb('v1');
		const db2 = createFakeDb('v2');
		const dbs = [db1, db2];

		Object.defineProperty(window, 'indexedDB', {
			configurable: true,
			writable: true,
			value: {
				open: vi.fn(() => {
					const req: FakeOpenRequest = {
						result: dbs.shift()!,
						onupgradeneeded: null,
						onsuccess: null,
						onerror: null,
						onblocked: null,
					};
					requests.push(req);
					return req;
				}),
			},
		});

		const firstGet = idbGet('k1');
		expect(requests).toHaveLength(1);

		closeCachedKeyvalDb();
		const secondGet = idbGet('k2');
		expect(requests).toHaveLength(2);

		// Late success from invalidated first open must close db1 and not clobber second open
		requests[0].onsuccess?.();
		expect(db1.close).toHaveBeenCalledTimes(1);
		expect(await firstGet).toBeUndefined();

		requests[1].onsuccess?.();
		expect(await secondGet).toBe('v2');
		expect(db2.close).not.toHaveBeenCalled();

		// Cached singleton must still point to db2
		expect(await idbGet('k3')).toBe('v2');
		expect(requests).toHaveLength(2);
	});

	test('closes connection if onsuccess fires after onblocked', async () => {
		const requests: FakeOpenRequest[] = [];
		const db1 = createFakeDb('blocked');
		const db2 = createFakeDb('recovered');
		const dbs = [db1, db2];

		Object.defineProperty(window, 'indexedDB', {
			configurable: true,
			writable: true,
			value: {
				open: vi.fn(() => {
					const req: FakeOpenRequest = {
						result: dbs.shift()!,
						onupgradeneeded: null,
						onsuccess: null,
						onerror: null,
						onblocked: null,
					};
					requests.push(req);
					return req;
				}),
			},
		});

		const blockedGet = idbGet('k1');
		requests[0].onblocked?.();
		expect(await blockedGet).toBeUndefined();

		requests[0].onsuccess?.();
		expect(db1.close).toHaveBeenCalledTimes(1);

		const nextGet = idbGet('k2');
		expect(requests).toHaveLength(2);
		requests[1].onsuccess?.();
		expect(await nextGet).toBe('recovered');
	});

	test('does not poison cachedDbPromise when open fails synchronously', async () => {
		let attempt = 0;
		const dbOk = createFakeDb('after-retry');

		Object.defineProperty(window, 'indexedDB', {
			configurable: true,
			writable: true,
			value: {
				open: vi.fn(() => {
					attempt += 1;
					const req: FakeOpenRequest = {
						result: dbOk,
						onupgradeneeded: null,
						onsuccess: null,
						onerror: null,
						onblocked: null,
					};
					if (attempt === 1) {
						throw new Error('sync open failure');
					}
					queueMicrotask(() => req.onsuccess?.());
					return req;
				}),
			},
		});

		expect(await idbGet('k1')).toBeUndefined();
		expect(await idbGet('k2')).toBe('after-retry');
		expect(attempt).toBe(2);
	});
});
