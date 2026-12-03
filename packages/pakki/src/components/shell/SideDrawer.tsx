/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { usePakkiCopy, usePakkiOverlay, usePakkiPreferences, usePakkiSession } from '../../core/context.js';
import { switchPakkiRuntimeMode } from '../../core/preferences.js';
import shellStyles from '../../styles/pakki-shell.module.scss';
import { saveOrderedSecondaryNav } from './nav-config.js';
import extras from './shell-extras.module.scss';
import { useNavDrag } from './useNavDrag.js';
import type { PakkiCopyKey } from '../../core/copy.js';
import type { PakkiContrastLevel, PakkiFontPreset } from '../../core/palette.js';
import type { PakkiNativeRouteId } from '../../core/route-registry.js';
import type { PakkiNavItemSpec } from './nav-config.js';
import type { RefObject } from 'react';

const CONTRAST_OPTIONS: readonly { level: PakkiContrastLevel; labelKey: PakkiCopyKey }[] = [
	{ level: 'high', labelKey: 'contrastHigh' },
	{ level: 'medium', labelKey: 'contrastMedium' },
	{ level: 'low', labelKey: 'contrastLow' },
];

const FONT_OPTIONS: readonly { preset: PakkiFontPreset; labelKey: PakkiCopyKey }[] = [
	{ preset: 'serif', labelKey: 'fontSerif' },
	{ preset: 'sans', labelKey: 'fontSans' },
	{ preset: 'system', labelKey: 'fontSystem' },
];

