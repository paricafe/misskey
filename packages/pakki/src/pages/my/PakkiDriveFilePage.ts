/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { pakkiApi } from '../../core/api-client.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { emitPakkiDriveEvent, useOptionalPakkiDriveContext } from '../../drive/PakkiDriveProvider.js';
import { editFileCaption, selectDriveFolder } from '../../drive/drive-launchers.js';
import { PakkiTime } from '../../mfm/PakkiMfmLeafNodes.js';
import { PakkiMediaList } from '../../note/PakkiMediaList.js';
import { formatPakkiBytes } from '../../note/note-context.js';
import {
	pakkiAlert,
	pakkiApiWithDialog,
	pakkiConfirm,
	pakkiInputText,
} from '../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../shell/h.js';
import { PakkiKeyValue } from '../../ui/PakkiFormPrimitives.js';
import { PakkiInfo } from '../../ui/PakkiInfo.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiNotesTimeline } from '../shared/PakkiNotesTimeline.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import { usePakkiPaginator } from '../shared/use-pakki-paginator.js';
import { formatApiError } from './my-helpers.js';
import styles from './pakki-my.module.scss';
import type { PakkiTab } from '../../ui/PakkiTabs.js';
import type * as Misskey from 'misskey-js';
import type { CSSProperties } from 'react';

export type PakkiDriveFileTab = 'info' | 'notes';

export type PakkiDriveFilePageProps = {
	fileId: string;
	initialTab?: PakkiDriveFileTab;
	className?: string;
	style?: CSSProperties;
};

function computeFolderHierarchy(file: Misskey.entities.DriveFile | null): string[] {
	const names: string[] = [pakkiI18n.ts.drive];
	if (!file?.folder) return names;
	const stack: string[] = [];
	const visited = new Set<string>();
	let current: Misskey.entities.DriveFolder | null | undefined = file.folder;
	while (current && !visited.has(current.id)) {
		visited.add(current.id);
		stack.unshift(current.name);
		current = current.parent;
	}
	return [...names, ...stack];
}

