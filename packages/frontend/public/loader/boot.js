/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

'use strict';

(async () => {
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
	/** @type { string } */
	let lang = localStorage.getItem('lang');
	if (lang == null || !supportedLangs.includes(lang)) {
		if (supportedLangs.includes(navigator.language)) {
			lang = navigator.language;
		} else {
			lang = supportedLangs.find(x => x.split('-')[0] === navigator.language);

			if (lang == null) lang = 'en-US';
		}
	}

	if (lang == null || lang.toString == null || lang.toString() === 'null') {
		console.error('invalid lang value detected!!!', typeof lang, lang);
		lang = 'en-US';
	}

	localStorage.setItem('lang', lang);

	function toLocalizedViteUrl(file) {
		if (typeof file !== 'string' || !file.startsWith('scripts/') || !file.endsWith('.js')) {
			return null;
		}
		return `/vite/${lang}/${file.slice('scripts/'.length)}`;
	}

	let isSafeMode = (localStorage.getItem('isSafeMode') === 'true');
	const searchParams = new URLSearchParams(window.location.search);
	if (!isSafeMode && searchParams.has('safemode') && searchParams.get('safemode') === 'true') {
		localStorage.setItem('isSafeMode', 'true');
		isSafeMode = true;
	}

	const hasAccount = localStorage.getItem('account') != null;
	const paramUi = searchParams.get('ui');
	const paramPakki = searchParams.get('pakki');
	const storedUi = localStorage.getItem('ui');
	const activeUi = (paramUi === 'default' || paramUi === 'deck' || paramUi === 'pakki' || paramUi === 'pakki-standalone')
		? paramUi
		: ((hasAccount || storedUi === 'pakki' || storedUi === 'pakki-standalone') ? storedUi : null);
	const explicitLegacyUi = paramUi === 'default' || paramUi === 'deck' || paramUi === 'universal' || searchParams.has('zen');
	const pakkiEntry = (typeof PAKKI_ENTRY !== 'undefined' && typeof PAKKI_ENTRY === 'string' && PAKKI_ENTRY.length > 0) ? PAKKI_ENTRY : null;
	const pakkiPreloads = (typeof PAKKI_PRELOADS !== 'undefined' && Array.isArray(PAKKI_PRELOADS)) ? PAKKI_PRELOADS : [];
	const pakkiCss = (typeof PAKKI_CSS !== 'undefined' && Array.isArray(PAKKI_CSS)) ? PAKKI_CSS : [];
	const pakkiAvailable = pakkiEntry != null || !CLIENT_ENTRY;
	const pakkiStandaloneEntry = (typeof PAKKI_STANDALONE_ENTRY !== 'undefined' && typeof PAKKI_STANDALONE_ENTRY === 'string' && PAKKI_STANDALONE_ENTRY.length > 0) ? PAKKI_STANDALONE_ENTRY : null;
	const pakkiStandalonePreloads = (typeof PAKKI_STANDALONE_PRELOADS !== 'undefined' && Array.isArray(PAKKI_STANDALONE_PRELOADS)) ? PAKKI_STANDALONE_PRELOADS : [];
	const pakkiStandaloneCss = (typeof PAKKI_STANDALONE_CSS !== 'undefined' && Array.isArray(PAKKI_STANDALONE_CSS)) ? PAKKI_STANDALONE_CSS : [];
	const pakkiStandaloneAvailable = pakkiStandaloneEntry != null || !CLIENT_ENTRY;
	const wantsPakkiStandalone = !isSafeMode && !explicitLegacyUi
		&& (activeUi === 'pakki-standalone' || paramPakki === 'standalone');
	const wantsPakki = !isSafeMode && !explicitLegacyUi && !wantsPakkiStandalone
		&& activeUi === 'pakki';
	const pakkiTarget = (wantsPakkiStandalone && pakkiStandaloneAvailable)
		? { prefix: '/pakki_standalone_vite/', entry: pakkiStandaloneEntry, preloads: pakkiStandalonePreloads, css: pakkiStandaloneCss }
		: (wantsPakki && pakkiAvailable)
			? { prefix: '/pakki_vite/', entry: pakkiEntry, preloads: pakkiPreloads, css: pakkiCss }
			: null;
	const isPakkiBoot = pakkiTarget != null;

	let appEntryUrl;
	if (pakkiTarget != null) {
		appEntryUrl = pakkiTarget.entry ? `${pakkiTarget.prefix}${pakkiTarget.entry}` : `${pakkiTarget.prefix}src/boot.tsx`;
		if (document.head) {
			for (const el of Array.from(document.head.querySelectorAll('link[rel="stylesheet"]'))) {
				const href = el.getAttribute('href') || '';
				if (href.startsWith('/vite/')) {
					el.disabled = true;
					el.remove();
				}
			}
			for (const cssHref of pakkiTarget.css) {
				if (typeof cssHref !== 'string' || cssHref.length === 0) continue;
				const link = document.createElement('link');
				link.rel = 'stylesheet';
				link.href = `${pakkiTarget.prefix}${cssHref}`;
				document.head.appendChild(link);
			}
			if (pakkiTarget.entry == null) {
				const viteClient = document.createElement('script');
				viteClient.type = 'module';
				viteClient.src = `${pakkiTarget.prefix}@vite/client`;
				document.head.appendChild(viteClient);
			}
			const pakkiPreloadUrls = [appEntryUrl];
			for (const file of pakkiTarget.preloads) {
				if (typeof file !== 'string' || file.length === 0) continue;
				const url = `${pakkiTarget.prefix}${file}`;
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
		if (CLIENT_ENTRY && document.head) {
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
		if (!(pakkiTarget ? pakkiTarget.entry : CLIENT_ENTRY)) return false;
		const key = 'misskey_boot_reload_at';
		const now = Date.now();
		try {
			const last = Number.parseInt(sessionStorage.getItem(key) || '0', 10);
			if (Number.isFinite(last) && last > 0 && now - last < 60000) {
				return false;
			}
		} catch {
			return false;
		}
		try {
			const res = await fetch('/api/meta', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: '{"detail":false}',
				credentials: 'omit',
				cache: 'no-store',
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
		}
		return false;
	}

	async function importAppScript() {
		await import(appEntryUrl)
			.catch(async e => {
				console.error(e);
				if (await tryRecoverFromBuildMismatch()) return;
				renderError('APP_IMPORT', e);
			});
	}

	if (document.readyState !== 'loading') {
		importAppScript();
	} else {
		window.addEventListener('DOMContentLoaded', () => {
			importAppScript();
		});
	}

	if (isPakkiBoot) {
		const cachedPakki = parseStorageJson('pakkiBootTheme');
		const storedScheme = localStorage.getItem('colorScheme');
		const storedDark = localStorage.getItem('darkMode');
		const prefersDark = Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
		const fallbackDark = storedScheme === 'dark'
			|| storedDark === 'true'
			|| (storedScheme !== 'light' && storedDark !== 'false' && prefersDark);
		const validScheme = cachedPakki && (cachedPakki.colorScheme === 'dark' || cachedPakki.colorScheme === 'light');
		const validContrast = cachedPakki && (cachedPakki.contrast === 'high' || cachedPakki.contrast === 'medium' || cachedPakki.contrast === 'low');
		const bootPalette = (validScheme && validContrast && cachedPakki.bg && cachedPakki.fg && cachedPakki.accent && cachedPakki.htmlThemeColor)
			? cachedPakki
			: (fallbackDark
				? { bg: '#0c0c0e', fg: '#dcdce2', accent: '#d4d4dc', htmlThemeColor: '#0c0c0e', colorScheme: 'dark', contrast: 'medium' }
				: { bg: '#f8f8fa', fg: '#26262c', accent: '#2b2b33', htmlThemeColor: '#f8f8fa', colorScheme: 'light', contrast: 'medium' });

		document.documentElement.dataset.ui = 'pakki';
		document.documentElement.dataset.colorScheme = bootPalette.colorScheme;
		document.documentElement.dataset.pakkiContrast = bootPalette.contrast;
		if (cachedPakki && (cachedPakki.font === 'serif' || cachedPakki.font === 'sans' || cachedPakki.font === 'system')) {
			document.documentElement.dataset.pakkiFont = cachedPakki.font;
		}
		document.documentElement.style.setProperty('color-scheme', bootPalette.colorScheme);
		document.documentElement.style.setProperty('--MI_THEME-bg', String(bootPalette.bg));
		document.documentElement.style.setProperty('--MI_THEME-fg', String(bootPalette.fg));
		document.documentElement.style.setProperty('--MI_THEME-accent', String(bootPalette.accent));
		document.documentElement.style.setProperty('--MI_THEME-htmlThemeColor', String(bootPalette.htmlThemeColor));
		for (const tag of document.head.children) {
			if (tag.tagName === 'META' && tag.getAttribute('name') === 'theme-color') {
				tag.setAttribute('content', String(bootPalette.htmlThemeColor));
				break;
			}
		}
	} else {
		if (!isSafeMode) {
			const theme = parseStorageJson('theme');
			if (theme) {
				for (const [k, v] of Object.entries(theme)) {
					if (v == null) continue;
					document.documentElement.style.setProperty(`--MI_THEME-${k}`, v.toString());

					if (k === 'htmlThemeColor') {
						for (const tag of document.head.children) {
							if (tag.tagName === 'META' && tag.getAttribute('name') === 'theme-color') {
								tag.setAttribute('content', v);
								break;
							}
						}
					}
				}
			}
		}

		const colorScheme = localStorage.getItem('colorScheme');
		if (colorScheme) {
			document.documentElement.style.setProperty('color-scheme', colorScheme);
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

	const defaultFontFace = localStorage.getItem('defaultFontFace');
	if (defaultFontFace && defaultFontFace !== 'default' && !isPakkiBoot) {
		document.documentElement.classList.add(`default-font-${defaultFontFace}`);
	}

	if (!isSafeMode && !isPakkiBoot) {
		const customCss = localStorage.getItem('customCss');
		if (customCss && customCss.length > 0) {
			const style = document.createElement('style');
			style.innerHTML = customCss;
			document.head.appendChild(style);
		}
	}

	async function addStyle(styleText) {
		let css = document.createElement('style');
		css.appendChild(document.createTextNode(styleText));
		document.head.appendChild(css);
	}

	async function renderError(code, details) {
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
