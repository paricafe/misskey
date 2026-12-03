/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo } from 'react';
import { cx, Fragment, h } from './h.js';
import { isRouteActive, shouldHideMobileFab } from './layout-rules.js';
import shellStyles from './pakki-shell.module.scss';
import styles from './pakki-mobile.module.scss';
import type { PakkiBridgeActions, PakkiSnapshot } from './types.js';
import { i18n } from '@/i18n.js';

type PakkiMobileNavProps = {
	snapshot: PakkiSnapshot;
	actions: PakkiBridgeActions;
	onScrollToTop: () => void;
};

export const PakkiMobileNav = memo<PakkiMobileNavProps>(({
	snapshot,
	actions,
	onScrollToTop,
}) => {
	const thirdRoute = snapshot.user ? '/my/notifications' : '/announcements';
	const thirdIcon = snapshot.user ? 'ti ti-bell' : 'ti ti-speakerphone';
	const thirdLabel = snapshot.user ? i18n.ts.notifications : i18n.ts.announcements;
	const thirdUnreadCount = snapshot.user?.unreadNotificationsCount ?? 0;
	const thirdBadge = thirdUnreadCount > 0 ? (thirdUnreadCount > 99 ? '99+' : String(thirdUnreadCount)) : '';
	const thirdDot = Boolean(snapshot.user?.hasUnreadNotification && !thirdBadge);
	const showFab = Boolean(snapshot.user && !shouldHideMobileFab(snapshot.fullPath));

	const fourthRoute = snapshot.user?.chatAvailable ? '/chat' : '/search';
	const fourthIcon = snapshot.user?.chatAvailable ? 'ti ti-messages' : 'ti ti-search';
	const fourthLabel = snapshot.user?.chatAvailable ? i18n.ts.directMessage_short : i18n.ts.search;
	const fourthDot = Boolean(snapshot.user?.chatAvailable && snapshot.user.hasUnreadChatMessages);

	return h(Fragment, null,
		showFab && h('button', {
			type: 'button',
			className: styles.mobileFab,
			'aria-label': i18n.ts.note,
			'data-testid': 'open-post-form',
			onClick: () => void actions.openCompose(),
		}, h('i', { className: 'ti ti-feather' })),

		h('nav', {
			className: styles.mobileBottomBar,
			'data-pakki-mobile-dock': 'true',
			'aria-label': i18n.ts.menu,
		},
		h('button', {
			type: 'button',
			className: cx(styles.mobileBottomBtn, isRouteActive(snapshot.fullPath, '/', true) && styles.mobileBottomBtnActive),
			'aria-label': i18n.ts.timeline,
			onClick: () => {
				if (isRouteActive(snapshot.fullPath, '/', true)) onScrollToTop();
				else actions.navigate('/');
			},
		}, h('i', { className: 'ti ti-home' })),
		h('button', {
			type: 'button',
			className: cx(styles.mobileBottomBtn, isRouteActive(snapshot.fullPath, '/explore') && styles.mobileBottomBtnActive),
			'aria-label': i18n.ts.explore,
			onClick: () => actions.navigate('/explore'),
		}, h('i', { className: 'ti ti-hash' })),
		h('button', {
			type: 'button',
			className: cx(styles.mobileBottomBtn, isRouteActive(snapshot.fullPath, thirdRoute) && styles.mobileBottomBtnActive),
			'aria-label': thirdLabel,
			onClick: () => actions.navigate(thirdRoute),
		},
		h('span', { className: shellStyles.navIconWrap },
			h('i', { className: thirdIcon }),
			thirdBadge
				? h('span', { className: shellStyles.navBadge }, thirdBadge)
				: thirdDot && h('span', { className: shellStyles.navDot }),
		),
		),
		h('button', {
			type: 'button',
			className: cx(styles.mobileBottomBtn, isRouteActive(snapshot.fullPath, fourthRoute) && styles.mobileBottomBtnActive),
			'aria-label': fourthLabel,
			onClick: () => actions.navigate(fourthRoute),
		},
		h('span', { className: shellStyles.navIconWrap },
			h('i', { className: fourthIcon }),
			fourthDot && h('span', { className: shellStyles.navDot }),
		),
		),
		),
	);
});
