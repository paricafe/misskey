/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useRef, useState } from 'react';
import { pakkiApi } from '../core/api-client.js';
import { pakkiI18n } from '../core/runtime.js';
import {
	pakkiAlert,
	pakkiConfirm,
	pakkiContextMenu,
	pakkiInputText,
} from '../overlays/PakkiOverlayHost.js';
import { cx, h } from '../shell/h.js';
import {
	checkPakkiDragDataType,
	copyPakkiDriveToClipboard,
	emitPakkiDriveEvent,
	getPakkiDragData,
	isFileDragEvent,
	isPakkiCircularReferenceError,
	isPakkiFolderNotEmptyError,
	resolveDropEffectForDrag,
	setPakkiDragData,
	useResolvedPakkiDriveContext,
} from './PakkiDriveProvider.js';
import { getDefaultPakkiDriveLaunchers } from './drive-types.js';
import styles from './pakki-drive.module.scss';
import type { PakkiMenuItemInput } from '../overlays/PakkiMenu.js';
import type * as Misskey from 'misskey-js';
import type { DragEvent as ReactDragEvent, MouseEvent as ReactMouseEvent } from 'react';

export type PakkiDriveFolderProps = {
	folder: Misskey.entities.DriveFolder;
	isSelected?: boolean;
	selectMode?: boolean;
	uploadFolderId?: string | null;
	onClick?: (ev: ReactMouseEvent<HTMLDivElement>) => void;
	onChosen?: (folder: Misskey.entities.DriveFolder) => void;
	onUnchose?: (folder: Misskey.entities.DriveFolder) => void;
	onUpload?: (files: File[], folder: Misskey.entities.DriveFolder) => void;
	onDragStart?: (ev: ReactDragEvent<HTMLDivElement>) => void;
	onDragEnd?: (ev: ReactDragEvent<HTMLDivElement>) => void;
	onOpenInWindow?: (folder: Misskey.entities.DriveFolder) => void;
	onUploadFolderChanged?: (folderId: string | null) => void;
};

