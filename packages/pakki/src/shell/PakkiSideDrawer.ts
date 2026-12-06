/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
	cancelPakkiWaapi,
	recordPakkiInteractionOrigin,
	runPakkiWaapi,
	spawnPakkiTapRipple,
	usePakkiAnimated,
} from '../core/pakki-choreography.js';
import { getPakkiCopy } from '../core/pakki-copy.js';
import { i18n } from '../core/runtime.js';
import { cx, Fragment, h } from './h.js';
import { runPakkiNavAction } from './layout-rules.js';
import { PakkiUiSwitcher } from './PakkiUiSwitcher.js';
import shellStyles from './pakki-shell.module.scss';
import componentStyles from './pakki-components.module.scss';
import mobileStyles from './pakki-mobile.module.scss';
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
	const handleItemClick = useCallback((item: PakkiNavItem, anchorEl: HTMLElement | null, ev?: MouseEvent<HTMLButtonElement>) => {
		recordPakkiInteractionOrigin(ev ?? anchorEl);
		spawnPakkiTapRipple(anchorEl, ev, { animated: snapshot.animation });
		onDismiss();
		if (item.to) {
			actions.navigate(item.to, { mode: 'push' });
			return;
		}
		if (item.actionId) {
			runPakkiNavAction(item.actionId, actions, anchorEl);
		}
	}, [actions, onDismiss, snapshot.animation]);

	const navigatePath = useCallback((path: string, ev?: MouseEvent<HTMLElement>) => {
		recordPakkiInteractionOrigin(ev);
		onDismiss();
		actions.navigate(path, { mode: 'push' });
	}, [actions, onDismiss]);

	const currentUser = snapshot.user;
	const animated = usePakkiAnimated(snapshot.animation);
	const drawerRef = useRef<HTMLElement | null>(null);
	const drawerListRef = useRef<HTMLDivElement | null>(null);
	const wasOpenRef = useRef(false);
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

	const canEditDrawer = isOpen && Boolean(currentUser);
	const isDragging = navDrag.active != null;
	const dragOverRemove = canEditDrawer && navDrag.dropTarget?.kind === 'drawerRemove';
	const drawerNavItems = snapshot.viewport === 'mobile' ? snapshot.navMobileDrawer : snapshot.navSecondary;
	const drawerMotion = navDrag.motion.drawer;
	const trailingShiftY = drawerMotion.trailingShift.offsetY;
	const trailingDelayMs = drawerMotion.trailingShift.delayMs;

	useLayoutEffect(() => {
		const prev = wasOpenRef.current;
		wasOpenRef.current = isOpen;
		if (!isOpen || prev || !animated || isDragging) return;
		const listEl = drawerListRef.current;
		if (!listEl) return;
		const items = Array.from(listEl.querySelectorAll<HTMLElement>('button'));
		const anims: Animation[] = [];
		items.forEach((btn, idx) => {
			const anim = runPakkiWaapi(btn, [
				{ opacity: 0.01, transform: 'translate3d(-12px, 0, 0) scale(0.98)' },
				{ opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
			], {
				duration: 240,
				delay: Math.min(idx, 8) * 22,
				easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
			});
			if (anim) anims.push(anim);
		});
		return () => {
			for (const a of anims) cancelPakkiWaapi(a);
		};
	}, [animated, isDragging, isOpen]);

	const renderDrawerNavButton = (item: PakkiNavItem) => {
		const shift = drawerMotion.shifts[item.id];
		const isPlaceholder = Boolean(shift?.isPlaceholder);
		const shiftY = shift?.offsetY ?? 0;
		const shiftDelayMs = shift?.delayMs ?? 0;

		return h('button', {
			key: item.id,
			type: 'button',
			...(canEditDrawer ? { 'data-pakki-drawer-nav-id': item.id } : {}),
			...(isDragging ? {
				'data-pakki-nav-shift-y': String(shiftY),
				'data-pakki-nav-shift-delay': String(shiftDelayMs),
			} : {}),
			className: cx(
				mobileStyles.popoverItem,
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
			onPointerDown: canEditDrawer
				? (ev: ReactPointerEvent<HTMLButtonElement>) => navDrag.startPress('drawer', item, ev)
				: undefined,
			onClick: (ev: MouseEvent<HTMLButtonElement>) => {
				if (navDrag.shouldSuppressClick()) {
					ev.preventDefault();
					return;
				}
				handleItemClick(item, ev.currentTarget, ev);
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
		style: isDragging && trailingShiftY > 0
			? { paddingBottom: `calc(24px + ${trailingShiftY}px + env(safe-area-inset-bottom, 0px))` }
			: undefined,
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
						onClick: (ev: MouseEvent<HTMLButtonElement>) => {
							spawnPakkiTapRipple(ev.currentTarget, ev, { animated });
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
					onClick: (ev: MouseEvent<HTMLButtonElement>) => navigatePath(`/@${currentUser.username}/following`, ev),
				},
				h('span', { className: mobileStyles.drawerStatNum }, String(currentUser.followingCount)),
				h('span', { className: mobileStyles.drawerStatLabel }, i18n.ts.followingCount),
				),
				h('button', {
					type: 'button',
					className: mobileStyles.drawerStatBtn,
					onClick: (ev: MouseEvent<HTMLButtonElement>) => navigatePath(`/@${currentUser.username}/followers`, ev),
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

	drawerNavItems.length > 0 && h('div', {
		ref: drawerListRef,
		className: mobileStyles.popoverSection,
		'data-pakki-drawer-list': 'true',
	},
	drawerNavItems.map((item) => renderDrawerNavButton(item)),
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
		onClick: (ev: MouseEvent<HTMLButtonElement>) => {
			spawnPakkiTapRipple(ev.currentTarget, ev, { animated });
			actions.setPakkiContrast(option.value);
		},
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
