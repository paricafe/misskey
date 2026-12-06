/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useState } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import type * as Misskey from 'misskey-js';
import { useOptionalPakkiBridge } from '../../core/host-context.js';
import { PakkiImgWithBlurhash } from '../../note/PakkiBlurhash.js';
import { usePakkiNoteContext } from '../../note/note-context.js';
import { cx, h } from '../../shell/h.js';
import { PakkiAvatar } from '../../ui/PakkiAvatar.js';
import styles from './pakki-gallery.module.scss';

export type PakkiGalleryPostCardProps = {
	post: Misskey.entities.GalleryPost;
	className?: string;
};

export function PakkiGalleryPostCard({ post, className }: PakkiGalleryPostCardProps) {
	const bridge = useOptionalPakkiBridge();
	const noteCtx = usePakkiNoteContext();
	const [hover, setHover] = useState(false);

	const nsfw = noteCtx?.nsfw ?? 'respect';
	const safe = nsfw === 'ignore' || (nsfw === 'respect' && !post.isSensitive);
	const show = safe || hover;
	const firstFile = post.files?.[0];
	const to = `/gallery/${post.id}`;

	const handleClick = (ev: ReactMouseEvent<HTMLAnchorElement>) => {
		if (!bridge || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
		ev.preventDefault();
		bridge.actions.navigate(to);
	};

	return h('div', {
		className: cx('_panel', styles.card, className),
		onPointerEnter: () => setHover(true),
		onPointerLeave: () => setHover(false),
	},
	h('a', {
		href: to,
		tabIndex: -1,
		'aria-label': post.title,
		className: styles.cardLinkOverlay,
		onClick: handleClick,
	}),
	h('div', { className: styles.cardThumbnail },
		h(PakkiImgWithBlurhash, {
			className: styles.cardImg,
			src: firstFile?.thumbnailUrl ?? firstFile?.url ?? null,
			hash: firstFile?.blurhash ?? null,
			cover: true,
			forceBlurhash: !show,
		}),
	),
	h('article', { className: styles.cardArticle },
		h('header', { className: styles.cardHeader },
			post.user && h('div', { className: styles.cardAvatarWrap },
				h(PakkiAvatar, { user: post.user, className: styles.cardAvatar, link: true, preview: true }),
			),
		),
		h('footer', { className: styles.cardFooter },
			h('span', { className: styles.cardTitle }, post.title),
		),
	),
	);
}
