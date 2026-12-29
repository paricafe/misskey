/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { del, get } from 'idb-keyval';
import * as Misskey from 'misskey-js';
import { FETCH_TIMEOUT_MS, NAVIGATION_FETCH_TIMEOUT_MS, SW_BOOT_PREFETCH_TIMEOUT_MS } from '@/const.js';
import type { PushNotificationDataMap } from '@/types.js';
import type { I18n } from '@@/js/i18n.js';
import type { SwLocale } from 'i18n';
import { isNavigatorOnline, isTransientProxyStatus } from '@@/js/network-transport.js';
import {
	SW_BOOT_DESCRIPTOR_IDB_KEY,
	SW_BOOT_PREFETCH_PATH,
	SW_BOOT_PREFETCH_STATUS_HEADER,
	SW_BOOT_PREFETCH_TTL_MS,
	isValidSwBootPrefetchDescriptor,
} from '@@/js/sw-boot-descriptor.js';
import { createEmptyNotification, createNotification } from '@/scripts/create-notification.js';
import { getDirectMessageChatPath, isDirectMessageNote, isDirectMessagePushNotificationData, shouldCloseNotificationOnReadAll, shouldSuppressDirectMessagePush } from '@/scripts/direct-message.js';
import {
	APP_SHELL_CACHE_KEY_V2,
	APP_SHELL_HANDOFF_CACHE_NAME,
	BOOT_SHELL_CACHE_KEY,
	BOOT_SHELL_CACHE_NAME,
	BOOT_SHELL_ENDPOINT_PATH,
	BOOT_SHELL_ETAG_HEADER,
	LEGACY_APP_SHELL_CACHE_KEY,
	SW_BYPASS_SEARCH_PARAM,
	hasPerRequestDynamicPreservedHeaders,
	injectSwShellHitMarker,
	isCleanRootNavigation,
	mergePreservedAppShellHeaders,
	pickPreservedAppShellHeaders,
	shouldValidateViaBootShellEndpoint,
	splitStreamableBootShell,
	validateCandidateAppShell,
} from '@/scripts/navigation-shell.js';
import { swLang } from '@/scripts/lang.js';
import * as swos from '@/scripts/operations.js';
import { getAccounts } from '@/scripts/get-account-from-id.js';

const OFFLINE_LOCALE_DEADLINE_MS = 1_500;
const NAVIGATION_RETRY_DELAY_MS = 350;
const MAX_SW_BOOT_PREFETCH_SLOTS = 8;
const VERSIONED_LOCALE_PATH_RE = /^\/assets\/locales\/[a-z]{2,3}(?:-[a-zA-Z0-9]+)*\.[^/]+\.json$/;
let shellCacheGeneration = 0;
let consecutiveHeaderReloads = 0;

type SwBootPrefetchOutcome =
	| { ok: true; bodyBuffer: ArrayBuffer; contentType: string }
	| { ok: false; reason: 'timeout' | 'failed' };

type SwBootPrefetchSlot = {
	resultingClientId: string;
	key: string;
	generation: number;
	startedAt: number;
	controller: AbortController;
	promise: Promise<SwBootPrefetchOutcome>;
};

const swBootPrefetchSlots: SwBootPrefetchSlot[] = [];
const activeSwBootPrefetchControllers = new Set<AbortController>();
let bootPrefetchGeneration = 0;

function pruneSwBootPrefetchSlots(now = Date.now()): void {
	for (let i = swBootPrefetchSlots.length - 1; i >= 0; i--) {
		const slot = swBootPrefetchSlots[i]!;
		if (now - slot.startedAt > SW_BOOT_PREFETCH_TTL_MS) {
			swBootPrefetchSlots.splice(i, 1);
			slot.controller.abort('sw-boot-prefetch-expired');
		}
	}
}

function clearAllSwBootPrefetchSlots(): void {
	bootPrefetchGeneration += 1;
	while (swBootPrefetchSlots.length > 0) {
		const slot = swBootPrefetchSlots.pop()!;
		slot.controller.abort('sw-boot-prefetch-cleared');
	}
	for (const controller of [...activeSwBootPrefetchControllers]) {
		controller.abort('sw-boot-prefetch-cleared');
	}
	activeSwBootPrefetchControllers.clear();
}

function abortSwBootPrefetchForClient(clientId: string): void {
	if (!clientId) return;
	for (let i = swBootPrefetchSlots.length - 1; i >= 0; i--) {
		if (swBootPrefetchSlots[i]!.resultingClientId === clientId) {
			const slot = swBootPrefetchSlots.splice(i, 1)[0]!;
			slot.controller.abort('sw-boot-prefetch-nav-failed');
		}
	}
}

