/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { versatileLang } from '@@/js/intl-const.js';
import { fetchWithTimeout, isTransientProxyStatus } from '@@/js/network.js';
import { maybeMakeRelative } from '@@/js/url.js';
import { handleExternalLinkClick } from '@/overlays/PakkiExternalLink.js';
import { resolveExternalLink } from '@/runtime/external-link.js';
import { sanitizeNavigationUrl } from '../runtime/safe-url.js';
import { pakkiApi } from '../core/api-client.js';
import { useOptionalPakkiBridge, usePakkiSnapshotField } from '../core/host-context.js';
import { isPakkiMobile } from '../core/viewport.js';
import { pakkiI18n } from '../core/runtime.js';
import { resolveMfmLocalHost, resolveMfmLocalUrl, usePakkiMfmContext } from '../mfm/mfm-context.js';
import { PakkiModalWindow } from '../overlays/PakkiModalWindow.js';
import { mountPakkiOverlay, pakkiAlert } from '../overlays/PakkiOverlayHost.js';
import { PakkiEllipsis } from '../overlays/PakkiSystemIcon.js';
import { cx, Fragment, h } from '../shell/h.js';
import { PakkiButton } from '../ui/PakkiButton.js';
import {
	getPakkiNoteSimpleRenderer,
	transformPakkiPlayerUrl,
	usePakkiNoteContext,
} from './note-context.js';
import styles from './pakki-url-preview.module.scss';
import type { PakkiNoteSimpleRenderer, PakkiUrlPreviewSummary } from './note-context.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent } from 'react';

const ALLOWED_PLAYER_PERMISSIONS = new Set([
	'autoplay',
	'clipboard-write',
	'fullscreen',
	'encrypted-media',
	'picture-in-picture',
	'web-share',
]);

const PAKKI_PLAYER_IFRAME_SANDBOX = 'allow-popups allow-popups-to-escape-sandbox allow-scripts allow-storage-access-by-user-activation allow-same-origin';

function resolveSafePlayerSrc(
	playerUrl: string | null | undefined,
	opts: { parentHost?: string; autoplay?: boolean },
): string | null {
	if (!playerUrl) return null;
	const safeInput = sanitizeNavigationUrl(playerUrl);
	if (!safeInput) return null;
	try {
		const transformed = transformPakkiPlayerUrl(safeInput, opts);
		return sanitizeNavigationUrl(transformed);
	} catch {
		return null;
	}
}

const MAX_URL_PREVIEW_CACHE = 256;
const URL_PREVIEW_TTL_MS = 5 * 60 * 1000;

type UrlPreviewCacheEntry = {
	value: PakkiUrlPreviewSummary | null;
	expiresAt: number;
};

const urlPreviewCache = new Map<string, UrlPreviewCacheEntry>();
const urlPreviewInFlight = new Map<string, Promise<{ summary: PakkiUrlPreviewSummary | null; cacheable: boolean }>>();

function getCachedPakkiUrlPreview(key: string): { hit: true; value: PakkiUrlPreviewSummary | null } | { hit: false } {
	if (!key) return { hit: false };
	const entry = urlPreviewCache.get(key);
	if (!entry) return { hit: false };
	if (Date.now() > entry.expiresAt) {
		urlPreviewCache.delete(key);
		return { hit: false };
	}
	urlPreviewCache.delete(key);
	urlPreviewCache.set(key, entry);
	return { hit: true, value: entry.value };
}

function setCachedPakkiUrlPreview(key: string, value: PakkiUrlPreviewSummary | null): void {
	if (!key) return;
	if (urlPreviewCache.size >= MAX_URL_PREVIEW_CACHE && !urlPreviewCache.has(key)) {
		const oldest = urlPreviewCache.keys().next().value;
		if (oldest !== undefined) urlPreviewCache.delete(oldest);
	}
	urlPreviewCache.set(key, {
		value,
		expiresAt: Date.now() + URL_PREVIEW_TTL_MS,
	});
}

export function clearPakkiUrlPreviewCacheForTest(): void {
	urlPreviewCache.clear();
	urlPreviewInFlight.clear();
}

export type PakkiUrlPreviewProps = {
	url: string;
	detail?: boolean;
	compact?: boolean;
	showActions?: boolean;
	initialSummary?: PakkiUrlPreviewSummary | null;
	renderNoteSimple?: PakkiNoteSimpleRenderer;
};

