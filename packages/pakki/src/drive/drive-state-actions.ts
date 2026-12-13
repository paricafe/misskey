/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { pakkiApi } from '../core/api-client.js';
import { pakkiI18n } from '../core/runtime.js';
import {
	pakkiAlert,
	pakkiConfirm,
	pakkiInputText,
} from '../overlays/PakkiOverlayHost.js';
import {
	emitPakkiDriveEvent,
	getPakkiDragData,
	isPakkiCircularReferenceError,
	isPakkiFolderNotEmptyError,
} from './PakkiDriveProvider.js';
import { getDefaultPakkiDriveLaunchers } from './drive-types.js';
import type * as Misskey from 'misskey-js';
import type { DragEvent as ReactDragEvent } from 'react';
import type { PakkiMenuItemInput } from '../overlays/PakkiMenu.js';
import type { PakkiDriveContextValue, PakkiDriveFileFilter } from './drive-types.js';

export const DRIVE_FIRST_FETCH_LIMIT = 15;
export const DRIVE_FETCH_LIMIT = 30;

export type PakkiDriveSortMode = NonNullable<Misskey.entities.DriveFilesRequest['sort']>;

export function getOldestId<T extends { id: string }>(list: readonly T[]): string | undefined {
	if (list.length === 0) return undefined;
	let min = list[0]?.id ?? '';
	for (let i = 1; i < list.length; i++) {
		const id = list[i]?.id;
		if (id != null && id < min) min = id;
	}
	return min;
}

export function getNewestId<T extends { id: string }>(list: readonly T[]): string | undefined {
	if (list.length === 0) return undefined;
	let max = list[0]?.id ?? '';
	for (let i = 1; i < list.length; i++) {
		const id = list[i]?.id;
		if (id != null && id > max) max = id;
	}
	return max;
}

export function dedupeAppend<T extends { id: string }>(existing: readonly T[], incoming: readonly T[]): T[] {
	const seen = new Set(existing.map((x) => x.id));
	const added: T[] = [];
	for (const item of incoming) {
		if (!seen.has(item.id)) {
			seen.add(item.id);
			added.push(item);
		}
	}
	return [...existing, ...added];
}

export function dedupePrepend<T extends { id: string }>(existing: readonly T[], incoming: readonly T[]): T[] {
	const seen = new Set(existing.map((x) => x.id));
	const added: T[] = [];
	for (const item of incoming) {
		if (!seen.has(item.id)) {
			seen.add(item.id);
			added.push(item);
		}
	}
	return [...added, ...existing];
}

export function matchesMimeType(fileType: string, pattern?: string | null): boolean {
	if (!pattern) return true;
	if (pattern.endsWith('/*')) {
		return fileType.startsWith(pattern.slice(0, -1));
	}
	return fileType === pattern;
}

export function resolveHierarchy(target: Misskey.entities.DriveFolder): Misskey.entities.DriveFolder[] {
	const hierarchy: Misskey.entities.DriveFolder[] = [];
	const visited = new Set<string>([target.id]);
	let current = target.parent ?? null;
	while (current && !visited.has(current.id)) {
		visited.add(current.id);
		hierarchy.unshift(current);
		current = current.parent ?? null;
	}
	return hierarchy;
}

export function groupFilesByMonth(
	files: readonly Misskey.entities.DriveFile[],
): Array<{ date: Date; items: Misskey.entities.DriveFile[] }> {
	const groups: Array<{ date: Date; items: Misskey.entities.DriveFile[] }> = [];
	for (const file of files) {
		const date = new Date(file.createdAt);
		const last = groups[groups.length - 1];
		if (
			!last
			|| last.date.getFullYear() !== date.getFullYear()
			|| last.date.getMonth() !== date.getMonth()
		) {
			groups.push({ date, items: [file] });
		} else {
			last.items.push(file);
		}
	}
	return groups;
}

export function mergeUpdatedFilesInView(
	prev: readonly Misskey.entities.DriveFile[],
	updatedList: readonly Misskey.entities.DriveFile[],
	currentFolderId: string | null,
): Misskey.entities.DriveFile[] {
	let next = prev.slice();
	for (const updated of updatedList) {
		const idx = next.findIndex((x) => x.id === updated.id);
		if (idx !== -1) {
			if ((updated.folderId ?? null) === currentFolderId) {
				next[idx] = updated;
			} else {
				next.splice(idx, 1);
			}
		} else if ((updated.folderId ?? null) === currentFolderId) {
			next = [updated, ...next];
		}
	}
	return next;
}

