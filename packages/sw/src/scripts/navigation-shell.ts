/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const BOOT_SHELL_ENDPOINT_PATH = '/_boot_shell_';
export const BOOT_SHELL_STREAM_BOUNDARY = '<!--mk-boot-payload-->';
export const BOOT_SHELL_CACHE_NAME = 'mk-boot-shell-v1';
export const BOOT_SHELL_CACHE_KEY = '/__mk_boot_shell_v1__';
export const BOOT_SHELL_ETAG_HEADER = 'x-mk-shell-etag';
export const APP_SHELL_CACHE_KEY_V2 = '/__mk_app_shell_v2__';
export const LEGACY_APP_SHELL_CACHE_KEY = '/__mk_app_shell__';
export const APP_SHELL_HANDOFF_CACHE_NAME = 'mk-app-shell-handoff-v1';
export const SW_BYPASS_SEARCH_PARAM = '__mk_sw_bypass';
export const SW_SHELL_HIT_META_TAG = '<meta name="mk-sw-shell" content="hit">';
const SW_SHELL_HIT_META_RE = /<meta\s+name="mk-sw-shell"\s+content="hit"\s*\/?>/i;
const HEAD_OPEN_TAG_RE = /<head(?:\s[^>]*)?>/i;

export function injectSwShellHitMarker(html: string): string {
	if (SW_SHELL_HIT_META_RE.test(html)) return html;
	if (HEAD_OPEN_TAG_RE.test(html)) {
		return html.replace(HEAD_OPEN_TAG_RE, `$&${SW_SHELL_HIT_META_TAG}`);
	}
	if (/<\/head>/i.test(html)) {
		return html.replace(/<\/head>/i, `${SW_SHELL_HIT_META_TAG}$&`);
	}
	return `${SW_SHELL_HIT_META_TAG}${html}`;
}

