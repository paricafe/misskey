/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from 'react';
import { connectPakkiChannel, pakkiApi } from '../core/api-client.js';
import { useOptionalPakkiBridge } from '../core/host-context.js';
import { pakkiStorage } from '../core/storage.js';
import { PakkiModalWindow } from '../overlays/PakkiModalWindow.js';
import { mountPakkiOverlay, pakkiPopupMenu } from '../overlays/PakkiOverlayHost.js';
import { h } from '../shell/h.js';
import { buildPakkiDriveFileMenu } from './PakkiDriveFile.js';
import {
	checkPakkiDragDataType,
	getPakkiDragData,
	isFileDragEvent,
	resolveDropEffectForDrag,
	setPakkiDragData,
	usePakkiDriveEvent,
	useResolvedPakkiDriveContext,
} from './PakkiDriveProvider.js';
import {
	DISMISSED_TIPS_STORAGE_KEY,
	buildAddFileMenuItems,
	buildDriveContextMenu,
	buildDriveFilterMenuItems,
	buildDriveSortMenuItems,
	computeNextChosenFolders,
	computeNextSelectedFilesForClick,
	computeNextSelectedFilesForToggle,
	dedupeAppend,
	dedupePrepend,
	fetchDriveDirectoryContents,
	fetchMoreDriveFiles,
	fetchMoreDriveFolders,
	groupFilesByMonth,
	mergeUpdatedFilesInView,
	mergeUpdatedFoldersInView,
	performDeleteFolder,
	performMoveFilesBulk,
	performMoveFolderDrop,
	promptCreateFolder,
	promptMoveSelectedFilesBulk,
	promptRenameFolder,
	promptUrlUpload,
	reconcileSelectedFilesOnUpdate,
	resolveHierarchy,
} from './drive-state-actions.js';
import { getDefaultPakkiDriveLaunchers } from './drive-types.js';
import type * as Misskey from 'misskey-js';
import type {
	DragEvent as ReactDragEvent,
	MouseEvent as ReactMouseEvent,
} from 'react';
import type { PakkiDriveSortMode } from './drive-state-actions.js';
import type { PakkiDriveFileFilter } from './drive-types.js';

export type { PakkiDriveSortMode };

export type UsePakkiDriveStateOptions = {
	initialFolder?: Misskey.entities.DriveFolder | Misskey.entities.DriveFolder['id'] | null;
	type?: string;
	multiple?: boolean;
	maxSelect?: number;
	excludeSensitive?: boolean;
	select?: 'file' | 'folder' | null;
	selectedFolder?: Misskey.entities.DriveFolder | null;
	onChangeSelectedFiles?: (files: Misskey.entities.DriveFile[]) => void;
	onSelectedFiles?: (files: Misskey.entities.DriveFile[]) => void;
	onChangeSelection?: (files: Misskey.entities.DriveFile[]) => void;
	onChangeSelectedFolders?: (folders: Array<Misskey.entities.DriveFolder | null>) => void;
	onSelectedFolder?: (folder: Misskey.entities.DriveFolder | null) => void;
	onCd?: (folder: Misskey.entities.DriveFolder | null) => void;
	renderFolderWindow?: (folder: Misskey.entities.DriveFolder) => ReturnType<typeof h>;
};