export function reconcileSelectedFilesOnUpdate(
	prev: readonly Misskey.entities.DriveFile[],
	updatedList: readonly Misskey.entities.DriveFile[],
	currentFolderId: string | null,
): { next: Misskey.entities.DriveFile[]; changed: boolean } {
	let changed = false;
	const next: Misskey.entities.DriveFile[] = [];
	for (const item of prev) {
		const match = updatedList.find((u) => u.id === item.id);
		if (!match) {
			next.push(item);
		} else if ((match.folderId ?? null) === currentFolderId) {
			changed = true;
			next.push(match);
		} else {
			changed = true;
		}
	}
	return { next, changed };
}

export function mergeUpdatedFoldersInView(
	prev: readonly Misskey.entities.DriveFolder[],
	updatedList: readonly Misskey.entities.DriveFolder[],
	currentParentId: string | null,
): Misskey.entities.DriveFolder[] {
	let next = prev.slice();
	for (const updated of updatedList) {
		const idx = next.findIndex((x) => x.id === updated.id);
		if (idx !== -1) {
			if ((updated.parentId ?? null) === currentParentId) {
				next[idx] = updated;
			} else {
				next.splice(idx, 1);
			}
		} else if ((updated.parentId ?? null) === currentParentId) {
			next = [updated, ...next];
		}
	}
	return next;
}

export function computeNextSelectedFilesForToggle(
	prev: readonly Misskey.entities.DriveFile[],
	file: Misskey.entities.DriveFile,
	options: {
		isEditMode: boolean;
		multiple: boolean;
		effectiveMaxSelect: number;
		toggleWhenSingle: boolean;
	},
): Misskey.entities.DriveFile[] | null {
	const isAlreadySelected = prev.some((f) => f.id === file.id);
	if (options.isEditMode || options.multiple) {
		if (isAlreadySelected) {
			return prev.filter((f) => f.id !== file.id);
		}
		if (prev.length >= options.effectiveMaxSelect) {
			return null;
		}
		return [...prev, file];
	}
	if (isAlreadySelected) {
		return options.toggleWhenSingle ? [] : prev.slice();
	}
	return [file];
}

export function computeNextSelectedFilesForClick(
	prev: readonly Misskey.entities.DriveFile[],
	file: Misskey.entities.DriveFile,
	options: {
		editActive: boolean;
		multiple: boolean;
		effectiveMaxSelect: number;
	},
): Misskey.entities.DriveFile[] | null {
	const isAlreadySelected = prev.some((f) => f.id === file.id);
	if (options.editActive || options.multiple) {
		if (isAlreadySelected) {
			return prev.filter((f) => f.id !== file.id);
		}
		if (!options.editActive && prev.length >= options.effectiveMaxSelect) {
			return null;
		}
		return [...prev, file];
	}
	if (isAlreadySelected) {
		return null;
	}
	return [file];
}

export function computeNextChosenFolders(
	prev: readonly Misskey.entities.DriveFolder[],
	folderToChoose: Misskey.entities.DriveFolder,
	options: {
		multiple: boolean;
		effectiveMaxSelect: number;
		isRootSelected: boolean;
	},
): { nextFolders: Misskey.entities.DriveFolder[]; nextRootSelected: boolean; changed: boolean } {
	const isAlreadySelected = prev.some((f) => f.id === folderToChoose.id);
	if (options.multiple) {
		if (isAlreadySelected) {
			return {
				nextFolders: prev.filter((f) => f.id !== folderToChoose.id),
				nextRootSelected: options.isRootSelected,
				changed: true,
			};
		}
		if (prev.length + (options.isRootSelected ? 1 : 0) >= options.effectiveMaxSelect) {
			return {
				nextFolders: prev.slice(),
				nextRootSelected: options.isRootSelected,
				changed: false,
			};
		}
		return {
			nextFolders: [...prev, folderToChoose],
			nextRootSelected: options.isRootSelected,
			changed: true,
		};
	}
	return {
		nextFolders: isAlreadySelected ? prev.slice() : [folderToChoose],
		nextRootSelected: false,
		changed: true,
	};
}

