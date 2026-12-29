/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createRequire } from 'node:module';
import path from 'node:path';
import vm from 'node:vm';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
	SW_BOOT_DESCRIPTOR_IDB_KEY,
	SW_BOOT_PREFETCH_PATH,
	SW_BOOT_PREFETCH_STATUS_HEADER,
	claimSwBootTimelinePrefetch,
	claimSwBootTimelinePrefetchDetailed,
	isValidSwBootPrefetchDescriptor,
} from '@@/js/sw-boot-descriptor.js';
import {
	APP_SHELL_CACHE_KEY_V2,
	APP_SHELL_HANDOFF_CACHE_NAME,
	BOOT_SHELL_CACHE_KEY,
	BOOT_SHELL_CACHE_NAME,
	BOOT_SHELL_ENDPOINT_PATH,
	BOOT_SHELL_ETAG_HEADER,
	BOOT_SHELL_STREAM_BOUNDARY,
	LEGACY_APP_SHELL_CACHE_KEY,
	SW_SHELL_HIT_META_TAG,
	extractHtmlShellVersion,
	isChannelHandleRedirectCandidate,
	isCleanRootNavigation,
	isEligibleForAppShellFallback,
	isSsrContextDeepLinkPath,
	mergePreservedAppShellHeaders,
	pickPreservedAppShellHeaders,
	shouldValidateViaBootShellEndpoint,
	splitStreamableBootShell,
	validateCandidateAppShell,
} from '../../../sw/src/scripts/navigation-shell.js';

const ORIGIN = 'https://example.com';

function validShellHtml(version = '2026.1.0', entryLine = 'const CLIENT_ENTRY = "scripts/entry.js";'): string {
	return `<!doctype html><html><head><script>const VERSION = '${version}';\n${entryLine}\nconst PAKKI_ENTRY = null;</script></head><body></body></html>`;
}

function streamableShellHtml(version = '2026.1.0', entryLine = 'const CLIENT_ENTRY = "scripts/entry.js";'): string {
	return `<!doctype html><html><head><style>#splash{opacity:1}</style></head><body><div id="splash"></div>${BOOT_SHELL_STREAM_BOUNDARY}<script>const VERSION = '${version}';\n${entryLine}\nconst PAKKI_ENTRY = null;</script></body></html>`;
}

function createFakeIndexedDb(storeData: Map<string, unknown>) {
	return {
		open: () => {
			const req: Record<string, any> = {
				result: null,
				onsuccess: null,
				onerror: null,
				onupgradeneeded: null,
			};
			queueMicrotask(() => {
				const db = {
					createObjectStore: () => ({}),
					transaction: () => {
						const tx: Record<string, any> = {
							oncomplete: null,
							onerror: null,
							onabort: null,
							objectStore: () => ({
								get: (key: string) => {
									const getReq: Record<string, any> = { result: storeData.get(key), onsuccess: null, onerror: null };
									queueMicrotask(() => {
										getReq.onsuccess?.();
										tx.oncomplete?.();
									});
									return getReq;
								},
								put: (val: unknown, key: string) => {
									storeData.set(key, val);
									const putReq: Record<string, any> = { onsuccess: null, onerror: null };
									queueMicrotask(() => {
										putReq.onsuccess?.();
										tx.oncomplete?.();
									});
									return putReq;
								},
								delete: (key: string) => {
									storeData.delete(key);
									const delReq: Record<string, any> = { onsuccess: null, onerror: null };
									queueMicrotask(() => {
										delReq.onsuccess?.();
										tx.oncomplete?.();
									});
									return delReq;
								},
							}),
						};
						return tx;
					},
				};
				req.result = db;
				req.onupgradeneeded?.();
				req.onsuccess?.();
			});
			return req;
		},
	};
}

async function createSwHarness(idbData: Map<string, unknown>) {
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
		const keyOf = (key: string | Request) => (typeof key === 'string' ? key : key.url);
		return {
			match: vi.fn(async (key: string | Request) => bucket.get(keyOf(key))?.clone()),
			put: vi.fn(async (key: string | Request, res: Response) => { bucket.set(keyOf(key), res.clone()); }),
			delete: vi.fn(async (key: string | Request) => bucket.delete(keyOf(key))),
		};
	};
	const fakeCaches = {
		match: vi.fn(async (key: string) => {
			for (const cache of cacheBuckets.values()) {
				const response = cache.get(key);
				if (response) return response.clone();
			}
			return undefined;
		}),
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
		ReadableStream,
		AbortController,
		TextEncoder,
		TextDecoder,
		setTimeout: (...args: Parameters<typeof setTimeout>) => globalThis.setTimeout(...args),
		clearTimeout: (...args: Parameters<typeof clearTimeout>) => globalThis.clearTimeout(...args),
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
		indexedDB: createFakeIndexedDb(idbData),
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

	return {
		listeners,
		cacheBuckets,
		getBucket,
		postMessage,
		update,
		skipWaiting,
		fakeFetch,
		matchAll,
	};
}

function makeNavRequest(url: string): Request {
	const req = new Request(url, { method: 'GET' });
	Object.defineProperty(req, 'mode', { value: 'navigate', configurable: true });
	return req;
}

