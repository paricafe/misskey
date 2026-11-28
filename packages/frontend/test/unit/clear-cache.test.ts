/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { beforeEach, describe, expect, test, vi } from 'vitest';

const delMock = vi.fn().mockResolvedValue(undefined);
const misskeyApiGetMock = vi.fn().mockResolvedValue(undefined);
const fetchInstanceMock = vi.fn().mockResolvedValue({});
const fetchCustomEmojisMock = vi.fn().mockResolvedValue(undefined);
const unisonReloadMock = vi.fn();
const waitingMock = vi.fn();
const clearThemeMock = vi.fn();

vi.mock('@/utility/idb-proxy.js', () => ({
	del: (...args: unknown[]) => delMock(...args),
}));
vi.mock('@/utility/misskey-api.js', () => ({
	misskeyApiGet: (...args: unknown[]) => misskeyApiGetMock(...args),
}));
vi.mock('@/instance.js', () => ({
	fetchInstance: (...args: unknown[]) => fetchInstanceMock(...args),
}));
vi.mock('@/custom-emojis.js', () => ({
	fetchCustomEmojis: (...args: unknown[]) => fetchCustomEmojisMock(...args),
}));
vi.mock('@/utility/unison-reload.js', () => ({
	unisonReload: (...args: unknown[]) => unisonReloadMock(...args),
}));
vi.mock('@/os.js', () => ({
	waiting: (...args: unknown[]) => waitingMock(...args),
}));
vi.mock('@/theme.js', () => ({
	clearAppliedThemeCache: (...args: unknown[]) => clearThemeMock(...args),
}));

describe('clearCache', () => {
	beforeEach(() => {
		vi.resetModules();
		delMock.mockClear();
		misskeyApiGetMock.mockClear();
		fetchInstanceMock.mockClear();
		fetchCustomEmojisMock.mockClear();
		unisonReloadMock.mockClear();
		waitingMock.mockClear();
		clearThemeMock.mockClear();
		window.localStorage.clear();
	});

	test('clears instance keys, IndexedDB emoji keys, notifies SW, refreshes data, then reloads', async () => {
		window.localStorage.setItem('instance', '{}');
		window.localStorage.setItem('instanceHtmlGeneratedAt', '100');
		window.localStorage.setItem('instanceApiFetchedAt', '200');
		const postMessage = vi.fn((_msg: unknown, ports?: MessagePort[]) => {
			ports?.[0]?.postMessage('cleared');
		});
		Object.defineProperty(navigator, 'serviceWorker', {
			configurable: true,
			value: {
				getRegistration: vi.fn().mockResolvedValue({ active: { postMessage } }),
			},
		});

		const { clearCache } = await import('@/utility/clear-cache.js');
		await clearCache();

		expect(window.localStorage.getItem('instance')).toBeNull();
		expect(window.localStorage.getItem('instanceHtmlGeneratedAt')).toBeNull();
		expect(window.localStorage.getItem('instanceApiFetchedAt')).toBeNull();
		expect(delMock).toHaveBeenCalledWith('emojis');
		expect(delMock).toHaveBeenCalledWith('lastEmojisFetchedAt');
		expect(postMessage).toHaveBeenCalledWith('clear', expect.any(Array));
		expect(misskeyApiGetMock).toHaveBeenCalledWith('clear-browser-cache', {});
		expect(fetchInstanceMock).toHaveBeenCalledWith(true);
		expect(fetchCustomEmojisMock).toHaveBeenCalledWith(true);
		expect(unisonReloadMock).toHaveBeenCalledTimes(1);
	});
});
