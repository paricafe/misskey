/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useState } from 'react';
import { pakkiI18n } from '../core/runtime.js';
import { cx, h } from '../shell/h.js';
import {
	checkPakkiDragDataType,
	isFileDragEvent,
	resolveDropEffectForDrag,
	useResolvedPakkiDriveContext,
} from './PakkiDriveProvider.js';
import { moveDroppedDriveItems } from './drive-state-actions.js';
import styles from './pakki-drive.module.scss';
import type * as Misskey from 'misskey-js';
import type { DragEvent as ReactDragEvent, MouseEvent as ReactMouseEvent } from 'react';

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

		moveDroppedDriveItems(ev, folder ?? null, ctx);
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
