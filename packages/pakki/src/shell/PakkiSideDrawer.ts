/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { acquirePakkiFocusTrap } from '../overlays/overlay-stack.js';
import { memo, useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import {
	cancelPakkiRouteOnHover,
	enqueuePakkiRouteWarmup,
	prefetchPakkiRoute,
	prefetchPakkiRouteChunks,
	prefetchPakkiRouteOnHover,
} from '../core/pakki-warmup.js';
import { i18n } from '../core/runtime.js';
import { resolvePakkiStaticAvatarUrl } from '../ui/PakkiAvatar.js';
import { cx, Fragment, h } from './h.js';
import { runPakkiNavAction } from './layout-rules.js';
import { PakkiUiSwitcher } from './PakkiUiSwitcher.js';
import shellStyles from './pakki-shell.module.scss';
import componentStyles from './pakki-components.module.scss';
import mobileStyles from './pakki-mobile.module.scss';
import { PAKKI_NAV_MORE_ID } from './nav-drag-motion.js';
import type { PakkiNavDragController } from './use-pakki-nav-drag.js';
import type { MouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import type { PakkiBridgeActions, PakkiContrastLevel, PakkiNavItem, PakkiSnapshot, PakkiStoredAccount } from '../core/types.js';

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
	const [localMoreOpen, setLocalMoreOpen] = useState(false);
	const [storedAccounts, setStoredAccounts] = useState<PakkiStoredAccount[]>([]);
	const moreOpen = navDrag.moreOpen ?? localMoreOpen;
	const handleToggleMore = useCallback(() => {
		if (navDrag.setMoreOpen) {
			navDrag.setMoreOpen((prev) => !prev);
		} else {
			setLocalMoreOpen((prev) => !prev);
		}
	}, [navDrag]);

	const handleBack = useEffectEvent(() => {
		if (accountSwitcherOpen) setAccountSwitcherOpen(false);
		else onDismiss();
	});
	useEffect(() => {
		const drawer = drawerRef.current;
		if (!isOpen || !drawer) return;
		const trigger = drawer.parentElement?.querySelector<HTMLElement>('[data-pakki-drawer-trigger][aria-expanded="true"]');
		const release = acquirePakkiFocusTrap(drawer, { isolate: false, returnFocusTo: trigger, onBack: handleBack });
		drawer.focus({ preventScroll: true });
		return release;
	}, [isOpen]);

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

	const canEditDrawer = isOpen && Boolean(currentUser);
	const isDragging = navDrag.active != null;
	const dragOverRemove = canEditDrawer && navDrag.dropTarget?.kind === 'drawerRemove';
	const drawerNavItems = snapshot.viewport === 'mobile' ? snapshot.navMobileDrawer : snapshot.navSecondary;
	useEffect(() => {
		if (!isOpen) return;
		for (const item of drawerNavItems) {
			if (item.to) enqueuePakkiRouteWarmup(item.to, 2);
			if (item.children) {
				for (const child of item.children) {
					if (child.to) enqueuePakkiRouteWarmup(child.to, 2);
				}
			}
		}
		if (currentUser) {
			enqueuePakkiRouteWarmup('/settings', 2);
		}
	}, [currentUser, drawerNavItems, isOpen]);
	const drawerMotion = navDrag.motion.drawer;
	const moreMotion = navDrag.motion.more;
	const trailingShiftY = drawerMotion.trailingShift.offsetY;
	const trailingDelayMs = drawerMotion.trailingShift.delayMs;

	const renderDrawerNavButton = (item: PakkiNavItem, listSource: 'drawer' | 'more' = 'drawer') => {
		const motionMap = listSource === 'more' ? moreMotion?.shifts : drawerMotion.shifts;
		const shift = motionMap?.[item.id];
		const isPlaceholder = Boolean(shift?.isPlaceholder);
		const shiftY = shift?.offsetY ?? 0;
		const shiftDelayMs = shift?.delayMs ?? 0;
		const idAttr = listSource === 'more' ? 'data-pakki-more-nav-id' : 'data-pakki-drawer-nav-id';

		return h('button', {
			key: item.id,
			type: 'button',
			...(canEditDrawer ? { [idAttr]: item.id } : {}),
			...(isDragging ? {
				'data-pakki-nav-shift-y': String(shiftY),
				'data-pakki-nav-shift-delay': String(shiftDelayMs),
			} : {}),
			className: cx(
				mobileStyles.popoverItem,
				listSource === 'more' && mobileStyles.moreFolderChildItem,
				canEditDrawer && mobileStyles.popoverItemDraggable,
				isPlaceholder && mobileStyles.popoverItemPlaceholder,
				isDragging && !navDrag.isSettling && mobileStyles.popoverItemShiftActive,
				navDrag.isSettling && mobileStyles.popoverItemSettling,
			),
			style: isDragging
				? {
					transform: shiftY !== 0 ? `translate3d(0, ${shiftY}px, 0)` : 'translate3d(0, 0, 0)',
					transitionDelay: `${shiftDelayMs}ms`,
				}
				: undefined,
			onPointerEnter: item.to
				? (ev: ReactPointerEvent<HTMLButtonElement>) => {
					if (!ev.pointerType || ev.pointerType === 'mouse') {
						prefetchPakkiRouteOnHover(item.to!);
					}
				}
				: undefined,
			onPointerLeave: item.to ? () => cancelPakkiRouteOnHover(item.to!) : undefined,
			onPointerDown: (canEditDrawer || item.to)
				? (ev: ReactPointerEvent<HTMLButtonElement>) => {
					if (item.to && !ev.metaKey && !ev.ctrlKey && !ev.altKey) {
						if (!ev.pointerType || ev.pointerType === 'mouse') {
							if (ev.button === 0) prefetchPakkiRoute(item.to);
						} else {
							prefetchPakkiRouteChunks(item.to);
						}
					}
					if (canEditDrawer) navDrag.startPress(listSource, item, ev);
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
		h('i', { className: item.icon }),
		h('span', { className: shellStyles.navLabel }, item.label),
		item.indicated && h('span', { className: shellStyles.navDot, style: { position: 'static', marginLeft: 'auto' } }),
		);
	};

	const renderMoreFolder = (item: PakkiNavItem) => {
		const shift = drawerMotion.shifts[item.id];
		const isPlaceholder = Boolean(shift?.isPlaceholder);
		const shiftY = shift?.offsetY ?? 0;
		const shiftDelayMs = shift?.delayMs ?? 0;
		const isMoreIntoTarget = canEditDrawer && navDrag.dropTarget?.kind === 'moreInto';
		const moreChildren = item.children ?? [];
		const moreTrailingY = moreMotion?.trailingShift.offsetY ?? 0;

		return h('div', {
			key: item.id,
			'data-pakki-drawer-more': 'true',
			'data-pakki-drawer-more-open': moreOpen ? 'true' : 'false',
			...(canEditDrawer ? { 'data-pakki-drawer-nav-id': item.id } : {}),
			...(isDragging ? {
				'data-pakki-nav-shift-y': String(shiftY),
				'data-pakki-nav-shift-delay': String(shiftDelayMs),
			} : {}),
			className: cx(
				mobileStyles.moreFolderWrap,
				isPlaceholder && mobileStyles.popoverItemPlaceholder,
				isDragging && !navDrag.isSettling && mobileStyles.popoverItemShiftActive,
				navDrag.isSettling && mobileStyles.popoverItemSettling,
			),
			style: isDragging
				? {
					transform: shiftY !== 0 ? `translate3d(0, ${shiftY}px, 0)` : 'translate3d(0, 0, 0)',
					transitionDelay: `${shiftDelayMs}ms`,
				}
				: undefined,
		},
		h('button', {
			type: 'button',
			'data-pakki-drawer-more-header': 'true',
			'aria-expanded': moreOpen,
			className: cx(
				mobileStyles.popoverItem,
				canEditDrawer && mobileStyles.popoverItemDraggable,
				isMoreIntoTarget && mobileStyles.moreFolderDropTarget,
			),
			onPointerDown: canEditDrawer
				? (ev: ReactPointerEvent<HTMLButtonElement>) => {
					navDrag.startPress('drawer', item, ev);
				}
				: undefined,
			onClick: (ev: MouseEvent<HTMLButtonElement>) => {
				if (navDrag.shouldSuppressClick()) {
					ev.preventDefault();
					return;
				}
				handleToggleMore();
			},
		},
		h('i', { className: item.icon }),
		h('span', { className: shellStyles.navLabel }, item.label),
		!moreOpen && item.indicated && h('span', { className: shellStyles.navDot, style: { position: 'static' } }),
		h('i', {
			className: cx(
				'ti ti-chevron-down',
				mobileStyles.moreFolderChevron,
				moreOpen && mobileStyles.moreFolderChevronOpen,
			),
		}),
		),
		h('div', {
			className: cx(
				mobileStyles.moreAccordion,
				moreOpen && mobileStyles.moreAccordionOpen,
			),
			inert: !moreOpen ? true : undefined,
		},
		h('div', {
			className: cx(
				mobileStyles.moreAccordionInner,
				isMoreIntoTarget && moreChildren.length === 0 && mobileStyles.moreFolderDropTarget,
			),
			'data-pakki-drawer-more-body': moreOpen ? 'true' : undefined,
			style: isDragging && moreOpen && moreTrailingY > 0
				? { paddingBottom: `${4 + moreTrailingY}px` }
				: undefined,
		},
		moreChildren.length === 0
			? h('div', { className: mobileStyles.moreEmptyHint }, i18n.ts.nothing)
			: moreChildren.map((child) => renderDrawerNavButton(child, 'more')),
		),
		),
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
		style: isDragging && trailingShiftY > 0
			? { paddingBottom: `calc(24px + ${trailingShiftY}px + env(safe-area-inset-bottom, 0px))` }
			: undefined,
		role: isOpen ? 'dialog' : undefined,
		tabIndex: isOpen ? -1 : undefined,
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
					'data-pakki-profile-self': currentUser.username,
					className: cx(shellStyles.accountPill, mobileStyles.drawerAccountPill),
					'aria-label': `${i18n.ts.account}: @${currentUser.username}`,
					'aria-expanded': accountSwitcherOpen,
					onClick: handleToggleAccountSwitcher,
				},
				h('img', {
					src: resolvePakkiStaticAvatarUrl(currentUser.avatarUrl, Boolean(snapshot.useStaticAvatars), actions.getStaticImageUrl) ?? currentUser.avatarUrl,
					alt: currentUser.name ?? currentUser.username,
					'data-pakki-profile-part': 'avatar',
					className: shellStyles.accountAvatar,
				}),
				h('div', { className: shellStyles.accountMeta },
					h('span', { className: shellStyles.accountName, 'data-pakki-profile-part': 'name' }, currentUser.name && currentUser.name !== '' ? currentUser.name : currentUser.username),
					h('span', { className: shellStyles.accountHandle, 'data-pakki-profile-part': 'acct' }, `@${currentUser.username}`),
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
						src: resolvePakkiStaticAvatarUrl(acc.avatarUrl ?? currentUser.avatarUrl, Boolean(snapshot.useStaticAvatars), actions.getStaticImageUrl) ?? (acc.avatarUrl ?? currentUser.avatarUrl),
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
						onPointerEnter: () => prefetchPakkiRouteOnHover('/settings/accounts'),
						onPointerDown: () => prefetchPakkiRoute('/settings/accounts'),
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
					onPointerEnter: () => prefetchPakkiRouteOnHover(`/@${currentUser.username}/following`),
					onPointerDown: () => prefetchPakkiRoute(`/@${currentUser.username}/following`),
					onClick: () => navigatePath(`/@${currentUser.username}/following`),
				},
				h('span', { className: mobileStyles.drawerStatNum }, String(currentUser.followingCount)),
				h('span', { className: mobileStyles.drawerStatLabel }, i18n.ts.following),
				),
				h('button', {
					type: 'button',
					className: mobileStyles.drawerStatBtn,
					onPointerEnter: () => prefetchPakkiRouteOnHover(`/@${currentUser.username}/followers`),
					onPointerDown: () => prefetchPakkiRoute(`/@${currentUser.username}/followers`),
					onClick: () => navigatePath(`/@${currentUser.username}/followers`),
				},
				h('span', { className: mobileStyles.drawerStatNum }, String(currentUser.followersCount)),
				h('span', { className: mobileStyles.drawerStatLabel }, i18n.ts.followers),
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

	drawerNavItems.length > 0 && h('div', {
		className: mobileStyles.popoverSection,
		'data-pakki-drawer-list': 'true',
	},
	drawerNavItems.map((item) => (
		item.id === PAKKI_NAV_MORE_ID || item.children
			? renderMoreFolder(item)
			: renderDrawerNavButton(item, 'drawer')
	)),
	),

	h('div', {
		className: cx(
			mobileStyles.popoverSection,
			isDragging && !navDrag.isSettling && mobileStyles.popoverItemShiftActive,
			navDrag.isSettling && mobileStyles.popoverItemSettling,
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
	},
	h('div', { className: mobileStyles.popoverHeading }, i18n.ts.switchUi),
	h(PakkiUiSwitcher, {
		currentMode: snapshot.uiMode,
		onSelect: actions.switchUi,
	}),
	h('button', {
		type: 'button',
		className: mobileStyles.popoverItem,
		onClick: ev => {
			onDismiss();
			void actions.toggleDarkMode(ev.currentTarget);
		},
	},
	h('i', { className: snapshot.darkMode ? 'ti ti-sun' : 'ti ti-moon' }),
	h('span', null, `${i18n.ts._pakki.toggleTheme} (${snapshot.darkMode ? i18n.ts.light : i18n.ts.dark})`),
	),
	h('div', { className: mobileStyles.drawerContrastLabel }, i18n.ts._pakki.pakkiContrastSetting),
	h('div', {
		className: componentStyles.uiSegmented,
		role: 'group',
		'aria-label': i18n.ts._pakki.pakkiContrastSetting,
		'data-pakki-drawer-contrast': 'true',
	}, ([
		{ value: 'high', label: i18n.ts._pakki.pakkiContrastHigh },
		{ value: 'medium', label: i18n.ts._pakki.pakkiContrastMedium },
		{ value: 'low', label: i18n.ts._pakki.pakkiContrastLow },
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