export function SideDrawer(props: {
	open: boolean;
	drawerRef: RefObject<HTMLDivElement | null>;
	secondaryItems: readonly PakkiNavItemSpec[];
	activeRouteId: PakkiNativeRouteId | null;
	onReorderSecondary: (nextIds: PakkiNativeRouteId[]) => void;
	onClose: () => void;
	onNavigate: (path: string, mode?: 'peer' | 'push') => void;
}) {
	const { store: session, state: sessionState } = usePakkiSession();
	const { store: prefsStore, state: prefsState } = usePakkiPreferences();
	const { store: overlay } = usePakkiOverlay();
	const { t, format } = usePakkiCopy();

	const drag = useNavDrag<PakkiNativeRouteId>({
		orderedIds: props.secondaryItems.map((i) => i.id),
		onReorder: (nextIds) => {
			saveOrderedSecondaryNav(nextIds);
			props.onReorderSecondary(nextIds);
		},
	});

	const handleSwitchAccount = async (accountId: string) => {
		const ok = await session.switchAccount(accountId);
		if (ok) {
			const acc = session.getSnapshot().account;
			if (acc) overlay.toast(format('accountSwitched', { name: acc.username }), 'success');
			props.onClose();
		}
	};

	const handleSignOut = async () => {
		const confirmed = await overlay.confirm({ message: t('signOutConfirm') });
		if (!confirmed) return;
		session.signOut();
		props.onClose();
		overlay.toast(t('signedOutToast'), 'info');
	};

	return (
		<>
			{props.open ? (
				<div
					className={extras.drawerBackdrop}
					data-pakki-drawer-backdrop="true"
					onClick={props.onClose}
				/>
			) : null}

			<aside
				ref={props.drawerRef}
				className={extras.drawerSheet}
				data-pakki-drawer="true"
				aria-hidden={!props.open}
				style={{
					visibility: props.open ? 'visible' : 'hidden',
					pointerEvents: props.open ? 'auto' : 'none',
				}}
			>
				<div className={shellStyles.brandHeader}>
					{sessionState.meta.iconUrl ? (
						<img src={sessionState.meta.iconUrl} alt="" className={shellStyles.brandIcon} />
					) : (
						<span className={shellStyles.brandMonogram}>
							{sessionState.meta.name.slice(0, 1).toUpperCase() || 'M'}
						</span>
					)}
					<div className={shellStyles.brandMeta}>
						<span className={shellStyles.brandTitle}>{sessionState.meta.name}</span>
						<span className={shellStyles.brandSub}>{t('standaloneBadge')}</span>
					</div>
					<button
						type="button"
						className={shellStyles.topBarIconBtn}
						aria-label={t('menuClose')}
						data-pakki-drawer-close="true"
						onClick={props.onClose}
					>
						<i className="ti ti-x" aria-hidden="true" />
					</button>
				</div>

				<section className={shellStyles.panel}>
					<p className={extras.drawerSectionTitle}>{t('accountSection')}</p>
					{sessionState.accounts.length > 0 ? (
						<div className={extras.accountChipList}>
							{sessionState.accounts.map((acc) => {
								const isCurrent = sessionState.account?.id === acc.id;
								return (
									<button
										key={acc.id}
										type="button"
										className={`${extras.accountChip} ${isCurrent ? extras.accountChipActive : ''}`}
										onClick={() => {
											if (!isCurrent) void handleSwitchAccount(acc.id);
										}}
									>
										{acc.avatarUrl ? <img src={acc.avatarUrl} alt="" className={extras.accountChipAvatar} /> : null}
										<span>{acc.name || acc.username} (@{acc.username})</span>
									</button>
								);
							})}
						</div>
					) : (
						<p className={shellStyles.stageLead}>{t('notSignedIn')}</p>
					)}

					<div className={shellStyles.actionRow}>
						<button
							type="button"
							className={shellStyles.controlBtn}
							onClick={() => {
								props.onClose();
								overlay.openSignInDialog();
							}}
						>
							<i className="ti ti-login" aria-hidden="true" />
							<span>{sessionState.account ? t('addAccount') : t('signIn')}</span>
						</button>
						{sessionState.account ? (
							<button type="button" className={shellStyles.controlBtn} onClick={() => void handleSignOut()}>
								<i className="ti ti-power" aria-hidden="true" />
								<span>{t('signOut')}</span>
							</button>
						) : null}
					</div>
				</section>

				<nav className={shellStyles.navList} aria-label="Secondary">
					{props.secondaryItems
						.filter((item) => !item.requiresAuth || Boolean(sessionState.account))
						.map((item) => {
							const active = props.activeRouteId === item.id;
							const isDragging = drag.draggingId === item.id;
							return (
								<a
									key={item.id}
									href={item.path}
									data-nav-drag-id={item.id}
									data-pakki-drawer-nav={item.id}
									className={`${shellStyles.navItem} ${active ? shellStyles.navItemActive : ''} ${isDragging ? extras.navItemDragging : ''}`}
									onPointerDown={(ev) => drag.onPointerDown(item.id, ev)}
									onPointerMove={drag.onPointerMove}
									onPointerUp={drag.onPointerUp}
									onPointerCancel={drag.onPointerCancel}
									onClick={(ev) => {
										ev.preventDefault();
										if (drag.consumeClickSuppression()) return;
										props.onNavigate(item.path, 'push');
									}}
								>
									<i className={`ti ${item.icon}`} aria-hidden="true" />
									<span>{t(item.labelKey)}</span>
								</a>
							);
						})}
				</nav>

				<section className={shellStyles.panel}>
					<button
						type="button"
						className={shellStyles.controlBtn}
						onClick={() => prefsStore.toggleDarkMode()}
					>
						<i className={`ti ${prefsState.darkMode ? 'ti-sun' : 'ti-moon'}`} aria-hidden="true" />
						<span>{prefsState.darkMode ? t('themeLight') : t('themeDark')}</span>
					</button>

					<p className={extras.drawerSectionTitle}>{t('contrastLabel')}</p>
					<div className={shellStyles.segmentedRow}>
						{CONTRAST_OPTIONS.map((opt) => (
							<button
								key={opt.level}
								type="button"
								className={`${shellStyles.segmentBtn} ${prefsState.contrast === opt.level ? shellStyles.segmentBtnActive : ''}`}
								onClick={() => prefsStore.setContrast(opt.level)}
							>
								{t(opt.labelKey)}
							</button>
						))}
					</div>

					<p className={extras.drawerSectionTitle}>{t('fontLabel')}</p>
					<div className={shellStyles.segmentedRow}>
						{FONT_OPTIONS.map((opt) => (
							<button
								key={opt.preset}
								type="button"
								className={`${shellStyles.segmentBtn} ${prefsState.font === opt.preset ? shellStyles.segmentBtnActive : ''}`}
								onClick={() => prefsStore.setFont(opt.preset)}
							>
								{t(opt.labelKey)}
							</button>
						))}
					</div>

					<button type="button" className={shellStyles.controlBtn} onClick={() => switchPakkiRuntimeMode('universal')}>
						<i className="ti ti-external-link" aria-hidden="true" />
						<span>{t('switchToUniversal')}</span>
					</button>
				</section>
			</aside>
		</>
	);
}
