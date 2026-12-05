/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback } from 'react';
import type { DragEvent as ReactDragEvent, MouseEvent as ReactMouseEvent } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '../core/api-client.js';
import { useOptionalPakkiBridge } from '../core/host-context.js';
import type { PakkiBridge } from '../core/types.js';
import { pakkiI18n } from '../core/runtime.js';
import { PakkiDriveFileThumbnail } from '../note/PakkiDriveFileThumbnail.js';
import { formatPakkiBytes, getPakkiMediaType, isPakkiPreviewableMime } from '../note/note-context.js';
import type { PakkiMenuItemInput } from '../overlays/PakkiMenu.js';
import {
	mountPakkiOverlay,
	pakkiAlert,
	pakkiConfirm,
	pakkiContextMenu,
	pakkiInputText,
	pakkiOpenLightbox,
} from '../overlays/PakkiOverlayHost.js';
import { cx, h } from '../shell/h.js';
import {
	copyPakkiDriveToClipboard,
	emitPakkiDriveEvent,
	setPakkiDragData,
	useResolvedPakkiDriveContext,
} from './PakkiDriveProvider.js';
import { PakkiFileCaptionEditWindow } from './PakkiFileCaptionEditWindow.js';
import { getDefaultPakkiDriveLaunchers } from './drive-types.js';
import type { PakkiDriveContextValue } from './drive-types.js';
import styles from './pakki-drive.module.scss';

