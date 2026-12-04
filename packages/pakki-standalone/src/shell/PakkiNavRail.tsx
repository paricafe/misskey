/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { i18n } from '@/core/i18n.js';
import type { PakkiBridgeActions, PakkiNavItem, PakkiOverlayState, PakkiSnapshot } from '@/core/types.js';
import { cx } from '@/shell/h.js';
import { isPakkiPeerRoute, isRouteActive, runPakkiNavAction } from '@/shell/layout-rules.js';
import accountStyles from '@/shell/pakki-account-pill.module.scss';
import styles from '@/shell/pakki-shell.module.scss';
import { Icon } from '@/ui/index.js';
import type { PakkiNavDragController } from '@/shell/use-pakki-nav-drag.js';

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

	return (
		<aside
			className={cx(styles.leftRail, compact && styles.leftRailCompact, editElevated && styles.leftRailEditing)}
			aria-label={i18n.ts.menu}
		>
			<div className={styles.railTop}>
				<div className={styles.brandRow}>
					<button
						type="button"
						className={styles.brandButton}
						aria-label={snapshot.instanceName}
						title={snapshot.instanceName}
						onClick={(ev) => actions.openInstanceMenu(ev.currentTarget)}
					>
						<img src={snapshot.instanceIconUrl} alt="" className={styles.brandIcon} />
						{!compact && <span className={styles.brandName}>{snapshot.instanceName}</span>}
					</button>
				</div>

				<nav className={styles.navList} aria-label={i18n.ts.menu} data-pakki-nav-list="true">
					{snapshot.navPrimary.map((item) => {
						const active = item.to ? isRouteActive(snapshot.fullPath, item.to, item.exact) : false;
						const isDraggedSource = navDrag.active?.source === 'primary' && navDrag.active.item.id === item.id;

						return (
							<button
								key={item.id}
								type="button"
								data-pakki-nav-id={item.id}
								className={cx(
									styles.navItem,
									compact && styles.navItemCompact,
									active && styles.navItemActive,
									canReorder && styles.navItemDraggable,
									isDraggedSource && styles.navItemDragging,
								)}
								aria-label={item.label}
								aria-current={active ? 'page' : undefined}
								title={compact ? item.label : undefined}
								onPointerDown={canReorder
									? (ev: ReactPointerEvent<HTMLButtonElement>) => navDrag.startPress('primary', item, ev)
									: undefined}
								onClick={(ev: MouseEvent<HTMLButtonElement>) => {
									if (navDrag.shouldSuppressClick()) {
										ev.preventDefault();
										return;
									}
									handleItemClick(item, ev.currentTarget);
								}}
							>
								<span className={styles.navIconWrap}>
									<Icon name={item.icon} />
									{item.badge
										? <span className={styles.navBadge}>{item.badge}</span>
										: item.indicated
											? <span className={styles.navDot} />
											: null}
								</span>
								{!compact && <span className={styles.navLabel}>{item.label}</span>}
							</button>
						);
					})}
					{navDrag.dropTarget?.kind === 'primary' && (
						<div
							key="primary-drop-line"
							className={styles.navDropLine}
							data-pakki-drop-line="true"
							aria-hidden={true}
							style={{
								transform: `translate3d(0, ${Math.round(navDrag.dropTarget.indicatorY)}px, 0)`,
							}}
						/>
					)}
				</nav>

				{snapshot.user && (
					<button
						type="button"
						className={cx(styles.postCta, compact && styles.postCtaCompact)}
						aria-label={i18n.ts.note}
						data-testid="open-post-form"
						title={compact ? i18n.ts.note : undefined}
						onClick={() => void actions.openCompose()}
					>
						<Icon name="feather" />
						{!compact && <span>{i18n.ts.note}</span>}
					</button>
				)}
			</div>

			<div className={styles.railBottom}>
				{snapshot.user
					? (
						<button
							type="button"
							className={cx(accountStyles.accountPill, compact && accountStyles.accountPillCompact, drawerOpen && accountStyles.accountPillActive)}
							aria-label={`${i18n.ts.account}: @${snapshot.user.username}`}
							aria-expanded={drawerOpen}
							data-pakki-drawer-trigger="true"
							onClick={() => onSetOverlay(drawerOpen ? { kind: 'none' } : { kind: 'drawer' })}
						>
							<span className={accountStyles.accountAvatarWrap}>
								<img
									src={snapshot.user.avatarUrl}
									alt={snapshot.user.name ?? snapshot.user.username}
									className={accountStyles.accountAvatar}
								/>
								{snapshot.hasSecondaryUnread && <span className={styles.navDot} />}
							</span>
							{!compact && (
								<div className={accountStyles.accountMeta}>
									<span className={accountStyles.accountName}>
										{snapshot.user.name && snapshot.user.name !== '' ? snapshot.user.name : snapshot.user.username}
									</span>
									<span className={accountStyles.accountHandle}>{`@${snapshot.user.username}`}</span>
								</div>
							)}
						</button>
					)
					: (
						<div className={styles.visitorAuthActions}>
							<button
								type="button"
								aria-label={i18n.ts.login}
								title={compact ? i18n.ts.login : undefined}
								className={styles.visitorBtnPrimary}
								onClick={() => void actions.openSignin()}
							>
								{compact ? <Icon name="login-2" /> : i18n.ts.login}
							</button>
							{snapshot.allowSignup && !compact && (
								<button
									type="button"
									className={styles.visitorBtnGhost}
									onClick={() => void actions.openSignup()}
								>
									{i18n.ts.signup}
								</button>
							)}
						</div>
					)}
			</div>
		</aside>
	);
});
