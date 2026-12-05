/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Fragment, forwardRef, useImperativeHandle } from 'react';
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiI18n } from '../core/runtime.js';
import { pakkiContextMenu, pakkiPopupMenu } from '../overlays/PakkiOverlayHost.js';
import { PakkiTip } from '../overlays/PakkiTip.js';
import { cx, h } from '../shell/h.js';
import { PakkiButton } from '../ui/PakkiButton.js';
import { PakkiInput } from '../ui/PakkiInput.js';
import { PakkiLoading } from '../ui/PakkiLoading.js';
import { PakkiStickyContainer } from '../ui/PakkiStickyContainer.js';
import { PakkiDriveFile } from './PakkiDriveFile.js';
import { PakkiDriveFolder } from './PakkiDriveFolder.js';
import { PakkiDriveNavFolder } from './PakkiDriveNavFolder.js';
import { usePakkiDriveState } from './use-pakki-drive-state.js';
import styles from './pakki-drive.module.scss';

export type { PakkiDriveSortMode } from './use-pakki-drive-state.js';

export type PakkiDriveHandle = {
	cd: (target?: Misskey.entities.DriveFolder | Misskey.entities.DriveFolder['id'] | null) => void;
	reload: () => Promise<void>;
	createFolder: () => Promise<void>;
	getSelectedFiles: () => Misskey.entities.DriveFile[];
	getSelectedFolders: () => Array<Misskey.entities.DriveFolder | null>;
	getCurrentFolder: () => Misskey.entities.DriveFolder | null;
};

export type PakkiDriveProps = {
	initialFolder?: Misskey.entities.DriveFolder | Misskey.entities.DriveFolder['id'] | null;
	type?: string;
	multiple?: boolean;
	maxSelect?: number;
	excludeSensitive?: boolean;
	select?: 'file' | 'folder' | null;
	forceDisableInfiniteScroll?: boolean;
	selectedFolder?: Misskey.entities.DriveFolder | null;
	onChangeSelectedFiles?: (files: Misskey.entities.DriveFile[]) => void;
	onSelectedFiles?: (files: Misskey.entities.DriveFile[]) => void;
	onChangeSelection?: (files: Misskey.entities.DriveFile[]) => void;
	onChangeSelectedFolders?: (folders: Array<Misskey.entities.DriveFolder | null>) => void;
	onSelectedFolder?: (folder: Misskey.entities.DriveFolder | null) => void;
	onCd?: (folder: Misskey.entities.DriveFolder | null) => void;
};

function renderDriveTipContent(raw: string): ReactNode {
	const lines = raw.split(/<br\s*\/?>/i);
	const nodes: ReactNode[] = [];
	lines.forEach((line, lineIdx) => {
		if (lineIdx > 0) {
			nodes.push(h('br', { key: `br-${lineIdx}` }));
		}
		const segments = line.split(/(<b>.*?<\/b>)/gi);
		segments.forEach((seg, segIdx) => {
			const boldMatch = /^<b>([\s\S]*)<\/b>$/i.exec(seg);
			if (boldMatch) {
				nodes.push(h('strong', { key: `b-${lineIdx}-${segIdx}` }, boldMatch[1]));
			} else if (seg.length > 0) {
				nodes.push(h(Fragment, { key: `t-${lineIdx}-${segIdx}` }, seg));
			}
		});
	});
	return nodes;
}