function DriveFileInfoTab({ fileId }: { fileId: string }) {
	const bridge = useOptionalPakkiBridge();
	const driveCtx = useOptionalPakkiDriveContext();
	const [fetching, setFetching] = useState(true);
	const [file, setFile] = useState<Misskey.entities.DriveFile | null>(null);

	const fetchFile = useCallback(async (notifyUpdated = false): Promise<Misskey.entities.DriveFile | null> => {
		setFetching(true);
		try {
			const res = await pakkiApi<Misskey.entities.DriveFile>('drive/files/show', { fileId });
			setFile(res ?? null);
			if (notifyUpdated && res) {
				emitPakkiDriveEvent('driveFilesUpdated', [res]);
				driveCtx?.onFileUpdated?.(res);
			}
			return res ?? null;
		} catch (err) {
			console.error(err);
			setFile(null);
			return null;
		} finally {
			setFetching(false);
		}
	}, [driveCtx, fileId]);

	useEffect(() => {
		let cancelled = false;
		setFetching(true);
		void pakkiApi<Misskey.entities.DriveFile>('drive/files/show', { fileId })
			.then((res) => {
				if (!cancelled) {
					setFile(res ?? null);
					setFetching(false);
				}
			})
			.catch((err) => {
				console.error(err);
				if (!cancelled) {
					setFile(null);
					setFetching(false);
				}
			});
		return () => {
			cancelled = true;
		};
	}, [fileId]);

	const folderHierarchy = useMemo(() => computeFolderHierarchy(file), [file]);

	const handlePostThis = useCallback(() => {
		if (!file) return;
		void bridge?.actions.openCompose({
			initialFiles: [file],
			instant: true,
		});
	}, [bridge, file]);

	const handleRename = useCallback(async () => {
		if (!file) return;
		const { canceled, result: name } = await pakkiInputText({
			title: pakkiI18n.ts.renameFile,
			placeholder: pakkiI18n.ts.inputNewFileName,
			default: file.name,
		});
		if (canceled || name == null) return;
		await pakkiApiWithDialog('drive/files/update', {
			fileId: file.id,
			name,
		});
		await fetchFile(true);
	}, [fetchFile, file]);

	const handleToggleSensitive = useCallback(async () => {
		if (!file) return;
		try {
			await pakkiApiWithDialog('drive/files/update', {
				fileId: file.id,
				isSensitive: !file.isSensitive,
			});
			await fetchFile(true);
		} catch (err) {
			void pakkiAlert({
				type: 'error',
				title: pakkiI18n.ts.error,
				text: formatApiError(err),
			});
		}
	}, [fetchFile, file]);

	const handleMove = useCallback(async () => {
		if (!file) return;
		const { canceled, folders } = await selectDriveFolder(null);
		if (canceled) return;
		await pakkiApi('drive/files/update', {
			fileId: file.id,
			folderId: folders?.[0]?.id ?? null,
		});
		await fetchFile(true);
	}, [fetchFile, file]);

	const handleDescribe = useCallback(async () => {
		if (!file) return;
		const updated = await editFileCaption(file);
		if (updated) {
			await fetchFile(false);
		}
	}, [fetchFile, file]);

	const handleDelete = useCallback(async () => {
		if (!file) return;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.tsx.driveFileDeleteConfirm({ name: file.name }),
		});
		if (canceled) return;
		await pakkiApiWithDialog('drive/files/delete', {
			fileId: file.id,
		});
		emitPakkiDriveEvent('driveFilesDeleted', [file]);
		driveCtx?.onFileDeleted?.(file.id);
		bridge?.actions.navigate('/my/drive', { mode: 'replace' });
	}, [bridge, driveCtx, file]);

	return h('div', { className: styles.sectionStack, 'data-pakki-drive-file-tab': 'info' },
		h(PakkiInfo, null, pakkiI18n.ts._fileViewer.thisPageCanBeSeenFromTheAuthor),
		fetching
			? h(PakkiLoading)
			: !file
				? h(PakkiResult, { type: 'empty' })
				: h('div', { className: styles.sectionStack },
					h('div', { className: styles.filePreviewRoot },
						h(PakkiMediaList, {
							mediaList: [file],
							user: file.user ?? undefined,
						}),
					),
					h('div', { className: styles.fileQuickActionsRoot },
						h('button', {
							type: 'button',
							className: cx('_button', styles.fileNameEditBtn),
							title: pakkiI18n.ts.renameFile,
							'aria-label': pakkiI18n.ts.renameFile,
							onClick: () => {
								void handleRename();
							},
						},
						h('h2', { className: styles.fileNameText }, file.name),
						h('i', { className: cx('ti ti-pencil', styles.fileNameEditIcon), 'aria-hidden': true }),
						),
						h('div', { className: styles.fileQuickActionsOthers },
							h('button', {
								type: 'button',
								className: cx('_button', styles.iconActionBtn),
								title: pakkiI18n.ts.createNoteFromTheFile,
								'aria-label': pakkiI18n.ts.createNoteFromTheFile,
								onClick: handlePostThis,
							}, h('i', { className: 'ti ti-pencil', 'aria-hidden': true })),
							h('button', {
								type: 'button',
								className: cx('_button', styles.iconActionBtn),
								title: file.isSensitive ? pakkiI18n.ts.unmarkAsSensitive : pakkiI18n.ts.markAsSensitive,
								'aria-label': file.isSensitive ? pakkiI18n.ts.unmarkAsSensitive : pakkiI18n.ts.markAsSensitive,
								onClick: () => {
									void handleToggleSensitive();
								},
							}, h('i', { className: file.isSensitive ? 'ti ti-eye' : 'ti ti-eye-exclamation', 'aria-hidden': true })),
							h('a', {
								href: file.url,
								download: file.name,
								className: styles.iconActionBtn,
								title: pakkiI18n.ts.download,
								'aria-label': pakkiI18n.ts.download,
							}, h('i', { className: 'ti ti-download', 'aria-hidden': true })),
							h('button', {
								type: 'button',
								className: cx('_button', styles.iconActionBtn, styles.iconActionBtnDanger),
								title: pakkiI18n.ts.delete,
								'aria-label': pakkiI18n.ts.delete,
								onClick: () => {
									void handleDelete();
								},
							}, h('i', { className: 'ti ti-trash', 'aria-hidden': true })),
						),
					),
					h('div', { className: styles.filePropertiesCard },
						h('button', {
							type: 'button',
							className: cx('_button', styles.filePropertyEditBtn),
							onClick: () => {
								void handleMove();
							},
						},
						h(PakkiKeyValue, {
							keyLabel: pakkiI18n.ts.folder,
							value: h('span', { className: styles.kvEditValue },
								folderHierarchy.join(' > '),
								h('i', { className: cx('ti ti-pencil', styles.kvEditIcon), 'aria-hidden': true }),
							),
						}),
						),
						h('button', {
							type: 'button',
							className: cx('_button', styles.filePropertyEditBtn),
							onClick: () => {
								void handleDescribe();
							},
						},
						h(PakkiKeyValue, {
							keyLabel: pakkiI18n.ts.description,
							value: h('span', { className: cx(styles.kvEditValue, styles.multilineValue) },
								file.comment ? file.comment : `(${pakkiI18n.ts.none})`,
								h('i', { className: cx('ti ti-pencil', styles.kvEditIcon), 'aria-hidden': true }),
							),
						}),
						),
						h(PakkiKeyValue, {
							className: styles.filePropertyRow,
							keyLabel: pakkiI18n.ts._fileViewer.uploadedAt,
							value: h('span', { className: styles.tabularText },
								h(PakkiTime, { time: file.createdAt, mode: 'detail' }),
							),
						}),
						h(PakkiKeyValue, {
							className: styles.filePropertyRow,
							keyLabel: pakkiI18n.ts._fileViewer.type,
							value: file.type,
						}),
						h(PakkiKeyValue, {
							className: styles.filePropertyRow,
							keyLabel: pakkiI18n.ts._fileViewer.size,
							value: h('span', { className: styles.tabularText }, formatPakkiBytes(file.size)),
						}),
						h(PakkiKeyValue, {
							className: styles.filePropertyRow,
							keyLabel: 'URL',
							value: file.url,
							copy: file.url,
						}),
					),
				),
	);
}

