/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useRef, useState, type ChangeEvent } from 'react';
import { pakkiApi, pakkiUploadFile } from '@/core/api.js';
import { i18n, tr } from '@/core/i18n.js';
import { confirmDialog, openDrivePicker, showToast } from '@/core/overlay.js';
import { pk } from '@/core/pakki-copy.js';
import { useSession } from '@/core/session.js';
import { Button, SectionCard } from '@/ui/index.js';
import { InfoBanner, normalizeApiError } from '@/views/settings/helpers.js';
import styles from '@/views/settings/settings.module.scss';

type ExportItem = {
	endpoint: string;
	label: string;
	description: string;
	icon: string;
};

type ImportItem = {
	endpoint: string;
	label: string;
	accept: string;
	icon: string;
};

function getExportItems(): ExportItem[] {
	return [
		{
			endpoint: 'i/export-notes',
			label: pk('导出帖文', 'Export Notes', 'ノートをエクスポート'),
			description: pk('将你的帖文打包为 JSON 存档保存到网盘。', 'Download your notes as JSON archive to Drive.', 'ノートを JSON アーカイブとしてドライブに保存します。'),
			icon: 'note',
		},
		{
			endpoint: 'i/export-following',
			label: pk('导出关注列表', 'Export Following', 'フォロー一覧をエクスポート'),
			description: pk('包含你所关注账号的 CSV 列表。', 'CSV list of accounts you follow.', 'フォロー中のアカウントの CSV リストです。'),
			icon: 'users',
		},
		{
			endpoint: 'i/export-mute',
			label: pk('导出已隐藏用户', 'Export Muted Users', 'ミュート中のユーザーをエクスポート'),
			description: pk('包含已隐藏账号的 CSV 列表。', 'CSV list of muted accounts.', 'ミュート中のアカウントの CSV リストです。'),
			icon: 'volume-off',
		},
		{
			endpoint: 'i/export-blocking',
			label: pk('导出已屏蔽用户', 'Export Blocked Users', 'ブロック中のユーザーをエクスポート'),
			description: pk('包含已屏蔽账号的 CSV 列表。', 'CSV list of blocked accounts.', 'ブロック中のアカウントの CSV リストです。'),
			icon: 'ban',
		},
		{
			endpoint: 'i/export-user-lists',
			label: pk('导出用户列表', 'Export User Lists', 'ユーザーリストをエクスポート'),
			description: pk('以 CSV 格式导出自定义用户列表。', 'CSV export of your custom user lists.', 'カスタムユーザーリストを CSV 形式でエクスポートします。'),
			icon: 'list',
		},
		{
			endpoint: 'i/export-antennas',
			label: pk('导出天线', 'Export Antennas', 'アンテナをエクスポート'),
			description: pk('以 JSON 格式导出天线配置。', 'JSON export of your antennas.', 'アンテナ設定を JSON 形式でエクスポートします。'),
			icon: 'antenna',
		},
		{
			endpoint: 'i/export-clips',
			label: pk('导出便签', 'Export Clips', 'クリップをエクスポート'),
			description: pk('以 JSON 格式导出便签及其帖文。', 'JSON export of your clips and notes.', 'クリップとノートを JSON 形式でエクスポートします。'),
			icon: 'paperclip',
		},
		{
			endpoint: 'i/export-favorites',
			label: pk('导出收藏', 'Export Favorites', 'お気に入りをエクスポート'),
			description: pk('以 JSON 格式导出已收藏的帖文。', 'JSON export of your favorited notes.', 'お気に入り登録したノートを JSON 形式でエクスポートします。'),
			icon: 'star',
		},
		{
			endpoint: 'i/export-data',
			label: pk('导出完整账号存档', 'Export Full Account Archive', 'アカウントの全アーカイブをエクスポート'),
			description: pk('将完整的 GDPR / ActivityPub 账号数据导出任务加入队列并保存至网盘。', 'Queues full GDPR / ActivityPub account export to Drive.', 'GDPR / ActivityPub 形式のアカウント全データをドライブへエクスポートするジョブを登録します。'),
			icon: 'package',
		},
	];
}

function getImportItems(): ImportItem[] {
	return [
		{ endpoint: 'i/import-following', label: pk('导入关注列表 (CSV)', 'Import Following (CSV)', 'フォロー一覧をインポート (CSV)'), accept: '.csv,text/csv', icon: 'users' },
		{ endpoint: 'i/import-muting', label: pk('导入已隐藏用户 (CSV)', 'Import Muted Users (CSV)', 'ミュート中のユーザーをインポート (CSV)'), accept: '.csv,text/csv', icon: 'volume-off' },
		{ endpoint: 'i/import-blocking', label: pk('导入已屏蔽用户 (CSV)', 'Import Blocked Users (CSV)', 'ブロック中のユーザーをインポート (CSV)'), accept: '.csv,text/csv', icon: 'ban' },
		{ endpoint: 'i/import-user-lists', label: pk('导入用户列表 (CSV)', 'Import User Lists (CSV)', 'ユーザーリストをインポート (CSV)'), accept: '.csv,text/csv', icon: 'list' },
		{ endpoint: 'i/import-antennas', label: pk('导入天线 (JSON)', 'Import Antennas (JSON)', 'アンテナをインポート (JSON)'), accept: '.json,application/json', icon: 'antenna' },
		{ endpoint: 'i/import-notes', label: pk('导入帖文 (JSON)', 'Import Notes (JSON)', 'ノートをインポート (JSON)'), accept: '.json,application/json', icon: 'note' },
	];
}

