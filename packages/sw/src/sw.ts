/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
import { FETCH_TIMEOUT_MS } from '@/const.js';
import type { PushNotificationDataMap } from '@/types.js';
import type { I18n } from '@@/js/i18n.js';
import type { Locale } from 'i18n';
import { isNavigatorOnline, isTransientProxyStatus } from '@@/js/network.js';
import { createEmptyNotification, createNotification } from '@/scripts/create-notification.js';
import { getDirectMessageChatPath, isDirectMessageNote, isDirectMessagePushNotificationData, shouldCloseNotificationOnReadAll, shouldSuppressDirectMessagePush } from '@/scripts/direct-message.js';
import { swLang } from '@/scripts/lang.js';
import * as swos from '@/scripts/operations.js';
import { getAccounts } from '@/scripts/get-account-from-id.js';

const APP_SHELL_CACHE_KEY = '/__mk_app_shell__';
const OFFLINE_LOCALE_DEADLINE_MS = 1_500;
const NAVIGATION_RETRY_DELAY_MS = 350;

const NON_SPA_PATH_PREFIXES = [
	'/api/',
	'/assets/',
	'/auth/',
	'/bios',
	'/cli',
	'/client-assets/',
	'/embed/',
	'/embed_vite/',
	'/files/',
	'/fluent-emoji/',
	'/flush',
	'/identicon/',
	'/install-pwa',
	'/miauth/',
	'/oauth/',
	'/pakki_vite/',
	'/proxy/',
	'/static-assets/',
	'/tarball/',
	'/twemoji/',
	'/twemoji-badge/',
	'/url',
	'/vite/',
	'/.well-known/',
];

function escapeHtmlText(raw: string): string {
	return raw
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;');
}

function isEligibleForAppShellFallback(url: URL): boolean {
	if (url.origin !== globalThis.location.origin) return false;
	const { pathname, searchParams } = url;
	if (
		pathname === '/sw.js'
		|| pathname === '/manifest.json'
		|| pathname === '/robots.txt'
		|| pathname === '/opensearch.xml'
		|| pathname.endsWith('.rss')
		|| pathname.endsWith('.atom')
		|| pathname.endsWith('.json')
	) {
		return false;
	}
	if (searchParams.has('safemode') || searchParams.has('loginId')) {
		return false;
	}
	return !NON_SPA_PATH_PREFIXES.some(prefix => pathname === prefix || pathname.startsWith(prefix));
}

function isCleanRootNavigation(url: URL): boolean {
	return url.origin === globalThis.location.origin
		&& url.pathname === '/'
		&& !url.searchParams.has('safemode')
		&& !url.searchParams.has('loginId');
}

