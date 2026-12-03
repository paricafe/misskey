/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { entities } from 'misskey-js';
import type { PakkiApiClientLike } from './api.js';

export type PakkiEmojiStyle = 'twemoji' | 'fluent' | 'native';

export type PakkiEmojiSnapshot = {
	emojis: readonly entities.EmojiSimple[];
	loaded: boolean;
	categories: readonly string[];
};

const colonsRegex = /:/g;
const localHostMarkRegex = /@\./;

export function char2twemojiFilePath(char: string): string {
	let codes = Array.from(char, (x) => x.codePointAt(0)?.toString(16));
	if (!codes.includes('200d')) codes = codes.filter((x) => x !== 'fe0f');
	codes = codes.filter((x) => Boolean(x && x.length > 0));
	return `/twemoji/${codes.join('-')}.svg`;
}

export function char2fluentEmojiFilePath(char: string): string {
	let codes = Array.from(char, (x) => x.codePointAt(0)?.toString(16));
	if (codes[0]?.startsWith('1f1')) return char2twemojiFilePath(char);
	if (!codes.includes('200d')) codes = codes.filter((x) => x !== 'fe0f');
	codes = codes.filter((x) => Boolean(x && x.length > 0));
	return `/fluent-emoji/${codes.join('-')}.png`;
}

export function colorizeNativeEmoji(char: string): string {
	return Array.from(char).length === 1 ? `${char}\uFE0F` : char;
}

export function charToEmojiImageUrl(char: string, style: PakkiEmojiStyle): string | null {
	if (style === 'native') return null;
	if (style === 'fluent') return char2fluentEmojiFilePath(char);
	return char2twemojiFilePath(char);
}

export function getEmojiNameFromReaction(reaction: string): string {
	return reaction.replace(colonsRegex, '').replace(localHostMarkRegex, '');
}

export function normalizeCustomEmojiName(name: string): string {
	return (name[0] === ':' ? name.substring(1, name.length - 1) : name).replace('@.', '');
}

export function normalizeReactionKey(reaction: string): string {
	if (!reaction) return reaction;
	if (reaction.startsWith(':') && reaction.endsWith(':')) {
		return reaction.includes('@') ? reaction : `${reaction.slice(0, -1)}@.:`;
	}
	return reaction.includes('\u200d') ? reaction : reaction.replace(/\uFE0F/g, '');
}

export function isLocalCustomEmojiName(name: string, host: string | null | undefined): boolean {
	return !host && (name.endsWith('@.') || !name.includes('@'));
}

export function getCustomEmojiImagePath(name: string, host: string | null | undefined): string {
	return host ? `/emoji/${name}@${host}.webp` : `/emoji/${name}.webp`;
}

export function appendStaticFlag(url: string, disableAnimated: boolean): string {
	if (!disableAnimated) return url;
	try {
		const origin = typeof window !== 'undefined' ? window.location.origin : 'http://pakki.local';
		const parsed = new URL(url, origin);
		parsed.searchParams.set('static', '1');
		return url.startsWith('/') ? `${parsed.pathname}${parsed.search}` : parsed.toString();
	} catch {
		return url.includes('?') ? `${url}&static=1` : `${url}?static=1`;
	}
}

export function buildMediaProxyUrl(
	mediaProxyOrigin: string | null | undefined,
	rawUrl: string,
	opts?: {
		emoji?: boolean;
		avatar?: boolean;
		preview?: boolean;
		static?: boolean;
		fallback?: boolean;
		useOriginalSize?: boolean;
	},
): string {
	if (!rawUrl) return rawUrl;
	if (rawUrl.startsWith('/emoji/') || rawUrl.startsWith('/proxy/') || rawUrl.startsWith('/static-assets/') || rawUrl.startsWith('data:') || rawUrl.startsWith('blob:')) {
		return opts?.static ? appendStaticFlag(rawUrl, true) : rawUrl;
	}
	const proxyBase = mediaProxyOrigin?.replace(/\/$/, '') || '/proxy';
	if (opts?.useOriginalSize) {
		return opts.static ? appendStaticFlag(rawUrl, true) : rawUrl;
	}
	const pathName = opts?.avatar
		? 'avatar.webp'
		: opts?.preview
			? 'preview.webp'
			: opts?.emoji
				? 'emoji.webp'
				: 'image.webp';
	const query = new URLSearchParams();
	query.set('url', rawUrl);
	if (opts?.emoji) query.set('emoji', '1');
	if (opts?.avatar) query.set('avatar', '1');
	if (opts?.preview) query.set('preview', '1');
	if (opts?.static) query.set('static', '1');
	if (opts?.fallback) query.set('fallback', '1');
	return `${proxyBase}/${pathName}?${query.toString()}`;
}

