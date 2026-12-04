/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi, pakkiUploadFile } from '@/core/api.js';
import { i18n, tr } from '@/core/i18n.js';
import { confirmDialog, openContextMenu, promptDialog, showToast } from '@/core/overlay.js';
import { getPakkiCopy, pk } from '@/core/pakki-copy.js';
import { PullToRefresh } from '@/motion/pull-to-refresh.js';
import { cx } from '@/shell/h.js';
import { Button, Icon, Modal, Select, Spinner } from '@/ui/index.js';
import styles from '@/views/collections/collections.module.scss';
import { DriveFileItem, DriveFolderRow } from '@/views/collections/DriveExplorerItems.js';
import { DriveFileModal, formatDriveBytes } from '@/views/collections/DriveFileModal.js';
import { PageWithHeader, type PakkiPageHeaderAction } from '@/views/PageWithHeader.js';

type DriveQuota = { capacity: number; usage: number };
type FolderCrumb = { id: string | null; name: string };
type DriveSort = '-createdAt' | '+createdAt' | '+name' | '-size';

export const DriveExplorerView = memo(({ folderId: initialFolderId, fileId: initialFileId }: { folderId?: string; fileId?: string }) => {
	const [currentFolderId, setCurrentFolderId] = useState<string | null>(initialFolderId ?? null);
	const [trail, setTrail] = useState<FolderCrumb[]>([]);
	const [quota, setQuota] = useState<DriveQuota | null>(null);
	const [folders, setFolders] = useState<Misskey.entities.DriveFolder[]>([]);
	const [files, setFiles] = useState<Misskey.entities.DriveFile[]>([]);
	const [loading, setLoading] = useState(true);
	const [loadingMore, setLoadingMore] = useState(false);
	const [hasMore, setHasMore] = useState(false);
	const [uploading, setUploading] = useState(false);
	const [dragOver, setDragOver] = useState(false);
	const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
	const [streamMode, setStreamMode] = useState(false);
	const [typeFilter, setTypeFilter] = useState<string>('all');
	const [nsfwFilter, setNsfwFilter] = useState<'all' | 'safe' | 'sensitive'>('all');
	const [sort, setSort] = useState<DriveSort>('-createdAt');
	const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
	const [activeFileId, setActiveFileId] = useState<string | null>(initialFileId ?? null);
	const [movingFolder, setMovingFolder] = useState<Misskey.entities.DriveFolder | null>(null);
	const [moveTargets, setMoveTargets] = useState<Array<{ id: string | null; name: string; icon: string }>>([]);
	const [loadingMoveTargets, setLoadingMoveTargets] = useState(false);
	const [movingFolderBusy, setMovingFolderBusy] = useState(false);
	const fileInputRef = useRef<HTMLInputElement | null>(null);

	useEffect(() => {
		if (initialFolderId !== undefined) setCurrentFolderId(initialFolderId);
	}, [initialFolderId]);

	useEffect(() => {
		if (initialFileId !== undefined) setActiveFileId(initialFileId);
	}, [initialFileId]);

	const resolveTrail = useCallback(async (fid: string | null) => {
		if (!fid) {
			setTrail([]);
			return;
		}
		const chain: FolderCrumb[] = [];
		let cursor: string | null = fid;
		let guard = 0;
		while (cursor && guard < 12) {
			guard += 1;
			const info: Misskey.entities.DriveFolder | null = await pakkiApi<Misskey.entities.DriveFolder>('drive/folders/show', { folderId: cursor }).catch(() => null);
			if (!info) break;
			chain.unshift({ id: info.id, name: info.name });
			cursor = info.parentId;
		}
		setTrail(chain);
	}, []);

	const loadData = useCallback(async (opts?: { silent?: boolean }) => {
		if (!opts?.silent) {
			setLoading(true);
			setSelectedIds(new Set());
		}
		try {
			const typeParam = typeFilter === 'all' ? undefined : typeFilter;
			const [quotaRes, folderRes, fileRes] = await Promise.all([
				pakkiApi<DriveQuota>('drive', {}).catch(() => null),
				streamMode
					? Promise.resolve([] as Misskey.entities.DriveFolder[])
					: pakkiApi<Misskey.entities.DriveFolder[]>('drive/folders', { folderId: currentFolderId, limit: 40 }).catch(() => null),
				streamMode
					? pakkiApi<Misskey.entities.DriveFile[]>('drive/stream', { limit: 40, type: typeParam }).catch(() => null)
					: pakkiApi<Misskey.entities.DriveFile[]>('drive/files', { folderId: currentFolderId, limit: 40, type: typeParam, sort }).catch(() => null),
			]);
			if (quotaRes) setQuota(quotaRes);
			if (folderRes !== null || !opts?.silent) {
				setFolders(Array.isArray(folderRes) ? folderRes : []);
			}
			if (fileRes !== null || !opts?.silent) {
				const list = Array.isArray(fileRes) ? fileRes : [];
				setFiles(list);
				setHasMore(list.length >= 40);
			}
		} finally {
			setLoading(false);
		}
	}, [currentFolderId, sort, streamMode, typeFilter]);

	useEffect(() => {
		void loadData();
	}, [loadData]);

	useEffect(() => {
		void resolveTrail(currentFolderId);
	}, [currentFolderId, resolveTrail]);

	const loadMoreFiles = async () => {
		const tail = files.at(-1);
		if (!tail || loadingMore || !hasMore) return;
		setLoadingMore(true);
		try {
			const typeParam = typeFilter === 'all' ? undefined : typeFilter;
			const next = streamMode
				? await pakkiApi<Misskey.entities.DriveFile[]>('drive/stream', { limit: 40, untilId: tail.id, type: typeParam })
				: await pakkiApi<Misskey.entities.DriveFile[]>('drive/files', { folderId: currentFolderId, limit: 40, untilId: tail.id, type: typeParam, sort });
			const list = Array.isArray(next) ? next : [];
			setFiles((prev) => {
				const seen = new Set(prev.map((x) => x.id));
				return [...prev, ...list.filter((x) => !seen.has(x.id))];
			});
			setHasMore(list.length >= 40);
		} finally {
			setLoadingMore(false);
		}
	};

	const uploadFiles = async (rawList: FileList | File[]) => {
		const list = Array.from(rawList);
		if (list.length === 0 || uploading) return;
		setUploading(true);
		try {
			const createdList: Misskey.entities.DriveFile[] = [];
			for (const raw of list) {
				const created = await pakkiUploadFile(raw, { folderId: currentFolderId });
				createdList.push(created);
			}
			setFiles((prev) => [...createdList, ...prev]);
			showToast(i18n.ts.saved);
		} catch (err) {
			showToast(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
		} finally {
			setUploading(false);
		}
	};

	const handleDrop = (ev: DragEvent<HTMLDivElement>) => {
		ev.preventDefault();
		setDragOver(false);
		if (ev.dataTransfer.files.length > 0) {
			void uploadFiles(ev.dataTransfer.files);
		}
	};

	const createFolder = async () => {
		const name = await promptDialog({ title: i18n.ts.createFolder, text: tr(i18n.ts.folderName, 'Folder name') });
		if (!name?.trim()) return;
		const created = await pakkiApi<Misskey.entities.DriveFolder>('drive/folders/create', {
			name: name.trim(),
			parentId: currentFolderId,
		});
		setFolders((prev) => [created, ...prev]);
		showToast(i18n.ts.saved);
	};

	const renameFolder = async (folder: Misskey.entities.DriveFolder) => {
		const next = await promptDialog({ title: i18n.ts.rename, defaultValue: folder.name });
		if (!next?.trim()) return;
		const updated = await pakkiApi<Misskey.entities.DriveFolder>('drive/folders/update', {
			folderId: folder.id,
			name: next.trim(),
		});
		setFolders((prev) => prev.map((f) => (f.id === folder.id ? updated : f)));
	};

	const openMoveFolderPicker = async (folder: Misskey.entities.DriveFolder) => {
		setMovingFolder(folder);
		setLoadingMoveTargets(true);
		try {
			const rootFolders = await pakkiApi<Misskey.entities.DriveFolder[]>('drive/folders', { folderId: null, limit: 60 }).catch(() => []);
			const targets: Array<{ id: string | null; name: string; icon: string }> = [];
			const seen = new Set<string | null>([folder.id, currentFolderId]);

			if (currentFolderId != null) {
				targets.push({ id: null, name: getPakkiCopy('driveRootFolder'), icon: 'cloud' });
				seen.add(null);
			}
			const parentCrumb = trail.length >= 2 ? trail[trail.length - 2] : null;
			if (parentCrumb && !seen.has(parentCrumb.id)) {
				targets.push({ id: parentCrumb.id, name: `${getPakkiCopy('driveMoveToParent')} (${parentCrumb.name})`, icon: 'folder-up' });
				seen.add(parentCrumb.id);
			}
			for (const candidate of [...folders, ...(Array.isArray(rootFolders) ? rootFolders : [])]) {
				if (seen.has(candidate.id)) continue;
				seen.add(candidate.id);
				targets.push({ id: candidate.id, name: candidate.name, icon: 'folder' });
			}
			setMoveTargets(targets);
		} finally {
			setLoadingMoveTargets(false);
		}
	};

	const commitMoveFolder = async (destId: string | null) => {
		if (!movingFolder || movingFolderBusy) return;
		setMovingFolderBusy(true);
		try {
			await pakkiApi('drive/folders/update', { folderId: movingFolder.id, parentId: destId });
			setFolders((prev) => prev.filter((f) => f.id !== movingFolder.id));
			setMovingFolder(null);
			showToast(i18n.ts.done);
		} catch (err) {
			showToast(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
		} finally {
			setMovingFolderBusy(false);
		}
	};

	const deleteFolder = async (folder: Misskey.entities.DriveFolder) => {
		const ok = await confirmDialog(i18n.tsx.deleteAreYouSure({ x: folder.name }));
		if (!ok) return;
		try {
			await pakkiApi('drive/folders/delete', { folderId: folder.id });
			setFolders((prev) => prev.filter((f) => f.id !== folder.id));
			showToast(i18n.ts.done);
		} catch (err) {
			showToast(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
		}
	};

	const bulkDelete = async () => {
		if (selectedIds.size === 0) return;
		const ok = await confirmDialog(`${i18n.ts.delete} (${selectedIds.size})`);
		if (!ok) return;
		const deleted = new Set<string>();
		let failed = 0;
		for (const id of [...selectedIds]) {
			try {
				await pakkiApi('drive/files/delete', { fileId: id });
				deleted.add(id);
			} catch {
				failed += 1;
			}
		}
		setFiles((prev) => prev.filter((f) => !deleted.has(f.id)));
		setSelectedIds((prev) => new Set([...prev].filter((id) => !deleted.has(id))));
		if (failed > 0) {
			showToast(pk(`有 ${failed} 个文件删除失败`, `Failed to delete ${failed} file(s)`, `${failed} 件のファイルを削除できませんでした`), 'error');
		} else {
			showToast(i18n.ts.done);
		}
	};

	const bulkMoveToFolder = async (targetFolderId: string | null) => {
		if (selectedIds.size === 0) return;
		await pakkiApi('drive/files/move-bulk', {
			fileIds: [...selectedIds],
			folderId: targetFolderId,
		});
		setFiles((prev) => prev.filter((f) => !selectedIds.has(f.id)));
		setSelectedIds(new Set());
		showToast(i18n.ts.done);
	};

	const toggleSelect = (id: string) => {
		setSelectedIds((prev) => {
			const next = new Set(prev);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
	};

	const visibleFiles = useMemo(() => {
		if (nsfwFilter === 'all') return files;
		return files.filter((f) => (nsfwFilter === 'sensitive' ? f.isSensitive : !f.isSensitive));
	}, [files, nsfwFilter]);

	const actions: PakkiPageHeaderAction[] = [
		{ icon: 'folder-plus', text: i18n.ts.createFolder, handler: () => { void createFolder(); } },
		{ icon: 'upload', text: i18n.ts.upload, highlighted: true, handler: () => fileInputRef.current?.click() },
	];

	const usagePct = quota && quota.capacity > 0 ? Math.min(100, Math.round((quota.usage / quota.capacity) * 100)) : 0;

	return (
		<PageWithHeader title={i18n.ts.drive} icon="cloud" actions={actions}>
			<PullToRefresh onRefresh={() => loadData({ silent: true })}>
				<div
					className={cx('_spacer', styles.dropZone, dragOver && styles.dropZoneActive)}
					style={{ '--MI_SPACER-w': '1060px' } as CSSProperties}
					onDragOver={(ev) => { ev.preventDefault(); setDragOver(true); }}
					onDragLeave={() => setDragOver(false)}
					onDrop={handleDrop}
				>
					<input
						ref={fileInputRef}
						type="file"
						multiple
						style={{ display: 'none' }}
						onChange={(ev) => {
							if (ev.target.files) void uploadFiles(ev.target.files);
							ev.target.value = '';
						}}
					/>

					<div className={styles.stack}>
						{quota && (
							<div className={styles.storageBar}>
								<div className={styles.rowBetween}>
									<span style={{ fontSize: '0.84rem', fontWeight: 600 }}>{i18n.ts.driveUsage}</span>
									<span style={{ fontSize: '0.82rem', color: 'var(--pakki-fg-muted)' }}>
										{formatDriveBytes(quota.usage)} / {formatDriveBytes(quota.capacity)} ({usagePct}%)
									</span>
								</div>
								<div className={styles.storageTrack}>
									<div className={styles.storageFill} style={{ width: `${usagePct}%` }} />
								</div>
							</div>
						)}

						<div className={styles.rowBetween}>
							<div className={styles.breadcrumbs}>
								<button
									type="button"
									className={cx(styles.crumbBtn, !streamMode && currentFolderId == null && styles.crumbActive)}
									onClick={() => {
										setStreamMode(false);
										setCurrentFolderId(null);
									}}
								>
									<Icon name="cloud" size={15} />
									<span>{i18n.ts.drive}</span>
								</button>
								{!streamMode && trail.map((c, idx) => (
									<button
										key={c.id ?? 'root'}
										type="button"
										className={cx(styles.crumbBtn, idx === trail.length - 1 && styles.crumbActive)}
										onClick={() => setCurrentFolderId(c.id)}
									>
										<Icon name="chevron-right" size={14} />
										<span>{c.name}</span>
									</button>
								))}
							</div>

							<div className={styles.row}>
								<Button
									size="sm"
									variant={streamMode ? 'primary' : 'default'}
									icon="activity"
									onClick={() => setStreamMode((v) => !v)}
								>
									{getPakkiCopy('driveStream')}
								</Button>
								<Button
									size="sm"
									icon={viewMode === 'grid' ? 'layout-list' : 'layout-grid'}
									onClick={() => setViewMode((m) => (m === 'grid' ? 'list' : 'grid'))}
								>
									{viewMode === 'grid' ? getPakkiCopy('driveListView') : getPakkiCopy('driveGridView')}
								</Button>
								<Button size="sm" icon="upload" loading={uploading} onClick={() => fileInputRef.current?.click()}>
									{i18n.ts.upload}
								</Button>
							</div>
						</div>

						<div className={styles.row}>
							<Select
								label={getPakkiCopy('driveFilterType')}
								placeholder={getPakkiCopy('driveFilterType')}
								value={typeFilter}
								onChange={setTypeFilter}
								options={[
									{ value: 'all', label: i18n.ts.all },
									{ value: 'image/*', label: tr(i18n.ts.image, 'Images') },
									{ value: 'video/*', label: tr(i18n.ts.video, 'Videos') },
									{ value: 'audio/*', label: tr(i18n.ts.audio, 'Audio') },
								]}
							/>
							<Select
								label={getPakkiCopy('driveFilterSafety')}
								placeholder={getPakkiCopy('driveFilterSafety')}
								value={nsfwFilter}
								onChange={(v) => setNsfwFilter(v as typeof nsfwFilter)}
								options={[
									{ value: 'all', label: i18n.ts.all },
									{ value: 'safe', label: getPakkiCopy('driveFilterSfw') },
									{ value: 'sensitive', label: i18n.ts.sensitive },
								]}
							/>
							{!streamMode && (
								<Select
									label={getPakkiCopy('driveSortOrder')}
									placeholder={getPakkiCopy('driveSortOrder')}
									value={sort}
									onChange={(v) => setSort(v as DriveSort)}
									options={[
										{ value: '-createdAt', label: i18n.ts._order.newest },
										{ value: '+createdAt', label: i18n.ts._order.oldest },
										{ value: '+name', label: i18n.ts.name },
										{ value: '-size', label: tr(i18n.ts.size, 'Size') },
									]}
								/>
							)}
						</div>

						{selectedIds.size > 0 && (
							<div className={cx(styles.panelCard, styles.rowBetween)}>
								<span style={{ fontWeight: 600 }}>{pk(`已选 ${selectedIds.size} 项`, `${selectedIds.size} selected`, `${selectedIds.size} 件選択中`)}</span>
								<div className={styles.row}>
									{currentFolderId != null && (
										<Button size="sm" icon="folder" onClick={() => void bulkMoveToFolder(null)}>
											{getPakkiCopy('driveMoveToRoot')}
										</Button>
									)}
									{folders.length > 0 && (
										<Button
											size="sm"
											icon="folder"
											onClick={(ev) => {
												const r = ev.currentTarget.getBoundingClientRect();
												openContextMenu(
													folders.map((f) => ({ text: f.name, icon: 'folder', action: () => bulkMoveToFolder(f.id) })),
													r.left,
													r.bottom + 4,
												);
											}}
										>
											{i18n.ts.move}
										</Button>
									)}
									<Button size="sm" variant="danger" icon="trash" onClick={() => void bulkDelete()}>
										{i18n.ts.delete}
									</Button>
									<Button size="sm" onClick={() => setSelectedIds(new Set())}>
										{i18n.ts.clear}
									</Button>
								</div>
							</div>
						)}

						{loading ? (
							<div className={styles.centerBox}><Spinner size="md" inline /></div>
						) : folders.length === 0 && visibleFiles.length === 0 ? (
							<div className={styles.centerBox}>
								<Icon name="cloud" size={30} />
								<span>{tr(i18n.ts.emptyFolder, i18n.ts.nothing)}</span>
							</div>
						) : (
							<>
								{!streamMode && folders.length > 0 && (
									<div className={styles.driveGrid}>
										{folders.map((folder) => (
											<DriveFolderRow
												key={folder.id}
												folder={folder}
												onOpen={setCurrentFolderId}
												onRename={(f) => { void renameFolder(f); }}
												onMove={(f) => { void openMoveFolderPicker(f); }}
												onDelete={(f) => { void deleteFolder(f); }}
											/>
										))}
									</div>
								)}

								<div className={viewMode === 'grid' ? styles.driveGrid : styles.driveList}>
									{visibleFiles.map((file) => (
										<DriveFileItem
											key={file.id}
											file={file}
											viewMode={viewMode}
											selected={selectedIds.has(file.id)}
											onToggleSelect={toggleSelect}
											onOpen={setActiveFileId}
										/>
									))}
								</div>

								{hasMore && (
									<div className={styles.centerBox}>
										<Button variant="tonal" loading={loadingMore} onClick={() => void loadMoreFiles()}>
											{i18n.ts.loadMore}
										</Button>
									</div>
								)}
							</>
						)}
					</div>

					<DriveFileModal
						fileId={activeFileId}
						folders={folders}
						onClose={() => setActiveFileId(null)}
						onUpdated={(updated) => {
							setFiles((prev) => {
								if (!streamMode && updated.folderId !== currentFolderId) {
									return prev.filter((f) => f.id !== updated.id);
								}
								return prev.map((f) => (f.id === updated.id ? updated : f));
							});
						}}
						onDeleted={(deletedId) => {
							setFiles((prev) => prev.filter((f) => f.id !== deletedId));
						}}
					/>

					<Modal
						open={Boolean(movingFolder)}
						onClose={() => { if (!movingFolderBusy) setMovingFolder(null); }}
						title={movingFolder ? `${i18n.ts.move}: ${movingFolder.name}` : getPakkiCopy('driveMoveTargetTitle')}
						icon="folder"
						width={420}
					>
						<div className={styles.stack}>
							{loadingMoveTargets ? (
								<div className={styles.centerBox}><Spinner size="md" inline /></div>
							) : moveTargets.length === 0 ? (
								<div className={styles.centerBox}>
									<Icon name="folder" size={24} />
									<span>{i18n.ts.nothing}</span>
								</div>
							) : (
								<div className={styles.stackSm}>
									{moveTargets.map((target) => (
										<Button
											key={target.id ?? '__root__'}
											full
											icon={target.icon}
											disabled={movingFolderBusy}
											onClick={() => void commitMoveFolder(target.id)}
										>
											{target.name}
										</Button>
									))}
								</div>
							)}
							<div className={styles.rowBetween}>
								<span />
								<Button disabled={movingFolderBusy} onClick={() => setMovingFolder(null)}>
									{i18n.ts.cancel}
								</Button>
							</div>
						</div>
					</Modal>
				</div>
			</PullToRefresh>
		</PageWithHeader>
	);
});
