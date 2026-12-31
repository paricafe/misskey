/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export interface SameOriginCheckOptions {
	configUrl?: string;
	secFetchSite?: string | string[];
	allowDirectNavigationNone?: boolean;
	requireHttpsWhenConfigHttps?: boolean;
	origin?: string | string[];
	referer?: string | string[];
	host?: string | string[];
	forwardedHost?: string | string[];
	protocol?: string;
}

const VALID_HOST_RE = /^(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*|\[[0-9a-fA-F:]+\])(?::(\d{1,5}))?$/;

function normalizeValidHost(raw: string | undefined): string | null {
	if (typeof raw !== 'string') return null;
	const trimmed = raw.trim();
	if (trimmed.length === 0 || /[\s,*/\\?#@]/.test(trimmed)) return null;
	const match = VALID_HOST_RE.exec(trimmed);
	if (!match) return null;
	if (match[1] !== undefined) {
		const port = Number(match[1]);
		if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
	}
	try {
		return new URL(`https://${trimmed}`).host;
	} catch {
		return null;
	}
}

function parseStrictHttpOrigin(raw: string): URL | null {
	const trimmed = raw.trim();
	if (trimmed.length === 0 || trimmed === 'null') return null;
	try {
		const parsed = new URL(trimmed);
		if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
		return parsed.origin === trimmed ? parsed : null;
	} catch {
		return null;
	}
}

function parseCandidateOrigin(origin?: string | string[], referer?: string | string[]): { ok: boolean; url: URL | null } {
	if (Array.isArray(origin) || Array.isArray(referer)) return { ok: false, url: null };
	if (typeof origin === 'string' && origin.trim().length > 0) {
		const parsed = parseStrictHttpOrigin(origin);
		return parsed ? { ok: true, url: parsed } : { ok: false, url: null };
	}
	if (typeof referer === 'string' && referer.trim().length > 0) {
		try {
			const parsed = new URL(referer.trim());
			if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return { ok: false, url: null };
			return { ok: true, url: parsed };
		} catch {
			return { ok: false, url: null };
		}
	}
	return { ok: true, url: null };
}

function resolveRequestHost(host?: string | string[], forwardedHost?: string | string[]): string | null {
	if (Array.isArray(forwardedHost) || Array.isArray(host)) return null;
	if (typeof forwardedHost === 'string' && forwardedHost.trim().length > 0) {
		const hops = forwardedHost.split(',');
		let firstHost: string | null = null;
		for (const hop of hops) {
			const normalized = normalizeValidHost(hop);
			if (!normalized) return null;
			if (firstHost === null) firstHost = normalized;
		}
		return firstHost;
	}
	return normalizeValidHost(host);
}

export function isSameOriginBrowserRequest(opts: SameOriginCheckOptions): boolean {
	let expectedConfigUrl: URL | null = null;
	if (opts.configUrl) {
		try {
			expectedConfigUrl = new URL(opts.configUrl);
			if (expectedConfigUrl.protocol !== 'https:' && expectedConfigUrl.protocol !== 'http:') {
				return false;
			}
		} catch {
			return false;
		}
	}

	if (opts.secFetchSite !== undefined) {
		if (Array.isArray(opts.secFetchSite)) return false;
		const site = opts.secFetchSite.trim().toLowerCase();
		if (site.length > 0) {
			if (site === 'same-origin') {
				if (opts.requireHttpsWhenConfigHttps && expectedConfigUrl?.protocol === 'https:') {
					if (opts.protocol !== undefined && opts.protocol.trim().toLowerCase().replace(/:$/, '') !== 'https') {
						return false;
					}
					if (opts.origin !== undefined) {
						if (Array.isArray(opts.origin)) return false;
						if (opts.origin.trim().length > 0) {
							const parsedOrigin = parseStrictHttpOrigin(opts.origin);
							if (!parsedOrigin || parsedOrigin.protocol !== 'https:') return false;
						}
					}
				}
				return true;
			}
			if (opts.allowDirectNavigationNone && site === 'none') {
				const hasOrigin = opts.origin !== undefined && (Array.isArray(opts.origin) || opts.origin.trim().length > 0);
				if (!hasOrigin) return true;
			} else {
				return false;
			}
		}
	}

	const candidate = parseCandidateOrigin(opts.origin, opts.referer);
	if (!candidate.ok) return false;
	if (!candidate.url) return true;
	if (!expectedConfigUrl) return true;
	if (opts.requireHttpsWhenConfigHttps && expectedConfigUrl.protocol === 'https:' && candidate.url.protocol !== 'https:') {
		return false;
	}
	if (candidate.url.origin === expectedConfigUrl.origin) return true;

	const validHost = resolveRequestHost(opts.host, opts.forwardedHost);
	if (!validHost) return false;
	const rawProto = (opts.protocol ?? expectedConfigUrl.protocol.replace(/:$/, '')).trim().toLowerCase().replace(/:$/, '');
	if (rawProto !== 'https' && rawProto !== 'http') return false;
	try {
		return candidate.url.origin === new URL(`${rawProto}://${validHost}`).origin;
	} catch {
		return false;
	}
}

export function classifySameOriginHostBucket(opts: {
	configUrl?: string;
	origin?: string;
	referer?: string;
	host?: string;
	forwardedHost?: string | string[];
}): 'primary' | 'mirror' | null {
	if (!opts.configUrl) return null;
	let expectedHost: string;
	try {
		expectedHost = new URL(opts.configUrl).host.toLowerCase();
	} catch {
		return null;
	}
	let effectiveHost: string | null = null;
	if (typeof opts.origin === 'string' && opts.origin.trim().length > 0) {
		effectiveHost = parseStrictHttpOrigin(opts.origin)?.host ?? null;
	}
	if (!effectiveHost && typeof opts.referer === 'string' && opts.referer.trim().length > 0) {
		try {
			const parsed = new URL(opts.referer.trim());
			if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
				effectiveHost = parsed.host;
			}
		} catch {
		}
	}
	if (!effectiveHost) {
		effectiveHost = resolveRequestHost(opts.host, opts.forwardedHost);
	}
	if (!effectiveHost) return null;
	return effectiveHost.toLowerCase() === expectedHost ? 'primary' : 'mirror';
}
