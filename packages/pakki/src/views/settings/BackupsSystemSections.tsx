/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { pakkiApi } from '@/core/api.js';
import { i18n, tr } from '@/core/i18n.js';
import { confirmDialog, showToast } from '@/core/overlay.js';
import { isPakkiLockedPrefKey, type PakkiPreferencesProfile } from '@/core/pakki-locks.js';
import {
	commitPref,
	getPakkiPreferencesProfile,
	importPakkiPreferencesProfile,
	renamePakkiPreferencesProfile,
	resetPakkiPreferencesProfile,
	setStoreVal,
	usePref,
	useStoreVal,
} from '@/core/preferences.js';
import { navigateTo } from '@/core/router.js';
import { PAKKI_VERSION, clearClientCache, getInstance, useSession } from '@/core/session.js';
import { TimeText } from '@/note/Primitives.js';
import { Button, Input, SectionCard, Select, Switch } from '@/ui/index.js';
import { CenterLoading, InfoBanner, KeyValueRow, StatusBadge, downloadTextFile, normalizeApiError, prefLockCaption } from '@/views/settings/helpers.js';
import styles from '@/views/settings/settings.module.scss';

const BACKUP_SCOPE = ['clientPreferencesProfiles'] as const;

type CloudBackupDetail = {
	key: string;
	updatedAt: string;
	value: PakkiPreferencesProfile;
};

function sanitizePreferencesProfile(profile: PakkiPreferencesProfile): PakkiPreferencesProfile {
	const { accounts: _omit, ...cleanProfile } = profile as PakkiPreferencesProfile & { accounts?: unknown };
	return cleanProfile;
}

