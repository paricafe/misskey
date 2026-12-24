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
	APP_SHELL_HANDOFF_CACHE_KEY,
	APP_SHELL_HANDOFF_CACHE_NAME,
	APP_SHELL_HANDOFF_STAGED_AT_HEADER,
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
		const cacheBuckets = new Map<string, Map<string, Response>>();
		const getBucket = (name: string) => {
			let bucket = cacheBuckets.get(name);
			if (!bucket) {
				bucket = new Map<string, Response>();
				cacheBuckets.set(name, bucket);
			}
			return bucket;
		};
		const makeCacheHandle = (name: string) => {
			const bucket = getBucket(name);
			return {
				match: vi.fn(async (key: string) => bucket.get(key)?.clone()),
				put: vi.fn(async (key: string, res: Response) => { bucket.set(key, res.clone()); }),
				delete: vi.fn(async (key: string) => bucket.delete(key)),
			};
		};
		const cacheStore = getBucket('mk-cache-2026.1.0');
		const fakeCaches = {
			open: vi.fn(async (name: string) => makeCacheHandle(name)),
			keys: vi.fn(async () => [...cacheBuckets.keys()]),
			delete: vi.fn(async (name: string) => cacheBuckets.delete(name)),
		};
		const postMessage = vi.fn();
		const update = vi.fn(async () => {});
		const skipWaiting = vi.fn(async () => {});
		const fakeFetch = vi.fn();
		const matchAll = vi.fn(async () => [{ postMessage }]);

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
			skipWaiting,
			clients: {
				claim: vi.fn(async () => {}),
				matchAll,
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
		expect(await served.text()).toContain(SW_SHELL_HIT_META_TAG);
		await Promise.all(fetchWaits);

		expect(cacheStore.has(APP_SHELL_CACHE_KEY_V2)).toBe(false);
		expect(cacheBuckets.get(APP_SHELL_HANDOFF_CACHE_NAME)?.has(APP_SHELL_HANDOFF_CACHE_KEY)).toBe(true);
		expect(update).toHaveBeenCalledTimes(1);
		expect(postMessage).toHaveBeenCalledWith({
			type: 'order',
			order: 'suggestReload',
			version: '2026.9.0',
		});

		const fetchCallsBeforeReload = fakeFetch.mock.calls.length;
		let reloadResponded!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${currentOrigin}/`),
			respondWith: (p: Promise<Response>) => { reloadResponded = p; },
			waitUntil: () => {},
		});
		const reloadServed = await reloadResponded;
		const reloadHtml = await reloadServed.text();
		expect(fakeFetch).toHaveBeenCalledTimes(fetchCallsBeforeReload);
		expect(extractHtmlShellVersion(reloadHtml)).toBe('2026.9.0');
		expect(reloadHtml).not.toContain('name="mk-sw-shell"');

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
		expect(cacheBuckets.has(APP_SHELL_HANDOFF_CACHE_NAME)).toBe(false);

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
		cacheBuckets.delete(APP_SHELL_HANDOFF_CACHE_NAME);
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

		const skipWaits: Promise<unknown>[] = [];
		matchAll.mockResolvedValueOnce([{ postMessage }, { postMessage }]);
		listeners.get('message')?.({
			data: { msg: 'skipWaitingIfSafe', version: '2026.1.0' },
			waitUntil: (p: Promise<unknown>) => skipWaits.push(p),
		});
		await Promise.all(skipWaits);
		expect(skipWaiting).toHaveBeenCalledTimes(0);

		const mismatchWaits: Promise<unknown>[] = [];
		listeners.get('message')?.({
			data: { msg: 'skipWaitingIfSafe', version: '2026.9.9' },
			waitUntil: (p: Promise<unknown>) => mismatchWaits.push(p),
		});
		await Promise.all(mismatchWaits);
		expect(skipWaiting).toHaveBeenCalledTimes(0);

		const safeSkipWaits: Promise<unknown>[] = [];
		matchAll.mockResolvedValueOnce([{ postMessage }]);
		listeners.get('message')?.({
			data: { msg: 'skipWaitingIfSafe', version: '2026.1.0' },
			waitUntil: (p: Promise<unknown>) => safeSkipWaits.push(p),
		});
		await Promise.all(safeSkipWaits);
		expect(skipWaiting).toHaveBeenCalledTimes(1);

		const directSkipWaits: Promise<unknown>[] = [];
		listeners.get('message')?.({
			data: { msg: 'skipWaiting' },
			waitUntil: (p: Promise<unknown>) => directSkipWaits.push(p),
		});
		await Promise.all(directSkipWaits);
		expect(skipWaiting).toHaveBeenCalledTimes(2);

		getBucket(APP_SHELL_HANDOFF_CACHE_NAME).set(
			APP_SHELL_HANDOFF_CACHE_KEY,
			new Response(validShellHtml('2026.1.0'), {
				status: 200,
				headers: {
					'content-type': 'text/html; charset=utf-8',
					[APP_SHELL_HANDOFF_STAGED_AT_HEADER]: String(Date.now()),
				},
			}),
		);
		cacheStore.clear();
		const promoteWaits: Promise<unknown>[] = [];
		listeners.get('activate')?.({ waitUntil: (p: Promise<unknown>) => promoteWaits.push(p) });
		await Promise.all(promoteWaits);
		expect(cacheStore.has(APP_SHELL_CACHE_KEY_V2)).toBe(true);
		expect(cacheBuckets.has(APP_SHELL_HANDOFF_CACHE_NAME)).toBe(false);

		cacheStore.set(APP_SHELL_CACHE_KEY_V2, validRes.clone());
		postMessage.mockClear();
		let resolveClearRace!: (res: Response) => void;
		fakeFetch.mockImplementationOnce(() => new Promise<Response>((r) => { resolveClearRace = r; }));
		let clearRaceResp!: Promise<Response>;
		const clearRaceWaits: Promise<unknown>[] = [];
		listeners.get('fetch')?.({
			request: makeNavRequest(`${currentOrigin}/`),
			respondWith: (p: Promise<Response>) => { clearRaceResp = p; },
			waitUntil: (p: Promise<unknown>) => clearRaceWaits.push(p),
		});
		await clearRaceResp;
		const clearWaits: Promise<unknown>[] = [];
		const clearPort = vi.fn();
		listeners.get('message')?.({
			data: 'clear',
			ports: [{ postMessage: clearPort }],
			waitUntil: (p: Promise<unknown>) => clearWaits.push(p),
		});
		await Promise.all(clearWaits);
		expect(clearPort).toHaveBeenCalledWith('cleared');
		resolveClearRace(new Response(validShellHtml('2026.9.9'), {
			status: 200,
			headers: { 'content-type': 'text/html; charset=utf-8' },
		}));
		await Promise.all(clearRaceWaits);
		expect(cacheBuckets.has(APP_SHELL_HANDOFF_CACHE_NAME)).toBe(false);
		expect(postMessage).not.toHaveBeenCalledWith(expect.objectContaining({
			type: 'order',
			order: 'suggestReload',
			version: '2026.9.9',
		}));

		const regClientWaits: Promise<unknown>[] = [];
		listeners.get('message')?.({
			data: { msg: 'initialize', lang: 'en-US' },
			source: { id: 'client-1', postMessage },
			waitUntil: (p: Promise<unknown>) => regClientWaits.push(p),
		});
		await Promise.all(regClientWaits);
		getBucket('mk-cache-2026.1.0').set(APP_SHELL_CACHE_KEY_V2, validRes.clone());
		postMessage.mockClear();
		let resolveMatchAll: ((clients: Array<{ id?: string; postMessage: typeof postMessage }>) => void) | null = null;
		matchAll.mockImplementationOnce(() => new Promise((r) => { resolveMatchAll = r; }));
		fakeFetch.mockResolvedValueOnce(new Response(validShellHtml('2026.9.10'), {
			status: 200,
			headers: { 'content-type': 'text/html; charset=utf-8' },
		}));
		const matchAllRaceWaits: Promise<unknown>[] = [];
		let matchAllRaceResp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${currentOrigin}/`),
			respondWith: (p: Promise<Response>) => { matchAllRaceResp = p; },
			waitUntil: (p: Promise<unknown>) => matchAllRaceWaits.push(p),
		});
		await matchAllRaceResp;
		await vi.waitFor(() => {
			expect(resolveMatchAll).not.toBeNull();
		});
		const clearDuringMatchAllWaits: Promise<unknown>[] = [];
		listeners.get('message')?.({
			data: 'clear',
			ports: [{ postMessage: vi.fn() }],
			waitUntil: (p: Promise<unknown>) => clearDuringMatchAllWaits.push(p),
		});
		await Promise.all(clearDuringMatchAllWaits);
		resolveMatchAll?.([{ id: 'client-1', postMessage }]);
		await Promise.all(matchAllRaceWaits);
		expect(cacheBuckets.has(APP_SHELL_HANDOFF_CACHE_NAME)).toBe(false);
		expect(postMessage).not.toHaveBeenCalled();
	});

	test('tracks reloadSuggestionReason in Classic reload-suggest and suppresses banner during auto-upgrade', async () => {
		vi.resetModules();
		const {
			dismissReloadSuggestion,
			reloadSuggestionReason,
			shouldSuggestReload,
			suggestReload,
		} = await import('@/utility/reload-suggest.js');
		dismissReloadSuggestion();
		suggestReload('settings');
		expect(shouldSuggestReload.value).toBe(true);
		expect(reloadSuggestionReason.value).toBe('settings');
		suggestReload('version', { evictShell: false });
		expect(reloadSuggestionReason.value).toBe('version');
		suggestReload('settings');
		expect(reloadSuggestionReason.value).toBe('version');
		dismissReloadSuggestion();
		expect(shouldSuggestReload.value).toBe(false);
		expect(reloadSuggestionReason.value).toBeNull();

		const swListeners: Array<(ev: MessageEvent) => void> = [];
		Object.defineProperty(window.navigator, 'serviceWorker', {
			value: {
				addEventListener: (_type: string, fn: (ev: MessageEvent) => void) => swListeners.push(fn),
				startMessages: vi.fn(),
				register: vi.fn(async () => ({})),
				ready: Promise.resolve({ active: { postMessage: vi.fn() } }),
			},
			configurable: true,
		});
		const trySpy = vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(false);
		(window as Window & { __MISSKEY_TRY_COLD_BOOT_SW_UPGRADE__?: (v: unknown) => boolean }).__MISSKEY_TRY_COLD_BOOT_SW_UPGRADE__ = trySpy;
		try {
			const { initializeSw } = await import('@/utility/initialize-sw.js');
			await initializeSw();
			swListeners[0]?.({ data: { type: 'order', order: 'suggestReload', version: '2026.9.0' } } as MessageEvent);
			expect(trySpy).toHaveBeenCalledWith('2026.9.0');
			expect(shouldSuggestReload.value).toBe(false);
			swListeners[0]?.({ data: { type: 'order', order: 'suggestReload', version: '2026.9.0' } } as MessageEvent);
			expect(shouldSuggestReload.value).toBe(true);
			expect(reloadSuggestionReason.value).toBe('version');
		} finally {
			dismissReloadSuggestion();
			delete (window as Window & { __MISSKEY_TRY_COLD_BOOT_SW_UPGRADE__?: unknown }).__MISSKEY_TRY_COLD_BOOT_SW_UPGRADE__;
			Reflect.deleteProperty(window.navigator as Navigator & { serviceWorker?: unknown }, 'serviceWorker');
		}
	});

	test('injects SW shell hit marker idempotently right after head tag even with inline boot.js selector', () => {
		const inlineBootHtml = '<!doctype html><html><head><script>document.head.querySelector(\'meta[name="mk-sw-shell"][content="hit"]\');</script></head><body></body></html>';
		const marked = injectSwShellHitMarker(inlineBootHtml);
		expect(marked).toContain(`<head>${SW_SHELL_HIT_META_TAG}<script>`);
		expect(marked.match(/<meta\s+name="mk-sw-shell"\s+content="hit"\s*\/?>/gi)).toHaveLength(1);
		expect(marked.indexOf(SW_SHELL_HIT_META_TAG)).toBeLessThan(marked.indexOf('<script>'));
		expect(injectSwShellHitMarker(marked)).toBe(marked);
		expect(injectSwShellHitMarker('<div>no-head</div>')).toBe(`${SW_SHELL_HIT_META_TAG}<div>no-head</div>`);
	});
});
