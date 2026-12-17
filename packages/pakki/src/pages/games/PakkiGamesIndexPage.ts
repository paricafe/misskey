/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useMemo } from 'react';
import { useOptionalPakkiBridge } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { cx, h } from '../../shell/h.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import styles from './pakki-games.module.scss';
import type { MouseEvent as ReactMouseEvent } from 'react';

export function PakkiGamesIndexPage() {
	const bridge = useOptionalPakkiBridge();

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts._pakki.games,
		icon: 'ti ti-device-gamepad',
	}), []);
	usePakkiPageMetadata(metadata);

	const items = useMemo(() => [{
		to: '/pari-dash',
		title: pakkiI18n.ts._pariDash.title,
		icon: 'ti ti-sparkles',
	}, {
		to: '/bubble-game',
		title: pakkiI18n.ts.bubbleGame,
		icon: 'ti ti-circles',
	}, {
		to: '/reversi',
		title: pakkiI18n.ts._reversi.reversi,
		icon: 'ti ti-grid-dots',
	}, {
		to: '/clicker',
		title: pakkiI18n.ts._widgets.clicker,
		icon: 'ti ti-cookie',
	}], []);

	const handleClick = (ev: ReactMouseEvent<HTMLAnchorElement>, to: string) => {
		if (!bridge || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
		ev.preventDefault();
		bridge.actions.navigate(to);
	};

	return h(PakkiPageWithHeader, { metadata },
		h('div', { className: styles.spacer, 'data-pakki-page': 'games' },
			h('div', { className: styles.hubGrid },
				items.map((item) => h('a', {
					key: item.to,
					href: item.to,
					className: cx('_panel', styles.hubCard),
					onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => handleClick(ev, item.to),
				},
				h('span', { className: styles.hubIcon },
					h('i', { className: item.icon, 'aria-hidden': true }),
				),
				h('span', null, item.title),
				)),
			),
		),
	);
}
