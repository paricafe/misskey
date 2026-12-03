/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useState } from 'react';
import { updateDriveFileMeta, uploadDriveFile } from '../../components/composer/composer-upload.js';
import { formatFileSize } from '../../components/note/note-format.js';
import { usePakkiCopy, usePakkiOverlay, usePakkiRouter, usePakkiSession } from '../../core/context.js';
import viewStyles from '../views.module.scss';
import styles from './collections.module.scss';
import type { entities } from 'misskey-js';
import type { ChangeEvent, MouseEvent } from 'react';

type DriveFolder = {
	id: string;
	createdAt: string;
	name: string;
	parentId: string | null;
};

export type DrivePickerBinding = {
	selectedIds: ReadonlySet<string>;
	onToggleSelect: (file: entities.DriveFile) => void;
};

export function DriveView(props: {
	folderId?: string;
	fileId?: string;
	picker?: DrivePickerBinding;
}) {
	const { store: session, state: sessionState } = usePakkiSession();
	const { store: router } = usePakkiRouter();
	const { store: overlay } = usePakkiOverlay();
	const { t } = usePakkiCopy();

	const [currentFolderId, setCurrentFolderId] = useState<string | null>(props.folderId ?? null);
	const [breadcrumbs, setBreadcrumbs] = useState<Array<{ id: string | null; name: string }>>([]);
	const [folders, setFolders] = useState<DriveFolder[]>([]);
	const [files, setFiles] = useState<entities.DriveFile[]>([]);
	const [loading, setLoading] = useState(true);
	const [uploading, setUploading] = useState(false);

	useEffect(() => {
		if (!props.picker) {
			setCurrentFolderId(props.folderId ?? null);
		}
	}, [props.folderId, props.picker]);

	const loadDirectory = useCallback(async (folderId: string | null) => {
		if (!sessionState.account) {
			setLoading(false);
			return;
		}
		setLoading(true);
		const client = session.getClient();
		try {
			const [dirFolders, dirFiles] = await Promise.all([
				client.request('drive/folders', { folderId, limit: 30 }),
				client.request('drive/files', { folderId, limit: 30 }),
			]);
			setFolders(dirFolders as DriveFolder[]);
			setFiles(dirFiles);
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Failed to load Drive', 'error');
		} finally {
			setLoading(false);
		}
	}, [overlay, session, sessionState.account]);

	useEffect(() => {
		void loadDirectory(currentFolderId);
	}, [currentFolderId, loadDirectory]);

	const openFolder = (folder: DriveFolder) => {
		setBreadcrumbs((prev) => [...prev, { id: folder.id, name: folder.name }]);
		if (props.picker) {
			setCurrentFolderId(folder.id);
		} else {
			router.navigate(`/my/drive/folder/${encodeURIComponent(folder.id)}`, 'push');
		}
	};

	const navigateCrumb = (id: string | null) => {
		if (id == null) {
			setBreadcrumbs([]);
			if (props.picker) setCurrentFolderId(null);
			else router.navigate('/my/drive', 'push');
			return;
		}
		const idx = breadcrumbs.findIndex((c) => c.id === id);
		if (idx >= 0) setBreadcrumbs(breadcrumbs.slice(0, idx + 1));
		if (props.picker) setCurrentFolderId(id);
		else router.navigate(`/my/drive/folder/${encodeURIComponent(id)}`, 'push');
	};

	const handleUpload = async (ev: ChangeEvent<HTMLInputElement>) => {
		const list = ev.target.files;
		if (!list || list.length === 0) return;
		setUploading(true);
		try {
			for (const f of Array.from(list)) {
				const created = await uploadDriveFile({
					client: session.getClient(),
					file: f,
					folderId: currentFolderId,
				});
				setFiles((prev) => [created, ...prev]);
			}
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Upload failed', 'error');
		} finally {
			setUploading(false);
			ev.target.value = '';
		}
	};

	const handleCreateFolder = async () => {
		const name = await overlay.prompt({ title: t('driveNewFolderPrompt') });
		if (!name || !name.trim()) return;
		try {
			const folder = await session.getClient().request('drive/folders/create', {
				name: name.trim(),
				parentId: currentFolderId,
			});
			setFolders((prev) => [folder as DriveFolder, ...prev]);
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Folder create failed', 'error');
		}
	};

	const openFileLightbox = (file: entities.DriveFile, ev: MouseEvent<HTMLElement>) => {
		const imageFiles = files.filter((f) => f.type.startsWith('image/') || f.type.startsWith('video/'));
		const idx = Math.max(0, imageFiles.findIndex((f) => f.id === file.id));
		const rect = ev.currentTarget.getBoundingClientRect();
		const targetList = imageFiles.length > 0 ? imageFiles : [file];
		overlay.openLightbox(
			targetList.map((item, i) => ({
				id: item.id,
				src: item.url,
				type: item.type.startsWith('video/') ? 'video' : 'image',
				alt: item.comment ?? item.name,
				width: item.properties.width,
				height: item.properties.height,
				sensitive: item.isSensitive,
				blurhash: item.blurhash,
				sourceRect: i === idx ? { top: rect.top, left: rect.left, width: rect.width, height: rect.height } : null,
			})),
			idx,
		);
	};

	const handleDeleteFile = async (file: entities.DriveFile) => {
		const ok = await overlay.confirm({ title: file.name, message: t('driveDeleteConfirm') });
		if (!ok) return;
		try {
			await session.getClient().request('drive/files/delete', { fileId: file.id });
			setFiles((prev) => prev.filter((f) => f.id !== file.id));
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Delete failed', 'error');
		}
	};

	const handleEditAlt = async (file: entities.DriveFile) => {
		const next = await overlay.prompt({ title: t('fileAltPrompt'), initialValue: file.comment ?? '' });
		if (next == null) return;
		try {
			const updated = await updateDriveFileMeta(session.getClient(), file.id, { comment: next.trim() || null });
			setFiles((prev) => prev.map((f) => (f.id === updated.id ? updated : f)));
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Update failed', 'error');
		}
	};

	if (!sessionState.account) {
		return (
			<div className={viewStyles.emptyMsg}>
				<button type="button" className={viewStyles.primaryActionBtn} onClick={() => overlay.openSignInDialog()}>
					{t('signIn')}
				</button>
			</div>
		);
	}

	return (
		<div className={styles.collectionRoot} data-pakki-view="drive">
			{!props.picker ? (
				<div className={viewStyles.viewHeaderBar}>
					<strong>{t('navDrive')}</strong>
					<div className={styles.rowActions}>
						<button type="button" className={viewStyles.secondaryActionBtn} onClick={() => void handleCreateFolder()}>
							<i className="ti ti-folder-plus" aria-hidden="true" />
							<span>{t('driveNewFolderBtn')}</span>
						</button>
						<label className={viewStyles.primaryActionBtn}>
							<i className="ti ti-upload" aria-hidden="true" />
							<span>{uploading ? t('loading') : t('driveUploadBtn')}</span>
							<input type="file" multiple style={{ display: 'none' }} onChange={(ev) => void handleUpload(ev)} />
						</label>
					</div>
				</div>
			) : (
				<div className={styles.sectionBody} style={{ paddingBottom: 0 }}>
					<div className={styles.rowActions}>
						<label className={viewStyles.secondaryActionBtn}>
							<i className="ti ti-upload" aria-hidden="true" />
							<span>{uploading ? t('loading') : t('driveUploadBtn')}</span>
							<input type="file" multiple style={{ display: 'none' }} onChange={(ev) => void handleUpload(ev)} />
						</label>
					</div>
				</div>
			)}

			<div className={styles.breadcrumbs}>
				<button type="button" className={styles.breadcrumbBtn} onClick={() => navigateCrumb(null)}>
					{t('driveRootBreadcrumb')}
				</button>
				{breadcrumbs.map((crumb) => (
					<span key={crumb.id} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
						<span>/</span>
						<button type="button" className={styles.breadcrumbBtn} onClick={() => navigateCrumb(crumb.id)}>
							{crumb.name}
						</button>
					</span>
				))}
			</div>

			{loading ? <div className={viewStyles.emptyMsg}>{t('loading')}</div> : null}
			{!loading && folders.length === 0 && files.length === 0 ? (
				<div className={viewStyles.emptyMsg}>{t('driveEmpty')}</div>
			) : null}

			{!loading && (folders.length > 0 || files.length > 0) ? (
				<div className={styles.sectionBody}>
					<div className={styles.driveGrid}>
						{folders.map((folder) => (
							<div
								key={folder.id}
								className={styles.driveTile}
								data-pakki-drive-folder={folder.id}
								onClick={() => openFolder(folder)}
							>
								<div className={styles.driveThumb}>
									<i className="ti ti-folder" aria-hidden="true" />
								</div>
								<span className={styles.driveName}>{folder.name}</span>
							</div>
						))}

						{files.map((file) => {
							const isSelected = Boolean(props.picker?.selectedIds.has(file.id));
							const isFocus = props.fileId === file.id;
							return (
								<div
									key={file.id}
									className={`${styles.driveTile} ${isSelected || isFocus ? styles.driveTileSelected : ''}`}
									data-pakki-drive-file={file.id}
									onClick={(ev) => {
										if (props.picker) {
											props.picker.onToggleSelect(file);
										} else if (file.type.startsWith('image/') || file.type.startsWith('video/')) {
											openFileLightbox(file, ev);
										}
									}}
								>
									{file.type.startsWith('image/') ? (
										<img src={file.thumbnailUrl ?? file.url} alt={file.comment ?? file.name} className={styles.driveThumb} />
									) : (
										<div className={styles.driveThumb}>
											<i className="ti ti-file" aria-hidden="true" />
										</div>
									)}
									<span className={styles.driveName}>{file.name}</span>
									<span className={styles.itemMeta}>{formatFileSize(file.size)}</span>
									{!props.picker ? (
										<div className={styles.rowActions} onClick={(ev) => ev.stopPropagation()}>
											<button type="button" className={viewStyles.secondaryActionBtn} onClick={() => void handleEditAlt(file)}>
												ALT
											</button>
											<button
												type="button"
												className={viewStyles.secondaryActionBtn}
												aria-label={t('deleteNote')}
												onClick={() => void handleDeleteFile(file)}
											>
												<i className="ti ti-trash" aria-hidden="true" />
											</button>
										</div>
									) : null}
								</div>
							);
						})}
					</div>
				</div>
			) : null}
		</div>
	);
}
