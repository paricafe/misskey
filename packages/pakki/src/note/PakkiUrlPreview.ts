/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { versatileLang } from '@@/js/intl-const.js';
import { maybeMakeRelative } from '@@/js/url.js';
import { pakkiApi } from '../core/api-client.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../core/host-context.js';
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

const urlPreviewCache = new Map<string, PakkiUrlPreviewSummary | null>();

export function clearPakkiUrlPreviewCacheForTest(): void {
	urlPreviewCache.clear();
}

export type PakkiUrlPreviewProps = {
	url: string;
	detail?: boolean;
	compact?: boolean;
	showActions?: boolean;
	initialSummary?: PakkiUrlPreviewSummary | null;
	renderNoteSimple?: PakkiNoteSimpleRenderer;
};

export function PakkiUrlPreview({
	url,
	detail = false,
	compact = false,
	showActions = true,
	initialSummary,
	renderNoteSimple,
}: PakkiUrlPreviewProps) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const noteCtx = usePakkiNoteContext();
	const mfmCtx = usePakkiMfmContext();

	const localUrl = resolveMfmLocalUrl(mfmCtx);
	const localHost = noteCtx?.localHost ?? resolveMfmLocalHost(mfmCtx);
	const maybeRelativeUrl = maybeMakeRelative(url, localUrl);
	const self = maybeRelativeUrl !== url && maybeRelativeUrl !== '';
	const isMobile = snapshot
		? snapshot.viewport === 'mobile'
		: (typeof window !== 'undefined' && window.innerWidth <= 500);
	const darkMode = snapshot?.darkMode ?? false;

	const { requestUrl, tweetId } = useMemo(() => {
		const baseHref = typeof window !== 'undefined' ? window.location.href : 'https://localhost/';
		const parsed = new URL(url, baseHref);
		if (!['http:', 'https:'].includes(parsed.protocol)) {
			throw new Error('invalid url');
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
	}, [url]);

	const cacheKey = `${requestUrl.href}|${noteCtx?.lang ?? versatileLang}`;
	const hasInitial = initialSummary !== undefined;
	const cachedHit = hasInitial ? initialSummary : urlPreviewCache.get(cacheKey);

	const [fetching, setFetching] = useState(() => !hasInitial && !urlPreviewCache.has(cacheKey));
	const [unknownUrl, setUnknownUrl] = useState(() => (
		hasInitial
			? (initialSummary == null || initialSummary.url == null)
			: urlPreviewCache.has(cacheKey) && (cachedHit == null || cachedHit.url == null)
	));
	const [summary, setSummary] = useState<PakkiUrlPreviewSummary | null>(() => cachedHit ?? null);
	const [playerEnabled, setPlayerEnabled] = useState(false);
	const [tweetExpanded, setTweetExpanded] = useState(() => Boolean(detail && (!cachedHit || !cachedHit.sensitive)));
	const tweetExpandedByUserRef = useRef(false);
	const [tweetHeight, setTweetHeight] = useState(150);
	const [apExpanded, setApExpanded] = useState(false);
	const [apNote, setApNote] = useState<Misskey.entities.Note | null>(null);
	const [apFetching, setApFetching] = useState(false);
	const embedId = useId().replace(/\W+/g, '');

	useEffect(() => {
		if (initialSummary !== undefined) {
			setSummary(initialSummary);
			setFetching(false);
			setUnknownUrl(initialSummary == null || initialSummary.url == null);
			return;
		}

		let cancelled = false;
		const hit = urlPreviewCache.get(cacheKey);
		if (urlPreviewCache.has(cacheKey)) {
			setSummary(hit ?? null);
			setFetching(false);
			setUnknownUrl(hit == null || hit.url == null);
			return;
		}

		setFetching(true);
		setUnknownUrl(false);

		const loadPreview = async (): Promise<PakkiUrlPreviewSummary | null> => {
			if (noteCtx?.fetchUrlPreview) {
				return await noteCtx.fetchUrlPreview(requestUrl.href, noteCtx.lang ?? versatileLang);
			}
			if (typeof window === 'undefined' || typeof window.fetch !== 'function') {
				return null;
			}
			const res = await window.fetch(`/url?url=${encodeURIComponent(requestUrl.href)}&lang=${encodeURIComponent(noteCtx?.lang ?? versatileLang)}`);
			if (!res.ok) return null;
			return (await res.json()) as PakkiUrlPreviewSummary | null;
		};

		void loadPreview()
			.catch(() => null)
			.then((info) => {
				if (cancelled) return;
				urlPreviewCache.set(cacheKey, info);
				setFetching(false);
				if (!info || info.url == null) {
					setSummary(null);
					setUnknownUrl(true);
					if (detail && !tweetExpandedByUserRef.current) setTweetExpanded(true);
					return;
				}
				setSummary(info);
				setUnknownUrl(false);
				if (!info.sensitive) {
					if (detail && !tweetExpandedByUserRef.current) setTweetExpanded(true);
					if (showActions && noteCtx?.expandUrlPreviewAutomatically) {
						setPlayerEnabled(true);
					}
				}
			});

		return () => {
			cancelled = true;
		};
	}, [cacheKey, detail, initialSummary, noteCtx, requestUrl.href, showActions]);

	useEffect(() => {
		if (typeof window === 'undefined') return undefined;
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
	}, [embedId]);

	const title = summary?.title ?? null;
	const description = summary?.description ?? null;
	const thumbnail = summary?.thumbnail ?? null;
	const icon = summary?.icon ?? null;
	const sitename = summary?.sitename ?? null;
	const sensitive = summary?.sensitive ?? false;
	const player = summary?.player ?? { url: null, width: null, height: null };

	const canExpandApNote = useMemo(() => {
		const apUrl = summary?.activityPub;
		if (noteCtx?.currentUser == null || apUrl == null) return false;
		try {
			return new URL(apUrl).host === requestUrl.host;
		} catch {
			return false;
		}
	}, [noteCtx?.currentUser, requestUrl.host, summary?.activityPub]);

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
		const validPlayerUrl = summary.player.url.startsWith('http://') || summary.player.url.startsWith('https://');
		if (!validPlayerUrl) return;
		const playerSrc = transformPakkiPlayerUrl(summary.player.url, {
			parentHost: localHost,
			autoplay: noteCtx?.autoplayEmbededPlayerOfUrlPreview,
		});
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
				src: playerSrc,
				allow: allowValue,
				allowFullScreen: true,
				className: styles.playerWindowIframe,
			}),
		),
		));
	}, [localHost, noteCtx, summary]);

	const toggleTweetExpanded = useCallback((expanded: boolean) => {
		tweetExpandedByUserRef.current = true;
		setTweetExpanded(expanded);
	}, []);

	if (player.url && playerEnabled) {
		const paddingTop = player.width
			? `${((player.height || 0) / player.width) * 100}% 0 0`
			: `${player.height || 0}px 0 0`;
		const validPlayerUrl = player.url.startsWith('http://') || player.url.startsWith('https://');
		const allowValue = player.allow == null
			? 'autoplay;encrypted-media;fullscreen'
			: player.allow.filter((x) => ALLOWED_PLAYER_PERMISSIONS.has(x)).join(';');

		return h(Fragment, null,
			h('div', { className: styles.player, style: { padding: paddingTop } },
				validPlayerUrl
					? h('iframe', {
						sandbox: 'allow-popups allow-popups-to-escape-sandbox allow-scripts allow-storage-access-by-user-activation allow-same-origin',
						scrolling: 'no',
						allow: allowValue,
						className: styles.playerIframe,
						src: transformPakkiPlayerUrl(player.url, {
							parentHost: localHost,
							autoplay: noteCtx?.autoplayEmbededPlayerOfUrlPreview,
						}),
						style: { border: 0 },
					})
					: h('span', null, 'invalid url'),
			),
			h('div', { className: styles.action },
				h(PakkiButton, {
					small: true,
					inline: true,
					onClick: (ev) => {
						ev.stopPropagation();
						setPlayerEnabled(false);
					},
				}, h('i', { className: 'ti ti-x' }), ' ', pakkiI18n.ts.disablePlayer),
			),
		);
	}

	if (tweetId && tweetExpanded) {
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
						toggleTweetExpanded(false);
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

	return h('div', { className: styles.root },
		h('a', {
			className: cx(styles.link, compact && styles.compact),
			href,
			rel: 'nofollow noopener',
			target: self ? undefined : '_blank',
			title: url,
			onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => {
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
			h('footer', { className: styles.footer },
				icon && h('img', { className: styles.siteIcon, src: icon, alt: '' }),
				unknownUrl
					? h('p', { className: styles.siteName }, requestUrl.host)
					: fetching
						? h('p', { className: styles.siteName }, h(PakkiEllipsis))
						: h('p', { className: styles.siteName, title: sitename ?? requestUrl.host }, sitename ?? requestUrl.host),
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
						toggleTweetExpanded(true);
					},
				}, h('i', { className: 'ti ti-brand-x' }), ' ', pakkiI18n.ts.expandTweet),
			),
			!playerEnabled && player.url
				? h('div', { key: 'player', className: styles.action },
					h(PakkiButton, {
						small: true,
						inline: true,
						onClick: (ev) => {
							ev.stopPropagation();
							setPlayerEnabled(true);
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