function startSwParallelBootTimelinePrefetch(pathname: string, resultingClientId: string): Promise<void> {
	if (_DEV_ || !resultingClientId) return Promise.resolve();
	const expectedGeneration = bootPrefetchGeneration;
	return (async () => {
		const raw = await get(SW_BOOT_DESCRIPTOR_IDB_KEY).catch(() => undefined);
		if (expectedGeneration !== bootPrefetchGeneration) return;
		if (!isValidSwBootPrefetchDescriptor(raw, globalThis.location.host)) return;
		if (!raw.timeline) return;
		if (pathname === '/' && !raw.timeline.supportsRootPath) return;

		const now = Date.now();
		pruneSwBootPrefetchSlots(now);
		for (let i = swBootPrefetchSlots.length - 1; i >= 0; i--) {
			if (swBootPrefetchSlots[i]!.resultingClientId === resultingClientId) {
				const replaced = swBootPrefetchSlots.splice(i, 1)[0]!;
				replaced.controller.abort('sw-boot-prefetch-replaced');
			}
		}
		while (swBootPrefetchSlots.length >= MAX_SW_BOOT_PREFETCH_SLOTS) {
			const oldest = swBootPrefetchSlots.shift()!;
			oldest.controller.abort('sw-boot-prefetch-evicted');
		}

		const controller = new AbortController();
		activeSwBootPrefetchControllers.add(controller);
		const headers: Record<string, string> = {
			'Content-Type': 'application/json',
		};
		if (raw.token && raw.clientHeader) {
			headers['X-Pari-Client'] = raw.clientHeader;
		}
		const payload: Record<string, unknown> = { ...raw.timeline.body };
		if (raw.token) {
			payload.i = raw.token;
		}
		const endpointUrl = `/api/${raw.timeline.endpoint}`;
		const bodyText = JSON.stringify(payload);

		const promise = (async (): Promise<SwBootPrefetchOutcome> => {
			let timedOut = false;
			const timeout = globalThis.setTimeout(() => {
				timedOut = true;
				controller.abort('sw-boot-prefetch-timeout');
			}, SW_BOOT_PREFETCH_TIMEOUT_MS);
			try {
				const res = await fetch(endpointUrl, {
					method: 'POST',
					credentials: 'omit',
					cache: 'no-store',
					headers,
					body: bodyText,
					signal: controller.signal,
				});
				if (res.status !== 200) {
					return { ok: false, reason: 'failed' };
				}
				const contentType = res.headers.get('content-type') ?? '';
				if (!contentType.toLowerCase().includes('application/json')) {
					return { ok: false, reason: 'failed' };
				}
				const bodyBuffer = await res.arrayBuffer();
				return {
					ok: true,
					bodyBuffer,
					contentType,
				};
			} catch {
				return { ok: false, reason: timedOut ? 'timeout' : 'failed' };
			} finally {
				globalThis.clearTimeout(timeout);
				activeSwBootPrefetchControllers.delete(controller);
			}
		})();

		const slot: SwBootPrefetchSlot = {
			resultingClientId,
			key: raw.timeline.key,
			generation: expectedGeneration,
			startedAt: now,
			controller,
			promise,
		};
		swBootPrefetchSlots.push(slot);

		await promise;
	})();
}

async function handleSwBootPrefetchClaim(url: URL, callerClientId: string, request: Request): Promise<Response> {
	const noContent = (status: 'miss' | 'timeout' | 'failed' = 'miss') => new Response(null, {
		status: 204,
		headers: {
			'cache-control': 'no-store',
			[SW_BOOT_PREFETCH_STATUS_HEADER]: status,
		},
	});
	if (request.mode === 'navigate' || request.headers.get('sec-fetch-dest') === 'document' || !callerClientId) {
		return noContent();
	}
	const key = url.searchParams.get('key') ?? '';
	pruneSwBootPrefetchSlots();
	if (!key) {
		return noContent();
	}
	const matchedIdx = swBootPrefetchSlots.findIndex((slot) => slot.resultingClientId === callerClientId);
	if (matchedIdx < 0) {
		return noContent();
	}
	if (swBootPrefetchSlots[matchedIdx]!.key !== key) {
		const mismatched = swBootPrefetchSlots.splice(matchedIdx, 1)[0]!;
		mismatched.controller.abort('sw-boot-prefetch-key-mismatch');
		return noContent();
	}
	const slot = swBootPrefetchSlots.splice(matchedIdx, 1)[0]!;
	const outcome = await slot.promise;
	if (slot.generation !== bootPrefetchGeneration) {
		return noContent();
	}
	if (!outcome.ok) {
		return noContent(outcome.reason);
	}
	const headers: Record<string, string> = {
		'content-type': outcome.contentType,
		'cache-control': 'private, no-store',
	};
	return new Response(outcome.bodyBuffer, { status: 200, headers });
}

function escapeHtmlText(raw: string): string {
	return raw
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;');
}

function isRetryCacheBustSearch(search: string): boolean {
	return /^\?retry=\d+$/.test(search);
}

function isImmutableStaticAsset(url: URL): boolean {
	if (_DEV_ || url.origin !== globalThis.location.origin || (url.search.length > 0 && !isRetryCacheBustSearch(url.search))) {
		return false;
	}
	const { pathname } = url;
	if (
		pathname.startsWith('/vite/')
		|| pathname.startsWith('/pakki_vite/')
		|| pathname.startsWith('/embed_vite/')
	) {
		if (
			pathname.includes('/loader/')
			|| pathname.endsWith('/manifest.json')
			|| pathname.includes('/@vite/')
			|| pathname.includes('/src/')
		) {
			return false;
		}
		return /\.[a-z0-9]{2,8}$/i.test(pathname);
	}
	if (VERSIONED_LOCALE_PATH_RE.test(pathname)) {
		return true;
	}
	if (pathname.startsWith('/static-assets/fonts/') && pathname.endsWith('.woff2')) {
		return true;
	}
	return false;
}

async function fetchTimed(request: RequestInfo | URL, timeoutMs: number, init?: RequestInit): Promise<Response> {
	const controller = new AbortController();
	const timeout = globalThis.setTimeout(() => {
		controller.abort('sw-fetch-timeout');
	}, timeoutMs);
	try {
		return await fetch(request, { ...init, signal: controller.signal });
	} finally {
		globalThis.clearTimeout(timeout);
	}
}

async function fetchTimedWithBody<T>(
	request: RequestInfo | URL,
	timeoutMs: number,
	init: RequestInit | undefined,
	readBody: (res: Response) => Promise<T>,
	externalSignal?: AbortSignal,
): Promise<T> {
	const controller = new AbortController();
	const onExternalAbort = () => {
		controller.abort(externalSignal?.reason ?? 'sw-fetch-aborted');
	};
	if (externalSignal) {
		if (externalSignal.aborted) {
			controller.abort(externalSignal.reason ?? 'sw-fetch-aborted');
		} else {
			externalSignal.addEventListener('abort', onExternalAbort, { once: true });
		}
	}
	const timeout = globalThis.setTimeout(() => {
		controller.abort('sw-fetch-timeout');
	}, timeoutMs);
	try {
		const res = await fetch(request, { ...init, signal: controller.signal });
		return await readBody(res);
	} finally {
		globalThis.clearTimeout(timeout);
		externalSignal?.removeEventListener('abort', onExternalAbort);
	}
}

