/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { CSSProperties } from 'react';
import type { entities } from 'misskey-js';
import type { PakkiApiClientLike, PakkiUrlPreview } from './api.js';

const MAX_INSTANCE_CACHE = 100;
const MAX_CONVERSATION_CACHE = 200;
const MAX_URL_PREVIEW_CACHE = 150;

export type ResolvedInstanceSummary = {
	unicodeHost: string;
	name: string;
	softwareText: string;
	iconUrl: string | null;
	themeColor: string | null;
	instanceHref: string;
	serverInfoRoute: string;
};

function decodePunycodeLabel(encoded: string): string {
	const base = 36;
	const tMin = 1;
	const tMax = 26;
	const skew = 38;
	const damp = 700;
	const initialBias = 72;
	let n = 128;
	let i = 0;
	let bias = initialBias;
	const output: number[] = [];

	const delim = encoded.lastIndexOf('-');
	let idx = 0;
	if (delim > 0) {
		for (let j = 0; j < delim; j++) {
			const code = encoded.charCodeAt(j);
			if (code >= 0x80) return encoded;
			output.push(code);
		}
		idx = delim + 1;
	}

	const adapt = (delta: number, numPoints: number, firstTime: boolean): number => {
		let d = firstTime ? Math.floor(delta / damp) : delta >> 1;
		d += Math.floor(d / numPoints);
		let k = 0;
		while (d > ((base - tMin) * tMax) >> 1) {
			d = Math.floor(d / (base - tMin));
			k += base;
		}
		return Math.floor(k + ((base - tMin + 1) * d) / (d + skew));
	};

	while (idx < encoded.length) {
		const oldi = i;
		let w = 1;
		for (let k = base; ; k += base) {
			if (idx >= encoded.length) return encoded;
			const c = encoded.charCodeAt(idx++);
			const digit = c - 48 < 10 ? c - 22 : c - 65 < 26 ? c - 65 : c - 97 < 26 ? c - 97 : base;
			if (digit >= base) return encoded;
			i += digit * w;
			const t = k <= bias ? tMin : k >= bias + tMax ? tMax : k - bias;
			if (digit < t) break;
			w *= base - t;
		}
		const outLen = output.length + 1;
		bias = adapt(i - oldi, outLen, oldi === 0);
		n += Math.floor(i / outLen);
		i %= outLen;
		output.splice(i, 0, n);
		i++;
	}

	try {
		return String.fromCodePoint(...output);
	} catch {
		return encoded;
	}
}

export function punycodeToUnicode(domain: string): string {
	return domain
		.split('.')
		.map((label) => (label.toLowerCase().startsWith('xn--') ? decodePunycodeLabel(label.slice(4)) : label))
		.join('.');
}

