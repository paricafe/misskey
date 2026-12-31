/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback } from 'react';
import {
	cancelPakkiRouteOnHover,
	prefetchPakkiRoute,
	prefetchPakkiRouteChunks,
	prefetchPakkiRouteOnHover,
} from '../core/pakki-warmup.js';
import { i18n } from '../core/runtime.js';
import { cx, h } from './h.js';
import { resolvePakkiStaticAvatarUrl } from '../ui/PakkiAvatar.js';
import { PakkiInstanceIcon } from '../ui/PakkiInstanceIcon.js';
import { isPakkiPeerRoute, isRouteActive, isTimelinePath, runPakkiNavAction } from './layout-rules.js';
import styles from './pakki-shell.module.scss';
import { usePakkiNavIndicator } from './use-pakki-nav-indicator.js';
import type { MouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import type { PakkiNavDragController } from './use-pakki-nav-drag.js';
import type { PakkiBridgeActions, PakkiNavItem, PakkiOverlayState, PakkiSnapshot } from '../core/types.js';

type PakkiNavRailProps = {
	snapshot: PakkiSnapshot;
	shownFullPath?: string;
	actions: PakkiBridgeActions;
	overlay: PakkiOverlayState;
	navDrag: PakkiNavDragController;
	onSetOverlay: (next: PakkiOverlayState) => void;
	onScrollToTop: () => void;
};

function isNavItemActive(fullPath: string, item: PakkiNavItem): boolean {
	if (!item.to) return false;
	return item.id === 'timeline' ? isTimelinePath(fullPath) : isRouteActive(fullPath, item.to, item.exact);
}

export const PakkiNavRail = memo<PakkiNavRailProps>(({
	snapshot,
	shownFullPath,
	actions,
	overlay,
	navDrag,
	onSetOverlay,
	onScrollToTop,
}) => {
	const committedFullPath = shownFullPath ?? snapshot.fullPath;
	const isRoutePending = committedFullPath !== snapshot.fullPath;
	const compact = snapshot.viewport === 'compact';
	const drawerOpen = overlay.kind === 'drawer';
	const canReorder = Boolean(snapshot.user) && snapshot.viewport !== 'mobile';
	const isDragging = navDrag.active != null;
	const editElevated = (drawerOpen || isDragging) && canReorder;
	const primaryMotion = navDrag.motion.primary;
	const trailingShiftY = primaryMotion.trailingShift.offsetY;
	const trailingDelayMs = primaryMotion.trailingShift.delayMs;
	const activeIndex = snapshot.navPrimary.findIndex((item) => isNavItemActive(snapshot.fullPath, item));
	const indicatorRef = usePakkiNavIndicator({
		transform: activeIndex < 0 ? null : `translate3d(0, calc((100% + var(--nav-gap)) * ${activeIndex}), 0)`,
		animated: snapshot.animation,
		layoutKey: `${snapshot.viewport}:${snapshot.navPrimary.map(item => item.id).join(',')}`,
	});

	const handleItemClick = useCallback((item: PakkiNavItem, anchorEl: HTMLElement | null) => {
		onSetOverlay({ kind: 'none' });
		if (item.to) {
			if (isNavItemActive(snapshot.fullPath, item)) {
				if (!isRoutePending && isNavItemActive(committedFullPath, item)) {
					onScrollToTop();
				}
			} else {
				const isPeer = isPakkiPeerRoute(
					item.to,
					Boolean(snapshot.user),
					Boolean(snapshot.user?.chatAvailable),
					snapshot.user?.username,
				);
				const navMode = isPeer ? 'peer' : 'push';
				actions.navigate(item.to, item.id === 'timeline' ? { mode: navMode, restoreTimeline: true } : { mode: navMode });
			}
			return;
		}
		if (item.actionId) {
			runPakkiNavAction(item.actionId, actions, anchorEl);
		}
	}, [actions, committedFullPath, isRoutePending, onScrollToTop, onSetOverlay, snapshot.fullPath, snapshot.user]);

	return h('aside', {
		className: cx(styles.leftRail, compact && styles.leftRailCompact, editElevated && styles.leftRailEditing),
		'aria-label': i18n.ts.menu,
	},
	h('div', {
		className: styles.railTop,
		style: isDragging && trailingShiftY > 0 ? { paddingBottom: `${16 + trailingShiftY}px` } : undefined,
	},
	h('div', { className: styles.brandRow },
		h('button', {
			type: 'button',
			className: styles.brandButton,
			'aria-label': snapshot.instanceName,
			title: snapshot.instanceName,
			onClick: (ev) => actions.openInstanceMenu(ev.currentTarget),
		},
		h(PakkiInstanceIcon, {
			src: snapshot.instanceIconUrl,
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
	h('div', {
		ref: indicatorRef,
		className: styles.navIndicator,
		'aria-hidden': true,
		'data-pakki-nav-indicator': 'true',
		hidden: isDragging || navDrag.isSettling,
		style: { height: `calc((100% + var(--nav-gap)) / ${Math.max(1, snapshot.navPrimary.length)} - var(--nav-gap))` },
	}),
	snapshot.navPrimary.map((item, index) => {
		const active = activeIndex === index;
		const shift = primaryMotion.shifts[item.id];
		const isPlaceholder = Boolean(shift?.isPlaceholder);
		const shiftY = shift?.offsetY ?? 0;
		const shiftDelayMs = shift?.delayMs ?? 0;

		return h('button', {
			key: item.id,
			type: 'button',
			'data-pakki-nav-id': item.id,
			'data-pakki-nav-pending': active && isRoutePending ? 'true' : undefined,
			...(isDragging ? {
				'data-pakki-nav-shift-y': String(shiftY),
				'data-pakki-nav-shift-delay': String(shiftDelayMs),
			} : {}),
			className: cx(
				styles.navItem,
				compact && styles.navItemCompact,
				active && styles.navItemActive,
				active && isRoutePending && styles.navItemPending,
				canReorder && styles.navItemDraggable,
				isPlaceholder && styles.navItemPlaceholder,
				isDragging && !navDrag.isSettling && styles.navItemShiftActive,
				navDrag.isSettling && styles.navItemSettling,
			),
			style: isDragging
				? {
					transform: shiftY !== 0 ? `translate3d(0, ${shiftY}px, 0)` : 'translate3d(0, 0, 0)',
					transitionDelay: `${shiftDelayMs}ms`,
				}
				: undefined,
			'aria-label': item.label,
			'aria-current': active ? 'page' : undefined,
			title: compact ? item.label : undefined,
			onPointerEnter: item.to
				? (ev: ReactPointerEvent<HTMLButtonElement>) => {
					if (!ev.pointerType || ev.pointerType === 'mouse') {
						prefetchPakkiRouteOnHover(item.to!);
					}
				}
				: undefined,
			onPointerLeave: item.to ? () => cancelPakkiRouteOnHover(item.to!) : undefined,
			onPointerDown: (canReorder || item.to)
				? (ev: ReactPointerEvent<HTMLButtonElement>) => {
					if (item.to && !ev.metaKey && !ev.ctrlKey && !ev.altKey) {
						if (!ev.pointerType || ev.pointerType === 'mouse') {
							if (ev.button === 0) prefetchPakkiRoute(item.to);
						} else {
							prefetchPakkiRouteChunks(item.to);
						}
					}
					if (canReorder) navDrag.startPress('primary', item, ev);
				}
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
			h('i', { className: cx(item.icon, styles.navGlyph, active && styles.navGlyphActive) }),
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
		className: cx(
			styles.postCta,
			compact && styles.postCtaCompact,
			isDragging && !navDrag.isSettling && styles.navItemShiftActive,
			navDrag.isSettling && styles.navItemSettling,
		),
		style: isDragging
			? {
				transform: trailingShiftY !== 0 ? `translate3d(0, ${trailingShiftY}px, 0)` : 'translate3d(0, 0, 0)',
				transitionDelay: `${trailingDelayMs}ms`,
			}
			: undefined,
		...(isDragging ? {
			'data-pakki-nav-shift-y': String(trailingShiftY),
			'data-pakki-nav-shift-delay': String(trailingDelayMs),
		} : {}),
		'aria-label': i18n.ts.note,
		'data-testid': 'open-post-form',
		title: compact ? i18n.ts.note : undefined,
		onClick: (ev: MouseEvent<HTMLButtonElement>) => void actions.openCompose({ composeButton: ev.currentTarget }),
	},
	h('i', { className: 'ti ti-feather' }),
	!compact && h('span', null, i18n.ts.note),
	),
	),

	h('div', { className: styles.railBottom },
		snapshot.user
			? h('button', {
				type: 'button',
				'data-pakki-profile-self': snapshot.user.username,
				className: cx(styles.accountPill, compact && styles.accountPillCompact, drawerOpen && styles.accountPillActive),
				'aria-label': `${i18n.ts.account}: @${snapshot.user.username}`,
				'aria-expanded': drawerOpen,
				'data-pakki-drawer-trigger': 'true',
				onClick: () => onSetOverlay(drawerOpen ? { kind: 'none' } : { kind: 'drawer' }),
			},
			h('span', { className: styles.accountAvatarWrap },
				h('img', {
					src: resolvePakkiStaticAvatarUrl(snapshot.user.avatarUrl, Boolean(snapshot.useStaticAvatars), actions.getStaticImageUrl) ?? snapshot.user.avatarUrl,
					alt: snapshot.user.name ?? snapshot.user.username,
					'data-pakki-profile-part': 'avatar',
					className: styles.accountAvatar,
				}),
				snapshot.hasSecondaryUnread && h('span', { className: styles.navDot }),
			),
			!compact && h('div', { className: styles.accountMeta },
				h('span', { className: styles.accountName, 'data-pakki-profile-part': 'name' }, snapshot.user.name && snapshot.user.name !== '' ? snapshot.user.name : snapshot.user.username),
				h('span', { className: styles.accountHandle, 'data-pakki-profile-part': 'acct' }, `@${snapshot.user.username}`),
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
