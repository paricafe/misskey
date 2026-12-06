/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { MouseEvent as ReactMouseEvent } from 'react';
import type * as Misskey from 'misskey-js';
import { useOptionalPakkiBridge } from '../../core/host-context.js';
import { PakkiUserName } from '../../note/PakkiUserName.js';
import { cx, h } from '../../shell/h.js';
import { PakkiAvatar } from '../../ui/PakkiAvatar.js';
import styles from './pakki-play.module.scss';

export type PakkiFlashPreviewCardProps = {
	flash: Misskey.entities.Flash;
	className?: string;
};

export function PakkiFlashPreviewCard({ flash, className }: PakkiFlashPreviewCardProps) {
	const bridge = useOptionalPakkiBridge();
	const to = `/play/${encodeURIComponent(flash.id)}`;

	const handleClick = (ev: ReactMouseEvent<HTMLAnchorElement>) => {
		if (!bridge || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
		ev.preventDefault();
		bridge.actions.navigate(to);
	};

	return h('div', { className: cx('_panel', styles.card, className) },
		h('a', {
			href: to,
			tabIndex: -1,
			'aria-label': flash.title,
			className: styles.cardLinkOverlay,
			onClick: handleClick,
		}),
		h('div', { className: styles.cardHeader },
			h('span', { className: styles.cardIconBadge },
				h('i', { className: 'ti ti-player-play', 'aria-hidden': true }),
			),
			h('span', { className: styles.cardTitle }, flash.title),
		),
		flash.summary && h('div', { className: styles.cardSummary }, flash.summary),
		h('footer', { className: styles.cardFooter },
			h(PakkiAvatar, {
				user: flash.user,
				className: styles.cardAvatar,
				link: true,
				preview: true,
			}),
			h('span', { className: styles.cardUserName },
				h(PakkiUserName, { user: flash.user }),
			),
			flash.likedCount > 0 && h('span', { className: styles.cardLikes },
				h('i', { className: 'ti ti-heart', 'aria-hidden': true }),
				flash.likedCount,
			),
		),
	);
}