export const PreferencesBackupsSection = memo(() => {
	const { account: me } = useSession();
	const autoBackup = useStoreVal('enablePreferencesAutoCloudBackup');
	const fileInputRef = useRef<HTMLInputElement | null>(null);

	const [profileName, setProfileName] = useState(() => getPakkiPreferencesProfile().name || 'Pakki Default');
	const [cloudKeys, setCloudKeys] = useState<string[]>([]);
	const [selectedDetail, setSelectedDetail] = useState<CloudBackupDetail | null>(null);
	const [loading, setLoading] = useState(true);
	const [busy, setBusy] = useState(false);

	const loadCloudKeys = useCallback(async () => {
		if (!me) {
			setLoading(false);
			return;
		}
		setLoading(true);
		try {
			const keys = await pakkiApi<string[]>('i/registry/keys', { scope: [...BACKUP_SCOPE] });
			setCloudKeys(Array.isArray(keys) ? keys : []);
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setLoading(false);
		}
	}, [me]);

	useEffect(() => {
		void loadCloudKeys();
	}, [loadCloudKeys]);

	const saveProfileName = () => {
		const trimmed = profileName.trim();
		renamePakkiPreferencesProfile(trimmed);
		showToast('Profile name saved', 'success');
	};

	const saveToCloud = async () => {
		if (!me) return;
		const name = profileName.trim() || 'Pakki Default';
		renamePakkiPreferencesProfile(name);
		setBusy(true);
		try {
			const snapshot = sanitizePreferencesProfile(getPakkiPreferencesProfile());
			await pakkiApi('i/registry/set', {
				scope: [...BACKUP_SCOPE],
				key: name,
				value: snapshot,
			});
			showToast(`Saved profile "${name}" to cloud`, 'success');
			await loadCloudKeys();
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setBusy(false);
		}
	};

	const inspectOrRestoreCloud = async (key: string, applyImmediately: boolean) => {
		setBusy(true);
		try {
			const detail = await pakkiApi<{ updatedAt: string; value: PakkiPreferencesProfile }>('i/registry/get-detail', {
				scope: [...BACKUP_SCOPE],
				key,
			});
			const cleanValue = sanitizePreferencesProfile(detail.value);
			if (applyImmediately) {
				const applied = importPakkiPreferencesProfile(cleanValue);
				setProfileName(applied.name || key);
				showToast(`Restored profile "${key}"`, 'success');
			} else {
				setSelectedDetail({ key, updatedAt: detail.updatedAt, value: cleanValue });
			}
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setBusy(false);
		}
	};

	const deleteCloudProfile = async (key: string) => {
		const ok = await confirmDialog(`Delete cloud backup "${key}"?`, tr(i18n.ts.delete, 'Delete Backup'));
		if (!ok) return;
		setBusy(true);
		try {
			await pakkiApi('i/registry/remove', { scope: [...BACKUP_SCOPE], key });
			setCloudKeys((prev) => prev.filter((k) => k !== key));
			if (selectedDetail?.key === key) setSelectedDetail(null);
			showToast('Cloud backup deleted', 'info');
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setBusy(false);
		}
	};

	const exportLocal = () => {
		const current = sanitizePreferencesProfile(getPakkiPreferencesProfile());
		const slug = (current.name || 'pakki-preferences').replace(/[^a-zA-Z0-9_-]+/g, '-');
		downloadTextFile(`${slug}.misskeypreferences`, JSON.stringify(current, null, 2));
		showToast('Exported preferences JSON', 'success');
	};

	const handleImportLocal = async (ev: ChangeEvent<HTMLInputElement>) => {
		const file = ev.target.files?.[0];
		ev.target.value = '';
		if (!file) return;
		try {
			const parsed = JSON.parse(await file.text()) as PakkiPreferencesProfile;
			const applied = importPakkiPreferencesProfile(sanitizePreferencesProfile(parsed));
			setProfileName(applied.name || 'Imported');
			showToast('Imported local preferences profile', 'success');
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		}
	};

	const resetLocal = async () => {
		const ok = await confirmDialog('Reset all client preferences to defaults?', tr(i18n.ts.reset, 'Reset Preferences'));
		if (!ok) return;
		const fresh = resetPakkiPreferencesProfile();
		setProfileName(fresh.name || 'Pakki Default');
		showToast('Preferences reset to defaults', 'info');
	};

	return (
		<div className={styles.stack}>
			<input
				ref={fileInputRef}
				type="file"
				accept=".json,.misskeypreferences,application/json"
				className={styles.hiddenFile}
				onChange={(ev) => void handleImportLocal(ev)}
			/>

			<SectionCard title={tr(i18n.ts.preferencesProfile, 'Active Profile')} icon="cloud-cog">
				<div className={styles.stack}>
					<div className={styles.row}>
						<div style={{ flex: 1, minWidth: 200 }}>
							<Input
								label="Profile Name"
								value={profileName}
								onChange={setProfileName}
								onEnter={saveProfileName}
							/>
						</div>
						<Button size="sm" icon="check" onClick={saveProfileName}>
							{tr(i18n.ts.rename, 'Save Name')}
						</Button>
					</div>
					<Switch
						label={tr(i18n.ts._preferencesBackup.autoBackup, 'Auto backup profile to server')}
						checked={autoBackup}
						onChange={(next) => setStoreVal('enablePreferencesAutoCloudBackup', next)}
					/>
					<div className={styles.row}>
						{me && (
							<Button variant="primary" icon="cloud-upload" loading={busy} onClick={() => void saveToCloud()}>
								{tr(i18n.ts._preferencesBackup.forceBackup, 'Save to Cloud')}
							</Button>
						)}
						<Button icon="download" onClick={exportLocal}>
							{tr(i18n.ts.export, 'Export JSON')}
						</Button>
						<Button icon="upload" onClick={() => fileInputRef.current?.click()}>
							{tr(i18n.ts.import, 'Import JSON')}
						</Button>
						<Button variant="danger" icon="rotate-clockwise" onClick={() => void resetLocal()}>
							{tr(i18n.ts.reset, 'Reset Defaults')}
						</Button>
					</div>
				</div>
			</SectionCard>

			{me && (
				<SectionCard
					title={`Cloud Profiles (${cloudKeys.length})`}
					icon="cloud"
					actions={(
						<Button size="sm" icon="refresh" onClick={() => void loadCloudKeys()}>
							{tr(i18n.ts.reload, 'Refresh')}
						</Button>
					)}
				>
					{loading ? (
						<CenterLoading />
					) : cloudKeys.length === 0 ? (
						<span className={styles.mutedText}>No cloud backups saved under clientPreferencesProfiles.</span>
					) : (
						<div className={styles.stackSm}>
							{cloudKeys.map((key) => (
								<div key={key} className={styles.listCard}>
									<div className={styles.rowBetween}>
										<strong>{key}</strong>
										<div className={styles.row}>
											<Button size="sm" icon="info-circle" disabled={busy} onClick={() => void inspectOrRestoreCloud(key, false)}>
												Inspect
											</Button>
											<Button size="sm" variant="primary" icon="download" disabled={busy} onClick={() => void inspectOrRestoreCloud(key, true)}>
												{tr(i18n.ts._preferencesBackup.restoreFromBackup, 'Apply')}
											</Button>
											<Button size="sm" variant="danger" icon="trash" iconOnly disabled={busy} onClick={() => void deleteCloudProfile(key)} />
										</div>
									</div>
								</div>
							))}
						</div>
					)}

					{selectedDetail && (
						<div className={styles.listCard} style={{ marginTop: 12 }}>
							<strong>Inspecting: {selectedDetail.key}</strong>
							<KeyValueRow label="Updated" value={<TimeText time={selectedDetail.updatedAt} mode="detail" />} />
							<KeyValueRow label="Keys stored" value={Object.keys(selectedDetail.value?.preferences ?? {}).length} />
						</div>
					)}
				</SectionCard>
			)}
		</div>
	);
});

