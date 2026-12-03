/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { usePakkiCopy, usePakkiOverlay, usePakkiSession } from '../../core/context.js';
import { switchPakkiRuntimeMode } from '../../core/preferences.js';
import viewStyles from '../views.module.scss';
import collectionsStyles from '../collections/collections.module.scss';
import styles from './settings.module.scss';

export function AccountsPanel() {
	const { store: session, state: sessionState } = usePakkiSession();
	const { store: overlay } = usePakkiOverlay();
	const { t } = usePakkiCopy();
	const activeId = sessionState.account?.id ?? null;

	const handleSwitch = async (accountId: string) => {
		if (accountId === activeId) return;
		try {
			await session.switchAccount(accountId);
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Switch failed', 'error');
		}
	};

	return (
		<div className={styles.panelBody} data-pakki-settings-panel="accounts">
			<div className={styles.groupCard}>
				<div className={collectionsStyles.rowActions}>
					<button
						type="button"
						className={viewStyles.primaryActionBtn}
						data-pakki-settings-add-account="true"
						onClick={() => overlay.openSignInDialog()}
					>
						{t('settingsAddAccountBtn')}
					</button>
					{activeId ? (
						<button
							type="button"
							className={viewStyles.secondaryActionBtn}
							data-pakki-settings-signout="true"
							onClick={() => session.signOut()}
						>
							{t('settingsSignOutBtn')}
						</button>
					) : null}
				</div>

				{sessionState.accounts.map((acc) => {
					const isActive = acc.id === activeId;
					return (
						<div key={acc.id} className={collectionsStyles.itemCard} data-pakki-stored-account={acc.id}>
							<div style={{ display: 'inline-flex', alignItems: 'center', gap: '10px' }}>
								{acc.avatarUrl ? (
									<img
										src={acc.avatarUrl}
										alt=""
										style={{ width: '36px', height: '36px', borderRadius: '999px', objectFit: 'cover' }}
									/>
								) : null}
								<div className={collectionsStyles.itemMain}>
									<span className={collectionsStyles.itemTitle}>{acc.name || acc.username}</span>
									<span className={collectionsStyles.itemMeta}>@{acc.username}</span>
								</div>
							</div>
							{isActive ? (
								<span className={viewStyles.subtleBadge}>{t('settingsSwitchAccountActive')}</span>
							) : (
								<button
									type="button"
									className={viewStyles.secondaryActionBtn}
									data-pakki-switch-account={acc.id}
									onClick={() => void handleSwitch(acc.id)}
								>
									{t('switchAccount')}
								</button>
							)}
						</div>
					);
				})}
			</div>

			<div className={styles.groupCard}>
				<div className={styles.settingMeta}>
					<span className={styles.settingTitle}>{t('settingsSwitchUniversalBtn')}</span>
					<span className={styles.settingDesc}>{t('settingsSwitchUniversalDesc')}</span>
				</div>
				<div>
					<button
						type="button"
						className={viewStyles.secondaryActionBtn}
						data-pakki-switch-universal="true"
						onClick={() => switchPakkiRuntimeMode('universal')}
					>
						<i className="ti ti-external-link" aria-hidden="true" />
						<span>{t('settingsSwitchUniversalBtn')}</span>
					</button>
				</div>
			</div>
		</div>
	);
}
