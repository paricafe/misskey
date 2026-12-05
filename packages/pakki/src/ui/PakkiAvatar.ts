/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useMemo } from 'react';
import type { CSSProperties, MouseEvent } from 'react';
import { extractAvgColorFromBlurhash } from '@@/js/extract-avg-color-from-blurhash.js';
import { cx, h } from '../shell/h.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../core/host-context.js';
import { shouldAnimatePakki } from '../core/pakki-motion.js';
import { PakkiUserOnlineIndicator } from './PakkiUserOnlineIndicator.js';
import styles from './pakki-ui-layout.module.scss';

export type PakkiAvatarUser = {
	id?: string;
	username: string;
	name?: string | null;
	host?: string | null;
	avatarUrl?: string | null;
	avatarBlurhash?: string | null;
	isCat?: boolean | null;
	onlineStatus?: 'online' | 'active' | 'offline' | 'unknown' | string | null;
};

export type PakkiAvatarProps = {
	user: PakkiAvatarUser;
	target?: string | null;
	link?: boolean;
	preview?: boolean;
	indicator?: boolean;
	forceShowDecoration?: boolean;
	staticImageUrl?: string | null;
	className?: string;
	style?: CSSProperties;
	onClick?: (ev: MouseEvent<HTMLElement>) => void;
	onNavigate?: (path: string) => void;
	onPreviewEnter?: (userId: string, anchorEl: HTMLElement) => void;
	onPreviewLeave?: () => void;
	dataPakkiThreadAvatar?: string;
};

export function formatPakkiAcct(user: Pick<PakkiAvatarUser, 'username' | 'host'>): string {
	return user.host ? `@${user.username}@${user.host}` : `@${user.username}`;
}

export function getPakkiUserPagePath(user: Pick<PakkiAvatarUser, 'username' | 'host'>): string {
	return `/${formatPakkiAcct(user)}`;
}

export function PakkiAvatar({
	user,
	target = null,
	link = false,
	preview = false,
	indicator = false,
	staticImageUrl,
	className,
	style,
	onClick,
	onNavigate,
	onPreviewEnter,
	onPreviewLeave,
	dataPakkiThreadAvatar,
}: PakkiAvatarProps) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const animated = snapshot ? snapshot.animation : shouldAnimatePakki();

	const avgColor = useMemo(() => {
		if (!user.avatarBlurhash) return undefined;
		try {
			return extractAvgColorFromBlurhash(user.avatarBlurhash) ?? undefined;
		} catch {
			return undefined;
		}
	}, [user.avatarBlurhash]);

	const src = staticImageUrl ?? user.avatarUrl ?? undefined;
	const userPath = getPakkiUserPagePath(user);
	const acctTitle = formatPakkiAcct(user);

	const handleSpanClick = useCallback((ev: MouseEvent<HTMLElement>) => {
		ev.stopPropagation();
		onClick?.(ev);
	}, [onClick]);

	const handleLinkClick = useCallback((ev: MouseEvent<HTMLAnchorElement>) => {
		if (!link) return;
		if (!target && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey && ev.button === 0) {
			ev.preventDefault();
			if (onNavigate) {
				onNavigate(userPath);
			} else if (bridge) {
				bridge.actions.navigate(userPath);
			}
		}
	}, [bridge, link, onNavigate, target, userPath]);

	const rootClass = cx(
		'_noSelect',
		styles.avatarRoot,
		animated && styles.avatarAnimation,
		user.isCat && styles.avatarCat,
		className,
	);

	const mergedStyle: CSSProperties = {
		color: avgColor,
		...style,
	};

	const innerChildren = [
		src && h('img', {
			key: 'img',
			className: styles.avatarInner,
			src,
			alt: '',
			decoding: 'async',
			draggable: false,
		}),
		indicator && h(PakkiUserOnlineIndicator, {
			key: 'indicator',
			className: styles.avatarIndicator,
			onlineStatus: user.onlineStatus,
		}),
		user.isCat && h('div', {
			key: 'ears',
			className: styles.avatarEars,
		},
		h('div', { className: styles.avatarEarLeft }),
		h('div', { className: styles.avatarEarRight }),
		),
	];

	const previewHandlers = preview && user.id
		? {
			onMouseEnter: (ev: MouseEvent<HTMLElement>) => onPreviewEnter?.(user.id!, ev.currentTarget),
			onMouseLeave: () => onPreviewLeave?.(),
		}
		: {};

	if (link) {
		return h('a', {
			href: userPath,
			target: target ?? undefined,
			rel: target ? 'noopener noreferrer' : undefined,
			className: rootClass,
			style: mergedStyle,
			title: acctTitle,
			'data-pakki-avatar-cat': user.isCat ? 'true' : undefined,
			'data-pakki-thread-avatar': dataPakkiThreadAvatar,
			onClick: handleLinkClick,
			...previewHandlers,
		}, innerChildren);
	}

	return h('span', {
		className: rootClass,
		style: mergedStyle,
		title: acctTitle,
		'data-pakki-avatar-cat': user.isCat ? 'true' : undefined,
		'data-pakki-thread-avatar': dataPakkiThreadAvatar,
		onClick: handleSpanClick,
		...previewHandlers,
	}, innerChildren);
}
