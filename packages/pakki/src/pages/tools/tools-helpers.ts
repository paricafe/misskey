/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import JSON5 from 'json5';
import * as mfm from 'mfm-js';
import { registerPakkiJson5 } from '../../runtime/json5-bridge.js';
import { safeURIDecode } from '../shared/route-url.js';
import type * as Misskey from 'misskey-js';
import type { PakkiSettingsHostBridge } from '../../core/settings-context.js';

registerPakkiJson5(JSON5);

export type PakkiApShowResponse =
	| { type: 'User'; object: Misskey.entities.UserDetailedNotMe | Misskey.entities.UserDetailed }
	| { type: 'Note'; object: Misskey.entities.Note };

export function safeRouteSegment(raw: string): string {
	return encodeURIComponent(raw).replace(/%40/g, '@');
}

export function normalizeRegistryScope(rawPath?: string | readonly string[] | null): string[] {
	if (rawPath == null) return [];
	const parts = Array.isArray(rawPath) ? rawPath : String(rawPath).split('/');
	return parts
		.map((part) => safeURIDecode(String(part)).trim())
		.filter((part) => part.length > 0);
}

export function parseRegistryValuePath(rawPath?: string | null): { scope: string[]; key: string } {
	const parts = normalizeRegistryScope(rawPath);
	if (parts.length === 0) {
		return { scope: [], key: '' };
	}
	return {
		scope: parts.slice(0, -1),
		key: parts[parts.length - 1] ?? '',
	};
}

export function resolveRegistryApiDomain(domain?: string | null): string | null {
	if (!domain || domain === '@') return null;
	return domain;
}

export function buildRegistryKeysPath(domain: string | null | undefined, scope: readonly string[]): string {
	const domSeg = !domain || domain === '@' ? '@' : encodeURIComponent(domain);
	const cleanScope = scope.filter((part) => part.length > 0).map((part) => encodeURIComponent(part));
	return cleanScope.length > 0 ? `/registry/keys/${domSeg}/${cleanScope.join('/')}` : `/registry/keys/${domSeg}`;
}

export function buildRegistryValuePath(
	domain: string | null | undefined,
	scope: readonly string[],
	key: string,
): string {
	const domSeg = !domain || domain === '@' ? '@' : encodeURIComponent(domain);
	const cleanSegments = [...scope.filter((part) => part.length > 0), key.trim()]
		.filter((part) => part.length > 0)
		.map((part) => encodeURIComponent(part));
	return `/registry/value/${domSeg}/${cleanSegments.join('/')}`;
}

export function parseJson5WithFallback(
	settings: PakkiSettingsHostBridge | null | undefined,
	text: string,
): unknown {
	if (settings?.json5?.parse) {
		return settings.json5.parse(text);
	}
	return JSON.parse(text);
}

function normalizeSerializableValue(value: unknown): unknown {
	if (value instanceof Error) {
		const extra: Record<string, unknown> = {
			name: value.name,
			message: value.message,
		};
		for (const [k, v] of Object.entries(value as unknown as Record<string, unknown>)) {
			extra[k] = v;
		}
		return extra;
	}
	return value === undefined ? null : value;
}

export function stringifyJson5WithFallback(
	settings: PakkiSettingsHostBridge | null | undefined,
	value: unknown,
	space: string | number = 2,
): string {
	const normalized = normalizeSerializableValue(value);
	if (settings?.json5?.stringify) {
		const out = settings.json5.stringify(normalized, space);
		if (typeof out === 'string') return out;
	}
	try {
		return JSON.stringify(normalized, null, space) ?? 'null';
	} catch {
		return String(normalized);
	}
}

export function isSafeHttpUrl(raw: string): boolean {
	try {
		const parsed = new URL(raw);
		return parsed.protocol === 'http:' || parsed.protocol === 'https:';
	} catch {
		return false;
	}
}

function stripUrlHash(raw: string): string {
	return raw.replace(/#[^#]*$/, '');
}

export function extractUrlFromMfm(nodes: mfm.MfmNode[], respectSilentFlag = true): string[] {
	const extracted = mfm.extract(nodes, (node) => (
		node.type === 'url'
		|| (node.type === 'link' && (!respectSilentFlag || !node.props.silent))
	));
	const seenExact = new Set<string>();
	const seenNoHash = new Set<string>();
	const out: string[] = [];

	for (const node of extracted) {
		const url = (node.props as { url?: unknown }).url;
		if (typeof url !== 'string' || url.length === 0 || seenExact.has(url)) continue;
		seenExact.add(url);
		const withoutHash = stripUrlHash(url);
		if (seenNoHash.has(withoutHash)) continue;
		seenNoHash.add(withoutHash);
		out.push(url);
	}
	return out;
}

export function sanitizeQrSvgIntoHost(host: HTMLElement, rawSvg: string): void {
	host.innerHTML = '';
	if (!rawSvg) return;
	if (typeof window !== 'undefined' && typeof window.DOMParser === 'function') {
		try {
			const parsed = new window.DOMParser().parseFromString(rawSvg, 'image/svg+xml');
			const root = parsed.documentElement;
			if (root && root.tagName.toLowerCase() === 'svg') {
				for (const dangerous of Array.from(root.querySelectorAll('script, foreignObject'))) {
					dangerous.remove();
				}
				for (const el of [root, ...Array.from(root.querySelectorAll('*'))]) {
					for (const attr of Array.from(el.attributes)) {
						const name = attr.name.toLowerCase();
						const val = attr.value.trim().toLowerCase();
						if (name.startsWith('on')) {
							el.removeAttribute(attr.name);
						} else if ((name === 'href' || name === 'xlink:href') && (val.startsWith('javascript:') || val.startsWith('vbscript:'))) {
							el.removeAttribute(attr.name);
						}
					}
				}
				host.appendChild(window.document.importNode(root, true));
				return;
			}
		} catch {
		}
	}
	if (rawSvg.trimStart().startsWith('<svg')) {
		host.innerHTML = rawSvg;
	}
}

export function resolveQueryParamFromRoute(
	keys: readonly string[],
	queryProp?: URLSearchParams | null,
	snapshotFullPath?: string,
): string | null {
	if (queryProp) {
		for (const key of keys) {
			const val = queryProp.get(key);
			if (val != null) return val;
		}
	}
	if (snapshotFullPath) {
		const qIndex = snapshotFullPath.indexOf('?');
		if (qIndex >= 0) {
			const hIndex = snapshotFullPath.indexOf('#', qIndex);
			const search = hIndex >= 0
				? snapshotFullPath.slice(qIndex + 1, hIndex)
				: snapshotFullPath.slice(qIndex + 1);
			const params = new URLSearchParams(search);
			for (const key of keys) {
				const val = params.get(key);
				if (val != null) return val;
			}
		}
	}
	if (typeof window !== 'undefined' && window.location?.search) {
		const params = new URLSearchParams(window.location.search);
		for (const key of keys) {
			const val = params.get(key);
			if (val != null) return val;
		}
	}
	return null;
}

export function isRemoteHandleCandidate(raw: string): boolean {
	return /^@?[^@\s/]+@[^@\s/]+$/.test(raw.trim());
}
