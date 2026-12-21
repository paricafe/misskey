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
import { resetPwaInstallCaptureForTests } from '@@/js/pwa-install.js';
import {
	isCleanRootNavigation,
	isEligibleForAppShellFallback,
} from '../../../sw/src/scripts/navigation-shell.js';

const VALID_TICKET = 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';

function setStandaloneDisplayMode(standalone: boolean): void {
	Object.defineProperty(window, 'matchMedia', {
		configurable: true,
		writable: true,
		value: vi.fn((query: string) => ({
			matches: standalone && query === '(display-mode: standalone)',
			media: query,
			onchange: null,
			addListener: vi.fn(),
			removeListener: vi.fn(),
			addEventListener: vi.fn(),
			removeEventListener: vi.fn(),
			dispatchEvent: vi.fn(),
		})),
	});
}

describe('pwa-handoff client helpers', () => {
	beforeEach(() => {
		resetPwaInstallCaptureForTests();
		window.localStorage.clear();
		window.history.replaceState(null, '', '/');
		setStandaloneDisplayMode(false);
	});

	afterEach(() => {
		resetPwaInstallCaptureForTests();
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

	test('consumes handoff ticket on first standalone PWA launch, persists account/ui/version, and cleans URL', async () => {
		setStandaloneDisplayMode(true);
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

	test('refuses to consume handoff ticket in a regular browser tab and still strips the query parameter', async () => {
		setStandaloneDisplayMode(false);
		window.history.replaceState(null, '', `/?pwa_handoff=${VALID_TICKET}`);
		const fetchImpl = vi.fn();
		const replaceLocation = vi.fn();

		const handled = await resolvePwaHandoffOnBoot({
			fetchImpl: fetchImpl as unknown as FetchFn,
			replaceLocation,
		});

		expect(handled).toBe(false);
		expect(window.location.search).toBe('');
		expect(window.localStorage.getItem('account')).toBeNull();
		expect(fetchImpl).not.toHaveBeenCalled();
		expect(replaceLocation).not.toHaveBeenCalled();
	});

	test('skips network call when already signed in while still stripping query parameter', async () => {
		setStandaloneDisplayMode(true);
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

	test('excludes pwa_handoff navigations from SW clean app-shell capture and cached fallback', () => {
		const origin = 'https://pari.cafe';
		expect(isCleanRootNavigation(new URL('https://pari.cafe/'), origin)).toBe(true);
		expect(isEligibleForAppShellFallback(new URL('https://pari.cafe/'), origin)).toBe(true);

		const handoffUrl = new URL(`https://pari.cafe/?pwa_handoff=${VALID_TICKET}`);
		expect(isCleanRootNavigation(handoffUrl, origin)).toBe(false);
		expect(isEligibleForAppShellFallback(handoffUrl, origin)).toBe(false);
	});
});