export const PakkiDrive = forwardRef<PakkiDriveHandle, PakkiDriveProps>((props, ref) => {
	const {
		excludeSensitive = false,
		select = null,
	} = props;

	const state = usePakkiDriveState({
		...props,
		renderFolderWindow: (target) => h(PakkiDrive, { initialFolder: target }),
	});

	useImperativeHandle(ref, () => ({
		cd: state.cd,
		reload: state.reload,
		createFolder: state.createFolder,
		getSelectedFiles: () => state.selectedFiles,
		getSelectedFolders: () => (state.isRootSelected ? [null, ...state.selectedFolders] : state.selectedFolders),
		getCurrentFolder: () => state.folderRef.current,
	}), [state]);

	const isCurrentFolderSelected = state.folder != null
		&& state.selectedFolders.some((f) => f.id === state.folder?.id);

	const renderFileCard = (file: Misskey.entities.DriveFile) => h(PakkiDriveFile, {
		key: file.id,
		file,
		folder: state.folder,
		selectMode: select === 'file',
		editMode: state.isEditMode,
		isSelected: state.selectedFiles.some((x) => x.id === file.id),
		isDisabled: excludeSensitive && file.isSensitive,
		onClick: (ev) => state.handleFileClick(ev, file),
		onToggleSelect: (target) => state.toggleFileSelection(target, true),
		onDragStart: (ev) => state.handleFileDragStart(file, ev),
		onDragEnd: () => { state.isDragSourceRef.current = false; },
	});

	return h(PakkiStickyContainer, {
		className: styles.driveRoot,
		header: [
			h('nav', { key: 'nav', className: styles.nav },
				h('div', {
					className: styles.navPath,
					onContextMenu: (ev: ReactMouseEvent<HTMLDivElement>) => {
						ev.preventDefault();
						ev.stopPropagation();
					},
				},
				h(PakkiDriveNavFolder, {
					className: cx(styles.navPathItem, state.folder == null && styles.navCurrent),
					parentFolder: state.folder,
					onClick: () => state.cd(null),
					onUpload: state.handleUploadRequested,
				}),
				state.hierarchyFolders.map((f) => [
					h('span', {
						key: `sep-${f.id}`,
						className: cx(styles.navPathItem, styles.navSeparator),
					}, h('i', { className: 'ti ti-chevron-right' })),
					h(PakkiDriveNavFolder, {
						key: `nav-${f.id}`,
						folder: f,
						parentFolder: state.folder,
						className: styles.navPathItem,
						onClick: () => state.cd(f),
						onUpload: state.handleUploadRequested,
					}),
				]),
				state.folder != null && h('span', {
					key: 'cur-sep',
					className: cx(styles.navPathItem, styles.navSeparator),
				}, h('i', { className: 'ti ti-chevron-right' })),
				state.folder != null && h('span', {
					key: 'cur-name',
					className: cx(styles.navPathItem, styles.navCurrent),
				}, state.folder.name),
				),
				h('div', { className: styles.navToolbar },
					h('button', {
						type: 'button',
						className: cx('_button', styles.navActionBtn),
						'aria-label': pakkiI18n.ts.addFile,
						title: pakkiI18n.ts.addFile,
						'data-testid': 'drive-add-file',
						onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
							void pakkiPopupMenu(state.getAddFileMenuItems(), ev.currentTarget);
						},
					}, h('i', { className: 'ti ti-plus' })),
					h('button', {
						type: 'button',
						className: cx('_button', styles.navActionBtn),
						'aria-label': pakkiI18n.ts.createFolder,
						title: pakkiI18n.ts.createFolder,
						'data-testid': 'drive-create-folder',
						onClick: () => { void state.createFolder(); },
					}, h('i', { className: 'ti ti-folder-plus' })),
					h('button', {
						type: 'button',
						className: cx('_button', styles.navActionBtn, (state.searchOpen || state.searchQuery !== '') && styles.navActionActive),
						'aria-label': pakkiI18n.ts.search,
						title: pakkiI18n.ts.search,
						'data-testid': 'drive-search-toggle',
						onClick: state.handleToggleSearch,
					}, h('i', { className: 'ti ti-search' })),
					h('button', {
						type: 'button',
						className: cx('_button', styles.navActionBtn, state.fileFilter !== 'all' && styles.navActionActive),
						'aria-label': pakkiI18n.ts.filter,
						title: pakkiI18n.ts.filter,
						'data-testid': 'drive-filter-menu',
						onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
							void pakkiPopupMenu(state.getFilterMenuItems(), ev.currentTarget);
						},
					}, h('i', { className: 'ti ti-filter' })),
					h('button', {
						type: 'button',
						className: cx('_button', styles.navActionBtn),
						'aria-label': pakkiI18n.ts.sort,
						title: pakkiI18n.ts.sort,
						'data-testid': 'drive-sort-menu',
						onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
							void pakkiPopupMenu(state.getSortMenuItems(), ev.currentTarget);
						},
					}, h('i', { className: 'ti ti-arrows-sort' })),
					h('button', {
						type: 'button',
						className: cx('_button', styles.navMenu),
						'aria-label': pakkiI18n.ts.menu,
						'data-testid': 'drive-nav-menu',
						onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
							void pakkiPopupMenu(state.getMenu(), ev.currentTarget);
						},
					}, h('i', { className: 'ti ti-dots' })),
				),
			),
			state.searchOpen && h('div', { key: 'search-bar', className: styles.searchBar },
				h('div', { className: styles.searchInputWrap },
					h(PakkiInput, {
						value: state.searchQuery,
						onChange: (val) => state.handleSearchChange(String(val)),
						autofocus: true,
						small: true,
						type: 'search',
						placeholder: pakkiI18n.ts.search,
						ariaLabel: pakkiI18n.ts.search,
						prefix: h('i', { className: 'ti ti-search' }),
					}),
				),
				state.searchQuery !== '' && h(PakkiButton, {
					small: true,
					transparent: true,
					ariaLabel: pakkiI18n.ts.close,
					onClick: () => state.handleSearchChange(''),
				}, h('i', { className: 'ti ti-x' })),
			),
		],
		footer: state.isEditMode
			? h('div', { className: styles.footer },
				h(PakkiButton, {
					primary: true,
					rounded: true,
					onClick: () => { void state.moveFilesBulk(); },
				}, h('i', { className: 'ti ti-folder-symlink' }), ' ', `${pakkiI18n.ts.move}...`),
			)
			: undefined,
	},
	h('div', null,
		select === 'folder' && h('div', { className: styles.folderSelectBar },
			state.folder == null
				? (!state.isRootSelected
					? h(PakkiButton, {
						dataTestId: 'drive-select-root-folder',
						onClick: () => state.toggleRootSelection(true),
					}, h('i', { className: 'ti ti-square' }), ' ', pakkiI18n.ts.selectFolder)
					: h(PakkiButton, {
						dataTestId: 'drive-unselect-root-folder',
						onClick: () => state.toggleRootSelection(false),
					}, h('i', { className: 'ti ti-checkbox' }), ' ', pakkiI18n.ts.unselectFolder))
				: (!isCurrentFolderSelected
					? h(PakkiButton, {
						dataTestId: 'drive-select-current-folder',
						onClick: () => state.chooseFolder(state.folder!),
					}, h('i', { className: 'ti ti-square' }), ' ', pakkiI18n.ts.selectFolder)
					: h(PakkiButton, {
						dataTestId: 'drive-unselect-current-folder',
						onClick: () => state.unchoseFolder(state.folder!),
					}, h('i', { className: 'ti ti-checkbox' }), ' ', pakkiI18n.ts.unselectFolder)),
		),
		h('div', {
			className: cx(styles.main, state.fetching && styles.fetching),
			'data-testid': 'drive-main',
			onDragOver: state.handleMainDragOver,
			onDragEnter: state.handleMainDragEnter,
			onDragLeave: state.handleMainDragLeave,
			onDrop: state.handleMainDrop,
			onContextMenu: (ev: ReactMouseEvent<HTMLDivElement>) => {
				ev.preventDefault();
				ev.stopPropagation();
				void pakkiContextMenu(state.getMenu(), { pageX: ev.pageX, pageY: ev.pageY });
			},
		},
		h('div', { className: styles.tipContainer },
			h(PakkiTip, {
				k: 'drive',
				dismissed: state.tipDismissed,
				onClose: state.handleDismissTip,
				onHideAll: state.handleHideAllTips,
			}, h('div', null, renderDriveTipContent(pakkiI18n.ts.driveAboutTip))),
		),
		h('div', { className: styles.folders },
			state.folders.map((f) => h(PakkiDriveFolder, {
				key: f.id,
				folder: f,
				selectMode: select === 'folder',
				isSelected: state.selectedFolders.some((x) => x.id === f.id),
				uploadFolderId: state.localUploadFolderId,
				onChosen: state.chooseFolder,
				onUnchose: state.unchoseFolder,
				onClick: () => state.cd(f),
				onUpload: state.handleUploadRequested,
				onOpenInWindow: state.handleOpenFolderInWindow,
				onUploadFolderChanged: state.setLocalUploadFolderId,
				onDragStart: () => { state.isDragSourceRef.current = true; },
				onDragEnd: () => { state.isDragSourceRef.current = false; },
			})),
		),
		state.canFetchMoreFolders && h(PakkiButton, {
			className: styles.loadMore,
			primary: true,
			rounded: true,
			dataTestId: 'drive-load-more-folders',
			onClick: () => { void state.fetchMoreFolders(); },
		}, pakkiI18n.ts.loadMore),
		state.shouldBeGroupedByDate
			? state.filesTimeline.map((group) => h(PakkiStickyContainer, {
				key: `${group.date.getFullYear()}/${group.date.getMonth() + 1}`,
				header: h('div', { className: styles.date },
					h('span', null,
						h('i', { className: 'ti ti-chevron-down' }),
						` ${group.date.getFullYear()}/${group.date.getMonth() + 1}`,
					),
				),
			},
			h('div', { className: styles.files }, group.items.map(renderFileCard)),
			))
			: h('div', { className: styles.files }, state.files.map(renderFileCard)),
		!state.fetching && state.canFetchMoreFiles && h(PakkiButton, {
			className: styles.loadMore,
			primary: true,
			rounded: true,
			dataTestId: 'drive-load-more-files',
			onClick: () => { void state.fetchMoreFiles(); },
		}, pakkiI18n.ts.loadMore),
		state.files.length === 0 && state.folders.length === 0 && !state.fetching && h('div', { className: styles.empty },
			state.draghover
				? h('div', null, pakkiI18n.ts.dropHereToUpload)
				: state.folder == null
					? h('div', null, h('strong', null, pakkiI18n.ts.emptyDrive))
					: h('div', null, pakkiI18n.ts.emptyFolder),
		),
		),
		state.fetching && h(PakkiLoading),
		state.draghover && h('div', { className: styles.dropzone, 'data-testid': 'drive-dropzone' }),
	),
	);
});