function buildSwBypassReloadSuffix(recordSkewEvict = false): string {
	const paramValue = recordSkewEvict ? 'evict' : '1';
	return `<script>try{var u=new URL(window.location.href);u.searchParams.set("${SW_BYPASS_SEARCH_PARAM}","${paramValue}");window.location.replace(u.toString());}catch(e){window.location.reload();}</script></body></html>`;
}

function buildPlainReloadSuffix(): string {
	return '<script>window.location.replace(window.location.href);</script></body></html>';
}

function delayMs(ms: number): Promise<void> {
	return new Promise<void>((resolve) => {
		globalThis.setTimeout(resolve, ms);
	});
}

type StoredBootShell = {
	html: string;
	etag: string | null;
	version: string;
	rawHeaders: Headers;
	preservedHeaders: Record<string, string>;
};

async function evictCachedAppShells(): Promise<void> {
	shellCacheGeneration += 1;
	await Promise.all([
		caches.delete(BOOT_SHELL_CACHE_NAME).catch(() => false),
		caches.delete(APP_SHELL_HANDOFF_CACHE_NAME).catch(() => false),
		caches.open(swLang.cacheName)
			.then((cache) => Promise.all([
				cache.delete(APP_SHELL_CACHE_KEY_V2),
				cache.delete(LEGACY_APP_SHELL_CACHE_KEY),
			]))
			.catch(() => undefined),
	]);
}

async function readCachedBootShell(): Promise<StoredBootShell | null> {
	if (_DEV_) return null;
	try {
		const cache = await caches.open(BOOT_SHELL_CACHE_NAME);
		const cached = await cache.match(BOOT_SHELL_CACHE_KEY);
		if (!cached) return null;
		const html = await cached.text();
		const validation = validateCandidateAppShell({
			response: {
				status: cached.status,
				redirected: false,
				type: cached.type,
				headers: cached.headers,
			},
			html,
		});
		if (!validation.ok) {
			await cache.delete(BOOT_SHELL_CACHE_KEY).catch(() => {});
			return null;
		}
		const storedEtag = cached.headers.get(BOOT_SHELL_ETAG_HEADER);
		return {
			html,
			etag: storedEtag && storedEtag.trim().length > 0 ? storedEtag.trim() : null,
			version: validation.version,
			rawHeaders: cached.headers,
			preservedHeaders: pickPreservedAppShellHeaders(cached.headers),
		};
	} catch {
		return null;
	}
}

async function writeCachedBootShell(
	html: string,
	etag: string | null,
	sourceHeaders: Headers,
	expectedGen: number,
): Promise<boolean> {
	if (_DEV_ || expectedGen !== shellCacheGeneration) return false;
	try {
		const headers = pickPreservedAppShellHeaders(sourceHeaders);
		if (hasPerRequestDynamicPreservedHeaders(headers)) {
			return false;
		}
		if (etag && etag.trim().length > 0) {
			headers[BOOT_SHELL_ETAG_HEADER] = etag.trim();
		}
		const cache = await caches.open(BOOT_SHELL_CACHE_NAME);
		if (expectedGen !== shellCacheGeneration) return false;
		await cache.put(BOOT_SHELL_CACHE_KEY, new Response(html, {
			status: 200,
			headers,
		}));
		return true;
	} catch {
		return false;
	}
}

function havePreservedHeadersChanged(
	prev: Record<string, string>,
	next: Record<string, string>,
): boolean {
	const prevKeys = Object.keys(prev);
	const nextKeys = Object.keys(next);
	if (prevKeys.length !== nextKeys.length) return true;
	for (const key of nextKeys) {
		if (prev[key] !== next[key]) return true;
	}
	return false;
}

function triggerSwUpdateIfSkewed(shellVersion: string): void {
	if (shellVersion === _VERSION_) return;
	try {
		void globalThis.registration.update().catch(() => {});
	} catch {
	}
}

async function respondToImmutableAsset(request: Request): Promise<Response> {
	const url = new URL(request.url);
	const isRetry = isRetryCacheBustSearch(url.search);
	const cache = await caches.open(swLang.cacheName).catch(() => null);
	if (!isRetry) {
		const cached = await cache?.match(request).catch(() => undefined);
		if (cached) return cached;
	}

	const { pathname } = url;
	const canonicalUrl = isRetry ? new URL(pathname, url.origin).toString() : request.url;
	const requiresImmutableHeader = pathname.startsWith('/assets/locales/') && !pathname.endsWith(`.${_VERSION_}.json`);
	const maxAttempts = isRetry ? 1 : 2;

	let lastResponse: Response | null = null;
	for (let attempt = 0; attempt < maxAttempts; attempt++) {
		try {
			const res = isRetry
				? await fetchTimed(canonicalUrl, FETCH_TIMEOUT_MS, {
					method: 'GET',
					credentials: 'same-origin',
					cache: 'reload',
				})
				: await fetchTimed(request, FETCH_TIMEOUT_MS);
			if (res.status === 200) {
				const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
				const cacheControl = (res.headers.get('cache-control') ?? '').toLowerCase();
				if (!contentType.includes('text/html') && (!requiresImmutableHeader || cacheControl.includes('immutable'))) {
					void cache?.put(isRetry ? canonicalUrl : request, res.clone()).catch(() => {});
				}
				return res;
			}
			lastResponse = res;
			if (!isRetry && attempt === 0 && isTransientProxyStatus(res.status) && isNavigatorOnline()) {
				await delayMs(250);
				continue;
			}
			return res;
		} catch (err) {
			if (!isRetry && attempt === 0 && isNavigatorOnline()) {
				await delayMs(250);
				continue;
			}
			if (lastResponse) return lastResponse;
			throw err;
		}
	}
	return lastResponse ?? Response.error();
}