export async function fetchDriveDirectoryContents(params: {
	folderId: string | null;
	sortMode: PakkiDriveSortMode;
	fileType?: string | undefined;
	searchQuery: string;
	signal: AbortSignal;
}): Promise<{
	folders: Misskey.entities.DriveFolder[];
	files: Misskey.entities.DriveFile[];
	canFetchMoreFolders: boolean;
	canFetchMoreFiles: boolean;
}> {
	const activeSearch = params.searchQuery.trim();
	if (activeSearch !== '') {
		const [foundFolders, foundFiles] = await Promise.all([
			pakkiApi<Misskey.entities.DriveFolder[]>('drive/folders/find', {
				name: activeSearch,
				parentId: params.folderId,
			}, params.signal).catch(() => [] as Misskey.entities.DriveFolder[]),
			pakkiApi<Misskey.entities.DriveFile[]>('drive/files/find', {
				name: activeSearch,
				folderId: params.folderId,
			}, params.signal),
		]);

		const nextFolders = Array.isArray(foundFolders) ? foundFolders : [];
		const nextFiles = (Array.isArray(foundFiles) ? foundFiles : [])
			.filter((f) => matchesMimeType(f.type, params.fileType));
		return {
			folders: nextFolders,
			files: nextFiles,
			canFetchMoreFolders: false,
			canFetchMoreFiles: false,
		};
	}

	const isOldest = params.sortMode === '-createdAt';
	const filesParams: Record<string, unknown> = {
		folderId: params.folderId,
		limit: DRIVE_FETCH_LIMIT,
		allowPartial: true,
	};
	if (params.fileType) {
		filesParams.type = params.fileType;
	}
	if (params.sortMode !== '+createdAt' && params.sortMode !== '-createdAt') {
		filesParams.sort = params.sortMode;
	}
	if (isOldest) {
		filesParams.sinceId = '0';
	}

	const foldersParams: Record<string, unknown> = {
		folderId: params.folderId,
		limit: DRIVE_FETCH_LIMIT,
		allowPartial: true,
	};

	const [foldersRes, filesRes] = await Promise.all([
		pakkiApi<Misskey.entities.DriveFolder[]>('drive/folders', foldersParams, params.signal),
		pakkiApi<Misskey.entities.DriveFile[]>('drive/files', filesParams, params.signal),
	]);

	const safeFolders = Array.isArray(foldersRes) ? foldersRes : [];
	const safeFiles = Array.isArray(filesRes) ? filesRes : [];
	return {
		folders: safeFolders,
		files: safeFiles,
		canFetchMoreFolders: safeFolders.length >= DRIVE_FIRST_FETCH_LIMIT,
		canFetchMoreFiles: safeFiles.length >= DRIVE_FIRST_FETCH_LIMIT,
	};
}

export async function fetchMoreDriveFolders(params: {
	folderId: string | null;
	folders: readonly Misskey.entities.DriveFolder[];
}): Promise<{ safe: Misskey.entities.DriveFolder[]; canFetchMoreFolders: boolean }> {
	const res = await pakkiApi<Misskey.entities.DriveFolder[]>('drive/folders', {
		folderId: params.folderId,
		limit: DRIVE_FETCH_LIMIT,
		untilId: getOldestId(params.folders),
	});
	const safe = Array.isArray(res) ? res : [];
	return {
		safe,
		canFetchMoreFolders: safe.length >= DRIVE_FIRST_FETCH_LIMIT,
	};
}

export async function fetchMoreDriveFiles(params: {
	folderId: string | null;
	sortMode: PakkiDriveSortMode;
	fileType?: string | undefined;
	files: readonly Misskey.entities.DriveFile[];
}): Promise<{ safe: Misskey.entities.DriveFile[]; isOldest: boolean; canFetchMoreFiles: boolean }> {
	const isOldest = params.sortMode === '-createdAt';
	const requestParams: Record<string, unknown> = {
		folderId: params.folderId,
		limit: DRIVE_FETCH_LIMIT,
	};
	if (params.fileType) {
		requestParams.type = params.fileType;
	}
	if (params.sortMode !== '+createdAt' && params.sortMode !== '-createdAt') {
		requestParams.sort = params.sortMode;
	}
	if (isOldest) {
		requestParams.sinceId = getNewestId(params.files);
	} else {
		requestParams.untilId = getOldestId(params.files);
	}
	const res = await pakkiApi<Misskey.entities.DriveFile[]>('drive/files', requestParams);
	const safe = Array.isArray(res) ? res : [];
	return {
		safe,
		isOldest,
		canFetchMoreFiles: safe.length >= DRIVE_FIRST_FETCH_LIMIT,
	};
}

