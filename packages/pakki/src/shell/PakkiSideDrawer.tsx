/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { i18n } from '@/core/i18n.js';
import { getPakkiCopy } from '@/core/pakki-copy.js';
import type { PakkiBridgeActions, PakkiContrastLevel, PakkiNavItem, PakkiSnapshot, PakkiStoredAccount } from '@/core/types.js';
import { cx } from '@/shell/h.js';
import { runPakkiNavAction } from '@/shell/layout-rules.js';
import { groupSecondaryNavItems } from '@/shell/nav-model.js';
import { Icon, useDialogFocusTrap } from '@/ui/index.js';
import accountStyles from '@/shell/pakki-account-pill.module.scss';
import componentStyles from '@/shell/pakki-components.module.scss';
import mobileStyles from '@/shell/pakki-mobile.module.scss';
import shellStyles from '@/shell/pakki-shell.module.scss';
import { PakkiUiSwitcher } from '@/shell/PakkiUiSwitcher.js';
import type { PakkiNavDragController } from '@/shell/use-pakki-nav-drag.js';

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

	useDialogFocusTrap({
		active: isOpen,
		containerRef: drawerRef,
		zIndex: 0,
	});

	useEffect(() => {
		const el = drawerRef.current;
		if (!el || !isOpen) return;
		const blurTouchButton = () => {
			const activeEl = window.document.activeElement;
			if (activeEl instanceof HTMLButtonElement && el.contains(activeEl)) {
				activeEl.blur();
			}
		};
		const onTouchPointerEnd = (ev: PointerEvent) => {
			if (ev.pointerType !== 'mouse') {
				window.requestAnimationFrame(blurTouchButton);
			}
		};
		el.addEventListener('pointerup', onTouchPointerEnd, { passive: true });
		el.addEventListener('pointercancel', onTouchPointerEnd, { passive: true });
		el.addEventListener('scroll', blurTouchButton, { passive: true });
		return () => {
			el.removeEventListener('pointerup', onTouchPointerEnd);
			el.removeEventListener('pointercancel', onTouchPointerEnd);
			el.removeEventListener('scroll', blurTouchButton);
		};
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

	const canEditNav = isOpen && Boolean(currentUser) && snapshot.viewport !== 'mobile';
	const canEditMobileNav = isOpen && Boolean(currentUser) && snapshot.viewport === 'mobile';
	const dragOverRemove = canEditNav && navDrag.dropTarget?.kind === 'drawer';

	const renderDrawerNavButton = (item: PakkiNavItem, source: 'secondary' | 'mobileDrawer') => {
		const isMobileItem = source === 'mobileDrawer';
		const canDrag = isMobileItem ? canEditMobileNav : canEditNav;
		const isDraggedSource = navDrag.active?.source === source && navDrag.active.item.id === item.id;
		const dragAttr = canDrag
			? (isMobileItem ? { 'data-pakki-mobile-drawer-nav-id': item.id } : { 'data-pakki-drawer-nav-id': item.id })
			: {};

		return (
			<button
				key={item.id}
				type="button"
				{...dragAttr}
				className={cx(
					mobileStyles.popoverItem,
					canDrag && mobileStyles.popoverItemDraggable,
					isDraggedSource && mobileStyles.popoverItemDragging,
				)}
				onPointerDown={canDrag
					? (ev: ReactPointerEvent<HTMLButtonElement>) => navDrag.startPress(source, item, ev)
					: undefined}
				onClick={(ev: MouseEvent<HTMLButtonElement>) => {
					if (navDrag.shouldSuppressClick()) {
						ev.preventDefault();
						return;
					}
					handleItemClick(item, ev.currentTarget);
				}}
			>
				<Icon name={item.icon} />
				<span className={shellStyles.navLabel}>{item.label}</span>
				{item.indicated && <span className={shellStyles.navDot} style={{ position: 'static', marginLeft: 'auto' }} />}
			</button>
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

	return (
		<aside
			ref={drawerRef}
			className={cx(
				mobileStyles.sideDrawer,
				!isRevealed && mobileStyles.sideDrawerClosed,
				dragOverRemove && mobileStyles.sideDrawerDropTarget,
			)}
			role={isOpen ? 'dialog' : undefined}
			aria-modal={isOpen || undefined}
			aria-hidden={!isRevealed || undefined}
			aria-label={i18n.ts.menu}
			data-pakki-drawer="true"
			data-pakki-drawer-open={isOpen ? 'true' : 'false'}
			tabIndex={isOpen ? -1 : undefined}
			inert={!isOpen ? true : undefined}
		>
			{currentUser
				? (
					<>
						<div data-pakki-account-switcher="true">
							<button
								type="button"
								className={cx(accountStyles.accountPill, mobileStyles.drawerAccountPill)}
								aria-label={`${i18n.ts.account}: @${currentUser.username}`}
								aria-expanded={accountSwitcherOpen}
								onClick={handleToggleAccountSwitcher}
							>
								<img
									src={currentUser.avatarUrl}
									alt={currentUser.name ?? currentUser.username}
									className={accountStyles.accountAvatar}
								/>
								<div className={accountStyles.accountMeta}>
									<span className={accountStyles.accountName}>
										{currentUser.name && currentUser.name !== '' ? currentUser.name : currentUser.username}
									</span>
									<span className={accountStyles.accountHandle}>{`@${currentUser.username}`}</span>
								</div>
								<Icon
									name="chevron-down"
									className={cx(
										mobileStyles.drawerAccountChevron,
										accountSwitcherOpen && mobileStyles.drawerAccountChevronOpen,
									)}
								/>
							</button>
							<div
								className={cx(
									mobileStyles.accountAccordion,
									accountSwitcherOpen && mobileStyles.accountAccordionOpen,
								)}
								data-pakki-account-accordion={accountSwitcherOpen ? 'open' : 'closed'}
								inert={!accountSwitcherOpen ? true : undefined}
							>
								<div className={mobileStyles.accountAccordionInner}>
									{visibleAccounts.map((acc) => (
										<button
											key={`${acc.host}/${acc.id}`}
											type="button"
											className={mobileStyles.accountRow}
											onClick={() => {
												if (acc.isCurrent) {
													setAccountSwitcherOpen(false);
													return;
												}
												void actions.switchStoredAccount(acc.host, acc.id, acc.needsSignin, acc.username);
											}}
										>
											<img
												src={acc.avatarUrl ?? currentUser.avatarUrl}
												alt={acc.name ?? acc.username}
												className={mobileStyles.accountRowAvatar}
											/>
											<div className={mobileStyles.accountRowMeta}>
												<span className={mobileStyles.accountRowName}>
													{acc.name && acc.name !== '' ? acc.name : acc.username}
												</span>
												<span className={mobileStyles.accountRowHandle}>{`@${acc.username}`}</span>
											</div>
											{acc.isCurrent && <Icon name="check" className={mobileStyles.accountRowCurrentMark} />}
										</button>
									))}
									<div className={mobileStyles.accountAccordionDivider} />
									<button
										type="button"
										className={mobileStyles.accountRow}
										onClick={async () => {
											await actions.addExistingAccount();
											await refreshAccounts();
										}}
									>
										<Icon name="user-plus" />
										<span>{`${i18n.ts.addAccount} (${i18n.ts.existingAccount})`}</span>
									</button>
									{snapshot.allowSignup && (
										<button
											type="button"
											className={mobileStyles.accountRow}
											onClick={async () => {
												await actions.createAdditionalAccount();
												await refreshAccounts();
											}}
										>
											<Icon name="plus" />
											<span>{i18n.ts.createAccount}</span>
										</button>
									)}
									<button
										type="button"
										className={mobileStyles.accountRow}
										onClick={() => navigatePath('/settings/accounts')}
									>
										<Icon name="users" />
										<span>{i18n.ts.manageAccounts}</span>
									</button>
								</div>
							</div>
						</div>
						<div className={mobileStyles.drawerStats}>
							<button
								type="button"
								className={mobileStyles.drawerStatBtn}
								onClick={() => navigatePath(`/@${currentUser.username}/following`)}
							>
								<span className={mobileStyles.drawerStatNum}>{String(currentUser.followingCount)}</span>
								<span className={mobileStyles.drawerStatLabel}>{i18n.ts.followingCount}</span>
							</button>
							<button
								type="button"
								className={mobileStyles.drawerStatBtn}
								onClick={() => navigatePath(`/@${currentUser.username}/followers`)}
							>
								<span className={mobileStyles.drawerStatNum}>{String(currentUser.followersCount)}</span>
								<span className={mobileStyles.drawerStatLabel}>{i18n.ts.followersCount}</span>
							</button>
						</div>
					</>
				)
				: (
					<div className={shellStyles.visitorAuthActions} style={{ marginBottom: '12px' }}>
						<button
							type="button"
							className={shellStyles.visitorBtnPrimary}
							onClick={() => {
								onDismiss();
								void actions.openSignin();
							}}
						>
							{i18n.ts.login}
						</button>
						{snapshot.allowSignup && (
							<button
								type="button"
								className={shellStyles.visitorBtnGhost}
								onClick={() => {
									onDismiss();
									void actions.openSignup();
								}}
							>
								{i18n.ts.signup}
							</button>
						)}
					</div>
				)}

			{snapshot.viewport === 'mobile'
				? snapshot.navMobileDrawer.length > 0 && (
					<div className={mobileStyles.popoverSection} data-pakki-mobile-drawer-list="true">
						{snapshot.navMobileDrawer.map((item) => renderDrawerNavButton(item, 'mobileDrawer'))}
						{navDrag.dropTarget?.kind === 'mobileDrawer' && (
							<div
								key="mobile-drawer-drop-line"
								className={shellStyles.navDropLine}
								data-pakki-drop-line="true"
								aria-hidden={true}
								style={{
									transform: `translate3d(0, ${Math.round(navDrag.dropTarget.indicatorY)}px, 0)`,
								}}
							/>
						)}
					</div>
				)
				: groupSecondaryNavItems(snapshot.navSecondary).map((groupItems, groupIdx) => (
					<div key={`drawer-sec-${groupIdx}`} className={mobileStyles.popoverSection}>
						{groupItems.map((item) => renderDrawerNavButton(item, 'secondary'))}
					</div>
				))}

			<div className={mobileStyles.popoverSection}>
				<div className={mobileStyles.popoverHeading}>{i18n.ts.switchUi}</div>
				<PakkiUiSwitcher currentMode={snapshot.uiMode} onSelect={actions.switchUi} />
				<button
					type="button"
					className={mobileStyles.popoverItem}
					onClick={() => {
						onDismiss();
						void actions.toggleDarkMode();
					}}
				>
					<Icon name={snapshot.darkMode ? 'sun' : 'moon'} />
					<span>{`${i18n.ts._pakki.toggleTheme} (${snapshot.darkMode ? i18n.ts.light : i18n.ts.dark})`}</span>
				</button>
				<div className={mobileStyles.drawerContrastLabel}>{getPakkiCopy('pakkiContrastSetting')}</div>
				<div
					className={componentStyles.uiSegmented}
					role="group"
					aria-label={getPakkiCopy('pakkiContrastSetting')}
					data-pakki-drawer-contrast="true"
				>
					{([
						{ value: 'high', label: getPakkiCopy('pakkiContrastHigh') },
						{ value: 'medium', label: getPakkiCopy('pakkiContrastMedium') },
						{ value: 'low', label: getPakkiCopy('pakkiContrastLow') },
					] as const satisfies ReadonlyArray<{ value: PakkiContrastLevel; label: string }>).map((option) => (
						<button
							key={option.value}
							type="button"
							className={cx(componentStyles.uiSegButton, snapshot.pakkiContrast === option.value && componentStyles.uiSegActive)}
							aria-pressed={snapshot.pakkiContrast === option.value}
							data-pakki-contrast-option={option.value}
							onClick={() => actions.setPakkiContrast(option.value)}
						>
							{option.label}
						</button>
					))}
				</div>
				{snapshot.viewport !== 'mobile' && (
					<button
						type="button"
						className={mobileStyles.popoverItem}
						onClick={() => {
							onToggleWide();
							onDismiss();
						}}
					>
						<Icon name={wideOverride ? 'columns' : 'arrows-horizontal'} />
						<span>{i18n.ts._pakki.wideView}</span>
					</button>
				)}
			</div>
		</aside>
	);
});
