/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useRef, useState, type ChangeEvent } from 'react';
import { pakkiApi, pakkiUploadFile } from '@/core/api.js';
import { i18n, tr } from '@/core/i18n.js';
import { confirmDialog, openDrivePicker, showToast } from '@/core/overlay.js';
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

const EXPORT_ITEMS: ExportItem[] = [
	{ endpoint: 'i/export-notes', label: 'Export Notes', description: 'Download your notes as JSON archive to Drive.', icon: 'note' },
	{ endpoint: 'i/export-following', label: 'Export Following', description: 'CSV list of accounts you follow.', icon: 'users' },
	{ endpoint: 'i/export-mute', label: 'Export Muted Users', description: 'CSV list of muted accounts.', icon: 'volume-off' },
	{ endpoint: 'i/export-blocking', label: 'Export Blocked Users', description: 'CSV list of blocked accounts.', icon: 'ban' },
	{ endpoint: 'i/export-user-lists', label: 'Export User Lists', description: 'CSV export of your custom user lists.', icon: 'list' },
	{ endpoint: 'i/export-antennas', label: 'Export Antennas', description: 'JSON export of your antennas.', icon: 'antenna' },
	{ endpoint: 'i/export-clips', label: 'Export Clips', description: 'JSON export of your clips and notes.', icon: 'paperclip' },
	{ endpoint: 'i/export-favorites', label: 'Export Favorites', description: 'JSON export of your favorited notes.', icon: 'star' },
	{ endpoint: 'i/export-data', label: 'Export Full Account Archive', description: 'Queues full GDPR / ActivityPub account export to Drive.', icon: 'package' },
];

const IMPORT_ITEMS: ImportItem[] = [
	{ endpoint: 'i/import-following', label: 'Import Following (CSV)', accept: '.csv,text/csv', icon: 'users' },
	{ endpoint: 'i/import-muting', label: 'Import Muted Users (CSV)', accept: '.csv,text/csv', icon: 'volume-off' },
	{ endpoint: 'i/import-blocking', label: 'Import Blocked Users (CSV)', accept: '.csv,text/csv', icon: 'ban' },
	{ endpoint: 'i/import-user-lists', label: 'Import User Lists (CSV)', accept: '.csv,text/csv', icon: 'list' },
	{ endpoint: 'i/import-antennas', label: 'Import Antennas (JSON)', accept: '.json,application/json', icon: 'antenna' },
	{ endpoint: 'i/import-notes', label: 'Import Notes (JSON)', accept: '.json,application/json', icon: 'note' },
];

export const ImportExportSection = memo(() => {
	const { account: me } = useSession();
	const [busyEndpoint, setBusyEndpoint] = useState<string | null>(null);
	const fileInputRef = useRef<HTMLInputElement | null>(null);
	const [pendingImportItem, setPendingImportItem] = useState<ImportItem | null>(null);

	if (!me) return null;

	const runExport = async (item: ExportItem) => {
		const ok = await confirmDialog(`Queue background job for "${item.label}"? The resulting file will appear in your Drive.`, item.label);
		if (!ok) return;
		setBusyEndpoint(item.endpoint);
		try {
			await pakkiApi(item.endpoint, {});
			showToast(`Queued: ${item.label}. Check Drive or notifications when complete.`, 'success');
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
			showToast(`Import queued from "${file.name}"`, 'success');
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
			showToast(`Uploaded "${file.name}" and queued import`, 'success');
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
				Exports run asynchronously on the server and save downloadable files to your Drive.
			</InfoBanner>

			<SectionCard title={tr(i18n.ts.export, 'Export Account Data')} icon="file-export">
				<div className={styles.stackSm}>
					{EXPORT_ITEMS.map((item) => (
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
					{IMPORT_ITEMS.map((item) => (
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
										From Drive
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