function scheduleWaitUntil(
	promise: Promise<unknown>,
	registerWaitUntil?: (promise: Promise<unknown>) => void,
): void {
	if (registerWaitUntil) {
		registerWaitUntil(promise);
	} else {
		void promise;
	}
}

async function fetchBootShellUnconditional(
	expectedGen: number,
	registerWaitUntil?: (promise: Promise<unknown>) => void,
): Promise<Response | null> {
	try {
		const loaded = await fetchTimedWithBody(
			BOOT_SHELL_ENDPOINT_PATH,
			NAVIGATION_FETCH_TIMEOUT_MS,
			{
				method: 'GET',
				credentials: 'same-origin',
				cache: 'no-store',
				redirect: 'manual',
			},
			async (res) => {
				if (res.type === 'opaqueredirect' || res.status !== 200) {
					return { res, html: null as string | null };
				}
				return { res, html: await res.text() };
			},
		);
		const { res, html } = loaded;
		if (html === null) return res;
		const validation = validateCandidateAppShell({
			response: res,
			html,
		});
		if (!validation.ok) {
			return new Response(html, { status: 200, headers: res.headers });
		}
		scheduleWaitUntil(
			writeCachedBootShell(html, res.headers.get('etag'), res.headers, expectedGen),
			registerWaitUntil,
		);
		triggerSwUpdateIfSkewed(validation.version);
		return new Response(html, {
			status: 200,
			headers: pickPreservedAppShellHeaders(res.headers),
		});
	} catch {
		return null;
	}
}

async function fetchDirectNavigation(
	request: Request,
): Promise<{ response: Response | null; sawTransientFailure: boolean }> {
	let lastServerResponse: Response | null = null;
	let sawTransientFailure = false;
	for (let attempt = 0; attempt < 2; attempt++) {
		try {
			const response = await fetchTimed(request.clone(), NAVIGATION_FETCH_TIMEOUT_MS);
			if (response.type === 'opaqueredirect') {
				return { response, sawTransientFailure: false };
			}
			if (response.status && response.status < 500 && !isTransientProxyStatus(response.status)) {
				return { response, sawTransientFailure: false };
			}
			lastServerResponse = response;
			if (isTransientProxyStatus(response.status)) {
				sawTransientFailure = true;
				if (attempt === 0 && isNavigatorOnline()) {
					await delayMs(NAVIGATION_RETRY_DELAY_MS);
					continue;
				}
			}
			break;
		} catch (error) {
			sawTransientFailure = true;
			if (attempt === 0 && isNavigatorOnline()) {
				await delayMs(NAVIGATION_RETRY_DELAY_MS);
				continue;
			}
			if (_DEV_) {
				console.warn('navigation fetch failed; trying cached shell / offline page', error);
			}
		}
	}
	return { response: lastServerResponse, sawTransientFailure };
}

