/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const misskeyApiMock = vi.fn();

vi.mock('@/utility/misskey-api.js', () => ({
	misskeyApi: (...args: unknown[]) => misskeyApiMock(...args),
}));

describe('instance metadata caching', () => {
	beforeEach(() => {
		vi.resetModules();
		misskeyApiMock.mockReset();
		window.localStorage.clear();
		window.document.body.innerHTML = '';
		window.document.getElementById('misskey_meta')?.remove();
	});

	afterEach(() => {
		vi.useRealTimers();
		window.document.getElementById('misskey_meta')?.remove();
	});

	function injectHtmlMeta(meta: Record<string, unknown>, generatedAt: number) {
		const script = window.document.createElement('script');
		script.type = 'application/json';
		script.id = 'misskey_meta';
		script.dataset.generatedAt = String(generatedAt);
		script.textContent = JSON.stringify(meta);
		window.document.head.appendChild(script);
	}

	test('adopts newer server HTML meta even when client clock is ahead of server clock', async () => {
		vi.useFakeTimers();
		const serverT1 = 1_700_000_000_000;
		const serverT2 = serverT1 + 60_000;
		const fastClientNow = serverT1 + 3_600_000;
		vi.setSystemTime(fastClientNow);

		window.localStorage.setItem('instance', JSON.stringify({ version: '1.0.0', name: 'Old' }));
		window.localStorage.setItem('instanceHtmlGeneratedAt', String(serverT1));
		window.localStorage.setItem('instanceApiFetchedAt', String(fastClientNow));
		injectHtmlMeta({ version: '1.1.0', name: 'New' }, serverT2);

		const { instance, fetchInstance } = await import('@/instance.js');
		expect(instance.version).toBe('1.1.0');
		expect(instance.name).toBe('New');

		const fetched = await fetchInstance();
		expect(fetched.version).toBe('1.1.0');
		expect(misskeyApiMock).not.toHaveBeenCalled();
	});

	test('does not let older server HTML overwrite newer cached server HTML', async () => {
		const serverT2 = 1_700_000_120_000;
		const serverT1 = 1_700_000_060_000;

		window.localStorage.setItem('instance', JSON.stringify({ version: '1.1.0', name: 'Newer' }));
		window.localStorage.setItem('instanceHtmlGeneratedAt', String(serverT2));
		window.localStorage.setItem('instanceApiFetchedAt', String(Date.now()));
		injectHtmlMeta({ version: '1.0.0', name: 'Stale' }, serverT1);

		const { instance } = await import('@/instance.js');
		expect(instance.version).toBe('1.1.0');
		expect(instance.name).toBe('Newer');
	});

	test('recovers cleanly from corrupted localStorage instance JSON', async () => {
		window.localStorage.setItem('instance', '{invalid json');
		window.localStorage.setItem('instanceCachedAt', String(Date.now()));
		injectHtmlMeta({ version: '2.0.0', name: 'Recovered' }, 1_700_000_000_000);

		const { instance } = await import('@/instance.js');
		expect(instance.version).toBe('2.0.0');
		expect(instance.name).toBe('Recovered');
	});
});
