/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';

const BOOT_JS_PATH = path.resolve(import.meta.dirname, '../../public/loader/boot.js');
const BOOT_JS_RAW = fs.readFileSync(BOOT_JS_PATH, 'utf8');
const THEME_JS_PATH = path.resolve(import.meta.dirname, '../../public/loader/theme.js');
const THEME_JS_RAW = fs.readFileSync(THEME_JS_PATH, 'utf8');

function runThemeLoader(): void {
	const fn = new Function(THEME_JS_RAW);
	fn();
}

function runBootLoader(opts: {
	readyState: DocumentReadyState;
	clientCss?: string[];
	clientEntry?: string;
	pakkiEntry?: string | null;
	pakkiCss?: string[];
	customCss?: string;
	version?: string;
	importImpl?: (url: string) => Promise<unknown>;
}): void {
	Object.defineProperty(document, 'readyState', {
		value: opts.readyState,
		configurable: true,
	});
	if (opts.customCss != null) {
		localStorage.setItem('customCss', opts.customCss);
	}
	const script = BOOT_JS_RAW.replace('return import(url);', 'return __TEST_IMPORT__(url);');
	const fn = new Function(
		'LANGS',
		'VERSION',
		'CLIENT_ENTRY',
		'CLIENT_PRELOADS',
		'CLIENT_CSS',
		'PAKKI_ENTRY',
		'PAKKI_PRELOADS',
		'PAKKI_CSS',
		'__TEST_IMPORT__',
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
		opts.importImpl ?? (() => Promise.resolve()),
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
	Reflect.deleteProperty(window.navigator as Navigator & { standalone?: boolean }, 'standalone');
	localStorage.clear();
	sessionStorage.clear();
	(window as Window & { __MISSKEY_DISARM_BOOT_WATCHDOG__?: () => void }).__MISSKEY_DISARM_BOOT_WATCHDOG__?.();
	delete (window as Window & { __MISSKEY_BOOT_CSS_READY__?: unknown }).__MISSKEY_BOOT_CSS_READY__;
	delete (window as Window & { __MISSKEY_DISARM_BOOT_WATCHDOG__?: unknown }).__MISSKEY_DISARM_BOOT_WATCHDOG__;
	delete (window as Window & { __MISSKEY_APP_MOUNTED__?: unknown }).__MISSKEY_APP_MOUNTED__;
	delete (window as Window & { __MISSKEY_ENTRY_EXECUTING__?: unknown }).__MISSKEY_ENTRY_EXECUTING__;
	delete (window as Window & { __MISSKEY_BOOT_ABORTED__?: unknown }).__MISSKEY_BOOT_ABORTED__;
	delete (window as Window & { __PARI_TELEMETRY_ROLL__?: unknown }).__PARI_TELEMETRY_ROLL__;
	delete (window as Window & { __MISSKEY_TRY_COLD_BOOT_SW_UPGRADE__?: unknown }).__MISSKEY_TRY_COLD_BOOT_SW_UPGRADE__;
	delete (window as Window & { __MISSKEY_SW_AUTO_UPGRADING__?: unknown }).__MISSKEY_SW_AUTO_UPGRADING__;
	delete (window as Window & { __MISSKEY_ON_SW_AUTO_UPGRADE__?: unknown }).__MISSKEY_ON_SW_AUTO_UPGRADE__;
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
			await vi.advanceTimersByTimeAsync(3500);
			expect(document.body.textContent).toContain('CSS_LOAD');
			expect(document.body.textContent).toContain('/vite/assets/slow.css');
		} finally {
			if (happySettings) happySettings.handleDisabledFileLoadingAsSuccess = prevHandleAsSuccess;
			vi.useRealTimers();
		}
	});

	test('renders exact target scheme on frame 0 of cold launch even right after OS dark/light change without built-in green flash', () => {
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

		// 1. Classic Vue with custom instance defaultDarkTheme and stale light cache: applies custom dark theme directly (never green #b4e900/#0c1210)
		document.head.innerHTML = [
			'<meta name="theme-color" content="#ff82ab">',
			`<script type="application/json" id="misskey_meta">${JSON.stringify({
				defaultDarkTheme: JSON.stringify({
					id: 'pari-custom-dark',
					base: 'dark',
					props: {
						$brand: '#ff70a6',
						accent: '$brand',
						bg: '#151318',
						htmlThemeColor: '@bg',
					},
				}),
			})}</script>`,
		].join('');
		localStorage.setItem('colorScheme', 'light');
		localStorage.setItem('theme', JSON.stringify({ bg: 'rgb(250, 250, 250)', fg: 'rgb(95, 95, 95)', htmlThemeColor: '#fafafa' }));
		runBootLoader({ readyState: 'loading', clientCss: [] });
		expect(document.documentElement.dataset.colorScheme).toBe('dark');
		expect(document.documentElement.style.getPropertyValue('--MI_THEME-bg')).toBe('#151318');
		expect(document.documentElement.style.getPropertyValue('--MI_THEME-accent')).toBe('#ff70a6');
		expect(document.documentElement.style.getPropertyValue('--MI_THEME-fg')).toBe('#dadada');
		expect(document.head.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe('#151318');

		// 2. First iOS standalone PWA cold launch right after OS switches Dark -> Light: directly paints Light on frame 0 (Pakki & Classic pre-cached bootLight)
		prefersDark = false;
		Object.defineProperty(window.navigator, 'standalone', { value: true, configurable: true });
		document.head.innerHTML = '<meta name="theme-color" content="#ff82ab">';
		document.documentElement.style.cssText = '';
		localStorage.clear();
		localStorage.setItem('ui', 'pakki');
		localStorage.setItem('colorScheme', 'dark');
		localStorage.setItem('darkMode', 'true');
		localStorage.setItem('pakkiBootTheme', JSON.stringify({
			id: 'pakki-dark-low',
			colorScheme: 'dark',
			contrast: 'low',
			font: 'serif',
			bg: '#16161a',
			fg: '#c2c2cc',
			accent: '#b8b8c4',
			htmlThemeColor: '#16161a',
		}));
		runBootLoader({ readyState: 'loading', pakkiEntry: 'scripts/pakki.js', pakkiCss: [] });
		expect(document.documentElement.dataset.colorScheme).toBe('light');
		expect(document.documentElement.dataset.pakkiContrast).toBe('low');
		expect(document.documentElement.dataset.pakkiFont).toBe('serif');
		expect(document.documentElement.style.getPropertyValue('--MI_THEME-bg')).toBe('#f0f0f4');

		// 3. Classic Vue first cold launch after OS Dark -> Light uses pre-compiled themes:bootLight immediately on frame 0
		document.head.innerHTML = '<meta name="theme-color" content="#ff82ab">';
		document.documentElement.style.cssText = '';
		localStorage.clear();
		localStorage.setItem('colorScheme', 'dark');
		localStorage.setItem('darkMode', 'true');
		localStorage.setItem('themes:bootDark', JSON.stringify({ bg: '#151318', fg: '#f2edf7', accent: '#ff70a6', htmlThemeColor: '#151318' }));
		localStorage.setItem('themes:bootLight', JSON.stringify({ bg: '#fdf7fb', fg: '#2b2230', accent: '#d94882', htmlThemeColor: '#fdf7fb' }));
		runBootLoader({ readyState: 'loading', clientCss: [] });
		expect(document.documentElement.dataset.colorScheme).toBe('light');
		expect(document.documentElement.style.getPropertyValue('--MI_THEME-bg')).toBe('#fdf7fb');
		expect(document.documentElement.style.getPropertyValue('--MI_THEME-accent')).toBe('#d94882');
		expect(document.head.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe('#fdf7fb');

		// 4. Manual dark mode (syncDeviceDarkMode === false) keeps stored dark even when OS prefers light
		document.head.innerHTML = '<meta name="theme-color" content="#ff82ab">';
		document.documentElement.style.cssText = '';
		localStorage.setItem('preferences', JSON.stringify({
			preferences: {
				syncDeviceDarkMode: [[null, false]],
			},
		}));
		runBootLoader({ readyState: 'loading', clientCss: [] });
		expect(document.documentElement.dataset.colorScheme).toBe('dark');
		expect(document.documentElement.style.getPropertyValue('--MI_THEME-bg')).toBe('#151318');
		Reflect.deleteProperty(window.navigator as Navigator & { standalone?: boolean }, 'standalone');
	});

	test('fires boot_hang beacon after 15s when visible and unmounted, and disarms cleanly', async () => {
		vi.useFakeTimers();
		const beacons: Array<{ url: string; body: string }> = [];
		const sendBeacon = vi.fn((url: string, data?: BodyInit | null) => {
			beacons.push({ url, body: data instanceof Blob ? '' : String(data ?? '') });
			return true;
		});
		Object.defineProperty(window.navigator, 'sendBeacon', { value: sendBeacon, configurable: true });
		Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });

		try {
			runBootLoader({ readyState: 'loading', clientCss: [] });
			await vi.advanceTimersByTimeAsync(14_999);
			expect(sendBeacon).toHaveBeenCalledTimes(0);

			await vi.advanceTimersByTimeAsync(1);
			expect(sendBeacon).toHaveBeenCalledTimes(1);
			expect(beacons[0]?.url).toBe('/api/telemetry/ingest');
			const blob = sendBeacon.mock.calls[0]?.[1] as Blob;
			const parsed = JSON.parse(await blob.text());
			expect(parsed.schemaVersion).toBe(1);
			expect(parsed.counters).toEqual([{ name: 'boot_hang', scope: 'global', value: 1 }]);
			expect(parsed.crashSamples[0]?.topFrame).toBe('loader/boot.js');

			sendBeacon.mockClear();
			runBootLoader({ readyState: 'loading', clientCss: [] });
			(window as Window & { __MISSKEY_DISARM_BOOT_WATCHDOG__?: () => void }).__MISSKEY_DISARM_BOOT_WATCHDOG__?.();
			await vi.advanceTimersByTimeAsync(20_000);
			expect(sendBeacon).toHaveBeenCalledTimes(0);

			runBootLoader({ readyState: 'loading', clientCss: [] });
			Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
			document.dispatchEvent(new Event('visibilitychange'));
			await vi.advanceTimersByTimeAsync(20_000);
			expect(sendBeacon).toHaveBeenCalledTimes(0);
		} finally {
			Reflect.deleteProperty(window.navigator as Navigator & { sendBeacon?: unknown }, 'sendBeacon');
			Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
			vi.useRealTimers();
		}
	});

	test('persists pending preload_recovery across reload on build mismatch', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ version: '2026.99.0' }), {
			status: 200,
			headers: { 'Content-Type': 'application/json' },
		}));
		const replaceSpy = vi.fn();
		Object.defineProperty(window.navigator, 'serviceWorker', {
			value: { controller: { postMessage: vi.fn() } },
			configurable: true,
		});
		const prevLocation = window.location;
		Object.defineProperty(window, 'location', {
			value: { ...prevLocation, href: 'https://example.com/', pathname: '/', search: '', hash: '', replace: replaceSpy, reload: vi.fn() },
			configurable: true,
		});

		try {
			runBootLoader({ readyState: 'interactive', clientCss: ['assets/missing.css'], version: '2026.12.0-pari.68' });
			const link = document.head.querySelector<HTMLLinkElement>('link[rel="stylesheet"]');
			link?.dispatchEvent(new Event('error'));
			await vi.waitFor(() => {
				expect(sessionStorage.getItem('pari:telemetry:pending_preload_recovery')).toBe('1');
			});
			expect(replaceSpy).toHaveBeenCalledWith('https://example.com/?__mk_sw_bypass=1');
		} finally {
			Object.defineProperty(window, 'location', { value: prevLocation, configurable: true });
			Reflect.deleteProperty(window.navigator as Navigator & { serviceWorker?: unknown }, 'serviceWorker');
		}
	});

	test('redacts credentials, token fields, and origins in pre-mount renderError beacon', async () => {
		const sendBeacon = vi.fn((_url: string, _data?: BodyInit | null) => true);
		Object.defineProperty(window.navigator, 'sendBeacon', { value: sendBeacon, configurable: true });
		vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			runBootLoader({ readyState: 'interactive', clientCss: [] });
			window.onerror?.('Authorization: Bearer demo1234 {"i":"demo1234"} https://demo:1234@example.com/path?x=secret');
			expect(sendBeacon).toHaveBeenCalledTimes(1);
			const blob = sendBeacon.mock.calls[0]?.[1] as Blob;
			const parsed = JSON.parse(await blob.text()) as { crashSamples: Array<{ message: string }> };
			const msg = parsed.crashSamples[0]?.message ?? '';
			expect(msg).not.toContain('demo1234');
			expect(msg).not.toContain('demo:1234');
			expect(msg).not.toContain('secret');
			expect(msg).not.toContain('example.com');
		} finally {
			Reflect.deleteProperty(window.navigator as Navigator & { sendBeacon?: unknown }, 'sendBeacon');
		}
	});

	test('theme.js paints frame-0 Classic and Pakki palettes without manifest globals and boot.js reconciles customCss and dataset cleanly', () => {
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

		document.head.innerHTML = '<meta name="theme-color" content="#ff82ab">';
		localStorage.setItem('themes:bootDark', JSON.stringify({
			bg: '#121016',
			fg: '#f0edf4',
			accent: '#ff70a6',
			htmlThemeColor: '#121016',
		}));
		localStorage.setItem('customCss', 'body { border: 1px solid pink; }');
		runThemeLoader();
		expect(document.documentElement.dataset.colorScheme).toBe('dark');
		expect(document.documentElement.style.getPropertyValue('--MI_THEME-bg')).toBe('#121016');
		expect(document.documentElement.style.getPropertyValue('--MI_THEME-accent')).toBe('#ff70a6');
		expect(document.head.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe('#121016');
		expect(document.head.querySelectorAll('style[data-misskey-custom-css="true"]')).toHaveLength(1);

		runBootLoader({ readyState: 'loading', clientCss: [], customCss: 'body { border: 1px solid pink; }' });
		expect(document.head.querySelectorAll('style[data-misskey-custom-css="true"]')).toHaveLength(1);

		prefersDark = false;
		document.head.innerHTML = '<meta name="theme-color" content="#ff82ab">';
		document.documentElement.className = '';
		document.documentElement.style.cssText = '';
		document.documentElement.removeAttribute('data-ui');
		document.documentElement.removeAttribute('data-color-scheme');
		document.documentElement.removeAttribute('data-pakki-contrast');
		document.documentElement.removeAttribute('data-pakki-font');
		localStorage.clear();
		localStorage.setItem('ui', 'pakki');
		localStorage.setItem('pakkiBootTheme', JSON.stringify({
			id: 'pakki-light-medium',
			colorScheme: 'light',
			contrast: 'medium',
			font: 'sans',
			bg: '#f8f8fa',
			fg: '#26262c',
			accent: '#2b2b33',
			htmlThemeColor: '#f8f8fa',
		}));
		runThemeLoader();
		expect(document.documentElement.dataset.ui).toBe('pakki');
		expect(document.documentElement.dataset.colorScheme).toBe('light');
		expect(document.documentElement.dataset.pakkiContrast).toBe('medium');
		expect(document.documentElement.dataset.pakkiFont).toBe('sans');
		expect(document.documentElement.style.getPropertyValue('--MI_THEME-bg')).toBe('#f8f8fa');

		runBootLoader({ readyState: 'loading', clientCss: [], pakkiEntry: null });
		expect(document.documentElement.dataset.ui).toBeUndefined();
		expect(document.documentElement.dataset.pakkiContrast).toBeUndefined();
		expect(document.documentElement.dataset.pakkiFont).toBeUndefined();
	});

	test('recovers transient stylesheet load failure via one-shot fetch retry before customCss', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			if (url.endsWith('/api/meta')) {
				return new Response(JSON.stringify({ version: '2026.12.0-pari.36' }), {
					status: 200,
					headers: { 'Content-Type': 'application/json' },
				});
			}
			if (url.includes('/vite/assets/transient.css?retry=')) {
				return new Response('.recovered { display: grid; }', {
					status: 200,
					headers: { 'Content-Type': 'text/css; charset=utf-8' },
				});
			}
			return new Response('not found', { status: 404 });
		});

		runBootLoader({
			readyState: 'complete',
			clientCss: ['assets/transient.css'],
			customCss: 'body { color: teal; }',
		});

		const link = document.head.querySelector<HTMLLinkElement>('link[rel="stylesheet"]');
		expect(link).not.toBeNull();
		link!.dispatchEvent(new Event('error'));

		const result = await (window as Window & { __MISSKEY_BOOT_CSS_READY__?: Promise<{ ok: boolean; timedOut: boolean; failedUrls: string[] }> }).__MISSKEY_BOOT_CSS_READY__;
		expect(result).toEqual({ ok: true, timedOut: false, failedUrls: [] });
		expect(document.body.textContent).not.toContain('CSS_LOAD');
		const customStyle = document.head.querySelector('style[data-misskey-custom-css="true"]');
		const retryStyle = document.head.querySelector('style[data-misskey-boot-css-retry="/vite/assets/transient.css"]');
		expect(customStyle).not.toBeNull();
		expect(retryStyle?.textContent).toContain('.recovered');
		expect(retryStyle!.compareDocumentPosition(customStyle!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	});

	test('does not overwrite already-mounted app DOM when a late stylesheet error arrives after 8s fallback mount', async () => {
		vi.useFakeTimers();
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.spyOn(console, 'error').mockImplementation(() => {});
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ version: '2026.12.0-pari.99' }), {
			status: 200,
			headers: { 'Content-Type': 'application/json' },
		}));
		const replaceSpy = vi.fn();
		const reloadSpy = vi.fn();
		const prevLocation = window.location;
		Object.defineProperty(window, 'location', {
			value: {
				...prevLocation,
				href: 'https://example.com/?__mk_sw_bypass=evict',
				pathname: '/',
				search: '?__mk_sw_bypass=evict',
				hash: '',
				replace: replaceSpy,
				reload: reloadSpy,
			},
			configurable: true,
		});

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

		try {
			runBootLoader({ readyState: 'complete', clientCss: ['assets/late.css'] });
			expect(sessionStorage.getItem('pari:telemetry:pending_sw_shell_skew_evict')).toBe('1');
			await vi.advanceTimersByTimeAsync(8000);
			const timedOutResult = await (window as Window & { __MISSKEY_BOOT_CSS_READY__?: Promise<{ ok: boolean; timedOut: boolean }> }).__MISSKEY_BOOT_CSS_READY__;
			expect(timedOutResult).toEqual({ ok: true, timedOut: true, failedUrls: [] });

			document.body.innerHTML = '<div id="misskey_app"><main>Live Timeline</main></div>';
			(window as Window & { __MISSKEY_APP_MOUNTED__?: boolean }).__MISSKEY_APP_MOUNTED__ = true;

			const stylesheetLink = createdLinks.find((el) => el.getAttribute('rel') === 'stylesheet');
			stylesheetLink!.dispatchEvent(new Event('error'));
			await vi.advanceTimersByTimeAsync(100);

			expect(replaceSpy).not.toHaveBeenCalled();
			expect(reloadSpy).not.toHaveBeenCalled();
			expect(document.body.textContent).toContain('Live Timeline');
			expect(document.body.textContent).not.toContain('CSS_LOAD');
		} finally {
			Object.defineProperty(window, 'location', { value: prevLocation, configurable: true });
			vi.useRealTimers();
		}
	});

	test('retries and injects <style> for multiple late-failing stylesheets after 8s fallback mount without reloading', async () => {
		vi.useFakeTimers();
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.spyOn(console, 'error').mockImplementation(() => {});
		vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
			if (url.includes('/vite/assets/late-a.css')) {
				return new Response('.late-a { color: coral; }', {
					status: 200,
					headers: { 'Content-Type': 'text/css; charset=utf-8' },
				});
			}
			if (url.includes('/vite/assets/late-b.css')) {
				return new Response('.late-b { display: flex; }', {
					status: 200,
					headers: { 'Content-Type': 'text/css; charset=utf-8' },
				});
			}
			return new Response(JSON.stringify({ version: '2026.12.0-pari.99' }), {
				status: 200,
				headers: { 'Content-Type': 'application/json' },
			});
		});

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

		try {
			runBootLoader({
				readyState: 'complete',
				clientCss: ['assets/late-a.css', 'assets/late-b.css'],
				customCss: 'body { background: black; }',
			});
			await vi.advanceTimersByTimeAsync(8000);
			document.body.innerHTML = '<div id="misskey_app"><main>Mounted App</main></div>';
			(window as Window & { __MISSKEY_APP_MOUNTED__?: boolean }).__MISSKEY_APP_MOUNTED__ = true;

			const stylesheetLinks = createdLinks.filter((el) => el.getAttribute('rel') === 'stylesheet');
			expect(stylesheetLinks).toHaveLength(2);
			stylesheetLinks[0]!.dispatchEvent(new Event('error'));
			stylesheetLinks[1]!.dispatchEvent(new Event('error'));
			await vi.advanceTimersByTimeAsync(100);

			const retryA = document.head.querySelector('style[data-misskey-boot-css-retry="/vite/assets/late-a.css"]');
			const retryB = document.head.querySelector('style[data-misskey-boot-css-retry="/vite/assets/late-b.css"]');
			const customStyle = document.head.querySelector('style[data-misskey-custom-css="true"]');
			expect(retryA?.textContent).toContain('.late-a');
			expect(retryB?.textContent).toContain('.late-b');
			expect(retryA!.compareDocumentPosition(customStyle!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
			expect(retryB!.compareDocumentPosition(customStyle!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
			expect(document.body.textContent).toContain('Mounted App');
			expect(document.body.textContent).not.toContain('CSS_LOAD');
		} finally {
			vi.useRealTimers();
		}
	});

	test('respects clientTelemetrySampleRate=0 in pre-mount boot beacons unless debug flag is enabled', async () => {
		vi.useFakeTimers();
		const sendBeacon = vi.fn(() => true);
		Object.defineProperty(window.navigator, 'sendBeacon', { value: sendBeacon, configurable: true });
		Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
		vi.spyOn(console, 'error').mockImplementation(() => {});

		try {
			document.head.innerHTML = `<script type="application/json" id="misskey_meta">${JSON.stringify({ clientTelemetrySampleRate: 0 })}</script>`;
			runBootLoader({ readyState: 'interactive', clientCss: [] });
			window.onerror?.('boom while unsampled');
			await vi.advanceTimersByTimeAsync(16_000);
			expect(sendBeacon).toHaveBeenCalledTimes(0);

			localStorage.setItem('pari:telemetry:debug', '1');
			runBootLoader({ readyState: 'interactive', clientCss: [] });
			window.onerror?.('boom with debug');
			expect(sendBeacon).toHaveBeenCalledTimes(1);
		} finally {
			Reflect.deleteProperty(window.navigator as Navigator & { sendBeacon?: unknown }, 'sendBeacon');
			vi.useRealTimers();
		}
	});

	test('theme.js and boot.js fall back to instance_url meta host for server-scoped preferences on mirror domains', () => {
		const prevLocation = window.location;
		Object.defineProperty(window, 'location', {
			value: {
				...prevLocation,
				host: 'pari.icu',
				hostname: 'pari.icu',
				origin: 'https://pari.icu',
				href: 'https://pari.icu/',
				pathname: '/',
				search: '',
				hash: '',
			},
			configurable: true,
		});
		vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
			matches: query === '(prefers-color-scheme: dark)',
			media: query,
			onchange: null,
			addListener: () => {},
			removeListener: () => {},
			addEventListener: () => {},
			removeEventListener: () => {},
			dispatchEvent: () => false,
		}));
		try {
			document.head.innerHTML = [
				'<meta property="instance_url" content="https://pari.cafe/">',
				'<meta name="theme-color" content="#ff82ab">',
			].join('');
			localStorage.setItem('account', JSON.stringify({ id: 'u-mirror' }));
			localStorage.setItem('preferences', JSON.stringify({
				preferences: {
					syncDeviceDarkMode: [
						[{ account: 'u-mirror', server: 'pari.cafe' }, false],
					],
				},
			}));
			localStorage.setItem('colorScheme', 'light');
			localStorage.setItem('themes:bootLight', JSON.stringify({
				bg: '#fefefe',
				fg: '#222222',
				accent: '#ff4488',
				htmlThemeColor: '#fefefe',
			}));

			runThemeLoader();
			expect(document.documentElement.dataset.colorScheme).toBe('light');
			expect(document.documentElement.style.getPropertyValue('--MI_THEME-bg')).toBe('#fefefe');

			document.documentElement.style.cssText = '';
			document.documentElement.removeAttribute('data-color-scheme');
			localStorage.setItem('preferences', JSON.stringify({
				preferences: {
					syncDeviceDarkMode: [
						[{ server: 'pari.cafe' }, false],
					],
				},
			}));

			runBootLoader({ readyState: 'loading', clientCss: [] });
			expect(document.documentElement.dataset.colorScheme).toBe('light');
			expect(document.documentElement.style.getPropertyValue('--MI_THEME-bg')).toBe('#fefefe');
		} finally {
			Object.defineProperty(window, 'location', { value: prevLocation, configurable: true });
		}
	});

	test('retries failed CSS with 9s timeout, default cache first, reload only on corrupted response, and backoff on transient drop', async () => {
		vi.useFakeTimers();
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const calls: Array<{ url: string; cache?: RequestCache }> = [];
		let mode: 'slow-ok' | 'html-then-ok' | 'drop-then-ok' | 'empty-then-ok' = 'slow-ok';
		vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			if (url.endsWith('/api/meta')) {
				return new Response(JSON.stringify({ version: '2026.12.0-pari.36' }), {
					status: 200,
					headers: { 'Content-Type': 'application/json' },
				});
			}
			calls.push({ url, cache: init?.cache });
			if (mode === 'slow-ok') {
				return await new Promise<Response>((resolve) => {
					window.setTimeout(() => {
						resolve(new Response('.slow { color: green; }', {
							status: 200,
							headers: { 'Content-Type': 'text/css' },
						}));
					}, 6500);
				});
			}
			if (mode === 'html-then-ok') {
				if (calls.length === 1) {
					return new Response('<!doctype html><html>error</html>', {
						status: 200,
						headers: { 'Content-Type': 'text/html' },
					});
				}
				return new Response('.reloaded { color: blue; }', {
					status: 200,
					headers: { 'Content-Type': 'text/css' },
				});
			}
			if (mode === 'empty-then-ok') {
				if (calls.length === 1) {
					return new Response(null, { status: 204 });
				}
				return new Response('.reloaded-empty { color: navy; }', {
					status: 200,
					headers: { 'Content-Type': 'text/css' },
				});
			}
			if (calls.length === 1) {
				throw new TypeError('Load failed');
			}
			return new Response('.recovered { color: teal; }', {
				status: 200,
				headers: { 'Content-Type': 'text/css' },
			});
		});

		try {
			runBootLoader({ readyState: 'complete', clientCss: ['assets/slow-ok.css'] });
			document.head.querySelector<HTMLLinkElement>('link[rel="stylesheet"]')?.dispatchEvent(new Event('error'));
			await vi.advanceTimersByTimeAsync(6600);
			const res1 = await (window as Window & { __MISSKEY_BOOT_CSS_READY__?: Promise<{ ok: boolean }> }).__MISSKEY_BOOT_CSS_READY__;
			expect(res1?.ok).toBe(true);
			expect(calls).toEqual([{ url: '/vite/assets/slow-ok.css', cache: 'default' }]);

			calls.length = 0;
			mode = 'html-then-ok';
			document.head.innerHTML = '';
			runBootLoader({ readyState: 'complete', clientCss: ['assets/corrupt.css'] });
			document.head.querySelector<HTMLLinkElement>('link[rel="stylesheet"]')?.dispatchEvent(new Event('error'));
			await vi.advanceTimersByTimeAsync(600);
			const res2 = await (window as Window & { __MISSKEY_BOOT_CSS_READY__?: Promise<{ ok: boolean }> }).__MISSKEY_BOOT_CSS_READY__;
			expect(res2?.ok).toBe(true);
			expect(calls[0]).toEqual({ url: '/vite/assets/corrupt.css', cache: 'default' });
			expect(calls[1]?.cache).toBe('reload');
			expect(calls[1]?.url).toContain('/vite/assets/corrupt.css?retry=');

			calls.length = 0;
			mode = 'drop-then-ok';
			document.head.innerHTML = '';
			runBootLoader({ readyState: 'complete', clientCss: ['assets/drop.css'] });
			document.head.querySelector<HTMLLinkElement>('link[rel="stylesheet"]')?.dispatchEvent(new Event('error'));
			await vi.advanceTimersByTimeAsync(600);
			const res3 = await (window as Window & { __MISSKEY_BOOT_CSS_READY__?: Promise<{ ok: boolean }> }).__MISSKEY_BOOT_CSS_READY__;
			expect(res3?.ok).toBe(true);
			expect(calls).toEqual([
				{ url: '/vite/assets/drop.css', cache: 'default' },
				{ url: '/vite/assets/drop.css', cache: 'default' },
			]);

			calls.length = 0;
			mode = 'empty-then-ok';
			document.head.innerHTML = '';
			runBootLoader({ readyState: 'complete', clientCss: ['assets/empty.css'] });
			document.head.querySelector<HTMLLinkElement>('link[rel="stylesheet"]')?.dispatchEvent(new Event('error'));
			await vi.advanceTimersByTimeAsync(600);
			const res4 = await (window as Window & { __MISSKEY_BOOT_CSS_READY__?: Promise<{ ok: boolean }> }).__MISSKEY_BOOT_CSS_READY__;
			expect(res4?.ok).toBe(true);
			expect(calls[0]).toEqual({ url: '/vite/assets/empty.css', cache: 'default' });
			expect(calls[1]?.cache).toBe('reload');
			expect(calls[1]?.url).toContain('/vite/assets/empty.css?retry=');
		} finally {
			vi.useRealTimers();
		}
	});

	test('times out hung entry import at 12s without SW, checks meta for 3.5s, retries ?retry= once, and marks __MISSKEY_BOOT_ABORTED__', async () => {
		vi.useFakeTimers();
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const importCalls: string[] = [];
		const metaSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ version: '2026.12.0-pari.36' }), {
			status: 200,
			headers: { 'Content-Type': 'application/json' },
		}));

		try {
			runBootLoader({
				readyState: 'complete',
				clientCss: [],
				importImpl: (url) => {
					importCalls.push(url);
					return new Promise(() => {});
				},
			});

			await vi.advanceTimersByTimeAsync(11_999);
			expect(importCalls).toHaveLength(1);
			expect(metaSpy).not.toHaveBeenCalled();

			await vi.advanceTimersByTimeAsync(1);
			await vi.waitFor(() => {
				expect(metaSpy).toHaveBeenCalledTimes(1);
			});

			await vi.advanceTimersByTimeAsync(400);
			expect(importCalls).toHaveLength(2);
			expect(importCalls[1]).toContain('?retry=');

			await vi.advanceTimersByTimeAsync(12_000);
			expect((window as Window & { __MISSKEY_BOOT_ABORTED__?: boolean }).__MISSKEY_BOOT_ABORTED__).toBe(true);
			expect(document.body.textContent).toContain('APP_IMPORT');
		} finally {
			vi.useRealTimers();
		}
	});

	test('times out hung entry import at 22s with SW controller and skips redundant third ?retry= import', async () => {
		vi.useFakeTimers();
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const importCalls: string[] = [];
		Object.defineProperty(window.navigator, 'serviceWorker', {
			value: { controller: { postMessage: vi.fn() } },
			configurable: true,
		});
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ version: '2026.12.0-pari.36' }), {
			status: 200,
			headers: { 'Content-Type': 'application/json' },
		}));

		try {
			runBootLoader({
				readyState: 'complete',
				clientCss: [],
				importImpl: (url) => {
					importCalls.push(url);
					return new Promise(() => {});
				},
			});

			await vi.advanceTimersByTimeAsync(21_999);
			expect(document.body.textContent).not.toContain('APP_IMPORT');

			await vi.advanceTimersByTimeAsync(1);
			await vi.waitFor(() => {
				expect(document.body.textContent).toContain('APP_IMPORT');
			});
			expect(importCalls).toHaveLength(1);
			expect((window as Window & { __MISSKEY_BOOT_ABORTED__?: boolean }).__MISSKEY_BOOT_ABORTED__).toBe(true);
		} finally {
			Reflect.deleteProperty(window.navigator as Navigator & { serviceWorker?: unknown }, 'serviceWorker');
			vi.useRealTimers();
		}
	});

	test('does not time out or re-import when __MISSKEY_ENTRY_EXECUTING__ is set, and still recovers if mainBoot rejects', async () => {
		vi.useFakeTimers();
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const importCalls: string[] = [];
		const metaSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ version: '2026.99.0' }), {
			status: 200,
			headers: { 'Content-Type': 'application/json' },
		}));
		const replaceSpy = vi.fn();
		Object.defineProperty(window.navigator, 'serviceWorker', {
			value: { controller: { postMessage: vi.fn() } },
			configurable: true,
		});
		const prevLocation = window.location;
		Object.defineProperty(window, 'location', {
			value: { ...prevLocation, href: 'https://example.com/', pathname: '/', search: '', hash: '', replace: replaceSpy, reload: vi.fn() },
			configurable: true,
		});
		let rejectMainBoot!: (err: Error) => void;

		try {
			runBootLoader({
				readyState: 'complete',
				clientCss: [],
				importImpl: (url) => {
					importCalls.push(url);
					(window as Window & { __MISSKEY_ENTRY_EXECUTING__?: boolean }).__MISSKEY_ENTRY_EXECUTING__ = true;
					return new Promise((_resolve, reject) => {
						rejectMainBoot = reject;
					});
				},
			});

			await vi.advanceTimersByTimeAsync(25_000);
			expect(importCalls).toHaveLength(1);
			expect(document.body.textContent).not.toContain('APP_IMPORT');
			expect(metaSpy).not.toHaveBeenCalled();

			rejectMainBoot(new Error('root ui chunk failed'));
			await vi.waitFor(() => {
				expect(replaceSpy).toHaveBeenCalledWith('https://example.com/?__mk_sw_bypass=1');
			});
			expect(sessionStorage.getItem('misskey_boot_reload_at')).toBeTruthy();
			expect(sessionStorage.getItem('misskey_preload_reload_at')).toBeTruthy();
		} finally {
			Object.defineProperty(window, 'location', { value: prevLocation, configurable: true });
			Reflect.deleteProperty(window.navigator as Navigator & { serviceWorker?: unknown }, 'serviceWorker');
			vi.useRealTimers();
		}
	});

	test('shares 60s reload cooldown with misskey_preload_reload_at', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ version: '2026.99.0' }), {
			status: 200,
			headers: { 'Content-Type': 'application/json' },
		}));
		sessionStorage.setItem('misskey_preload_reload_at', String(Date.now()));

		runBootLoader({
			readyState: 'complete',
			clientCss: [],
			importImpl: () => Promise.reject(new TypeError('Failed to fetch dynamically imported module')),
		});

		await vi.waitFor(() => {
			expect(document.body.textContent).toContain('APP_IMPORT');
		});
		expect(fetchSpy).not.toHaveBeenCalled();
	});
});
