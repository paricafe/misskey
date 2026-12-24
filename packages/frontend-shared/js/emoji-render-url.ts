/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { isCustomEmojiImagePath } from './emoji-name.js';

export type ResolveCustomEmojiRenderUrlOptions = {
	rawUrl: string | null | undefined;
	isLocal: boolean;
	useOriginalSize?: boolean;
	disableShowingAnimatedImages?: boolean;
	getProxiedImageUrl?: (
		url: string,
		type?: 'preview' | 'emoji' | 'avatar',
		mustOrigin?: boolean,
		noFallback?: boolean,
	) => string;
	getStaticImageUrl?: (url: string) => string;
};

export function resolveCustomEmojiRenderUrl({
	rawUrl,
	isLocal,
	useOriginalSize = false,
	disableShowingAnimatedImages = false,
	getProxiedImageUrl,
	getStaticImageUrl,
}: ResolveCustomEmojiRenderUrlOptions): string | undefined {
	if (rawUrl == null || rawUrl === '') return undefined;
	const proxied = (isCustomEmojiImagePath(rawUrl) || (useOriginalSize && isLocal))
		? rawUrl
		: getProxiedImageUrl
			? getProxiedImageUrl(rawUrl, useOriginalSize ? undefined : 'emoji', false, true)
			: rawUrl;
	return disableShowingAnimatedImages && getStaticImageUrl
		? getStaticImageUrl(proxied)
		: proxied;
}
