/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';

const BOOT_JS_PATH = path.resolve(import.meta.dirname, '../../public/loader/boot.js');
const BOOT_JS_RAW = fs.readFileSync(BOOT_JS_PATH, 'utf8');

function runBootLoader(opts: {
	readyState: DocumentReadyState;
	clientCss?: string[];
	clientEntry?: string;
	pakkiEntry?: string | null;
	pakkiCss?: string[];
	customCss?: string;
	version?: string;
}): void {
	Object.defineProperty(document, 'readyState', {
		value: opts.readyState,
		configurable: true,
	});
	if (opts.customCss != null) {
		localStorage.setItem('customCss', opts.customCss);
	}
	// Replace dynamic import() with a resolved promise so jsdom doesn't try to load real app chunks.
	const script = BOOT_JS_RAW.replace('await import(appEntryUrl)', 'await Promise.resolve()');
	const fn = new Function(
		'LANGS',
		'VERSION',
		'CLIENT_ENTRY',
		'CLIENT_PRELOADS',
		'CLIENT_CSS',
		'PAKKI_ENTRY',
		'PAKKI_PRELOADS',
		'PAKKI_CSS',
		script,
	);
	fn(
		['en-US', 'ja-JP'],
		opts.version ?? '2026.12.0-pari.36',
		opts.clientEntry ?? 'scripts/app.js',
		[],
		opts.clientCss ?? ['assets/app.css'],
		opts.pakkiEntry ?? null,
		[],
		opts.pakkiCss ?? [],
	);
}

afterEach(() => {
	document.head.innerHTML = '';
	document.body.innerHTML = '';
	document.documentElement.className = '';
	document.documentElement.removeAttribute('data-ui');
	document.documentElement.removeAttribute('data-color-scheme');
	document.documentElement.removeAttribute('data-pakki-contrast');
	document.documentElement.removeAttribute('data-pakki-font');
	document.documentElement.style.cssText = '';
	localStorage.clear();
	sessionStorage.clear();
	delete (window as Window & { __MISSKEY_BOOT_CSS_READY__?: unknown }).__MISSKEY_BOOT_CSS_READY__;
	window.onerror = null;
	window.onunhandledrejection = null;
	Object.defineProperty(document, 'readyState', {
		value: 'complete',
		configurable: true,
	});
	vi.restoreAllMocks();
});

