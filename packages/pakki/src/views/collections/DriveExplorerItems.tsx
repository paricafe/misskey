/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo } from 'react';
import type * as Misskey from 'misskey-js';
import { i18n } from '@/core/i18n.js';
import { openContextMenu } from '@/core/overlay.js';
import { pk } from '@/core/pakki-copy.js';
import { cx } from '@/shell/h.js';
import { Icon } from '@/ui/index.js';
import styles from '@/views/collections/collections.module.scss';
import { formatDriveBytes } from '@/views/collections/DriveFileModal.js';

export const DriveFolderRow = memo(({
	folder,
	onOpen,
	onRename,
	onMove,
	onDelete,
}: {
	folder: Misskey.entities.DriveFolder;
	onOpen: (id: string) => void;
	onRename: (folder: Misskey.entities.DriveFolder) => void;
	onMove: (folder: Misskey.entities.DriveFolder) => void;
	onDelete: (folder: Misskey.entities.DriveFolder) => void;
}) => (
	<div className={styles.folderCard} onClick={() => onOpen(folder.id)}>
		<Icon name="folder" size={22} />
		<span className="_nowrap" style={{ flex: 1, fontWeight: 600 }}>{folder.name}</span>
		<button
			type="button"
			className="_button"
			aria-label={i18n.ts.menu}
			onClick={(ev) => {
				ev.stopPropagation();
				const r = ev.currentTarget.getBoundingClientRect();
				openContextMenu([
					{ text: i18n.ts.rename, icon: 'edit', action: () => onRename(folder) },
					{ text: i18n.ts.move, icon: 'folder', action: () => onMove(folder) },
					{ text: i18n.ts.delete, icon: 'trash', danger: true, action: () => onDelete(folder) },
				], r.left, r.bottom + 4);
			}}
		>
			<Icon name="dots-vertical" size={16} />
		</button>
	</div>
));

export const DriveFileItem = memo(({
	file,
	viewMode,
	selected,
	onToggleSelect,
	onOpen,
}: {
	file: Misskey.entities.DriveFile;
	viewMode: 'grid' | 'list';
	selected: boolean;
	onToggleSelect: (id: string) => void;
	onOpen: (id: string) => void;
}) => {
	const isImg = file.type.startsWith('image/');
	const fileIcon = file.type.startsWith('video/')
		? 'video'
		: file.type.startsWith('audio/')
			? 'music'
			: 'file';

	if (viewMode === 'list') {
		return (
			<div
				className={cx(styles.fileListRow, selected && styles.fileCardSelected)}
				onClick={() => onOpen(file.id)}
			>
				<button
					type="button"
					aria-label={pk('选择', 'Select', '選択')}
					className={cx(styles.fileSelectBox, selected && styles.fileSelectBoxOn)}
					style={{ position: 'static', flexShrink: 0 }}
					onClick={(ev) => {
						ev.stopPropagation();
						onToggleSelect(file.id);
					}}
				>
					{selected && <Icon name="check" size={14} />}
				</button>
				{isImg ? (
					<img src={file.thumbnailUrl ?? file.url} alt={file.name} className={styles.fileListThumb} />
				) : (
					<Icon name={fileIcon} size={24} />
				)}
				<div style={{ flex: 1, minWidth: 0 }}>
					<div className={styles.fileName}>{file.name}</div>
					<div className={styles.fileMeta}>{file.type} · {formatDriveBytes(file.size)}</div>
				</div>
				{file.isSensitive && <span className={styles.pillTag}>NSFW</span>}
			</div>
		);
	}

	return (
		<div
			className={cx(styles.fileCard, selected && styles.fileCardSelected)}
			onClick={() => onOpen(file.id)}
		>
			<div className={styles.fileThumbWrap}>
				{isImg ? (
					<img
						src={file.thumbnailUrl ?? file.url}
						alt={file.name}
						className={cx(styles.fileThumbImg, file.isSensitive && styles.fileThumbBlur)}
					/>
				) : (
					<Icon name={fileIcon} size={28} />
				)}
				{file.isSensitive && <span className={styles.fileBadge}>NSFW</span>}
				<button
					type="button"
					aria-label={pk('选择', 'Select', '選択')}
					className={cx(styles.fileSelectBox, selected && styles.fileSelectBoxOn)}
					onClick={(ev) => {
						ev.stopPropagation();
						onToggleSelect(file.id);
					}}
				>
					{selected && <Icon name="check" size={14} />}
				</button>
			</div>
			<div className={styles.fileName}>{file.name}</div>
			<div className={styles.fileMeta}>{formatDriveBytes(file.size)}</div>
		</div>
	);
});