export function PakkiDriveFolder({
	folder,
	isSelected = false,
	selectMode = false,
	uploadFolderId,
	onClick,
	onChosen,
	onUnchose,
	onUpload,
	onDragStart,
	onDragEnd,
	onOpenInWindow,
	onUploadFolderChanged,
}: PakkiDriveFolderProps) {
	const ctx = useResolvedPakkiDriveContext();
	const effectiveUploadFolder = uploadFolderId !== undefined ? uploadFolderId : (ctx.uploadFolder ?? null);
	const [draghover, setDraghover] = useState(false);
	const isDraggingRef = useRef(false);

	const handleCheckboxClick = useCallback((ev: ReactMouseEvent<HTMLButtonElement>) => {
		ev.preventDefault();
		ev.stopPropagation();
		if (isSelected) {
			onUnchose?.(folder);
		} else {
			onChosen?.(folder);
		}
	}, [folder, isSelected, onChosen, onUnchose]);

	const handleDragOver = useCallback((ev: ReactDragEvent<HTMLDivElement>) => {
		ev.preventDefault();
		ev.stopPropagation();
		if (!ev.dataTransfer) return;

		if (isDraggingRef.current) {
			ev.dataTransfer.dropEffect = 'none';
			return;
		}

		if (isFileDragEvent(ev) || checkPakkiDragDataType(ev, ['driveFiles', 'driveFolders'])) {
			ev.dataTransfer.dropEffect = resolveDropEffectForDrag(ev);
		} else {
			ev.dataTransfer.dropEffect = 'none';
		}
	}, []);

	const handleDragEnter = useCallback((ev: ReactDragEvent<HTMLDivElement>) => {
		ev.preventDefault();
		if (!isDraggingRef.current) {
			setDraghover(true);
		}
	}, []);

	const handleDragLeave = useCallback(() => {
		setDraghover(false);
	}, []);

	const handleDrop = useCallback((ev: ReactDragEvent<HTMLDivElement>) => {
		ev.preventDefault();
		ev.stopPropagation();
		setDraghover(false);

		if (!ev.dataTransfer) return;

		if (ev.dataTransfer.files.length > 0) {
			onUpload?.(Array.from(ev.dataTransfer.files), folder);
			return;
		}

		const droppedFiles = getPakkiDragData(ev, 'driveFiles');
		if (droppedFiles != null && droppedFiles.length > 0) {
			void pakkiApi('drive/files/move-bulk', {
				fileIds: droppedFiles.map((f) => f.id),
				folderId: folder.id,
			}).then(() => {
				const updated = droppedFiles.map((x) => ({
					...x,
					folderId: folder.id,
					folder,
				}));
				emitPakkiDriveEvent('driveFilesUpdated', updated);
				for (const f of updated) {
					ctx.onFileUpdated?.(f);
				}
			}).catch((err: unknown) => {
				void pakkiAlert({
					type: 'error',
					text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
				});
			});
		}

		const droppedFolders = getPakkiDragData(ev, 'driveFolders');
		if (droppedFolders != null && droppedFolders.length > 0) {
			const droppedFolder = droppedFolders[0];
			if (!droppedFolder || droppedFolder.id === folder.id) return;

			void pakkiApi<Misskey.entities.DriveFolder>('drive/folders/update', {
				folderId: droppedFolder.id,
				parentId: folder.id,
			}).then((res) => {
				const updated: Misskey.entities.DriveFolder = res ?? {
					...droppedFolder,
					parentId: folder.id,
					parent: folder,
				};
				emitPakkiDriveEvent('driveFoldersUpdated', [updated]);
				ctx.onFolderUpdated?.(updated);
			}).catch((err: unknown) => {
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
			});
		}
	}, [ctx, folder, onUpload]);

	const handleDragStart = useCallback((ev: ReactDragEvent<HTMLDivElement>) => {
		if (!ev.dataTransfer) return;
		ev.dataTransfer.effectAllowed = 'move';
		setPakkiDragData(ev, 'driveFolders', [folder]);
		isDraggingRef.current = true;
		onDragStart?.(ev);
	}, [folder, onDragStart]);

	const handleDragEnd = useCallback((ev: ReactDragEvent<HTMLDivElement>) => {
		isDraggingRef.current = false;
		onDragEnd?.(ev);
	}, [onDragEnd]);

	const rename = useCallback(async () => {
		const { canceled, result: name } = await pakkiInputText({
			title: pakkiI18n.ts.renameFolder,
			placeholder: pakkiI18n.ts.inputNewFolderName,
			default: folder.name,
		});
		if (canceled || name == null) return;
		try {
			const res = await pakkiApi<Misskey.entities.DriveFolder>('drive/folders/update', {
				folderId: folder.id,
				name,
			});
			const updated: Misskey.entities.DriveFolder = res ?? { ...folder, name };
			emitPakkiDriveEvent('driveFoldersUpdated', [updated]);
			ctx.onFolderUpdated?.(updated);
		} catch (err: unknown) {
			void pakkiAlert({
				type: 'error',
				text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
			});
		}
	}, [ctx, folder]);

	const move = useCallback(async () => {
		const launchers = getDefaultPakkiDriveLaunchers();
		if (!launchers) return;
		const res = await launchers.selectDriveFolder(null);
		if (res.canceled) return;
		const target = res.folders[0] ?? null;
		if (target && target.id === folder.id) return;

		try {
			const updatedRes = await pakkiApi<Misskey.entities.DriveFolder>('drive/folders/update', {
				folderId: folder.id,
				parentId: target ? target.id : null,
			});
			const updated: Misskey.entities.DriveFolder = updatedRes ?? {
				...folder,
				parentId: target ? target.id : null,
				parent: target,
			};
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
	}, [ctx, folder]);

	const setAsUploadFolder = useCallback(() => {
		const nextId = effectiveUploadFolder === folder.id ? null : folder.id;
		onUploadFolderChanged?.(nextId);
		ctx.onUploadFolderChanged?.(nextId);
		emitPakkiDriveEvent('uploadFolderChanged', nextId);
	}, [ctx, effectiveUploadFolder, folder.id, onUploadFolderChanged]);

	const deleteFolder = useCallback(async () => {
		if (effectiveUploadFolder === folder.id) {
			const { canceled } = await pakkiConfirm({
				type: 'warning',
				text: pakkiI18n.ts.uploadFolderDeletionConfirm,
			});
			if (canceled) return;
		}

		try {
			await pakkiApi('drive/folders/delete', {
				folderId: folder.id,
			});
			if (effectiveUploadFolder === folder.id) {
				onUploadFolderChanged?.(null);
				ctx.onUploadFolderChanged?.(null);
				emitPakkiDriveEvent('uploadFolderChanged', null);
			}
			emitPakkiDriveEvent('driveFoldersDeleted', [folder]);
			ctx.onFolderDeleted?.(folder.id);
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
	}, [ctx, effectiveUploadFolder, folder, onUploadFolderChanged]);

	const handleContextMenu = useCallback((ev: ReactMouseEvent<HTMLDivElement>) => {
		ev.preventDefault();
		ev.stopPropagation();

		const menu: PakkiMenuItemInput[] = [{
			text: pakkiI18n.ts.openInWindow,
			icon: 'ti ti-app-window',
			action: () => {
				if (onOpenInWindow) {
					onOpenInWindow(folder);
				} else {
					ctx.onOpenFolderInWindow?.(folder);
				}
			},
		}, { type: 'divider' }, {
			text: pakkiI18n.ts.rename,
			icon: 'ti ti-forms',
			action: () => { void rename(); },
		}, {
			text: pakkiI18n.ts.move,
			icon: 'ti ti-folder-symlink',
			action: () => { void move(); },
		}, {
			text: pakkiI18n.ts.uploadFolder,
			icon: 'ti ti-upload',
			active: effectiveUploadFolder === folder.id,
			action: setAsUploadFolder,
		}, { type: 'divider' }, {
			text: pakkiI18n.ts.delete,
			icon: 'ti ti-trash',
			danger: true,
			action: () => { void deleteFolder(); },
		}, { type: 'divider' }, {
			icon: 'ti ti-hash',
			text: pakkiI18n.ts.copyFolderId,
			action: () => {
				copyPakkiDriveToClipboard(folder.id);
			},
		}];

		void pakkiContextMenu(menu, { pageX: ev.pageX, pageY: ev.pageY });
	}, [ctx, deleteFolder, effectiveUploadFolder, folder, move, onOpenInWindow, rename, setAsUploadFolder]);

	return h('div', {
		className: cx(styles.folderRoot, draghover && styles.folderDraghover),
		draggable: true,
		title: folder.name,
		'data-scroll-anchor': folder.id,
		'data-drive-folder-id': folder.id,
		onClick,
		onContextMenu: handleContextMenu,
		onDragOver: handleDragOver,
		onDragEnter: handleDragEnter,
		onDragLeave: handleDragLeave,
		onDrop: handleDrop,
		onDragStart: handleDragStart,
		onDragEnd: handleDragEnd,
	},
	h('svg', {
		className: styles.folderShape,
		viewBox: '0 0 200 150',
		preserveAspectRatio: 'none',
	},
	h('path', {
		d: 'M190,25C195.523,25 200,29.477 200,35C200,58.415 200,116.585 200,140C200,145.523 195.523,150 190,150C155.86,150 44.14,150 10,150C4.477,150 0,145.523 0,140C0,112.727 0,37.273 0,10C0,4.477 4.477,0 10,-0C26.642,0 59.332,0 70.858,0C73.51,-0 76.054,1.054 77.929,2.929C82.74,7.74 92.26,17.26 97.071,22.071C98.946,23.946 101.49,25 104.142,25C118.808,25 168.535,25 190,25Z',
		style: { fill: 'var(--MI_THEME-accentedBg)' },
	}),
	),
	h('div', { className: styles.folderName }, folder.name),
	effectiveUploadFolder === folder.id && h('div', { className: styles.folderUpload }, pakkiI18n.ts.uploadFolder),
	selectMode && h('button', {
		type: 'button',
		role: 'checkbox',
		'aria-checked': isSelected,
		'aria-label': folder.name,
		'data-testid': `drive-folder-checkbox-${folder.id}`,
		className: cx('_button', styles.folderCheckboxWrapper),
		onClick: handleCheckboxClick,
	},
	h('div', {
		className: cx(styles.folderCheckbox, isSelected && styles.folderCheckboxChecked, isSelected && 'ti ti-check'),
	}),
	),
	);
}
