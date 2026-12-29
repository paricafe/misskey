/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { toUnicode as decodePunycode } from 'punycode.js';

export function query(obj: Record<string, string | number | boolean>): string {
	const params = Object.entries(obj)
		.filter(([, v]) => Array.isArray(v) ? v.length : v !== undefined) // eslint-disable-line @typescript-eslint/no-unnecessary-condition
		.reduce<Record<string, string | number | boolean>>((a, [k, v]) => (a[k] = v, a), {});

	return Object.entries(params)
		.map((p) => `${p[0]}=${encodeURIComponent(p[1])}`)
		.join('&');
}

export function appendQuery(url: string, queryString: string): string {
	return `${url}${/\?/.test(url) ? url.endsWith('?') ? '' : '&' : '?'}${queryString}`;
}

export function extractDomain(url: string) {
	const match = url.match(/^(?:https?:)?(?:\/\/)?(?:[^@\n]+@)?([^:\/\n]+)/im);
	return match ? match[1] : null;
}

export function tryParseUrl(url: string | URL, base?: string | URL): URL | null {
	try {
		return new URL(url, base);
	} catch {
		return null;
	}
}

export type SafeLinkTarget =
	| { kind: 'internal'; path: string }
	| { kind: 'external'; href: string }
	| { kind: 'invalid' };

export function resolveSafeLinkTarget(rawTo: string, baseUrl: string): SafeLinkTarget {
	if (typeof rawTo !== 'string') return { kind: 'invalid' };
	const trimmed = rawTo.trim();
	if (trimmed === '' || /[\u0000-\u001f\u007f]/.test(trimmed)) {
		return { kind: 'invalid' };
	}
	if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
		return tryParseUrl(trimmed, 'https://localhost') ? { kind: 'internal', path: trimmed } : { kind: 'invalid' };
	}
	if (trimmed.startsWith('#') || trimmed.startsWith('?')) {
		return tryParseUrl(trimmed, 'https://localhost/') ? { kind: 'internal', path: trimmed } : { kind: 'invalid' };
	}
	const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(trimmed);
	if (schemeMatch) {
		const scheme = schemeMatch[1].toLowerCase();
		if (scheme !== 'http' && scheme !== 'https') {
			return { kind: 'invalid' };
		}
	}
	const parsed = tryParseUrl(trimmed);
	if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) {
		return { kind: 'invalid' };
	}
	const baseObj = tryParseUrl(baseUrl);
	if (baseObj && parsed.origin === baseObj.origin) {
		return { kind: 'internal', path: (parsed.pathname || '/') + parsed.search + parsed.hash };
	}
	return { kind: 'external', href: parsed.href };
}

export function maybeMakeRelative(urlStr: string, baseStr: string): string {
	try {
		const baseObj = new URL(baseStr);
		const urlObj = new URL(urlStr);
		if (urlObj.origin === baseObj.origin) {
			return urlObj.pathname + urlObj.search + urlObj.hash;
		}
		return urlStr;
	} catch {
		return '';
	}
}

export function safeURIDecode(str: string): string {
	try {
		return decodeURIComponent(str);
	} catch {
		return str;
	}
}

export function parseUrlForDisplay(urlStr: string) {
	const url = new URL(urlStr);
	if (!['http:', 'https:'].includes(url.protocol)) throw new Error('invalid url');

	return {
		schema: url.protocol,
		hostname: decodePunycode(url.hostname),
		port: url.port,
		pathname: safeURIDecode(url.pathname),
		query: safeURIDecode(url.search),
		hash: safeURIDecode(url.hash),
	};
}
