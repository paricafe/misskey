/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { inferColorIsDark } from './device-dark-mode.js';

type SwitchTargetUi = 'default' | 'deck' | 'pakki';

const SPLASH_STYLE_ID = 'ui-switch-splash-style';
const SPLASH_RECOVERY_TIMEOUT_MS = 10_000;

let activeRecoveryCleanup: (() => void) | null = null;

function parseStoredObject(key: string): Record<string, unknown> | null {
	try {
		const raw = window.localStorage.getItem(key);
		if (!raw) return null;
		const parsed = JSON.parse(raw) as unknown;
		if (parsed != null && typeof parsed === 'object' && !Array.isArray(parsed)) {
			return parsed as Record<string, unknown>;
		}
	} catch {
		return null;
	}
	return null;
}

function resolveTargetColors(targetUi: SwitchTargetUi): { bg: string; accent: string } {
	let storedScheme: string | null = null;
	let storedDark: string | null = null;
	try {
		storedScheme = window.localStorage.getItem('colorScheme');
		storedDark = window.localStorage.getItem('darkMode');
	} catch {
		storedScheme = null;
		storedDark = null;
	}
	const docScheme = window.document.documentElement.dataset.colorScheme;
	const prefersDark = Boolean(
		typeof window.matchMedia === 'function'
		&& window.matchMedia('(prefers-color-scheme: dark)').matches,
	);
	const isDark = docScheme === 'dark'
		? true
		: docScheme === 'light'
			? false
			: storedScheme === 'dark'
				? true
				: storedScheme === 'light'
					? false
					: storedDark === 'true'
						? true
						: storedDark === 'false'
							? false
							: prefersDark;
	const expectedScheme = isDark ? 'dark' : 'light';

	if (targetUi === 'pakki') {
		const cachedPakki = parseStoredObject('pakkiBootTheme');
		const validScheme = cachedPakki?.colorScheme === expectedScheme;
		const validContrast = cachedPakki?.contrast === 'high' || cachedPakki?.contrast === 'medium' || cachedPakki?.contrast === 'low';
		const builtinId = validScheme && validContrast
			? `pakki-${String(cachedPakki.colorScheme)}${cachedPakki.contrast === 'high' ? '' : `-${String(cachedPakki.contrast)}`}`
			: null;
		if (
			builtinId
			&& cachedPakki?.id === builtinId
			&& typeof cachedPakki.bg === 'string' && cachedPakki.bg.length > 0
			&& typeof cachedPakki.fg === 'string' && cachedPakki.fg.length > 0
			&& typeof cachedPakki.accent === 'string' && cachedPakki.accent.length > 0
			&& typeof cachedPakki.htmlThemeColor === 'string' && cachedPakki.htmlThemeColor.length > 0
		) {
			return { bg: cachedPakki.bg, accent: cachedPakki.accent };
		}
		return isDark
			? { bg: '#000000', accent: '#f4f4f6' }
			: { bg: '#ffffff', accent: '#111113' };
	}

	let theme = parseStoredObject(isDark ? 'themes:bootDark' : 'themes:bootLight');
	if (!theme) {
		const legacyTheme = parseStoredObject('theme');
		if (legacyTheme) {
			const inferredDark = inferColorIsDark(legacyTheme.bg);
			const matchesExpected = storedScheme
				? storedScheme === expectedScheme
				: (inferredDark === null || inferredDark === isDark);
			if (matchesExpected) {
				theme = legacyTheme;
			}
		}
	}
	const bg = typeof theme?.bg === 'string' && theme.bg.length > 0
		? theme.bg
		: (isDark ? '#1a1a1d' : '#fafafa');
	const accent = typeof theme?.accent === 'string' && theme.accent.length > 0
		? theme.accent
		: '#86b300';
	return { bg, accent };
}

function resolveSplashIconSrc(): string {
	const iconLink = window.document.head.querySelector<HTMLLinkElement>('link[rel="icon"]');
	if (iconLink?.href) return iconLink.href;
	const instance = parseStoredObject('instance');
	if (typeof instance?.iconUrl === 'string' && instance.iconUrl.length > 0) {
		return instance.iconUrl;
	}
	return '/static-assets/splash.png';
}

function ensureSplashKeyframes(): void {
	if (window.document.getElementById(SPLASH_STYLE_ID)) return;
	const style = window.document.createElement('style');
	style.id = SPLASH_STYLE_ID;
	style.textContent = `
@keyframes uiSwitchSplashIn {
	from { opacity: 0; }
	to { opacity: 1; }
}
@keyframes uiSwitchSplashSpin {
	0% { transform: rotate(0deg); }
	100% { transform: rotate(360deg); }
}
#splash[data-ui-switch-splash="true"] {
	position: fixed;
	z-index: 2147483647;
	inset: 0;
	width: 100vw;
	height: 100vh;
	cursor: wait;
	pointer-events: all;
	animation: uiSwitchSplashIn 140ms ease-out both;
}
#splash[data-ui-switch-splash="true"] #splashSpinner > .spinner.fg {
	animation: uiSwitchSplashSpin 0.5s linear infinite;
}
@media (prefers-reduced-motion: reduce) {
	#splash[data-ui-switch-splash="true"] {
		animation: none;
	}
}
`;
	window.document.head.appendChild(style);
}