function DriveFileNotesTab({ fileId }: { fileId: string }) {
	const paginator = usePakkiPaginator<Misskey.entities.Note>({
		endpoint: 'drive/files/attached-notes',
		initialLimit: 10,
		reloadKey: fileId,
		params: () => ({ fileId }),
	});

	return h('div', { className: styles.sectionStack, 'data-pakki-drive-file-tab': 'notes' },
		h(PakkiInfo, null, pakkiI18n.ts._fileViewer.thisPageCanBeSeenFromTheAuthor),
		h(PakkiNotesTimeline, { paginator }),
	);
}

export function PakkiDriveFilePage({
	fileId,
	initialTab = 'info',
	className,
	style,
}: PakkiDriveFilePageProps) {
	const snapshot = useOptionalPakkiSnapshot();
	const [tab, setTab] = useState<PakkiDriveFileTab>(initialTab);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts._fileViewer.title,
		icon: 'ti ti-file',
	}), []);
	usePakkiPageMetadata(metadata);

	const tabs = useMemo<readonly PakkiTab<PakkiDriveFileTab>[]>(() => [
		{ key: 'info', title: pakkiI18n.ts.info, icon: 'ti ti-info-circle' },
		{ key: 'notes', title: pakkiI18n.ts._fileViewer.attachedNotes, icon: 'ti ti-pencil' },
	], []);

	return h(PakkiPageWithHeader, {
		metadata,
		tabs,
		tab,
		onTabChange: (next) => setTab(next as PakkiDriveFileTab),
		swipable: true,
		enableHorizontalSwipe: snapshot?.enableHorizontalSwipe ?? true,
		className,
		style,
	},
	h('div', {
		className: '_spacer',
		style: { ['--MI_SPACER-w' as string]: '800px' },
		'data-pakki-my-page': 'drive-file',
	},
	tab === 'info'
		? h(DriveFileInfoTab, { key: `info:${fileId}`, fileId })
		: h(DriveFileNotesTab, { key: `notes:${fileId}`, fileId }),
	),
	);
}