export function PakkiUrlPreview(props: PakkiUrlPreviewProps) {
	// A recycled card must not carry a previous URL's playback consent.
	return h(UrlPreviewContent, { ...props, key: props.url });
}

function UrlPreviewContent({
	url,
	compact = false,
	showActions = true,
	initialSummary,
	renderNoteSimple,
}: PakkiUrlPreviewProps) {
	const bridge = useOptionalPakkiBridge();
	const viewport = usePakkiSnapshotField('viewport');
	const darkModeField = usePakkiSnapshotField('darkMode');
	const noteCtx = usePakkiNoteContext();
	const mfmCtx = usePakkiMfmContext();

	const localUrl = resolveMfmLocalUrl(mfmCtx);
	const localHost = noteCtx?.localHost ?? resolveMfmLocalHost(mfmCtx);
	const maybeRelativeUrl = maybeMakeRelative(url, localUrl);
	const self = maybeRelativeUrl !== url && maybeRelativeUrl !== '';
	const isMobile = isPakkiMobile(viewport);
	const darkMode = darkModeField ?? false;

	const { requestUrl, tweetId } = useMemo(() => {
		const baseHref = typeof window !== 'undefined' ? window.location.href : 'https://localhost/';
		const safeInput = sanitizeNavigationUrl(url, typeof window !== 'undefined' ? window.location.origin : undefined);
		if (!safeInput) {
			return { requestUrl: null as URL | null, tweetId: null as string | null };
		}
		try {
			const parsed = new URL(safeInput, baseHref);
			if (!['http:', 'https:'].includes(parsed.protocol)) {
				return { requestUrl: null as URL | null, tweetId: null as string | null };
			}
			let foundTweetId: string | null = null;
			if (
				parsed.hostname === 'twitter.com'
				|| parsed.hostname === 'mobile.twitter.com'
				|| parsed.hostname === 'x.com'
				|| parsed.hostname === 'mobile.x.com'
			) {
				const match = parsed.pathname.match(/^\/.+\/status(?:es)?\/(\d+)/);
				if (match) foundTweetId = match[1] ?? null;
			}
			if (parsed.hostname === 'music.youtube.com' && /^\/(?:watch|channel)/.test(parsed.pathname)) {
				parsed.hostname = 'www.youtube.com';
			}
			parsed.hash = '';
			return { requestUrl: parsed, tweetId: foundTweetId };
		} catch {
			return { requestUrl: null as URL | null, tweetId: null as string | null };
		}
	}, [url]);

	const requestHref = requestUrl?.href ?? null;
	const requestHost = requestUrl?.host ?? '';
	const cacheKey = requestHref ? `${requestHref}|${noteCtx?.lang ?? versatileLang}` : '';
	const hasInitial = initialSummary !== undefined;
	const initialCacheLookup = hasInitial ? null : getCachedPakkiUrlPreview(cacheKey);
	const hasCachedEntry = initialCacheLookup != null && initialCacheLookup.hit;
	const cachedHit = hasInitial ? initialSummary : (initialCacheLookup?.hit ? initialCacheLookup.value : undefined);

	const [fetching, setFetching] = useState(() => Boolean(requestHref) && !hasInitial && !hasCachedEntry);
	const [unknownUrl, setUnknownUrl] = useState(() => !requestHref || (
		hasInitial
			? (initialSummary == null || initialSummary.url == null)
			: hasCachedEntry && (cachedHit == null || cachedHit.url == null)
	));
	const [summary, setSummary] = useState<PakkiUrlPreviewSummary | null>(() => cachedHit ?? null);
	const [activePlayerUrl, setActivePlayerUrl] = useState<string | null>(null);
	const [tweetExpanded, setTweetExpanded] = useState(false);
	const [tweetHeight, setTweetHeight] = useState(150);
	const [apExpanded, setApExpanded] = useState(false);
	const [apNote, setApNote] = useState<Misskey.entities.Note | null>(null);
	const [apFetching, setApFetching] = useState(false);
	const embedId = useId().replace(/\W+/g, '');

	useEffect(() => {
		if (!requestHref) {
			setSummary(null);
			setFetching(false);
			setUnknownUrl(true);
			return undefined;
		}

		if (initialSummary !== undefined) {
			setSummary(initialSummary);
			setFetching(false);
			setUnknownUrl(initialSummary == null || initialSummary.url == null);
			return;
		}

		let cancelled = false;
		const lookup = getCachedPakkiUrlPreview(cacheKey);
		if (lookup.hit) {
			setSummary(lookup.value);
			setFetching(false);
			setUnknownUrl(lookup.value == null || lookup.value.url == null);
			return;
		}

		setFetching(true);
		setUnknownUrl(false);

		const hasCustomFetcher = Boolean(noteCtx?.fetchUrlPreview);
		const runPreviewFetch = async (): Promise<{ summary: PakkiUrlPreviewSummary | null; cacheable: boolean }> => {
			try {
				if (noteCtx?.fetchUrlPreview) {
					const customRes = await noteCtx.fetchUrlPreview(requestHref, noteCtx.lang ?? versatileLang);
					return { summary: customRes, cacheable: true };
				}
				if (typeof window === 'undefined' || typeof window.fetch !== 'function') {
					return { summary: null, cacheable: false };
				}
				const res = await fetchWithTimeout(
					`/url?url=${encodeURIComponent(requestHref)}&lang=${encodeURIComponent(noteCtx?.lang ?? versatileLang)}`,
					{ priority: 'low' },
					12_000,
					(input, init) => window.fetch(input, init),
				);
				if (!res.ok) {
					return { summary: null, cacheable: !isTransientProxyStatus(res.status) };
				}
				const parsed = (await res.json()) as PakkiUrlPreviewSummary | null;
				return { summary: parsed, cacheable: true };
			} catch {
				return { summary: null, cacheable: false };
			}
		};

		const pending = !hasCustomFetcher && cacheKey
			? (urlPreviewInFlight.get(cacheKey) ?? (() => {
				const p = runPreviewFetch().finally(() => {
					if (urlPreviewInFlight.get(cacheKey) === p) {
						urlPreviewInFlight.delete(cacheKey);
					}
				});
				urlPreviewInFlight.set(cacheKey, p);
				return p;
			})())
			: runPreviewFetch();

		void pending.then(({ summary: info, cacheable }) => {
			if (cacheable) {
				setCachedPakkiUrlPreview(cacheKey, info);
			}
			if (cancelled) return;
			setFetching(false);
			if (!info || info.url == null) {
				setSummary(null);
				setUnknownUrl(true);
				return;
			}
			setSummary(info);
			setUnknownUrl(false);
		});

		return () => {
			cancelled = true;
		};
	}, [cacheKey, initialSummary, noteCtx, requestHref]);

	useEffect(() => {
		if (!tweetExpanded || typeof window === 'undefined') return undefined;
		const adjustTweetHeight = (message: MessageEvent) => {
			if (message.origin !== 'https://platform.twitter.com') return;
			const data = message.data as { 'twttr.embed'?: { method?: string; id?: string; params?: Array<{ height?: number }> } } | null;
			const embed = data?.['twttr.embed'];
			if (embed?.method !== 'twttr.private.resize') return;
			if (embed.id !== embedId) return;
			const nextHeight = embed.params?.[0]?.height;
			if (nextHeight) setTweetHeight(nextHeight);
		};
		window.addEventListener('message', adjustTweetHeight);
		return () => window.removeEventListener('message', adjustTweetHeight);
	}, [embedId, tweetExpanded]);

	const title = summary?.title ?? null;
	const description = summary?.description ?? null;
	const thumbnail = summary?.thumbnail ?? null;
	const icon = summary?.icon ?? null;
	const sitename = summary?.sitename ?? null;
	const sensitive = summary?.sensitive ?? false;
	const player = summary?.player ?? { url: null, width: null, height: null };

	const canExpandApNote = useMemo(() => {
		const apUrl = summary?.activityPub;
		if (!requestHost || noteCtx?.currentUser == null || apUrl == null) return false;
		try {
			return new URL(apUrl).host === requestHost;
		} catch {
			return false;
		}
	}, [noteCtx?.currentUser, requestHost, summary?.activityPub]);

	const handleExpandApNote = useCallback(async () => {
		const apUrl = summary?.activityPub;
		if (apNote == null) {
			if (apFetching || apUrl == null) return;
			setApFetching(true);
			let loadedNote: Misskey.entities.Note | null = null;
			if (noteCtx?.fetchApNote) {
				loadedNote = await noteCtx.fetchApNote(apUrl).catch(() => null);
			} else {
				const res = await pakkiApi<{ type?: string; object?: Misskey.entities.Note }>('ap/show', { uri: apUrl }).catch(() => null);
				if (res?.type === 'Note' && res.object) {
					loadedNote = res.object;
				}
			}
			setApFetching(false);
			if (!loadedNote) {
				await pakkiAlert({
					type: 'error',
					text: pakkiI18n.ts.somethingHappened,
				});
				return;
			}
			setApNote(loadedNote);
		}
		setApExpanded(true);
	}, [apFetching, apNote, noteCtx, summary?.activityPub]);

	const handleOpenPlayerWindow = useCallback(() => {
		if (!summary) return;
		if (noteCtx?.openUrlPreviewPlayerModal) {
			noteCtx.openUrlPreviewPlayerModal(summary);
			return;
		}
		if (!summary.player.url) return;
		const playerSrc = resolveSafePlayerSrc(summary.player.url, {
			parentHost: localHost,
			autoplay: noteCtx?.autoplayEmbededPlayerOfUrlPreview,
		});
		if (!playerSrc) return;
		const allowValue = summary.player.allow == null
			? 'autoplay;encrypted-media;fullscreen'
			: summary.player.allow.filter((x) => ALLOWED_PLAYER_PERMISSIONS.has(x)).join(';');

		mountPakkiOverlay((dispose) => h(PakkiModalWindow, {
			width: 640,
			height: 402,
			withCloseButton: true,
			header: h(Fragment, null,
				h('i', { className: 'ti ti-brand-youtube', style: { marginRight: '0.5em' } }),
				h('span', null, summary.title ?? 'YouTube'),
			),
			onClose: dispose,
			onEsc: dispose,
			onClosed: dispose,
		},
		h('div', { className: styles.playerWindowBody },
			h('iframe', {
				sandbox: PAKKI_PLAYER_IFRAME_SANDBOX,
				src: playerSrc,
				allow: allowValue,
				allowFullScreen: true,
				className: styles.playerWindowIframe,
			}),
		),
		));
	}, [localHost, noteCtx, summary]);

	if (!requestUrl) {
		return null;
	}

	if (showActions && player.url && activePlayerUrl === player.url) {
		const paddingTop = player.width
			? `${((player.height || 0) / player.width) * 100}% 0 0`
			: `${player.height || 0}px 0 0`;
		const playerSrc = resolveSafePlayerSrc(player.url, {
			parentHost: localHost,
			autoplay: noteCtx?.autoplayEmbededPlayerOfUrlPreview,
		});
		const allowValue = player.allow == null
			? 'autoplay;encrypted-media;fullscreen'
			: player.allow.filter((x) => ALLOWED_PLAYER_PERMISSIONS.has(x)).join(';');

		return h(Fragment, null,
			h('div', { className: styles.player, style: { padding: paddingTop } },
				playerSrc
					? h('iframe', {
						sandbox: PAKKI_PLAYER_IFRAME_SANDBOX,
						scrolling: 'no',
						allow: allowValue,
						className: styles.playerIframe,
						src: playerSrc,
						style: { border: 0 },
					})
					: h('span', null, pakkiI18n.ts._pakki.invalidUrl),
			),
			h('div', { className: styles.action },
				h(PakkiButton, {
					small: true,
					inline: true,
					onClick: (ev) => {
						ev.stopPropagation();
						setActivePlayerUrl(null);
					},
				}, h('i', { className: 'ti ti-x' }), ' ', pakkiI18n.ts.disablePlayer),
			),
		);
	}

	if (showActions && tweetId && tweetExpanded) {
		return h(Fragment, null,
			h('div', null,
				h('iframe', {
					allow: 'fullscreen;web-share',
					sandbox: 'allow-popups allow-popups-to-escape-sandbox allow-scripts allow-same-origin',
					scrolling: 'no',
					style: { position: 'relative', width: '100%', height: `${tweetHeight}px`, border: 0 },
					src: `https://platform.twitter.com/embed/index.html?embedId=${embedId}&hideCard=false&hideThread=false&lang=en&theme=${darkMode ? 'dark' : 'light'}&id=${tweetId}`,
				}),
			),
			h('div', { className: styles.action },
				h(PakkiButton, {
					small: true,
					inline: true,
					onClick: (ev) => {
						ev.stopPropagation();
						setTweetExpanded(false);
					},
				}, h('i', { className: 'ti ti-x' }), ' ', pakkiI18n.ts.close),
			),
		);
	}

	const effectiveRenderNoteSimple = renderNoteSimple ?? getPakkiNoteSimpleRenderer();
	if (apNote && apExpanded && effectiveRenderNoteSimple) {
		return h(Fragment, null,
			effectiveRenderNoteSimple({ note: apNote, className: styles.linkNote }),
			h('div', { className: styles.action },
				h(PakkiButton, {
					small: true,
					inline: true,
					onClick: (ev) => {
						ev.stopPropagation();
						setApExpanded(false);
					},
				}, h('i', { className: 'ti ti-x' }), ' ', pakkiI18n.ts.close),
			),
		);
	}

	const dataSaverThumbnail = noteCtx?.dataSaverUrlPreviewThumbnail ?? false;
	const href = self ? maybeRelativeUrl : url;
	const external = self ? null : resolveExternalLink(url, localUrl);
	const siteLabel = external ? (sitename?.toLowerCase() === external.host ? null : sitename) : sitename ?? requestHost;

	return h('div', { className: styles.root },
		h('a', {
			className: cx(styles.link, compact && styles.compact),
			href,
			rel: 'nofollow noopener',
			target: self ? undefined : '_blank',
			title: url,
			onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => {
				if (external) handleExternalLinkClick(ev);
				ev.stopPropagation();
				if (self && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey && ev.button === 0) {
					ev.preventDefault();
					if (noteCtx?.onNavigate) {
						noteCtx.onNavigate(maybeRelativeUrl);
					} else if (bridge) {
						bridge.actions.navigate(maybeRelativeUrl);
					}
				}
			},
		},
		thumbnail && !sensitive && h('div', {
			className: styles.thumbnail,
			style: dataSaverThumbnail ? undefined : { backgroundImage: `url('${thumbnail}')` },
		}),
		h('article', { className: styles.body },
			h('header', { className: styles.header },
				unknownUrl
					? h('h1', { className: styles.title }, url)
					: fetching
						? h('h1', { className: styles.title }, h(PakkiEllipsis))
						: h('h1', { className: styles.title, title: title ?? undefined }, title),
			),
			unknownUrl
				? h('p', { className: styles.text }, pakkiI18n.ts.failedToPreviewUrl)
				: fetching
					? h('p', { className: styles.text }, h(PakkiEllipsis))
					: description
						? h('p', { className: styles.text, title: description }, description.length > 85 ? `${description.slice(0, 85)}…` : description)
						: null,
			h('footer', { className: cx(styles.footer, external && styles.externalFooter) },
				icon && h('img', { className: styles.siteIcon, src: icon, alt: '', loading: 'lazy', decoding: 'async' }),
				external && h('span', { className: styles.domain, title: external.host },
					h('bdi', { className: '_pakkiExternalLink', dir: 'ltr' }, external.host),
					h('i', { className: 'ti ti-external-link', 'aria-hidden': true }),
				),
				siteLabel && h('p', { className: styles.siteName, title: siteLabel },
					fetching ? h(PakkiEllipsis) : siteLabel,
				),
			),
		),
		),
		showActions && [
			tweetId && h('div', { key: 'tweet', className: styles.action },
				h(PakkiButton, {
					small: true,
					inline: true,
					onClick: (ev) => {
						ev.stopPropagation();
						setTweetExpanded(true);
					},
				}, h('i', { className: 'ti ti-brand-x' }), ' ', pakkiI18n.ts.expandTweet),
			),
			player.url
				? h('div', { key: 'player', className: styles.action },
					h(PakkiButton, {
						small: true,
						inline: true,
						onClick: (ev) => {
							ev.stopPropagation();
							setActivePlayerUrl(player.url);
						},
					}, h('i', { className: 'ti ti-player-play' }), ' ', pakkiI18n.ts.enablePlayer),
					!isMobile && summary && h(PakkiButton, {
						small: true,
						inline: true,
						onClick: (ev) => {
							ev.stopPropagation();
							handleOpenPlayerWindow();
						},
					}, h('i', { className: 'ti ti-picture-in-picture' }), ' ', pakkiI18n.ts.openInWindow),
				)
				: !apExpanded && canExpandApNote
					? h('div', { key: 'ap', className: styles.action },
						h(PakkiButton, {
							small: true,
							inline: true,
							wait: apFetching,
							onClick: (ev) => {
								ev.stopPropagation();
								void handleExpandApNote();
							},
						}, h('i', { className: 'ti ti-world-x' }), ' ', pakkiI18n.ts.expandTweet),
					)
					: null,
		],
	);
}
