/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/* global CLIENT_ENTRY, CLIENT_PRELOADS, CLIENT_CSS, PAKKI_ENTRY, PAKKI_PRELOADS, PAKKI_CSS, VERSION, LANGS, window, document, navigator, localStorage, sessionStorage, fetch, AbortController, Blob, URL, URLSearchParams, console */

'use strict';

(async () => {
	let bootWatchdogSettled = false;
	let bootWatchdogTimer = null;
	let bootErrorReported = false;
	let telemetryEnabledInBoot = false;
	let isPakkiBoot = false;
	let buildMismatchReloading = false;

	window.onerror = (e) => {
		console.error(e);
		renderError('SOMETHING_HAPPENED', e);
	};
	window.onunhandledrejection = (e) => {
		console.error(e);
		renderError('SOMETHING_HAPPENED_IN_PROMISE', e.reason || e);
	};

	let forceError = localStorage.getItem('forceError');
	if (forceError != null) {
		renderError('FORCED_ERROR', 'This error is forced by having forceError in local storage.');
		return;
	}

	const supportedLangs = LANGS;
	function resolveSupportedBrowserLang() {
		const supportedByLower = new Map();
		const supportedByPrimary = new Map();
		for (const code of supportedLangs) {
			if (typeof code !== 'string' || code.length === 0) continue;
			const lower = code.toLowerCase();
			supportedByLower.set(lower, code);
			const primary = lower.split('-')[0];
			if (!supportedByPrimary.has(primary)) {
				supportedByPrimary.set(primary, code);
			}
		}

		const candidates = typeof navigator !== 'undefined'
			? (Array.isArray(navigator.languages) && navigator.languages.length > 0
				? [...navigator.languages, navigator.language]
				: [navigator.language])
			: [];

		for (const raw of candidates) {
			if (typeof raw !== 'string') continue;
			const normalized = raw.trim().replace(/_/g, '-').toLowerCase();
			if (!normalized) continue;

			const exact = supportedByLower.get(normalized);
			if (exact) return exact;

			const parts = normalized.split('-');
			const primary = parts[0];
			if (primary === 'zh') {
				const isTraditional = parts.includes('hant') || parts.includes('tw') || parts.includes('hk') || parts.includes('mo');
				const targetZh = isTraditional ? 'zh-tw' : 'zh-cn';
				const matchedZh = supportedByLower.get(targetZh);
				if (matchedZh) return matchedZh;
			}

			const primaryMatch = supportedByPrimary.get(primary);
			if (primaryMatch) return primaryMatch;
		}

		return 'en-US';
	}

	/** @type { string } */
	let lang = localStorage.getItem('lang');
	if (lang == null || !supportedLangs.includes(lang)) {
		lang = resolveSupportedBrowserLang();
	}

	if (lang == null || lang.toString == null || lang.toString() === 'null') {
		console.error('invalid lang value detected!!!', typeof lang, lang);
		lang = 'en-US';
	}

	function safeSetStorageItem(key, value) {
		try {
			localStorage.setItem(key, value);
		} catch {
		}
	}

	safeSetStorageItem('lang', lang);

	function toLocalizedViteUrl(file) {
		if (typeof file !== 'string' || !file.startsWith('scripts/') || !file.endsWith('.js')) {
			return null;
		}
		return `/vite/${lang}/${file.slice('scripts/'.length)}`;
	}

	let isSafeMode = (localStorage.getItem('isSafeMode') === 'true');
	const searchParams = new URLSearchParams(window.location.search);
	if (searchParams.has('__mk_sw_bypass')) {
		if (searchParams.get('__mk_sw_bypass') === 'evict') {
			try {
				const pendingEvictKey = 'pari:telemetry:pending_sw_shell_skew_evict';
				const rawPendingEvict = sessionStorage.getItem(pendingEvictKey);
				const prevPendingEvict = rawPendingEvict ? Number.parseInt(rawPendingEvict, 10) : 0;
				const nextPendingEvict = Math.min(20, (Number.isFinite(prevPendingEvict) && prevPendingEvict > 0 ? prevPendingEvict : 0) + 1);
				sessionStorage.setItem(pendingEvictKey, String(nextPendingEvict));
			} catch {
			}
		}
		try {
			const cleanUrl = new URL(window.location.href);
			cleanUrl.searchParams.delete('__mk_sw_bypass');
			window.history.replaceState(window.history.state, '', `${cleanUrl.pathname}${cleanUrl.search}${cleanUrl.hash}`);
		} catch {
		}
	}
	if (!isSafeMode && searchParams.has('safemode') && searchParams.get('safemode') === 'true') {
		safeSetStorageItem('isSafeMode', 'true');
		isSafeMode = true;
	}

	const pakkiEntry = (typeof PAKKI_ENTRY !== 'undefined' && typeof PAKKI_ENTRY === 'string' && PAKKI_ENTRY.length > 0) ? PAKKI_ENTRY : null;
	const pakkiPreloads = (typeof PAKKI_PRELOADS !== 'undefined' && Array.isArray(PAKKI_PRELOADS)) ? PAKKI_PRELOADS : [];
	const pakkiCss = (typeof PAKKI_CSS !== 'undefined' && Array.isArray(PAKKI_CSS)) ? PAKKI_CSS : [];
	const clientCss = (typeof CLIENT_CSS !== 'undefined' && Array.isArray(CLIENT_CSS)) ? CLIENT_CSS : [];
	const pakkiAvailable = pakkiEntry != null || !CLIENT_ENTRY;

	function resolveBootUiState() {
		const sp = new URLSearchParams(window.location.search);
		const safeMode = localStorage.getItem('isSafeMode') === 'true'
			|| (sp.has('safemode') && sp.get('safemode') === 'true');
		const hasAcct = localStorage.getItem('account') != null;
		const pUi = sp.get('ui');
		const pPakki = sp.get('pakki');
		const rawUi = localStorage.getItem('ui');
		const sUi = rawUi === 'pakki-standalone' ? 'pakki' : rawUi;
		const normParamUi = pUi === 'pakki-standalone' ? 'pakki' : pUi;
		const actUi = (normParamUi === 'default' || normParamUi === 'deck' || normParamUi === 'pakki')
			? normParamUi
			: ((hasAcct || sUi === 'pakki') ? sUi : null);
		const expLegacy = pUi === 'default' || pUi === 'deck' || pUi === 'universal' || sp.has('zen');
		const pakkiReq = actUi === 'pakki' || pPakki === 'standalone';
		const pakkiBoot = !safeMode && !expLegacy && pakkiAvailable && pakkiReq;
		return { activeUi: actUi || 'default', isPakkiBoot: pakkiBoot };
	}

	const rawStoredUi = localStorage.getItem('ui');
	if (rawStoredUi === 'pakki-standalone') {
		safeSetStorageItem('ui', 'pakki');
	}
	const initialBootUi = resolveBootUiState();
	isPakkiBoot = initialBootUi.isPakkiBoot;
	const isProdEntry = Boolean(isPakkiBoot ? pakkiEntry : CLIENT_ENTRY);
	let debugTelemetryEnabled = false;
	try {
		debugTelemetryEnabled = localStorage.getItem('pari:telemetry:debug') === '1';
	} catch {
	}
	function resolveBootTelemetrySampleRate() {
		try {
			const metaEl = document.getElementById('misskey_meta');
			if (metaEl && metaEl.textContent) {
				const parsedMeta = JSON.parse(metaEl.textContent);
				if (parsedMeta && typeof parsedMeta.clientTelemetrySampleRate === 'number' && Number.isFinite(parsedMeta.clientTelemetrySampleRate)) {
					return Math.min(1, Math.max(0, parsedMeta.clientTelemetrySampleRate));
				}
			}
		} catch {
		}
		try {
			const rawInst = localStorage.getItem('instance');
			if (rawInst) {
				const parsedInst = JSON.parse(rawInst);
				if (parsedInst && typeof parsedInst.clientTelemetrySampleRate === 'number' && Number.isFinite(parsedInst.clientTelemetrySampleRate)) {
					return Math.min(1, Math.max(0, parsedInst.clientTelemetrySampleRate));
				}
			}
		} catch {
		}
		return 1.0;
	}
	const bootSampleRate = resolveBootTelemetrySampleRate();
	const existingRoll = typeof window.__PARI_TELEMETRY_ROLL__ === 'number'
		&& Number.isFinite(window.__PARI_TELEMETRY_ROLL__)
		&& window.__PARI_TELEMETRY_ROLL__ >= 0
		&& window.__PARI_TELEMETRY_ROLL__ < 1
		? window.__PARI_TELEMETRY_ROLL__
		: Math.random();
	window.__PARI_TELEMETRY_ROLL__ = existingRoll;
	const sampledInBoot = bootSampleRate >= 1.0 || (bootSampleRate > 0 && existingRoll < bootSampleRate);
	telemetryEnabledInBoot = debugTelemetryEnabled || (isProdEntry && sampledInBoot);

	function resolveBootRouteGroup() {
		const pathname = (typeof window !== 'undefined' && window.location && window.location.pathname) || '/';
		if (pathname === '/' || pathname === '/timeline' || pathname.startsWith('/timeline/')) return 'timeline:home';
		return 'other';
	}

	function sendPreMountTelemetry(counters, crashSample) {
		if (!telemetryEnabledInBoot) return;
		try {
			const nav = typeof navigator !== 'undefined' ? navigator : null;
			const ua = nav && typeof nav.userAgent === 'string' ? nav.userAgent : '';
			const hasTouch = Boolean(nav && typeof nav.maxTouchPoints === 'number' && nav.maxTouchPoints > 1);
			const isMobile = Boolean(
				(nav && nav.userAgentData && nav.userAgentData.mobile === true)
				|| /Android|iPhone|iPad|iPod|Mobile|Tablet|HarmonyOS|Kindle|Silk/i.test(ua)
				|| (/Macintosh/i.test(ua) && hasTouch)
				|| (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches && !window.matchMedia('(any-pointer: fine)').matches),
			);
			const isPwa = Boolean(
				(nav && nav.standalone === true)
				|| (document && typeof document.referrer === 'string' && document.referrer.startsWith('android-app://'))
				|| (typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone), (display-mode: window-controls-overlay), (display-mode: minimal-ui), (display-mode: fullscreen)').matches),
			);
			const client = `${isPakkiBoot ? 'pakki' : 'classic'}-${isPwa ? 'pwa' : 'web'}-${isMobile ? 'mobile' : 'pc'}`;
			const isWebKit = /AppleWebKit/i.test(ua) && !/Chrome|Chromium|Edg|CriOS|FxiOS/i.test(ua);
			const isChromium = /Chrome|Chromium|Edg|CriOS/i.test(ua);
			const isFirefox = /Firefox|FxiOS/i.test(ua);
			const platform = isMobile
				? (isWebKit ? 'mobile-webkit' : (isChromium ? 'mobile-chromium' : 'mobile-other'))
				: (isChromium ? 'desktop-chromium' : (isWebKit ? 'desktop-webkit' : (isFirefox ? 'desktop-gecko' : 'desktop-other')));
			const conn = nav && (nav.connection || nav.mozConnection || nav.webkitConnection);
			let netClass = 'unknown';
			if (conn) {
				if (conn.saveData === true || conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g' || (typeof conn.rtt === 'number' && conn.rtt >= 400)) {
					netClass = 'slow';
				} else if (conn.effectiveType === '3g' || (typeof conn.rtt === 'number' && conn.rtt >= 150)) {
					netClass = 'medium';
				} else if (conn.effectiveType === '4g' || (typeof conn.rtt === 'number' && conn.rtt > 0)) {
					netClass = 'fast';
				}
			}
			const version = (typeof VERSION === 'string' && VERSION.length > 0) ? VERSION : 'other';
			const payload = {
				schemaVersion: 1,
				ctx: { client, version, platform, netClass },
				histograms: [],
				counters,
				...(crashSample ? { crashSamples: [crashSample] } : {}),
			};
			const json = JSON.stringify(payload);
			if (nav && typeof nav.sendBeacon === 'function') {
				const blob = new Blob([json], { type: 'text/plain;charset=UTF-8' });
				if (nav.sendBeacon('/api/telemetry/ingest', blob)) return;
			}
			if (typeof window.fetch === 'function') {
				void window.fetch('/api/telemetry/ingest', {
					method: 'POST',
					body: json,
					headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
					credentials: 'omit',
					keepalive: true,
				}).catch(() => {});
			}
		} catch {
		}
	}

	function onBootWatchdogVisibilityChange() {
		if (document.visibilityState !== 'visible') {
			disarmBootWatchdog();
		}
	}

	function disarmBootWatchdog() {
		if (bootWatchdogSettled) return;
		bootWatchdogSettled = true;
		if (bootWatchdogTimer != null) {
			window.clearTimeout(bootWatchdogTimer);
			bootWatchdogTimer = null;
		}
		if (document && typeof document.removeEventListener === 'function') {
			document.removeEventListener('visibilitychange', onBootWatchdogVisibilityChange);
		}
		if (typeof window.removeEventListener === 'function') {
			window.removeEventListener('pagehide', disarmBootWatchdog);
		}
	}

	window.__MISSKEY_DISARM_BOOT_WATCHDOG__ = disarmBootWatchdog;
	if (telemetryEnabledInBoot && document.visibilityState === 'visible') {
		if (typeof document.addEventListener === 'function') {
			document.addEventListener('visibilitychange', onBootWatchdogVisibilityChange);
		}
		if (typeof window.addEventListener === 'function') {
			window.addEventListener('pagehide', disarmBootWatchdog);
		}
		bootWatchdogTimer = window.setTimeout(() => {
			if (bootWatchdogSettled || buildMismatchReloading || document.visibilityState !== 'visible') {
				disarmBootWatchdog();
				return;
			}
			disarmBootWatchdog();
			const route = resolveBootRouteGroup();
			sendPreMountTelemetry(
				[{ name: 'boot_hang', scope: 'global', value: 1 }],
				{
					route,
					errorType: 'Other',
					message: 'Pre-mount boot hang (>15s visible without app_mount)',
					topFrame: 'loader/boot.js',
					count: 1,
				},
			);
		}, 15000);
	}

	window.addEventListener('pageshow', (ev) => {
		if (!ev.persisted) return;
		const currentBootUi = resolveBootUiState();
		if (currentBootUi.isPakkiBoot !== initialBootUi.isPakkiBoot || currentBootUi.activeUi !== initialBootUi.activeUi) {
			try {
				window.history.replaceState(null, '', '/');
			} catch {
			}
			window.location.replace('/');
		}
	});

	let appEntryUrl;
	/** @type { string[] } */
	const bootCssUrls = [];
	if (isPakkiBoot) {
		appEntryUrl = pakkiEntry ? `/pakki_vite/${pakkiEntry}` : '/pakki_vite/src/boot.tsx';
		const pakkiLocaleUrl = (typeof VERSION === 'string' && VERSION.length > 0)
			? `/assets/locales/${lang}.${VERSION}.json`
			: null;
		if (pakkiLocaleUrl && typeof fetch === 'function') {
			const localeController = typeof AbortController === 'function' ? new AbortController() : null;
			const localeTimer = localeController
				? window.setTimeout(() => localeController.abort(), 8000)
				: null;
			window.__PAKKI_LOCALE_PREFETCH__ = {
				url: pakkiLocaleUrl,
				promise: fetch(pakkiLocaleUrl, {
					credentials: 'same-origin',
					...(localeController ? { signal: localeController.signal } : {}),
				}).catch(() => null).finally(() => {
					if (localeTimer != null) window.clearTimeout(localeTimer);
				}),
			};
		}
		if (document.head) {
			for (const cssHref of pakkiCss) {
				if (typeof cssHref !== 'string' || cssHref.length === 0) continue;
				const url = `/pakki_vite/${cssHref}`;
				bootCssUrls.push(url);
				const preload = document.createElement('link');
				preload.rel = 'preload';
				preload.as = 'style';
				preload.href = url;
				document.head.appendChild(preload);
			}
			if (pakkiEntry == null) {
				const viteClient = document.createElement('script');
				viteClient.type = 'module';
				viteClient.src = '/pakki_vite/@vite/client';
				document.head.appendChild(viteClient);
			}
			const pakkiPreloadUrls = [appEntryUrl];
			for (const file of pakkiPreloads) {
				if (typeof file !== 'string' || file.length === 0) continue;
				const url = `/pakki_vite/${file}`;
				if (!pakkiPreloadUrls.includes(url)) {
					pakkiPreloadUrls.push(url);
				}
			}
			for (const url of pakkiPreloadUrls) {
				const preload = document.createElement('link');
				preload.rel = 'modulepreload';
				preload.href = url;
				document.head.appendChild(preload);
			}
		}
	} else {
		appEntryUrl = toLocalizedViteUrl(CLIENT_ENTRY) || (CLIENT_ENTRY ? `/vite/${CLIENT_ENTRY}` : '/vite/src/_boot_.ts');
		if (document.head) {
			for (const cssHref of clientCss) {
				if (typeof cssHref !== 'string' || cssHref.length === 0) continue;
				const url = `/vite/${cssHref}`;
				bootCssUrls.push(url);
				const preload = document.createElement('link');
				preload.rel = 'preload';
				preload.as = 'style';
				preload.href = url;
				document.head.appendChild(preload);
			}
			if (!CLIENT_ENTRY) {
				const viteClient = document.createElement('script');
				viteClient.type = 'module';
				viteClient.src = '/vite/@vite/client';
				document.head.appendChild(viteClient);
			} else {
				const preloadUrls = [appEntryUrl];
				if (typeof CLIENT_PRELOADS !== 'undefined' && Array.isArray(CLIENT_PRELOADS)) {
					for (const file of CLIENT_PRELOADS) {
						const url = toLocalizedViteUrl(file);
						if (url && !preloadUrls.includes(url)) {
							preloadUrls.push(url);
						}
					}
				}
				for (const url of preloadUrls) {
					const preload = document.createElement('link');
					preload.rel = 'modulepreload';
					preload.href = url;
					document.head.appendChild(preload);
				}
			}
		}
	}

	function parseStorageJson(key) {
		const raw = localStorage.getItem(key);
		if (!raw) return null;
		try {
			const parsed = JSON.parse(raw);
			if (parsed != null && typeof parsed === 'object' && !Array.isArray(parsed)) {
				return parsed;
			}
		} catch {
		}
		try {
			localStorage.removeItem(key);
		} catch {
		}
		return null;
	}

	function reloadBypassingSwShell() {
		const controller = navigator.serviceWorker && navigator.serviceWorker.controller;
		if (controller) {
			try {
				controller.postMessage({ msg: 'evictAppShell' });
			} catch {
			}
			try {
				const target = new URL(window.location.href);
				target.searchParams.set('__mk_sw_bypass', '1');
				window.location.replace(target.toString());
				return;
			} catch {
			}
		}
		window.location.reload();
	}

	let buildMismatchRecoveryPromise = null;

	function isReloadCooldownActive(now) {
		try {
			const keys = ['misskey_boot_reload_at', 'misskey_preload_reload_at'];
			for (const cooldownKey of keys) {
				const last = Number.parseInt(sessionStorage.getItem(cooldownKey) || '0', 10);
				if (Number.isFinite(last) && last > 0 && now - last < 60000) {
					return true;
				}
			}
			return false;
		} catch {
			return true;
		}
	}

	async function tryRecoverFromBuildMismatch() {
		if (window.__MISSKEY_APP_MOUNTED__ === true) return false;
		if (buildMismatchReloading) return true;
		if (buildMismatchRecoveryPromise) return buildMismatchRecoveryPromise;
		if (!(isPakkiBoot ? pakkiEntry : CLIENT_ENTRY)) return false;
		const now = Date.now();
		if (isReloadCooldownActive(now)) {
			return false;
		}
		buildMismatchRecoveryPromise = (async () => {
			let abortTimer = null;
			const controller = typeof AbortController === 'function' ? new AbortController() : null;
			try {
				const metaPromise = fetch('/api/meta', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: '{"detail":false}',
					credentials: 'omit',
					cache: 'no-store',
					...(controller ? { signal: controller.signal } : {}),
				}).then((res) => (res && res.ok ? res.json() : null));
				const meta = await Promise.race([
					metaPromise,
					new Promise((_, reject) => {
						abortTimer = window.setTimeout(() => {
							abortTimer = null;
							controller?.abort();
							reject(new Error('meta check timed out'));
						}, 3500);
					}),
				]);
				if (window.__MISSKEY_APP_MOUNTED__ === true) {
					return false;
				}
				if (typeof meta?.version === 'string' && meta.version !== VERSION) {
					const reloadNow = Date.now();
					if (isReloadCooldownActive(reloadNow)) {
						return false;
					}
					buildMismatchReloading = true;
					disarmBootWatchdog();
					try {
						sessionStorage.setItem('misskey_boot_reload_at', String(reloadNow));
						sessionStorage.setItem('misskey_preload_reload_at', String(reloadNow));
						const rawPending = sessionStorage.getItem('pari:telemetry:pending_preload_recovery');
						const prevPending = rawPending ? Number.parseInt(rawPending, 10) : 0;
						const nextPending = Math.min(10, (Number.isFinite(prevPending) && prevPending > 0 ? prevPending : 0) + 1);
						sessionStorage.setItem('pari:telemetry:pending_preload_recovery', String(nextPending));
					} catch {
					}
					reloadBypassingSwShell();
					return true;
				}
			} catch {
			} finally {
				if (abortTimer != null) {
					window.clearTimeout(abortTimer);
					abortTimer = null;
				}
			}
			return false;
		})().finally(() => {
			if (!buildMismatchReloading) {
				buildMismatchRecoveryPromise = null;
			}
		});
		return buildMismatchRecoveryPromise;
	}

	function attachBootStylesheets() {
		if (!document.head || bootCssUrls.length === 0) {
			window.__MISSKEY_BOOT_CSS_READY__ = Promise.resolve({ ok: true, timedOut: false, failedUrls: [] });
			return;
		}
		const customCssEl = document.head.querySelector('style[data-misskey-custom-css="true"]');
		window.__MISSKEY_BOOT_CSS_READY__ = new Promise((resolve) => {
			let settled = false;
			let timedOut = false;
			let errorHandling = false;
			let loadedCount = 0;
			const failedUrls = [];
			const retriedUrls = new Set();
			const total = bootCssUrls.length;
			let timeoutId = null;

			const finish = (result) => {
				if (settled) return;
				settled = true;
				if (timeoutId != null) {
					window.clearTimeout(timeoutId);
					timeoutId = null;
				}
				resolve(result);
			};

			const CSS_RETRY_TIMEOUT_MS = 9000;
			const CSS_RETRY_BACKOFF_MS = 500;

			const attemptStylesheetFetch = async (url, bypassCache) => {
				let abortTimer = null;
				const controller = typeof AbortController === 'function' ? new AbortController() : null;
				try {
					const sep = url.includes('?') ? '&' : '?';
					const targetUrl = bypassCache ? `${url}${sep}retry=${Date.now()}` : url;
					const res = await Promise.race([
						fetch(targetUrl, {
							method: 'GET',
							credentials: 'same-origin',
							cache: bypassCache ? 'reload' : 'default',
							...(controller ? { signal: controller.signal } : {}),
						}),
						new Promise((_, reject) => {
							abortTimer = window.setTimeout(() => {
								abortTimer = null;
								controller?.abort();
								reject(new Error('css retry timed out'));
							}, CSS_RETRY_TIMEOUT_MS);
						}),
					]);
					if (!res || !res.ok) return { ok: false, corrupted: true };
					const ct = String(res.headers?.get?.('content-type') || '').toLowerCase();
					if (ct.includes('text/html') || ct.includes('application/json')) return { ok: false, corrupted: true };
					const cssText = await res.text();
					if (/^\uFEFF?\s*(?:<!doctype\s+html|<html)/i.test(cssText) || (cssText.trim().length === 0 && !ct.includes('text/css'))) {
						return { ok: false, corrupted: true };
					}
					const styleEl = document.createElement('style');
					styleEl.dataset.misskeyBootCssRetry = url;
					styleEl.appendChild(document.createTextNode(cssText));
					const liveCustomCssEl = document.head.querySelector('style[data-misskey-custom-css="true"]');
					if (liveCustomCssEl && liveCustomCssEl.parentNode === document.head) {
						document.head.insertBefore(styleEl, liveCustomCssEl);
					} else {
						document.head.appendChild(styleEl);
					}
					return { ok: true, corrupted: false };
				} catch {
					return { ok: false, corrupted: false };
				} finally {
					if (abortTimer != null) {
						window.clearTimeout(abortTimer);
						abortTimer = null;
					}
				}
			};

			const retrySingleStylesheet = async (url) => {
				if (retriedUrls.has(url) || typeof fetch !== 'function') return false;
				if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
				retriedUrls.add(url);
				const first = await attemptStylesheetFetch(url, false);
				if (first.ok) return true;
				if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
				await new Promise((resolve) => {
					window.setTimeout(resolve, CSS_RETRY_BACKOFF_MS);
				});
				if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
				const second = await attemptStylesheetFetch(url, first.corrupted);
				return second.ok;
			};

			const armStylesheetTimeout = (ms) => {
				if (timeoutId != null || settled) return;
				timeoutId = window.setTimeout(() => {
					timeoutId = null;
					if (errorHandling || settled) return;
					timedOut = true;
					console.warn('[boot] Stylesheet loading timed out; proceeding with fallback mount');
					finish({ ok: true, timedOut: true, failedUrls: [] });
				}, ms);
			};

			const handleLateFailure = async (url) => {
				console.error('[boot] Failed to load stylesheet:', url);
				const ok = await retrySingleStylesheet(url);
				if (ok) {
					loadedCount += 1;
				}
			};

			const handleFailure = async (url) => {
				if (window.__MISSKEY_APP_MOUNTED__ === true) {
					await handleLateFailure(url);
					return;
				}
				if (settled && !timedOut) return;
				failedUrls.push(url);
				if (errorHandling) return;
				errorHandling = true;
				const startedAfterTimeout = timedOut;
				if (timeoutId != null) {
					window.clearTimeout(timeoutId);
					timeoutId = null;
				}
				try {
					console.error('[boot] Failed to load stylesheet:', url);
					if (window.__MISSKEY_APP_MOUNTED__ !== true && await tryRecoverFromBuildMismatch()) {
						finish({ ok: false, timedOut: false, failedUrls: [...failedUrls], recovering: true });
						return;
					}
					if (!startedAfterTimeout || window.__MISSKEY_APP_MOUNTED__ === true) {
						let allRecovered = true;
						for (let i = 0; i < failedUrls.length; i++) {
							const ok = await retrySingleStylesheet(failedUrls[i]);
							if (ok) {
								loadedCount += 1;
							} else {
								allRecovered = false;
							}
						}
						if (allRecovered) {
							failedUrls.length = 0;
							if (loadedCount >= total) {
								finish({ ok: true, timedOut: false, failedUrls: [] });
							} else if (window.__MISSKEY_APP_MOUNTED__ !== true && !timedOut) {
								armStylesheetTimeout(CSS_RETRY_TIMEOUT_MS);
							}
							return;
						}
					}
					if (window.__MISSKEY_APP_MOUNTED__ === true) {
						finish({ ok: false, timedOut: startedAfterTimeout, failedUrls: [...failedUrls] });
						return;
					}
					renderError('CSS_LOAD', failedUrls.join(', '));
					finish({ ok: false, timedOut: false, failedUrls: [...failedUrls] });
				} finally {
					errorHandling = false;
				}
			};

			armStylesheetTimeout(8000);

			for (const url of bootCssUrls) {
				const link = document.createElement('link');
				link.rel = 'stylesheet';
				link.href = url;
				let linkSettled = false;
				const onLoad = () => {
					if (linkSettled) return;
					linkSettled = true;
					loadedCount += 1;
					if (loadedCount >= total && !errorHandling) {
						finish({ ok: true, timedOut: false, failedUrls: [] });
					}
				};
				const onError = () => {
					if (linkSettled) return;
					linkSettled = true;
					void handleFailure(url);
				};
				link.addEventListener('load', onLoad, { once: true });
				link.addEventListener('error', onError, { once: true });
				if (customCssEl && customCssEl.parentNode === document.head) {
					document.head.insertBefore(link, customCssEl);
				} else {
					document.head.appendChild(link);
				}
				if (link.sheet) onLoad();
			}
		});
	}

	function loadEntryModule(url) {
		return import(url);
	}

	function importEntryWithTimeout(url, timeoutMs) {
		const rawPromise = loadEntryModule(url);
		let rawSettled = false;
		rawPromise.then(
			() => {
				rawSettled = true;
			},
			() => {
				rawSettled = true;
			},
		);
		const promise = new Promise((resolve, reject) => {
			let settled = false;
			const timer = window.setTimeout(() => {
				if (settled) return;
				if (window.__MISSKEY_ENTRY_EXECUTING__ === true || window.__MISSKEY_APP_MOUNTED__ === true) {
					return;
				}
				settled = true;
				rawPromise.catch(() => {});
				reject(new Error(`Entry module import timed out after ${timeoutMs}ms: ${url}`));
			}, timeoutMs);
			rawPromise.then(
				(value) => {
					window.clearTimeout(timer);
					if (settled) return;
					settled = true;
					resolve(value);
				},
				(err) => {
					window.clearTimeout(timer);
					if (settled) return;
					settled = true;
					reject(err);
				},
			);
		});
		return {
			promise,
			rawPromise,
			isRawSettled: () => rawSettled,
		};
	}

	async function importAppScript() {
		attachBootStylesheets();
		const hasSwController = Boolean(typeof navigator !== 'undefined' && navigator.serviceWorker && navigator.serviceWorker.controller);
		const initialTimeoutMs = hasSwController ? 22000 : 12000;
		const firstStartedAt = Date.now();
		const firstAttempt = importEntryWithTimeout(appEntryUrl, initialTimeoutMs);
		try {
			await firstAttempt.promise;
		} catch (e) {
			console.error(e);
			const elapsed = Date.now() - firstStartedAt;
			if (window.__MISSKEY_APP_MOUNTED__ === true) return;
			let activeError = e;
			if (await tryRecoverFromBuildMismatch()) return;
			if (window.__MISSKEY_APP_MOUNTED__ === true || buildMismatchReloading) return;
			if (window.__MISSKEY_ENTRY_EXECUTING__ === true && !firstAttempt.isRawSettled()) {
				try {
					await firstAttempt.rawPromise;
					return;
				} catch (lateErr) {
					console.error(lateErr);
					activeError = lateErr;
					if (await tryRecoverFromBuildMismatch()) return;
				}
			} else if (
				(typeof navigator === 'undefined' || navigator.onLine !== false)
				&& window.__MISSKEY_ENTRY_EXECUTING__ !== true
				&& !(hasSwController && elapsed >= 18000)
			) {
				await new Promise(resolve => window.setTimeout(resolve, 400));
				if (window.__MISSKEY_APP_MOUNTED__ === true || buildMismatchReloading) return;
				if (window.__MISSKEY_ENTRY_EXECUTING__ === true && !firstAttempt.isRawSettled()) {
					try {
						await firstAttempt.rawPromise;
						return;
					} catch (lateErr) {
						console.error(lateErr);
						activeError = lateErr;
						if (await tryRecoverFromBuildMismatch()) return;
					}
				} else if (typeof navigator === 'undefined' || navigator.onLine !== false) {
					const retrySep = appEntryUrl.includes('?') ? '&' : '?';
					const retryAttempt = importEntryWithTimeout(`${appEntryUrl}${retrySep}retry=${Date.now()}`, 12000);
					try {
						await retryAttempt.promise;
						return;
					} catch (retryErr) {
						console.error(retryErr);
						activeError = retryErr;
					}
				}
			}
			if (window.__MISSKEY_APP_MOUNTED__ === true || buildMismatchReloading) return;
			window.__MISSKEY_BOOT_ABORTED__ = true;
			renderError('APP_IMPORT', activeError);
		}
	}

	if (document.readyState !== 'loading') {
		importAppScript();
	} else {
		window.addEventListener('DOMContentLoaded', () => {
			importAppScript();
		});
	}

	function isUnsetScopeField(value) {
		return value === null || value === undefined;
	}

	function resolveInstanceHost() {
		try {
			const tag = document.querySelector && document.querySelector('meta[property="instance_url"]');
			const raw = tag && tag.getAttribute('content');
			if (!raw) return null;
			return new URL(raw, window.location.href).host;
		} catch {
			return null;
		}
	}

	function resolveStoredPrefValue(profile, key, accountId, fallback) {
		const records = profile && profile.preferences && Array.isArray(profile.preferences[key])
			? profile.preferences[key]
			: null;
		if (!records || records.length === 0) return fallback;
		const currentHost = window.location.host;
		const instanceHost = resolveInstanceHost();
		if (accountId) {
			const exact = records.find((rec) => Array.isArray(rec) && rec[0] && rec[0].server === currentHost && rec[0].account === accountId && isUnsetScopeField(rec[0].device));
			if (exact) return exact[1];
			if (instanceHost && instanceHost !== currentHost) {
				const exactInstance = records.find((rec) => Array.isArray(rec) && rec[0] && rec[0].server === instanceHost && rec[0].account === accountId && isUnsetScopeField(rec[0].device));
				if (exactInstance) return exactInstance[1];
			}
		}
		const byServer = records.find((rec) => Array.isArray(rec) && rec[0] && rec[0].server === currentHost && isUnsetScopeField(rec[0].account) && isUnsetScopeField(rec[0].device));
		if (byServer) return byServer[1];
		if (instanceHost && instanceHost !== currentHost) {
			const byInstanceServer = records.find((rec) => Array.isArray(rec) && rec[0] && rec[0].server === instanceHost && isUnsetScopeField(rec[0].account) && isUnsetScopeField(rec[0].device));
			if (byInstanceServer) return byInstanceServer[1];
		}
		const globalRec = records.find((rec) => Array.isArray(rec) && (!rec[0] || (isUnsetScopeField(rec[0].server) && isUnsetScopeField(rec[0].account) && isUnsetScopeField(rec[0].device))));
		if (globalRec) return globalRec[1];
		return fallback;
	}

	function inferColorIsDark(raw) {
		if (typeof raw !== 'string') return null;
		const s = raw.trim();
		let r = Number.NaN;
		let g = Number.NaN;
		let b = Number.NaN;
		const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(s);
		if (hex) {
			const h = hex[1];
			if (h.length === 3) {
				r = Number.parseInt(h[0] + h[0], 16);
				g = Number.parseInt(h[1] + h[1], 16);
				b = Number.parseInt(h[2] + h[2], 16);
			} else {
				r = Number.parseInt(h.slice(0, 2), 16);
				g = Number.parseInt(h.slice(2, 4), 16);
				b = Number.parseInt(h.slice(4, 6), 16);
			}
		} else {
			const rgb = /^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)/i.exec(s);
			if (rgb) {
				r = Number.parseFloat(rgb[1]);
				g = Number.parseFloat(rgb[2]);
				b = Number.parseFloat(rgb[3]);
			}
		}
		if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return null;
		return (0.2126 * r + 0.7152 * g + 0.0722 * b) < 128;
	}

	function resolveDirectThemeProp(props, key) {
		let cur = props && typeof props === 'object' ? props[key] : null;
		for (let depth = 0; depth < 5 && typeof cur === 'string'; depth++) {
			const trimmed = cur.trim();
			if (!trimmed) return null;
			if (trimmed.startsWith('@')) {
				cur = props[trimmed.slice(1)];
			} else if (trimmed.startsWith('$')) {
				cur = props[trimmed];
			} else if (trimmed.startsWith(':') || trimmed.startsWith('"')) {
				return null;
			} else {
				return trimmed;
			}
		}
		return null;
	}

	function resolveRawThemeForScheme(prefProfile, accountId, wantDark) {
		const prefTheme = resolveStoredPrefValue(prefProfile, wantDark ? 'darkTheme' : 'lightTheme', accountId, null);
		if (prefTheme && typeof prefTheme === 'object' && prefTheme.props && typeof prefTheme.props === 'object') {
			return prefTheme;
		}
		let metaObj = null;
		const metaEl = typeof document.getElementById === 'function' ? document.getElementById('misskey_meta') : null;
		if (metaEl && metaEl.textContent) {
			try {
				const parsed = JSON.parse(metaEl.textContent);
				if (parsed && typeof parsed === 'object') metaObj = parsed;
			} catch {
			}
		}
		if (!metaObj) {
			metaObj = parseStorageJson('instance');
		}
		const rawDefault = metaObj && typeof metaObj[wantDark ? 'defaultDarkTheme' : 'defaultLightTheme'] === 'string'
			? metaObj[wantDark ? 'defaultDarkTheme' : 'defaultLightTheme']
			: null;
		if (rawDefault) {
			try {
				const parsedTheme = JSON.parse(rawDefault);
				if (parsedTheme && typeof parsedTheme === 'object' && parsedTheme.props && typeof parsedTheme.props === 'object') {
					return parsedTheme;
				}
			} catch {
			}
		}
		return null;
	}

	function setMetaThemeColor(color) {
		if (!color || !document.head) return;
		for (const tag of document.head.children) {
			if (tag.tagName === 'META' && tag.getAttribute('name') === 'theme-color') {
				tag.setAttribute('content', String(color));
				break;
			}
		}
	}

	const bootAccount = parseStorageJson('account');
	const bootAccountId = bootAccount && typeof bootAccount.id === 'string' ? bootAccount.id : null;
	const bootPrefProfile = isPakkiBoot
		? (parseStorageJson('preferences:pakki') || parseStorageJson('preferences'))
		: parseStorageJson('preferences');
	const rawSyncDeviceDarkMode = resolveStoredPrefValue(bootPrefProfile, 'syncDeviceDarkMode', bootAccountId, true);
	const syncDeviceDarkMode = typeof rawSyncDeviceDarkMode === 'boolean' ? rawSyncDeviceDarkMode : true;
	const storedScheme = localStorage.getItem('colorScheme');
	const storedDark = localStorage.getItem('darkMode');
	const storedDarkHint = storedScheme === 'dark'
		? true
		: storedScheme === 'light'
			? false
			: storedDark === 'true'
				? true
				: storedDark === 'false'
					? false
					: null;
	const prefersDark = Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
	const targetDark = syncDeviceDarkMode
		? prefersDark
		: (storedDarkHint !== null ? storedDarkHint : prefersDark);
	const expectedScheme = targetDark ? 'dark' : 'light';

	if (isPakkiBoot) {
		const cachedPakki = parseStorageJson('pakkiBootTheme');
		const validCachedContrast = cachedPakki && (cachedPakki.contrast === 'high' || cachedPakki.contrast === 'medium' || cachedPakki.contrast === 'low')
			? cachedPakki.contrast
			: null;
		const prefContrast = resolveStoredPrefValue(bootPrefProfile, 'pakkiContrast', bootAccountId, 'high');
		const resolvedContrast = validCachedContrast
			|| (prefContrast === 'high' || prefContrast === 'medium' || prefContrast === 'low' ? prefContrast : 'high');
		const validScheme = cachedPakki && cachedPakki.colorScheme === expectedScheme;
		// Older Pakki caches could contain a custom palette for the same scheme and contrast.
		const builtinId = validScheme && validCachedContrast
			? 'pakki-' + cachedPakki.colorScheme + (cachedPakki.contrast === 'high' ? '' : '-' + cachedPakki.contrast)
			: null;
		const pakkiFallbackPalettes = {
			dark: {
				high: { bg: '#000000', fg: '#f4f4f6', accent: '#f4f4f6', htmlThemeColor: '#000000' },
				medium: { bg: '#0c0c0e', fg: '#dcdce2', accent: '#d4d4dc', htmlThemeColor: '#0c0c0e' },
				low: { bg: '#16161a', fg: '#c2c2cc', accent: '#b8b8c4', htmlThemeColor: '#16161a' },
			},
			light: {
				high: { bg: '#ffffff', fg: '#111113', accent: '#111113', htmlThemeColor: '#ffffff' },
				medium: { bg: '#f8f8fa', fg: '#26262c', accent: '#2b2b33', htmlThemeColor: '#f8f8fa' },
				low: { bg: '#f0f0f4', fg: '#3b3b44', accent: '#454550', htmlThemeColor: '#f0f0f4' },
			},
		};
		const fallbackPalette = pakkiFallbackPalettes[expectedScheme][resolvedContrast];
		const bootPalette = (builtinId && cachedPakki.id === builtinId && cachedPakki.bg && cachedPakki.fg && cachedPakki.accent && cachedPakki.htmlThemeColor)
			? cachedPakki
			: { ...fallbackPalette, colorScheme: expectedScheme, contrast: resolvedContrast };

		const prefFont = resolveStoredPrefValue(bootPrefProfile, 'pakkiFont', bootAccountId, 'rcmd');
		document.documentElement.dataset.ui = 'pakki';
		document.documentElement.dataset.colorScheme = bootPalette.colorScheme;
		document.documentElement.dataset.pakkiContrast = bootPalette.contrast;
		document.documentElement.dataset.pakkiFont = cachedPakki && (cachedPakki.font === 'serif' || cachedPakki.font === 'sans' || cachedPakki.font === 'system')
			? cachedPakki.font
			: (prefFont === 'serif' || prefFont === 'sans' || prefFont === 'system' ? prefFont : 'rcmd');
		document.documentElement.style.setProperty('color-scheme', bootPalette.colorScheme);
		document.documentElement.style.setProperty('--MI_THEME-bg', String(bootPalette.bg));
		document.documentElement.style.setProperty('--MI_THEME-fg', String(bootPalette.fg));
		document.documentElement.style.setProperty('--MI_THEME-accent', String(bootPalette.accent));
		document.documentElement.style.setProperty('--MI_THEME-htmlThemeColor', String(bootPalette.htmlThemeColor));
		setMetaThemeColor(bootPalette.htmlThemeColor);
	} else {
		delete document.documentElement.dataset.ui;
		delete document.documentElement.dataset.pakkiContrast;
		delete document.documentElement.dataset.pakkiFont;
		let hasBgThemeVar = false;
		if (!isSafeMode) {
			let theme = parseStorageJson(targetDark ? 'themes:bootDark' : 'themes:bootLight');
			if (!theme) {
				const legacyTheme = parseStorageJson('theme');
				if (legacyTheme) {
					const inferredDark = inferColorIsDark(legacyTheme.bg);
					const matchesExpected = storedScheme
						? storedScheme === expectedScheme
						: (inferredDark === null || inferredDark === targetDark);
					if (matchesExpected) {
						theme = legacyTheme;
					}
				}
			}
			if (theme) {
				for (const [k, v] of Object.entries(theme)) {
					if (v == null) continue;
					if (k === 'bg' && String(v).length > 0) hasBgThemeVar = true;
					document.documentElement.style.setProperty(`--MI_THEME-${k}`, v.toString());

					if (k === 'htmlThemeColor') {
						setMetaThemeColor(v);
					}
				}
			} else {
				const rawInstanceOrUserTheme = resolveRawThemeForScheme(bootPrefProfile, bootAccountId, targetDark);
				if (rawInstanceOrUserTheme) {
					const rawBg = resolveDirectThemeProp(rawInstanceOrUserTheme.props, 'bg') || (targetDark ? '#000000' : '#ffffff');
					const rawFg = resolveDirectThemeProp(rawInstanceOrUserTheme.props, 'fg') || (targetDark ? '#dadada' : '#5f5f5f');
					const rawAccent = resolveDirectThemeProp(rawInstanceOrUserTheme.props, 'accent') || '#86b300';
					const rawHtmlColor = resolveDirectThemeProp(rawInstanceOrUserTheme.props, 'htmlThemeColor') || rawBg;
					hasBgThemeVar = true;
					document.documentElement.style.setProperty('--MI_THEME-bg', rawBg);
					document.documentElement.style.setProperty('--MI_THEME-fg', rawFg);
					document.documentElement.style.setProperty('--MI_THEME-accent', rawAccent);
					setMetaThemeColor(rawHtmlColor);
				}
			}
		}

		document.documentElement.dataset.colorScheme = expectedScheme;
		document.documentElement.style.setProperty('color-scheme', expectedScheme);
		if (!hasBgThemeVar) {
			const fallbackBg = targetDark ? '#1a1a1d' : '#fafafa';
			document.documentElement.style.setProperty('--MI_THEME-bg', fallbackBg);
			document.documentElement.style.setProperty('--MI_THEME-fg', targetDark ? '#dadada' : '#5f5f5f');
			document.documentElement.style.setProperty('--MI_THEME-accent', '#86b300');
			setMetaThemeColor(fallbackBg);
		}
	}

	const fontSize = localStorage.getItem('fontSize') || 1;
	if (fontSize) {
		document.documentElement.classList.add('f-' + fontSize);
	}

	const useSystemFont = localStorage.getItem('useSystemFont');
	if (useSystemFont && !isPakkiBoot) {
		document.documentElement.classList.add('useSystemFont');
	}

	const validChillVariants = new Set([
		'chillroundgothic_EL',
		'chillroundgothic_L',
		'chillroundgothic_N',
		'chillroundgothic_R',
		'chillroundgothic_M',
		'chillroundgothic_B',
	]);
	const validPixelVariants = new Set([
		'fusion-pixel_8',
		'fusion-pixel_10',
		'fusion-pixel_12',
	]);
	const rawDefaultFontFace = localStorage.getItem('defaultFontFace');
	const defaultFontFace = rawDefaultFontFace && (rawDefaultFontFace === 'chillroundgothic' || rawDefaultFontFace.startsWith('chillroundgothic_'))
		? (validChillVariants.has(rawDefaultFontFace) ? rawDefaultFontFace : 'chillroundgothic_N')
		: rawDefaultFontFace && (rawDefaultFontFace === 'fusion-pixel' || rawDefaultFontFace.startsWith('fusion-pixel_'))
			? (validPixelVariants.has(rawDefaultFontFace) ? rawDefaultFontFace : 'fusion-pixel_12')
			: rawDefaultFontFace;
	if (defaultFontFace && defaultFontFace !== 'default' && !isPakkiBoot) {
		document.documentElement.classList.add(`default-font-${defaultFontFace}`);
	}

	if (!isSafeMode && !isPakkiBoot) {
		const customCss = localStorage.getItem('customCss');
		if (customCss && customCss.length > 0) {
			let style = document.head && document.head.querySelector('style[data-misskey-custom-css="true"]');
			if (!style) {
				style = document.createElement('style');
				style.dataset.misskeyCustomCss = 'true';
				document.head.appendChild(style);
			}
			style.innerHTML = customCss;
		}
	}

	async function addStyle(styleText) {
		let css = document.createElement('style');
		css.appendChild(document.createTextNode(styleText));
		document.head.appendChild(css);
	}

	async function renderError(code, details) {
		disarmBootWatchdog();
		if (code !== 'FORCED_ERROR' && !bootErrorReported) {
			bootErrorReported = true;
			const route = resolveBootRouteGroup();
			const errorType = code === 'APP_IMPORT' ? 'ChunkLoadError' : 'Other';
			const rawMsg = details != null ? String(details) : String(code);
			const sanitizedMsg = `${code}: ${rawMsg}`
				.replace(/(https?:\/\/[^\s"'<>?]+|\/[^\s"'<>?]*)\?[^\s"'<>)]+/gi, '$1?<redacted>')
				.replace(/https?:\/\/[^/\s"'<>)]+(\/[^\s"'<>)]*)/gi, '$1')
				.replace(/([a-z][a-z0-9+.-]*:\/\/)([^/\s@"'<>]*:[^/\s@"'<>]*)@/gi, '$1<redacted>@')
				.replace(/\b(Bearer|Basic|Digest|Token)\s+[A-Za-z0-9._~+/=-]{4,}/gi, '$1 <redacted>')
				.replace(/["']?\b(authorization)\b["']?\s*[:=]\s*(?:"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|(?:(?:Bearer|Basic|Digest|Token)\s+)?[^\s,;'"}\]]+)/gi, '$1=<redacted>')
				.replace(/["']?\b(cookie|set-cookie)\b["']?\s*[:=]\s*(?:"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|[^\s;\r\n"'}\]]+(?:;\s*[^=\s;\r\n"'}\]]+=[^\s;\r\n"'}\]]+)*)/gi, '$1=<redacted>')
				.replace(/["']?\b(token|password|passwd|secret|api[_-]?key|access[_-]?token|private[_-]?key|credentials?)\b["']?\s*[:=]\s*(?:"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|[^\s"',;}{]+)/gi, '$1=<redacted>')
				.replace(/"i"\s*:\s*"(?:\\.|[^"\\])*(?:"|$)/g, '"i":"<redacted>"')
				.replace(/(^|[\s(/])@[A-Za-z0-9_.-]{1,}(?:@[A-Za-z0-9.-]+)?/g, '$1@<user>')
				.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<email>')
				.replace(/\s+/g, ' ')
				.trim()
				.slice(0, 140);
			sendPreMountTelemetry(
				[{ name: 'ui_crash', scope: `${route}:${errorType}`, value: 1 }],
				{
					route,
					errorType,
					message: sanitizedMsg,
					topFrame: 'loader/boot.js',
					count: 1,
				},
			);
		}
		if (document.readyState === 'loading') {
			await new Promise(resolve => window.addEventListener('DOMContentLoaded', resolve));
		}

		let messages = parseStorageJson('bootloaderLocales');
		if (!messages) {
			const parsed = parseStorageJson('locale');
			if (parsed) {
				messages = {
					...(parsed._bootErrors ?? {}),
					reload: parsed.reload,
				};
			}
		}
		if (!messages) messages = {};

		messages = Object.assign({
			title: 'Failed to initialize Misskey',
			solution: 'The following actions may solve the problem.',
			solution1: 'Update your os and browser',
			solution2: 'Disable an adblocker',
			solution3: 'Clear the browser cache',
			solution4: '(Tor Browser) Set dom.webaudio.enabled to true',
			otherOption: 'Other options',
			otherOption1: 'Clear preferences and cache',
			otherOption2: 'Start the simple client',
			otherOption3: 'Start the repair tool',
			otherOption4: 'Start Misskey in safe mode',
			reload: 'Reload',
		}, messages);

		const safeModeUrl = new URL(window.location.href);
		safeModeUrl.searchParams.set('safemode', 'true');

		let errorsElement = document.getElementById('errors');

		if (!errorsElement) {
			document.body.innerHTML = `
			<svg class="icon-warning" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round">
				<path stroke="none" d="M0 0h24v24H0z" fill="none"></path>
				<path d="M12 9v2m0 4v.01"></path>
				<path d="M5 19h14a2 2 0 0 0 1.84 -2.75l-7.1 -12.25a2 2 0 0 0 -3.5 0l-7.1 12.25a2 2 0 0 0 1.75 2.75"></path>
			</svg>
			<h1>${messages.title}</h1>
			<button class="button-big" onclick="location.reload(true);">
				<span class="button-label-big">${messages?.reload}</span>
			</button>
			<p><b>${messages.solution}</b></p>
			<p>${messages.solution1}</p>
			<p>${messages.solution2}</p>
			<p>${messages.solution3}</p>
			<p>${messages.solution4}</p>
			<details style="color: #e1aac6;">
				<summary>${messages.otherOption}</summary>
				<a href="${safeModeUrl}">
					<button class="button-small">
						<span class="button-label-small">${messages.otherOption4}</span>
					</button>
				</a>
				<br>
				<a href="/flush">
					<button class="button-small">
						<span class="button-label-small">${messages.otherOption1}</span>
					</button>
				</a>
				<br>
				<a href="/cli">
					<button class="button-small">
						<span class="button-label-small">${messages.otherOption2}</span>
					</button>
				</a>
				<br>
				<a href="/bios">
					<button class="button-small">
						<span class="button-label-small">${messages.otherOption3}</span>
					</button>
				</a>
			</details>
			<br>
			<div id="errors"></div>
			`;
			errorsElement = document.getElementById('errors');
		}
		const detailsElement = document.createElement('details');
		detailsElement.id = 'errorInfo';
		detailsElement.innerHTML = `
		<br>
		<summary>
			<code>ERROR CODE: ${code}</code>
		</summary>
		<code>${details.toString()} ${JSON.stringify(details)}</code>`;
		errorsElement.appendChild(detailsElement);
		addStyle(`
		* {
			font-family: BIZ UDGothic, Roboto, HelveticaNeue, Arial, sans-serif;
		}

		#misskey_app,
		#splash {
			display: none !important;
		}

		body,
		html {
			background-color: #222;
			color: #dfddcc;
			justify-content: center;
			margin: auto;
			padding: 10px;
			text-align: center;
		}

		button {
			border-radius: 999px;
			padding: 0px 12px 0px 12px;
			border: none;
			cursor: pointer;
			margin-bottom: 12px;
		}

		.button-big {
			background: linear-gradient(90deg, rgb(188, 151, 240), rgb(240, 151, 232));
			line-height: 50px;
		}

		.button-big:hover {
			background: rgb(134, 74, 240);
		}

		.button-small {
			background: #444;
			line-height: 40px;
		}

		.button-small:hover {
			background: #555;
		}

		.button-label-big {
			color: #222;
			font-weight: bold;
			font-size: 1.2em;
			padding: 12px;
		}

		.button-label-small {
			color: rgb(134, 74, 240);
			font-size: 16px;
			padding: 12px;
		}

		a {
			color: rgb(160, 133, 199);
			text-decoration: none;
		}

		p,
		li {
			font-size: 16px;
		}

		.icon-warning {
			color: #dec340;
			height: 4rem;
			padding-top: 2rem;
		}

		h1 {
			font-size: 1.5em;
			margin: 1em;
		}

		code {
			font-family: Fira, FiraCode, monospace;
		}

		#errorInfo {
			background: #333;
			margin-bottom: 2rem;
			padding: 0.5rem 1rem;
			width: 40rem;
			border-radius: 10px;
			justify-content: center;
			margin: auto;
		}

		#errorInfo summary {
			cursor: pointer;
		}

		#errorInfo summary > * {
			display: inline;
		}

		@media screen and (max-width: 500px) {
			#errorInfo {
				width: 50%;
			}
		}`);
	}
})();
