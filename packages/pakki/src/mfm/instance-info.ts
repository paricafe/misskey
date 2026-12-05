/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { CSSProperties } from 'react';
import type * as Misskey from 'misskey-js';
import { parseUrlForDisplay } from '@@/js/url.js';
import { pakkiApi } from '../core/api-client.js';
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

export function getInstanceDomainStyle(themeColor: string | null | undefined): CSSProperties | null {
	const rgb = parseCssColorRgb(themeColor);
	if (!rgb) return null;
	const luminance = getRelativeLuminance(rgb);
	const isLightColor = luminance > 0.55;
	const edgeColor = isLightColor ? 'rgba(0, 0, 0, 0.55)' : 'rgba(255, 255, 255, 0.55)';
	return {
		color: themeColor!.trim(),
		WebkitTextStroke: `0.4px ${edgeColor}`,
		paintOrder: 'stroke fill',
		opacity: 1,
	};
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