const VERSION_DECLARATION_RE = /\bconst\s+VERSION\s*=\s*(['"])([^'"]+)\1/;
const CLIENT_ENTRY_RE = /\bconst\s+CLIENT_ENTRY\s*=\s*(['"])([^'"]+)\1/;
const PAKKI_ENTRY_RE = /\bconst\s+PAKKI_ENTRY\s*=\s*(['"])([^'"]+)\1/;
const CHANNEL_HANDLE_RE = /^\/@ch_/i;

const PRESERVED_APP_SHELL_HEADERS = [
	'content-security-policy',
	'content-security-policy-report-only',
	'x-frame-options',
	'cross-origin-opener-policy',
	'cross-origin-embedder-policy',
	'cross-origin-resource-policy',
	'referrer-policy',
	'permissions-policy',
] as const;

export const NON_SPA_PATH_PREFIXES = [
	'/_boot_shell_',
	'/_info_card_',
	'/_sw_boot_prefetch_',
	'/api/',
	'/api-doc',
	'/assets/',
	'/auth/',
	'/avatar/',
	'/client-assets/',
	'/embed/',
	'/embed_vite/',
	'/emoji/',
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
	'/users/',
	'/vite/',
	'/.well-known/',
];

export type AppShellValidationResult =
	| { ok: true; version: string }
	| {
		ok: false;
		reason: 'status' | 'redirected' | 'content-type' | 'url' | 'ssr-ctx' | 'missing-entry' | 'version-skew';
		detectedVersion?: string | null;
	};

export function isEligibleForAppShellFallback(url: URL, expectedOrigin = globalThis.location.origin): boolean {
	if (url.origin !== expectedOrigin) return false;
	const { pathname, searchParams } = url;
	if (
		pathname === '/sw.js'
		|| pathname === '/manifest.json'
		|| pathname === '/robots.txt'
		|| pathname === '/opensearch.xml'
		|| pathname === '/bios'
		|| pathname === '/cli'
		|| pathname === '/users'
		|| pathname.endsWith('.rss')
		|| pathname.endsWith('.atom')
		|| pathname.endsWith('.json')
	) {
		return false;
	}
	if (
		searchParams.has('safemode')
		|| searchParams.has('loginId')
		|| searchParams.has('pwa_handoff')
		|| searchParams.has(SW_BYPASS_SEARCH_PARAM)
	) {
		return false;
	}
	return !NON_SPA_PATH_PREFIXES.some(prefix => pathname === prefix || pathname.startsWith(prefix));
}

export function isCleanRootNavigation(url: URL, expectedOrigin = globalThis.location.origin): boolean {
	return url.origin === expectedOrigin
		&& (url.pathname === '/' || url.pathname === '/timeline')
		&& url.search === '';
}

export function isSsrContextDeepLinkPath(pathname: string): boolean {
	return pathname.startsWith('/notes/')
		|| pathname.startsWith('/@')
		|| pathname.startsWith('/clips/');
}

export function isChannelHandleRedirectCandidate(pathname: string): boolean {
	return CHANNEL_HANDLE_RE.test(pathname);
}

export function shouldValidateViaBootShellEndpoint(
	url: URL,
	options: { hasSignedInAccount: boolean; expectedOrigin?: string },
): boolean {
	if (!isEligibleForAppShellFallback(url, options.expectedOrigin)) return false;
	if (isChannelHandleRedirectCandidate(url.pathname)) return false;
	if (isSsrContextDeepLinkPath(url.pathname)) return options.hasSignedInAccount;
	return true;
}

export type SplitBootShell = {
	prefix: string;
	suffix: string;
};

export function splitStreamableBootShell(html: string): SplitBootShell | null {
	const idx = html.indexOf(BOOT_SHELL_STREAM_BOUNDARY);
	if (idx <= 0) return null;
	const splitPos = idx + BOOT_SHELL_STREAM_BOUNDARY.length;
	const prefix = html.slice(0, splitPos);
	const suffix = html.slice(splitPos);
	if (!prefix.includes('id="splash"')) return null;
	if (VERSION_DECLARATION_RE.test(prefix)) return null;
	if (CLIENT_ENTRY_RE.test(prefix) || PAKKI_ENTRY_RE.test(prefix)) return null;
	if (prefix.includes('id="misskey_clientCtx"')) return null;
	if (!VERSION_DECLARATION_RE.test(suffix)) return null;
	if (!CLIENT_ENTRY_RE.test(suffix) && !PAKKI_ENTRY_RE.test(suffix)) return null;
	if (suffix.includes('id="misskey_clientCtx"')) return null;
	return { prefix, suffix };
}

export function extractHtmlShellVersion(html: string): string | null {
	const match = VERSION_DECLARATION_RE.exec(html);
	return match?.[2] ?? null;
}

export function validateCandidateAppShell(params: {
	response: Pick<Response, 'status' | 'redirected' | 'type' | 'url' | 'headers'>;
	html: string;
	expectedVersion?: string;
	expectedOrigin?: string;
	skipUrlCheck?: boolean;
}): AppShellValidationResult {
	const { response, html, expectedVersion, skipUrlCheck } = params;
	const expectedOrigin = params.expectedOrigin ?? globalThis.location.origin;
	if (response.status !== 200) {
		return { ok: false, reason: 'status' };
	}
	if (response.redirected || response.type === 'opaqueredirect') {
		return { ok: false, reason: 'redirected' };
	}
	const contentType = response.headers.get('content-type') ?? '';
	if (!contentType.toLowerCase().includes('text/html')) {
		return { ok: false, reason: 'content-type' };
	}
	if (!skipUrlCheck && response.url) {
		try {
			const responseUrl = new URL(response.url, expectedOrigin);
			if (!isCleanRootNavigation(responseUrl, expectedOrigin) && responseUrl.pathname !== BOOT_SHELL_ENDPOINT_PATH) {
				return { ok: false, reason: 'url' };
			}
		} catch {
			return { ok: false, reason: 'url' };
		}
	}
	if (html.includes('id="misskey_clientCtx"')) {
		return { ok: false, reason: 'ssr-ctx' };
	}
	const detectedVersion = extractHtmlShellVersion(html);
	if (!detectedVersion || (!CLIENT_ENTRY_RE.test(html) && !PAKKI_ENTRY_RE.test(html))) {
		return { ok: false, reason: 'missing-entry', detectedVersion };
	}
	if (expectedVersion !== undefined && detectedVersion !== expectedVersion) {
		return { ok: false, reason: 'version-skew', detectedVersion };
	}
	return { ok: true, version: detectedVersion };
}

export function pickPreservedAppShellHeaders(source: Headers): Record<string, string> {
	const headers: Record<string, string> = {};
	for (const name of PRESERVED_APP_SHELL_HEADERS) {
		const value = source.get(name);
		if (value != null && value.length > 0) {
			headers[name] = value;
		}
	}
	headers['content-type'] = 'text/html; charset=utf-8';
	headers['cache-control'] = 'no-store';
	return headers;
}

export function mergePreservedAppShellHeaders(cachedHeaders: Headers, freshHeaders: Headers): Record<string, string> {
	const headers = pickPreservedAppShellHeaders(cachedHeaders);
	for (const name of PRESERVED_APP_SHELL_HEADERS) {
		const value = freshHeaders.get(name);
		if (value != null && value.length > 0) {
			headers[name] = value;
		}
	}
	headers['content-type'] = 'text/html; charset=utf-8';
	headers['cache-control'] = 'no-store';
	return headers;
}

export function hasPerRequestDynamicPreservedHeaders(headers: Record<string, string>): boolean {
	const csp = headers['content-security-policy'] ?? '';
	const cspReportOnly = headers['content-security-policy-report-only'] ?? '';
	return /'nonce-[^']+'/i.test(csp) || /'nonce-[^']+'/i.test(cspReportOnly);
}
