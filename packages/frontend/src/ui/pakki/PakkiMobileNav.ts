/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useRef } from 'react';
import { cx, Fragment, h } from './h.js';
import { isRouteActive, runPakkiNavAction, shouldHideMobileFab } from './layout-rules.js';
import { groupSecondaryNavItems } from './nav-model.js';
import { PakkiUiSwitcher } from './PakkiUiSwitcher.js';
import shellStyles from './pakki-shell.module.scss';
import styles from './pakki-mobile.module.scss';
import type { PakkiBridgeActions, PakkiNavItem, PakkiOverlayState, PakkiSnapshot } from './types.js';
import { i18n } from '@/i18n.js';

type PakkiMobileNavProps = {
	snapshot: PakkiSnapshot;
	actions: PakkiBridgeActions;
	overlay: PakkiOverlayState;
	onSetOverlay: (next: PakkiOverlayState) => void;
	onScrollToTop: () => void;
};

export const PakkiMobileNav = memo<PakkiMobileNavProps>(({
	snapshot,
	actions,
	overlay,
	onSetOverlay,
	onScrollToTop,
}) => {
	const drawerOpen = overlay.kind === 'mobileDrawer';
	const menuButtonRef = useRef<HTMLButtonElement | null>(null);
	const closeDrawer = useCallback(() => onSetOverlay({ kind: 'none' }), [onSetOverlay]);

	const navigateFromDrawer = useCallback((item: PakkiNavItem, anchorEl: HTMLElement | null) => {
		closeDrawer();
		if (item.to) {
			actions.navigate(item.to);
			return;
		}
		if (item.actionId) {
			runPakkiNavAction(item.actionId, actions, anchorEl);
		}
	}, [actions, closeDrawer]);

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
		h('button', {
			ref: menuButtonRef,
			type: 'button',
			className: cx(styles.mobileBottomBtn, drawerOpen && styles.mobileBottomBtnActive),
			'aria-label': i18n.ts.menu,
			'aria-expanded': drawerOpen,
			onClick: () => onSetOverlay(drawerOpen ? { kind: 'none' } : { kind: 'mobileDrawer' }),
		},
		h('span', { className: shellStyles.navIconWrap },
			h('i', { className: 'ti ti-menu-2' }),
			snapshot.hasSecondaryUnread && h('span', { className: shellStyles.navDot }),
		),
		),
		),

		drawerOpen && h(Fragment, null,
			h('div', {
				className: styles.drawerBackdrop,
				onClick: closeDrawer,
			}),
			h('aside', {
				className: styles.drawerPanel,
				role: 'dialog',
				'aria-modal': true,
				'aria-label': i18n.ts.menu,
			},
			snapshot.user
				? h(Fragment, null,
					h('button', {
						type: 'button',
						className: shellStyles.accountPill,
						onClick: () => {
							closeDrawer();
							void actions.openAccountMenu(null);
						},
					},
					h('img', {
						src: snapshot.user.avatarUrl,
						alt: snapshot.user.name ?? snapshot.user.username,
						className: shellStyles.accountAvatar,
					}),
					h('div', { className: shellStyles.accountMeta },
						h('span', { className: shellStyles.accountName }, snapshot.user.name && snapshot.user.name !== '' ? snapshot.user.name : snapshot.user.username),
						h('span', { className: shellStyles.accountHandle }, `@${snapshot.user.username}`),
					),
					),
					h('div', { className: styles.drawerStats },
						h('span', null,
							h('span', { className: styles.drawerStatNum }, String(snapshot.user.followingCount)),
							h('span', { className: styles.drawerStatLabel }, i18n.ts.followingCount),
						),
						h('span', null,
							h('span', { className: styles.drawerStatNum }, String(snapshot.user.followersCount)),
							h('span', { className: styles.drawerStatLabel }, i18n.ts.followersCount),
						),
					),
				)
				: h('div', { className: shellStyles.visitorAuthActions, style: { marginBottom: '12px' } },
					h('button', {
						type: 'button',
						className: shellStyles.visitorBtnPrimary,
						onClick: () => {
							closeDrawer();
							void actions.openSignin();
						},
					}, i18n.ts.login),
					snapshot.allowSignup && h('button', {
						type: 'button',
						className: shellStyles.visitorBtnGhost,
						onClick: () => {
							closeDrawer();
							void actions.openSignup();
						},
					}, i18n.ts.signup),
				),

			h('div', { className: shellStyles.popoverSection },
				snapshot.navPrimary.map((item) => h('button', {
					key: item.id,
					type: 'button',
					className: shellStyles.popoverItem,
					onClick: () => navigateFromDrawer(item, menuButtonRef.current),
				},
				h('i', { className: item.icon }),
				h('span', null, item.label),
				item.badge && h('span', { className: shellStyles.navBadge, style: { position: 'static', marginLeft: 'auto' } }, item.badge),
				)),
			),

			groupSecondaryNavItems(snapshot.navSecondary).map((groupItems, groupIdx) => h('div', {
				key: `drawer-sec-${groupIdx}`,
				className: shellStyles.popoverSection,
			},
			groupItems.map((item) => h('button', {
				key: item.id,
				type: 'button',
				className: shellStyles.popoverItem,
				onClick: () => navigateFromDrawer(item, menuButtonRef.current),
			},
			h('i', { className: item.icon }),
			h('span', null, item.label),
			item.indicated && h('span', { className: shellStyles.navDot, style: { position: 'static', marginLeft: 'auto' } }),
			)),
			)),

			h('div', { className: shellStyles.popoverSection },
				h('div', { className: shellStyles.popoverHeading }, i18n.ts.switchUi),
				h(PakkiUiSwitcher, {
					currentMode: snapshot.uiMode,
					onSelect: actions.switchUi,
				}),
				h('button', {
					type: 'button',
					className: shellStyles.popoverItem,
					onClick: () => {
						closeDrawer();
						void actions.toggleDarkMode();
					},
				},
				h('i', { className: snapshot.darkMode ? 'ti ti-sun' : 'ti ti-moon' }),
				h('span', null, `${i18n.ts._pakki.toggleTheme} (${snapshot.darkMode ? i18n.ts.light : i18n.ts.dark})`),
				),
				h('button', {
					type: 'button',
					className: shellStyles.popoverItem,
					onClick: () => {
						closeDrawer();
						actions.openWidgetsDrawer();
					},
				},
				h('i', { className: 'ti ti-apps' }),
				h('span', null, i18n.ts.widgets),
				),
			),
			),
		),
	);
});
