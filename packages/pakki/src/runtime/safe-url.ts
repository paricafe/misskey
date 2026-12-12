/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

const SAFE_NAVIGATION_PROTOCOLS = new Set(['http:', 'https:']);

function getDefaultOrigin(baseOrigin?: string): string {
	if (baseOrigin && baseOrigin !== 'null') return baseOrigin;
	if (typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null') {
		return window.location.origin;
	}
	return 'https://localhost';
}

function normalizeCandidateUrl(raw: unknown): string | null {
	if (typeof raw !== 'string') return null;
	const trimmed = raw.trim();
	if (!trimmed) return null;
	for (let i = 0; i < trimmed.length; i += 1) {
		const code = trimmed.charCodeAt(i);
		if (code <= 0x1f || code === 0x7f) return null;
	}
	return trimmed;
}

export function sanitizeNavigationUrl(raw: unknown, baseOrigin?: string): string | null {
	const trimmed = normalizeCandidateUrl(raw);
	if (!trimmed) return null;
	if (trimmed.startsWith('//') || trimmed.startsWith('\\\\') || trimmed.startsWith('/\\')) {
		const origin = getDefaultOrigin(baseOrigin);
		try {
			const parsed = new URL(trimmed, origin);
			if (parsed.origin !== origin) return null;
		} catch {
			return null;
		}
	}
	const origin = getDefaultOrigin(baseOrigin);
	try {
		const parsed = new URL(trimmed, origin);
		if (!SAFE_NAVIGATION_PROTOCOLS.has(parsed.protocol)) return null;
		return parsed.href;
	} catch {
		return null;
	}
}

export function sanitizeSameOriginPath(raw: unknown, baseOrigin?: string): string | null {
	const trimmed = normalizeCandidateUrl(raw);
	if (!trimmed) return null;
	if (trimmed.startsWith('//') || trimmed.startsWith('\\') || trimmed.startsWith('/\\')) {
		return null;
	}
	const origin = getDefaultOrigin(baseOrigin);
	try {
		const parsed = new URL(trimmed, origin);
		if (!SAFE_NAVIGATION_PROTOCOLS.has(parsed.protocol)) return null;
		if (parsed.origin !== origin) return null;
		return `${parsed.pathname}${parsed.search}${parsed.hash}`;
	} catch {
		return null;
	}
}