async function respondToNavigation(
	request: Request,
	options?: { bypassCache?: boolean; registerWaitUntil?: (promise: Promise<unknown>) => void; resultingClientId?: string },
): Promise<Response> {
	const url = new URL(request.url);
	if (options?.bypassCache) {
		await evictCachedAppShells();
		const { response, sawTransientFailure } = await fetchDirectNavigation(request);
		if (response && !sawTransientFailure) return response;
		const html = await offlineContentHTML({ cacheOnly: true });
		return new Response(html, {
			status: 200,
			headers: {
				'content-type': 'text/html; charset=utf-8',
				'cache-control': 'no-store',
			},
		});
	}

	const expectedGen = shellCacheGeneration;
	let useBootShellEndpoint = !_DEV_ && shouldValidateViaBootShellEndpoint(url, { hasSignedInAccount: false });
	if (!_DEV_ && !useBootShellEndpoint && shouldValidateViaBootShellEndpoint(url, { hasSignedInAccount: true })) {
		const accounts = await getAccounts().catch(() => []);
		useBootShellEndpoint = accounts.length > 0;
	}

	let sawTransientFailure = false;
	let lastServerResponse: Response | null = null;
	let cachedShell: StoredBootShell | null = null;

	if (useBootShellEndpoint) {
		cachedShell = await readCachedBootShell();
		const cachedSplit = cachedShell ? splitStreamableBootShell(cachedShell.html) : null;
		if (cachedShell !== null && cachedSplit !== null) {
			const activeCachedShell = cachedShell;
			const activeCachedSplit = cachedSplit;
			const encoder = new TextEncoder();
			const streamAbort = new AbortController();
			const stream = new ReadableStream<Uint8Array>({
				start(controller) {
					let streamClosed = false;
					const closeQuietly = () => {
						if (streamClosed) return;
						streamClosed = true;
						try {
							controller.close();
						} catch {
						}
					};
					const finishWithSuffix = (suffixHtml: string) => {
						if (streamClosed) return;
						streamClosed = true;
						try {
							controller.enqueue(encoder.encode(suffixHtml));
							controller.close();
						} catch {
						}
					};
					try {
						controller.enqueue(encoder.encode(injectSwShellHitMarker(activeCachedSplit.prefix)));
					} catch {
						streamClosed = true;
						return;
					}
					const pumpPromise = (async () => {
						for (let attempt = 0; attempt < 2; attempt++) {
							if (streamAbort.signal.aborted) {
								closeQuietly();
								return;
							}
							try {
								const reqHeaders: Record<string, string> = {};
								if (activeCachedShell.etag) {
									reqHeaders['If-None-Match'] = activeCachedShell.etag;
								}
								const loaded = await fetchTimedWithBody(
									BOOT_SHELL_ENDPOINT_PATH,
									NAVIGATION_FETCH_TIMEOUT_MS,
									{
										method: 'GET',
										credentials: 'same-origin',
										cache: 'no-store',
										redirect: 'manual',
										...(activeCachedShell.etag ? { headers: reqHeaders } : {}),
									},
									async (res) => {
										if (res.status === 200 && res.type !== 'opaqueredirect') {
											return { response: res, html: await res.text() };
										}
										return { response: res, html: null as string | null };
									},
									streamAbort.signal,
								);
								const { response, html } = loaded;
								if (response.status === 304) {
									const mergedHeaders = mergePreservedAppShellHeaders(activeCachedShell.rawHeaders, response.headers);
									const freshEtag = response.headers.get('etag')?.trim() || null;
									const nextEtag = freshEtag ?? activeCachedShell.etag;
									const headersChanged = havePreservedHeadersChanged(activeCachedShell.preservedHeaders, mergedHeaders);
									let persisted = true;
									if ((freshEtag && freshEtag !== activeCachedShell.etag) || headersChanged) {
										persisted = await writeCachedBootShell(activeCachedShell.html, nextEtag, new Headers(mergedHeaders), expectedGen);
									}
									triggerSwUpdateIfSkewed(activeCachedShell.version);
									if (headersChanged) {
										if (!persisted || consecutiveHeaderReloads >= 1 || hasPerRequestDynamicPreservedHeaders(mergedHeaders)) {
											consecutiveHeaderReloads = 0;
											await evictCachedAppShells();
											finishWithSuffix(buildSwBypassReloadSuffix(true));
											return;
										}
										consecutiveHeaderReloads += 1;
										finishWithSuffix(buildPlainReloadSuffix());
										return;
									}
									consecutiveHeaderReloads = 0;
									finishWithSuffix(activeCachedSplit.suffix);
									return;
								}
								if (response.status === 200 && html !== null) {
									const validation = validateCandidateAppShell({
										response,
										html,
									});
									if (validation.ok) {
										const freshHeaders = pickPreservedAppShellHeaders(response.headers);
										const headersChanged = havePreservedHeadersChanged(activeCachedShell.preservedHeaders, freshHeaders);
										const persisted = await writeCachedBootShell(html, response.headers.get('etag'), response.headers, expectedGen);
										triggerSwUpdateIfSkewed(validation.version);
										const freshSplit = splitStreamableBootShell(html);
										if (freshSplit === null) {
											consecutiveHeaderReloads = 0;
											await evictCachedAppShells();
											finishWithSuffix(buildSwBypassReloadSuffix(true));
										} else if (headersChanged) {
											if (!persisted || consecutiveHeaderReloads >= 1 || hasPerRequestDynamicPreservedHeaders(freshHeaders)) {
												consecutiveHeaderReloads = 0;
												await evictCachedAppShells();
												finishWithSuffix(buildSwBypassReloadSuffix(true));
											} else {
												consecutiveHeaderReloads += 1;
												finishWithSuffix(buildPlainReloadSuffix());
											}
										} else {
											consecutiveHeaderReloads = 0;
											finishWithSuffix(freshSplit.suffix);
										}
										return;
									}
									consecutiveHeaderReloads = 0;
									await evictCachedAppShells();
									finishWithSuffix(buildSwBypassReloadSuffix(true));
									return;
								}
								if (isTransientProxyStatus(response.status)) {
									if (attempt === 0 && isNavigatorOnline()) {
										await delayMs(NAVIGATION_RETRY_DELAY_MS);
										continue;
									}
									abortSwBootPrefetchForClient(options?.resultingClientId ?? '');
									finishWithSuffix(await buildStreamedOfflineSuffix());
									return;
								}
								abortSwBootPrefetchForClient(options?.resultingClientId ?? '');
								finishWithSuffix(buildSwBypassReloadSuffix());
								return;
							} catch (error) {
								if (streamAbort.signal.aborted) {
									closeQuietly();
									return;
								}
								if (attempt === 0 && isNavigatorOnline()) {
									await delayMs(NAVIGATION_RETRY_DELAY_MS);
									continue;
								}
								if (_DEV_) {
									console.warn('streaming boot shell fetch failed; rendering inline offline screen', error);
								}
								abortSwBootPrefetchForClient(options?.resultingClientId ?? '');
								finishWithSuffix(await buildStreamedOfflineSuffix());
								return;
							}
						}
						abortSwBootPrefetchForClient(options?.resultingClientId ?? '');
						finishWithSuffix(await buildStreamedOfflineSuffix());
					})();
					scheduleWaitUntil(pumpPromise, options?.registerWaitUntil);
				},
				cancel() {
					streamAbort.abort('sw-nav-stream-cancelled');
					abortSwBootPrefetchForClient(options?.resultingClientId ?? '');
				},
			});
			return new Response(stream, {
				status: 200,
				headers: activeCachedShell.preservedHeaders,
			});
		}
		for (let attempt = 0; attempt < 2; attempt++) {
			try {
				const loaded = await fetchTimedWithBody(
					BOOT_SHELL_ENDPOINT_PATH,
					NAVIGATION_FETCH_TIMEOUT_MS,
					{
						method: 'GET',
						credentials: 'same-origin',
						cache: 'no-store',
						redirect: 'manual',
					},
					async (res) => {
						if (res.status === 200 && res.type !== 'opaqueredirect') {
							return { response: res, html: await res.text() };
						}
						return { response: res, html: null as string | null };
					},
				);
				const { response, html } = loaded;
				if (response.type === 'opaqueredirect') {
					return response;
				}
				if (response.status === 200 && html !== null) {
					const validation = validateCandidateAppShell({
						response,
						html,
					});
					if (validation.ok) {
						scheduleWaitUntil(
							writeCachedBootShell(html, response.headers.get('etag'), response.headers, expectedGen),
							options?.registerWaitUntil,
						);
						triggerSwUpdateIfSkewed(validation.version);
						return new Response(html, {
							status: 200,
							headers: pickPreservedAppShellHeaders(response.headers),
						});
					}
					return new Response(html, {
						status: 200,
						headers: response.headers,
					});
				}
				if (isTransientProxyStatus(response.status)) {
					lastServerResponse = response;
					sawTransientFailure = true;
					if (attempt === 0 && isNavigatorOnline()) {
						await delayMs(NAVIGATION_RETRY_DELAY_MS);
						continue;
					}
					break;
				}
				const directFallback = await fetchDirectNavigation(request);
				if (directFallback.response && !directFallback.sawTransientFailure) {
					return directFallback.response;
				}
				sawTransientFailure = directFallback.sawTransientFailure;
				lastServerResponse = directFallback.response ?? response;
				break;
			} catch (error) {
				sawTransientFailure = true;
				if (attempt === 0 && isNavigatorOnline()) {
					await delayMs(NAVIGATION_RETRY_DELAY_MS);
					continue;
				}
				if (_DEV_) {
					console.warn('boot shell fetch failed; trying cached shell / offline page', error);
				}
			}
		}
	} else {
		const direct = await fetchDirectNavigation(request);
		if (direct.response && !direct.sawTransientFailure) {
			return direct.response;
		}
		lastServerResponse = direct.response;
		sawTransientFailure = direct.sawTransientFailure;
	}

	if (lastServerResponse && !sawTransientFailure) {
		return lastServerResponse;
	}

	abortSwBootPrefetchForClient(options?.resultingClientId ?? '');
	const html = await offlineContentHTML({ cacheOnly: sawTransientFailure });
	return new Response(html, {
		status: 200,
		headers: {
			'content-type': 'text/html; charset=utf-8',
			'cache-control': 'no-store',
		},
	});
}

