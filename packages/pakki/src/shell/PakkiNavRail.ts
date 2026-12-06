/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useLayoutEffect, useRef } from 'react';
import {
	recordPakkiInteractionOrigin,
	runPakkiWaapi,
	spawnPakkiTapRipple,
	triggerPakkiItemActivation,
	usePakkiAnimated,
} from '../core/pakki-choreography.js';
import { i18n } from '../core/runtime.js';
import { usePakkiSlidingIndicator } from '../core/use-pakki-sliding-indicator.js';
import { cx, h } from './h.js';
import { isPakkiPeerRoute, isRouteActive, runPakkiNavAction } from './layout-rules.js';
import styles from './pakki-shell.module.scss';
import type { MouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import type { PakkiNavDragController } from './use-pakki-nav-drag.js';
import type { PakkiBridgeActions, PakkiNavItem, PakkiOverlayState, PakkiSnapshot } from '../core/types.js';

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
	const primaryMotion = navDrag.motion.primary;
	const trailingShiftY = primaryMotion.trailingShift.offsetY;
	const trailingDelayMs = primaryMotion.trailingShift.delayMs;
	const animated = usePakkiAnimated(snapshot.animation);
	const navListRef = useRef<HTMLElement | null>(null);
	const navItemRefs = useRef<Map<string, HTMLElement>>(new Map());
	const activeItem = snapshot.navPrimary.find((item) => item.to && isRouteActive(snapshot.fullPath, item.to, item.exact));
	const activeNavId = activeItem?.id ?? null;
	const prevActiveIdRef = useRef<string | null>(activeNavId);
	const primaryIdsKey = snapshot.navPrimary.map((i) => i.id).join(',');

	const navIndicator = usePakkiSlidingIndicator({
		containerRef: navListRef,
		itemRefs: navItemRefs,
		activeKey: isDragging ? null : activeNavId,
		axis: 'y',
		impulseStrength: 0.16,
		layoutKey: `${compact ? '1' : '0'}:${primaryIdsKey}`,
		animated,
	});

	useLayoutEffect(() => {
		const prevId = prevActiveIdRef.current;
		prevActiveIdRef.current = activeNavId;
		if (!animated || isDragging || prevId === activeNavId) return;
		const prevEl = prevId ? navItemRefs.current.get(prevId) ?? null : null;
		const currEl = activeNavId ? navItemRefs.current.get(activeNavId) ?? null : null;
		triggerPakkiItemActivation({ currentEl: currEl, previousEl: prevEl, animated });

		const prevIdx = prevId ? snapshot.navPrimary.findIndex((i) => i.id === prevId) : -1;
		const currIdx = activeNavId ? snapshot.navPrimary.findIndex((i) => i.id === activeNavId) : -1;
		if (prevIdx >= 0 && currIdx >= 0 && Math.abs(currIdx - prevIdx) > 1) {
			const step = currIdx > prevIdx ? 1 : -1;
			let hop = 0;
			for (let idx = prevIdx + step; idx !== currIdx; idx += step) {
				const midItem = snapshot.navPrimary[idx];
				const midEl = midItem ? navItemRefs.current.get(midItem.id) : null;
				if (midEl) {
					runPakkiWaapi(midEl, [
						{ transform: 'scale(1)' },
						{ transform: 'scale(0.976)', offset: 0.45 },
						{ transform: 'scale(1)' },
					], {
						duration: 200,
						delay: Math.min(hop, 6) * 20,
						easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
					});
					hop += 1;
				}
			}
		}
	}, [activeNavId, animated, isDragging, snapshot.navPrimary]);

	const handleItemClick = useCallback((item: PakkiNavItem, anchorEl: HTMLElement | null, ev?: MouseEvent<HTMLButtonElement>) => {
		recordPakkiInteractionOrigin(ev ?? anchorEl);
		spawnPakkiTapRipple(anchorEl, ev, { animated });
		onSetOverlay({ kind: 'none' });
		if (item.to) {
			if (isRouteActive(snapshot.fullPath, item.to, item.exact)) {
				triggerPakkiItemActivation({ currentEl: anchorEl, previousEl: anchorEl, animated });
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
	}, [actions, animated, onScrollToTop, onSetOverlay, snapshot.fullPath, snapshot.user]);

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
		h('img', {
			src: snapshot.instanceIconUrl,
			alt: '',
			className: styles.brandIcon,
		}),
		!compact && h('span', { className: styles.brandName }, snapshot.instanceName),
		),
	),

	h('nav', {
		ref: navListRef,
		className: styles.navList,
		'aria-label': i18n.ts.menu,
		'data-pakki-nav-list': 'true',
	},
	h('div', {
		className: styles.navRailIndicator,
		'data-pakki-nav-indicator': navIndicator.visible ? 'true' : 'false',
		'aria-hidden': true,
		style: navIndicator.style,
	}, h('span', {
		ref: navIndicator.impulseRef,
		className: styles.navRailIndicatorFill,
	})),
	snapshot.navPrimary.map((item) => {
		const active = item.to ? isRouteActive(snapshot.fullPath, item.to, item.exact) : false;
		const shift = primaryMotion.shifts[item.id];
		const isPlaceholder = Boolean(shift?.isPlaceholder);
		const shiftY = shift?.offsetY ?? 0;
		const shiftDelayMs = shift?.delayMs ?? 0;

		return h('button', {
			key: item.id,
			ref: (el: HTMLButtonElement | null) => {
				if (el) navItemRefs.current.set(item.id, el);
				else navItemRefs.current.delete(item.id);
			},
			type: 'button',
			'data-pakki-nav-id': item.id,
			...(isDragging ? {
				'data-pakki-nav-shift-y': String(shiftY),
				'data-pakki-nav-shift-delay': String(shiftDelayMs),
			} : {}),
			className: cx(
				styles.navItem,
				compact && styles.navItemCompact,
				active && styles.navItemActive,
				active && !navIndicator.visible && styles.navItemActiveStatic,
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
			onPointerDown: canReorder
				? (ev: ReactPointerEvent<HTMLButtonElement>) => navDrag.startPress('primary', item, ev)
				: undefined,
			onClick: (ev: MouseEvent<HTMLButtonElement>) => {
				if (navDrag.shouldSuppressClick()) {
					ev.preventDefault();
					return;
				}
				handleItemClick(item, ev.currentTarget, ev);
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
		onClick: (ev: MouseEvent<HTMLButtonElement>) => {
			recordPakkiInteractionOrigin(ev);
			spawnPakkiTapRipple(ev.currentTarget, ev, { animated });
			void actions.openCompose();
		},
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