export type PakkiEmojiStore = {
	subscribe: (listener: () => void) => () => void;
	getSnapshot: () => PakkiEmojiSnapshot;
	ensureLoaded: () => Promise<void>;
	refresh: () => Promise<void>;
	hasLocalEmoji: (name: string) => boolean;
	getLocalEmoji: (name: string) => entities.EmojiSimple | null;
	resolveCustomEmojiUrl: (opts: {
		name: string;
		host?: string | null;
		emojiUrls?: Record<string, string> | null;
		mediaProxy?: string | null;
		useOriginalSize?: boolean;
		disableAnimated?: boolean;
		fallbackToEndpoint?: boolean;
	}) => string | null;
	applyEmojiAdded: (emoji: entities.EmojiSimple) => void;
	applyEmojiUpdated: (emojis: readonly entities.EmojiSimple[]) => void;
	applyEmojiDeleted: (emojis: readonly entities.EmojiSimple[]) => void;
	searchLocalEmojis: (query: string, limit?: number) => entities.EmojiSimple[];
	dispose: () => void;
};

const EMOJI_TTL_MS = 60 * 60 * 1000;

export function createPakkiEmojiStore(getClient: () => PakkiApiClientLike): PakkiEmojiStore {
	const listeners = new Set<() => void>();
	const byName = new Map<string, entities.EmojiSimple>();
	let list: entities.EmojiSimple[] = [];
	let categories: string[] = [];
	let loaded = false;
	let loadedAt = 0;
	let inflight: Promise<void> | null = null;

	let snapshot: PakkiEmojiSnapshot = {
		emojis: list,
		loaded: false,
		categories: [],
	};

	const rebuildAndEmit = () => {
		list = Array.from(byName.values());
		const catSet = new Set<string>();
		for (const item of list) {
			if (item.category) catSet.add(item.category);
		}
		categories = Array.from(catSet);
		snapshot = {
			emojis: list,
			loaded,
			categories,
		};
		for (const listener of listeners) {
			listener();
		}
	};

	const refresh = async (): Promise<void> => {
		if (inflight) return inflight;
		inflight = getClient().requestGet<{ emojis?: entities.EmojiSimple[] }>('emojis')
			.then((res) => {
				byName.clear();
				for (const item of res?.emojis ?? []) {
					byName.set(item.name, item);
				}
				loaded = true;
				loadedAt = Date.now();
				rebuildAndEmit();
			})
			.catch(() => {})
			.finally(() => {
				inflight = null;
			});
		return inflight;
	};

	const ensureLoaded = async (): Promise<void> => {
		if (loaded && Date.now() - loadedAt < EMOJI_TTL_MS) return;
		await refresh();
	};

	return {
		subscribe: (listener) => {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		getSnapshot: () => snapshot,
		ensureLoaded,
		refresh,
		hasLocalEmoji: (name) => byName.has(normalizeCustomEmojiName(name)),
		getLocalEmoji: (name) => byName.get(normalizeCustomEmojiName(name)) ?? null,
		resolveCustomEmojiUrl: (opts) => {
			const clean = normalizeCustomEmojiName(opts.name);
			const local = byName.get(clean);
			const isLocal = isLocalCustomEmojiName(opts.name, opts.host) || local != null;
			if (isLocal && local?.url) {
				if (opts.useOriginalSize) {
					return appendStaticFlag(local.url, Boolean(opts.disableAnimated));
				}
				return buildMediaProxyUrl(opts.mediaProxy, local.url, {
					emoji: true,
					static: opts.disableAnimated,
				});
			}

			if (opts.emojiUrls) {
				const mapped = opts.emojiUrls[clean] ?? opts.emojiUrls[opts.name];
				if (!mapped) {
					return opts.fallbackToEndpoint ? appendStaticFlag(getCustomEmojiImagePath(clean, opts.host), Boolean(opts.disableAnimated)) : null;
				}
				return buildMediaProxyUrl(opts.mediaProxy, mapped, {
					emoji: !opts.useOriginalSize,
					static: opts.disableAnimated,
					useOriginalSize: opts.useOriginalSize,
				});
			}

			if (isLocal && local == null && opts.fallbackToEndpoint === false) {
				return null;
			}
			return appendStaticFlag(getCustomEmojiImagePath(clean, opts.host), Boolean(opts.disableAnimated));
		},
		applyEmojiAdded: (emoji) => {
			byName.set(emoji.name, emoji);
			rebuildAndEmit();
		},
		applyEmojiUpdated: (emojis) => {
			for (const item of emojis) {
				byName.set(item.name, item);
			}
			rebuildAndEmit();
		},
		applyEmojiDeleted: (emojis) => {
			for (const item of emojis) {
				byName.delete(item.name);
			}
			rebuildAndEmit();
		},
		searchLocalEmojis: (query, limit = 60) => {
			const q = query.trim().toLowerCase();
			if (!q) return list.slice(0, limit);
			const results: entities.EmojiSimple[] = [];
			for (const item of list) {
				if (
					item.name.toLowerCase().includes(q)
					|| item.aliases.some((alias) => alias.toLowerCase().includes(q))
				) {
					results.push(item);
					if (results.length >= limit) break;
				}
			}
			return results;
		},
		dispose: () => {
			listeners.clear();
		},
	};
}
