/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback } from 'react';
import type { MouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import { cx, h } from './h.js';
import { isPakkiPeerRoute, isRouteActive, runPakkiNavAction } from './layout-rules.js';
import type { PakkiNavDragController } from './use-pakki-nav-drag.js';
import styles from './pakki-shell.module.scss';
import type { PakkiBridgeActions, PakkiNavItem, PakkiOverlayState, PakkiSnapshot } from './types.js';
import { i18n } from '@/i18n.js';

type PakkiNavRailProps = {
	snapshot: PakkiSnapshot;
	actions: PakkiBridgeActions;
	overlay: PakkiOverlayState;
	navDrag: PakkiNavDragController;
	onSetOverlay: (next: PakkiOverlayState) => void;
	onScrollToTop: () => void;
};

export const PakkiNavRail = memo<PakkiNavRailProps>(({
	snapshot,
	actions,
	overlay,
	navDrag,
	onSetOverlay,
	onScrollToTop,
}) => {
	const compact = snapshot.viewport === 'compact';
	const drawerOpen = overlay.kind === 'drawer';
	const canReorder = Boolean(snapshot.user) && snapshot.viewport !== 'mobile';
	const isDragging = navDrag.active != null;
	const editElevated = (drawerOpen || isDragging) && canReorder;

	const handleItemClick = useCallback((item: PakkiNavItem, anchorEl: HTMLElement | null) => {
		onSetOverlay({ kind: 'none' });
		if (item.to) {
			if (isRouteActive(snapshot.fullPath, item.to, item.exact)) {
				onScrollToTop();
			} else {
				const isPeer = isPakkiPeerRoute(
					item.to,
					Boolean(snapshot.user),
					Boolean(snapshot.user?.chatAvailable),
				);
				actions.navigate(item.to, { mode: isPeer ? 'peer' : 'push' });
			}
			return;
		}
		if (item.actionId) {
			runPakkiNavAction(item.actionId, actions, anchorEl);
		}
	}, [actions, onScrollToTop, onSetOverlay, snapshot.fullPath, snapshot.user]);

	return h('aside', {
		className: cx(styles.leftRail, compact && styles.leftRailCompact, editElevated && styles.leftRailEditing),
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

		h('nav', {
			className: styles.navList,
			'aria-label': i18n.ts.menu,
			'data-pakki-nav-list': 'true',
		},
		snapshot.navPrimary.map((item) => {
			const active = item.to ? isRouteActive(snapshot.fullPath, item.to, item.exact) : false;
			const isDraggedSource = navDrag.active?.source === 'primary' && navDrag.active.item.id === item.id;
			const isDropTarget = navDrag.dropTarget?.kind === 'primary' && navDrag.dropTarget.id === item.id;
			const isBefore = isDropTarget && navDrag.dropTarget?.kind === 'primary' && navDrag.dropTarget.position === 'before';
			const isAfter = isDropTarget && navDrag.dropTarget?.kind === 'primary' && navDrag.dropTarget.position === 'after';

			return h('button', {
				key: item.id,
				type: 'button',
				'data-pakki-nav-id': item.id,
				className: cx(
					styles.navItem,
					compact && styles.navItemCompact,
					active && styles.navItemActive,
					canReorder && styles.navItemDraggable,
					isDraggedSource && styles.navItemDragging,
					isBefore && styles.navDropBefore,
					isAfter && styles.navDropAfter,
				),
				'aria-label': item.label,
				'aria-current': active ? 'page' : undefined,
				title: compact ? item.label : undefined,
				onPointerDown: canReorder
					? (ev: ReactPointerEvent<HTMLButtonElement>) => navDrag.startPress('primary', item, ev)
					: undefined,
				onClick: (ev: MouseEvent<HTMLButtonElement>) => {
					if (navDrag.shouldSuppressClick()) {
						ev.preventDefault();
						return;
					}
					handleItemClick(item, ev.currentTarget);
				},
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
				className: cx(styles.accountPill, compact && styles.accountPillCompact, drawerOpen && styles.accountPillActive),
				'aria-label': `${i18n.ts.account}: @${snapshot.user.username}`,
				'aria-expanded': drawerOpen,
				'data-pakki-drawer-trigger': 'true',
				onClick: () => onSetOverlay(drawerOpen ? { kind: 'none' } : { kind: 'drawer' }),
			},
			h('span', { className: styles.accountAvatarWrap },
				h('img', {
					src: snapshot.user.avatarUrl,
					alt: snapshot.user.name ?? snapshot.user.username,
					className: styles.accountAvatar,
				}),
				snapshot.hasSecondaryUnread && h('span', { className: styles.navDot }),
			),
			!compact && h('div', { className: styles.accountMeta },
				h('span', { className: styles.accountName }, snapshot.user.name && snapshot.user.name !== '' ? snapshot.user.name : snapshot.user.username),
				h('span', { className: styles.accountHandle }, `@${snapshot.user.username}`),
			),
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