function isImmutableStaticAsset(url: URL): boolean {
	if (_DEV_ || url.origin !== globalThis.location.origin || url.search.length > 0) {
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
	if (pathname.startsWith('/assets/locales/') && pathname.endsWith(`.${_VERSION_}.json`)) {
		return true;
	}
	if (pathname.startsWith('/static-assets/fonts/') && pathname.endsWith('.woff2')) {
		return true;
	}
	return false;
}

async function fetchTimed(request: RequestInfo | URL, timeoutMs: number): Promise<Response> {
	const controller = new AbortController();
	const timeout = globalThis.setTimeout(() => {
		controller.abort('sw-fetch-timeout');
	}, timeoutMs);
	try {
		return await fetch(request, { signal: controller.signal });
	} finally {
		globalThis.clearTimeout(timeout);
	}
}

function delayMs(ms: number): Promise<void> {
	const { promise, resolve } = Promise.withResolvers<void>();
	globalThis.setTimeout(resolve, ms);
	return promise;
}

async function maybeStoreCleanAppShell(url: URL, response: Response): Promise<void> {
	if (_DEV_ || !isCleanRootNavigation(url) || response.status !== 200) return;
	const contentType = response.headers.get('content-type') ?? '';
	if (!contentType.includes('text/html')) return;
	try {
		const text = await response.clone().text();
		if (text.includes('id="misskey_clientCtx"')) return;
		const cache = await caches.open(swLang.cacheName);
		await cache.put(APP_SHELL_CACHE_KEY, new Response(text, {
			status: 200,
			headers: {
				'Content-Type': 'text/html; charset=utf-8',
				'Cache-Control': 'no-store',
			},
		}));
	} catch {
	}
}

async function matchCachedAppShell(): Promise<Response | null> {
	if (_DEV_) return null;
	try {
		const cache = await caches.open(swLang.cacheName);
		const cached = await cache.match(APP_SHELL_CACHE_KEY);
		if (!cached) return null;
		return new Response(cached.body, {
			status: 200,
			headers: {
				'Content-Type': 'text/html; charset=utf-8',
				'Cache-Control': 'no-store',
			},
		});
	} catch {
		return null;
	}
}

async function respondToImmutableAsset(request: Request): Promise<Response> {
	const cache = await caches.open(swLang.cacheName).catch(() => null);
	const cached = await cache?.match(request).catch(() => undefined);
	if (cached) return cached;

	let lastResponse: Response | null = null;
	for (let attempt = 0; attempt < 2; attempt++) {
		try {
			const res = await fetchTimed(request, FETCH_TIMEOUT_MS);
			if (res.status === 200) {
				void cache?.put(request, res.clone()).catch(() => {});
				return res;
			}
			lastResponse = res;
			if (attempt === 0 && isTransientProxyStatus(res.status) && isNavigatorOnline()) {
				await delayMs(250);
				continue;
			}
			return res;
		} catch (err) {
			if (attempt === 0 && isNavigatorOnline()) {
				await delayMs(250);
				continue;
			}
			if (lastResponse) return lastResponse;
			throw err;
		}
	}
	return lastResponse ?? Response.error();
}

async function respondToNavigation(request: Request): Promise<Response> {
	const url = new URL(request.url);
	let lastServerResponse: Response | null = null;
	let sawTransientFailure = false;

	for (let attempt = 0; attempt < 2; attempt++) {
		try {
			const response = await fetchTimed(request.clone(), FETCH_TIMEOUT_MS);
			if (response.type === 'opaqueredirect') return response;
			if (response.status && response.status < 500 && !isTransientProxyStatus(response.status)) {
				void maybeStoreCleanAppShell(url, response);
				return response;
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

	if (sawTransientFailure && isEligibleForAppShellFallback(url)) {
		const cachedShell = await matchCachedAppShell();
		if (cachedShell) return cachedShell;
	}

	if (lastServerResponse && !sawTransientFailure) {
		return lastServerResponse;
	}

	const html = await offlineContentHTML();
	return new Response(html, {
		status: 200,
		headers: {
			'content-type': 'text/html; charset=utf-8',
			'cache-control': 'no-store',
		},
	});
}

async function offlineContentHTML() {
	let i18n: Partial<I18n<Locale>> = {};
	let activeLang = 'en';
	try {
		activeLang = (await swLang.lang) || 'en';
		const localeDeadline = delayMs(OFFLINE_LOCALE_DEADLINE_MS).then(() => null);
		const resolved = await Promise.race([
			swLang.i18n ?? swLang.fetchLocale(),
			localeDeadline,
		]);
		if (resolved) {
			i18n = resolved;
		}
	} catch {
		i18n = {};
	}

	const messages = {
		title: escapeHtmlText(i18n.ts?._offlineScreen.title ?? 'Offline - Could not connect to server'),
		header: escapeHtmlText(i18n.ts?._offlineScreen.header ?? 'Could not connect to server'),
		reload: escapeHtmlText(i18n.ts?.reload ?? 'Reload'),
	};

	return `<!DOCTYPE html><html lang="${escapeHtmlText(activeLang)}"><head><meta charset="UTF-8"><meta content="width=device-width,initial-scale=1"name="viewport"><title>${messages.title}</title><style>body{background-color:#0c1210;color:#dee7e4;font-family:Hiragino Maru Gothic Pro,BIZ UDGothic,Roboto,HelveticaNeue,Arial,sans-serif;line-height:1.35;display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;box-sizing:border-box}.icon{max-width:120px;width:100%;height:auto;margin-bottom:20px;}.message{text-align:center;font-size:20px;font-weight:700;margin-bottom:20px}.version{text-align:center;font-size:90%;margin-bottom:20px}button{padding:7px 14px;min-width:100px;font-weight:700;font-family:Hiragino Maru Gothic Pro,BIZ UDGothic,Roboto,HelveticaNeue,Arial,sans-serif;line-height:1.35;border-radius:99rem;background-color:#b4e900;color:#192320;border:none;cursor:pointer;-webkit-tap-highlight-color:transparent}button:hover{background-color:#c6ff03}</style></head><body><svg class="icon"fill="none"height="24"stroke="currentColor"stroke-linecap="round"stroke-linejoin="round"stroke-width="2"viewBox="0 0 24 24"width="24"xmlns="http://www.w3.org/2000/svg"><path d="M0 0h24v24H0z"fill="none"stroke="none"/><path d="M9.58 5.548c.24 -.11 .492 -.207 .752 -.286c1.88 -.572 3.956 -.193 5.444 1c1.488 1.19 2.162 3.007 1.77 4.769h.99c1.913 0 3.464 1.56 3.464 3.486c0 .957 -.383 1.824 -1.003 2.454m-2.997 1.033h-11.343c-2.572 -.004 -4.657 -2.011 -4.657 -4.487c0 -2.475 2.085 -4.482 4.657 -4.482c.13 -.582 .37 -1.128 .7 -1.62"/><path d="M3 3l18 18"/></svg><div class="message">${messages.header}</div><div class="version">v${_VERSION_}</div><button onclick="reloadPage()">${messages.reload}</button><script>function reloadPage(){location.reload(!0)}</script></body></html>`;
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

		ev.waitUntil(addRoutes([
			{ condition: { requestMode: 'navigate' }, source: 'fetch-event' },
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
			.then(() => globalThis.clients.claim()),
	);
});

globalThis.addEventListener('fetch', ev => {
	if (ev.request.method !== 'GET') return;

	if (ev.request.mode === 'navigate' || ev.request.headers.get('sec-fetch-dest') === 'document') {
		ev.respondWith(respondToNavigation(ev.request));
		return;
	}

	const url = new URL(ev.request.url);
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
				await caches.keys()
					.then(cacheNames => Promise.all(
						cacheNames
							.filter(name => name.startsWith('mk-cache-'))
							.map(name => caches.delete(name)),
					));
				ev.ports?.[0]?.postMessage('cleared');
				return;
		}

		if (typeof ev.data === 'object') {
			const otype = Object.prototype.toString.call(ev.data).slice(8, -1).toLowerCase();

			if (otype === 'object') {
				if (ev.data.msg === 'initialize') {
					await swLang.setLang(ev.data.lang).catch(() => {});
				}
			}
		}
	})());
});
