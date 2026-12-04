/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useMemo, useState } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { i18n, tr } from '@/core/i18n.js';
import { showToast } from '@/core/overlay.js';
import { pk } from '@/core/pakki-copy.js';
import { commitPref, usePref } from '@/core/preferences.js';
import { navigateTo } from '@/core/router.js';
import { patchAccount, useSession } from '@/core/session.js';
import { Button, SectionCard, Select, Switch } from '@/ui/index.js';
import { CenterLoading, formatBytes, normalizeApiError } from '@/views/settings/helpers.js';
import styles from '@/views/settings/settings.module.scss';
import widgetStyles from '@/views/settings/settings-widgets.module.scss';

const ROOT_FOLDER_SENTINEL = '__root__';

export const DriveSection = memo(({ subParam }: { subParam?: string }) => {
	const { account: me } = useSession();
	const uploadFolder = usePref('uploadFolder');
	const keepOriginalFilename = usePref('keepOriginalFilename');

	const [driveInfo, setDriveInfo] = useState<{ capacity: number; usage: number } | null>(null);
	const [folders, setFolders] = useState<Misskey.entities.DriveFolder[]>([]);
	const [extraFolder, setExtraFolder] = useState<Misskey.entities.DriveFolder | null>(null);
	const [loading, setLoading] = useState(true);
	const [saving, setSaving] = useState(false);

	const loadDrive = async () => {
		setLoading(true);
		try {
			const [info, rootFolders] = await Promise.all([
				pakkiApi<{ capacity: number; usage: number }>('drive'),
				pakkiApi<Misskey.entities.DriveFolder[]>('drive/folders', { limit: 100 }),
			]);
			setDriveInfo(info);
			setFolders(Array.isArray(rootFolders) ? rootFolders : []);
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setLoading(false);
		}
	};

	useEffect(() => {
		if (!me) return;
		void loadDrive();
	}, [me?.id]);

	useEffect(() => {
		if (!uploadFolder || folders.some((f) => f.id === uploadFolder)) {
			setExtraFolder(null);
			return;
		}
		let alive = true;
		void pakkiApi<Misskey.entities.DriveFolder>('drive/folders/show', { folderId: uploadFolder })
			.then((folder) => { if (alive && folder) setExtraFolder(folder); })
			.catch(() => { if (alive) setExtraFolder(null); });
		return () => { alive = false; };
	}, [uploadFolder, folders]);

	const folderOptions = useMemo(() => {
		const list = [...folders];
		if (extraFolder && !list.some((f) => f.id === extraFolder.id)) {
			list.unshift(extraFolder);
		}
		return [
			{ value: ROOT_FOLDER_SENTINEL, label: tr(i18n.ts.none, 'Root folder (Default)') },
			...list.map((f) => ({ value: f.id, label: f.name })),
		];
	}, [folders, extraFolder]);

	if (!me) return null;
	if (loading) return <CenterLoading />;

	const capacity = driveInfo?.capacity ?? 0;
	const usage = driveInfo?.usage ?? 0;
	const pct = capacity > 0 ? Math.min(100, Math.round((usage / capacity) * 100)) : 0;

	const updateAccountDriveFlag = async (payload: Record<string, unknown>) => {
		setSaving(true);
		try {
			const updated = await pakkiApi<Misskey.entities.MeDetailed>('i/update', payload);
			patchAccount(updated);
			showToast(tr(i18n.ts.saved, 'Saved'), 'success');
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setSaving(false);
		}
	};

	return (
		<div className={styles.stack}>
			<SectionCard
				title={tr(i18n.ts.drive, 'Drive Storage')}
				icon="cloud"
				actions={(
					<div className={styles.row}>
						<Button size="sm" icon="refresh" onClick={() => void loadDrive()}>
							{tr(i18n.ts.reload, 'Refresh')}
						</Button>
						<Button size="sm" variant="primary" icon="folder" onClick={() => navigateTo('/my/drive')}>
							{tr(i18n.ts.drive, 'Open Drive')}
						</Button>
					</div>
				)}
			>
				<div className={styles.stack}>
					<div className={widgetStyles.quotaTrack}>
						<div className={widgetStyles.quotaFill} style={{ width: `${pct}%` }} />
					</div>
					<div className={widgetStyles.quotaMeta}>
						<span>{pk(`已使用 ${formatBytes(usage)} (${pct}%)`, `${formatBytes(usage)} used (${pct}%)`, `${formatBytes(usage)} 使用済み (${pct}%)`)}</span>
						<span>
							{capacity > 0
								? pk(
									`剩余 ${formatBytes(Math.max(0, capacity - usage))} / 共 ${formatBytes(capacity)}`,
									`${formatBytes(Math.max(0, capacity - usage))} free of ${formatBytes(capacity)}`,
									`空き ${formatBytes(Math.max(0, capacity - usage))} / 合計 ${formatBytes(capacity)}`,
								)
								: pk('无限制', 'Unlimited', '無制限')}
						</span>
					</div>
					{subParam === 'cleaner' && (
						<span className={styles.mutedText}>
							{pk('直接在网盘中管理大文件或未使用的上传文件。', 'Manage large or unused uploads directly inside Drive.', 'サイズが大きいファイルや未使用のファイルはドライブ内で直接管理できます。')}
						</span>
					)}
				</div>
			</SectionCard>

			<SectionCard title={tr(i18n.ts.upload, 'Upload Defaults')} icon="upload">
				<div className={styles.stack}>
					<Select
						label={tr(i18n.ts.uploadFolder, 'Default Upload Folder')}
						value={uploadFolder ?? ROOT_FOLDER_SENTINEL}
						options={folderOptions}
						onChange={(next) => {
							commitPref('uploadFolder', next === ROOT_FOLDER_SENTINEL ? null : next);
							showToast(tr(i18n.ts.saved, 'Saved'), 'success');
						}}
					/>
					<Switch
						label={tr(i18n.ts.keepOriginalFilename, 'Keep original file extension and filename')}
						checked={keepOriginalFilename}
						onChange={(next) => commitPref('keepOriginalFilename', next)}
					/>
					<Switch
						label={i18n.ts.alwaysMarkSensitive}
						checked={Boolean(me.alwaysMarkNsfw)}
						disabled={saving}
						onChange={(next) => void updateAccountDriveFlag({ alwaysMarkNsfw: next })}
					/>
					<Switch
						label={tr(i18n.ts.enableAutoSensitive, 'Auto-detect sensitive images on upload')}
						checked={Boolean(me.autoSensitive)}
						disabled={saving}
						onChange={(next) => void updateAccountDriveFlag({ autoSensitive: next })}
					/>
				</div>
			</SectionCard>
		</div>
	);
});
