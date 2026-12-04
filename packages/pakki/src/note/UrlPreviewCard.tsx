/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useMemo, useState } from 'react';
import { hostname, url as localUrl } from '@@/js/config.js';
import { versatileLang } from '@@/js/intl-const.js';
import { maybeMakeRelative } from '@@/js/url.js';
import { i18n } from '@/core/i18n.js';
import { pk } from '@/core/pakki-copy.js';
import { usePref } from '@/core/preferences.js';
import { navigateTo } from '@/core/router.js';
import styles from '@/note/url-preview.module.scss';
import { cx } from '@/shell/h.js';
import { Icon } from '@/ui/index.js';

type SummalyInfo = {
	title?: string | null;
	description?: string | null;
	thumbnail?: string | null;
	icon?: string | null;
	sitename?: string | null;
	sensitive?: boolean | null;
	url?: string | null;
	player?: {
		url?: string | null;
		width?: number | null;
		height?: number | null;
		allow?: string[] | null;
	};
};

const summalyCache = new Map<string, SummalyInfo | null>();

export function transformEmbedPlayerUrl(rawUrl: string, autoplay: boolean): string | null {
	try {
		const urlObj = new URL(rawUrl);
		if (!['https:', 'http:'].includes(urlObj.protocol)) return null;
		const urlParams = new URLSearchParams(urlObj.search);
		if (urlObj.hostname === 'player.twitch.tv' || urlObj.hostname === 'clips.twitch.tv') {
			urlParams.set('parent', hostname);
			urlParams.set('allowfullscreen', '');
			urlParams.set('autoplay', autoplay ? 'true' : 'false');
		} else {
			urlParams.set('autoplay', autoplay ? '1' : '0');
			urlParams.set('auto_play', autoplay ? '1' : 'false');
		}
		urlObj.search = urlParams.toString();
		return urlObj.toString();
	} catch {
		return null;
	}
}

