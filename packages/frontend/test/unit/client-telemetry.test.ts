/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
	PARI_CLIENT_HEADER,
	detectClientDeviceFormFactor,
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

		expect(resolvePariClientHeader('pakki', { nav: { standalone: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' } })).toBe('pakki-pwa-mobile');
		expect(resolvePariClientHeader('pakki', { nav: { standalone: false, userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' }, win: null, doc: null })).toBe('pakki-web-pc');
		expect(resolvePariClientHeader('classic', { nav: { standalone: true, userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' } })).toBe('classic-pwa-pc');
		expect(resolvePariClientHeader('classic', { nav: { standalone: false, userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) Mobile' }, win: null, doc: null })).toBe('classic-web-mobile');
	});

	test('detectClientDeviceFormFactor distinguishes PC, phone/tablet, iPadOS 13+, and touchscreen laptops without using viewport width', () => {
		// Desktop macOS
		expect(detectClientDeviceFormFactor({
			nav: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/130.0.0.0', maxTouchPoints: 0 },
			win: null,
		})).toBe('pc');

		// iPadOS 13+ Safari (Macintosh UA + multi-touch)
		expect(detectClientDeviceFormFactor({
			nav: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15', maxTouchPoints: 5 },
			win: null,
		})).toBe('mobile');

		// Android tablet / phone via UA
		expect(detectClientDeviceFormFactor({
			nav: { userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-X910) AppleWebKit/537.36 Chrome/130.0.0.0' },
			win: null,
		})).toBe('mobile');

		// Touchscreen Windows laptop (pointer: coarse + any-pointer: fine -> PC)
		expect(detectClientDeviceFormFactor({
			nav: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0', maxTouchPoints: 10 },
			win: {
				matchMedia: (q: string) => ({ matches: q === '(pointer: coarse)' || q === '(any-pointer: fine)' } as MediaQueryList),
			},
		})).toBe('pc');

		// Pure coarse-pointer tablet without fine pointer -> mobile
		expect(detectClientDeviceFormFactor({
			nav: { userAgent: 'Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36', maxTouchPoints: 5 },
			win: {
				matchMedia: (q: string) => ({ matches: q === '(pointer: coarse)' } as MediaQueryList),
			},
		})).toBe('mobile');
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
		expect((calls[0].init?.headers as Record<string, string>)[PARI_CLIENT_HEADER]).toBe('classic-web-pc');

		window.matchMedia = vi.fn((q: string) => ({ matches: q.includes('display-mode: standalone') }) as MediaQueryList);
		await misskeyApi('notes/create', { text: 'hello' } as never);
		expect((calls[1].init?.headers as Record<string, string>)[PARI_CLIENT_HEADER]).toBe('classic-pwa-pc');

		await misskeyApi('meta', {}, null);
		expect((calls[2].init?.headers as Record<string, string>)[PARI_CLIENT_HEADER]).toBeUndefined();

		await misskeyApiGet('get-online-users-count');
		expect(calls[3].init?.headers).toBeUndefined();
	});
});
