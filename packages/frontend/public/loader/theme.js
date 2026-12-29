/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

(() => {
	'use strict';
	try {
		const isSafeMode = localStorage.getItem('isSafeMode') === 'true'
			|| (new URLSearchParams(window.location.search).get('safemode') === 'true');

		const parseStorageJson = (key) => {
			const raw = localStorage.getItem(key);
			if (!raw) return null;
			try {
				const parsed = JSON.parse(raw);
				if (parsed != null && typeof parsed === 'object' && !Array.isArray(parsed)) {
					return parsed;
				}
			} catch {
			}
			return null;
		};

		const isUnsetScopeField = (value) => value === null || value === undefined;

		const resolveInstanceHost = () => {
			try {
				const tag = document.querySelector && document.querySelector('meta[property="instance_url"]');
				const raw = tag && tag.getAttribute('content');
				if (!raw) return null;
				return new URL(raw, window.location.href).host;
			} catch {
				return null;
			}
		};

		const resolveStoredPrefValue = (profile, key, accountId, fallback) => {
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
		};

		const inferColorIsDark = (raw) => {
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
		};

		const resolveDirectThemeProp = (props, key) => {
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
		};

		const resolveRawThemeForScheme = (prefProfile, accountId, wantDark) => {
			const prefTheme = resolveStoredPrefValue(prefProfile, wantDark ? 'darkTheme' : 'lightTheme', accountId, null);
			if (prefTheme && typeof prefTheme === 'object' && prefTheme.props && typeof prefTheme.props === 'object') {
				return prefTheme;
			}
			const metaObj = parseStorageJson('instance');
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
		};

		const setMetaThemeColor = (color) => {
			if (!color || !document.head) return;
			for (const tag of document.head.children) {
				if (tag.tagName === 'META' && tag.getAttribute('name') === 'theme-color') {
					tag.setAttribute('content', String(color));
					break;
				}
			}
		};

		const sp = new URLSearchParams(window.location.search);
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
		const isPakkiBoot = !isSafeMode && !expLegacy && (actUi === 'pakki' || pPakki === 'standalone');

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

		if (!isSafeMode && !isPakkiBoot && document.head) {
			const customCss = localStorage.getItem('customCss');
			if (customCss && customCss.length > 0) {
				let style = document.head.querySelector('style[data-misskey-custom-css="true"]');
				if (!style) {
					style = document.createElement('style');
					style.dataset.misskeyCustomCss = 'true';
					document.head.appendChild(style);
				}
				style.innerHTML = customCss;
			}
		}
	} catch {
	}
})();