export async function promptUrlUpload(folderId: string | undefined): Promise<void> {
	const { canceled, result: url } = await pakkiInputText({
		title: pakkiI18n.ts.uploadFromUrl,
		type: 'url',
		placeholder: pakkiI18n.ts.uploadFromUrlDescription,
	});
	if (canceled || !url) return;

	try {
		await pakkiApi('drive/files/upload-from-url', {
			url,
			folderId,
		});
		void pakkiAlert({
			title: pakkiI18n.ts.uploadFromUrlRequested,
			text: pakkiI18n.ts.uploadFromUrlMayTakeTime,
		});
	} catch (err: unknown) {
		void pakkiAlert({
			type: 'error',
			text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
		});
	}
}

export async function promptCreateFolder(
	parentId: string | undefined,
	ctx: PakkiDriveContextValue,
	onCreated: (createdFolder: Misskey.entities.DriveFolder) => void,
): Promise<void> {
	const { canceled, result: name } = await pakkiInputText({
		title: pakkiI18n.ts.createFolder,
		placeholder: pakkiI18n.ts.folderName,
	});
	if (canceled || name == null || name.trim() === '') return;

	try {
		const createdFolder = await pakkiApi<Misskey.entities.DriveFolder>('drive/folders/create', {
			name,
			parentId,
		});
		onCreated(createdFolder);
		emitPakkiDriveEvent('driveFolderCreated', createdFolder);
		ctx.onFolderCreated?.(createdFolder);
	} catch (err: unknown) {
		void pakkiAlert({
			type: 'error',
			text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
		});
	}
}

export async function promptRenameFolder(
	folderToRename: Misskey.entities.DriveFolder,
	ctx: PakkiDriveContextValue,
): Promise<void> {
	const { canceled, result: name } = await pakkiInputText({
		title: pakkiI18n.ts.renameFolder,
		placeholder: pakkiI18n.ts.inputNewFolderName,
		default: folderToRename.name,
	});
	if (canceled || name == null) return;

	try {
		const res = await pakkiApi<Misskey.entities.DriveFolder>('drive/folders/update', {
			folderId: folderToRename.id,
			name,
		});
		const updatedFolder: Misskey.entities.DriveFolder =
			(res as Misskey.entities.DriveFolder | null | undefined) ?? { ...folderToRename, name };
		emitPakkiDriveEvent('driveFoldersUpdated', [updatedFolder]);
		ctx.onFolderUpdated?.(updatedFolder);
	} catch (err: unknown) {
		void pakkiAlert({
			type: 'error',
			text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
		});
	}
}

export async function performDeleteFolder(params: {
	folderToDelete: Misskey.entities.DriveFolder;
	localUploadFolderId: string | null;
	onClearUploadFolder: () => void;
	onCd: (parentId: string | null) => void;
	ctx: PakkiDriveContextValue;
}): Promise<void> {
	const { folderToDelete, localUploadFolderId, onClearUploadFolder, onCd, ctx } = params;
	if (localUploadFolderId === folderToDelete.id) {
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.ts.uploadFolderDeletionConfirm,
		});
		if (canceled) return;
	}

	try {
		await pakkiApi('drive/folders/delete', {
			folderId: folderToDelete.id,
		});
		if (localUploadFolderId === folderToDelete.id) {
			onClearUploadFolder();
			ctx.onUploadFolderChanged?.(null);
			emitPakkiDriveEvent('uploadFolderChanged', null);
		}
		onCd(folderToDelete.parentId ?? null);
		emitPakkiDriveEvent('driveFoldersDeleted', [folderToDelete]);
		ctx.onFolderDeleted?.(folderToDelete.id);
	} catch (err: unknown) {
		if (isPakkiFolderNotEmptyError(err)) {
			void pakkiAlert({
				type: 'error',
				title: pakkiI18n.ts.unableToDelete,
				text: pakkiI18n.ts.hasChildFilesOrFolders,
			});
		} else {
			void pakkiAlert({
				type: 'error',
				text: pakkiI18n.ts.unableToDelete,
			});
		}
	}
}

