/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState } from 'react';
import { uploadDriveFile } from '../../components/composer/composer-upload.js';
import { usePakkiCopy, usePakkiOverlay, usePakkiSession } from '../../core/context.js';
import viewStyles from '../views.module.scss';
import collectionsStyles from '../collections/collections.module.scss';
import styles from './settings.module.scss';
import type { ChangeEvent } from 'react';

export function ProfileSettingsPanel() {
	const { store: session, state: sessionState } = usePakkiSession();
	const { store: overlay } = usePakkiOverlay();
	const { t } = usePakkiCopy();
	const me = sessionState.account;

	const [name, setName] = useState(me?.name ?? '');
	const [description, setDescription] = useState(me?.description ?? '');
	const [location, setLocation] = useState(me?.location ?? '');
	const [avatarId, setAvatarId] = useState<string | null>(me?.avatarId ?? null);
	const [bannerId, setBannerId] = useState<string | null>(me?.bannerId ?? null);
	const [saving, setSaving] = useState(false);

	useEffect(() => {
		setName(me?.name ?? '');
		setDescription(me?.description ?? '');
		setLocation(me?.location ?? '');
		setAvatarId(me?.avatarId ?? null);
		setBannerId(me?.bannerId ?? null);
	}, [me?.avatarId, me?.bannerId, me?.description, me?.id, me?.location, me?.name]);

	if (!me) return null;

	const uploadProfileImage = async (kind: 'avatar' | 'banner', ev: ChangeEvent<HTMLInputElement>) => {
		const file = ev.target.files?.[0];
		if (!file) return;
		ev.target.value = '';
		try {
			const uploaded = await uploadDriveFile({ client: session.getClient(), file });
			if (kind === 'avatar') setAvatarId(uploaded.id);
			else setBannerId(uploaded.id);
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Upload failed', 'error');
		}
	};

	const handleSave = async () => {
		if (saving) return;
		setSaving(true);
		try {
			await session.getClient().request('i/update', {
				name: name.trim() || null,
				description: description.trim() || null,
				location: location.trim() || null,
				...(avatarId ? { avatarId } : {}),
				...(bannerId ? { bannerId } : {}),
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
		<div className={styles.panelBody} data-pakki-settings-panel="profile">
			<div className={styles.groupCard}>
				<label className={collectionsStyles.fieldLabel}>
					<span>{t('settingsProfileName')}</span>
					<input type="text" className={collectionsStyles.textInput} value={name} onChange={(ev) => setName(ev.target.value)} />
				</label>

				<label className={collectionsStyles.fieldLabel}>
					<span>{t('settingsProfileBio')}</span>
					<textarea className={collectionsStyles.textArea} value={description} onChange={(ev) => setDescription(ev.target.value)} />
				</label>

				<label className={collectionsStyles.fieldLabel}>
					<span>{t('settingsProfileLocation')}</span>
					<input type="text" className={collectionsStyles.textInput} value={location} onChange={(ev) => setLocation(ev.target.value)} />
				</label>

				<div className={collectionsStyles.rowActions}>
					<label className={viewStyles.secondaryActionBtn}>
						<span>{t('settingsProfileAvatarBtn')}</span>
						<input type="file" accept="image/*" style={{ display: 'none' }} onChange={(ev) => void uploadProfileImage('avatar', ev)} />
					</label>
					<label className={viewStyles.secondaryActionBtn}>
						<span>{t('settingsProfileBannerBtn')}</span>
						<input type="file" accept="image/*" style={{ display: 'none' }} onChange={(ev) => void uploadProfileImage('banner', ev)} />
					</label>
				</div>

				<div>
					<button
						type="button"
						className={viewStyles.primaryActionBtn}
						data-pakki-settings-profile-save="true"
						disabled={saving}
						onClick={() => void handleSave()}
					>
						{saving ? t('loading') : t('save')}
					</button>
				</div>
			</div>
		</div>
	);
}