describe('SW network-first boot shell helpers', () => {
	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
		window.localStorage.clear();
		window.document.getElementById('misskey_meta')?.remove();
	});

	test('SW shares locale initialization, reuses the full cached locale and isolates languages', async () => {
		const { listeners, getBucket, fakeFetch } = await createSwHarness(new Map());
		const cache = getBucket('mk-cache-2026.1.0');
		const locale = { _notification: {}, _offlineScreen: {}, reload: 'Reload' };
		const initialize = (lang: string, fullLocale = false) => {
			const waits: Promise<unknown>[] = [];
			listeners.get('message')?.({
				data: { msg: 'initialize', lang, fullLocale },
				waitUntil: (p: Promise<unknown>) => waits.push(p),
			});
			return Promise.all(waits);
		};
		cache.set('/assets/locales/ja-JP.2026.1.0.json', Response.json(locale));
		await initialize('ja-JP');
		expect(fakeFetch).not.toHaveBeenCalled();
		fakeFetch.mockImplementation(async () => Response.json(locale));
		await Promise.all([initialize('en-US'), initialize('en-US')]);
		await initialize('en-US');
		expect(fakeFetch).toHaveBeenCalledTimes(1);
		expect(await cache.get('/assets/locales/en-US.sw.2026.1.0.json')?.json()).toEqual(locale);
		await initialize('zh-CN', true);
		expect(fakeFetch).toHaveBeenCalledTimes(2);
		expect(fakeFetch.mock.calls[1][0]).toBe('/assets/locales/zh-CN.2026.1.0.json');
	});

	test.each(['missing', 'invalid', 'network'])('SW falls back to a full locale for a %s compact response', async reason => {
		const { listeners, getBucket, fakeFetch } = await createSwHarness(new Map());
		const locale = { _notification: {}, _offlineScreen: {}, reload: 'Reload' };
		if (reason === 'network') fakeFetch.mockRejectedValueOnce(new TypeError('unavailable'));
		else fakeFetch.mockResolvedValueOnce(reason === 'missing' ? new Response(null, { status: 404 }) : Response.json({}));
		fakeFetch.mockResolvedValueOnce(Response.json(locale));
		const waits: Promise<unknown>[] = [];
		listeners.get('message')?.({
			data: { msg: 'initialize', lang: 'en-US' },
			waitUntil: (p: Promise<unknown>) => waits.push(p),
		});
		await Promise.all(waits);
		const cache = getBucket('mk-cache-2026.1.0');
		expect(cache.has('/assets/locales/en-US.sw.2026.1.0.json')).toBe(false);
		expect(await cache.get('/assets/locales/en-US.2026.1.0.json')?.json()).toEqual(locale);
	});

	test('classifies boot-shell eligibility, SSR deep links, and channel redirect paths', () => {
		expect(isEligibleForAppShellFallback(new URL(`${ORIGIN}/api-doc`), ORIGIN)).toBe(false);
		expect(isEligibleForAppShellFallback(new URL(`${ORIGIN}/_boot_shell_`), ORIGIN)).toBe(false);
		expect(isEligibleForAppShellFallback(new URL(`${ORIGIN}/_info_card_`), ORIGIN)).toBe(false);
		expect(isEligibleForAppShellFallback(new URL(`${ORIGIN}/_sw_boot_prefetch_`), ORIGIN)).toBe(false);
		expect(isEligibleForAppShellFallback(new URL(`${ORIGIN}/users`), ORIGIN)).toBe(false);
		expect(isEligibleForAppShellFallback(new URL(`${ORIGIN}/users/123`), ORIGIN)).toBe(false);
		expect(isEligibleForAppShellFallback(new URL(`${ORIGIN}/?__mk_sw_bypass=1`), ORIGIN)).toBe(false);
		expect(isEligibleForAppShellFallback(new URL(`${ORIGIN}/timeline`), ORIGIN)).toBe(true);

		expect(isSsrContextDeepLinkPath('/notes/123')).toBe(true);
		expect(isSsrContextDeepLinkPath('/@alice')).toBe(true);
		expect(isSsrContextDeepLinkPath('/clips/abc')).toBe(true);
		expect(isSsrContextDeepLinkPath('/timeline')).toBe(false);

		expect(isChannelHandleRedirectCandidate('/@ch_news')).toBe(true);
		expect(isChannelHandleRedirectCandidate('/@CH_News')).toBe(true);
		expect(isChannelHandleRedirectCandidate('/@alice')).toBe(false);

		expect(shouldValidateViaBootShellEndpoint(new URL(`${ORIGIN}/`), { hasSignedInAccount: false, expectedOrigin: ORIGIN })).toBe(true);
		expect(shouldValidateViaBootShellEndpoint(new URL(`${ORIGIN}/notifications`), { hasSignedInAccount: false, expectedOrigin: ORIGIN })).toBe(true);
		expect(shouldValidateViaBootShellEndpoint(new URL(`${ORIGIN}/notes/123`), { hasSignedInAccount: false, expectedOrigin: ORIGIN })).toBe(false);
		expect(shouldValidateViaBootShellEndpoint(new URL(`${ORIGIN}/notes/123`), { hasSignedInAccount: true, expectedOrigin: ORIGIN })).toBe(true);
		expect(shouldValidateViaBootShellEndpoint(new URL(`${ORIGIN}/@alice`), { hasSignedInAccount: false, expectedOrigin: ORIGIN })).toBe(false);
		expect(shouldValidateViaBootShellEndpoint(new URL(`${ORIGIN}/@alice`), { hasSignedInAccount: true, expectedOrigin: ORIGIN })).toBe(true);
		expect(shouldValidateViaBootShellEndpoint(new URL(`${ORIGIN}/clips/abc`), { hasSignedInAccount: false, expectedOrigin: ORIGIN })).toBe(false);
		expect(shouldValidateViaBootShellEndpoint(new URL(`${ORIGIN}/clips/abc`), { hasSignedInAccount: true, expectedOrigin: ORIGIN })).toBe(true);
		expect(shouldValidateViaBootShellEndpoint(new URL(`${ORIGIN}/cli`), { hasSignedInAccount: true, expectedOrigin: ORIGIN })).toBe(false);
		expect(shouldValidateViaBootShellEndpoint(new URL(`${ORIGIN}/bios`), { hasSignedInAccount: true, expectedOrigin: ORIGIN })).toBe(false);
		expect(shouldValidateViaBootShellEndpoint(new URL(`${ORIGIN}/@ch_news`), { hasSignedInAccount: true, expectedOrigin: ORIGIN })).toBe(false);
		expect(shouldValidateViaBootShellEndpoint(new URL(`${ORIGIN}/users/123`), { hasSignedInAccount: true, expectedOrigin: ORIGIN })).toBe(false);
	});

	test('validates boot shell HTML with optional version check and merges preserved security headers', () => {
		const baseRes = {
			status: 200,
			redirected: false,
			type: 'basic' as ResponseType,
			url: `${ORIGIN}${BOOT_SHELL_ENDPOINT_PATH}`,
			headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
		};

		expect(extractHtmlShellVersion(validShellHtml('2026.2.0'))).toBe('2026.2.0');
		expect(validateCandidateAppShell({
			response: baseRes,
			html: validShellHtml('2026.9.9'),
		})).toEqual({ ok: true, version: '2026.9.9' });

		expect(validateCandidateAppShell({
			response: baseRes,
			html: `<div id="misskey_clientCtx"></div>${validShellHtml()}`,
		})).toEqual({ ok: false, reason: 'ssr-ctx' });

		expect(validateCandidateAppShell({
			response: baseRes,
			html: '<html>maintenance</html>',
		})).toEqual({ ok: false, reason: 'missing-entry', detectedVersion: null });

		const cachedHeaders = new Headers({
			'Content-Security-Policy': "default-src 'self'",
			'X-Frame-Options': 'DENY',
			'Set-Cookie': 'secret=drop-me',
		});
		const freshHeaders = new Headers({
			'Content-Security-Policy': "default-src 'self' https://cdn.example",
			'Referrer-Policy': 'strict-origin-when-cross-origin',
		});
		const picked = pickPreservedAppShellHeaders(cachedHeaders);
		expect(picked['content-security-policy']).toBe("default-src 'self'");
		expect(picked['x-frame-options']).toBe('DENY');
		expect(picked['cache-control']).toBe('no-store');
		expect('set-cookie' in picked).toBe(false);

		const merged = mergePreservedAppShellHeaders(cachedHeaders, freshHeaders);
		expect(merged['content-security-policy']).toBe("default-src 'self' https://cdn.example");
		expect(merged['x-frame-options']).toBe('DENY');
		expect(merged['referrer-policy']).toBe('strict-origin-when-cross-origin');
		expect(merged['cache-control']).toBe('no-store');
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

	test('SW serves network-first /_boot_shell_ with 304 revalidation, 200 cross-version deploy, deep-link routing, and offline fallback', async () => {
		const idbData = new Map<string, unknown>();
		const harness = await createSwHarness(idbData);
		const { listeners, cacheBuckets, getBucket, postMessage, update, fakeFetch } = harness;

		const legacyBucket = getBucket('mk-cache-2026.1.0');
		legacyBucket.set(LEGACY_APP_SHELL_CACHE_KEY, new Response(validShellHtml('2026.1.0')));
		legacyBucket.set(APP_SHELL_CACHE_KEY_V2, new Response(validShellHtml('2026.1.0')));
		getBucket(APP_SHELL_HANDOFF_CACHE_NAME).set('/__mk_app_shell_handoff_v1__', new Response(validShellHtml('2026.2.0')));

		const activateWaits: Promise<unknown>[] = [];
		listeners.get('activate')?.({ waitUntil: (p: Promise<unknown>) => activateWaits.push(p) });
		await Promise.all(activateWaits);
		expect(legacyBucket.has(LEGACY_APP_SHELL_CACHE_KEY)).toBe(false);
		expect(legacyBucket.has(APP_SHELL_CACHE_KEY_V2)).toBe(false);
		expect(cacheBuckets.has(APP_SHELL_HANDOFF_CACHE_NAME)).toBe(false);

		fakeFetch.mockResolvedValueOnce(new Response(streamableShellHtml('2026.1.0'), {
			status: 200,
			headers: {
				'content-type': 'text/html; charset=utf-8',
				'etag': '"etag-v1"',
				'x-frame-options': 'DENY',
				'content-security-policy': "default-src 'self'",
			},
		}));
		const firstWaits: Promise<unknown>[] = [];
		let firstResp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${ORIGIN}/`),
			respondWith: (p: Promise<Response>) => { firstResp = p; },
			waitUntil: (p: Promise<unknown>) => firstWaits.push(p),
		});
		const r1 = await firstResp;
		await Promise.all(firstWaits);
		expect(r1.status).toBe(200);
		expect(await r1.text()).toContain("const VERSION = '2026.1.0'");
		expect(fakeFetch).toHaveBeenLastCalledWith(BOOT_SHELL_ENDPOINT_PATH, expect.objectContaining({
			method: 'GET',
			cache: 'no-store',
		}));
		const storedBootShell = getBucket(BOOT_SHELL_CACHE_NAME).get(BOOT_SHELL_CACHE_KEY);
		expect(storedBootShell?.headers.get(BOOT_SHELL_ETAG_HEADER)).toBe('"etag-v1"');

		fakeFetch.mockResolvedValueOnce(new Response(null, {
			status: 304,
			headers: {
				'etag': 'W/"etag-v1"',
				'referrer-policy': 'strict-origin-when-cross-origin',
			},
		}));
		const secondWaits: Promise<unknown>[] = [];
		let secondResp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${ORIGIN}/timeline`),
			respondWith: (p: Promise<Response>) => { secondResp = p; },
			waitUntil: (p: Promise<unknown>) => secondWaits.push(p),
		});
		const r2 = await secondResp;
		expect(r2.status).toBe(200);
		const r2Html = await r2.text();
		await Promise.all(secondWaits);
		expect(r2Html).toContain(SW_SHELL_HIT_META_TAG);
		expect(r2Html).toContain('window.location.replace(window.location.href)');
		expect(r2.headers.get('x-frame-options')).toBe('DENY');
		expect(getBucket(BOOT_SHELL_CACHE_NAME).get(BOOT_SHELL_CACHE_KEY)?.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
		expect(fakeFetch).toHaveBeenLastCalledWith(BOOT_SHELL_ENDPOINT_PATH, expect.objectContaining({
			headers: { 'If-None-Match': '"etag-v1"' },
		}));
		expect(update).not.toHaveBeenCalled();

		fakeFetch.mockResolvedValueOnce(new Response(null, {
			status: 304,
			headers: {
				'etag': 'W/"etag-v1"',
				'referrer-policy': 'strict-origin-when-cross-origin',
			},
		}));
		const secondStableWaits: Promise<unknown>[] = [];
		let secondStableResp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${ORIGIN}/timeline`),
			respondWith: (p: Promise<Response>) => { secondStableResp = p; },
			waitUntil: (p: Promise<unknown>) => secondStableWaits.push(p),
		});
		const r2Stable = await secondStableResp;
		const r2StableHtml = await r2Stable.text();
		await Promise.all(secondStableWaits);
		expect(r2StableHtml).toContain("const VERSION = '2026.1.0'");
		expect(r2StableHtml).toContain(SW_SHELL_HIT_META_TAG);
		expect(r2Stable.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');

		fakeFetch.mockResolvedValueOnce(new Response(streamableShellHtml('2026.2.0'), {
			status: 200,
			headers: {
				'content-type': 'text/html; charset=utf-8',
				'etag': '"etag-v2"',
				'x-frame-options': 'DENY',
				'content-security-policy': "default-src 'self'",
				'referrer-policy': 'strict-origin-when-cross-origin',
			},
		}));
		const deployWaits: Promise<unknown>[] = [];
		let deployResp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${ORIGIN}/`),
			respondWith: (p: Promise<Response>) => { deployResp = p; },
			waitUntil: (p: Promise<unknown>) => deployWaits.push(p),
		});
		const r3 = await deployResp;
		const r3Html = await r3.text();
		await Promise.all(deployWaits);
		expect(r3.status).toBe(200);
		expect(r3Html).toContain("const VERSION = '2026.2.0'");
		expect(update).toHaveBeenCalledTimes(1);
		expect(postMessage).not.toHaveBeenCalled();
		expect(getBucket(BOOT_SHELL_CACHE_NAME).get(BOOT_SHELL_CACHE_KEY)?.headers.get(BOOT_SHELL_ETAG_HEADER)).toBe('"etag-v2"');

		fakeFetch.mockClear();
		fakeFetch.mockResolvedValueOnce(new Response('<html>ssr-note</html>', {
			status: 200,
			headers: { 'content-type': 'text/html; charset=utf-8' },
		}));
		let guestDeepResp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${ORIGIN}/notes/abc`),
			respondWith: (p: Promise<Response>) => { guestDeepResp = p; },
			waitUntil: () => {},
		});
		expect(await (await guestDeepResp).text()).toBe('<html>ssr-note</html>');
		expect((fakeFetch.mock.calls[0]?.[0] as Request).url).toBe(`${ORIGIN}/notes/abc`);

		idbData.set('pizzax::base', {
			accountHost: 'example.com',
			accountTokens: { 'example.com/u1': 'tok-1' },
		});
		fakeFetch.mockClear();
		fakeFetch.mockResolvedValueOnce(new Response(null, { status: 304 }));
		let signedDeepResp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${ORIGIN}/notes/abc`),
			respondWith: (p: Promise<Response>) => { signedDeepResp = p; },
			waitUntil: () => {},
		});
		expect(await (await signedDeepResp).text()).toContain("const VERSION = '2026.2.0'");
		expect(fakeFetch.mock.calls[0]?.[0]).toBe(BOOT_SHELL_ENDPOINT_PATH);

		fakeFetch.mockClear();
		fakeFetch.mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: '/channels/1' } }));
		let channelResp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${ORIGIN}/@ch_news`),
			respondWith: (p: Promise<Response>) => { channelResp = p; },
			waitUntil: () => {},
		});
		expect((await channelResp).status).toBe(302);
		expect((fakeFetch.mock.calls[0]?.[0] as Request).url).toBe(`${ORIGIN}/@ch_news`);

		fakeFetch.mockResolvedValue(new Response('bad gateway', { status: 502 }));
		let outageResp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${ORIGIN}/`),
			resultingClientId: 'win-outage',
			respondWith: (p: Promise<Response>) => { outageResp = p; },
			waitUntil: () => {},
		});
		const outageHtml = await (await outageResp).text();
		expect(outageHtml).toContain(SW_SHELL_HIT_META_TAG);
		expect(outageHtml).toContain('id="mk-sw-offline"');
		expect(outageHtml).toContain('id="mk-sw-offline-style"');
		expect(outageHtml).toContain('id="mk-sw-offline-reload"');
		expect(outageHtml).not.toContain('const VERSION =');
		expect(outageHtml).not.toContain('CLIENT_ENTRY');
		expect(outageHtml).not.toContain('onclick=');
		expect(getBucket(BOOT_SHELL_CACHE_NAME).has(BOOT_SHELL_CACHE_KEY)).toBe(true);

		const bypassWaits: Promise<unknown>[] = [];
		fakeFetch.mockResolvedValueOnce(new Response('<html>bypass</html>', {
			status: 200,
			headers: { 'content-type': 'text/html; charset=utf-8' },
		}));
		let bypassResp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${ORIGIN}/?__mk_sw_bypass=1`),
			respondWith: (p: Promise<Response>) => { bypassResp = p; },
			waitUntil: (p: Promise<unknown>) => bypassWaits.push(p),
		});
		expect(await (await bypassResp).text()).toBe('<html>bypass</html>');
		expect(cacheBuckets.has(BOOT_SHELL_CACHE_NAME)).toBe(false);

		fakeFetch.mockResolvedValueOnce(new Response('<html>cf-502</html>', {
			status: 502,
			headers: { 'content-type': 'text/html; charset=utf-8' },
		}));
		fakeFetch.mockResolvedValueOnce(new Response('<html>cf-502</html>', {
			status: 502,
			headers: { 'content-type': 'text/html; charset=utf-8' },
		}));
		let bypass502Resp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${ORIGIN}/?__mk_sw_bypass=1`),
			respondWith: (p: Promise<Response>) => { bypass502Resp = p; },
			waitUntil: () => {},
		});
		const bypass502Html = await (await bypass502Resp).text();
		expect(bypass502Html).toContain('id="mk-sw-offline"');
		expect(bypass502Html).not.toContain('cf-502');

		fakeFetch.mockResolvedValueOnce(new Response('{"hello":"v2"}', {
			status: 200,
			headers: {
				'content-type': 'application/json',
				'cache-control': 'public, max-age=31536000, immutable',
			},
		}));
		let localeResp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: new Request(`${ORIGIN}/assets/locales/en-US.2026.2.0.json`, { method: 'GET' }),
			respondWith: (p: Promise<Response>) => { localeResp = p; },
			waitUntil: () => {},
		});
		expect(await (await localeResp).text()).toBe('{"hello":"v2"}');
		await Promise.resolve();
		expect(getBucket('mk-cache-2026.1.0').has(`${ORIGIN}/assets/locales/en-US.2026.2.0.json`)).toBe(true);

		fakeFetch.mockResolvedValueOnce(new Response('{"hello":"temp"}', {
			status: 200,
			headers: {
				'content-type': 'application/json',
				'cache-control': 'no-cache',
			},
		}));
		let nonImmutableLocaleResp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: new Request(`${ORIGIN}/assets/locales/en-US.2026.3.0.json`, { method: 'GET' }),
			respondWith: (p: Promise<Response>) => { nonImmutableLocaleResp = p; },
			waitUntil: () => {},
		});
		expect(await (await nonImmutableLocaleResp).text()).toBe('{"hello":"temp"}');
		await Promise.resolve();
		expect(getBucket('mk-cache-2026.1.0').has(`${ORIGIN}/assets/locales/en-US.2026.3.0.json`)).toBe(false);
	});

	test('SW prefetches initial timeline in parallel with /_boot_shell_, serves one-shot JSON claim, and rejects legacy X-Pari-Wire responses', async () => {
		const idbData = new Map<string, unknown>();
		const harness = await createSwHarness(idbData);
		const { listeners, fakeFetch } = harness;

		const timelineKey = 'classic:u1:notes/timeline:[["limit",15]]';
		const validDescriptor = {
			v: 1,
			host: 'example.com',
			ui: 'classic',
			accountId: 'u1',
			token: 'tok-secret',
			clientHeader: 'classic-pwa-mobile',
			timeline: {
				endpoint: 'notes/timeline',
				body: { limit: 15 },
				key: timelineKey,
				supportsRootPath: true,
			},
			updatedAt: Date.now(),
		};

		expect(isValidSwBootPrefetchDescriptor(validDescriptor, 'example.com')).toBe(true);
		expect(isValidSwBootPrefetchDescriptor({ ...validDescriptor, host: 'evil.example' }, 'example.com')).toBe(false);
		expect(isValidSwBootPrefetchDescriptor({
			...validDescriptor,
			timeline: { ...validDescriptor.timeline, endpoint: 'notes/create' },
		}, 'example.com')).toBe(false);
		expect(isValidSwBootPrefetchDescriptor({
			...validDescriptor,
			timeline: { ...validDescriptor.timeline, endpoint: 'antennas/notes', key: 'classic:u1:antennas/notes:[["limit",15]]' },
		}, 'example.com')).toBe(true);
		expect(isValidSwBootPrefetchDescriptor({
			...validDescriptor,
			timeline: { ...validDescriptor.timeline, endpoint: 'i/notifications', key: 'classic:u1:i/notifications:[["limit",15]]' },
		}, 'example.com')).toBe(false);
		expect(isCleanRootNavigation(new URL(`${ORIGIN}/`), ORIGIN)).toBe(true);
		expect(isCleanRootNavigation(new URL(`${ORIGIN}/timeline`), ORIGIN)).toBe(true);
		expect(isCleanRootNavigation(new URL(`${ORIGIN}/?utm_source=tg&utm_medium=social`), ORIGIN)).toBe(true);
		expect(isCleanRootNavigation(new URL(`${ORIGIN}/timeline?fbclid=abc&gclid=def`), ORIGIN)).toBe(true);
		expect(isCleanRootNavigation(new URL('https://evil.example/'), ORIGIN)).toBe(false);
		expect(isCleanRootNavigation(new URL(`${ORIGIN}/?pwa_handoff=1`), ORIGIN)).toBe(false);
		expect(isCleanRootNavigation(new URL(`${ORIGIN}/?__mk_sw_bypass=1`), ORIGIN)).toBe(false);
		expect(isCleanRootNavigation(new URL(`${ORIGIN}/?loginId=u1`), ORIGIN)).toBe(false);
		expect(isCleanRootNavigation(new URL(`${ORIGIN}/?safemode=true`), ORIGIN)).toBe(false);
		expect(isCleanRootNavigation(new URL(`${ORIGIN}/?ui=pakki`), ORIGIN)).toBe(false);
		expect(isCleanRootNavigation(new URL(`${ORIGIN}/?pakki=standalone`), ORIGIN)).toBe(false);
		expect(isCleanRootNavigation(new URL(`${ORIGIN}/?zen=1`), ORIGIN)).toBe(false);
		expect(isCleanRootNavigation(new URL(`${ORIGIN}/timeline?src=local`), ORIGIN)).toBe(false);
		expect(isCleanRootNavigation(new URL(`${ORIGIN}/?unknown=1`), ORIGIN)).toBe(false);
		expect(isValidSwBootPrefetchDescriptor({
			...validDescriptor,
			timeline: { ...validDescriptor.timeline, body: { i: 'leak' } },
		}, 'example.com')).toBe(false);

		idbData.set(SW_BOOT_DESCRIPTOR_IDB_KEY, validDescriptor);

		const rawNotes = [
			{ id: 'n1', user: { id: 'u2', username: 'alice', host: null, avatarUrl: 'https://cdn.example/a.png', emojis: {}, onlineStatus: 'online', badgeRoles: [] } },
			{ id: 'n2', user: { id: 'u2', username: 'alice', host: null, avatarUrl: 'https://cdn.example/a.png', emojis: {}, onlineStatus: 'online', badgeRoles: [] } },
		];
		let resolveShell!: (res: Response) => void;
		const shellPromise = new Promise<Response>((r) => { resolveShell = r; });

		fakeFetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
			if (input === BOOT_SHELL_ENDPOINT_PATH) return shellPromise;
			if (input === '/api/notes/timeline') {
				expect(init?.method).toBe('POST');
				expect(new Headers(init?.headers).get('x-pari-wire')).toBeNull();
				expect(JSON.parse(String(init?.body))).toEqual({ limit: 15, i: 'tok-secret' });
				return new Response(JSON.stringify(rawNotes), {
					status: 200,
					headers: {
						'content-type': 'application/json; charset=utf-8',
					},
				});
			}
			throw new Error(`Unexpected fetch: ${String(input)}`);
		});

		const navWaits: Promise<unknown>[] = [];
		let navResp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${ORIGIN}/`),
			resultingClientId: 'win-1',
			respondWith: (p: Promise<Response>) => { navResp = p; },
			waitUntil: (p: Promise<unknown>) => navWaits.push(p),
		});
		await vi.waitFor(() => {
			expect(fakeFetch.mock.calls.some(call => call[0] === '/api/notes/timeline')).toBe(true);
		});
		expect(fakeFetch.mock.calls.some(call => call[0] === BOOT_SHELL_ENDPOINT_PATH)).toBe(true);
		resolveShell(new Response(streamableShellHtml('2026.1.0'), {
			status: 200,
			headers: { 'content-type': 'text/html; charset=utf-8', 'etag': '"e1"' },
		}));
		await navResp;
		await Promise.all(navWaits);

		const swFetchForClaim = async (input: RequestInfo | URL) => {
			let claimResp!: Promise<Response>;
			listeners.get('fetch')?.({
				request: new Request(new URL(String(input), ORIGIN).toString(), { method: 'GET' }),
				clientId: 'win-1',
				respondWith: (p: Promise<Response>) => { claimResp = p; },
				waitUntil: () => {},
			});
			return await claimResp;
		};

		Object.defineProperty(window.navigator, 'serviceWorker', {
			value: { controller: { postMessage: vi.fn() } },
			configurable: true,
		});
		try {
			const ingested: unknown[] = [];
			const claimed = await claimSwBootTimelinePrefetch<typeof rawNotes[number]>({
				key: timelineKey,
				fetchImpl: swFetchForClaim as unknown as typeof fetch,
				onIngest: (d) => ingested.push(d),
			});
			expect(claimed).toEqual(rawNotes);
			expect(ingested).toHaveLength(1);

			const secondClaim = await claimSwBootTimelinePrefetch({
				key: timelineKey,
				fetchImpl: swFetchForClaim as unknown as typeof fetch,
			});
			expect(secondClaim).toBeNull();

			const legacyWireClaim = await claimSwBootTimelinePrefetch({
				key: timelineKey,
				fetchImpl: (async () => new Response(JSON.stringify({ __pariWire: 1, u: [], d: rawNotes }), {
					status: 200,
					headers: { 'content-type': 'application/json', 'x-pari-wire': '1' },
				})) as unknown as typeof fetch,
			});
			expect(legacyWireClaim).toBeNull();
		} finally {
			Reflect.deleteProperty(window.navigator as Navigator & { serviceWorker?: unknown }, 'serviceWorker');
		}

		fakeFetch.mockClear();
		const mismatchWaits: Promise<unknown>[] = [];
		let mismatchNavResp!: Promise<Response>;
		fakeFetch.mockImplementation(async (input: RequestInfo | URL) => {
			if (input === BOOT_SHELL_ENDPOINT_PATH) return new Response(null, { status: 304 });
			return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
		});
		listeners.get('fetch')?.({
			request: makeNavRequest(`${ORIGIN}/`),
			resultingClientId: 'win-2',
			respondWith: (p: Promise<Response>) => { mismatchNavResp = p; },
			waitUntil: (p: Promise<unknown>) => mismatchWaits.push(p),
		});
		await mismatchNavResp;
		await Promise.all(mismatchWaits);
		let mismatchClaim!: Promise<Response>;
		listeners.get('fetch')?.({
			request: new Request(`${ORIGIN}${SW_BOOT_PREFETCH_PATH}?key=other-key`, { method: 'GET' }),
			clientId: 'win-2',
			respondWith: (p: Promise<Response>) => { mismatchClaim = p; },
			waitUntil: () => {},
		});
		expect((await mismatchClaim).status).toBe(204);
		expect((await mismatchClaim).headers.get(SW_BOOT_PREFETCH_STATUS_HEADER)).toBe('miss');

		fakeFetch.mockClear();
		idbData.set(SW_BOOT_DESCRIPTOR_IDB_KEY, {
			...validDescriptor,
			timeline: { ...validDescriptor.timeline, supportsRootPath: false },
		});
		const guestWaits: Promise<unknown>[] = [];
		let guestResp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${ORIGIN}/`),
			resultingClientId: 'win-guest',
			respondWith: (p: Promise<Response>) => { guestResp = p; },
			waitUntil: (p: Promise<unknown>) => guestWaits.push(p),
		});
		await guestResp;
		await Promise.all(guestWaits);
		expect(fakeFetch.mock.calls.some(call => call[0] === '/api/notes/timeline')).toBe(false);

		idbData.set(SW_BOOT_DESCRIPTOR_IDB_KEY, validDescriptor);
		const clearWaits: Promise<unknown>[] = [];
		const clearPort = vi.fn();
		listeners.get('message')?.({
			data: { msg: 'clearBootPrefetch', deleteDescriptor: true },
			ports: [{ postMessage: clearPort }],
			waitUntil: (p: Promise<unknown>) => clearWaits.push(p),
		});
		await Promise.all(clearWaits);
		expect(clearPort).toHaveBeenCalledWith('cleared');
		expect(idbData.has(SW_BOOT_DESCRIPTOR_IDB_KEY)).toBe(false);

		idbData.set(SW_BOOT_DESCRIPTOR_IDB_KEY, validDescriptor);
		fakeFetch.mockClear();
		fakeFetch.mockImplementation(async (input: RequestInfo | URL) => {
			if (input === BOOT_SHELL_ENDPOINT_PATH) return new Response(null, { status: 304 });
			return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
		});
		const emptyIdWaits: Promise<unknown>[] = [];
		let emptyIdNavResp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${ORIGIN}/`),
			resultingClientId: '',
			respondWith: (p: Promise<Response>) => { emptyIdNavResp = p; },
			waitUntil: (p: Promise<unknown>) => emptyIdWaits.push(p),
		});
		await emptyIdNavResp;
		await Promise.all(emptyIdWaits);
		expect(fakeFetch.mock.calls.some(call => call[0] === '/api/notes/timeline')).toBe(false);

		fakeFetch.mockClear();
		let resolveInFlightPrefetch!: (res: Response) => void;
		let inFlightSignal: AbortSignal | undefined;
		fakeFetch.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
			if (input === BOOT_SHELL_ENDPOINT_PATH) return Promise.resolve(new Response(null, { status: 304 }));
			inFlightSignal = init?.signal as AbortSignal | undefined;
			return new Promise<Response>((r) => { resolveInFlightPrefetch = r; });
		});
		const raceWaits: Promise<unknown>[] = [];
		let raceNavResp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${ORIGIN}/`),
			resultingClientId: 'win-race',
			respondWith: (p: Promise<Response>) => { raceNavResp = p; },
			waitUntil: (p: Promise<unknown>) => raceWaits.push(p),
		});
		await raceNavResp;
		await vi.waitFor(() => {
			expect(inFlightSignal).toBeDefined();
		});

		let navClaimResp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${ORIGIN}${SW_BOOT_PREFETCH_PATH}?key=${encodeURIComponent(timelineKey)}`),
			clientId: 'win-race',
			respondWith: (p: Promise<Response>) => { navClaimResp = p; },
			waitUntil: () => {},
		});
		expect((await navClaimResp).status).toBe(204);

		let emptyClientClaim!: Promise<Response>;
		listeners.get('fetch')?.({
			request: new Request(`${ORIGIN}${SW_BOOT_PREFETCH_PATH}?key=${encodeURIComponent(timelineKey)}`, { method: 'GET' }),
			clientId: '',
			respondWith: (p: Promise<Response>) => { emptyClientClaim = p; },
			waitUntil: () => {},
		});
		expect((await emptyClientClaim).status).toBe(204);

		let claimedInFlightResp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: new Request(`${ORIGIN}${SW_BOOT_PREFETCH_PATH}?key=${encodeURIComponent(timelineKey)}`, { method: 'GET' }),
			clientId: 'win-race',
			respondWith: (p: Promise<Response>) => { claimedInFlightResp = p; },
			waitUntil: () => {},
		});
		const clearMidWaits: Promise<unknown>[] = [];
		listeners.get('message')?.({
			data: { msg: 'clearBootPrefetch', deleteDescriptor: true },
			ports: [{ postMessage: vi.fn() }],
			waitUntil: (p: Promise<unknown>) => clearMidWaits.push(p),
		});
		await Promise.all(clearMidWaits);
		expect(inFlightSignal?.aborted).toBe(true);
		resolveInFlightPrefetch(new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } }));
		expect((await claimedInFlightResp).status).toBe(204);
		expect((await claimedInFlightResp).headers.get(SW_BOOT_PREFETCH_STATUS_HEADER)).toBe('miss');
		await Promise.all(raceWaits);
	});

	test('SW retains failed and timed-out boot prefetch slots for one-shot x-mk-sw-prefetch claims', async () => {
		const idbData = new Map<string, unknown>();
		const timelineKey = 'classic:u1:notes/timeline:[["limit",15]]';
		idbData.set(SW_BOOT_DESCRIPTOR_IDB_KEY, {
			v: 1,
			host: 'example.com',
			ui: 'classic',
			accountId: 'u1',
			token: 'tok-secret',
			clientHeader: 'classic-pwa-mobile',
			timeline: {
				endpoint: 'notes/timeline',
				body: { limit: 15 },
				key: timelineKey,
				supportsRootPath: true,
			},
			updatedAt: Date.now(),
		});
		const { listeners, getBucket, fakeFetch } = await createSwHarness(idbData);
		getBucket(BOOT_SHELL_CACHE_NAME).set(BOOT_SHELL_CACHE_KEY, new Response(streamableShellHtml('2026.1.0'), {
			status: 200,
			headers: { 'content-type': 'text/html; charset=utf-8', 'etag': '"e-prefetch"' },
		}));

		const claimWithSw = async (clientId: string, key = timelineKey) => {
			let claimResp!: Promise<Response>;
			listeners.get('fetch')?.({
				request: new Request(`${ORIGIN}${SW_BOOT_PREFETCH_PATH}?key=${encodeURIComponent(key)}`, { method: 'GET' }),
				clientId,
				respondWith: (p: Promise<Response>) => { claimResp = p; },
				waitUntil: () => {},
			});
			return await claimResp;
		};

		fakeFetch.mockImplementation(async (input: RequestInfo | URL) => {
			if (input === BOOT_SHELL_ENDPOINT_PATH) return new Response(null, { status: 304 });
			return new Response('bad gateway', { status: 502 });
		});
		const failWaits: Promise<unknown>[] = [];
		let failNavResp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${ORIGIN}/`),
			resultingClientId: 'win-fail',
			respondWith: (p: Promise<Response>) => { failNavResp = p; },
			waitUntil: (p: Promise<unknown>) => failWaits.push(p),
		});
		await (await failNavResp).text();
		await Promise.all(failWaits);

		Object.defineProperty(window.navigator, 'serviceWorker', {
			value: { controller: { postMessage: vi.fn() } },
			configurable: true,
		});
		try {
			const failedDetail = await claimSwBootTimelinePrefetchDetailed({
				key: timelineKey,
				fetchImpl: (async (input: RequestInfo | URL) => claimWithSw('win-fail', new URL(String(input), ORIGIN).searchParams.get('key') ?? '')) as unknown as typeof fetch,
			});
			expect(failedDetail).toEqual({ status: 'attempt-failed', reason: 'failed' });

			const secondMiss = await claimSwBootTimelinePrefetchDetailed({
				key: timelineKey,
				fetchImpl: (async (input: RequestInfo | URL) => claimWithSw('win-fail', new URL(String(input), ORIGIN).searchParams.get('key') ?? '')) as unknown as typeof fetch,
			});
			expect(secondMiss).toEqual({ status: 'miss' });

			const timeoutDetail = await claimSwBootTimelinePrefetchDetailed({
				key: timelineKey,
				fetchImpl: (async () => new Response(null, {
					status: 204,
					headers: { [SW_BOOT_PREFETCH_STATUS_HEADER]: 'timeout' },
				})) as unknown as typeof fetch,
			});
			expect(timeoutDetail).toEqual({ status: 'attempt-failed', reason: 'timeout' });
		} finally {
			Reflect.deleteProperty(window.navigator as Navigator & { serviceWorker?: unknown }, 'serviceWorker');
		}

		const timeoutHarness = await createSwHarness(idbData);
		timeoutHarness.getBucket(BOOT_SHELL_CACHE_NAME).set(BOOT_SHELL_CACHE_KEY, new Response(streamableShellHtml('2026.1.0'), {
			status: 200,
			headers: { 'content-type': 'text/html; charset=utf-8', 'etag': '"e-to"' },
		}));
		timeoutHarness.fakeFetch.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
			if (input === BOOT_SHELL_ENDPOINT_PATH) return Promise.resolve(new Response(null, { status: 304 }));
			return new Promise<Response>((_resolve, reject) => {
				init?.signal?.addEventListener('abort', () => {
					reject(init.signal?.reason ?? new Error('timeout'));
				}, { once: true });
			});
		});
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		try {
			const timeoutWaits: Promise<unknown>[] = [];
			let timeoutNavResp!: Promise<Response>;
			timeoutHarness.listeners.get('fetch')?.({
				request: makeNavRequest(`${ORIGIN}/`),
				resultingClientId: 'win-timeout',
				respondWith: (p: Promise<Response>) => { timeoutNavResp = p; },
				waitUntil: (p: Promise<unknown>) => timeoutWaits.push(p),
			});
			await (await timeoutNavResp).text();
			for (let i = 0; i < 6; i++) await Promise.resolve();
			expect(timeoutHarness.fakeFetch.mock.calls.some(call => call[0] === '/api/notes/timeline')).toBe(true);
			await vi.advanceTimersByTimeAsync(11_000);
			await Promise.all(timeoutWaits);
			let timeoutClaimResp!: Promise<Response>;
			timeoutHarness.listeners.get('fetch')?.({
				request: new Request(`${ORIGIN}${SW_BOOT_PREFETCH_PATH}?key=${encodeURIComponent(timelineKey)}`, { method: 'GET' }),
				clientId: 'win-timeout',
				respondWith: (p: Promise<Response>) => { timeoutClaimResp = p; },
				waitUntil: () => {},
			});
			const res = await timeoutClaimResp;
			expect(res.status).toBe(204);
			expect(res.headers.get(SW_BOOT_PREFETCH_STATUS_HEADER)).toBe('timeout');
		} finally {
			vi.useRealTimers();
		}
	});

	test('SW streams splash prefix immediately, swaps new version suffix in-stream, upgrades legacy cache, handles maintenance eviction, and warms on message', async () => {
		expect(splitStreamableBootShell(validShellHtml('2026.1.0'))).toBeNull();
		const split = splitStreamableBootShell(streamableShellHtml('2026.1.0'));
		expect(split).not.toBeNull();
		expect(split?.prefix).toContain('id="splash"');
		expect(split?.prefix).not.toContain('const VERSION =');
		expect(split?.suffix).toContain("const VERSION = '2026.1.0'");

		const idbData = new Map<string, unknown>();
		const harness = await createSwHarness(idbData);
		const { listeners, cacheBuckets, getBucket, fakeFetch } = harness;
		const decoder = new TextDecoder();

		const warmEmptyPort = vi.fn();
		const warmEmptyWaits: Promise<unknown>[] = [];
		fakeFetch.mockResolvedValueOnce(new Response(validShellHtml('2026.1.0'), {
			status: 200,
			headers: { 'content-type': 'text/html; charset=utf-8', 'etag': '"legacy-1"' },
		}));
		listeners.get('message')?.({
			data: { msg: 'warmBootShell' },
			ports: [{ postMessage: warmEmptyPort }],
			waitUntil: (p: Promise<unknown>) => warmEmptyWaits.push(p),
		});
		await Promise.all(warmEmptyWaits);
		expect(warmEmptyPort).toHaveBeenCalledWith('warmed');
		expect(getBucket(BOOT_SHELL_CACHE_NAME).get(BOOT_SHELL_CACHE_KEY)?.headers.get(BOOT_SHELL_ETAG_HEADER)).toBe('"legacy-1"');

		fakeFetch.mockClear();
		fakeFetch.mockResolvedValueOnce(new Response(streamableShellHtml('2026.1.0'), {
			status: 200,
			headers: { 'content-type': 'text/html; charset=utf-8', 'etag': '"stream-v1"' },
		}));
		const upgradeWaits: Promise<unknown>[] = [];
		let upgradeResp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${ORIGIN}/`),
			respondWith: (p: Promise<Response>) => { upgradeResp = p; },
			waitUntil: (p: Promise<unknown>) => upgradeWaits.push(p),
		});
		await upgradeResp;
		await Promise.all(upgradeWaits);
		expect(fakeFetch).toHaveBeenCalledWith(BOOT_SHELL_ENDPOINT_PATH, expect.not.objectContaining({
			headers: expect.objectContaining({ 'If-None-Match': expect.any(String) }),
		}));
		expect(getBucket(BOOT_SHELL_CACHE_NAME).get(BOOT_SHELL_CACHE_KEY)?.headers.get(BOOT_SHELL_ETAG_HEADER)).toBe('"stream-v1"');

		fakeFetch.mockClear();
		const warmCachedPort = vi.fn();
		const warmCachedWaits: Promise<unknown>[] = [];
		listeners.get('message')?.({
			data: { msg: 'warmBootShell' },
			ports: [{ postMessage: warmCachedPort }],
			waitUntil: (p: Promise<unknown>) => warmCachedWaits.push(p),
		});
		await Promise.all(warmCachedWaits);
		expect(warmCachedPort).toHaveBeenCalledWith('warmed');
		expect(fakeFetch).not.toHaveBeenCalled();

		let resolveDeploy!: (res: Response) => void;
		fakeFetch.mockImplementationOnce(() => new Promise<Response>((r) => { resolveDeploy = r; }));
		const streamWaits: Promise<unknown>[] = [];
		let streamResp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${ORIGIN}/timeline`),
			respondWith: (p: Promise<Response>) => { streamResp = p; },
			waitUntil: (p: Promise<unknown>) => streamWaits.push(p),
		});
		const res = await streamResp;
		const reader = res.body!.getReader();
		const firstChunk = await reader.read();
		expect(firstChunk.done).toBe(false);
		const firstText = decoder.decode(firstChunk.value);
		expect(firstText).toContain(SW_SHELL_HIT_META_TAG);
		expect(firstText).toContain('id="splash"');
		expect(firstText).not.toContain('const VERSION =');

		resolveDeploy(new Response(streamableShellHtml('2026.2.0'), {
			status: 200,
			headers: { 'content-type': 'text/html; charset=utf-8', 'etag': '"stream-v2"' },
		}));
		const secondChunk = await reader.read();
		expect(secondChunk.done).toBe(false);
		const secondText = decoder.decode(secondChunk.value);
		expect(secondText).toContain("const VERSION = '2026.2.0'");
		expect((await reader.read()).done).toBe(true);
		await Promise.all(streamWaits);
		expect(getBucket(BOOT_SHELL_CACHE_NAME).get(BOOT_SHELL_CACHE_KEY)?.headers.get(BOOT_SHELL_ETAG_HEADER)).toBe('"stream-v2"');

		fakeFetch.mockRejectedValue(new Error('network down'));
		const offlineWaits: Promise<unknown>[] = [];
		let offlineResp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${ORIGIN}/`),
			respondWith: (p: Promise<Response>) => { offlineResp = p; },
			waitUntil: (p: Promise<unknown>) => offlineWaits.push(p),
		});
		const offlineHtml = await (await offlineResp).text();
		await Promise.all(offlineWaits);
		expect(offlineHtml).toContain(SW_SHELL_HIT_META_TAG);
		expect(offlineHtml).toContain('id="mk-sw-offline"');
		expect(offlineHtml).toContain('id="mk-sw-offline-style"');
		expect(offlineHtml).not.toContain('const VERSION =');
		expect(offlineHtml).not.toContain('CLIENT_ENTRY');
		expect(getBucket(BOOT_SHELL_CACHE_NAME).has(BOOT_SHELL_CACHE_KEY)).toBe(true);

		fakeFetch.mockReset();
		fakeFetch.mockResolvedValueOnce(new Response('<html>maintenance</html>', {
			status: 200,
			headers: { 'content-type': 'text/html; charset=utf-8' },
		}));
		const maintWaits: Promise<unknown>[] = [];
		let maintResp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${ORIGIN}/`),
			respondWith: (p: Promise<Response>) => { maintResp = p; },
			waitUntil: (p: Promise<unknown>) => maintWaits.push(p),
		});
		const maintHtml = await (await maintResp).text();
		await Promise.all(maintWaits);
		expect(maintHtml).toContain('__mk_sw_bypass');
		expect(cacheBuckets.has(BOOT_SHELL_CACHE_NAME)).toBe(false);

		fakeFetch.mockResolvedValueOnce(new Response(streamableShellHtml('2026.3.0'), {
			status: 200,
			headers: {
				'content-type': 'text/html; charset=utf-8',
				'etag': '"stream-v3"',
				'content-security-policy': "default-src 'self'",
			},
		}));
		const seedWaits: Promise<unknown>[] = [];
		let seedResp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${ORIGIN}/`),
			respondWith: (p: Promise<Response>) => { seedResp = p; },
			waitUntil: (p: Promise<unknown>) => seedWaits.push(p),
		});
		await (await seedResp).text();
		await Promise.all(seedWaits);

		fakeFetch.mockResolvedValueOnce(new Response(streamableShellHtml('2026.4.0'), {
			status: 200,
			headers: {
				'content-type': 'text/html; charset=utf-8',
				'etag': '"stream-v4"',
				'content-security-policy': "default-src 'self' https://cdn.example",
			},
		}));
		const cspChangeWaits: Promise<unknown>[] = [];
		let cspChangeResp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${ORIGIN}/`),
			respondWith: (p: Promise<Response>) => { cspChangeResp = p; },
			waitUntil: (p: Promise<unknown>) => cspChangeWaits.push(p),
		});
		const cspChangeHtml = await (await cspChangeResp).text();
		await Promise.all(cspChangeWaits);
		expect(cspChangeHtml).toContain('window.location.replace(window.location.href)');
		expect(getBucket(BOOT_SHELL_CACHE_NAME).get(BOOT_SHELL_CACHE_KEY)?.headers.get('content-security-policy')).toBe("default-src 'self' https://cdn.example");

		fakeFetch.mockResolvedValueOnce(new Response(validShellHtml('2026.5.0'), {
			status: 200,
			headers: {
				'content-type': 'text/html; charset=utf-8',
				'etag': '"legacy-v5"',
				'content-security-policy': "default-src 'self' https://cdn.example",
			},
		}));
		const rollbackWaits: Promise<unknown>[] = [];
		let rollbackResp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${ORIGIN}/`),
			respondWith: (p: Promise<Response>) => { rollbackResp = p; },
			waitUntil: (p: Promise<unknown>) => rollbackWaits.push(p),
		});
		const rollbackHtml = await (await rollbackResp).text();
		await Promise.all(rollbackWaits);
		expect(rollbackHtml).toContain('u.searchParams.set("__mk_sw_bypass","evict")');
		expect(harness.postMessage).not.toHaveBeenCalled();

		fakeFetch.mockResolvedValueOnce(new Response(streamableShellHtml('2026.5.0'), {
			status: 200,
			headers: {
				'content-type': 'text/html; charset=utf-8',
				'etag': '"stream-v5"',
				'content-security-policy': "default-src 'self'",
			},
		}));
		const reseedWaits: Promise<unknown>[] = [];
		let reseedResp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${ORIGIN}/`),
			respondWith: (p: Promise<Response>) => { reseedResp = p; },
			waitUntil: (p: Promise<unknown>) => reseedWaits.push(p),
		});
		await (await reseedResp).text();
		await Promise.all(reseedWaits);

		fakeFetch.mockResolvedValueOnce(new Response(null, {
			status: 304,
			headers: {
				'etag': '"stream-v5"',
				'referrer-policy': 'no-referrer',
			},
		}));
		const osc1Waits: Promise<unknown>[] = [];
		let osc1Resp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${ORIGIN}/`),
			respondWith: (p: Promise<Response>) => { osc1Resp = p; },
			waitUntil: (p: Promise<unknown>) => osc1Waits.push(p),
		});
		const osc1Html = await (await osc1Resp).text();
		await Promise.all(osc1Waits);
		expect(osc1Html).toContain('window.location.replace(window.location.href)');

		fakeFetch.mockResolvedValueOnce(new Response(null, {
			status: 304,
			headers: {
				'etag': '"stream-v5"',
				'referrer-policy': 'origin',
			},
		}));
		const osc2Waits: Promise<unknown>[] = [];
		let osc2Resp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${ORIGIN}/`),
			respondWith: (p: Promise<Response>) => { osc2Resp = p; },
			waitUntil: (p: Promise<unknown>) => osc2Waits.push(p),
		});
		const osc2Html = await (await osc2Resp).text();
		await Promise.all(osc2Waits);
		expect(osc2Html).toContain('__mk_sw_bypass');
		expect(cacheBuckets.has(BOOT_SHELL_CACHE_NAME)).toBe(false);
	});

	test('SW preserves origin 500 bypass, avoids stale shell fallback and locale fetch on outage, and aborts prefetch on nav failure', async () => {
		const idbData = new Map<string, unknown>();
		const timelineKey = 'classic:u1:notes/timeline:[["limit",15]]';
		idbData.set(SW_BOOT_DESCRIPTOR_IDB_KEY, {
			v: 1,
			host: 'example.com',
			ui: 'classic',
			accountId: 'u1',
			token: 'tok-secret',
			clientHeader: 'classic-pwa-mobile',
			timeline: {
				endpoint: 'notes/timeline',
				body: { limit: 15 },
				key: timelineKey,
				supportsRootPath: true,
			},
			updatedAt: Date.now(),
		});
		const { listeners, getBucket, fakeFetch } = await createSwHarness(idbData);
		getBucket(BOOT_SHELL_CACHE_NAME).set(BOOT_SHELL_CACHE_KEY, new Response(streamableShellHtml('2026.1.0'), {
			status: 200,
			headers: { 'content-type': 'text/html; charset=utf-8', 'etag': '"e-500"' },
		}));

		fakeFetch.mockImplementation(async (input: RequestInfo | URL) => {
			if (input === BOOT_SHELL_ENDPOINT_PATH) {
				return new Response('fastify error', {
					status: 500,
					headers: { 'content-type': 'text/html; charset=utf-8' },
				});
			}
			return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
		});
		const s500Waits: Promise<unknown>[] = [];
		let s500Resp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${ORIGIN}/timeline`),
			resultingClientId: 'win-500',
			respondWith: (p: Promise<Response>) => { s500Resp = p; },
			waitUntil: (p: Promise<unknown>) => s500Waits.push(p),
		});
		const s500Html = await (await s500Resp).text();
		await Promise.all(s500Waits);
		expect(s500Html).toContain('__mk_sw_bypass');
		expect(s500Html).not.toContain('id="mk-sw-offline"');

		let prefetchSignal: AbortSignal | undefined;
		fakeFetch.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
			if (input === '/api/notes/timeline') {
				prefetchSignal = init?.signal as AbortSignal | undefined;
				return new Promise<Response>((_resolve, reject) => {
					prefetchSignal?.addEventListener('abort', () => {
						reject(prefetchSignal?.reason ?? new Error('aborted'));
					}, { once: true });
				});
			}
			return Promise.resolve(new Response('bad gateway', { status: 502 }));
		});
		const abortWaits: Promise<unknown>[] = [];
		let abortResp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${ORIGIN}/`),
			resultingClientId: 'win-abort',
			respondWith: (p: Promise<Response>) => { abortResp = p; },
			waitUntil: (p: Promise<unknown>) => abortWaits.push(p),
		});
		const abortHtml = await (await abortResp).text();
		await Promise.all(abortWaits);
		expect(abortHtml).toContain('id="mk-sw-offline"');
		expect(prefetchSignal?.aborted).toBe(true);
		expect(fakeFetch.mock.calls.some(call => String(call[0]).includes('/assets/locales/'))).toBe(false);
		expect(getBucket(BOOT_SHELL_CACHE_NAME).has(BOOT_SHELL_CACHE_KEY)).toBe(true);

		getBucket(BOOT_SHELL_CACHE_NAME).set(BOOT_SHELL_CACHE_KEY, new Response(validShellHtml('2026.1.0'), {
			status: 200,
			headers: { 'content-type': 'text/html; charset=utf-8' },
		}));
		fakeFetch.mockClear();
		fakeFetch.mockResolvedValue(new Response('bad gateway', { status: 502 }));
		let legacyMissResp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${ORIGIN}/timeline`),
			respondWith: (p: Promise<Response>) => { legacyMissResp = p; },
			waitUntil: () => {},
		});
		const legacyMissHtml = await (await legacyMissResp).text();
		expect(legacyMissHtml).toContain('id="mk-sw-offline"');
		expect(legacyMissHtml).not.toContain('const VERSION =');
		expect(fakeFetch.mock.calls.some(call => String(call[0]).includes('/assets/locales/'))).toBe(false);

		fakeFetch.mockClear();
		let guestDeepOutageResp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${ORIGIN}/notes/xyz`),
			respondWith: (p: Promise<Response>) => { guestDeepOutageResp = p; },
			waitUntil: () => {},
		});
		const guestDeepOutageHtml = await (await guestDeepOutageResp).text();
		expect(guestDeepOutageHtml).toContain('id="mk-sw-offline"');
		expect(guestDeepOutageHtml).not.toContain('const VERSION =');
		expect(fakeFetch.mock.calls.some(call => String(call[0]).includes('/assets/locales/'))).toBe(false);

		getBucket(BOOT_SHELL_CACHE_NAME).set(BOOT_SHELL_CACHE_KEY, new Response(streamableShellHtml('2026.1.0'), {
			status: 200,
			headers: { 'content-type': 'text/html; charset=utf-8', 'etag': '"e-rec"' },
		}));
		fakeFetch.mockClear();
		fakeFetch.mockResolvedValueOnce(new Response(null, { status: 304 }));
		let recoverResp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: makeNavRequest(`${ORIGIN}/`),
			respondWith: (p: Promise<Response>) => { recoverResp = p; },
			waitUntil: () => {},
		});
		const recoverHtml = await (await recoverResp).text();
		expect(recoverHtml).toContain("const VERSION = '2026.1.0'");
		expect(recoverHtml).not.toContain('id="mk-sw-offline"');
	});

	test('SW normalizes immutable asset ?retry= requests without redirect or HTML cache poisoning', async () => {
		const { listeners, getBucket, fakeFetch } = await createSwHarness(new Map());
		const cache = getBucket('mk-cache-2026.1.0');

		fakeFetch.mockResolvedValueOnce(new Response('export const ok = 1;', {
			status: 200,
			headers: {
				'content-type': 'application/javascript; charset=utf-8',
				'cache-control': 'public, max-age=31536000, immutable',
			},
		}));
		let retryResp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: new Request(`${ORIGIN}/vite/assets/chunk.js?retry=123456`, { method: 'GET' }),
			respondWith: (p: Promise<Response>) => { retryResp = p; },
			waitUntil: () => {},
		});
		const okRes = await retryResp;
		expect(okRes.status).toBe(200);
		expect(await okRes.text()).toBe('export const ok = 1;');
		expect(fakeFetch).toHaveBeenCalledTimes(1);
		expect(fakeFetch).toHaveBeenCalledWith(`${ORIGIN}/vite/assets/chunk.js`, expect.objectContaining({
			method: 'GET',
			credentials: 'same-origin',
			cache: 'reload',
		}));
		await Promise.resolve();
		expect(cache.has(`${ORIGIN}/vite/assets/chunk.js`)).toBe(true);
		expect(cache.has(`${ORIGIN}/vite/assets/chunk.js?retry=123456`)).toBe(false);

		fakeFetch.mockClear();
		fakeFetch.mockResolvedValueOnce(new Response('bad gateway', { status: 502 }));
		let singleRetryFail!: Promise<Response>;
		listeners.get('fetch')?.({
			request: new Request(`${ORIGIN}/vite/assets/fail.js?retry=789`, { method: 'GET' }),
			respondWith: (p: Promise<Response>) => { singleRetryFail = p; },
			waitUntil: () => {},
		});
		expect((await singleRetryFail).status).toBe(502);
		expect(fakeFetch).toHaveBeenCalledTimes(1);

		fakeFetch.mockClear();
		fakeFetch.mockResolvedValueOnce(new Response('<!doctype html><html>portal</html>', {
			status: 200,
			headers: { 'content-type': 'text/html; charset=utf-8' },
		}));
		let portalResp!: Promise<Response>;
		listeners.get('fetch')?.({
			request: new Request(`${ORIGIN}/vite/assets/portal.js`, { method: 'GET' }),
			respondWith: (p: Promise<Response>) => { portalResp = p; },
			waitUntil: () => {},
		});
		expect((await portalResp).status).toBe(200);
		await Promise.resolve();
		expect(cache.has(`${ORIGIN}/vite/assets/portal.js`)).toBe(false);

		fakeFetch.mockClear();
		let unrelatedQueryHandled = false;
		listeners.get('fetch')?.({
			request: new Request(`${ORIGIN}/vite/assets/other.js?foo=1`, { method: 'GET' }),
			respondWith: () => { unrelatedQueryHandled = true; },
			waitUntil: () => {},
		});
		expect(unrelatedQueryHandled).toBe(false);
	});
});
