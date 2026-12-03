/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import type { MouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import { cx, Fragment, h } from './h.js';
import { runPakkiNavAction } from './layout-rules.js';
import { groupSecondaryNavItems } from './nav-model.js';
import type { PakkiNavDragController } from './use-pakki-nav-drag.js';
import { PakkiUiSwitcher } from './PakkiUiSwitcher.js';
import shellStyles from './pakki-shell.module.scss';
import componentStyles from './pakki-components.module.scss';
import mobileStyles from './pakki-mobile.module.scss';
import type { PakkiBridgeActions, PakkiContrastLevel, PakkiNavItem, PakkiSnapshot, PakkiStoredAccount } from './types.js';
import { getPakkiCopy } from '@/utility/pakki-copy.js';
import { i18n } from '@/i18n.js';

type PakkiSideDrawerProps = {
	isOpen: boolean;
	isRevealed?: boolean;
	snapshot: PakkiSnapshot;
	actions: PakkiBridgeActions;
	wideOverride: boolean;
	navDrag: PakkiNavDragController;
	onToggleWide: () => void;
	onDismiss: () => void;
};

export const PakkiSideDrawer = memo<PakkiSideDrawerProps>(({
	isOpen,
	isRevealed = isOpen,
	snapshot,
	actions,
	wideOverride,
	navDrag,
	onToggleWide,
	onDismiss,
}) => {
	const handleItemClick = useCallback((item: PakkiNavItem, anchorEl: HTMLElement | null) => {
		onDismiss();
		if (item.to) {
			actions.navigate(item.to, { mode: 'push' });
			return;
		}
		if (item.actionId) {
			runPakkiNavAction(item.actionId, actions, anchorEl);
		}
	}, [actions, onDismiss]);

	const navigatePath = useCallback((path: string) => {
		onDismiss();
		actions.navigate(path, { mode: 'push' });
	}, [actions, onDismiss]);

	const currentUser = snapshot.user;
	const drawerRef = useRef<HTMLElement | null>(null);
	const [accountSwitcherOpen, setAccountSwitcherOpen] = useState(false);
	const [storedAccounts, setStoredAccounts] = useState<PakkiStoredAccount[]>([]);

	const refreshAccounts = useCallback(async () => {
		try {
			const next = await actions.loadStoredAccounts();
			setStoredAccounts(next);
		} catch {
			return;
		}
	}, [actions]);

	useEffect(() => {
		if (!isOpen) {
			setAccountSwitcherOpen(false);
			return;
		}
		if (accountSwitcherOpen) {
			void refreshAccounts();
		}
	}, [accountSwitcherOpen, isOpen, refreshAccounts]);

	const handleToggleAccountSwitcher = useCallback(() => {
		setAccountSwitcherOpen((prev) => !prev);
	}, []);

	useEffect(() => {
		const el = drawerRef.current;
		if (!el || !accountSwitcherOpen) return;
		const onCaptureClick = (ev: globalThis.MouseEvent) => {
			if (navDrag.shouldSuppressClick()) return;
			const target = ev.target;
			if (target instanceof Element && target.closest('[data-pakki-account-switcher="true"]')) {
				return;
			}
			ev.preventDefault();
			ev.stopPropagation();
			setAccountSwitcherOpen(false);
		};
		el.addEventListener('click', onCaptureClick, true);
		return () => {
			el.removeEventListener('click', onCaptureClick, true);
		};
	}, [accountSwitcherOpen, navDrag]);

	const canEditNav = isOpen && Boolean(currentUser) && snapshot.viewport !== 'mobile';
	const canEditMobileNav = isOpen && Boolean(currentUser) && snapshot.viewport === 'mobile';
	const dragOverRemove = canEditNav && navDrag.dropTarget?.kind === 'drawer';

	const renderDrawerNavButton = (item: PakkiNavItem, source: 'secondary' | 'mobileDrawer') => {
		const isMobileItem = source === 'mobileDrawer';
		const canDrag = isMobileItem ? canEditMobileNav : canEditNav;
		const isDraggedSource = navDrag.active?.source === source && navDrag.active.item.id === item.id;
		const isDropTarget = isMobileItem && navDrag.dropTarget?.kind === 'mobileDrawer' && navDrag.dropTarget.id === item.id;
		const isBefore = isDropTarget && navDrag.dropTarget?.kind === 'mobileDrawer' && navDrag.dropTarget.position === 'before';
		const isAfter = isDropTarget && navDrag.dropTarget?.kind === 'mobileDrawer' && navDrag.dropTarget.position === 'after';

		return h('button', {
			key: item.id,
			type: 'button',
			...(canDrag ? { [isMobileItem ? 'data-pakki-mobile-drawer-nav-id' : 'data-pakki-drawer-nav-id']: item.id } : {}),
			className: cx(
				mobileStyles.popoverItem,
				canDrag && mobileStyles.popoverItemDraggable,
				isDraggedSource && mobileStyles.popoverItemDragging,
				isBefore && shellStyles.navDropBefore,
				isAfter && shellStyles.navDropAfter,
			),
			onPointerDown: canDrag
				? (ev: ReactPointerEvent<HTMLButtonElement>) => navDrag.startPress(source, item, ev)
				: undefined,
			onClick: (ev: MouseEvent<HTMLButtonElement>) => {
				if (navDrag.shouldSuppressClick()) {
					ev.preventDefault();
					return;
				}
				handleItemClick(item, ev.currentTarget);
			},
		},
		h('i', { className: item.icon }),
		h('span', { className: shellStyles.navLabel }, item.label),
		item.indicated && h('span', { className: shellStyles.navDot, style: { position: 'static', marginLeft: 'auto' } }),
		);
	};

	const visibleAccounts: PakkiStoredAccount[] = currentUser
		? (storedAccounts.length > 0
			? storedAccounts
			: [{
				id: `current:${currentUser.username}`,
				host: '',
				username: currentUser.username,
				name: currentUser.name,
				avatarUrl: currentUser.avatarUrl,
				isCurrent: true,
				needsSignin: false,
			}])
		: [];

	return h('aside', {
		ref: drawerRef,
		className: cx(
			mobileStyles.sideDrawer,
			!isRevealed && mobileStyles.sideDrawerClosed,
			dragOverRemove && mobileStyles.sideDrawerDropTarget,
		),
		role: isOpen ? 'dialog' : undefined,
		'aria-modal': isOpen || undefined,
		'aria-hidden': !isRevealed || undefined,
		'aria-label': i18n.ts.menu,
		'data-pakki-drawer': 'true',
		'data-pakki-drawer-open': isOpen ? 'true' : 'false',
		inert: !isOpen ? true : undefined,
	},
	currentUser
		? h(Fragment, null,
			h('div', { 'data-pakki-account-switcher': 'true' },
				h('button', {
					type: 'button',
					className: cx(shellStyles.accountPill, mobileStyles.drawerAccountPill),
					'aria-label': `${i18n.ts.account}: @${currentUser.username}`,
					'aria-expanded': accountSwitcherOpen,
					onClick: handleToggleAccountSwitcher,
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
				h('i', {
					className: cx(
						'ti ti-chevron-down',
						mobileStyles.drawerAccountChevron,
						accountSwitcherOpen && mobileStyles.drawerAccountChevronOpen,
					),
				}),
				),
				h('div', {
					className: cx(
						mobileStyles.accountAccordion,
						accountSwitcherOpen && mobileStyles.accountAccordionOpen,
					),
					'data-pakki-account-accordion': accountSwitcherOpen ? 'open' : 'closed',
					inert: !accountSwitcherOpen ? true : undefined,
				},
				h('div', { className: mobileStyles.accountAccordionInner },
					visibleAccounts.map((acc) => h('button', {
						key: `${acc.host}/${acc.id}`,
						type: 'button',
						className: mobileStyles.accountRow,
						onClick: () => {
							if (acc.isCurrent) {
								setAccountSwitcherOpen(false);
								return;
							}
							void actions.switchStoredAccount(acc.host, acc.id, acc.needsSignin, acc.username);
						},
					},
					h('img', {
						src: acc.avatarUrl ?? currentUser.avatarUrl,
						alt: acc.name ?? acc.username,
						className: mobileStyles.accountRowAvatar,
					}),
					h('div', { className: mobileStyles.accountRowMeta },
						h('span', { className: mobileStyles.accountRowName }, acc.name && acc.name !== '' ? acc.name : acc.username),
						h('span', { className: mobileStyles.accountRowHandle }, `@${acc.username}`),
					),
					acc.isCurrent && h('i', { className: cx('ti ti-check', mobileStyles.accountRowCurrentMark) }),
					)),
					h('div', { className: mobileStyles.accountAccordionDivider }),
					h('button', {
						type: 'button',
						className: mobileStyles.accountRow,
						onClick: async () => {
							await actions.addExistingAccount();
							await refreshAccounts();
						},
					},
					h('i', { className: 'ti ti-user-plus' }),
					h('span', null, `${i18n.ts.addAccount} (${i18n.ts.existingAccount})`),
					),
					snapshot.allowSignup && h('button', {
						type: 'button',
						className: mobileStyles.accountRow,
						onClick: async () => {
							await actions.createAdditionalAccount();
							await refreshAccounts();
						},
					},
					h('i', { className: 'ti ti-plus' }),
					h('span', null, i18n.ts.createAccount),
					),
					h('button', {
						type: 'button',
						className: mobileStyles.accountRow,
						onClick: () => navigatePath('/settings/accounts'),
					},
					h('i', { className: 'ti ti-users' }),
					h('span', null, i18n.ts.manageAccounts),
					),
				),
				),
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

	snapshot.viewport === 'mobile'
		? snapshot.navMobileDrawer.length > 0 && h('div', {
			className: mobileStyles.popoverSection,
			'data-pakki-mobile-drawer-list': 'true',
		}, snapshot.navMobileDrawer.map((item) => renderDrawerNavButton(item, 'mobileDrawer')))
		: groupSecondaryNavItems(snapshot.navSecondary).map((groupItems, groupIdx) => h('div', {
			key: `drawer-sec-${groupIdx}`,
			className: mobileStyles.popoverSection,
		}, groupItems.map((item) => renderDrawerNavButton(item, 'secondary')))),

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
		h('div', { className: mobileStyles.drawerContrastLabel }, getPakkiCopy('pakkiContrastSetting')),
		h('div', {
			className: componentStyles.uiSegmented,
			role: 'group',
			'aria-label': getPakkiCopy('pakkiContrastSetting'),
			'data-pakki-drawer-contrast': 'true',
		}, ([
			{ value: 'high', label: getPakkiCopy('pakkiContrastHigh') },
			{ value: 'medium', label: getPakkiCopy('pakkiContrastMedium') },
			{ value: 'low', label: getPakkiCopy('pakkiContrastLow') },
		] as const satisfies ReadonlyArray<{ value: PakkiContrastLevel; label: string }>).map((option) => h('button', {
			key: option.value,
			type: 'button',
			className: cx(componentStyles.uiSegButton, snapshot.pakkiContrast === option.value && componentStyles.uiSegActive),
			'aria-pressed': snapshot.pakkiContrast === option.value,
			'data-pakki-contrast-option': option.value,
			onClick: () => actions.setPakkiContrast(option.value),
		}, option.label))),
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
