/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi, pakkiUploadFile } from '@/core/api.js';
import { i18n, tr } from '@/core/i18n.js';
import { alertDialog, resolveDrivePicker, useOverlaySnapshot } from '@/core/overlay.js';
import { getPref } from '@/core/preferences.js';
import { getAccount } from '@/core/session.js';
import styles from '@/modals/modals.module.scss';
import polish from '@/modals/overlay-polish.module.scss';
import { toAttachedFile } from '@/modals/use-post-form-drafts.js';
import { cx } from '@/shell/h.js';
import { Button, Icon, Input, Modal, Spinner } from '@/ui/index.js';

type FolderCrumb = { id: string | null; name: string };

const PAGE_LIMIT = 40;

export const DrivePickerModal = memo(() => {
	const { modals } = useOverlaySnapshot();
	const picker = modals.drivePicker;
	const [folders, setFolders] = useState<Misskey.entities.DriveFolder[]>([]);
	const [files, setFiles] = useState<Misskey.entities.DriveFile[]>([]);
	const [remoteMatches, setRemoteMatches] = useState<Misskey.entities.DriveFile[]>([]);
	const [searchQuery, setSearchQuery] = useState('');
	const [folderTrail, setFolderTrail] = useState<FolderCrumb[]>([]);
	const [loading, setLoading] = useState(false);
	const [loadingMore, setLoadingMore] = useState(false);
	const [hasMore, setHasMore] = useState(false);
	const [uploading, setUploading] = useState(false);
	const [selectedFilesMap, setSelectedFilesMap] = useState<Map<string, Misskey.entities.DriveFile>>(() => new Map());
	const fileInputRef = useRef<HTMLInputElement | null>(null);
	const loadSeqRef = useRef(0);
	const searchSeqRef = useRef(0);
	const sessionSeqRef = useRef(0);

	const currentFolderId = folderTrail.length > 0 ? folderTrail[folderTrail.length - 1].id : null;

	const loadFolder = useCallback(async (folderId: string | null) => {
		const seq = ++loadSeqRef.current;
		setLoading(true);
		setLoadingMore(false);
		setHasMore(false);
		setRemoteMatches([]);
		try {
			const [subFolders, folderFiles] = await Promise.all([
				pakkiApi('drive/folders', { folderId, limit: 30 }),
				pakkiApi('drive/files', { folderId, limit: PAGE_LIMIT }),
			]);
			if (seq !== loadSeqRef.current) return;
			const nextFolders = Array.isArray(subFolders) ? subFolders : [];
			const nextFiles = Array.isArray(folderFiles) ? folderFiles : [];
			setFolders(nextFolders);
			setFiles(nextFiles);
			setHasMore(nextFiles.length >= PAGE_LIMIT);
		} catch {
			if (seq !== loadSeqRef.current) return;
			setFolders([]);
			setFiles([]);
			setHasMore(false);
		} finally {
			if (seq === loadSeqRef.current) {
				setLoading(false);
			}
		}
	}, []);

	const loadMoreFiles = useCallback(async () => {
		const tail = files.at(-1);
		if (!tail || loading || loadingMore || !hasMore) return;
		const seq = loadSeqRef.current;
		setLoadingMore(true);
		try {
			const next = await pakkiApi<Misskey.entities.DriveFile[]>('drive/files', {
				folderId: currentFolderId,
				limit: PAGE_LIMIT,
				untilId: tail.id,
			});
			if (seq !== loadSeqRef.current) return;
			const list = Array.isArray(next) ? next : [];
			setFiles((prev) => {
				const seen = new Set(prev.map((item) => item.id));
				return [...prev, ...list.filter((item) => !seen.has(item.id))];
			});
			setHasMore(list.length >= PAGE_LIMIT);
		} catch {
			// Allow retry without collapsing remaining pages.
		} finally {
			if (seq === loadSeqRef.current) {
				setLoadingMore(false);
			}
		}
	}, [currentFolderId, files, hasMore, loading, loadingMore]);

	useEffect(() => {
		sessionSeqRef.current += 1;
		if (!picker) {
			loadSeqRef.current += 1;
			searchSeqRef.current += 1;
			setSelectedFilesMap(new Map());
			setSearchQuery('');
			setRemoteMatches([]);
			setHasMore(false);
			setLoadingMore(false);
			return;
		}
		setSelectedFilesMap(new Map());
		setSearchQuery('');
		setRemoteMatches([]);
		setFolderTrail([]);
		void loadFolder(null);
	}, [loadFolder, picker]);

	useEffect(() => {
		if (!picker) return;
		const trimmed = searchQuery.trim();
		if (!trimmed) {
			searchSeqRef.current += 1;
			setRemoteMatches([]);
			return;
		}
		const seq = ++searchSeqRef.current;
		const timer = window.setTimeout(() => {
			void pakkiApi<Misskey.entities.DriveFile[]>('drive/files/find', {
				name: trimmed,
				folderId: currentFolderId,
			})
				.then((found) => {
					if (seq === searchSeqRef.current) {
						setRemoteMatches(Array.isArray(found) ? found : []);
					}
				})
				.catch(() => {
					if (seq === searchSeqRef.current) {
						setRemoteMatches([]);
					}
				});
		}, 200);
		return () => window.clearTimeout(timer);
	}, [currentFolderId, picker, searchQuery]);

	const { filteredFolders, filteredFiles } = useMemo(() => {
		const q = searchQuery.trim().toLowerCase();
		if (!q) {
			return { filteredFolders: folders, filteredFiles: files };
		}
		const matchedFolders = folders.filter((folder) => folder.name.toLowerCase().includes(q));
		const matchedLocalFiles = files.filter((file) => (
			file.name.toLowerCase().includes(q)
			|| Boolean(file.comment && file.comment.toLowerCase().includes(q))
			|| Boolean(file.type && file.type.toLowerCase().includes(q))
		));
		if (remoteMatches.length === 0) {
			return { filteredFolders: matchedFolders, filteredFiles: matchedLocalFiles };
		}
		const seen = new Set(matchedLocalFiles.map((f) => f.id));
		const mergedFiles = [...matchedLocalFiles, ...remoteMatches.filter((f) => !seen.has(f.id))];
		return { filteredFolders: matchedFolders, filteredFiles: mergedFiles };
	}, [files, folders, remoteMatches, searchQuery]);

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
		const uploaded: Misskey.entities.DriveFile[] = [];
		try {
			for (const raw of Array.from(fileList)) {
				const created = await pakkiUploadFile(raw, {
					folderId: currentFolderId ?? getPref('uploadFolder') ?? null,
					isSensitive: Boolean(getAccount()?.alwaysMarkNsfw),
				});
				if (session !== sessionSeqRef.current) return;
				uploaded.push(created);
			}
			if (session !== sessionSeqRef.current) return;
			if (uploaded.length > 0) {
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
			}
		} catch (err) {
			if (session !== sessionSeqRef.current) return;
			if (uploaded.length > 0) {
				setFiles((prev) => [...uploaded, ...prev]);
				setSelectedFilesMap((prev) => {
					const next = new Map(prev);
					for (const u of uploaded) next.set(u.id, u);
					return next;
				});
			}
			const detail = err instanceof Error && err.message ? err.message : tr(i18n.ts.somethingHappened, 'Upload failed');
			void alertDialog(detail, 'error', tr(i18n.ts.failedToUpload, 'Failed to upload'));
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
									setSearchQuery('');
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
										setSearchQuery('');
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

					<Input
						value={searchQuery}
						onChange={setSearchQuery}
						placeholder={i18n.ts.search}
						icon="search"
						clearable
						size="sm"
					/>

					{loading ? (
						<div className={polish.centerSpinner}>
							<Spinner size="md" inline />
							<span>{i18n.ts.loading}</span>
						</div>
					) : filteredFolders.length === 0 && filteredFiles.length === 0 ? (
						<div className={polish.centerSpinner}>
							<Icon name="folder-off" size={20} />
							<span>{i18n.ts.nothing}</span>
						</div>
					) : (
						<div className={styles.listGrid}>
							{filteredFolders.map((folder) => (
								<button
									key={`folder-${folder.id}`}
									type="button"
									className={styles.listRow}
									onClick={() => {
										setFolderTrail((prev) => [...prev, { id: folder.id, name: folder.name }]);
										setSearchQuery('');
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
							{filteredFiles.map((file) => {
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

					{!loading && hasMore && (
						<Button
							size="sm"
							full
							loading={loadingMore}
							onClick={() => void loadMoreFiles()}
						>
							{tr(i18n.ts.loadMore, 'Load more')}
						</Button>
					)}
				</div>
			)}
		</Modal>
	);
});