export async function performMoveFilesBulk(
	files: readonly Misskey.entities.DriveFile[],
	targetFolder: Misskey.entities.DriveFolder | null,
	ctx: PakkiDriveContextValue,
): Promise<void> {
	const targetFolderId = targetFolder?.id ?? null;
	const filesToMove = files.filter(file => file.folderId !== targetFolderId);
	if (filesToMove.length === 0) return;
	try {
		await pakkiApi('drive/files/move-bulk', {
			fileIds: filesToMove.map((f) => f.id),
			folderId: targetFolderId,
		});
		const updated = filesToMove.map((x) => ({
			...x,
			folderId: targetFolderId,
			folder: targetFolder,
		}));
		emitPakkiDriveEvent('driveFilesUpdated', updated);
		for (const f of updated) {
			ctx.onFileUpdated?.(f);
		}
	} catch (err: unknown) {
		void pakkiAlert({
			type: 'error',
			text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
		});
	}
}

export async function promptMoveSelectedFilesBulk(
	selectedFiles: readonly Misskey.entities.DriveFile[],
	currentFolderId: string | null,
	ctx: PakkiDriveContextValue,
): Promise<void> {
	if (selectedFiles.length === 0) return;
	const launchers = getDefaultPakkiDriveLaunchers();
	if (!launchers) return;

	const res = await launchers.selectDriveFolder(currentFolderId);
	if (res.canceled) return;

	const targetFolder = res.folders[0] ?? null;
	await performMoveFilesBulk(selectedFiles, targetFolder, ctx);
}

export async function performMoveFolder(
	folder: Misskey.entities.DriveFolder,
	targetFolder: Misskey.entities.DriveFolder | null,
	ctx: PakkiDriveContextValue,
): Promise<void> {
	const parentId = targetFolder?.id ?? null;
	if (folder.id === parentId || folder.parentId === parentId) return;

	try {
		const res = await pakkiApi<Misskey.entities.DriveFolder | null>('drive/folders/update', {
			folderId: folder.id,
			parentId,
		});
		const updated = res ?? { ...folder, parentId, parent: targetFolder };
		emitPakkiDriveEvent('driveFoldersUpdated', [updated]);
		ctx.onFolderUpdated?.(updated);
	} catch (err: unknown) {
		if (isPakkiCircularReferenceError(err)) {
			void pakkiAlert({
				type: 'error',
				title: pakkiI18n.ts.unableToProcess,
				text: pakkiI18n.ts.circularReferenceFolder,
			});
		} else {
			void pakkiAlert({
				type: 'error',
				text: pakkiI18n.ts.somethingHappened,
			});
		}
	}
}

export function moveDroppedDriveItems(
	ev: ReactDragEvent<HTMLElement>,
	targetFolder: Misskey.entities.DriveFolder | null,
	ctx: PakkiDriveContextValue,
	foldersInTarget?: readonly Misskey.entities.DriveFolder[],
): void {
	const files = getPakkiDragData(ev, 'driveFiles');
	if (Array.isArray(files) && files.length > 0) {
		if (files.some(file => !file?.id)) return;
		void performMoveFilesBulk(files, targetFolder, ctx);
		return;
	}

	const folder = getPakkiDragData(ev, 'driveFolders')?.[0];
	if (!folder?.id || foldersInTarget?.some(item => item.id === folder.id)) return;
	void performMoveFolder(folder, targetFolder, ctx);
}

export function buildAddFileMenuItems(
	getCurrentFolderId: () => string | null,
	onUrlUpload: () => Promise<void>,
): PakkiMenuItemInput[] {
	return [{
		text: pakkiI18n.ts.upload,
		icon: 'ti ti-upload',
		action: () => {
			const launchers = getDefaultPakkiDriveLaunchers();
			void launchers?.chooseFileFromPcAndUpload({
				multiple: true,
				folderId: getCurrentFolderId(),
			});
		},
	}, {
		text: pakkiI18n.ts.fromUrl,
		icon: 'ti ti-link',
		action: () => { void onUrlUpload(); },
	}];
}

