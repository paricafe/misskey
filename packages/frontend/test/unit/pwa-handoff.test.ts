/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
	buildInstallPwaUrl,
	requestPwaHandoffAndNavigate,
	resolvePwaHandoffOnBoot,
} from '@@/js/pwa-handoff.js';
import type { FetchFn } from '@@/js/pwa-handoff.js';

const VALID_TICKET = 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';

describe('pwa-handoff client helpers', () => {
	beforeEach(() => {
		window.localStorage.clear();
		window.history.replaceState(null, '', '/');
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	test('requests a handoff ticket and navigates to /install-pwa with theme and lang', async () => {
		const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ ticket: VALID_TICKET, expiresIn: 300 }), { status: 200 }));
		const navigate = vi.fn();

		const ok = await requestPwaHandoffAndNavigate({
			token: 'session-token',
			ui: 'pakki',
			colorScheme: 'dark',
			lang: 'zh-CN',
			fetchImpl: fetchImpl as unknown as FetchFn,
			navigate,
		});

		expect(ok).toBe(true);
		expect(fetchImpl).toHaveBeenCalledOnce();
		expect(navigate).toHaveBeenCalledWith(buildInstallPwaUrl({
			ticket: VALID_TICKET,
			theme: 'dark',
			lang: 'zh-CN',
		}));
	});

	test('consumes handoff ticket on first launch, persists account/ui/version, and cleans URL', async () => {
		window.history.replaceState(null, '', `/?pwa_handoff=${VALID_TICKET}`);
		const fetchImpl = vi.fn()
			.mockResolvedValueOnce(new Response(JSON.stringify({
				token: 'restored-token',
				ui: 'pakki',
				colorScheme: 'dark',
			}), { status: 200 }))
			.mockResolvedValueOnce(new Response(JSON.stringify({
				id: 'u1',
				username: 'alice',
			}), { status: 200 }));
		const replaceLocation = vi.fn();

		const handled = await resolvePwaHandoffOnBoot({
			currentVersion: '2026.12.0-pari.53',
			fetchImpl: fetchImpl as unknown as FetchFn,
			replaceLocation,
		});

		expect(handled).toBe(true);
		expect(window.location.search).toBe('');
		expect(JSON.parse(window.localStorage.getItem('account') ?? '{}')).toEqual({
			id: 'u1',
			username: 'alice',
			token: 'restored-token',
		});
		expect(window.localStorage.getItem('ui')).toBe('pakki');
		expect(window.localStorage.getItem('colorScheme')).toBe('dark');
		expect(window.localStorage.getItem('lastVersion')).toBe('2026.12.0-pari.53');
		expect(replaceLocation).toHaveBeenCalledWith('/');
	});

	test('skips network call when already signed in while still stripping query parameter', async () => {
		window.localStorage.setItem('account', JSON.stringify({ id: 'u1', token: 'existing' }));
		window.history.replaceState(null, '', `/?pwa_handoff=${VALID_TICKET}`);
		const fetchImpl = vi.fn();
		const replaceLocation = vi.fn();

		const handled = await resolvePwaHandoffOnBoot({
			fetchImpl: fetchImpl as unknown as FetchFn,
			replaceLocation,
		});

		expect(handled).toBe(false);
		expect(window.location.search).toBe('');
		expect(fetchImpl).not.toHaveBeenCalled();
		expect(replaceLocation).not.toHaveBeenCalled();
	});
});
