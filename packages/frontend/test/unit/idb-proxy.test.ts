/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { beforeEach, describe, expect, test, vi } from 'vitest';

const igetMock = vi.fn();
const isetMock = vi.fn();
const idelMock = vi.fn();
const iclearMock = vi.fn();

vi.mock('idb-keyval', () => ({
	get: (...args: unknown[]) => igetMock(...args),
	set: (...args: unknown[]) => isetMock(...args),
	del: (...args: unknown[]) => idelMock(...args),
	clear: (...args: unknown[]) => iclearMock(...args),
}));

describe('idb-proxy', () => {
	beforeEach(() => {
		vi.resetModules();
		igetMock.mockReset();
		isetMock.mockReset();
		idelMock.mockReset();
		iclearMock.mockReset();
		window.localStorage.clear();
		Object.defineProperty(window, 'indexedDB', {
			configurable: true,
			value: { open: vi.fn() },
		});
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
		expect(igetMock).toHaveBeenCalledTimes(1);
		deferred.resolve(secondCatalog);
		await expect(Promise.all([r1, r2])).resolves.toEqual([secondCatalog, secondCatalog]);

		const thirdCatalog = [{ name: 'fox' }];
		igetMock.mockResolvedValueOnce(thirdCatalog);
		await expect(idb.get('emojis')).resolves.toEqual(thirdCatalog);
		expect(igetMock).toHaveBeenCalledTimes(2);
	});
});