export function hideUiSwitchSplash(): void {
	if (activeRecoveryCleanup) {
		const cleanup = activeRecoveryCleanup;
		activeRecoveryCleanup = null;
		cleanup();
	}
	if (typeof window === 'undefined' || typeof window.document === 'undefined') return;
	const splash = window.document.getElementById('splash');
	if (splash?.dataset.uiSwitchSplash === 'true') {
		splash.remove();
	}
}

export function showUiSwitchSplash(targetUi: SwitchTargetUi, onAbortRecover?: () => void): void {
	if (typeof window === 'undefined' || typeof window.document === 'undefined') {
		return;
	}
	try {
		hideUiSwitchSplash();
		ensureSplashKeyframes();
		const { bg, accent } = resolveTargetColors(targetUi);
		const existing = window.document.getElementById('splash');
		if (existing) existing.remove();

		const splash = window.document.createElement('div');
		splash.id = 'splash';
		splash.dataset.uiSwitchSplash = 'true';
		splash.style.backgroundColor = bg;
		splash.style.opacity = '1';

		const icon = window.document.createElement('img');
		icon.id = 'splashIcon';
		icon.src = resolveSplashIconSrc();
		icon.alt = '';
		icon.style.cssText = 'position:absolute;inset:0;margin:auto;width:64px;height:64px;border-radius:10px;pointer-events:none;';

		const spinner = window.document.createElement('div');
		spinner.id = 'splashSpinner';
		spinner.style.cssText = `position:absolute;inset:0;margin:auto;display:inline-block;width:28px;height:28px;transform:translateY(70px);color:${accent};`;

		const svgNs = 'http://www.w3.org/2000/svg';
		const bgSvg = window.document.createElementNS(svgNs, 'svg');
		bgSvg.setAttribute('class', 'spinner bg');
		bgSvg.setAttribute('viewBox', '0 0 152 152');
		bgSvg.style.cssText = 'position:absolute;top:0;left:0;width:28px;height:28px;fill-rule:evenodd;clip-rule:evenodd;stroke-linecap:round;stroke-linejoin:round;stroke-miterlimit:1.5;opacity:0.275;';
		const bgGroup = window.document.createElementNS(svgNs, 'g');
		bgGroup.setAttribute('transform', 'matrix(1,0,0,1,12,12)');
		const bgCircle = window.document.createElementNS(svgNs, 'circle');
		bgCircle.setAttribute('cx', '64');
		bgCircle.setAttribute('cy', '64');
		bgCircle.setAttribute('r', '64');
		bgCircle.setAttribute('style', 'fill:none;stroke:currentColor;stroke-width:24px;');
		bgGroup.appendChild(bgCircle);
		bgSvg.appendChild(bgGroup);

		const fgSvg = window.document.createElementNS(svgNs, 'svg');
		fgSvg.setAttribute('class', 'spinner fg');
		fgSvg.setAttribute('viewBox', '0 0 152 152');
		fgSvg.style.cssText = 'position:absolute;top:0;left:0;width:28px;height:28px;fill-rule:evenodd;clip-rule:evenodd;stroke-linecap:round;stroke-linejoin:round;stroke-miterlimit:1.5;';
		const fgGroup = window.document.createElementNS(svgNs, 'g');
		fgGroup.setAttribute('transform', 'matrix(1,0,0,1,12,12)');
		const fgPath = window.document.createElementNS(svgNs, 'path');
		fgPath.setAttribute('d', 'M128,64C128,28.654 99.346,0 64,0C99.346,0 128,28.654 128,64Z');
		fgPath.setAttribute('style', 'fill:none;stroke:currentColor;stroke-width:24px;');
		fgGroup.appendChild(fgPath);
		fgSvg.appendChild(fgGroup);

		spinner.appendChild(bgSvg);
		spinner.appendChild(fgSvg);
		splash.appendChild(icon);
		splash.appendChild(spinner);
		window.document.body.appendChild(splash);

		const onPageShow = (ev: PageTransitionEvent) => {
			if (!ev.persisted) return;
			hideUiSwitchSplash();
			onAbortRecover?.();
		};
		const timer = window.setTimeout(() => {
			hideUiSwitchSplash();
			onAbortRecover?.();
		}, SPLASH_RECOVERY_TIMEOUT_MS);
		const onPageHide = (ev: PageTransitionEvent) => {
			window.clearTimeout(timer);
			if (!ev.persisted && activeRecoveryCleanup === cleanup) {
				activeRecoveryCleanup = null;
				cleanup();
			}
		};
		const cleanup = () => {
			window.clearTimeout(timer);
			window.removeEventListener('pageshow', onPageShow);
			window.removeEventListener('pagehide', onPageHide);
		};
		activeRecoveryCleanup = cleanup;
		window.addEventListener('pageshow', onPageShow);
		window.addEventListener('pagehide', onPageHide);
	} catch {
		hideUiSwitchSplash();
	}
}
