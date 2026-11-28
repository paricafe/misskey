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
});
