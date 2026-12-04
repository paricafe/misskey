/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type * as Misskey from 'misskey-js';
import { pakkiApi, pakkiUploadFile } from '@/core/api.js';
import { i18n } from '@/core/i18n.js';
import { resolveDrivePicker, useOverlaySnapshot } from '@/core/overlay.js';
import { getPref } from '@/core/preferences.js';
import type { PakkiAttachedFile } from '@/core/types.js';
import styles from '@/modals/modals.module.scss';
import { cx } from '@/shell/h.js';

function mapDriveFile(file: Misskey.entities.DriveFile): PakkiAttachedFile {
	return {
		id: file.id,
		name: file.name,
		type: file.type,
		url: file.url,
		thumbnailUrl: file.thumbnailUrl,
		isSensitive: file.isSensitive,
		comment: file.comment,
	};
}

export const DrivePickerModal = memo(() => {
	const { modals } = useOverlaySnapshot();
	const picker = modals.drivePicker;
	const [files, setFiles] = useState<Misskey.entities.DriveFile[]>([]);
	const [selectedIds, setSelectedIds] = useState<string[]>([]);
	const [loading, setLoading] = useState(false);
	const [uploading, setUploading] = useState(false);
	const fileInputRef = useRef<HTMLInputElement | null>(null);

	const loadFiles = useCallback(async () => {
		setLoading(true);
		try {
			const res = await pakkiApi<Misskey.entities.DriveFile[]>('drive/files', { limit: 30 });
			setFiles(Array.isArray(res) ? res : []);
		} catch {
			setFiles([]);
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		if (!picker) return;
		setSelectedIds([]);
		void loadFiles();
		const onKey = (ev: KeyboardEvent) => {
			if (ev.key === 'Escape') resolveDrivePicker([]);
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	}, [loadFiles, picker]);

	if (!picker) return null;

	const toggleSelection = (id: string) => {
		if (!picker.multiple) {
			setSelectedIds((prev) => (prev[0] === id ? [] : [id]));
			return;
		}
		setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
	};

	const handleUpload = async (chosen: File[]) => {
		if (chosen.length === 0) return;
		setUploading(true);
		const folderId = getPref('uploadFolder');
		try {
			const createdList: Misskey.entities.DriveFile[] = [];
			for (const file of chosen) {
				try {
					const created = await pakkiUploadFile(file, { folderId });
					createdList.push(created);
				} catch {
				}
			}
			if (createdList.length > 0) {
				setFiles((prev) => [...createdList, ...prev.filter((f) => !createdList.some((c) => c.id === f.id))]);
				const createdIds = createdList.map((f) => f.id);
				setSelectedIds((prev) => (picker.multiple ? [...prev, ...createdIds] : [createdIds[0]]));
			}
		} finally {
			setUploading(false);
		}
	};

	const confirmSelection = () => {
		const idSet = new Set(selectedIds);
		resolveDrivePicker(files.filter((f) => idSet.has(f.id)).map(mapDriveFile));
	};

	return createPortal(
		<div className={styles.backdrop} onClick={() => resolveDrivePicker([])}>
			<div
				className={cx(styles.dialogBox, styles.postBox)}
				role="dialog"
				aria-modal="true"
				aria-label={i18n.ts.selectFile}
				onClick={(ev) => ev.stopPropagation()}
			>
				<div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
					<h3 className={styles.dialogTitle}>{i18n.ts.selectFile}</h3>
					<button
						type="button"
						className={styles.btn}
						disabled={uploading}
						onClick={() => fileInputRef.current?.click()}
					>
						<i className="ti ti-upload" /> {i18n.ts.upload}
					</button>
					<input
						ref={fileInputRef}
						type="file"
						multiple={picker.multiple}
						style={{ display: 'none' }}
						onChange={(ev) => {
							const chosen = ev.target.files ? Array.from(ev.target.files) : [];
							ev.target.value = '';
							void handleUpload(chosen);
						}}
					/>
				</div>

				<div className={styles.listGrid}>
					{loading ? (
						<div className={styles.dialogBody}>{i18n.ts.loading}</div>
					) : files.length === 0 ? (
						<div className={styles.dialogBody}>{i18n.ts.nothing}</div>
					) : (
						files.map((file) => {
							const selected = selectedIds.includes(file.id);
							return (
								<button
									key={file.id}
									type="button"
									className={cx(styles.listRow, selected && styles.listRowSelected)}
									onClick={() => toggleSelection(file.id)}
								>
									{file.type.startsWith('image/') && (file.thumbnailUrl ?? file.url) ? (
										<img
											src={file.thumbnailUrl ?? file.url}
											alt=""
											style={{ width: '40px', height: '40px', objectFit: 'cover', borderRadius: '6px', flexShrink: 0 }}
										/>
									) : (
										<i className="ti ti-file" style={{ fontSize: '20px', flexShrink: 0 }} />
									)}
									<span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
										{file.name}
									</span>
									{selected && <i className="ti ti-check" />}
								</button>
							);
						})
					)}
				</div>

				<div className={styles.dialogActions}>
					<button type="button" className={styles.btn} onClick={() => resolveDrivePicker([])}>
						{i18n.ts.cancel}
					</button>
					<button
						type="button"
						className={cx(styles.btn, styles.btnPrimary)}
						disabled={selectedIds.length === 0}
						onClick={confirmSelection}
					>
						{i18n.ts.ok}
					</button>
				</div>
			</div>
		</div>,
		window.document.body,
	);
});
