/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { parseUrlForDisplay } from '@@/js/url.js';
import { pakkiApi } from '../core/api-client.js';
import { LruCache } from '../runtime/caches.js';
import type { CSSProperties } from 'react';
import type * as Misskey from 'misskey-js';
import type { PakkiMfmLocalInstanceInfo } from './mfm-context.js';

const MAX_INSTANCE_CACHE = 100;
const remoteInstanceCache = new Map<string, Misskey.entities.FederationInstance>();
const remoteInstanceInflight = new Map<string, Promise<Misskey.entities.FederationInstance | null>>();

export function toUnicodeHost(host: string): string {
	try {
		const parsed = parseUrlForDisplay(`https://${host}`);
		return parsed.port ? `${parsed.hostname}:${parsed.port}` : parsed.hostname;
	} catch {
		return host;
	}
}

function parseColorChannelHex(hex: string): [number, number, number] | null {
	const raw = hex.trim().replace(/^#/, '');
	if (!/^[\da-f]+$/i.test(raw)) return null;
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
	const rgbMatch = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*[\d.]+%?\s*)?\)$/i.exec(trimmed);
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

function contrastRatio(lumA: number, lumB: number): number {
	const lighter = Math.max(lumA, lumB);
	const darker = Math.min(lumA, lumB);
	return (lighter + 0.05) / (darker + 0.05);
}

const INSTANCE_TEXT_TARGET_CONTRAST = 4.5;
const INSTANCE_TEXT_LUM_LIGHT = 0.89;
const INSTANCE_TEXT_LUM_DARK = 0.015;
const instanceTextStyles = new LruCache<string, CSSProperties>(MAX_INSTANCE_CACHE);

function resolveInstanceContrastColor(rgb: [number, number, number], isDark: boolean): string {
	const bgLum = isDark ? INSTANCE_TEXT_LUM_DARK : INSTANCE_TEXT_LUM_LIGHT;
	const readable = (color: [number, number, number]) =>
		contrastRatio(getRelativeLuminance(color), bgLum) >= INSTANCE_TEXT_TARGET_CONTRAST;
	if (readable(rgb)) return `rgb(${rgb.join(', ')})`;

	// Reflect HSL lightness without turning the instance hue into its complement.
	const shift = 255 - Math.min(...rgb) - Math.max(...rgb);
	if (isDark ? shift > 0 : shift < 0) {
		const reflected: [number, number, number] = [rgb[0] + shift, rgb[1] + shift, rgb[2] + shift];
		if (readable(reflected)) return `rgb(${reflected.join(', ')})`;
	}

	const pole: [number, number, number] = isDark ? [255, 255, 255] : [0, 0, 0];
	let lo = 0;
	let hi = 1;
	for (let i = 0; i < 18; i++) {
		const mid = (lo + hi) / 2;
		const mixed: [number, number, number] = [
			rgb[0] + (pole[0] - rgb[0]) * mid,
			rgb[1] + (pole[1] - rgb[1]) * mid,
			rgb[2] + (pole[2] - rgb[2]) * mid,
		];
		if (readable(mixed)) {
			hi = mid;
		} else {
			lo = mid;
		}
	}

	const roundChannel = isDark ? Math.ceil : Math.floor;
	const r = roundChannel(rgb[0] + (pole[0] - rgb[0]) * hi);
	const g = roundChannel(rgb[1] + (pole[1] - rgb[1]) * hi);
	const b = roundChannel(rgb[2] + (pole[2] - rgb[2]) * hi);
	return `rgb(${r}, ${g}, ${b})`;
}

export function getInstanceTextStyle(themeColor: string | null | undefined): CSSProperties | null {
	if (!themeColor) return null;
	const cached = instanceTextStyles.get(themeColor);
	if (cached) return cached;
	const rgb = parseCssColorRgb(themeColor);
	if (!rgb) return null;
	const light = resolveInstanceContrastColor(rgb, false);
	const dark = resolveInstanceContrastColor(rgb, true);
	const style = { color: `light-dark(${light}, ${dark})` };
	instanceTextStyles.set(themeColor, style);
	return style;
}

export type ResolvedInstanceSummary = {
	unicodeHost: string;
	name: string;
	softwareText: string;
	iconUrl: string | null;
	themeColor: string | null;
	instanceHref: string;
	serverInfoRoute: string;
};

export function getCachedRemoteInstance(host: string): Misskey.entities.FederationInstance | null {
	return remoteInstanceCache.get(host.toLowerCase()) ?? null;
}

export function setCachedRemoteInstanceForTest(
	host: string,
	instance: Misskey.entities.FederationInstance,
): void {
	remoteInstanceCache.set(host.toLowerCase(), instance);
}

export function clearRemoteInstanceCacheForTest(): void {
	remoteInstanceCache.clear();
	remoteInstanceInflight.clear();
}

export async function fetchRemoteInstanceCached(
	host: string,
	fetcher?: (host: string) => Promise<Misskey.entities.FederationInstance | null>,
): Promise<Misskey.entities.FederationInstance | null> {
	const key = host.toLowerCase();
	const cached = remoteInstanceCache.get(key);
	if (cached) return cached;

	const inflight = remoteInstanceInflight.get(key);
	if (inflight) return inflight;

	const requestPromise = fetcher
		? fetcher(host)
		: pakkiApi<Misskey.entities.FederationInstance>('federation/show-instance', { host });

	const req = requestPromise.then((res) => {
		if (!res) return null;
		if (remoteInstanceCache.size >= MAX_INSTANCE_CACHE) {
			const oldest = remoteInstanceCache.keys().next().value;
			if (oldest != null) remoteInstanceCache.delete(oldest);
		}
		remoteInstanceCache.set(key, res);
		return res;
	}).catch(() => null).finally(() => {
		remoteInstanceInflight.delete(key);
	});

	remoteInstanceInflight.set(key, req);
	return req;
}

export function resolveInstanceSummary(opts: {
	host: string;
	isLocal?: boolean;
	localInstance?: PakkiMfmLocalInstanceInfo | null;
	initialInstance?: Misskey.entities.UserLite['instance'];
	fetched?: Misskey.entities.FederationInstance | null;
}): ResolvedInstanceSummary {
	const unicodeHost = toUnicodeHost(opts.host);
	if (opts.isLocal) {
		const version = opts.localInstance?.version?.trim();
		return {
			unicodeHost,
			name: opts.localInstance?.name?.trim() || unicodeHost,
			softwareText: version ? `Misskey ${version}` : 'Misskey',
			iconUrl: opts.localInstance?.iconUrl ?? null,
			themeColor: opts.localInstance?.themeColor ?? null,
			instanceHref: '/',
			serverInfoRoute: '/about',
		};
	}

	const loaded = opts.fetched ?? getCachedRemoteInstance(opts.host);
	const name = loaded?.name?.trim() || opts.initialInstance?.name?.trim() || unicodeHost;
	const softwareName = loaded?.softwareName?.trim() || opts.initialInstance?.softwareName?.trim() || '';
	const softwareVersion = loaded?.softwareVersion?.trim() || opts.initialInstance?.softwareVersion?.trim() || '';
	const softwareText = [softwareName, softwareVersion].filter(Boolean).join(' ');
	const iconUrl = loaded?.iconUrl
		?? loaded?.faviconUrl
		?? opts.initialInstance?.iconUrl
		?? opts.initialInstance?.faviconUrl
		?? null;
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