const OFFLINE_CONTAINER_CSS = '#mk-sw-offline{background-color:#0c1210;color:#dee7e4;font-family:Hiragino Maru Gothic Pro,BIZ UDGothic,Roboto,HelveticaNeue,Arial,sans-serif;line-height:1.35;display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100vh;width:100%;margin:0;padding:24px;box-sizing:border-box}#mk-sw-offline .icon{max-width:120px;width:100%;height:auto;margin-bottom:20px}#mk-sw-offline .message{text-align:center;font-size:20px;font-weight:700;margin-bottom:20px}#mk-sw-offline .version{text-align:center;font-size:90%;margin-bottom:20px}#mk-sw-offline button{padding:7px 14px;min-width:100px;font-weight:700;font-family:Hiragino Maru Gothic Pro,BIZ UDGothic,Roboto,HelveticaNeue,Arial,sans-serif;line-height:1.35;border-radius:99rem;background-color:#b4e900;color:#192320;border:none;cursor:pointer;-webkit-tap-highlight-color:transparent}#mk-sw-offline button:hover{background-color:#c6ff03}';

function buildOfflineContainerHtml(messages: { header: string; reload: string }): string {
	return `<div id="mk-sw-offline"><svg class="icon" fill="none" height="24" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" viewBox="0 0 24 24" width="24" xmlns="http://www.w3.org/2000/svg"><path d="M0 0h24v24H0z" fill="none" stroke="none"/><path d="M9.58 5.548c.24 -.11 .492 -.207 .752 -.286c1.88 -.572 3.956 -.193 5.444 1c1.488 1.19 2.162 3.007 1.77 4.769h.99c1.913 0 3.464 1.56 3.464 3.486c0 .957 -.383 1.824 -1.003 2.454m-2.997 1.033h-11.343c-2.572 -.004 -4.657 -2.011 -4.657 -4.487c0 -2.475 2.085 -4.482 4.657 -4.482c.13 -.582 .37 -1.128 .7 -1.62"/><path d="M3 3l18 18"/></svg><div class="message">${messages.header}</div><div class="version">v${_VERSION_}</div><button type="button" id="mk-sw-offline-reload">${messages.reload}</button></div>`;
}

async function resolveOfflineScreenMessages(options?: { cacheOnly?: boolean }) {
	let i18n: Partial<I18n<SwLocale>> = {};
	let activeLang = 'en';
	try {
		activeLang = (await swLang.lang) || 'en';
		let resolved: I18n<SwLocale> | null;
		if (options?.cacheOnly === true) {
			resolved = await swLang.readCachedLocale();
		} else {
			const localeDeadline = delayMs(OFFLINE_LOCALE_DEADLINE_MS).then(() => null);
			resolved = await Promise.race([
				swLang.i18n ?? swLang.fetchLocale(),
				localeDeadline,
			]);
		}
		if (resolved) {
			i18n = resolved;
		}
	} catch {
		i18n = {};
	}

	const rawTitle = i18n.ts?._offlineScreen.title ?? 'Offline - Could not connect to server';
	const rawHeader = i18n.ts?._offlineScreen.header ?? 'Could not connect to server';
	const rawReload = i18n.ts?.reload ?? 'Reload';
	return {
		activeLang,
		rawTitle,
		title: escapeHtmlText(rawTitle),
		header: escapeHtmlText(rawHeader),
		reload: escapeHtmlText(rawReload),
	};
}

async function offlineContentHTML(options?: { cacheOnly?: boolean }) {
	const messages = await resolveOfflineScreenMessages(options);
	return `<!DOCTYPE html><html lang="${escapeHtmlText(messages.activeLang)}"><head><meta charset="UTF-8"><meta content="width=device-width,initial-scale=1" name="viewport"><title>${messages.title}</title><style>html,body{background-color:#0c1210;color:#dee7e4;color-scheme:dark;margin:0;padding:0;min-height:100vh}${OFFLINE_CONTAINER_CSS}</style></head><body>${buildOfflineContainerHtml(messages)}<script>document.getElementById("mk-sw-offline-reload")?.addEventListener("click",function(){window.location.reload()});</script></body></html>`;
}

