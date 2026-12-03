/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useState } from 'react';
import type { DragEvent, MouseEvent } from 'react';
import { cx, h } from './h.js';
import { isRouteActive, runPakkiNavAction } from './layout-rules.js';
import { decodePakkiNavDragPayload, encodePakkiNavDragPayload, hasPakkiNavDragPayload } from './nav-model.js';
import styles from './pakki-shell.module.scss';
import type { PakkiBridgeActions, PakkiNavItem, PakkiOverlayState, PakkiSnapshot } from './types.js';
import { i18n } from '@/i18n.js';

type PakkiNavRailProps = {
	snapshot: PakkiSnapshot;
	actions: PakkiBridgeActions;
	overlay: PakkiOverlayState;
	onSetOverlay: (next: PakkiOverlayState) => void;
	onScrollToTop: () => void;
};

export const PakkiNavRail = memo<PakkiNavRailProps>(({
	snapshot,
	actions,
	overlay,
	onSetOverlay,
	onScrollToTop,
}) => {
	const compact = snapshot.viewport === 'compact';
	const drawerOpen = overlay.kind === 'drawer';
	const editMode = drawerOpen && Boolean(snapshot.user) && snapshot.viewport !== 'mobile';
	const [dropTarget, setDropTarget] = useState<{ id: string | null; position: 'before' | 'after' } | null>(null);

	const resolveDropPosition = useCallback((ev: DragEvent<HTMLElement>): 'before' | 'after' => {
		const rect = ev.currentTarget.getBoundingClientRect();
		if (rect.height <= 0) return 'after';
		return ev.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
	}, []);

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

	return h('aside', {
		className: cx(styles.leftRail, compact && styles.leftRailCompact, editMode && styles.leftRailEditing),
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
			className: cx(styles.navList, editMode && styles.navListEditing),
			'aria-label': i18n.ts.menu,
			'data-pakki-nav-list': 'true',
			'data-pakki-nav-editing': editMode ? 'true' : undefined,
			onDragOver: (ev: DragEvent<HTMLElement>) => {
				if (!editMode || !hasPakkiNavDragPayload(ev.dataTransfer)) return;
				ev.preventDefault();
				if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
				if (ev.target === ev.currentTarget) {
					setDropTarget((prev) => (prev?.id === null ? prev : { id: null, position: 'after' }));
				}
			},
			onDragLeave: (ev: DragEvent<HTMLElement>) => {
				if (!editMode) return;
				if (!ev.currentTarget.contains(ev.relatedTarget as Node | null)) {
					setDropTarget(null);
				}
			},
			onDrop: (ev: DragEvent<HTMLElement>) => {
				if (!editMode) return;
				ev.preventDefault();
				setDropTarget(null);
				const payload = decodePakkiNavDragPayload(ev.dataTransfer);
				if (!payload) return;
				if (payload.source === 'secondary') {
					actions.addNavPrimaryItem(payload.id, null, 'after');
				} else if (payload.source === 'primary') {
					const lastItem = snapshot.navPrimary[snapshot.navPrimary.length - 1];
					if (lastItem && lastItem.id !== payload.id) {
						actions.reorderNavPrimary(payload.id, lastItem.id, 'after');
					}
				}
			},
		},
		snapshot.navPrimary.map((item) => {
			const active = item.to ? isRouteActive(snapshot.fullPath, item.to, item.exact) : false;
			const navButton = h('button', {
				...(!editMode ? { key: item.id } : {}),
				type: 'button',
				className: cx(
					styles.navItem,
					compact && styles.navItemCompact,
					active && styles.navItemActive,
					editMode && styles.navItemInEdit,
				),
				'aria-label': item.label,
				'aria-current': active ? 'page' : undefined,
				title: compact ? item.label : undefined,
				onClick: (ev: MouseEvent<HTMLButtonElement>) => handleItemClick(item, ev.currentTarget),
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

			if (!editMode) {
				return navButton;
			}

			const isBefore = dropTarget?.id === item.id && dropTarget.position === 'before';
			const isAfter = dropTarget?.id === item.id && dropTarget.position === 'after';

			return h('div', {
				key: item.id,
				className: cx(
					styles.navEditRow,
					compact && styles.navEditRowCompact,
					isBefore && styles.navDropBefore,
					isAfter && styles.navDropAfter,
				),
				draggable: true,
				'data-pakki-nav-id': item.id,
				onDragStart: (ev: DragEvent<HTMLDivElement>) => {
					encodePakkiNavDragPayload(ev.dataTransfer, { source: 'primary', id: item.id });
				},
				onDragEnd: () => {
					setDropTarget(null);
				},
				onDragOver: (ev: DragEvent<HTMLDivElement>) => {
					if (!hasPakkiNavDragPayload(ev.dataTransfer)) return;
					ev.preventDefault();
					if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
					const position = resolveDropPosition(ev);
					setDropTarget((prev) => (prev?.id === item.id && prev.position === position ? prev : { id: item.id, position }));
				},
				onDrop: (ev: DragEvent<HTMLDivElement>) => {
					ev.preventDefault();
					ev.stopPropagation();
					setDropTarget(null);
					const payload = decodePakkiNavDragPayload(ev.dataTransfer);
					if (!payload) return;
					const position = resolveDropPosition(ev);
					if (payload.source === 'primary') {
						if (payload.id !== item.id) {
							actions.reorderNavPrimary(payload.id, item.id, position);
						}
					} else {
						actions.addNavPrimaryItem(payload.id, item.id, position);
					}
				},
			},
			!compact && h('span', { className: styles.navDragHandle, 'aria-hidden': true },
				h('i', { className: 'ti ti-grip-vertical' }),
			),
			navButton,
			item.id !== 'timeline' && h('button', {
				type: 'button',
				className: styles.navRemoveBtn,
				'data-pakki-nav-remove': item.id,
				'aria-label': `${i18n.ts.remove}: ${item.label}`,
				title: i18n.ts.remove,
				onClick: (ev: MouseEvent<HTMLButtonElement>) => {
					ev.stopPropagation();
					actions.removeNavPrimaryItem(item.id);
				},
			}, h('i', { className: 'ti ti-minus' })),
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