export function buildPakkiDriveFileMenu(
	file: Misskey.entities.DriveFile,
	_folder: Misskey.entities.DriveFolder | null | undefined,
	ctx: PakkiDriveContextValue,
	bridge: PakkiBridge | null = null,
): PakkiMenuItemInput[] {
	const renameFile = async () => {
		const { canceled, result: name } = await pakkiInputText({
			title: pakkiI18n.ts.renameFile,
			placeholder: pakkiI18n.ts.inputNewFileName,
			default: file.name,
		});
		if (canceled || name == null) return;
		try {
			const updated = await pakkiApi<Misskey.entities.DriveFile>('drive/files/update', {
				fileId: file.id,
				name,
			});
			const nextFile = updated ?? { ...file, name };
			emitPakkiDriveEvent('driveFilesUpdated', [nextFile]);
			ctx.onFileUpdated?.(nextFile);
		} catch (err: unknown) {
			void pakkiAlert({
				type: 'error',
				title: pakkiI18n.ts.error,
				text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
			});
		}
	};

	const describeFile = () => {
		const launchers = getDefaultPakkiDriveLaunchers();
		if (launchers) {
			void launchers.editFileCaption(file);
			return;
		}
		mountPakkiOverlay((dispose) => h(PakkiFileCaptionEditWindow, {
			file,
			defaultValue: file.comment ?? '',
			onClosed: dispose,
		}));
	};

	const moveFile = async () => {
		const launchers = getDefaultPakkiDriveLaunchers();
		if (!launchers) return;
		const res = await launchers.selectDriveFolder(null);
		if (res.canceled) return;
		const targetFolder = res.folders[0] ?? null;
		const nextFolderId = targetFolder ? targetFolder.id : null;
		try {
			const updated = await pakkiApi<Misskey.entities.DriveFile>('drive/files/update', {
				fileId: file.id,
				folderId: nextFolderId,
			});
			const nextFile = updated ?? {
				...file,
				folderId: nextFolderId,
				folder: targetFolder,
			};
			emitPakkiDriveEvent('driveFilesUpdated', [nextFile]);
			ctx.onFileUpdated?.(nextFile);
		} catch (err: unknown) {
			void pakkiAlert({
				type: 'error',
				title: pakkiI18n.ts.error,
				text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
			});
		}
	};

	const toggleSensitive = async () => {
		try {
			const updated = await pakkiApi<Misskey.entities.DriveFile>('drive/files/update', {
				fileId: file.id,
				isSensitive: !file.isSensitive,
			});
			const nextFile = updated ?? { ...file, isSensitive: !file.isSensitive };
			emitPakkiDriveEvent('driveFilesUpdated', [nextFile]);
			ctx.onFileUpdated?.(nextFile);
		} catch (err: unknown) {
			void pakkiAlert({
				type: 'error',
				title: pakkiI18n.ts.error,
				text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
			});
		}
	};

	const deleteFile = async () => {
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.tsx.driveFileDeleteConfirm({ name: file.name }),
		});
		if (canceled) return;
		try {
			await pakkiApi('drive/files/delete', {
				fileId: file.id,
			});
			emitPakkiDriveEvent('driveFilesDeleted', [file]);
			ctx.onFileDeleted?.(file.id);
		} catch (err: unknown) {
			void pakkiAlert({
				type: 'error',
				title: pakkiI18n.ts.error,
				text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
			});
		}
	};

	const previewFile = () => {
		if (ctx.onPreviewFile) {
			ctx.onPreviewFile(file);
			return;
		}
		const mediaType = getPakkiMediaType(file);
		pakkiOpenLightbox([{
			id: file.id,
			type: (mediaType === 'unknown' ? 'image' : mediaType) as 'image' | 'video' | 'audio',
			url: file.url,
			thumbnailUrl: file.thumbnailUrl,
			width: file.properties?.width,
			height: file.properties?.height,
			filename: file.name,
			isSensitive: file.isSensitive,
			blurhash: file.blurhash,
			comment: file.comment,
		}]);
	};

	const menuItems: PakkiMenuItemInput[] = [];

	if (ctx.onOpenFileInWindow) {
		menuItems.push({
			text: pakkiI18n.ts.info,
			icon: 'ti ti-info-circle',
			action: () => {
				ctx.onOpenFileInWindow?.(file);
			},
		});
	} else {
		menuItems.push({
			type: 'link',
			to: `/my/drive/file/${file.id}`,
			text: pakkiI18n.ts.info,
			icon: 'ti ti-info-circle',
		});
	}

	if (ctx.onPreviewFile || isPakkiPreviewableMime(file.type)) {
		menuItems.push({
			text: pakkiI18n.ts.preview,
			icon: 'ti ti-photo-search',
			action: previewFile,
		});
	}

	menuItems.push({ type: 'divider' }, {
		text: pakkiI18n.ts.rename,
		icon: 'ti ti-forms',
		action: () => { void renameFile(); },
	}, {
		text: pakkiI18n.ts.move,
		icon: 'ti ti-folder-symlink',
		action: () => { void moveFile(); },
	}, {
		text: file.isSensitive ? pakkiI18n.ts.unmarkAsSensitive : pakkiI18n.ts.markAsSensitive,
		icon: file.isSensitive ? 'ti ti-eye' : 'ti ti-eye-exclamation',
		action: () => { void toggleSensitive(); },
	}, {
		text: pakkiI18n.ts.describeFile,
		icon: 'ti ti-text-caption',
		action: describeFile,
	}, { type: 'divider' }, {
		text: pakkiI18n.ts.createNoteFromTheFile,
		icon: 'ti ti-pencil',
		action: () => {
			if (ctx.onCreateNoteFromFile) {
				ctx.onCreateNoteFromFile(file);
			} else if (bridge) {
				void bridge.actions.openCompose({
					initialFiles: [file],
					instant: true,
				});
			}
		},
	}, {
		text: pakkiI18n.ts.copyUrl,
		icon: 'ti ti-link',
		action: () => copyPakkiDriveToClipboard(file.url),
	}, {
		type: 'a',
		href: file.url,
		target: '_blank',
		text: pakkiI18n.ts.download,
		icon: 'ti ti-download',
		download: file.name,
	}, { type: 'divider' }, {
		text: pakkiI18n.ts.delete,
		icon: 'ti ti-trash',
		danger: true,
		action: () => { void deleteFile(); },
	}, { type: 'divider' }, {
		icon: 'ti ti-hash',
		text: pakkiI18n.ts.copyFileId,
		action: () => copyPakkiDriveToClipboard(file.id),
	});

	return menuItems;
}

export type PakkiDriveFileProps = {
	file: Misskey.entities.DriveFile;
	folder: Misskey.entities.DriveFolder | null;
	isSelected?: boolean;
	isDisabled?: boolean;
	selectMode?: boolean;
	editMode?: boolean;
	onClick?: (ev: ReactMouseEvent<HTMLDivElement>) => void;
	onToggleSelect?: (file: Misskey.entities.DriveFile) => void;
	onDragStart?: (ev: ReactDragEvent<HTMLDivElement>) => void;
	onDragEnd?: (ev: ReactDragEvent<HTMLDivElement>) => void;
};