async function buildStreamedOfflineSuffix(): Promise<string> {
	const messages = await resolveOfflineScreenMessages({ cacheOnly: true });
	const safeTitleJson = JSON.stringify(messages.rawTitle).replaceAll('<', '\\u003c');
	const safeLangJson = JSON.stringify(messages.activeLang).replaceAll('<', '\\u003c');
	return `<style id="mk-sw-offline-style">#splash,noscript{display:none!important}html,body{background-color:#0c1210!important;color:#dee7e4!important;color-scheme:dark!important;margin:0;padding:0;min-height:100vh}${OFFLINE_CONTAINER_CSS}</style>${buildOfflineContainerHtml(messages)}<script>(function(){try{document.getElementById("splash")?.remove();document.querySelector("style[data-misskey-custom-css]")?.remove();document.title=${safeTitleJson};document.documentElement.lang=${safeLangJson};document.documentElement.style.setProperty("color-scheme","dark");var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute("content","#0c1210");}catch(e){}document.getElementById("mk-sw-offline-reload")?.addEventListener("click",function(){window.location.reload()});})();</script></body></html>`;
}

globalThis.addEventListener('install', (ev) => {
	if ('addRoutes' in ev && typeof ev.addRoutes === 'function') {
		const addRoutes = ev.addRoutes.bind(ev) as (rules: unknown) => Promise<void>;

		const anyUrl = new URLPattern({});
		const viteAssets = new URLPattern({ pathname: '/vite/*' });
		const pakkiAssets = new URLPattern({ pathname: '/pakki_vite/*' });
		const embedAssets = new URLPattern({ pathname: '/embed_vite/*' });
		const localeAssets = new URLPattern({ pathname: '/assets/locales/*' });
		const fontAssets = new URLPattern({ pathname: '/static-assets/fonts/*' });
		const bootPrefetch = new URLPattern({ pathname: SW_BOOT_PREFETCH_PATH });

		ev.waitUntil(addRoutes([
			{ condition: { requestMode: 'navigate' }, source: 'fetch-event' },
			{ condition: { urlPattern: bootPrefetch }, source: 'fetch-event' },
			{ condition: { urlPattern: viteAssets }, source: 'fetch-event' },
			{ condition: { urlPattern: pakkiAssets }, source: 'fetch-event' },
			{ condition: { urlPattern: embedAssets }, source: 'fetch-event' },
			{ condition: { urlPattern: localeAssets }, source: 'fetch-event' },
			{ condition: { urlPattern: fontAssets }, source: 'fetch-event' },
			{ condition: { urlPattern: anyUrl }, source: 'network' },
		]).catch(() => addRoutes({
			condition: { urlPattern: anyUrl },
			source: 'fetch-event',
		})).catch(() => {
		}));
	}
});

globalThis.addEventListener('activate', ev => {
	ev.waitUntil(
		caches.keys()
			.then(cacheNames => Promise.all(
				cacheNames
					.filter((v) => v.startsWith('mk-cache-') && v !== swLang.cacheName)
					.map(name => caches.delete(name)),
			))
			.then(() => caches.open(swLang.cacheName).then((cache) => Promise.all([
				cache.delete(APP_SHELL_CACHE_KEY_V2),
				cache.delete(LEGACY_APP_SHELL_CACHE_KEY),
			])).catch(() => undefined))
			.then(() => caches.delete(APP_SHELL_HANDOFF_CACHE_NAME).catch(() => false))
			.then(() => globalThis.clients.claim()),
	);
});

globalThis.addEventListener('fetch', ev => {
	if (ev.request.method !== 'GET') return;

	const url = new URL(ev.request.url);
	if (url.origin === globalThis.location.origin && url.pathname === SW_BOOT_PREFETCH_PATH) {
		ev.respondWith(handleSwBootPrefetchClaim(url, ev.clientId || '', ev.request));
		return;
	}

	if (ev.request.mode === 'navigate' || ev.request.headers.get('sec-fetch-dest') === 'document') {
		const registerWaitUntil = (promise: Promise<unknown>) => {
			ev.waitUntil(promise);
		};
		const resultingClientId = ev.resultingClientId || '';
		if (url.searchParams.has(SW_BYPASS_SEARCH_PARAM)) {
			clearAllSwBootPrefetchSlots();
			ev.respondWith(respondToNavigation(ev.request, { bypassCache: true, registerWaitUntil, resultingClientId }));
			return;
		}
		if (!_DEV_ && isCleanRootNavigation(url)) {
			ev.waitUntil(startSwParallelBootTimelinePrefetch(url.pathname, resultingClientId));
		}
		ev.respondWith(respondToNavigation(ev.request, { registerWaitUntil, resultingClientId }));
		return;
	}

	if (isImmutableStaticAsset(url)) {
		ev.respondWith(respondToImmutableAsset(ev.request));
	}
});

globalThis.addEventListener('push', ev => {
	ev.waitUntil(globalThis.clients.matchAll({
		includeUncontrolled: true,
		type: 'window',
	}).then(async (clients) => {
		const data: PushNotificationDataMap[keyof PushNotificationDataMap] = ev.data?.json();

		switch (data.type) {
			case 'notification':
			case 'unreadAntennaNote':
			case 'newChatMessage': {
				if (Date.now() - data.dateTime > 1000 * 60 * 60 * 24) break;
				if (data.type === 'notification' && 'note' in data.body && isDirectMessageNote(data.body.note)) {
					const accounts = await getAccounts().catch(() => []);
					if (shouldSuppressDirectMessagePush(data.body.note, data.userId, clients, accounts.map(a => a.id))) {
						return;
					}
				}

				return createNotification(data);
			}
			case 'readAllNotifications':
				await globalThis.registration.getNotifications()
					.then(notifications => notifications.forEach(n => {
						if (shouldCloseNotificationOnReadAll(n, data.userId)) n.close();
					}));
				break;
		}

		await createEmptyNotification();
		return;
	}));
});

