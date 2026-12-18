/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
	PARI_CLIENT_HEADER,
	isStandalonePwa,
	resolvePariClientHeader,
} from '@@/js/client-telemetry.js';

const mocks = vi.hoisted(() => ({
	account: {
		id: 'me-1',
		token: 'native-token-1',
		achievements: [] as Array<{ name: string }>,
		policies: {
			chatAvailability: 'available',
		},
	},
}));

vi.mock('@@/js/config.js', () => ({
	apiUrl: 'https://pari.example/api',
}));

vi.mock('@/i.js', () => ({
	get $i() {
		return mocks.account;
	},
}));

import { misskeyApi, misskeyApiGet } from '@/utility/misskey-api.js';

describe('client-telemetry and Classic Vue request headers', () => {
	const originalFetch = window.fetch;
	const originalMatchMedia = window.matchMedia;

	beforeEach(() => {
		mocks.account.token = 'native-token-1';
	});

	afterEach(() => {
		window.fetch = originalFetch;
		window.matchMedia = originalMatchMedia;
	});

	test('detects standalone PWA across iOS navigator.standalone, W3C display-mode, and Android TWA referrer', () => {
		expect(isStandalonePwa({
			nav: { standalone: true },
			win: { matchMedia: () => ({ matches: false } as MediaQueryList) },
			doc: { referrer: '' },
		})).toBe(true);

		expect(isStandalonePwa({
			nav: { standalone: false },
			win: { matchMedia: () => ({ matches: true } as MediaQueryList) },
			doc: { referrer: '' },
		})).toBe(true);

		expect(isStandalonePwa({
			nav: {},
			win: { matchMedia: () => ({ matches: false } as MediaQueryList) },
			doc: { referrer: 'android-app://cafe.pari.twa/' },
		})).toBe(true);

		expect(isStandalonePwa({
			nav: { standalone: false },
			win: { matchMedia: () => ({ matches: false } as MediaQueryList) },
			doc: { referrer: 'https://pari.example/' },
		})).toBe(false);

		expect(isStandalonePwa({
			nav: {},
			win: {
				matchMedia: () => {
					throw new Error('unsupported');
				},
			},
			doc: { referrer: '' },
		})).toBe(false);

		expect(resolvePariClientHeader('pakki', { nav: { standalone: true } })).toBe('pakki-pwa');
		expect(resolvePariClientHeader('pakki', { nav: { standalone: false }, win: null, doc: null })).toBe('pakki-web');
		expect(resolvePariClientHeader('classic', { nav: { standalone: true } })).toBe('classic-pwa');
		expect(resolvePariClientHeader('classic', { nav: { standalone: false }, win: null, doc: null })).toBe('classic-web');
	});

	test('attaches X-Pari-Client on authenticated misskeyApi POST requests only and omits it on unauthenticated or GET requests', async () => {
		const calls: Array<{ url: string; init?: RequestInit }> = [];
		window.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			calls.push({ url: String(input), init });
			return new Response(JSON.stringify({ ok: true }), {
				status: 200,
				headers: { 'Content-Type': 'application/json' },
			});
		}) as typeof window.fetch;

		window.matchMedia = vi.fn().mockReturnValue({ matches: false });
		await misskeyApi('i', {});
		expect((calls[0].init?.headers as Record<string, string>)[PARI_CLIENT_HEADER]).toBe('classic-web');

		window.matchMedia = vi.fn().mockReturnValue({ matches: true });
		await misskeyApi('notes/create', { text: 'hello' } as never);
		expect((calls[1].init?.headers as Record<string, string>)[PARI_CLIENT_HEADER]).toBe('classic-pwa');

		await misskeyApi('meta', {}, null);
		expect((calls[2].init?.headers as Record<string, string>)[PARI_CLIENT_HEADER]).toBeUndefined();

		await misskeyApiGet('get-online-users-count');
		expect(calls[3].init?.headers).toBeUndefined();
	});
});
