/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const NON_SPA_PATH_PREFIXES = [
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

export function isEligibleForAppShellFallback(url: URL, expectedOrigin = globalThis.location.origin): boolean {
	if (url.origin !== expectedOrigin) return false;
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
	if (searchParams.has('safemode') || searchParams.has('loginId') || searchParams.has('pwa_handoff')) {
		return false;
	}
	return !NON_SPA_PATH_PREFIXES.some(prefix => pathname === prefix || pathname.startsWith(prefix));
}

export function isCleanRootNavigation(url: URL, expectedOrigin = globalThis.location.origin): boolean {
	return url.origin === expectedOrigin
		&& url.pathname === '/'
		&& !url.searchParams.has('safemode')
		&& !url.searchParams.has('loginId')
		&& !url.searchParams.has('pwa_handoff');
}