globalThis.addEventListener('notificationclick', (ev: ServiceWorkerGlobalScopeEventMap['notificationclick']) => {
	ev.waitUntil((async (): Promise<void> => {
		if (_DEV_) {
			console.log('notificationclick', ev.action, ev.notification.data);
		}

		const { action, notification } = ev;
		const data: PushNotificationDataMap[keyof PushNotificationDataMap] = notification.data ?? {};
		const { userId: loginId } = data;
		let client: WindowClient | null = null;

		switch (data.type) {
			case 'notification':
				switch (action) {
					case 'follow':
						if ('userId' in data.body) await swos.api('following/create', loginId, { userId: data.body.userId });
						break;
					case 'showUser':
						if ('user' in data.body) client = await swos.openUser(Misskey.acct.toString(data.body.user), loginId);
						break;
					case 'reply':
						if ('note' in data.body) {
							const dmChatPath = getDirectMessageChatPath(data.body.note, loginId);
							client = dmChatPath
								? await swos.openClient('push', dmChatPath, loginId)
								: await swos.openPost({ reply: data.body.note }, loginId);
						}
						break;
					case 'renote':
						if ('note' in data.body) await swos.api('notes/create', loginId, { renoteId: data.body.note.id });
						break;
					case 'accept':
						switch (data.body.type) {
							case 'receiveFollowRequest':
								await swos.api('following/requests/accept', loginId, { userId: data.body.userId });
								break;
						}
						break;
					case 'reject':
						switch (data.body.type) {
							case 'receiveFollowRequest':
								await swos.api('following/requests/reject', loginId, { userId: data.body.userId });
								break;
						}
						break;
					case 'showFollowRequests':
						client = await swos.openClient('push', '/my/follow-requests', loginId);
						break;
					default:
						switch (data.body.type) {
							case 'receiveFollowRequest':
								client = await swos.openClient('push', '/my/follow-requests', loginId);
								break;
							case 'reaction': {
								const dmChatPath = getDirectMessageChatPath(data.body.note, loginId);
								client = dmChatPath
									? await swos.openClient('push', dmChatPath, loginId)
									: await swos.openNote(data.body.note.id, loginId);
								break;
							}
							default:
								if ('note' in data.body) {
									const dmChatPath = getDirectMessageChatPath(data.body.note, loginId);
									client = dmChatPath
										? await swos.openClient('push', dmChatPath, loginId)
										: await swos.openNote(data.body.note.id, loginId);
								} else if ('user' in data.body) {
									client = await swos.openUser(Misskey.acct.toString(data.body.user), loginId);
								}
								break;
						}
				}
				break;
			case 'unreadAntennaNote':
				client = await swos.openAntenna(data.body.antenna.id, loginId);
				break;
			case 'newChatMessage':
				client = await swos.openChat(data.body, loginId);
				break;
			default:
				switch (action) {
					case 'markAllAsRead':
						await globalThis.registration.getNotifications()
							.then(notifications => notifications.forEach(n => n.tag !== 'read_notification' && n.close()));
						await getAccounts().then(accounts => {
							return Promise.all((accounts ?? []).map(async account => {
								await swos.sendMarkAllAsRead(account.id);
							}));
						});
						break;
					case 'settings':
						client = await swos.openClient('push', '/settings/notifications', loginId);
						break;
				}
		}

		if (client) {
			client.focus();
		}
		if (data.type === 'notification' && !isDirectMessagePushNotificationData(data)) {
			await swos.sendMarkAllAsRead(loginId);
		}

		notification.close();
	})());
});

globalThis.addEventListener('notificationclose', (ev: ServiceWorkerGlobalScopeEventMap['notificationclose']) => {
	const data: PushNotificationDataMap[keyof PushNotificationDataMap] = ev.notification.data;

	ev.waitUntil((async (): Promise<void> => {
		if (data?.type === 'notification' && !isDirectMessagePushNotificationData(data)) {
			await swos.sendMarkAllAsRead(data.userId);
		}
		return;
	})());
});

globalThis.addEventListener('message', (ev: ServiceWorkerGlobalScopeEventMap['message']) => {
	ev.waitUntil((async (): Promise<void> => {
		switch (ev.data) {
			case 'clear':
				clearAllSwBootPrefetchSlots();
				await del(SW_BOOT_DESCRIPTOR_IDB_KEY).catch(() => {});
				await evictCachedAppShells();
				await caches.keys()
					.then(cacheNames => Promise.all(
						cacheNames
							.filter(name => name.startsWith('mk-cache-') || name === APP_SHELL_HANDOFF_CACHE_NAME || name === BOOT_SHELL_CACHE_NAME)
							.map(name => caches.delete(name)),
					));
				ev.ports?.[0]?.postMessage('cleared');
				return;
		}

		if (typeof ev.data === 'object') {
			const otype = Object.prototype.toString.call(ev.data).slice(8, -1).toLowerCase();

			if (otype === 'object') {
				if (ev.data.msg === 'initialize') {
					await swLang.setLang(ev.data.lang, ev.data.fullLocale === true).catch(() => {});
				} else if (ev.data.msg === 'clearBootPrefetch') {
					clearAllSwBootPrefetchSlots();
					if (ev.data.deleteDescriptor === true) {
						await del(SW_BOOT_DESCRIPTOR_IDB_KEY).catch(() => {});
					}
					ev.ports?.[0]?.postMessage('cleared');
				} else if (ev.data.msg === 'evictAppShell') {
					await evictCachedAppShells();
					ev.ports?.[0]?.postMessage('evicted');
				} else if (ev.data.msg === 'warmBootShell') {
					if (!_DEV_) {
						const existing = await readCachedBootShell();
						if (!existing || splitStreamableBootShell(existing.html) === null) {
							const pendingWrites: Promise<unknown>[] = [];
							await fetchBootShellUnconditional(shellCacheGeneration, (promise) => {
								pendingWrites.push(promise);
							});
							await Promise.all(pendingWrites);
						}
					}
					ev.ports?.[0]?.postMessage('warmed');
				} else if (ev.data.msg === 'skipWaiting') {
					await globalThis.skipWaiting();
				} else if (ev.data.msg === 'skipWaitingIfSafe') {
					if (typeof ev.data.version === 'string' && ev.data.version === _VERSION_) {
						const windowClients = await globalThis.clients.matchAll({ type: 'window', includeUncontrolled: true });
						if (windowClients.length <= 1) {
							await globalThis.skipWaiting();
						}
					}
				}
			}
		}
	})());
});
