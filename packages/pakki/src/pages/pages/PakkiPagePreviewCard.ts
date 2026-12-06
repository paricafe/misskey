/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { MouseEvent as ReactMouseEvent } from 'react';
import type * as Misskey from 'misskey-js';
import { useOptionalPakkiBridge } from '../../core/host-context.js';
import { PakkiImgWithBlurhash } from '../../note/PakkiBlurhash.js';
import { PakkiUserName } from '../../note/PakkiUserName.js';
import { cx, h } from '../../shell/h.js';
import { PakkiAvatar } from '../../ui/PakkiAvatar.js';
import styles from './pakki-pages.module.scss';

export type PakkiPagePreviewCardProps = {
	page: Misskey.entities.Page;
	className?: string;
};

export function PakkiPagePreviewCard({ page, className }: PakkiPagePreviewCardProps) {
	const bridge = useOptionalPakkiBridge();
	const to = `/@${encodeURIComponent(page.user.username)}/pages/${encodeURIComponent(page.name)}`;
	const titleText = page.title || page.name;
	const imageUrl = page.eyeCatchingImage?.thumbnailUrl ?? page.eyeCatchingImage?.url ?? null;

	const handleClick = (ev: ReactMouseEvent<HTMLAnchorElement>) => {
		if (!bridge || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
		ev.preventDefault();
		bridge.actions.navigate(to);
	};

	return h('div', { className: cx('_panel', styles.card, className) },
		h('a', {
			href: to,
			tabIndex: -1,
			'aria-label': titleText,
			className: styles.cardLinkOverlay,
			onClick: handleClick,
		}),
		h('div', { className: styles.cardThumbnail },
			imageUrl
				? h(PakkiImgWithBlurhash, {
					className: styles.cardThumbnailImg,
					src: imageUrl,
					hash: page.eyeCatchingImage?.blurhash ?? null,
					cover: true,
				})
				: h('div', { className: styles.cardThumbnailFallback },
					h('i', { className: 'ti ti-file-text', 'aria-hidden': true }),
				),
		),
		h('article', { className: styles.cardBody },
			h('header', { className: styles.cardHeader },
				h('span', { className: styles.cardTitle }, titleText),
			),
			page.summary && h('div', { className: styles.cardSummary }, page.summary),
			h('footer', { className: styles.cardFooter },
				h(PakkiAvatar, {
					user: page.user,
					className: styles.cardAvatar,
					link: true,
					preview: true,
				}),
				h('span', { className: styles.cardUserName },
					h(PakkiUserName, { user: page.user }),
				),
				page.likedCount > 0 && h('span', { className: styles.cardLikes },
					h('i', { className: 'ti ti-heart', 'aria-hidden': true }),
					page.likedCount,
				),
			),
		),
	);
}