export const UpdateSection = memo(() => {
	const instance = getInstance();
	const [checking, setChecking] = useState(false);
	const [clearing, setClearing] = useState(false);
	const [swStatus, setSwStatus] = useState<string>('Not checked yet');

	const checkForUpdates = async () => {
		setChecking(true);
		try {
			if (!window.navigator.serviceWorker) {
				setSwStatus('Service Worker unavailable in this browser context');
				return;
			}
			const regs = await window.navigator.serviceWorker.getRegistrations();
			if (regs.length === 0) {
				setSwStatus('No active Service Worker registration found');
			} else {
				await Promise.all(regs.map((r) => r.update()));
				setSwStatus(`Checked ${regs.length} Service Worker registration(s)`);
			}
			showToast('Update check complete', 'info');
		} catch (err) {
			setSwStatus(normalizeApiError(err));
		} finally {
			setChecking(false);
		}
	};

	const clearCache = async () => {
		setClearing(true);
		try {
			await clearClientCache();
		} finally {
			setClearing(false);
		}
	};

	return (
		<div className={styles.stack}>
			<SectionCard title={tr(i18n.ts.version, 'Client & Server Versions')} icon="refresh">
				<div className={styles.stack}>
					<KeyValueRow label="Pakki UI Version" value={PAKKI_VERSION} monospace />
					<KeyValueRow label="Server Software Version" value={instance.version || 'Unknown'} monospace />
					<KeyValueRow label="Service Worker" value={swStatus} />
					<div className={styles.row}>
						<Button variant="primary" icon="refresh" loading={checking} onClick={() => void checkForUpdates()}>
							Check Updates
						</Button>
						<Button icon="rotate-clockwise" onClick={() => window.location.reload()}>
							Reload App
						</Button>
						<Button variant="danger" icon="trash" loading={clearing} onClick={() => void clearCache()}>
							{tr(i18n.ts.clearCache, 'Clear Cache')}
						</Button>
					</div>
				</div>
			</SectionCard>
		</div>
	);
});

