/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useRef, useState } from 'react';
import { pakkiApi } from '../core/api-client.js';
import { pakkiI18n } from '../core/runtime.js';
import { getDefaultPakkiDriveLaunchers } from '../drive/drive-types.js';
import { PakkiDriveFileThumbnail } from '../note/PakkiDriveFileThumbnail.js';
import { formatPakkiBytes, getPakkiMediaType, isPakkiPreviewableMime } from '../note/note-context.js';
import {
	mountPakkiOverlay,
	pakkiConfirm,
	pakkiContextMenu,
	pakkiInputText,
	pakkiOpenLightbox,
	pakkiPopupMenu,
	pakkiToast,
} from '../overlays/PakkiOverlayHost.js';
import { PakkiSystemIcon } from '../overlays/PakkiSystemIcon.js';
import { cx, Fragment, h } from '../shell/h.js';
import { PakkiButton } from '../ui/PakkiButton.js';
import { PakkiCondensedLine } from '../ui/PakkiCondensedLine.js';
import { PakkiLoading } from '../ui/PakkiLoading.js';
import styles from './pakki-post-form-attaches.module.scss';
import type { PakkiMenuItemInput } from '../overlays/PakkiMenu.js';
import type { PakkiLightboxContent } from '../overlays/PakkiMediaLightbox.js';
import type { PakkiUploadItem, PakkiUploaderController } from '../drive/drive-types.js';
import type * as Misskey from 'misskey-js';
import type {
	CSSProperties,
	DragEvent as ReactDragEvent,
	KeyboardEvent as ReactKeyboardEvent,
	MouseEvent as ReactMouseEvent,
} from 'react';

export type PakkiPostFormAttachesProps = {
	files: Misskey.entities.DriveFile[];
	deferPersistence?: boolean;
	onChangeFiles?: (nextFiles: Misskey.entities.DriveFile[]) => void;
	onDetach?: (fileId: string) => void;
	onChangeSensitive?: (file: Misskey.entities.DriveFile, isSensitive: boolean) => void;
	onChangeName?: (file: Misskey.entities.DriveFile, newName: string) => void;
	onChangeComment?: (file: Misskey.entities.DriveFile, comment: string | null) => void;
	onFileDeleted?: (file: Misskey.entities.DriveFile) => void;
	uploadItems?: readonly PakkiUploadItem[];
	uploader?: PakkiUploaderController | null;
	devMode?: boolean;
	mock?: boolean;
	className?: string;
};

function getUploadName(item: PakkiUploadItem): string {
	return item.name + (item.name.endsWith(item.suffix) ? '' : item.suffix);
}

function getUploadNameParts(item: PakkiUploadItem): { baseName: string; extension: string | null } {
	const name = getUploadName(item);
	const extensionIndex = name.lastIndexOf('.');
	if (extensionIndex === -1) {
		return { baseName: name, extension: null };
	}
	return {
		baseName: name.substring(0, extensionIndex),
		extension: name.substring(extensionIndex),
	};
}

function getFileBadgeText(file: Misskey.entities.DriveFile): string | null {
	if (file.type === 'image/svg+xml') return 'SVG';
	if (!file.type.startsWith('image/') && !file.type.startsWith('video/')) {
		const ext = file.name.split('.').pop()?.trim().toUpperCase();
		if (ext && ext.length <= 4) return ext;
		return 'FILE';
	}
	return null;
}