export function PakkiDriveFile({
	file,
	folder,
	isSelected = false,
	isDisabled = false,
	selectMode = false,
	editMode = false,
	onClick,
	onToggleSelect,
	onDragStart,
	onDragEnd,
}: PakkiDriveFileProps) {
	const ctx = useResolvedPakkiDriveContext();
	const bridge = useOptionalPakkiBridge();

	const currentUserExt = ctx.currentUser as { avatarId?: string | null; bannerId?: string | null } | null | undefined;
	const isAvatar = currentUserExt?.avatarId === file.id;
	const isBanner = currentUserExt?.bannerId === file.id;

	const title = `${file.name}\n${file.type} ${formatPakkiBytes(file.size)}`;
	const dotIdx = file.name.lastIndexOf('.');
	const baseName = dotIdx !== -1 ? file.name.substring(0, dotIdx) : file.name;
	const extension = dotIdx !== -1 ? file.name.substring(dotIdx) : null;

	const handleContextMenu = useCallback((ev: ReactMouseEvent<HTMLDivElement>) => {
		ev.preventDefault();
		ev.stopPropagation();
		const menu = buildPakkiDriveFileMenu(file, folder, ctx, bridge);
		void pakkiContextMenu(menu, { pageX: ev.pageX, pageY: ev.pageY });
	}, [bridge, ctx, file, folder]);

	const handleDragStart = useCallback((ev: ReactDragEvent<HTMLDivElement>) => {
		if (isDisabled) return;
		if (ev.dataTransfer) {
			ev.dataTransfer.effectAllowed = 'move';
			setPakkiDragData(ev, 'driveFiles', [file]);
		}
		onDragStart?.(ev);
	}, [file, isDisabled, onDragStart]);

	const handleCheckboxClick = useCallback((ev: ReactMouseEvent<HTMLButtonElement>) => {
		ev.preventDefault();
		ev.stopPropagation();
		if (isDisabled) return;
		onToggleSelect?.(file);
	}, [file, isDisabled, onToggleSelect]);

	return h('div', {
		className: cx(
			styles.fileRoot,
			isSelected && styles.fileIsSelected,
			isDisabled && styles.fileIsDisabled,
		),
		draggable: !isDisabled,
		title,
		'data-scroll-anchor': file.id,
		'data-drive-file-id': file.id,
		'aria-selected': isSelected || undefined,
		onClick,
		onContextMenu: handleContextMenu,
		onDragStart: handleDragStart,
		onDragEnd,
	},
	h('div', { style: { pointerEvents: 'none' } },
		isAvatar && h('div', { className: styles.fileLabel },
			h('img', { className: styles.fileLabelImg, src: '/client-assets/label.svg', alt: '' }),
			h('p', { className: styles.fileLabelText }, pakkiI18n.ts.avatar),
		),
		isBanner && h('div', { className: styles.fileLabel },
			h('img', { className: styles.fileLabelImg, src: '/client-assets/label.svg', alt: '' }),
			h('p', { className: styles.fileLabelText }, pakkiI18n.ts.banner),
		),
		file.isSensitive && h('div', { className: cx(styles.fileLabel, styles.fileLabelRed) },
			h('img', { className: styles.fileLabelImg, src: '/client-assets/label-red.svg', alt: '' }),
			h('p', { className: styles.fileLabelText }, pakkiI18n.ts.sensitive),
		),
		h(PakkiDriveFileThumbnail, {
			className: styles.fileThumbnail,
			file,
			fit: 'contain',
		}),
		h('p', { className: styles.fileName },
			h('span', null, baseName),
			extension != null && h('span', { style: { opacity: 0.5 } }, extension),
		),
	),
	(selectMode || editMode) && h('button', {
		type: 'button',
		role: 'checkbox',
		'aria-checked': isSelected,
		'aria-label': file.name,
		disabled: isDisabled,
		'data-testid': `drive-file-checkbox-${file.id}`,
		className: cx('_button', styles.fileCheckboxWrapper),
		onClick: handleCheckboxClick,
	},
	h('div', {
		className: cx(styles.folderCheckbox, isSelected && styles.folderCheckboxChecked, isSelected && 'ti ti-check'),
	}),
	),
	);
}
