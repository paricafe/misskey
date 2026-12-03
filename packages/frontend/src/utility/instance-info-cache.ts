/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { toUnicode } from 'punycode.js';
import type * as Misskey from 'misskey-js';
import { instance } from '@/instance.js';
import { misskeyApi } from '@/utility/misskey-api.js';

const MAX_INSTANCE_CACHE = 100;
const remoteInstanceCache = new Map<string, Misskey.entities.FederationInstance>();
const remoteInstanceInflight = new Map<string, Promise<Misskey.entities.FederationInstance | null>>();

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

export async function fetchRemoteInstanceCached(host: string): Promise<Misskey.entities.FederationInstance | null> {
	const key = host.toLowerCase();
	const cached = remoteInstanceCache.get(key);
	if (cached) return cached;

	const inflight = remoteInstanceInflight.get(key);
	if (inflight) return inflight;

	const req = misskeyApi('federation/show-instance', { host }).then((res) => {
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
	initialInstance?: Misskey.entities.UserLite['instance'];
	fetched?: Misskey.entities.FederationInstance | null;
}): ResolvedInstanceSummary {
	const unicodeHost = toUnicode(opts.host);
	if (opts.isLocal) {
		const version = instance.version?.trim();
		return {
			unicodeHost,
			name: instance.name?.trim() || unicodeHost,
			softwareText: version ? `Misskey ${version}` : 'Misskey',
			iconUrl: instance.iconUrl ?? null,
			themeColor: instance.themeColor ?? null,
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