function parseColorChannelHex(hex: string): [number, number, number] | null {
	const raw = hex.trim().replace(/^#/, '');
	if (raw.length === 3 || raw.length === 4) {
		const r = Number.parseInt(raw[0] + raw[0], 16);
		const g = Number.parseInt(raw[1] + raw[1], 16);
		const b = Number.parseInt(raw[2] + raw[2], 16);
		return [r, g, b].every(Number.isFinite) ? [r, g, b] : null;
	}
	if (raw.length === 6 || raw.length === 8) {
		const r = Number.parseInt(raw.slice(0, 2), 16);
		const g = Number.parseInt(raw.slice(2, 4), 16);
		const b = Number.parseInt(raw.slice(4, 6), 16);
		return [r, g, b].every(Number.isFinite) ? [r, g, b] : null;
	}
	return null;
}

export function parseCssColorRgb(color: string | null | undefined): [number, number, number] | null {
	if (!color || typeof color !== 'string') return null;
	const trimmed = color.trim();
	if (trimmed.startsWith('#')) {
		return parseColorChannelHex(trimmed);
	}
	const rgbMatch = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i.exec(trimmed);
	if (!rgbMatch) return null;
	const channels = [Number(rgbMatch[1]), Number(rgbMatch[2]), Number(rgbMatch[3])];
	if (channels.some((n) => !Number.isFinite(n) || n < 0 || n > 255)) return null;
	return [channels[0], channels[1], channels[2]];
}

function linearizeChannel(channel255: number): number {
	const s = channel255 / 255;
	return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function getRelativeLuminance(rgb: [number, number, number]): number {
	const [r, g, b] = rgb;
	return 0.2126 * linearizeChannel(r) + 0.7152 * linearizeChannel(g) + 0.0722 * linearizeChannel(b);
}

export function getInstanceDomainStyle(themeColor: string | null | undefined): CSSProperties | undefined {
	const rgb = parseCssColorRgb(themeColor);
	if (!rgb || !themeColor) return undefined;
	const luminance = getRelativeLuminance(rgb);
	const edgeColor = luminance > 0.55 ? 'rgba(0, 0, 0, 0.55)' : 'rgba(255, 255, 255, 0.55)';
	return {
		color: themeColor.trim(),
		WebkitTextStroke: `0.4px ${edgeColor}`,
		paintOrder: 'stroke fill',
		opacity: 1,
	};
}

function setBoundedMap<K, V>(map: Map<K, V>, key: K, value: V, limit: number): void {
	if (map.size >= limit) {
		const oldest = map.keys().next().value;
		if (oldest !== undefined) map.delete(oldest);
	}
	map.set(key, value);
}

const remoteInstanceCache = new Map<string, entities.FederationInstance>();
const remoteInstanceInflight = new Map<string, Promise<entities.FederationInstance | null>>();

export function getCachedRemoteInstance(host: string): entities.FederationInstance | null {
	return remoteInstanceCache.get(host.toLowerCase()) ?? null;
}

export async function fetchRemoteInstanceCached(
	client: PakkiApiClientLike,
	host: string,
): Promise<entities.FederationInstance | null> {
	const key = host.toLowerCase();
	const cached = remoteInstanceCache.get(key);
	if (cached) return cached;

	const inflight = remoteInstanceInflight.get(key);
	if (inflight) return inflight;

	const req = client.request('federation/show-instance', { host })
		.then((res) => {
			if (!res) return null;
			setBoundedMap(remoteInstanceCache, key, res, MAX_INSTANCE_CACHE);
			return res;
		})
		.catch(() => null)
		.finally(() => {
			remoteInstanceInflight.delete(key);
		});

	remoteInstanceInflight.set(key, req);
	return req;
}

export function resolveInstanceSummary(opts: {
	host: string;
	isLocal?: boolean;
	localMeta?: { name: string; version: string; iconUrl: string | null; themeColor?: string | null };
	initialInstance?: entities.UserLite['instance'];
	fetched?: entities.FederationInstance | null;
}): ResolvedInstanceSummary {
	const unicodeHost = punycodeToUnicode(opts.host);
	if (opts.isLocal) {
		const version = opts.localMeta?.version?.trim() ?? '';
		return {
			unicodeHost,
			name: opts.localMeta?.name?.trim() || unicodeHost,
			softwareText: version ? `Misskey ${version}` : 'Misskey',
			iconUrl: opts.localMeta?.iconUrl ?? null,
			themeColor: opts.localMeta?.themeColor ?? null,
			instanceHref: '/',
			serverInfoRoute: '/about',
		};
	}

	const loaded = opts.fetched ?? getCachedRemoteInstance(opts.host);
	const name = loaded?.name?.trim() || opts.initialInstance?.name?.trim() || unicodeHost;
	const softwareName = loaded?.softwareName?.trim() || opts.initialInstance?.softwareName?.trim() || '';
	const softwareVersion = loaded?.softwareVersion?.trim() || opts.initialInstance?.softwareVersion?.trim() || '';
	const softwareText = [softwareName, softwareVersion].filter(Boolean).join(' ');
	const iconUrl = loaded?.iconUrl ?? loaded?.faviconUrl ?? opts.initialInstance?.iconUrl ?? opts.initialInstance?.faviconUrl ?? null;
	const themeColor = loaded?.themeColor ?? opts.initialInstance?.themeColor ?? null;

	return {
		unicodeHost,
		name,
		softwareText,
		iconUrl,
		themeColor,
		instanceHref: `https://${opts.host}`,
		serverInfoRoute: `/instance-info/${encodeURIComponent(opts.host)}`,
	};
}

const conversationCache = new Map<string, entities.Note[]>();
const conversationInflight = new Map<string, Promise<entities.Note[]>>();

function normalizeConversationOrder(notes: readonly entities.Note[]): entities.Note[] {
	const seen = new Set<string>();
	const ordered: entities.Note[] = [];
	for (let i = notes.length - 1; i >= 0; i--) {
		const item = notes[i];
		if (!seen.has(item.id)) {
			seen.add(item.id);
			ordered.push(item);
		}
	}
	return ordered;
}

export function getCachedThreadConversation(noteId: string): entities.Note[] | null {
	return conversationCache.get(noteId) ?? null;
}

export async function fetchThreadConversationCached(
	client: PakkiApiClientLike,
	noteId: string,
): Promise<entities.Note[]> {
	const cached = conversationCache.get(noteId);
	if (cached) return cached;

	const existing = conversationInflight.get(noteId);
	if (existing) return existing;

	const req = client.request('notes/conversation', { noteId, limit: 100 })
		.then((res) => {
			const ordered = normalizeConversationOrder(res);
			setBoundedMap(conversationCache, noteId, ordered, MAX_CONVERSATION_CACHE);
			return ordered;
		})
		.finally(() => {
			conversationInflight.delete(noteId);
		});

	conversationInflight.set(noteId, req);
	return req;
}

export function invalidateThreadConversationNote(noteId: string): void {
	conversationCache.delete(noteId);
	for (const [key, notes] of conversationCache.entries()) {
		if (notes.some((item) => item.id === noteId)) {
			conversationCache.delete(key);
		}
	}
}

export function clearThreadConversationCache(): void {
	conversationCache.clear();
	conversationInflight.clear();
}

const urlPreviewCache = new Map<string, PakkiUrlPreview | null>();
const urlPreviewInflight = new Map<string, Promise<PakkiUrlPreview | null>>();

export function getCachedUrlPreview(targetUrl: string): PakkiUrlPreview | null | undefined {
	return urlPreviewCache.get(targetUrl);
}

export async function fetchUrlPreviewCached(
	client: PakkiApiClientLike,
	targetUrl: string,
	lang?: string | null,
	signal?: AbortSignal,
): Promise<PakkiUrlPreview | null> {
	if (urlPreviewCache.has(targetUrl)) {
		return urlPreviewCache.get(targetUrl) ?? null;
	}
	const inflight = urlPreviewInflight.get(targetUrl);
	if (inflight) return inflight;

	const req = client.fetchUrlPreview(targetUrl, lang, signal)
		.then((res) => {
			setBoundedMap(urlPreviewCache, targetUrl, res, MAX_URL_PREVIEW_CACHE);
			return res;
		})
		.finally(() => {
			urlPreviewInflight.delete(targetUrl);
		});

	urlPreviewInflight.set(targetUrl, req);
	return req;
}