export function usePakkiDriveState(options: UsePakkiDriveStateOptions) {
	const {
		initialFolder = null,
		type: propType,
		multiple = false,
		maxSelect,
		excludeSensitive = false,
		select = null,
		selectedFolder: selectedFolderProp,
		onChangeSelectedFiles,
		onSelectedFiles,
		onChangeSelection,
		onChangeSelectedFolders,
		onSelectedFolder,
		onCd,
		renderFolderWindow,
	} = options;

	const ctx = useResolvedPakkiDriveContext();
	const bridge = useOptionalPakkiBridge();

	const [folder, setFolder] = useState<Misskey.entities.DriveFolder | null>(null);
	const [hierarchyFolders, setHierarchyFolders] = useState<Misskey.entities.DriveFolder[]>([]);
	const [folders, setFolders] = useState<Misskey.entities.DriveFolder[]>([]);
	const [files, setFiles] = useState<Misskey.entities.DriveFile[]>([]);
	const [canFetchMoreFolders, setCanFetchMoreFolders] = useState(false);
	const [canFetchMoreFiles, setCanFetchMoreFiles] = useState(false);
	const [fetching, setFetching] = useState(true);
	const [fetchingMoreFiles, setFetchingMoreFiles] = useState(false);
	const [fetchingMoreFolders, setFetchingMoreFolders] = useState(false);

	const [draghover, setDraghover] = useState(false);
	const [isEditMode, setIsEditMode] = useState(false);
	const [sortMode, setSortMode] = useState<PakkiDriveSortMode>('+createdAt');
	const [fileFilter, setFileFilter] = useState<PakkiDriveFileFilter>('all');
	const [searchOpen, setSearchOpen] = useState(false);
	const [searchQuery, setSearchQuery] = useState('');

	const [selectedFiles, setSelectedFiles] = useState<Misskey.entities.DriveFile[]>([]);
	const [selectedFolders, setSelectedFolders] = useState<Misskey.entities.DriveFolder[]>(() => (
		select === 'folder' && selectedFolderProp ? [selectedFolderProp] : []
	));
	const [isRootSelected, setIsRootSelected] = useState(false);
	const [localUploadFolderId, setLocalUploadFolderId] = useState<string | null>(() => ctx.uploadFolder ?? null);
	const [tipDismissed, setTipDismissed] = useState(() => {
		const map = pakkiStorage.getJson<Record<string, boolean>>(DISMISSED_TIPS_STORAGE_KEY);
		return Boolean(map?.all ?? map?.drive);
	});

	const isDragSourceRef = useRef(false);
	const initSeqRef = useRef(0);
	const abortControllerRef = useRef<AbortController | null>(null);
	const folderRef = useRef(folder);
	folderRef.current = folder;
	const sortModeRef = useRef(sortMode);
	sortModeRef.current = sortMode;
	const searchQueryRef = useRef(searchQuery);
	searchQueryRef.current = searchQuery;

	const effectiveMaxSelect = multiple ? (maxSelect ?? Number.POSITIVE_INFINITY) : 1;
	const effectiveFileType = useMemo(() => {
		if (fileFilter !== 'all') return `${fileFilter}/*`;
		return propType;
	}, [fileFilter, propType]);
	const effectiveFileTypeRef = useRef(effectiveFileType);
	effectiveFileTypeRef.current = effectiveFileType;

	useEffect(() => {
		if (ctx.uploadFolder !== undefined) {
			setLocalUploadFolderId(ctx.uploadFolder ?? null);
		}
	}, [ctx.uploadFolder]);

	usePakkiDriveEvent('uploadFolderChanged', (nextId) => {
		setLocalUploadFolderId(nextId);
	});

	const emitSelectedFiles = useCallback((next: Misskey.entities.DriveFile[]) => {
		onChangeSelectedFiles?.(next);
		onSelectedFiles?.(next);
		onChangeSelection?.(next);
	}, [onChangeSelectedFiles, onChangeSelection, onSelectedFiles]);

	const emitSelectedFolders = useCallback((nextFolders: Misskey.entities.DriveFolder[], rootSelected: boolean) => {
		const combined: Array<Misskey.entities.DriveFolder | null> = rootSelected
			? [null, ...nextFolders]
			: nextFolders;
		onChangeSelectedFolders?.(combined);
		onSelectedFolder?.(combined[0] ?? null);
	}, [onChangeSelectedFolders, onSelectedFolder]);

	const loadDirectory = useCallback(async (
		targetFolder: Misskey.entities.DriveFolder | null,
		overrides?: {
			sort?: PakkiDriveSortMode;
			fileType?: string | undefined;
			search?: string;
		},
	): Promise<void> => {
		const seq = ++initSeqRef.current;
		abortControllerRef.current?.abort();
		const controller = new window.AbortController();
		abortControllerRef.current = controller;

		setFetching(true);
		try {
			const res = await fetchDriveDirectoryContents({
				folderId: targetFolder ? targetFolder.id : null,
				sortMode: overrides?.sort ?? sortModeRef.current,
				fileType: overrides && 'fileType' in overrides ? overrides.fileType : effectiveFileTypeRef.current,
				searchQuery: overrides?.search ?? searchQueryRef.current,
				signal: controller.signal,
			});
			if (seq !== initSeqRef.current) return;
			setFolders(res.folders);
			setFiles(res.files);
			setCanFetchMoreFolders(res.canFetchMoreFolders);
			setCanFetchMoreFiles(res.canFetchMoreFiles);
		} catch {
			if (seq !== initSeqRef.current) return;
		} finally {
			if (seq === initSeqRef.current) {
				setFetching(false);
			}
		}
	}, []);

	const fetchMoreFolders = useCallback(async () => {
		if (!canFetchMoreFolders || fetching || fetchingMoreFolders || folders.length === 0) return;
		setFetchingMoreFolders(true);
		const seq = initSeqRef.current;
		try {
			const { safe, canFetchMoreFolders: more } = await fetchMoreDriveFolders({
				folderId: folderRef.current ? folderRef.current.id : null,
				folders,
			});
			if (seq !== initSeqRef.current) return;
			setFolders((prev) => dedupeAppend(prev, safe));
			setCanFetchMoreFolders(more);
		} catch {
			// Ignore pagination fetch failure so UI stays interactive
		} finally {
			if (seq === initSeqRef.current) {
				setFetchingMoreFolders(false);
			}
		}
	}, [canFetchMoreFolders, fetching, fetchingMoreFolders, folders]);

	const fetchMoreFiles = useCallback(async () => {
		if (!canFetchMoreFiles || fetching || fetchingMoreFiles || files.length === 0) return;
		setFetchingMoreFiles(true);
		const seq = initSeqRef.current;
		try {
			const { safe, isOldest, canFetchMoreFiles: more } = await fetchMoreDriveFiles({
				folderId: folderRef.current ? folderRef.current.id : null,
				sortMode,
				fileType: effectiveFileType,
				files,
			});
			if (seq !== initSeqRef.current) return;
			setFiles((prev) => (isOldest ? dedupePrepend(prev, safe.toReversed()) : dedupeAppend(prev, safe)));
			setCanFetchMoreFiles(more);
		} catch {
			// Ignore pagination fetch failure so UI stays interactive
		} finally {
			if (seq === initSeqRef.current) {
				setFetchingMoreFiles(false);
			}
		}
	}, [canFetchMoreFiles, effectiveFileType, fetching, fetchingMoreFiles, files, sortMode]);

	const goRoot = useCallback((forceReload = false) => {
		if (folderRef.current == null && !forceReload) return;
		folderRef.current = null;
		setFolder(null);
		setHierarchyFolders([]);
		onCd?.(null);
		void loadDirectory(null);
	}, [loadDirectory, onCd]);

	const applyEnteredFolder = useCallback((resolved: Misskey.entities.DriveFolder) => {
		folderRef.current = resolved;
		setFolder(resolved);
		setHierarchyFolders(resolveHierarchy(resolved));
		onCd?.(resolved);
		void loadDirectory(resolved);
	}, [loadDirectory, onCd]);

	const cd = useCallback((target?: Misskey.entities.DriveFolder | Misskey.entities.DriveFolder['id'] | null) => {
		if (!target) {
			goRoot();
			return;
		}
		const targetId = typeof target === 'object' ? target.id : target;
		const targetFallback = typeof target === 'object' ? target : null;
		const seq = ++initSeqRef.current;
		setFetching(true);

		void pakkiApi<Misskey.entities.DriveFolder>('drive/folders/show', {
			folderId: targetId,
		}).then((folderToMove) => {
			if (seq !== initSeqRef.current) return;
			const resolved = (folderToMove as Misskey.entities.DriveFolder | null | undefined) ?? targetFallback;
			if (!resolved) {
				setFetching(false);
				return;
			}
			applyEnteredFolder(resolved);
		}).catch(() => {
			if (seq !== initSeqRef.current) return;
			if (targetFallback) {
				applyEnteredFolder(targetFallback);
			} else {
				setFetching(false);
			}
		});
	}, [applyEnteredFolder, goRoot]);

	const initialMountedRef = useRef(false);
	useEffect(() => {
		if (initialMountedRef.current) return;
		initialMountedRef.current = true;
		if (initialFolder) {
			cd(initialFolder);
		} else {
			void loadDirectory(null);
		}
		return () => {
			abortControllerRef.current?.abort();
		};
	}, [cd, initialFolder, loadDirectory]);

	useEffect(() => {
		if (!selectedFolderProp || select === 'folder') return;
		if (selectedFolderProp.id !== folderRef.current?.id) {
			cd(selectedFolderProp);
		}
	}, [cd, select, selectedFolderProp]);

	useEffect(() => {
		let disposed = false;
		let connection: ReturnType<typeof connectPakkiChannel> | null = null;
		try {
			connection = connectPakkiChannel('drive');
			const onCreated = (payload: unknown) => {
				if (disposed || !payload || typeof payload !== 'object') return;
				const created = payload as Misskey.entities.DriveFile;
				if ((created.folderId ?? null) === (folderRef.current?.id ?? null)) {
					setFiles((prev) => (prev.some((x) => x.id === created.id) ? prev : [created, ...prev]));
				}
			};
			connection.on('fileCreated', onCreated);
		} catch {
			// Ignore when realtime channel is unavailable in static/test environments
		}
		return () => {
			disposed = true;
			connection?.dispose();
		};
	}, []);

	usePakkiDriveEvent('driveFileCreated', (file) => {
		if ((file.folderId ?? null) === (folderRef.current?.id ?? null)) {
			setFiles((prev) => (prev.some((x) => x.id === file.id) ? prev : [file, ...prev]));
		}
	});

	usePakkiDriveEvent('driveFilesUpdated', (updatedList) => {
		const currentFolderId = folderRef.current?.id ?? null;
		setFiles((prev) => mergeUpdatedFilesInView(prev, updatedList, currentFolderId));
		setSelectedFiles((prev) => {
			const { next, changed } = reconcileSelectedFilesOnUpdate(prev, updatedList, currentFolderId);
			if (!changed) return prev;
			emitSelectedFiles(next);
			return next;
		});
	});

	usePakkiDriveEvent('driveFilesDeleted', (deletedList) => {
		const deletedIds = new Set(deletedList.map((f) => f.id));
		setFiles((prev) => prev.filter((f) => !deletedIds.has(f.id)));
		setSelectedFiles((prev) => {
			const next = prev.filter((f) => !deletedIds.has(f.id));
			if (next.length !== prev.length) {
				emitSelectedFiles(next);
				return next;
			}
			return prev;
		});
	});

	usePakkiDriveEvent('driveFoldersUpdated', (updatedList) => {
		const currentParentId = folderRef.current?.id ?? null;
		for (const updated of updatedList) {
			if (folderRef.current && updated.id === folderRef.current.id) {
				folderRef.current = updated;
				setFolder(updated);
			}
		}
		setFolders((prev) => mergeUpdatedFoldersInView(prev, updatedList, currentParentId));
	});

	usePakkiDriveEvent('driveFoldersDeleted', (deletedList) => {
		const deletedIds = new Set(deletedList.map((f) => f.id));
		setFolders((prev) => prev.filter((f) => !deletedIds.has(f.id)));
		setSelectedFolders((prev) => {
			const next = prev.filter((f) => !deletedIds.has(f.id));
			if (next.length !== prev.length) {
				emitSelectedFolders(next, isRootSelected);
				return next;
			}
			return prev;
		});
	});

	const handleUploadRequested = useCallback((uploadFiles: File[], targetFolder?: Misskey.entities.DriveFolder | null) => {
		const launchers = getDefaultPakkiDriveLaunchers();
		if (!launchers) return;
		void launchers.launchUploader(uploadFiles, {
			multiple: true,
			folderId: targetFolder?.id ?? null,
		});
	}, []);

	const handleUrlUpload = useCallback(() => (
		promptUrlUpload(folderRef.current ? folderRef.current.id : undefined)
	), []);

	const createFolder = useCallback(() => (
		promptCreateFolder(
			folderRef.current ? folderRef.current.id : undefined,
			ctx,
			(createdFolder) => {
				setFolders((prev) => (prev.some((f) => f.id === createdFolder.id) ? prev : [createdFolder, ...prev]));
			},
		)
	), [ctx]);

	const renameCurrentFolder = useCallback((folderToRename: Misskey.entities.DriveFolder) => (
		promptRenameFolder(folderToRename, ctx)
	), [ctx]);

	const deleteCurrentFolder = useCallback((folderToDelete: Misskey.entities.DriveFolder) => (
		performDeleteFolder({
			folderToDelete,
			localUploadFolderId,
			onClearUploadFolder: () => setLocalUploadFolderId(null),
			onCd: (parentId) => cd(parentId),
			ctx,
		})
	), [cd, ctx, localUploadFolderId]);

	const handleOpenFolderInWindow = useCallback((target: Misskey.entities.DriveFolder) => {
		if (ctx.onOpenFolderInWindow) {
			ctx.onOpenFolderInWindow(target);
			return;
		}
		mountPakkiOverlay((dispose) => h(PakkiModalWindow, {
			width: 800,
			height: 500,
			header: target.name,
			onClose: dispose,
			onClosed: dispose,
		}, renderFolderWindow?.(target)));
	}, [ctx, renderFolderWindow]);

	const toggleFileSelection = useCallback((file: Misskey.entities.DriveFile, toggleWhenSingle = false) => {
		if (excludeSensitive && file.isSensitive) return;
		setSelectedFiles((prev) => {
			const next = computeNextSelectedFilesForToggle(prev, file, {
				isEditMode,
				multiple,
				effectiveMaxSelect,
				toggleWhenSingle,
			});
			if (!next) return prev;
			emitSelectedFiles(next);
			return next;
		});
	}, [effectiveMaxSelect, emitSelectedFiles, excludeSensitive, isEditMode, multiple]);

	const handleFileClick = useCallback((ev: ReactMouseEvent<HTMLDivElement>, file: Misskey.entities.DriveFile) => {
		if (excludeSensitive && file.isSensitive) return;

		let editActive = isEditMode;
		if (ev.shiftKey && !isEditMode) {
			editActive = true;
			setIsEditMode(true);
		}

		if (select === 'file' || editActive) {
			setSelectedFiles((prev) => {
				const next = computeNextSelectedFilesForClick(prev, file, {
					editActive,
					multiple,
					effectiveMaxSelect,
				});
				if (!next) return prev;
				emitSelectedFiles(next);
				return next;
			});
			return;
		}

		const menu = buildPakkiDriveFileMenu(file, folderRef.current, ctx, bridge);
		const anchor = (ev.currentTarget ?? ev.target) instanceof HTMLElement
			? (ev.currentTarget ?? ev.target) as HTMLElement
			: null;
		void pakkiPopupMenu(menu, anchor);
	}, [bridge, ctx, effectiveMaxSelect, emitSelectedFiles, excludeSensitive, isEditMode, multiple, select]);

	const chooseFolder = useCallback((folderToChoose: Misskey.entities.DriveFolder) => {
		setSelectedFolders((prev) => {
			const res = computeNextChosenFolders(prev, folderToChoose, {
				multiple,
				effectiveMaxSelect,
				isRootSelected,
			});
			if (!res.changed) return prev;
			if (!multiple && isRootSelected) {
				setIsRootSelected(false);
			}
			emitSelectedFolders(res.nextFolders, res.nextRootSelected);
			return res.nextFolders;
		});
	}, [effectiveMaxSelect, emitSelectedFolders, isRootSelected, multiple]);

	const unchoseFolder = useCallback((folderToUnchose: Misskey.entities.DriveFolder) => {
		setSelectedFolders((prev) => {
			const next = prev.filter((f) => f.id !== folderToUnchose.id);
			emitSelectedFolders(next, isRootSelected);
			return next;
		});
	}, [emitSelectedFolders, isRootSelected]);

	const toggleRootSelection = useCallback((nextSelected: boolean) => {
		if (!multiple && nextSelected) {
			setSelectedFolders([]);
			setIsRootSelected(true);
			emitSelectedFolders([], true);
			return;
		}
		if (nextSelected && multiple && selectedFolders.length + 1 > effectiveMaxSelect) {
			return;
		}
		setIsRootSelected(nextSelected);
		emitSelectedFolders(selectedFolders, nextSelected);
	}, [effectiveMaxSelect, emitSelectedFolders, multiple, selectedFolders]);

	const moveFilesBulk = useCallback(() => (
		promptMoveSelectedFilesBulk(
			selectedFiles,
			folderRef.current ? folderRef.current.id : null,
			ctx,
		)
	), [ctx, selectedFiles]);

	const handleFileDragStart = useCallback((file: Misskey.entities.DriveFile, ev: ReactDragEvent<HTMLDivElement>) => {
		if (isEditMode) {
			let dragFiles = selectedFiles;
			if (!selectedFiles.some((f) => f.id === file.id)) {
				dragFiles = [...selectedFiles, file];
				setSelectedFiles(dragFiles);
				emitSelectedFiles(dragFiles);
			}
			ev.dataTransfer.effectAllowed = 'move';
			setPakkiDragData(ev, 'driveFiles', dragFiles);
		}
		isDragSourceRef.current = true;
	}, [emitSelectedFiles, isEditMode, selectedFiles]);

	const handleMainDragOver = useCallback((ev: ReactDragEvent<HTMLDivElement>) => {
		ev.preventDefault();
		ev.stopPropagation();

		if (isDragSourceRef.current) {
			ev.dataTransfer.dropEffect = 'none';
			return;
		}

		if (isFileDragEvent(ev) || checkPakkiDragDataType(ev, ['driveFiles', 'driveFolders'])) {
			ev.dataTransfer.dropEffect = resolveDropEffectForDrag(ev);
		} else {
			ev.dataTransfer.dropEffect = 'none';
		}
	}, []);

	const handleMainDragEnter = useCallback(() => {
		if (!isDragSourceRef.current) {
			setDraghover(true);
		}
	}, []);

	const handleMainDragLeave = useCallback((ev: ReactDragEvent<HTMLDivElement>) => {
		if (ev.relatedTarget == null || !ev.currentTarget.contains(ev.relatedTarget as Node)) {
			setDraghover(false);
		}
	}, []);

	const handleMainDrop = useCallback((ev: ReactDragEvent<HTMLDivElement>) => {
		ev.preventDefault();
		ev.stopPropagation();
		setDraghover(false);

		if (ev.dataTransfer.files.length > 0) {
			const launchers = getDefaultPakkiDriveLaunchers();
			void launchers?.launchUploader(Array.from(ev.dataTransfer.files), {
				multiple: true,
				folderId: folderRef.current?.id ?? null,
			});
			return;
		}

		const droppedFiles = getPakkiDragData(ev, 'driveFiles');
		if (droppedFiles != null && droppedFiles.length > 0) {
			void performMoveFilesBulk(droppedFiles, folderRef.current, ctx);
		}

		const droppedFolders = getPakkiDragData(ev, 'driveFolders');
		if (droppedFolders != null && droppedFolders.length > 0) {
			const droppedFolder = droppedFolders[0];
			if (!droppedFolder) return;
			void performMoveFolderDrop(droppedFolder, folderRef.current, folders, ctx);
		}
	}, [ctx, folders]);

	const handleSortChange = useCallback((nextSort: PakkiDriveSortMode) => {
		setSortMode(nextSort);
		sortModeRef.current = nextSort;
		void loadDirectory(folderRef.current, { sort: nextSort });
	}, [loadDirectory]);

	const handleFilterChange = useCallback((nextFilter: PakkiDriveFileFilter) => {
		setFileFilter(nextFilter);
		const nextType = nextFilter !== 'all' ? `${nextFilter}/*` : propType;
		effectiveFileTypeRef.current = nextType;
		void loadDirectory(folderRef.current, { fileType: nextType });
	}, [loadDirectory, propType]);

	const handleSearchChange = useCallback((nextQuery: string) => {
		setSearchQuery(nextQuery);
		searchQueryRef.current = nextQuery;
		void loadDirectory(folderRef.current, { search: nextQuery });
	}, [loadDirectory]);

	const handleToggleSearch = useCallback(() => {
		setSearchOpen((prev) => {
			if (prev && searchQueryRef.current !== '') {
				setSearchQuery('');
				searchQueryRef.current = '';
				void loadDirectory(folderRef.current, { search: '' });
			}
			return !prev;
		});
	}, [loadDirectory]);

	const getAddFileMenuItems = useCallback(() => (
		buildAddFileMenuItems(() => folderRef.current?.id ?? null, handleUrlUpload)
	), [handleUrlUpload]);

	const getSortMenuItems = useCallback(() => (
		buildDriveSortMenuItems(sortMode, handleSortChange)
	), [handleSortChange, sortMode]);

	const getFilterMenuItems = useCallback(() => (
		buildDriveFilterMenuItems(fileFilter, handleFilterChange)
	), [fileFilter, handleFilterChange]);

	const getMenu = useCallback(() => buildDriveContextMenu({
		currentFolder: folderRef.current,
		addFileMenuItems: getAddFileMenuItems(),
		filterMenuItems: getFilterMenuItems(),
		sortMenuItems: getSortMenuItems(),
		isEditMode,
		onToggleEditMode: (next) => setIsEditMode(next),
		onCreateFolder: createFolder,
		onRenameFolder: renameCurrentFolder,
		onDeleteFolder: deleteCurrentFolder,
	}), [
		createFolder,
		deleteCurrentFolder,
		getAddFileMenuItems,
		getFilterMenuItems,
		getSortMenuItems,
		isEditMode,
		renameCurrentFolder,
	]);

	const shouldBeGroupedByDate = sortMode === '+createdAt' || sortMode === '-createdAt';
	const filesTimeline = useMemo(() => groupFilesByMonth(files), [files]);

	const handleDismissTip = useCallback(() => {
		const existing = pakkiStorage.getJson<Record<string, boolean>>(DISMISSED_TIPS_STORAGE_KEY) ?? {};
		pakkiStorage.setJson(DISMISSED_TIPS_STORAGE_KEY, { ...existing, drive: true });
		setTipDismissed(true);
	}, []);

	const handleHideAllTips = useCallback(() => {
		const existing = pakkiStorage.getJson<Record<string, boolean>>(DISMISSED_TIPS_STORAGE_KEY) ?? {};
		pakkiStorage.setJson(DISMISSED_TIPS_STORAGE_KEY, { ...existing, all: true });
		setTipDismissed(true);
	}, []);

	return {
		folder,
		hierarchyFolders,
		folders,
		files,
		filesTimeline,
		shouldBeGroupedByDate,
		canFetchMoreFolders,
		canFetchMoreFiles,
		fetching,
		draghover,
		isEditMode,
		fileFilter,
		searchOpen,
		searchQuery,
		selectedFiles,
		selectedFolders,
		isRootSelected,
		localUploadFolderId,
		tipDismissed,
		isDragSourceRef,
		folderRef,
		setLocalUploadFolderId,
		cd,
		reload: () => loadDirectory(folderRef.current),
		createFolder,
		fetchMoreFolders,
		fetchMoreFiles,
		handleUploadRequested,
		handleOpenFolderInWindow,
		toggleFileSelection,
		handleFileClick,
		chooseFolder,
		unchoseFolder,
		toggleRootSelection,
		moveFilesBulk,
		handleFileDragStart,
		handleMainDragOver,
		handleMainDragEnter,
		handleMainDragLeave,
		handleMainDrop,
		handleSearchChange,
		handleToggleSearch,
		getAddFileMenuItems,
		getSortMenuItems,
		getFilterMenuItems,
		getMenu,
		handleDismissTip,
		handleHideAllTips,
	};
}