export const UrlPreviewCard = memo(({
	url,
	compact = true,
	showActions = true,
	className,
}: {
	url: string;
	compact?: boolean;
	showActions?: boolean;
	className?: string;
}) => {
	const dataSaverPreviewThumb = usePref('dataSaver').urlPreviewThumbnail;
	const autoExpandPlayer = usePref('expandUrlPreviewAutomatically');
	const autoplayEmbedPlayer = usePref('autoplayEmbededPlayerOfUrlPreview');
	const maybeRel = useMemo(() => maybeMakeRelative(url, localUrl), [url]);
	const isSelf = maybeRel !== url && maybeRel !== '';

	const requestUrl = useMemo(() => {
		try {
			const parsed = new URL(url, window.location.href);
			if (!['http:', 'https:'].includes(parsed.protocol)) return null;
			if (parsed.hostname === 'music.youtube.com' && /^\/(?:watch|channel)/.test(parsed.pathname)) {
				parsed.hostname = 'www.youtube.com';
			}
			parsed.hash = '';
			return parsed;
		} catch {
			return null;
		}
	}, [url]);

	const [info, setInfo] = useState<SummalyInfo | null | undefined>(() => (
		requestUrl ? summalyCache.get(requestUrl.href) : null
	));
	const [playerEnabled, setPlayerEnabled] = useState(false);

	useEffect(() => {
		if (!requestUrl) {
			setInfo(null);
			return;
		}
		if (summalyCache.has(requestUrl.href)) {
			const cached = summalyCache.get(requestUrl.href) ?? null;
			setInfo(cached);
			if (cached && !cached.sensitive && showActions && autoExpandPlayer && cached.player?.url) {
				setPlayerEnabled(true);
			}
			return;
		}
		let cancelled = false;
		setInfo(undefined);
		void window.fetch(`/url?url=${encodeURIComponent(requestUrl.href)}&lang=${versatileLang}`)
			.then((res) => (res.ok ? res.json() : null))
			.catch(() => null)
			.then((data: SummalyInfo | null) => {
				const resolved = data && data.url ? data : null;
				summalyCache.set(requestUrl.href, resolved);
				if (cancelled) return;
				setInfo(resolved);
				if (resolved && !resolved.sensitive && showActions && autoExpandPlayer && resolved.player?.url) {
					setPlayerEnabled(true);
				}
			});
		return () => {
			cancelled = true;
		};
	}, [autoExpandPlayer, requestUrl, showActions]);

	if (!requestUrl) return null;

	const fetching = info === undefined;
	const unknownUrl = info === null;
	const player = info?.player;
	const titleText = info?.title ?? null;
	const descText = info?.description ?? null;
	const thumbUrl = info?.thumbnail ?? null;
	const iconUrl = info?.icon ?? null;
	const siteName = info?.sitename ?? null;
	const sensitive = Boolean(info?.sensitive);

	if (player?.url && playerEnabled) {
		const embedSrc = transformEmbedPlayerUrl(player.url, autoplayEmbedPlayer);
		const allowList = ['autoplay', 'clipboard-write', 'fullscreen', 'encrypted-media', 'picture-in-picture', 'web-share'];
		const allow = player.allow == null
			? 'autoplay;encrypted-media;fullscreen'
			: player.allow.filter((x) => allowList.includes(x)).join(';');
		const padStyle = player.width
			? { padding: `${((player.height ?? 0) / player.width) * 100}% 0 0` }
			: { padding: `${player.height ?? 0}px 0 0` };
		return (
			<div className={className} onClick={(ev) => ev.stopPropagation()}>
				<div className={styles.player} style={padStyle}>
					{embedSrc ? (
						<iframe
							sandbox="allow-popups allow-popups-to-escape-sandbox allow-scripts allow-storage-access-by-user-activation allow-same-origin"
							scrolling="no"
							allow={allow}
							className={styles.playerIframe}
							src={embedSrc}
						/>
					) : (
						<span>{pk('无效的链接', 'Invalid URL', '無効なURL')}</span>
					)}
				</div>
				<div className={styles.action}>
					<button type="button" className={styles.actionBtn} onClick={() => setPlayerEnabled(false)}>
						<Icon name="x" /> {i18n.ts.disablePlayer}
					</button>
				</div>
			</div>
		);
	}

	return (
		<div className={className} onClick={(ev) => ev.stopPropagation()}>
			<a
				className={cx(styles.link, compact && styles.compact)}
				href={isSelf ? maybeRel : url}
				rel="nofollow noopener"
				target={isSelf ? undefined : '_blank'}
				title={url}
				onClick={(ev) => {
					if (isSelf && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
						ev.preventDefault();
						navigateTo(maybeRel);
					}
				}}
			>
				{thumbUrl && !sensitive && (
					<div
						className={styles.thumbnail}
						style={dataSaverPreviewThumb ? undefined : { backgroundImage: `url('${thumbUrl}')` }}
					/>
				)}
				<article className={styles.body}>
					<header className={styles.header}>
						<h1 className={styles.title} title={titleText ?? undefined}>
							{unknownUrl ? url : fetching ? '…' : titleText}
						</h1>
					</header>
					{unknownUrl ? (
						<p className={styles.text}>{i18n.ts.failedToPreviewUrl}</p>
					) : fetching ? (
						<p className={styles.text}>…</p>
					) : descText ? (
						<p className={styles.text} title={descText}>
							{descText.length > 85 ? `${descText.slice(0, 85)}…` : descText}
						</p>
					) : null}
					<footer className={styles.footer}>
						{iconUrl && <img className={styles.siteIcon} src={iconUrl} alt="" />}
						<p className={styles.siteName} title={siteName ?? requestUrl.host}>
							{unknownUrl ? requestUrl.host : fetching ? '…' : (siteName ?? requestUrl.host)}
						</p>
					</footer>
				</article>
			</a>
			{showActions && !playerEnabled && player?.url && (
				<div className={styles.action}>
					<button type="button" className={styles.actionBtn} onClick={() => setPlayerEnabled(true)}>
						<Icon name="player-play" /> {i18n.ts.enablePlayer}
					</button>
				</div>
			)}
		</div>
	);
});