export function buildDriveSortMenuItems(
	sortMode: PakkiDriveSortMode,
	onSortChange: (nextSort: PakkiDriveSortMode) => void,
): PakkiMenuItemInput[] {
	return [{
		text: `${pakkiI18n.ts.registeredDate} (${pakkiI18n.ts.descendingOrder})`,
		icon: 'ti ti-sort-descending-letters',
		action: () => onSortChange('+createdAt'),
		active: sortMode === '+createdAt',
	}, {
		text: `${pakkiI18n.ts.registeredDate} (${pakkiI18n.ts.ascendingOrder})`,
		icon: 'ti ti-sort-ascending-letters',
		action: () => onSortChange('-createdAt'),
		active: sortMode === '-createdAt',
	}, {
		text: `${pakkiI18n.ts.size} (${pakkiI18n.ts.descendingOrder})`,
		icon: 'ti ti-sort-descending-letters',
		action: () => onSortChange('+size'),
		active: sortMode === '+size',
	}, {
		text: `${pakkiI18n.ts.size} (${pakkiI18n.ts.ascendingOrder})`,
		icon: 'ti ti-sort-ascending-letters',
		action: () => onSortChange('-size'),
		active: sortMode === '-size',
	}, {
		text: `${pakkiI18n.ts.name} (${pakkiI18n.ts.descendingOrder})`,
		icon: 'ti ti-sort-descending-letters',
		action: () => onSortChange('+name'),
		active: sortMode === '+name',
	}, {
		text: `${pakkiI18n.ts.name} (${pakkiI18n.ts.ascendingOrder})`,
		icon: 'ti ti-sort-ascending-letters',
		action: () => onSortChange('-name'),
		active: sortMode === '-name',
	}];
}

export function buildDriveFilterMenuItems(
	fileFilter: PakkiDriveFileFilter,
	onFilterChange: (nextFilter: PakkiDriveFileFilter) => void,
): PakkiMenuItemInput[] {
	return [{
		type: 'radioOption',
		text: pakkiI18n.ts.all,
		active: fileFilter === 'all',
		action: () => onFilterChange('all'),
	}, {
		type: 'radioOption',
		text: pakkiI18n.ts.image,
		active: fileFilter === 'image',
		action: () => onFilterChange('image'),
	}, {
		type: 'radioOption',
		text: pakkiI18n.ts.video,
		active: fileFilter === 'video',
		action: () => onFilterChange('video'),
	}, {
		type: 'radioOption',
		text: pakkiI18n.ts.audio,
		active: fileFilter === 'audio',
		action: () => onFilterChange('audio'),
	}];
}

export function buildDriveContextMenu(params: {
	currentFolder: Misskey.entities.DriveFolder | null;
	addFileMenuItems: PakkiMenuItemInput[];
	filterMenuItems: PakkiMenuItemInput[];
	sortMenuItems: PakkiMenuItemInput[];
	isEditMode: boolean;
	onToggleEditMode: (next: boolean) => void;
	onCreateFolder: () => Promise<void>;
	onRenameFolder: (folder: Misskey.entities.DriveFolder) => Promise<void>;
	onDeleteFolder: (folder: Misskey.entities.DriveFolder) => Promise<void>;
}): PakkiMenuItemInput[] {
	const menu: PakkiMenuItemInput[] = [{
		text: pakkiI18n.ts.addFile,
		type: 'label',
	},
																																					...params.addFileMenuItems,
																																					{ type: 'divider' }, {
																																						text: params.currentFolder ? params.currentFolder.name : pakkiI18n.ts.drive,
																																						type: 'label',
																																					}, {
																																						type: 'parent',
																																						text: pakkiI18n.ts.filter,
																																						icon: 'ti ti-filter',
																																						children: params.filterMenuItems,
																																					}, {
																																						type: 'parent',
																																						text: pakkiI18n.ts.sort,
																																						icon: 'ti ti-arrows-sort',
																																						children: params.sortMenuItems,
																																					}];

	if (params.currentFolder) {
		const current = params.currentFolder;
		menu.push({
			text: pakkiI18n.ts.renameFolder,
			icon: 'ti ti-forms',
			action: () => { void params.onRenameFolder(current); },
		}, {
			text: pakkiI18n.ts.deleteFolder,
			icon: 'ti ti-trash',
			action: () => { void params.onDeleteFolder(current); },
		});
	}

	menu.push({
		text: pakkiI18n.ts.createFolder,
		icon: 'ti ti-folder-plus',
		action: () => { void params.onCreateFolder(); },
	}, { type: 'divider' }, {
		type: 'switch',
		text: pakkiI18n.ts.edit,
		icon: 'ti ti-pointer',
		checked: params.isEditMode,
		onChange: params.onToggleEditMode,
	});

	return menu;
}
