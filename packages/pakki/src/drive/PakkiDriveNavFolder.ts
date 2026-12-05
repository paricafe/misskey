/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useState } from 'react';
import type { DragEvent as ReactDragEvent, MouseEvent as ReactMouseEvent } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '../core/api-client.js';
import { pakkiI18n } from '../core/runtime.js';
import { pakkiAlert } from '../overlays/PakkiOverlayHost.js';
import { cx, h } from '../shell/h.js';
import {
	checkPakkiDragDataType,
	emitPakkiDriveEvent,
	getPakkiDragData,
	isFileDragEvent,
	isPakkiCircularReferenceError,
	resolveDropEffectForDrag,
	useResolvedPakkiDriveContext,
} from './PakkiDriveProvider.js';
import styles from './pakki-drive.module.scss';

export type PakkiDriveNavFolderProps = {
	folder?: Misskey.entities.DriveFolder;
	parentFolder: Misskey.entities.DriveFolder | null;
	className?: string;
	onClick?: (ev: ReactMouseEvent<HTMLDivElement>) => void;
	onUpload?: (files: File[], folder?: Misskey.entities.DriveFolder | null) => void;
};

export function PakkiDriveNavFolder({
	folder,
	parentFolder,
	className,
	onClick,
	onUpload,
}: PakkiDriveNavFolderProps) {
	const ctx = useResolvedPakkiDriveContext();
	const [draghover, setDraghover] = useState(false);

	const handleDragOver = useCallback((ev: ReactDragEvent<HTMLDivElement>) => {
		ev.preventDefault();
		ev.stopPropagation();
		if (!ev.dataTransfer) return;

		if (folder == null && parentFolder == null) {
			ev.dataTransfer.dropEffect = 'none';
			return;
		}

		if (isFileDragEvent(ev) || checkPakkiDragDataType(ev, ['driveFiles', 'driveFolders'])) {
			ev.dataTransfer.dropEffect = resolveDropEffectForDrag(ev);
		} else {
			ev.dataTransfer.dropEffect = 'none';
		}
	}, [folder, parentFolder]);

	const handleDragEnter = useCallback(() => {
		if (folder || parentFolder) {
			setDraghover(true);
		}
	}, [folder, parentFolder]);

	const handleDragLeave = useCallback(() => {
		if (folder || parentFolder) {
			setDraghover(false);
		}
	}, [folder, parentFolder]);

	const handleDrop = useCallback((ev: ReactDragEvent<HTMLDivElement>) => {
		ev.preventDefault();
		ev.stopPropagation();
		setDraghover(false);

		if (!ev.dataTransfer) return;

		if (ev.dataTransfer.files.length > 0) {
			onUpload?.(Array.from(ev.dataTransfer.files), folder ?? null);
			return;
		}

		const droppedFiles = getPakkiDragData(ev, 'driveFiles');
		if (droppedFiles != null && droppedFiles.length > 0) {
			const targetFolderId = folder ? folder.id : null;
			void pakkiApi('drive/files/move-bulk', {
				fileIds: droppedFiles.map((f) => f.id),
				folderId: targetFolderId,
			}).then(() => {
				const updated = droppedFiles.map((item) => ({
					...item,
					folderId: targetFolderId,
					folder: folder ?? null,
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
			if (!droppedFolder) return;
			if (folder && droppedFolder.id === folder.id) return;

			const targetParentId = folder ? folder.id : null;
			void pakkiApi<Misskey.entities.DriveFolder>('drive/folders/update', {
				folderId: droppedFolder.id,
				parentId: targetParentId,
			}).then((res) => {
				const updated: Misskey.entities.DriveFolder = res ?? {
					...droppedFolder,
					parentId: targetParentId,
					parent: folder ?? null,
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

	return h('div', {
		role: 'button',
		tabIndex: 0,
		'data-drive-nav-folder-id': folder?.id ?? 'root',
		className: cx(styles.navFolderRoot, draghover && styles.navFolderDraghover, className),
		onClick,
		onKeyDown: (ev) => {
			if (ev.key === 'Enter' || ev.key === ' ') {
				ev.preventDefault();
				onClick?.(ev as unknown as ReactMouseEvent<HTMLDivElement>);
			}
		},
		onDragOver: handleDragOver,
		onDragEnter: handleDragEnter,
		onDragLeave: handleDragLeave,
		onDrop: handleDrop,
	},
	folder == null && h('i', { className: 'ti ti-cloud', style: { marginRight: '4px' } }),
	h('span', null, folder == null ? pakkiI18n.ts.drive : folder.name),
	);
}