describe('boot.js stylesheet ordering and error handling', () => {
	test('inserts official stylesheets before user customCss even when boot runs during loading state', async () => {
		const happySettings = (window as unknown as {
			happyDOM?: { settings?: { handleDisabledFileLoadingAsSuccess?: boolean } };
		}).happyDOM?.settings;
		const prevHandleAsSuccess = happySettings?.handleDisabledFileLoadingAsSuccess;
		if (happySettings) happySettings.handleDisabledFileLoadingAsSuccess = true;
		try {
			runBootLoader({
				readyState: 'loading',
				clientCss: ['assets/base.css', 'assets/theme.css'],
				customCss: 'body { color: hotpink; }',
			});

			const customStyle = document.head.querySelector('style[data-misskey-custom-css="true"]');
			expect(customStyle).not.toBeNull();
			expect(document.head.querySelectorAll('link[rel="stylesheet"]')).toHaveLength(0);

			Object.defineProperty(document, 'readyState', { value: 'interactive', configurable: true });
			window.dispatchEvent(new Event('DOMContentLoaded'));

			const links = Array.from(document.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'));
			expect(links).toHaveLength(2);
			for (const link of links) {
				expect(link.compareDocumentPosition(customStyle!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
			}

			for (const link of links) {
				link.dispatchEvent(new Event('load'));
			}
			const result = await (window as Window & { __MISSKEY_BOOT_CSS_READY__?: Promise<{ ok: boolean; timedOut: boolean; failedUrls: string[] }> }).__MISSKEY_BOOT_CSS_READY__;
			expect(result).toEqual({ ok: true, timedOut: false, failedUrls: [] });
		} finally {
			if (happySettings) happySettings.handleDisabledFileLoadingAsSuccess = prevHandleAsSuccess;
		}
	});

	test('surfaces CSS_LOAD boot error and resolves ok=false when stylesheet fails without build mismatch', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			if (url.endsWith('/api/meta')) {
				return new Response(JSON.stringify({ version: '2026.12.0-pari.36' }), {
					status: 200,
					headers: { 'Content-Type': 'application/json' },
				});
			}
			return new Response('not found', { status: 404 });
		});

		runBootLoader({
			readyState: 'complete',
			clientCss: ['assets/broken.css'],
		});

		const link = document.head.querySelector<HTMLLinkElement>('link[rel="stylesheet"]');
		expect(link).not.toBeNull();
		link!.dispatchEvent(new Event('error'));

		const result = await (window as Window & { __MISSKEY_BOOT_CSS_READY__?: Promise<{ ok: boolean; timedOut: boolean; failedUrls: string[] }> }).__MISSKEY_BOOT_CSS_READY__;
		expect(result).toEqual({
			ok: false,
			timedOut: false,
			failedUrls: ['/vite/assets/broken.css'],
		});
		expect(document.body.textContent).toContain('CSS_LOAD');
		expect(document.body.textContent).toContain('/vite/assets/broken.css');
	});

	test('surfaces CSS_LOAD when a stylesheet fails after the 8s timeout and aborts stalled /api/meta body reads after 5s', async () => {
		vi.useFakeTimers();
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const metaFetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(new ReadableStream({
			start(controller) {
				controller.enqueue(new TextEncoder().encode('{"version":'));
			},
		}), {
			status: 200,
			headers: { 'Content-Type': 'application/json' },
		}));

		const happySettings = (window as unknown as {
			happyDOM?: { settings?: { handleDisabledFileLoadingAsSuccess?: boolean } };
		}).happyDOM?.settings;
		const prevHandleAsSuccess = happySettings?.handleDisabledFileLoadingAsSuccess;
		if (happySettings) happySettings.handleDisabledFileLoadingAsSuccess = true;

		try {
			// Stub createElement('link') so happy-dom doesn't auto-fire load before our simulated timeout/error.
			const origCreateElement = document.createElement.bind(document);
			const createdLinks: HTMLElement[] = [];
			vi.spyOn(document, 'createElement').mockImplementation(((tagName: string, options?: ElementCreationOptions) => {
				if (tagName.toLowerCase() === 'link') {
					const stub = origCreateElement('meta', options) as unknown as HTMLLinkElement;
					Object.defineProperty(stub, 'rel', {
						get() { return stub.getAttribute('rel') ?? ''; },
						set(v: string) { stub.setAttribute('rel', v); },
						configurable: true,
					});
					Object.defineProperty(stub, 'href', {
						get() { return stub.getAttribute('href') ?? ''; },
						set(v: string) { stub.setAttribute('href', v); },
						configurable: true,
					});
					Object.defineProperty(stub, 'sheet', { value: null, configurable: true });
					createdLinks.push(stub);
					return stub;
				}
				return origCreateElement(tagName, options);
			}) as typeof document.createElement);

			runBootLoader({
				readyState: 'complete',
				clientCss: ['assets/slow.css'],
			});

			const stylesheetLink = createdLinks.find((el) => el.getAttribute('rel') === 'stylesheet');
			expect(stylesheetLink).toBeDefined();

			await vi.advanceTimersByTimeAsync(8000);
			const timedOutResult = await (window as Window & { __MISSKEY_BOOT_CSS_READY__?: Promise<{ ok: boolean; timedOut: boolean; failedUrls: string[] }> }).__MISSKEY_BOOT_CSS_READY__;
			expect(timedOutResult).toEqual({ ok: true, timedOut: true, failedUrls: [] });

			// Late stylesheet error after timeout must still trigger recovery check and surface CSS_LOAD once /api/meta times out.
			stylesheetLink!.dispatchEvent(new Event('error'));
			expect(metaFetchSpy).toHaveBeenCalledTimes(1);
			await vi.advanceTimersByTimeAsync(5000);
			expect(document.body.textContent).toContain('CSS_LOAD');
			expect(document.body.textContent).toContain('/vite/assets/slow.css');
		} finally {
			if (happySettings) happySettings.handleDisabledFileLoadingAsSuccess = prevHandleAsSuccess;
			vi.useRealTimers();
		}
	});

	test('honors syncDeviceDarkMode over stale light localStorage caches and holds cached dark on iOS cold launch', () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));
		let prefersDark = true;
		vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
			matches: query === '(prefers-color-scheme: dark)' ? prefersDark : false,
			media: query,
			onchange: null,
			addListener: () => {},
			removeListener: () => {},
			addEventListener: () => {},
			removeEventListener: () => {},
			dispatchEvent: () => false,
		}));

		// 1. Classic Vue boot: stale light theme in localStorage must NOT paint white when syncDeviceDarkMode is true and OS is dark
		document.head.innerHTML = '<meta name="theme-color" content="#ff82ab">';
		localStorage.setItem('colorScheme', 'light');
		localStorage.setItem('theme', JSON.stringify({ bg: 'rgb(250, 250, 250)', fg: 'rgb(95, 95, 95)', htmlThemeColor: '#fafafa' }));
		localStorage.setItem('preferences', JSON.stringify({
			preferences: {
				syncDeviceDarkMode: [[{}, true, {}]],
			},
		}));
		runBootLoader({ readyState: 'loading', clientCss: [] });
		expect(document.documentElement.dataset.colorScheme).toBe('dark');
		expect(document.documentElement.style.getPropertyValue('color-scheme')).toBe('dark');
		expect(document.documentElement.style.getPropertyValue('--MI_THEME-bg')).toBe('#0c1210');
		expect(document.head.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe('#0c1210');

		// 2. Pakki boot: stale light pakkiBootTheme with high contrast switches immediately to dark high-contrast palette
		document.head.innerHTML = '<meta name="theme-color" content="#ff82ab">';
		document.documentElement.style.cssText = '';
		localStorage.clear();
		localStorage.setItem('ui', 'pakki');
		localStorage.setItem('colorScheme', 'light');
		localStorage.setItem('darkMode', 'false');
		localStorage.setItem('pakkiBootTheme', JSON.stringify({
			id: 'pakki-light',
			bg: '#ffffff',
			fg: '#111113',
			accent: '#111113',
			htmlThemeColor: '#ffffff',
			colorScheme: 'light',
			contrast: 'high',
			font: 'serif',
		}));
		localStorage.setItem('preferences:pakki', JSON.stringify({
			preferences: {
				syncDeviceDarkMode: [[{}, true, {}]],
			},
		}));
		runBootLoader({ readyState: 'loading', pakkiEntry: 'scripts/pakki.js', pakkiCss: [] });
		expect(document.documentElement.dataset.ui).toBe('pakki');
		expect(document.documentElement.dataset.colorScheme).toBe('dark');
		expect(document.documentElement.dataset.pakkiContrast).toBe('high');
		expect(document.documentElement.style.getPropertyValue('--MI_THEME-bg')).toBe('#000000');
		expect(document.head.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe('#000000');

		// 3. iOS cold-launch trait-IPC gap: matchMedia initially reads false while last synced scheme was dark -> holds dark
		prefersDark = false;
		vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(
			'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15',
		);
		document.head.innerHTML = '<meta name="theme-color" content="#ff82ab">';
		document.documentElement.style.cssText = '';
		localStorage.setItem('colorScheme', 'dark');
		localStorage.setItem('darkMode', 'true');
		localStorage.removeItem('pakkiBootTheme');
		runBootLoader({ readyState: 'loading', pakkiEntry: 'scripts/pakki.js', pakkiCss: [] });
		expect(document.documentElement.dataset.colorScheme).toBe('dark');
		expect(document.documentElement.style.getPropertyValue('--MI_THEME-bg')).toBe('#0c0c0e');
	});
});