export const OtherSection = memo(() => {
	const enableTranslate = usePref('enableTranslateButton');
	const showClipFooter = usePref('showClipButtonInNoteFooter');
	const expandUrlPreview = usePref('expandUrlPreviewAutomatically');
	const makeSelectable = usePref('makeEveryTextElementsSelectable');
	const blurModal = usePref('useBlurEffectForModal');
	const highQualityPlaceholder = usePref('enableHighQualityImagePlaceholders');
	const contextMenu = usePref('contextMenu');
	const skipNoteRender = usePref('skipNoteRender');

	const [persisted, setPersisted] = useState<boolean | null>(null);

	useEffect(() => {
		if (window.isSecureContext && 'storage' in window.navigator) {
			void window.navigator.storage.persisted().then(setPersisted).catch(() => setPersisted(false));
		}
	}, []);

	const requestPersist = async () => {
		if (!window.isSecureContext || !('storage' in window.navigator)) return;
		const granted = await window.navigator.storage.persist().catch(() => false);
		setPersisted(granted);
		showToast(granted ? 'Persistent storage granted' : 'Browser declined persistent storage', granted ? 'success' : 'info');
	};

	return (
		<div className={styles.stack}>
			<SectionCard title="Developer & Account Tools" icon="compass">
				<div className={styles.row}>
					<Button size="sm" icon="database" onClick={() => navigateTo('/registry')}>Registry Browser</Button>
					<Button size="sm" icon="terminal-2" onClick={() => navigateTo('/debug')}>Debug View</Button>
					<Button size="sm" icon="code" onClick={() => navigateTo('/scratchpad')}>AiScript Scratchpad</Button>
					<Button size="sm" icon="eye" onClick={() => navigateTo('/preview')}>MFM Preview</Button>
					<Button size="sm" icon="trophy" onClick={() => navigateTo('/my/achievements')}>Achievements</Button>
				</div>
			</SectionCard>

			<SectionCard title="Storage & Diagnostics" icon="database">
				<div className={styles.stack}>
					<div className={styles.rowBetween}>
						<span>Persistent Storage</span>
						<StatusBadge tone={persisted ? 'success' : 'neutral'}>
							{persisted === null ? 'Unsupported' : persisted ? 'Granted' : 'Best Effort'}
						</StatusBadge>
					</div>
					{persisted === false && (
						<div className={styles.row}>
							<Button size="sm" variant="tonal" onClick={() => void requestPersist()}>
								Request Persistent Storage
							</Button>
						</div>
					)}
				</div>
			</SectionCard>

			<SectionCard title={tr(i18n.ts.experimental, 'Experimental & Advanced')} icon="adjustments">
				<div className={styles.stack}>
					<Select<'app' | 'appWithShift' | 'native'>
						label={tr(i18n.ts.contextMenu, 'Context menu behavior')}
						value={contextMenu}
						onChange={(next) => commitPref('contextMenu', next)}
						options={[
							{ value: 'app', label: 'Misskey / Pakki Menu' },
							{ value: 'appWithShift', label: 'App Menu (Hold Shift for Native)' },
							{ value: 'native', label: 'Browser Native Menu' },
						]}
					/>
					<Switch
						label={tr(i18n.ts.useBlurEffectForModal, 'Backdrop blur on modals')}
						checked={blurModal}
						onChange={(next) => commitPref('useBlurEffectForModal', next)}
					/>
					<Switch
						label={tr(i18n.ts.enableHighQualityImagePlaceholders, 'Blurhash image placeholders')}
						checked={highQualityPlaceholder}
						onChange={(next) => commitPref('enableHighQualityImagePlaceholders', next)}
					/>
					<Switch
						label={tr(i18n.ts.showClipButtonInNoteFooter, 'Show Clip action on note footer')}
						checked={showClipFooter}
						onChange={(next) => commitPref('showClipButtonInNoteFooter', next)}
					/>
					<Switch
						label={tr(i18n.ts.expandUrlPreviewAutomatically, 'Auto-expand URL previews')}
						checked={expandUrlPreview}
						onChange={(next) => commitPref('expandUrlPreviewAutomatically', next)}
					/>
					<Switch
						label="Make all UI text selectable"
						checked={makeSelectable}
						onChange={(next) => commitPref('makeEveryTextElementsSelectable', next)}
					/>
					<Switch
						label="Show note translate button"
						checked={enableTranslate}
						onChange={(next) => commitPref('enableTranslateButton', next)}
					/>
					<Switch
						label="Skip heavy note rendering"
						caption={prefLockCaption('skipNoteRender')}
						disabled={isPakkiLockedPrefKey('skipNoteRender')}
						checked={skipNoteRender}
						onChange={(next) => commitPref('skipNoteRender', next)}
					/>
				</div>
			</SectionCard>

			<SectionCard title={tr(i18n.ts.reset, 'Reset')} icon="alert-triangle">
				<div className={styles.stack}>
					<InfoBanner tone="warn">
						Reset restores all Pakki client preferences to factory defaults without altering your server account.
					</InfoBanner>
					<div className={styles.row}>
						<Button
							variant="danger"
							icon="rotate-clockwise"
							onClick={async () => {
								const ok = await confirmDialog('Reset all client preferences to defaults?', tr(i18n.ts.reset, 'Reset Preferences'));
								if (!ok) return;
								resetPakkiPreferencesProfile();
								showToast('Client preferences reset', 'info');
							}}
						>
							Reset All Preferences
						</Button>
					</div>
				</div>
			</SectionCard>
		</div>
	);
});
