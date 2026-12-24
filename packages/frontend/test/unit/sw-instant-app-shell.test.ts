/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createRequire } from 'node:module';
import path from 'node:path';
import vm from 'node:vm';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
	APP_SHELL_CACHE_KEY_V2,
	LEGACY_APP_SHELL_CACHE_KEY,
	SW_SHELL_HIT_META_TAG,
	extractHtmlShellVersion,
	injectSwShellHitMarker,
	isEligibleForAppShellFallback,
	isEligibleForInstantAppShell,
	pickPreservedAppShellHeaders,
	validateCandidateAppShell,
} from '../../../sw/src/scripts/navigation-shell.js';

const ORIGIN = 'https://example.com';

function validShellHtml(version = '2026.1.0', entryLine = 'const CLIENT_ENTRY = "scripts/entry.js";'): string {
	return `<!doctype html><html><head><script>const VERSION = '${version}';\n${entryLine}\nconst PAKKI_ENTRY = null;</script></head><body></body></html>`;
}

describe('SW 0-RTT instant app shell helpers', () => {
	afterEach(() => {
		vi.restoreAllMocks();
		window.localStorage.clear();
		window.document.getElementById('misskey_meta')?.remove();
	});

	test('enforces strict positive allowlist for instant shell and tightened fallback exclusions', () => {
		expect(isEligibleForInstantAppShell({ method: 'GET', url: `${ORIGIN}/` }, ORIGIN)).toBe(true);
		expect(isEligibleForInstantAppShell({ method: 'GET', url: `${ORIGIN}/timeline` }, ORIGIN)).toBe(true);
		expect(isEligibleForInstantAppShell({ method: 'POST', url: `${ORIGIN}/` }, ORIGIN)).toBe(false);
		expect(isEligibleForInstantAppShell({ method: 'GET', url: `${ORIGIN}/?ui=pakki` }, ORIGIN)).toBe(false);
		expect(isEligibleForInstantAppShell({ method: 'GET', url: `${ORIGIN}/?loginId=1` }, ORIGIN)).toBe(false);
		expect(isEligibleForInstantAppShell({ method: 'GET', url: `${ORIGIN}/?safemode=true` }, ORIGIN)).toBe(false);
		expect(isEligibleForInstantAppShell({ method: 'GET', url: `${ORIGIN}/?__mk_sw_bypass=1` }, ORIGIN)).toBe(false);
		expect(isEligibleForInstantAppShell({ method: 'GET', url: `${ORIGIN}/@alice` }, ORIGIN)).toBe(false);
		expect(isEligibleForInstantAppShell({ method: 'GET', url: `${ORIGIN}/notes/123` }, ORIGIN)).toBe(false);
		expect(isEligibleForInstantAppShell({ method: 'GET', url: `${ORIGIN}/oauth/authorize` }, ORIGIN)).toBe(false);
		expect(isEligibleForInstantAppShell({ method: 'GET', url: 'https://other.example/' }, ORIGIN)).toBe(false);

		expect(isEligibleForAppShellFallback(new URL(`${ORIGIN}/api-doc`), ORIGIN)).toBe(false);
		expect(isEligibleForAppShellFallback(new URL(`${ORIGIN}/emoji/custom.png`), ORIGIN)).toBe(false);
		expect(isEligibleForAppShellFallback(new URL(`${ORIGIN}/avatar/abc`), ORIGIN)).toBe(false);
		expect(isEligibleForAppShellFallback(new URL(`${ORIGIN}/?__mk_sw_bypass=1`), ORIGIN)).toBe(false);
		expect(isEligibleForAppShellFallback(new URL(`${ORIGIN}/timeline`), ORIGIN)).toBe(true);
		expect(APP_SHELL_CACHE_KEY_V2).toBe('/__mk_app_shell_v2__');
		expect(LEGACY_APP_SHELL_CACHE_KEY).toBe('/__mk_app_shell__');
	});

	test('validates candidate shell HTML, entry markers, SSR context exclusion, and version skew', () => {
		const baseRes = {
			status: 200,
			redirected: false,
			type: 'basic' as ResponseType,
			url: `${ORIGIN}/`,
			headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
		};

		expect(extractHtmlShellVersion(validShellHtml('2026.2.0'))).toBe('2026.2.0');
		expect(validateCandidateAppShell({
			response: baseRes,
			html: validShellHtml('2026.1.0'),
			expectedVersion: '2026.1.0',
			expectedOrigin: ORIGIN,
		})).toEqual({ ok: true, version: '2026.1.0' });

		expect(validateCandidateAppShell({
			response: baseRes,
			html: validShellHtml('2026.1.0', 'const CLIENT_ENTRY = null;\nconst PAKKI_ENTRY = "scripts/pakki.js";'),
			expectedVersion: '2026.1.0',
			expectedOrigin: ORIGIN,
		})).toEqual({ ok: true, version: '2026.1.0' });

		expect(validateCandidateAppShell({
			response: { ...baseRes, status: 502 },
			html: validShellHtml(),
			expectedVersion: '2026.1.0',
			expectedOrigin: ORIGIN,
		}).ok).toBe(false);

		expect(validateCandidateAppShell({
			response: { ...baseRes, redirected: true },
			html: validShellHtml(),
			expectedVersion: '2026.1.0',
			expectedOrigin: ORIGIN,
		})).toEqual({ ok: false, reason: 'redirected' });

		expect(validateCandidateAppShell({
			response: { ...baseRes, url: `${ORIGIN}/?ui=pakki` },
			html: validShellHtml(),
			expectedVersion: '2026.1.0',
			expectedOrigin: ORIGIN,
		})).toEqual({ ok: false, reason: 'url' });

		expect(validateCandidateAppShell({
			response: baseRes,
			html: `<div id="misskey_clientCtx"></div>${validShellHtml()}`,
			expectedVersion: '2026.1.0',
			expectedOrigin: ORIGIN,
		})).toEqual({ ok: false, reason: 'ssr-ctx' });

		expect(validateCandidateAppShell({
			response: baseRes,
			html: '<html>maintenance</html>',
			expectedVersion: '2026.1.0',
			expectedOrigin: ORIGIN,
		})).toEqual({ ok: false, reason: 'missing-entry', detectedVersion: null });

		expect(validateCandidateAppShell({
			response: baseRes,
			html: validShellHtml('2026.1.0', 'const CLIENT_ENTRY = null;'),
			expectedVersion: '2026.1.0',
			expectedOrigin: ORIGIN,
		})).toEqual({ ok: false, reason: 'missing-entry', detectedVersion: '2026.1.0' });

		expect(validateCandidateAppShell({
			response: baseRes,
			html: validShellHtml('2026.9.9'),
			expectedVersion: '2026.1.0',
			expectedOrigin: ORIGIN,
		})).toEqual({ ok: false, reason: 'version-skew', detectedVersion: '2026.9.9' });
	});

	test('preserves security headers and forces no-store on cached shell responses', () => {
		const source = new Headers({
			'Content-Security-Policy': "default-src 'self'",
			'Content-Security-Policy-Report-Only': "img-src 'self'",
			'X-Frame-Options': 'DENY',
			'Cross-Origin-Opener-Policy': 'same-origin',
			'Cross-Origin-Embedder-Policy': 'require-corp',
			'Cross-Origin-Resource-Policy': 'same-site',
			'Referrer-Policy': 'strict-origin-when-cross-origin',
			'Permissions-Policy': 'geolocation=()',
			'Set-Cookie': 'secret=drop-me',
			'Cache-Control': 'public, max-age=31536000',
		});
		const picked = pickPreservedAppShellHeaders(source);
		expect(picked['content-security-policy']).toBe("default-src 'self'");
		expect(picked['content-security-policy-report-only']).toBe("img-src 'self'");
		expect(picked['x-frame-options']).toBe('DENY');
		expect(picked['cross-origin-opener-policy']).toBe('same-origin');
		expect(picked['cross-origin-embedder-policy']).toBe('require-corp');
		expect(picked['cross-origin-resource-policy']).toBe('same-site');
		expect(picked['referrer-policy']).toBe('strict-origin-when-cross-origin');
		expect(picked['permissions-policy']).toBe('geolocation=()');
		expect(picked['content-type']).toBe('text/html; charset=utf-8');
		expect(picked['cache-control']).toBe('no-store');
		expect('set-cookie' in picked).toBe(false);
	});

	test('preserves aged providedAt timestamp when adopting misskey_meta in Classic instance bootstrap', async () => {
		const now = 1_700_000_000_000;
		const twoHoursAgo = now - 2 * 60 * 60 * 1000;
		vi.spyOn(Date, 'now').mockReturnValue(now);

		const el = window.document.createElement('script');
		el.type = 'application/json';
		el.id = 'misskey_meta';
		el.dataset.generatedAt = String(twoHoursAgo);
		el.textContent = JSON.stringify({ version: '2026.1.0', name: 'Test' });
		window.document.head.appendChild(el);

		vi.resetModules();
		await import('@/instance.js');
		expect(window.localStorage.getItem('instanceApiFetchedAt')).toBe(String(twoHoursAgo));
		expect(window.localStorage.getItem('instanceHtmlGeneratedAt')).toBe(String(twoHoursAgo));
	});

	test('SW fetch, activate, and message handlers serve 0-RTT SWR shell, evict on version skew without poisoning cache, and honor __mk_sw_bypass=1', async () => {
		const listeners = new Map<string, (ev: any) => void>();
		const cacheStore = new Map<string, Response>();
		const fakeCache = {
			match: vi.fn(async (key: string) => cacheStore.get(key)?.clone()),
			put: vi.fn(async (key: string, res: Response) => { cacheStore.set(key, res.clone()); }),
			delete: vi.fn(async (key: string) => cacheStore.delete(key)),
		};
		const fakeCaches = {
			open: vi.fn(async () => fakeCache),
			keys: vi.fn(async () => ['mk-cache-2026.1.0', 'mk-cache-old']),
			delete: vi.fn(async () => true),
		};
		const postMessage = vi.fn();
		const update = vi.fn(async () => {});
		const fakeFetch = vi.fn();

		const req = createRequire(path.resolve(import.meta.dirname, '../../../sw/package.json'));
		const esbuild = req('esbuild') as typeof import('esbuild');
		const swDir = path.resolve(import.meta.dirname, '../../../sw');
		const built = await esbuild.build({
			absWorkingDir: swDir,
			entryPoints: [path.join(swDir, 'src/sw.ts')],
			bundle: true,
			write: false,
			format: 'iife',
			tsconfig: path.join(swDir, 'tsconfig.json'),
			define: {
				_DEV_: 'false',
				_ENV_: '"production"',
				_LANGS_: '[["en-US","English"]]',
				_PERF_PREFIX_: '"Misskey:"',
				_VERSION_: '"2026.1.0"',
			},
		});
		const code = built.outputFiles?.[0]?.text ?? '';

		const sandbox: Record<string, unknown> = {
			URL,
			URLSearchParams,
			Headers,
			Request,
			Response,
			AbortController,
			TextEncoder,
			TextDecoder,
			setTimeout,
			clearTimeout,
			console,
			Date,
			Promise,
			Map,
			Set,
			Array,
			Object,
			String,
			Number,
			Boolean,
			RegExp,
			JSON,
			Math,
			Error,
			location: new URL(`${ORIGIN}/`),
			origin: ORIGIN,
			indexedDB: { open: () => ({ onsuccess: null, onerror: null, onupgradeneeded: null }) },
			navigator: { onLine: true },
			caches: fakeCaches,
			fetch: fakeFetch,
			registration: { update },
			clients: {
				claim: vi.fn(async () => {}),
				matchAll: vi.fn(async () => [{ postMessage }]),
			},
			addEventListener: (type: string, fn: (ev: any) => void) => {
				listeners.set(type, fn);
			},
		};
		sandbox.globalThis = sandbox;
		sandbox.self = sandbox;

		vm.runInNewContext(code, sandbox);

		const currentOrigin = ORIGIN;
		const validRes = new Response(validShellHtml('2026.1.0'), {
			status: 200,
			headers: {
				'content-type': 'text/html; charset=utf-8',
				'x-frame-options': 'DENY',
			},
		});
		cacheStore.set(LEGACY_APP_SHELL_CACHE_KEY, validRes.clone());

		const activateWait: Promise<unknown>[] = [];
		listeners.get('activate')?.({ waitUntil: (p: Promise<unknown>) => activateWait.push(p) });
		await Promise.all(activateWait);
		expect(cacheStore.has(LEGACY_APP_SHELL_CACHE_KEY)).toBe(false);

		cacheStore.set(APP_SHELL_CACHE_KEY_V2, validRes.clone());
		fakeFetch.mockResolvedValueOnce(new Response(validShellHtml('2026.9.0'), {
			status: 200,
			headers: { 'content-type': 'text/html; charset=utf-8' },
		}));

		let responded!: Promise<Response>;
		const fetchWaits: Promise<unknown>[] = [];
		const makeNavRequest = (url: string) => ({
			method: 'GET',
			mode: 'navigate',
			url,
			headers: new Headers({ 'sec-fetch-dest': 'document' }),
			clone() {
				return makeNavRequest(url);
			},
		});
		listeners.get('fetch')?.({
			request: makeNavRequest(`${currentOrigin}/`),
			respondWith: (p: Promise<Response>) => { responded = p; },
			waitUntil: (p: Promise<unknown>) => fetchWaits.push(p),
		});
		const served = await responded;
		expect(served.status).toBe(200);
		expect(served.headers.get('x-frame-options')).toBe('DENY');
		await Promise.all(fetchWaits);

		expect(cacheStore.has(APP_SHELL_CACHE_KEY_V2)).toBe(false);
		expect(update).toHaveBeenCalledTimes(1);
		expect(postMessage).toHaveBeenCalledWith({
			type: 'order',
			order: 'suggestReload',
			version: '2026.9.0',
		});

		cacheStore.set(APP_SHELL_CACHE_KEY_V2, validRes.clone());
		fakeFetch.mockResolvedValueOnce(new Response(validShellHtml('2026.1.0'), {
			status: 200,
			headers: { 'content-type': 'text/html; charset=utf-8' },
		}));
		let bypassResponded!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${currentOrigin}/?__mk_sw_bypass=1`),
			respondWith: (p: Promise<Response>) => { bypassResponded = p; },
			waitUntil: () => {},
		});
		await bypassResponded;
		expect(cacheStore.has(APP_SHELL_CACHE_KEY_V2)).toBe(false);

		cacheStore.set(APP_SHELL_CACHE_KEY_V2, validRes.clone());
		const msgWaits: Promise<unknown>[] = [];
		const portPost = vi.fn();
		listeners.get('message')?.({
			data: { msg: 'evictAppShell' },
			ports: [{ postMessage: portPost }],
			waitUntil: (p: Promise<unknown>) => msgWaits.push(p),
		});
		await Promise.all(msgWaits);
		expect(cacheStore.has(APP_SHELL_CACHE_KEY_V2)).toBe(false);
		expect(portPost).toHaveBeenCalledWith('evicted');

		cacheStore.set(APP_SHELL_CACHE_KEY_V2, validRes.clone());
		let resolveSlowReval!: (res: Response) => void;
		fakeFetch.mockImplementationOnce(() => new Promise<Response>((r) => { resolveSlowReval = r; }));
		let slowResp!: Promise<Response>;
		const slowWaits: Promise<unknown>[] = [];
		listeners.get('fetch')?.({
			request: makeNavRequest(`${currentOrigin}/`),
			respondWith: (p: Promise<Response>) => { slowResp = p; },
			waitUntil: (p: Promise<unknown>) => slowWaits.push(p),
		});
		await slowResp;
		const evictWaits: Promise<unknown>[] = [];
		listeners.get('message')?.({
			data: { msg: 'evictAppShell' },
			ports: [],
			waitUntil: (p: Promise<unknown>) => evictWaits.push(p),
		});
		await Promise.all(evictWaits);
		resolveSlowReval(validRes.clone());
		await Promise.all(slowWaits);
		expect(cacheStore.has(APP_SHELL_CACHE_KEY_V2)).toBe(false);

		cacheStore.set(APP_SHELL_CACHE_KEY_V2, validRes.clone());
		fakeFetch.mockResolvedValueOnce(new Response('<html>maintenance</html>', {
			status: 200,
			headers: { 'content-type': 'text/html; charset=utf-8' },
		}));
		const maintWaits: Promise<unknown>[] = [];
		let maintResp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${currentOrigin}/`),
			respondWith: (p: Promise<Response>) => { maintResp = p; },
			waitUntil: (p: Promise<unknown>) => maintWaits.push(p),
		});
		await maintResp;
		await Promise.all(maintWaits);
		expect(cacheStore.has(APP_SHELL_CACHE_KEY_V2)).toBe(true);

		cacheStore.clear();
		fakeFetch.mockResolvedValueOnce(validRes.clone());
		const missWaits: Promise<unknown>[] = [];
		let missResp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${currentOrigin}/`),
			respondWith: (p: Promise<Response>) => { missResp = p; },
			waitUntil: (p: Promise<unknown>) => missWaits.push(p),
		});
		await missResp;
		expect(missWaits.length).toBeGreaterThanOrEqual(1);
		await Promise.all(missWaits);
		expect(cacheStore.has(APP_SHELL_CACHE_KEY_V2)).toBe(true);

		fakeFetch.mockResolvedValueOnce(new Response(validShellHtml('2026.9.5'), {
			status: 200,
			headers: { 'content-type': 'text/html; charset=utf-8' },
		}));
		const skewWaits: Promise<unknown>[] = [];
		let skewResp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${currentOrigin}/`),
			respondWith: (p: Promise<Response>) => { skewResp = p; },
			waitUntil: (p: Promise<unknown>) => skewWaits.push(p),
		});
		await skewResp;
		await Promise.all(skewWaits);
		const replayPost = vi.fn();
		const initWaits: Promise<unknown>[] = [];
		listeners.get('message')?.({
			data: { msg: 'initialize', lang: 'en-US' },
			source: { postMessage: replayPost },
			waitUntil: (p: Promise<unknown>) => initWaits.push(p),
		});
		await Promise.all(initWaits);
		expect(replayPost).toHaveBeenCalledWith({
			type: 'order',
			order: 'suggestReload',
			version: '2026.9.5',
		});
		expect(replayPost).toHaveBeenCalledWith({
			type: 'telemetry',
			counter: 'sw_shell_skew_evict',
			count: 2,
		});

		replayPost.mockClear();
		cacheStore.clear();
		fakeFetch.mockResolvedValueOnce(new Response(validShellHtml('2026.9.6'), {
			status: 200,
			headers: { 'content-type': 'text/html; charset=utf-8' },
		}));
		const emptySkewWaits: Promise<unknown>[] = [];
		let emptySkewResp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${currentOrigin}/`),
			respondWith: (p: Promise<Response>) => { emptySkewResp = p; },
			waitUntil: (p: Promise<unknown>) => emptySkewWaits.push(p),
		});
		await emptySkewResp;
		await Promise.all(emptySkewWaits);
		const emptyInitWaits: Promise<unknown>[] = [];
		listeners.get('message')?.({
			data: { msg: 'initialize', lang: 'en-US' },
			source: { postMessage: replayPost },
			waitUntil: (p: Promise<unknown>) => emptyInitWaits.push(p),
		});
		await Promise.all(emptyInitWaits);
		expect(replayPost).not.toHaveBeenCalledWith(expect.objectContaining({
			type: 'telemetry',
			counter: 'sw_shell_skew_evict',
		}));
	});

	test('injects SW shell hit marker idempotently before closing head tag', () => {
		const html = validShellHtml('2026.1.0');
		const marked = injectSwShellHitMarker(html);
		expect(marked).toContain(`${SW_SHELL_HIT_META_TAG}</head>`);
		expect(injectSwShellHitMarker(marked)).toBe(marked);
		expect(injectSwShellHitMarker('<div>no-head</div>')).toBe(`${SW_SHELL_HIT_META_TAG}<div>no-head</div>`);
	});
});