export function PakkiPostFormAttaches({
	files,
	deferPersistence = false,
	onChangeFiles,
	onDetach,
	onChangeSensitive,
	onChangeName,
	onChangeComment,
	onFileDeleted,
	uploadItems = [],
	uploader = null,
	devMode = false,
	mock = false,
	className,
}: PakkiPostFormAttachesProps) {
	const menuShowingRef = useRef(false);
	const draggedIdRef = useRef<string | null>(null);
	const [dragTargetId, setDragTargetId] = useState<string | null>(null);

	const detachMedia = useCallback((id: string) => {
		if (mock) return;
		if (onDetach) {
			onDetach(id);
		} else {
			onChangeFiles?.(files.filter((x) => x.id !== id));
		}
	}, [files, mock, onChangeFiles, onDetach]);

	const detachAndDeleteMedia = useCallback(async (file: Misskey.entities.DriveFile) => {
		if (mock) return;

		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.tsx.driveFileDeleteConfirm({ name: file.name }),
		});
		if (canceled) return;

		await pakkiApi('drive/files/delete', { fileId: file.id });
		detachMedia(file.id);
		onFileDeleted?.(file);
	}, [detachMedia, mock, onFileDeleted]);

	const toggleSensitive = useCallback((file: Misskey.entities.DriveFile) => {
		const nextSensitive = !file.isSensitive;
		if (mock) {
			onChangeSensitive?.(file, nextSensitive);
			return;
		}
		if (deferPersistence) {
			onChangeSensitive?.(file, nextSensitive);
			onChangeFiles?.(files.map((item) => (item.id === file.id ? { ...item, isSensitive: nextSensitive } : item)));
			return;
		}
		void pakkiApi('drive/files/update', {
			fileId: file.id,
			isSensitive: nextSensitive,
		}).then(() => {
			onChangeSensitive?.(file, nextSensitive);
			onChangeFiles?.(files.map((item) => (item.id === file.id ? { ...item, isSensitive: nextSensitive } : item)));
		});
	}, [deferPersistence, files, mock, onChangeFiles, onChangeSensitive]);

	const renameFile = useCallback(async (file: Misskey.entities.DriveFile) => {
		if (mock) return;
		const { canceled, result } = await pakkiInputText({
			title: pakkiI18n.ts.enterFileName,
			default: file.name,
			minLength: 1,
		});
		if (canceled || !result) return;

		await pakkiApi('drive/files/update', {
			fileId: file.id,
			name: result,
		});
		onChangeName?.(file, result);
		onChangeFiles?.(files.map((item) => (item.id === file.id ? { ...item, name: result } : item)));
	}, [files, mock, onChangeFiles, onChangeName]);

	const describeFile = useCallback(async (file: Misskey.entities.DriveFile) => {
		if (mock) return;
		if (deferPersistence) {
			try {
				const mod = await import('../drive/PakkiFileCaptionEditWindow.js');
				const edited = await new Promise<string | null | undefined>((resolve) => {
					let resolved = false;
					mountPakkiOverlay((dispose) => h(mod.PakkiFileCaptionEditWindow, {
						file,
						defaultValue: file.comment ?? '',
						saveToApi: false,
						onDoneCaption: (caption) => {
							resolved = true;
							resolve(caption.trim().length === 0 ? null : caption);
						},
						onCancel: () => {
							if (!resolved) {
								resolved = true;
								resolve(undefined);
							}
						},
						onClosed: () => {
							dispose();
							if (!resolved) {
								resolved = true;
								resolve(undefined);
							}
						},
					}));
				});
				if (edited !== undefined) {
					onChangeComment?.(file, edited);
					onChangeFiles?.(files.map((item) => (item.id === file.id ? { ...item, comment: edited } : item)));
				}
				return;
			} catch {
			}
			const { canceled, result } = await pakkiInputText({
				title: pakkiI18n.ts.describeFile,
				placeholder: pakkiI18n.ts.inputNewDescription,
				default: file.comment ?? '',
			});
			if (canceled) return;
			const comment = !result || result.trim().length === 0 ? null : result;
			onChangeComment?.(file, comment);
			onChangeFiles?.(files.map((item) => (item.id === file.id ? { ...item, comment } : item)));
			return;
		}
		const launcher = getDefaultPakkiDriveLaunchers();
		if (launcher?.editFileCaption) {
			const updated = await launcher.editFileCaption(file);
			if (updated) {
				onChangeComment?.(updated, updated.comment ?? null);
				onChangeFiles?.(files.map((item) => (item.id === file.id ? updated : item)));
			}
			return;
		}

		const { canceled, result } = await pakkiInputText({
			title: pakkiI18n.ts.describeFile,
			placeholder: pakkiI18n.ts.inputNewDescription,
			default: file.comment ?? '',
		});
		if (canceled) return;
		const comment = !result || result.trim().length === 0 ? null : result;
		await pakkiApi('drive/files/update', {
			fileId: file.id,
			comment,
		});
		onChangeComment?.(file, comment);
		onChangeFiles?.(files.map((item) => (item.id === file.id ? { ...item, comment } : item)));
	}, [deferPersistence, files, mock, onChangeComment, onChangeFiles]);

	const openPreview = useCallback((file: Misskey.entities.DriveFile) => {
		const contents: PakkiLightboxContent[] = files
			.filter((item) => isPakkiPreviewableMime(item.type))
			.map((item) => {
				const mediaType = getPakkiMediaType(item);
				return {
					id: item.id,
					type: mediaType === 'unknown' ? 'image' : mediaType,
					url: item.url,
					thumbnailUrl: item.thumbnailUrl,
					width: item.properties.width,
					height: item.properties.height,
					filename: item.name,
					isSensitive: item.isSensitive,
					blurhash: item.blurhash,
					comment: item.comment,
				};
			});
		if (contents.length === 0) return;
		pakkiOpenLightbox(contents, {
			defaultIndex: Math.max(0, contents.findIndex((c) => c.id === file.id)),
			initiallyRevealedContentIds: [file.id],
		});
	}, [files]);

	const showFileMenu = useCallback((
		file: Misskey.entities.DriveFile,
		ev: ReactMouseEvent<HTMLElement> | ReactKeyboardEvent<HTMLElement>,
		viaContextMenu = false,
	) => {
		if (menuShowingRef.current) return;
		const menuItems: PakkiMenuItemInput[] = [
			{
				text: pakkiI18n.ts.renameFile,
				icon: 'ti ti-forms',
				action: () => { void renameFile(file); },
			},
			{
				text: file.isSensitive ? pakkiI18n.ts.unmarkAsSensitive : pakkiI18n.ts.markAsSensitive,
				icon: file.isSensitive ? 'ti ti-eye-exclamation' : 'ti ti-eye',
				action: () => toggleSensitive(file),
			},
			{
				text: pakkiI18n.ts.describeFile,
				icon: 'ti ti-text-caption',
				action: () => { void describeFile(file); },
			},
		];

		if (isPakkiPreviewableMime(file.type)) {
			menuItems.push({
				text: pakkiI18n.ts.preview,
				icon: 'ti ti-photo-search',
				action: () => openPreview(file),
			});
		}

		menuItems.push(
			{ type: 'divider' },
			{
				text: pakkiI18n.ts.attachCancel,
				icon: 'ti ti-circle-x',
				action: () => detachMedia(file.id),
			},
			{
				text: pakkiI18n.ts.deleteFile,
				icon: 'ti ti-trash',
				danger: true,
				action: () => { void detachAndDeleteMedia(file); },
			},
		);

		if (devMode) {
			menuItems.push(
				{ type: 'divider' },
				{
					icon: 'ti ti-hash',
					text: pakkiI18n.ts.copyFileId,
					action: () => {
						if (typeof window !== 'undefined' && window.navigator?.clipboard?.writeText) {
							void window.navigator.clipboard.writeText(file.id).catch(() => {});
						}
						pakkiToast(pakkiI18n.ts.copiedToClipboard);
					},
				},
			);
		}

		menuShowingRef.current = true;
		const done = viaContextMenu && 'pageX' in ev
			? pakkiContextMenu(menuItems, { pageX: ev.pageX, pageY: ev.pageY })
			: pakkiPopupMenu(menuItems, (ev.currentTarget ?? ev.target) as HTMLElement | null);
		void done.finally(() => {
			menuShowingRef.current = false;
		});
	}, [describeFile, detachAndDeleteMedia, detachMedia, devMode, openPreview, renameFile, toggleSensitive]);

	const reorderFiles = useCallback((sourceId: string, targetId: string) => {
		if (!sourceId || sourceId === targetId) return;
		const fromIndex = files.findIndex((f) => f.id === sourceId);
		const toIndex = files.findIndex((f) => f.id === targetId);
		if (fromIndex === -1 || toIndex === -1) return;
		const next = files.slice();
		const [moved] = next.splice(fromIndex, 1);
		if (!moved) return;
		next.splice(toIndex, 0, moved);
		onChangeFiles?.(next);
	}, [files, onChangeFiles]);

	const buildUploadItemMenu = useCallback((item: PakkiUploadItem): PakkiMenuItemInput[] => {
		if (uploader?.getMenu) {
			return uploader.getMenu(item);
		}
		const menu: PakkiMenuItemInput[] = [];
		const idle = !item.preprocessing && !item.uploading && !item.uploaded;

		if (idle) {
			menu.push(
				{
					icon: 'ti ti-forms',
					text: pakkiI18n.ts.rename,
					action: async () => {
						const { canceled, result } = await pakkiInputText({
							type: 'text',
							title: pakkiI18n.ts.rename,
							placeholder: item.name,
							default: item.name,
						});
						if (canceled || !result || result.trim() === '') return;
						uploader?.renameItem(item, result);
					},
				},
				{
					type: 'switch',
					text: pakkiI18n.ts.sensitive,
					icon: 'ti ti-eye-exclamation',
					checked: item.isSensitive ?? false,
					onChange: (next) => uploader?.setItemSensitive(item, next),
				},
				{
					icon: 'ti ti-text-caption',
					text: pakkiI18n.ts.describeFile,
					action: async () => {
						const { canceled, result } = await pakkiInputText({
							type: 'text',
							title: pakkiI18n.ts.describeFile,
							placeholder: pakkiI18n.ts.inputNewDescription,
							default: item.caption ?? '',
						});
						if (canceled) return;
						uploader?.setItemCaption(item, !result || result.trim() === '' ? null : result);
					},
				},
			);

			if (isPakkiPreviewableMime(item.file.type)) {
				menu.push({
					icon: 'ti ti-photo-search',
					text: pakkiI18n.ts.preview,
					action: () => {
						const contents: PakkiLightboxContent[] = uploadItems
							.filter((u) => isPakkiPreviewableMime(u.file.type))
							.map((u) => {
								const mediaType = getPakkiMediaType({ type: u.file.type });
								return {
									id: u.id,
									type: mediaType === 'unknown' ? 'image' : mediaType,
									url: u.objectUrl,
									thumbnailUrl: u.thumbnail,
									filename: getUploadName(u),
									comment: u.caption ?? null,
								};
							});
						pakkiOpenLightbox(contents, {
							defaultIndex: Math.max(0, contents.findIndex((c) => c.id === item.id)),
						});
					},
				});
			}

			menu.push(
				{ type: 'divider' },
				{
					icon: 'ti ti-upload',
					text: pakkiI18n.ts.upload,
					action: () => { void uploader?.uploadOne(item); },
				},
				{
					icon: 'ti ti-x',
					text: pakkiI18n.ts.remove,
					danger: true,
					action: () => uploader?.removeItem(item),
				},
			);
		} else if (item.preprocessing && item.abortPreprocess) {
			menu.push({
				icon: 'ti ti-player-stop',
				text: pakkiI18n.ts.abort,
				danger: true,
				action: () => item.abortPreprocess?.(),
			});
		} else if (item.uploading && item.abort) {
			menu.push({
				icon: 'ti ti-cloud-pause',
				text: pakkiI18n.ts.abort,
				danger: true,
				action: () => item.abort?.(),
			});
		}

		return menu;
	}, [uploadItems, uploader]);

	const openUploadPreview = useCallback((item: PakkiUploadItem) => {
		if (!isPakkiPreviewableMime(item.file.type)) return;
		const contents: PakkiLightboxContent[] = uploadItems
			.filter((u) => isPakkiPreviewableMime(u.file.type))
			.map((u) => {
				const mediaType = getPakkiMediaType({ type: u.file.type });
				return {
					id: u.id,
					type: mediaType === 'unknown' ? 'image' : mediaType,
					url: u.objectUrl,
					thumbnailUrl: u.thumbnail,
					filename: getUploadName(u),
					comment: u.caption ?? null,
				};
			});
		pakkiOpenLightbox(contents, {
			defaultIndex: Math.max(0, contents.findIndex((c) => c.id === item.id)),
		});
	}, [uploadItems]);

	if (files.length === 0 && uploadItems.length === 0) {
		return null;
	}

	return h(Fragment, null,
		files.length > 0 && h('div', { className: cx(styles.root, className), 'data-pakki-attaches': 'true' },
			h('div', { className: styles.files },
				files.map((item) => {
					const badge = getFileBadgeText(item);
					return h('div', {
						key: item.id,
						className: cx(styles.file, dragTargetId === item.id && styles.dragTarget),
						role: 'button',
						tabIndex: 0,
						draggable: !mock,
						'data-file-id': item.id,
						onClick: (ev: ReactMouseEvent<HTMLDivElement>) => showFileMenu(item, ev, false),
						onKeyDown: (ev: ReactKeyboardEvent<HTMLDivElement>) => {
							if (ev.key === 'Enter' || ev.key === ' ') {
								ev.preventDefault();
								showFileMenu(item, ev, false);
							}
						},
						onContextMenu: (ev: ReactMouseEvent<HTMLDivElement>) => {
							ev.preventDefault();
							ev.stopPropagation();
							showFileMenu(item, ev, true);
						},
						onDragStart: (ev: ReactDragEvent<HTMLDivElement>) => {
							draggedIdRef.current = item.id;
							if (ev.dataTransfer) {
								ev.dataTransfer.effectAllowed = 'move';
								ev.dataTransfer.setData('misskey/pakki-attach', item.id);
							}
						},
						onDragOver: (ev: ReactDragEvent<HTMLDivElement>) => {
							if (!draggedIdRef.current && !ev.dataTransfer?.types.includes('misskey/pakki-attach')) return;
							ev.preventDefault();
							setDragTargetId(item.id);
						},
						onDragLeave: () => {
							setDragTargetId((prev) => (prev === item.id ? null : prev));
						},
						onDrop: (ev: ReactDragEvent<HTMLDivElement>) => {
							ev.preventDefault();
							ev.stopPropagation();
							const srcId = draggedIdRef.current || ev.dataTransfer?.getData('misskey/pakki-attach') || '';
							draggedIdRef.current = null;
							setDragTargetId(null);
							reorderFiles(srcId, item.id);
						},
					},
					h(PakkiDriveFileThumbnail, {
						file: item,
						fit: 'cover',
						className: styles.thumbnail,
					}),
					item.isSensitive && h('div', {
						className: styles.sensitive,
						style: { pointerEvents: 'none' },
					}, h('i', { className: 'ti ti-eye-exclamation', style: { margin: 'auto' } })),
					badge && h('span', { className: styles.fileBadge }, badge),
					);
				}),
			),
			h('p', {
				className: cx(styles.remain, files.length > 16 && styles.exceeded),
			}, `${files.length}/16`),
		),
		uploadItems.length > 0 && h('div', { className: styles.uploadQueueWrap, 'data-pakki-upload-queue': 'true' },
			h('div', { className: styles.uploadItems },
				uploadItems.map((item) => {
					const parts = getUploadNameParts(item);
					const pScale = item.progress != null && item.progress.max > 0
						? Math.max(0, Math.min(1, item.progress.value / item.progress.max))
						: 0;
					const itemStyle = {
						'--p-scale': `${pScale}`,
						'--pp': item.preprocessProgress != null
							? `${item.preprocessProgress * 100}%`
							: '100%',
					} as CSSProperties;
					return h('div', {
						key: item.id,
						className: cx(
							'_panel',
							styles.uploadItem,
							item.preprocessing && styles.uploadItemWaiting,
							item.uploaded && styles.uploadItemCompleted,
							item.uploadFailed && styles.uploadItemFailed,
						),
						style: itemStyle,
						onContextMenu: (ev: ReactMouseEvent<HTMLDivElement>) => {
							ev.preventDefault();
							ev.stopPropagation();
							if (window.getSelection()?.toString()) return;
							void pakkiContextMenu(buildUploadItemMenu(item), { pageX: ev.pageX, pageY: ev.pageY });
						},
					},
					h('div', { className: styles.uploadItemInner },
						h('div', null,
							h(PakkiButton, {
								iconOnly: true,
								rounded: true,
								ariaLabel: pakkiI18n.ts.options,
								onClick: (ev) => {
									void pakkiPopupMenu(buildUploadItemMenu(item), ev.currentTarget);
								},
							}, h('i', { className: 'ti ti-dots' })),
						),
						h('div', {
							className: styles.uploadItemThumbnail,
							style: item.thumbnail ? { backgroundImage: `url(${item.thumbnail})` } : undefined,
							onClick: () => openUploadPreview(item),
						}, !item.thumbnail && h('i', { className: 'ti ti-file' })),
						h('div', { className: styles.uploadItemBody },
							h('div', { style: { display: 'flex', alignItems: 'center' } },
								item.isSensitive && h('i', {
									className: 'ti ti-eye-exclamation',
									style: { color: 'var(--MI_THEME-warn)', marginRight: '0.5em' },
								}),
								h(PakkiCondensedLine, { minScale: 2 / 3 },
									h('span', null, parts.baseName),
									parts.extension != null && h('span', { style: { opacity: 0.5 } }, parts.extension),
								),
							),
							h('div', { className: styles.uploadItemInfo },
								h('span', null, item.file.type || 'application/octet-stream'),
								item.compressedSize
									? h('span', null, `(${pakkiI18n.tsx._uploader.compressedToX({ x: formatPakkiBytes(item.compressedSize) })} = ${pakkiI18n.tsx._uploader.savedXPercent({ x: Math.round((1 - item.compressedSize / Math.max(1, item.file.size)) * 100) })})`)
									: h('span', null, formatPakkiBytes(item.file.size)),
								item.preprocessing && h('span', null,
									pakkiI18n.ts.preprocessing,
									h(PakkiLoading, { inline: true, em: true, style: { marginLeft: '0.5em' } }),
								),
							),
						),
						h('div', null,
							item.uploading
								? h(PakkiSystemIcon, { className: styles.uploadItemIcon, type: 'waiting' })
								: item.uploaded
									? h(PakkiSystemIcon, { className: styles.uploadItemIcon, type: 'success' })
									: item.uploadFailed
										? h(PakkiSystemIcon, { className: styles.uploadItemIcon, type: 'error' })
										: null,
						),
					),
					);
				}),
			),
		),
	);
}
