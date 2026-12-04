/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi, pakkiUploadFile } from '@/core/api.js';
import { i18n } from '@/core/i18n.js';
import { resolveDrivePicker, useOverlaySnapshot } from '@/core/overlay.js';
import { getPref } from '@/core/preferences.js';
import { getAccount } from '@/core/session.js';
import type { PakkiAttachedFile } from '@/core/types.js';
import styles from '@/modals/modals.module.scss';
import polish from '@/modals/overlay-polish.module.scss';
import { toAttachedFile } from '@/modals/use-post-form-drafts.js';
import { cx } from '@/shell/h.js';
import { Button, Icon, Modal, Spinner } from '@/ui/index.js';

type FolderCrumb = { id: string | null; name: string };

export const DrivePickerModal = memo(() => {
	const { modals } = useOverlaySnapshot();
	const picker = modals.drivePicker;
	const [folders, setFolders] = useState<Misskey.entities.DriveFolder[]>([]);
	const [files, setFiles] = useState<Misskey.entities.DriveFile[]>([]);
	const [folderTrail, setFolderTrail] = useState<FolderCrumb[]>([]);
	const [loading, setLoading] = useState(false);
	const [uploading, setUploading] = useState(false);
	const [selectedFilesMap, setSelectedFilesMap] = useState<Map<string, Misskey.entities.DriveFile>>(() => new Map());
	const fileInputRef = useRef<HTMLInputElement | null>(null);
	const loadSeqRef = useRef(0);
	const sessionSeqRef = useRef(0);

	const currentFolderId = folderTrail.length > 0 ? folderTrail[folderTrail.length - 1].id : null;

	const loadFolder = useCallback(async (folderId: string | null) => {
		const seq = ++loadSeqRef.current;
		setLoading(true);
		try {
			const [subFolders, folderFiles] = await Promise.all([
				pakkiApi('drive/folders', { folderId, limit: 30 }),
				pakkiApi('drive/files', { folderId, limit: 40 }),
			]);
			if (seq !== loadSeqRef.current) return;
			setFolders(Array.isArray(subFolders) ? subFolders : []);
			setFiles(Array.isArray(folderFiles) ? folderFiles : []);
		} catch {
			if (seq !== loadSeqRef.current) return;
			setFolders([]);
			setFiles([]);
		} finally {
			if (seq === loadSeqRef.current) {
				setLoading(false);
			}
		}
	}, []);

	useEffect(() => {
		sessionSeqRef.current += 1;
		if (!picker) {
			loadSeqRef.current += 1;
			setSelectedFilesMap(new Map());
			return;
		}
		setSelectedFilesMap(new Map());
		setFolderTrail([]);
		void loadFolder(null);
	}, [loadFolder, picker]);

	const toggleFile = (file: Misskey.entities.DriveFile) => {
		if (!picker) return;
		if (!picker.multiple) {
			resolveDrivePicker([toAttachedFile(file)]);
			return;
		}
		setSelectedFilesMap((prev) => {
			const next = new Map(prev);
			if (next.has(file.id)) next.delete(file.id);
			else next.set(file.id, file);
			return next;
		});
	};

	const onUploadChange = async (fileList: FileList | null) => {
		if (!fileList || fileList.length === 0 || !picker) return;
		const session = sessionSeqRef.current;
		setUploading(true);
		try {
			const uploaded: Misskey.entities.DriveFile[] = [];
			for (const raw of Array.from(fileList)) {
				const created = await pakkiUploadFile(raw, {
					folderId: currentFolderId ?? getPref('uploadFolder') ?? null,
					isSensitive: Boolean(getAccount()?.alwaysMarkNsfw),
				});
				if (session !== sessionSeqRef.current) return;
				uploaded.push(created);
			}
			if (session !== sessionSeqRef.current) return;
			setFiles((prev) => [...uploaded, ...prev]);
			if (!picker.multiple && uploaded[0]) {
				resolveDrivePicker([toAttachedFile(uploaded[0])]);
			} else {
				setSelectedFilesMap((prev) => {
					const next = new Map(prev);
					for (const u of uploaded) next.set(u.id, u);
					return next;
				});
			}
		} finally {
			if (session === sessionSeqRef.current) {
				setUploading(false);
			}
		}
	};

	return (
		<Modal
			open={Boolean(picker)}
			tier="modal"
			width={560}
			title={i18n.ts.selectFile}
			icon="cloud"
			onClose={() => resolveDrivePicker([])}
			footer={picker && (
				<>
					<Button onClick={() => resolveDrivePicker([])}>{i18n.ts.cancel}</Button>
					{picker.multiple && (
						<Button
							variant="primary"
							disabled={selectedFilesMap.size === 0}
							onClick={() => resolveDrivePicker(Array.from(selectedFilesMap.values()).map(toAttachedFile))}
						>
							{i18n.ts.ok} ({selectedFilesMap.size})
						</Button>
					)}
				</>
			)}
		>
			{picker && (
				<div className={polish.pickerBodyStack}>
					<div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
						<div className={polish.pickerBreadcrumbs}>
							<button
								type="button"
								className={cx(polish.pickerCrumb, folderTrail.length === 0 && polish.pickerCrumbActive)}
								onClick={() => {
									setFolderTrail([]);
									void loadFolder(null);
								}}
							>
								<Icon name="folder" size={14} />
								<span>{i18n.ts.drive}</span>
							</button>
							{folderTrail.map((crumb, idx) => (
								<button
									key={crumb.id ?? 'root'}
									type="button"
									className={cx(polish.pickerCrumb, idx === folderTrail.length - 1 && polish.pickerCrumbActive)}
									onClick={() => {
										const nextTrail = folderTrail.slice(0, idx + 1);
										setFolderTrail(nextTrail);
										void loadFolder(crumb.id);
									}}
								>
									<Icon name="chevron-right" size={12} />
									<span>{crumb.name}</span>
								</button>
							))}
						</div>
						<Button
							size="sm"
							icon="upload"
							loading={uploading}
							onClick={() => fileInputRef.current?.click()}
						>
							{i18n.ts.upload}
						</Button>
						<input
							ref={fileInputRef}
							type="file"
							multiple={picker.multiple}
							style={{ display: 'none' }}
							onChange={(ev) => {
								void onUploadChange(ev.target.files);
								ev.target.value = '';
							}}
						/>
					</div>

					{loading ? (
						<div className={polish.centerSpinner}>
							<Spinner size="md" inline />
							<span>{i18n.ts.loading}</span>
						</div>
					) : folders.length === 0 && files.length === 0 ? (
						<div className={polish.centerSpinner}>
							<Icon name="folder-off" size={20} />
							<span>{i18n.ts.nothing}</span>
						</div>
					) : (
						<div className={styles.listGrid}>
							{folders.map((folder) => (
								<button
									key={`folder-${folder.id}`}
									type="button"
									className={styles.listRow}
									onClick={() => {
										setFolderTrail((prev) => [...prev, { id: folder.id, name: folder.name }]);
										void loadFolder(folder.id);
									}}
								>
									<Icon name="folder" size={22} />
									<div style={{ minWidth: 0, flex: '1 1 auto' }}>
										<div style={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
											{folder.name}
										</div>
									</div>
									<Icon name="chevron-right" size={16} />
								</button>
							))}
							{files.map((file) => {
								const selected = selectedFilesMap.has(file.id);
								const thumb = file.thumbnailUrl ?? file.url;
								return (
									<button
										key={file.id}
										type="button"
										className={cx(styles.listRow, selected && styles.listRowSelected)}
										onClick={() => toggleFile(file)}
									>
										{file.type?.startsWith('image/') ? (
											<img
												src={thumb}
												alt={file.name}
												style={{ width: '36px', height: '36px', objectFit: 'cover', borderRadius: '8px' }}
											/>
										) : (
											<Icon name="file" size={22} />
										)}
										<div style={{ minWidth: 0, flex: '1 1 auto' }}>
											<div style={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
												{file.name}
											</div>
											<div style={{ fontSize: '0.78rem', opacity: 0.7 }}>{file.type}</div>
										</div>
										{selected && <Icon name="check" size={18} />}
									</button>
								);
							})}
						</div>
					)}
				</div>
			)}
		</Modal>
	);
});
