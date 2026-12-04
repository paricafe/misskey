/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { url as localUrl } from '@@/js/config.js';
import { MediaProxy } from '@@/js/media-proxy.js';
import { getInstance } from '@/core/session.js';

let cachedProxy: MediaProxy | null = null;
let cachedMediaProxyOrigin: string | undefined;

function getProxy(): MediaProxy {
	const inst = getInstance();
	if (!cachedProxy || cachedMediaProxyOrigin !== inst.mediaProxy) {
		cachedMediaProxyOrigin = inst.mediaProxy;
		cachedProxy = new MediaProxy(inst, localUrl);
	}
	return cachedProxy;
}

export function getProxiedImageUrl(
	imageUrl: string,
	type?: 'preview' | 'emoji' | 'avatar',
	mustOrigin = false,
	noFallback = false,
): string {
	return getProxy().getProxiedImageUrl(imageUrl, type, mustOrigin, noFallback);
}

export function getProxiedImageUrlNullable(imageUrl: string | null | undefined, type?: 'preview'): string | null {
	if (imageUrl == null) return null;
	return getProxiedImageUrl(imageUrl, type);
}

export function getStaticImageUrl(baseUrl: string): string {
	return getProxy().getStaticImageUrl(baseUrl);
}
