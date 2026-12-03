/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useRef } from 'react';
import { cx, h } from './h.js';
import { isRouteActive, runPakkiNavAction } from './layout-rules.js';
import { groupSecondaryNavItems } from './nav-model.js';
import { PakkiUiSwitcher } from './PakkiUiSwitcher.js';
import styles from './pakki-shell.module.scss';
import type { PakkiBridgeActions, PakkiNavItem, PakkiOverlayState, PakkiSnapshot } from './types.js';
import { i18n } from '@/i18n.js';

type PakkiNavRailProps = {
	snapshot: PakkiSnapshot;
	actions: PakkiBridgeActions;
	overlay: PakkiOverlayState;
	wideOverride: boolean;
	onSetOverlay: (next: PakkiOverlayState) => void;
	onToggleWide: () => void;
	onScrollToTop: () => void;
};

export const PakkiNavRail = memo<PakkiNavRailProps>(({
	snapshot,
	actions,
	overlay,
	wideOverride,
	onSetOverlay,
	onToggleWide,
	onScrollToTop,
}) => {
	const compact = snapshot.viewport === 'compact';
	const moreOpen = overlay.kind === 'moreMenu';
	const moreButtonRef = useRef<HTMLButtonElement | null>(null);

	const handleItemClick = useCallback((item: PakkiNavItem, anchorEl: HTMLElement | null) => {
		onSetOverlay({ kind: 'none' });
		if (item.to) {
			if (isRouteActive(snapshot.fullPath, item.to, item.exact)) {
				onScrollToTop();
			} else {
				actions.navigate(item.to);
			}
			return;
		}
		if (item.actionId) {
			runPakkiNavAction(item.actionId, actions, anchorEl);
		}
	}, [actions, onScrollToTop, onSetOverlay, snapshot.fullPath]);

	const toggleMore = useCallback(() => {
		onSetOverlay(moreOpen ? { kind: 'none' } : { kind: 'moreMenu' });
	}, [moreOpen, onSetOverlay]);

	return h('aside', {
		className: cx(styles.leftRail, compact && styles.leftRailCompact),
		'aria-label': i18n.ts.menu,
	},
	h('div', { className: styles.railTop },
		h('div', { className: styles.brandRow },
			h('button', {
				type: 'button',
				className: styles.brandButton,
				'aria-label': snapshot.instanceName,
				title: snapshot.instanceName,
				onClick: (ev) => actions.openInstanceMenu(ev.currentTarget),
			},
			h('img', {
				src: snapshot.instanceIconUrl,
				alt: '',
				className: styles.brandIcon,
			}),
			!compact && h('span', { className: styles.brandName }, snapshot.instanceName),
			),
		),

		h('nav', { className: styles.navList, 'aria-label': i18n.ts.menu },
			snapshot.navPrimary.map((item) => {
				const active = item.to ? isRouteActive(snapshot.fullPath, item.to, item.exact) : false;
				return h('button', {
					key: item.id,
					type: 'button',
					className: cx(
						styles.navItem,
						compact && styles.navItemCompact,
						active && styles.navItemActive,
					),
					'aria-label': item.label,
					'aria-current': active ? 'page' : undefined,
					title: compact ? item.label : undefined,
					onClick: (ev) => handleItemClick(item, ev.currentTarget),
				},
				h('span', { className: styles.navIconWrap },
					h('i', { className: item.icon }),
					item.badge
						? h('span', { className: styles.navBadge }, item.badge)
						: item.indicated
							? h('span', { className: styles.navDot })
							: null,
				),
				!compact && h('span', { className: styles.navLabel }, item.label),
				);
			}),

			h('div', { className: styles.popoverAnchor },
				h('button', {
					ref: moreButtonRef,
					type: 'button',
					className: cx(
						styles.navItem,
						compact && styles.navItemCompact,
						moreOpen && styles.navItemActive,
					),
					'aria-label': i18n.ts.more,
					'aria-expanded': moreOpen,
					'aria-haspopup': 'dialog',
					title: compact ? i18n.ts.more : undefined,
					onClick: toggleMore,
				},
				h('span', { className: styles.navIconWrap },
					h('i', { className: 'ti ti-dots-circle-horizontal' }),
					snapshot.hasSecondaryUnread ? h('span', { className: styles.navDot }) : null,
				),
				!compact && h('span', { className: styles.navLabel }, i18n.ts.more),
				),

				moreOpen && h('div', {
					className: cx(styles.morePopover, compact && styles.morePopoverCompact),
					role: 'dialog',
					'aria-label': i18n.ts.more,
				},
				groupSecondaryNavItems(snapshot.navSecondary).map((groupItems, groupIdx) => h('div', {
					key: `sec-${groupIdx}`,
					className: styles.popoverSection,
				},
				groupItems.map((item) => h('button', {
					key: item.id,
					type: 'button',
					className: styles.popoverItem,
					onClick: () => handleItemClick(item, moreButtonRef.current),
				},
				h('i', { className: item.icon }),
				h('span', { className: styles.navLabel }, item.label),
				item.indicated ? h('span', { className: styles.navDot, style: { position: 'static', marginLeft: 'auto' } }) : null,
				)),
				)),

				h('div', { className: styles.popoverSection },
					h('div', { className: styles.popoverHeading }, i18n.ts.switchUi),
					h(PakkiUiSwitcher, {
						currentMode: snapshot.uiMode,
						onSelect: actions.switchUi,
					}),
					h('button', {
						type: 'button',
						className: styles.popoverItem,
						onClick: () => {
							onSetOverlay({ kind: 'none' });
							void actions.toggleDarkMode();
						},
					},
					h('i', { className: snapshot.darkMode ? 'ti ti-sun' : 'ti ti-moon' }),
					h('span', null, `${i18n.ts._pakki.toggleTheme} (${snapshot.darkMode ? i18n.ts.light : i18n.ts.dark})`),
					),
					h('button', {
						type: 'button',
						className: styles.popoverItem,
						onClick: () => {
							onSetOverlay({ kind: 'none' });
							actions.toggleRealtimeMode();
						},
					},
					h('i', { className: snapshot.realtimeMode ? 'ti ti-bolt' : 'ti ti-bolt-off' }),
					h('span', null, i18n.ts.realtimeMode),
					),
					h('button', {
						type: 'button',
						className: styles.popoverItem,
						onClick: () => {
							onToggleWide();
							onSetOverlay({ kind: 'none' });
						},
					},
					h('i', { className: wideOverride ? 'ti ti-columns' : 'ti ti-arrows-horizontal' }),
					h('span', null, i18n.ts._pakki.wideView),
					),
					h('button', {
						type: 'button',
						className: styles.popoverItem,
						onClick: () => {
							onSetOverlay({ kind: 'none' });
							actions.openWidgetsDrawer();
						},
					},
					h('i', { className: 'ti ti-apps' }),
					h('span', null, i18n.ts.widgets),
					),
					h('button', {
						type: 'button',
						className: styles.popoverItem,
						onClick: () => onSetOverlay({ kind: 'commandPalette' }),
					},
					h('i', { className: 'ti ti-terminal-2' }),
					h('span', null, i18n.ts._pakki.quickJump),
					),
				),
				),
			),
		),

		snapshot.user && h('button', {
			type: 'button',
			className: cx(styles.postCta, compact && styles.postCtaCompact),
			'aria-label': i18n.ts.note,
			'data-testid': 'open-post-form',
			title: compact ? i18n.ts.note : undefined,
			onClick: () => void actions.openCompose(),
		},
		h('i', { className: 'ti ti-feather' }),
		!compact && h('span', null, i18n.ts.note),
		),
	),

	h('div', { className: styles.railBottom },
		snapshot.user
			? h('button', {
				type: 'button',
				className: cx(styles.accountPill, compact && styles.accountPillCompact),
				'aria-label': `${i18n.ts.account}: @${snapshot.user.username}`,
				onClick: (ev) => void actions.openAccountMenu(ev.currentTarget),
			},
			h('img', {
				src: snapshot.user.avatarUrl,
				alt: snapshot.user.name ?? snapshot.user.username,
				className: styles.accountAvatar,
			}),
			!compact && h('div', { className: styles.accountMeta },
				h('span', { className: styles.accountName }, snapshot.user.name && snapshot.user.name !== '' ? snapshot.user.name : snapshot.user.username),
				h('span', { className: styles.accountHandle }, `@${snapshot.user.username}`),
			),
			!compact && h('i', { className: 'ti ti-dots' }),
			)
			: h('div', { className: styles.visitorAuthActions },
				h('button', {
					type: 'button',
					className: styles.visitorBtnPrimary,
					onClick: () => void actions.openSignin(),
				}, compact ? h('i', { className: 'ti ti-login-2' }) : i18n.ts.login),
				snapshot.allowSignup && !compact && h('button', {
					type: 'button',
					className: styles.visitorBtnGhost,
					onClick: () => void actions.openSignup(),
				}, i18n.ts.signup),
			),
	),
	);
});
