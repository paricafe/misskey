/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { pakkiApi } from '@/core/api.js';
import { i18n, tr } from '@/core/i18n.js';
import { confirmDialog, showToast } from '@/core/overlay.js';
import { getPakkiCopy, pk } from '@/core/pakki-copy.js';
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

	const [profileName, setProfileName] = useState(() => getPakkiPreferencesProfile().name || pk('Pakki 默认配置', 'Pakki Default', 'Pakki デフォルト'));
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
		showToast(pk('已保存配置文件名', 'Profile name saved', 'プロファイル名を保存しました'), 'success');
	};

	const saveToCloud = async () => {
		if (!me) return;
		const name = profileName.trim() || pk('Pakki 默认配置', 'Pakki Default', 'Pakki デフォルト');
		renamePakkiPreferencesProfile(name);
		setBusy(true);
		try {
			const snapshot = sanitizePreferencesProfile(getPakkiPreferencesProfile());
			await pakkiApi('i/registry/set', {
				scope: [...BACKUP_SCOPE],
				key: name,
				value: snapshot,
			});
			showToast(pk(`已将配置“${name}”备份到云端`, `Saved profile "${name}" to cloud`, `プロファイル「${name}」をクラウドに保存しました`), 'success');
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
				showToast(pk(`已恢复配置“${key}”`, `Restored profile "${key}"`, `プロファイル「${key}」を復元しました`), 'success');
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
		const ok = await confirmDialog(i18n.tsx._preferencesBackups.deleteConfirm({ name: key }), tr(i18n.ts.delete, 'Delete Backup'));
		if (!ok) return;
		setBusy(true);
		try {
			await pakkiApi('i/registry/remove', { scope: [...BACKUP_SCOPE], key });
			setCloudKeys((prev) => prev.filter((k) => k !== key));
			if (selectedDetail?.key === key) setSelectedDetail(null);
			showToast(pk('已删除云端备份', 'Cloud backup deleted', 'クラウドバックアップを削除しました'), 'info');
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
		showToast(pk('已导出偏好设置 JSON', 'Exported preferences JSON', '設定の JSON をエクスポートしました'), 'success');
	};

	const handleImportLocal = async (ev: ChangeEvent<HTMLInputElement>) => {
		const file = ev.target.files?.[0];
		ev.target.value = '';
		if (!file) return;
		try {
			const parsed = JSON.parse(await file.text()) as PakkiPreferencesProfile;
			const applied = importPakkiPreferencesProfile(sanitizePreferencesProfile(parsed));
			setProfileName(applied.name || pk('已导入配置', 'Imported', 'インポート済み'));
			showToast(pk('已导入本地偏好配置文件', 'Imported local preferences profile', 'ローカル設定プロファイルをインポートしました'), 'success');
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		}
	};

	const resetLocal = async () => {
		const ok = await confirmDialog(
			pk('确定将所有客户端偏好设置重置为默认值吗？', 'Reset all client preferences to defaults?', 'すべてのクライアント設定を初期値にリセットしますか？'),
			tr(i18n.ts.reset, 'Reset Preferences'),
		);
		if (!ok) return;
		const fresh = resetPakkiPreferencesProfile();
		setProfileName(fresh.name || pk('Pakki 默认配置', 'Pakki Default', 'Pakki デフォルト'));
		showToast(pk('已将偏好设置重置为默认值', 'Preferences reset to defaults', '設定を初期値にリセットしました'), 'info');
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
								label={i18n.ts._preferencesProfile.profileName}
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
					title={pk(`云端配置文件 (${cloudKeys.length})`, `Cloud Profiles (${cloudKeys.length})`, `クラウドプロファイル (${cloudKeys.length})`)}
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
						<span className={styles.mutedText}>
							{pk('clientPreferencesProfiles 下暂无云端备份。', 'No cloud backups saved under clientPreferencesProfiles.', 'clientPreferencesProfiles に保存されたクラウドバックアップはありません。')}
						</span>
					) : (
						<div className={styles.stackSm}>
							{cloudKeys.map((key) => (
								<div key={key} className={styles.listCard}>
									<div className={styles.rowBetween}>
										<strong>{key}</strong>
										<div className={styles.row}>
											<Button size="sm" icon="info-circle" disabled={busy} onClick={() => void inspectOrRestoreCloud(key, false)}>
												{i18n.ts.details}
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
							<strong>{pk(`正在查看：${selectedDetail.key}`, `Inspecting: ${selectedDetail.key}`, `詳細表示: ${selectedDetail.key}`)}</strong>
							<KeyValueRow label={i18n.ts.updatedAt} value={<TimeText time={selectedDetail.updatedAt} mode="detail" />} />
							<KeyValueRow label={pk('已存储键数', 'Keys stored', '保存キー数')} value={Object.keys(selectedDetail.value?.preferences ?? {}).length} />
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
	const [swStatus, setSwStatus] = useState<string>(() => pk('尚未检查', 'Not checked yet', '未確認'));

	const checkForUpdates = async () => {
		setChecking(true);
		try {
			if (!window.navigator.serviceWorker) {
				setSwStatus(pk('当前浏览器环境不支持 Service Worker', 'Service Worker unavailable in this browser context', 'このブラウザ環境では Service Worker を利用できません'));
				return;
			}
			const regs = await window.navigator.serviceWorker.getRegistrations();
			if (regs.length === 0) {
				setSwStatus(pk('未找到活动中的 Service Worker 注册', 'No active Service Worker registration found', '有効な Service Worker の登録が見つかりません'));
			} else {
				await Promise.all(regs.map((r) => r.update()));
				setSwStatus(pk(`已检查 ${regs.length} 个 Service Worker 注册`, `Checked ${regs.length} Service Worker registration(s)`, `${regs.length} 件の Service Worker 登録を確認しました`));
			}
			showToast(pk('更新检查完成', 'Update check complete', '更新の確認が完了しました'), 'info');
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
					<KeyValueRow label={pk('Pakki 界面版本', 'Pakki UI Version', 'Pakki UI バージョン')} value={PAKKI_VERSION} monospace />
					<KeyValueRow label={pk('服务器软件版本', 'Server Software Version', 'サーバーソフトウェアバージョン')} value={instance.version || i18n.ts.unknown} monospace />
					<KeyValueRow label={pk('Service Worker 状态', 'Service Worker', 'Service Worker')} value={swStatus} />
					<div className={styles.row}>
						<Button variant="primary" icon="refresh" loading={checking} onClick={() => void checkForUpdates()}>
							{pk('检查更新', 'Check Updates', '更新を確認')}
						</Button>
						<Button icon="rotate-clockwise" onClick={() => window.location.reload()}>
							{pk('重新加载应用', 'Reload App', 'アプリを再読み込み')}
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
		showToast(getPakkiCopy(granted ? 'persistStorageGranted' : 'persistStorageDeclined'), granted ? 'success' : 'info');
	};

	return (
		<div className={styles.stack}>
			<SectionCard title={pk('开发者与账号工具', 'Developer & Account Tools', '開発者・アカウントツール')} icon="compass">
				<div className={styles.row}>
					<Button size="sm" icon="database" onClick={() => navigateTo('/registry')}>{i18n.ts.registry}</Button>
					<Button size="sm" icon="terminal-2" onClick={() => navigateTo('/debug')}>{pk('调试视图', 'Debug View', 'デバッグビュー')}</Button>
					<Button size="sm" icon="code" onClick={() => navigateTo('/scratchpad')}>{i18n.ts.scratchpad}</Button>
					<Button size="sm" icon="eye" onClick={() => navigateTo('/preview')}>{pk('MFM 预览', 'MFM Preview', 'MFM プレビュー')}</Button>
					<Button size="sm" icon="trophy" onClick={() => navigateTo('/my/achievements')}>{i18n.ts.achievements}</Button>
				</div>
			</SectionCard>

			<SectionCard title={pk('存储与诊断', 'Storage & Diagnostics', 'ストレージと診断')} icon="database">
				<div className={styles.stack}>
					<div className={styles.rowBetween}>
						<span>{i18n.ts._settings.settingsPersistence_title}</span>
						<StatusBadge tone={persisted ? 'success' : 'neutral'}>
							{persisted === null
								? pk('不支持', 'Unsupported', '非対応')
								: persisted
									? pk('已授予', 'Granted', '許可済み')
									: pk('尽力持久化', 'Best Effort', '通常管理')}
						</StatusBadge>
					</div>
					{persisted === false && (
						<div className={styles.row}>
							<Button size="sm" variant="tonal" onClick={() => void requestPersist()}>
								{getPakkiCopy('persistStorageAction')}
							</Button>
						</div>
					)}
				</div>
			</SectionCard>

			<SectionCard title={tr(i18n.ts.experimental, 'Experimental & Advanced')} icon="adjustments">
				<div className={styles.stack}>
					<Select<'app' | 'appWithShift' | 'native'>
						label={i18n.ts._contextMenu.title}
						value={contextMenu}
						onChange={(next) => commitPref('contextMenu', next)}
						options={[
							{ value: 'app', label: i18n.ts._contextMenu.app },
							{ value: 'appWithShift', label: i18n.ts._contextMenu.appWithShift },
							{ value: 'native', label: i18n.ts._contextMenu.native },
						]}
					/>
					<Switch
						label={tr(i18n.ts.useBlurEffectForModal, 'Backdrop blur on modals')}
						checked={blurModal}
						onChange={(next) => commitPref('useBlurEffectForModal', next)}
					/>
					<Switch
						label={i18n.ts._settings.enableHighQualityImagePlaceholders}
						checked={highQualityPlaceholder}
						onChange={(next) => commitPref('enableHighQualityImagePlaceholders', next)}
					/>
					<Switch
						label={tr(i18n.ts.showClipButtonInNoteFooter, 'Show Clip action on note footer')}
						checked={showClipFooter}
						onChange={(next) => commitPref('showClipButtonInNoteFooter', next)}
					/>
					<Switch
						label={i18n.ts._settings.expandUrlPreviewAutomatically}
						checked={expandUrlPreview}
						onChange={(next) => commitPref('expandUrlPreviewAutomatically', next)}
					/>
					<Switch
						label={i18n.ts._settings.makeEveryTextElementsSelectable}
						checked={makeSelectable}
						onChange={(next) => commitPref('makeEveryTextElementsSelectable', next)}
					/>
					<Switch
						label={pk('显示帖文翻译按钮', 'Show note translate button', 'ノートに翻訳ボタンを表示')}
						checked={enableTranslate}
						onChange={(next) => commitPref('enableTranslateButton', next)}
					/>
					<Switch
						label={pk('跳过高开销帖文渲染', 'Skip heavy note rendering', '高負荷なノート描画をスキップ')}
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
						{pk('重置会将所有 Pakki 客户端偏好恢复为出厂默认值，不会影响你的服务器账号数据。', 'Reset restores all Pakki client preferences to factory defaults without altering your server account.', 'リセットすると、サーバー上のアカウントデータには影響せず、すべての Pakki クライアント設定が初期状態に戻ります。')}
					</InfoBanner>
					<div className={styles.row}>
						<Button
							variant="danger"
							icon="rotate-clockwise"
							onClick={async () => {
								const ok = await confirmDialog(
									pk('确定将所有客户端偏好设置重置为默认值吗？', 'Reset all client preferences to defaults?', 'すべてのクライアント設定を初期値にリセットしますか？'),
									tr(i18n.ts.reset, 'Reset Preferences'),
								);
								if (!ok) return;
								resetPakkiPreferencesProfile();
								showToast(pk('已重置客户端偏好设置', 'Client preferences reset', 'クライアント設定をリセットしました'), 'info');
							}}
						>
							{pk('重置全部偏好设置', 'Reset All Preferences', 'すべての設定をリセット')}
						</Button>
					</div>
				</div>
			</SectionCard>
		</div>
	);
});
