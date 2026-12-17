/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

'use strict';

(async () => {
	window.onerror = (e) => {
		console.error(e);
		renderError('SOMETHING_HAPPENED');
	};
	window.onunhandledrejection = (e) => {
		console.error(e);
		renderError('SOMETHING_HAPPENED_IN_PROMISE');
	};

	let forceError = localStorage.getItem('forceError');
	if (forceError != null) {
		renderError('FORCED_ERROR', 'This error is forced by having forceError in local storage.');
		return;
	}

	const params = new URLSearchParams(location.search);
	if (params.has('rounded') && params.get('rounded') === 'false') {
		document.documentElement.classList.add('norounded');
	}
	if (params.has('border') && params.get('border') === 'false') {
		document.documentElement.classList.add('noborder');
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
				const matchedZh = supportedByLower.get(isTraditional ? 'zh-tw' : 'zh-cn');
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

	function toLocalizedEmbedViteUrl(file) {
		if (typeof file !== 'string' || !file.startsWith('scripts/') || !file.endsWith('.js')) {
			return null;
		}
		return `/embed_vite/${lang}/${file.slice('scripts/'.length)}`;
	}

	const appEntryUrl = toLocalizedEmbedViteUrl(CLIENT_ENTRY) || (CLIENT_ENTRY ? `/embed_vite/${CLIENT_ENTRY}` : '/embed_vite/src/boot.ts');
	if (CLIENT_ENTRY && document.head) {
		const preloadUrls = [appEntryUrl];
		if (typeof CLIENT_PRELOADS !== 'undefined' && Array.isArray(CLIENT_PRELOADS)) {
			for (const file of CLIENT_PRELOADS) {
				const url = toLocalizedEmbedViteUrl(file);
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

	async function tryRecoverFromBuildMismatch() {
		if (!CLIENT_ENTRY) return false;
		const key = 'misskey_embed_boot_reload_at';
		const now = Date.now();
		try {
			const last = Number.parseInt(sessionStorage.getItem(key) || '0', 10);
			if (Number.isFinite(last) && last > 0 && now - last < 60000) {
				return false;
			}
		} catch {
			return false;
		}
		const controller = typeof AbortController === 'function' ? new AbortController() : null;
		const timer = controller ? window.setTimeout(() => controller.abort(), 5000) : null;
		try {
			const res = await fetch('/api/meta', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: '{"detail":false}',
				credentials: 'omit',
				cache: 'no-store',
				...(controller ? { signal: controller.signal } : {}),
			});
			if (!res.ok) return false;
			const meta = await res.json();
			if (typeof meta?.version === 'string' && meta.version !== VERSION) {
				try {
					sessionStorage.setItem(key, String(now));
				} catch {
				}
				window.location.reload();
				return true;
			}
		} catch {
		} finally {
			if (timer != null) window.clearTimeout(timer);
		}
		return false;
	}

	async function importAppScript() {
		await import(appEntryUrl)
			.catch(async e => {
				console.error(e);
				if (await tryRecoverFromBuildMismatch()) return;
				if (typeof navigator === 'undefined' || navigator.onLine !== false) {
					try {
						await new Promise(resolve => window.setTimeout(resolve, 400));
						const retrySep = appEntryUrl.includes('?') ? '&' : '?';
						await import(`${appEntryUrl}${retrySep}retry=${Date.now()}`);
						return;
					} catch (retryErr) {
						console.error(retryErr);
					}
				}
				renderError('APP_IMPORT');
			});
	}

	if (document.readyState !== 'loading') {
		importAppScript();
	} else {
		window.addEventListener('DOMContentLoaded', () => {
			importAppScript();
		});
	}

	localStorage.setItem('lang', lang);

	async function addStyle(styleText) {
		let css = document.createElement('style');
		css.appendChild(document.createTextNode(styleText));
		document.head.appendChild(css);
	}

	async function renderError(code) {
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

		const title = messages?.title || 'Failed to initialize Misskey';
		const reload = messages?.reload || 'Reload';

		document.body.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="icon"><path stroke="none" d="M0 0h24v24H0z" fill="none"/><path d="M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0" /><path d="M12 9v4" /><path d="M12 16v.01" /></svg>
		<div class="message">${title}</div>
		<div class="submessage">Error Code: ${code}</div>
		<button onclick="location.reload(!0)">
			<div>${reload}</div>
		</button>`;
		addStyle(`
		#misskey_app,
		#splash {
			display: none !important;
		}

		html,
		body {
			margin: 0;
		}

		body {
			position: relative;
			color: #dee7e4;
			font-family: Hiragino Maru Gothic Pro, BIZ UDGothic, Roboto, HelveticaNeue, Arial, sans-serif;
			line-height: 1.35;
			display: flex;
			flex-direction: column;
			align-items: center;
			justify-content: center;
			min-height: 100vh;
			margin: 0;
			padding: 24px;
			box-sizing: border-box;
			overflow: hidden;

			border-radius: var(--radius, 12px);
			border: 1px solid rgba(231, 255, 251, 0.14);
		}

		body::before {
			content: '';
			position: fixed;
			top: 0;
			left: 0;
			width: 100%;
			height: 100%;
			background: #192320;
			border-radius: var(--radius, 12px);
			z-index: -1;
		}

		html.embed.norounded body,
		html.embed.norounded body::before {
			border-radius: 0;
		}

		html.embed.noborder body {
			border: none;
		}

		.icon {
			max-width: 60px;
			width: 100%;
			height: auto;
			margin-bottom: 20px;
			color: #dec340;
		}

		.message {
			text-align: center;
			font-size: 20px;
			font-weight: 700;
			margin-bottom: 20px;
		}

		.submessage {
			text-align: center;
			font-size: 90%;
			margin-bottom: 7.5px;
		}

		.submessage:last-of-type {
			margin-bottom: 20px;
		}

		button {
			padding: 7px 14px;
			min-width: 100px;
			font-weight: 700;
			font-family: Hiragino Maru Gothic Pro, BIZ UDGothic, Roboto, HelveticaNeue, Arial, sans-serif;
			line-height: 1.35;
			border-radius: 99rem;
			background-color: #b4e900;
			color: #192320;
			border: none;
			cursor: pointer;
			-webkit-tap-highlight-color: transparent;
		}

		button:hover {
			background-color: #c6ff03;
		}`);
	}
})();
