/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState } from 'react';
import { usePakkiCopy, usePakkiOverlay, usePakkiPreferences, usePakkiSession } from '../../core/context.js';
import viewStyles from '../views.module.scss';
import collectionsStyles from '../collections/collections.module.scss';
import styles from './settings.module.scss';
import type { PakkiVisibility } from '../../core/preferences.js';

export function PrivacyNotificationsPanel() {
	const { store: session, state: sessionState } = usePakkiSession();
	const { store: prefs, state: prefState } = usePakkiPreferences();
	const { store: overlay } = usePakkiOverlay();
	const { t } = usePakkiCopy();
	const me = sessionState.account;

	const [isLocked, setIsLocked] = useState(Boolean(me?.isLocked));
	const [autoAcceptFollowed, setAutoAcceptFollowed] = useState(Boolean(me?.autoAcceptFollowed));
	const [isExplorable, setIsExplorable] = useState(me?.isExplorable ?? true);
	const [hideOnlineStatus, setHideOnlineStatus] = useState(Boolean(me?.hideOnlineStatus));
	const [saving, setSaving] = useState(false);

	useEffect(() => {
		setIsLocked(Boolean(me?.isLocked));
		setAutoAcceptFollowed(Boolean(me?.autoAcceptFollowed));
		setIsExplorable(me?.isExplorable ?? true);
		setHideOnlineStatus(Boolean(me?.hideOnlineStatus));
	}, [me?.autoAcceptFollowed, me?.hideOnlineStatus, me?.id, me?.isExplorable, me?.isLocked]);

	if (!me) return null;

	const savePrivacy = async () => {
		if (saving) return;
		setSaving(true);
		try {
			await session.getClient().request('i/update', {
				isLocked,
				autoAcceptFollowed,
				isExplorable,
				hideOnlineStatus,
			});
			await session.refresh();
			overlay.toast(t('settingsSavedToast'), 'success');
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Save failed', 'error');
		} finally {
			setSaving(false);
		}
	};

	return (
		<div className={styles.panelBody} data-pakki-settings-panel="privacy">
			<div className={styles.groupCard}>
				<div className={styles.settingRow}>
					<span className={styles.settingTitle}>{t('settingsDefaultVisibilityLabel')}</span>
					<select
						className={collectionsStyles.selectInput}
						style={{ width: 'auto' }}
						value={prefState.defaultVisibility}
						onChange={(ev) => prefs.updatePreferences({ defaultVisibility: ev.target.value as PakkiVisibility })}
					>
						<option value="public">Public</option>
						<option value="home">Home</option>
						<option value="followers">Followers</option>
						<option value="specified">Direct</option>
					</select>
				</div>

				<label className={styles.settingRow}>
					<span className={styles.settingTitle}>{t('settingsLockedLabel')}</span>
					<input type="checkbox" checked={isLocked} onChange={(ev) => setIsLocked(ev.target.checked)} />
				</label>

				<label className={styles.settingRow}>
					<span className={styles.settingTitle}>{t('settingsAutoAcceptFollowed')}</span>
					<input type="checkbox" checked={autoAcceptFollowed} onChange={(ev) => setAutoAcceptFollowed(ev.target.checked)} />
				</label>

				<label className={styles.settingRow}>
					<span className={styles.settingTitle}>{t('settingsExplorable')}</span>
					<input type="checkbox" checked={isExplorable} onChange={(ev) => setIsExplorable(ev.target.checked)} />
				</label>

				<label className={styles.settingRow}>
					<span className={styles.settingTitle}>{t('settingsHideOnline')}</span>
					<input type="checkbox" checked={hideOnlineStatus} onChange={(ev) => setHideOnlineStatus(ev.target.checked)} />
				</label>

				<div>
					<button
						type="button"
						className={viewStyles.primaryActionBtn}
						disabled={saving}
						onClick={() => void savePrivacy()}
					>
						{saving ? t('loading') : t('save')}
					</button>
				</div>
			</div>
		</div>
	);
}
