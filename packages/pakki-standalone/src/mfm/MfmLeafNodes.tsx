/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useState } from 'react';
import { host as localHost, url as localUrl } from '@@/js/config.js';
import { char2fluentEmojiFilePath, char2twemojiFilePath } from '@@/js/emoji-base.js';
import {
	getCustomEmojiImagePath,
	isCustomEmojiImagePath,
	isLocalCustomEmojiName,
	normalizeCustomEmojiName,
} from '@@/js/emoji-name.js';
import { colorizeEmoji, getEmojiName } from '@@/js/emojilist.js';
import { maybeMakeRelative, parseUrlForDisplay } from '@@/js/url.js';
import { i18n } from '@/core/i18n.js';
import { usePref } from '@/core/preferences.js';
import { navigateTo } from '@/core/router.js';
import { getAccount, getCustomEmoji, useSession } from '@/core/session.js';
import { toUnicodeHost } from '@/mfm/instance-info.js';
import styles from '@/mfm/mfm.module.scss';
import { getProxiedImageUrl, getStaticImageUrl } from '@/note/media-proxy.js';
import { cx } from '@/shell/h.js';
import { Icon } from '@/ui/index.js';

export function safeParseFloat(str: unknown): number | null {
	if (typeof str !== 'string' || str === '') return null;
	const num = Number.parseFloat(str);
	return Number.isNaN(num) ? null : num;
}

export function validTime(t: string | boolean | null | undefined): string | null {
	if (t == null || typeof t === 'boolean') return null;
	return /^-?[0-9.]+s$/.test(t) ? t : null;
}

export function validColor(c: unknown): string | null {
	if (typeof c !== 'string') return null;
	return /^[0-9a-f]{3,6}$/i.test(c) ? c : null;
}

export const MfmUrlNode = memo(({ url }: { url: string }) => {
	const maybeRel = maybeMakeRelative(url, localUrl);
	const self = maybeRel !== url && maybeRel !== '';
	let parsed: ReturnType<typeof parseUrlForDisplay> | null = null;
	try {
		parsed = parseUrlForDisplay(url);
	} catch {
		parsed = null;
	}
	if (!parsed) {
		return <a className={cx('_link', styles.urlLink)} href={url} rel="nofollow noopener" target="_blank" onClick={(ev) => ev.stopPropagation()}>{url}</a>;
	}
	return (
		<a
			className={cx('_link', styles.urlLink)}
			href={self ? maybeRel : url}
			rel="nofollow noopener"
			target={self ? undefined : '_blank'}
			onClick={(ev) => {
				ev.stopPropagation();
				if (self && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
					ev.preventDefault();
					navigateTo(maybeRel);
				}
			}}
		>
			{!self && (
				<>
					<span className={styles.urlSchema}>{parsed.schema}//</span>
					<span className={styles.urlHostname}>{parsed.hostname}</span>
					{parsed.port !== '' && <span>:{parsed.port}</span>}
				</>
			)}
			{parsed.pathname === '/' && self && <span className={styles.urlSelf}>{parsed.hostname}</span>}
			{parsed.pathname !== '' && (
				<span className={styles.urlPathname}>{self ? parsed.pathname.substring(1) : parsed.pathname}</span>
			)}
			<span className={styles.urlQuery}>{parsed.query}</span>
			<span className={styles.urlHash}>{parsed.hash}</span>
			{!self && <Icon name="external-link" className={styles.externalIcon} />}
		</a>
	);
});

export const MfmMentionInline = memo(({ username, host }: { username: string; host: string }) => {
	const me = getAccount();
	const disableAnimImg = usePref('disableShowingAnimatedImages');
	const dataSaverAvatar = usePref('dataSaver').avatar;
	const canonical = host === localHost ? `@${username}` : `@${username}@${toUnicodeHost(host)}`;
	const to = `/${canonical}`;
	const isMe = me != null && `@${username}@${toUnicodeHost(host)}`.toLowerCase() === `@${me.username}@${toUnicodeHost(localHost)}`.toLowerCase();
	const rawAvatar = `/avatar/@${username}@${host}`;
	const avatarUrl = disableAnimImg || dataSaverAvatar ? getStaticImageUrl(rawAvatar) : rawAvatar;

	return (
		<a
			href={to}
			className={cx(styles.mentionLink, isMe && styles.mentionMe)}
			onClick={(ev) => {
				ev.stopPropagation();
				if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
					ev.preventDefault();
					navigateTo(to);
				}
			}}
		>
			<img className={styles.mentionAvatar} src={avatarUrl} alt="" />
			<span>
				<span>@{username}</span>
				{host !== localHost && <span className={styles.mentionHost}>@{toUnicodeHost(host)}</span>}
			</span>
		</a>
	);
});

export const MfmEmojiNode = memo(({ emoji }: { emoji: string }) => {
	const emojiStyle = usePref('emojiStyle');
	if (emojiStyle === 'native') {
		return <span title={getEmojiName(emoji)}>{colorizeEmoji(emoji)}</span>;
	}
	const src = emojiStyle === 'twemoji' ? char2twemojiFilePath(emoji) : char2fluentEmojiFilePath(emoji);
	return <img className={styles.emojiImg} src={src} alt={emoji} title={getEmojiName(emoji)} decoding="async" />;
});

export const MfmCustomEmojiNode = memo(({
	name,
	host,
	url,
	normal,
	useOriginalSize,
}: {
	name: string;
	host?: string | null;
	url?: string;
	normal?: boolean;
	useOriginalSize?: boolean;
}) => {
	useSession();
	const disableAnimImg = usePref('disableShowingAnimatedImages');
	const normalized = normalizeCustomEmojiName(name);
	const isLocal = isLocalCustomEmojiName(normalized, host);
	const rawUrl = url ?? (isLocal ? getCustomEmoji(normalized)?.url ?? null : getCustomEmojiImagePath(normalized, host));
	const [errored, setErrored] = useState(rawUrl == null);

	useEffect(() => {
		setErrored(rawUrl == null);
	}, [rawUrl]);

	if (errored || rawUrl == null) {
		return <span>:{normalized}:</span>;
	}
	const proxied = isCustomEmojiImagePath(rawUrl) || (useOriginalSize && isLocal)
		? rawUrl
		: getProxiedImageUrl(rawUrl, useOriginalSize ? undefined : 'emoji', false, true);
	const finalUrl = disableAnimImg ? getStaticImageUrl(proxied) : proxied;

	return (
		<img
			className={cx(styles.customEmojiImg, normal && styles.customEmojiNormal)}
			src={finalUrl}
			alt={`:${normalized}:`}
			title={`:${normalized}:`}
			decoding="async"
			draggable={false}
			onError={() => setErrored(true)}
		/>
	);
});

export const MfmSearchBox = memo(({ query }: { query: string }) => {
	const [val, setVal] = useState(query);
	return (
		<div className={styles.searchRoot}>
			<input className={styles.searchInput} type="search" value={val} placeholder={query} onChange={(e) => setVal(e.target.value)} />
			<button
				type="button"
				className={styles.searchBtn}
				onClick={(ev) => {
					ev.stopPropagation();
					const sp = new URLSearchParams();
					sp.append('q', val);
					window.open(`https://www.google.com/search?${sp.toString()}`, '_blank', 'noopener');
				}}
			>
				<Icon name="search" /> {i18n.ts.searchByGoogle}
			</button>
		</div>
	);
});
