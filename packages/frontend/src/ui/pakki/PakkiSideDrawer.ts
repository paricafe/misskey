/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useState } from 'react';
import type { DragEvent, MouseEvent } from 'react';
import { cx, Fragment, h } from './h.js';
import { runPakkiNavAction } from './layout-rules.js';
import { decodePakkiNavDragPayload, encodePakkiNavDragPayload, groupSecondaryNavItems, hasPakkiNavDragPayload } from './nav-model.js';
import { PakkiUiSwitcher } from './PakkiUiSwitcher.js';
import shellStyles from './pakki-shell.module.scss';
import mobileStyles from './pakki-mobile.module.scss';
import type { PakkiBridgeActions, PakkiNavItem, PakkiSnapshot } from './types.js';
import { i18n } from '@/i18n.js';

type PakkiSideDrawerProps = {
	isOpen: boolean;
	snapshot: PakkiSnapshot;
	actions: PakkiBridgeActions;
	wideOverride: boolean;
	onToggleWide: () => void;
	onDismiss: () => void;
};

export const PakkiSideDrawer = memo<PakkiSideDrawerProps>(({
	isOpen,
	snapshot,
	actions,
	wideOverride,
	onToggleWide,
	onDismiss,
}) => {
	const handleItemClick = useCallback((item: PakkiNavItem, anchorEl: HTMLElement | null) => {
		onDismiss();
		if (item.to) {
			actions.navigate(item.to);
			return;
		}
		if (item.actionId) {
			runPakkiNavAction(item.actionId, actions, anchorEl);
		}
	}, [actions, onDismiss]);

	const navigatePath = useCallback((path: string) => {
		onDismiss();
		actions.navigate(path);
	}, [actions, onDismiss]);

	const currentUser = snapshot.user;
	const canEditNav = isOpen && Boolean(currentUser) && snapshot.viewport !== 'mobile';
	const [dragOverRemove, setDragOverRemove] = useState(false);

	return h('aside', {
		className: cx(
			mobileStyles.sideDrawer,
			!isOpen && mobileStyles.sideDrawerClosed,
			canEditNav && dragOverRemove && mobileStyles.sideDrawerDropTarget,
		),
		role: isOpen ? 'dialog' : undefined,
		'aria-modal': isOpen || undefined,
		'aria-hidden': !isOpen || undefined,
		'aria-label': i18n.ts.menu,
		'data-pakki-drawer': 'true',
		'data-pakki-drawer-open': isOpen ? 'true' : 'false',
		inert: !isOpen ? true : undefined,
		onDragOver: (ev: DragEvent<HTMLElement>) => {
			if (!canEditNav || !hasPakkiNavDragPayload(ev.dataTransfer)) return;
			ev.preventDefault();
			if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
			if (!dragOverRemove) setDragOverRemove(true);
		},
		onDragLeave: (ev: DragEvent<HTMLElement>) => {
			if (!canEditNav) return;
			if (!ev.currentTarget.contains(ev.relatedTarget as Node | null)) {
				setDragOverRemove(false);
			}
		},
		onDrop: (ev: DragEvent<HTMLElement>) => {
			if (!canEditNav) return;
			ev.preventDefault();
			setDragOverRemove(false);
			const payload = decodePakkiNavDragPayload(ev.dataTransfer);
			if (payload?.source === 'primary' && payload.id !== 'timeline') {
				actions.removeNavPrimaryItem(payload.id);
			}
		},
	},
	currentUser
		? h(Fragment, null,
			h('button', {
				type: 'button',
				className: cx(shellStyles.accountPill, mobileStyles.drawerAccountPill),
				'aria-label': `${i18n.ts.account}: @${currentUser.username}`,
				onClick: (ev) => {
					const target = ev.currentTarget;
					onDismiss();
					void actions.openAccountMenu(target);
				},
			},
			h('img', {
				src: currentUser.avatarUrl,
				alt: currentUser.name ?? currentUser.username,
				className: shellStyles.accountAvatar,
			}),
			h('div', { className: shellStyles.accountMeta },
				h('span', { className: shellStyles.accountName }, currentUser.name && currentUser.name !== '' ? currentUser.name : currentUser.username),
				h('span', { className: shellStyles.accountHandle }, `@${currentUser.username}`),
			),
			h('i', { className: 'ti ti-dots' }),
			),
			h('div', { className: mobileStyles.drawerStats },
				h('button', {
					type: 'button',
					className: mobileStyles.drawerStatBtn,
					onClick: () => navigatePath(`/@${currentUser.username}/following`),
				},
				h('span', { className: mobileStyles.drawerStatNum }, String(currentUser.followingCount)),
				h('span', { className: mobileStyles.drawerStatLabel }, i18n.ts.followingCount),
				),
				h('button', {
					type: 'button',
					className: mobileStyles.drawerStatBtn,
					onClick: () => navigatePath(`/@${currentUser.username}/followers`),
				},
				h('span', { className: mobileStyles.drawerStatNum }, String(currentUser.followersCount)),
				h('span', { className: mobileStyles.drawerStatLabel }, i18n.ts.followersCount),
				),
			),
		)
		: h('div', { className: shellStyles.visitorAuthActions, style: { marginBottom: '12px' } },
			h('button', {
				type: 'button',
				className: shellStyles.visitorBtnPrimary,
				onClick: () => {
					onDismiss();
					void actions.openSignin();
				},
			}, i18n.ts.login),
			snapshot.allowSignup && h('button', {
				type: 'button',
				className: shellStyles.visitorBtnGhost,
				onClick: () => {
					onDismiss();
					void actions.openSignup();
				},
			}, i18n.ts.signup),
		),

	currentUser && snapshot.viewport === 'mobile' && h('div', { className: mobileStyles.popoverSection },
		h('button', {
			type: 'button',
			className: mobileStyles.popoverItem,
			onClick: () => navigatePath(`/@${currentUser.username}`),
		},
		h('i', { className: 'ti ti-user' }),
		h('span', null, i18n.ts.profile),
		),
	),

	groupSecondaryNavItems(snapshot.navSecondary).map((groupItems, groupIdx) => h('div', {
		key: `drawer-sec-${groupIdx}`,
		className: mobileStyles.popoverSection,
	},
	groupItems.map((item) => {
		const navButton = h('button', {
			...(!canEditNav ? { key: item.id } : {}),
			type: 'button',
			className: cx(mobileStyles.popoverItem, canEditNav && mobileStyles.popoverItemInRow),
			onClick: (ev: MouseEvent<HTMLButtonElement>) => handleItemClick(item, ev.currentTarget),
		},
		h('i', { className: item.icon }),
		h('span', { className: shellStyles.navLabel }, item.label),
		item.indicated && h('span', { className: shellStyles.navDot, style: { position: 'static', marginLeft: 'auto' } }),
		);

		if (!canEditNav) {
			return navButton;
		}

		return h('div', {
			key: item.id,
			className: mobileStyles.drawerNavRow,
			draggable: true,
			'data-pakki-drawer-nav-id': item.id,
			onDragStart: (ev: DragEvent<HTMLDivElement>) => {
				encodePakkiNavDragPayload(ev.dataTransfer, { source: 'secondary', id: item.id });
			},
		},
		navButton,
		h('button', {
			type: 'button',
			className: mobileStyles.drawerPinBtn,
			'data-pakki-nav-add': item.id,
			'aria-label': `${i18n.ts.add}: ${item.label}`,
			title: i18n.ts.add,
			onClick: (ev: MouseEvent<HTMLButtonElement>) => {
				ev.stopPropagation();
				actions.addNavPrimaryItem(item.id);
			},
		}, h('i', { className: 'ti ti-plus' })),
		);
	}),
	)),

	h('div', { className: mobileStyles.popoverSection },
		h('div', { className: mobileStyles.popoverHeading }, i18n.ts.switchUi),
		h(PakkiUiSwitcher, {
			currentMode: snapshot.uiMode,
			onSelect: actions.switchUi,
		}),
		h('button', {
			type: 'button',
			className: mobileStyles.popoverItem,
			onClick: () => {
				onDismiss();
				void actions.toggleDarkMode();
			},
		},
		h('i', { className: snapshot.darkMode ? 'ti ti-sun' : 'ti ti-moon' }),
		h('span', null, `${i18n.ts._pakki.toggleTheme} (${snapshot.darkMode ? i18n.ts.light : i18n.ts.dark})`),
		),
		snapshot.viewport !== 'mobile' && h('button', {
			type: 'button',
			className: mobileStyles.popoverItem,
			onClick: () => {
				onToggleWide();
				onDismiss();
			},
		},
		h('i', { className: wideOverride ? 'ti ti-columns' : 'ti ti-arrows-horizontal' }),
		h('span', null, i18n.ts._pakki.wideView),
		),
	),
	);
});