export const ImportExportSection = memo(() => {
	const { account: me } = useSession();
	const [busyEndpoint, setBusyEndpoint] = useState<string | null>(null);
	const fileInputRef = useRef<HTMLInputElement | null>(null);
	const [pendingImportItem, setPendingImportItem] = useState<ImportItem | null>(null);

	if (!me) return null;

	const exportItems = getExportItems();
	const importItems = getImportItems();

	const runExport = async (item: ExportItem) => {
		const ok = await confirmDialog(
			pk(
				`确定将“${item.label}”加入后台队列吗？生成的文件将出现在你的网盘中。`,
				`Queue background job for "${item.label}"? The resulting file will appear in your Drive.`,
				`「${item.label}」のバックグラウンド処理を開始しますか？完了後、ファイルがドライブに保存されます。`,
			),
			item.label,
		);
		if (!ok) return;
		setBusyEndpoint(item.endpoint);
		try {
			await pakkiApi(item.endpoint, {});
			showToast(
				pk(
					`已加入队列：${item.label}。完成后请查看网盘或通知。`,
					`Queued: ${item.label}. Check Drive or notifications when complete.`,
					`キューに追加しました: ${item.label}。完了後、ドライブまたは通知を確認してください。`,
				),
				'success',
			);
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setBusyEndpoint(null);
		}
	};

	const importFromDrive = async (item: ImportItem) => {
		const picked = await openDrivePicker(false);
		const file = picked[0];
		if (!file) return;
		setBusyEndpoint(item.endpoint);
		try {
			await pakkiApi(item.endpoint, { fileId: file.id });
			showToast(
				pk(
					`已将“${file.name}”加入导入队列`,
					`Import queued from "${file.name}"`,
					`「${file.name}」のインポートをキューに追加しました`,
				),
				'success',
			);
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setBusyEndpoint(null);
		}
	};

	const triggerUploadImport = (item: ImportItem) => {
		setPendingImportItem(item);
		if (fileInputRef.current) {
			fileInputRef.current.accept = item.accept;
			fileInputRef.current.click();
		}
	};

	const handleUploadImport = async (ev: ChangeEvent<HTMLInputElement>) => {
		const file = ev.target.files?.[0];
		ev.target.value = '';
		const item = pendingImportItem;
		setPendingImportItem(null);
		if (!file || !item) return;
		setBusyEndpoint(item.endpoint);
		try {
			const uploaded = await pakkiUploadFile(file);
			await pakkiApi(item.endpoint, { fileId: uploaded.id });
			showToast(
				pk(
					`已上传“${file.name}”并加入导入队列`,
					`Uploaded "${file.name}" and queued import`,
					`「${file.name}」をアップロードし、インポートをキューに追加しました`,
				),
				'success',
			);
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setBusyEndpoint(null);
		}
	};

	return (
		<div className={styles.stack}>
			<input
				ref={fileInputRef}
				type="file"
				className={styles.hiddenFile}
				onChange={(ev) => void handleUploadImport(ev)}
			/>

			<InfoBanner icon="package">
				{pk('导出任务会在服务器后台异步运行，完成后会将可下载文件保存到你的网盘。', 'Exports run asynchronously on the server and save downloadable files to your Drive.', 'エクスポートはサーバー上で非同期実行され、完了後にダウンロード可能なファイルがドライブに保存されます。')}
			</InfoBanner>

			<SectionCard title={tr(i18n.ts.export, 'Export Account Data')} icon="file-export">
				<div className={styles.stackSm}>
					{exportItems.map((item) => (
						<div key={item.endpoint} className={styles.listCard}>
							<div className={styles.rowBetween}>
								<div className={styles.listRowMeta}>
									<span className={styles.listRowTitle}>{item.label}</span>
									<span className={styles.listRowSub}>{item.description}</span>
								</div>
								<Button
									size="sm"
									icon={item.icon}
									loading={busyEndpoint === item.endpoint}
									disabled={busyEndpoint != null}
									onClick={() => void runExport(item)}
								>
									{tr(i18n.ts.export, 'Export')}
								</Button>
							</div>
						</div>
					))}
				</div>
			</SectionCard>

			<SectionCard title={tr(i18n.ts.import, 'Import Data')} icon="file-import">
				<div className={styles.stackSm}>
					{importItems.map((item) => (
						<div key={item.endpoint} className={styles.listCard}>
							<div className={styles.rowBetween}>
								<div className={styles.listRowMeta}>
									<span className={styles.listRowTitle}>{item.label}</span>
									<span className={styles.listRowSub}>{item.endpoint}</span>
								</div>
								<div className={styles.row}>
									<Button
										size="sm"
										icon="folder"
										loading={busyEndpoint === item.endpoint}
										disabled={busyEndpoint != null}
										onClick={() => void importFromDrive(item)}
									>
										{i18n.ts.fromDrive}
									</Button>
									<Button
										size="sm"
										variant="tonal"
										icon="upload"
										loading={busyEndpoint === item.endpoint}
										disabled={busyEndpoint != null}
										onClick={() => triggerUploadImport(item)}
									>
										{tr(i18n.ts.upload, 'Upload')}
									</Button>
								</div>
							</div>
						</div>
					))}
				</div>
			</SectionCard>
		</div>
	);
});
