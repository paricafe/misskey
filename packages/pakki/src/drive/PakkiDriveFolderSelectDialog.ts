/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useRef, useState } from 'react';
import { pakkiI18n } from '../core/runtime.js';
import { registerLazyPakkiOverlay } from '../overlays/lazy-overlay.js';
import { PakkiModalWindow } from '../overlays/PakkiModalWindow.js';
import { h } from '../shell/h.js';
import { PakkiDrive } from './PakkiDrive.js';
import type { PakkiModalWindowHandle } from '../overlays/PakkiModalWindow.js';
import type * as Misskey from 'misskey-js';

export type PakkiDriveFolderSelectDialogProps = {
	initialFolder?: Misskey.entities.DriveFolder['id'] | Misskey.entities.DriveFolder | null;
	multiple?: boolean;
	maxSelect?: number;
	onDone?: (folders?: Array<Misskey.entities.DriveFolder | null>) => void;
	onClosed?: () => void;
};

export function PakkiDriveFolderSelectDialog({
	initialFolder = null,
	multiple = false,
	maxSelect,
	onDone,
	onClosed,
}: PakkiDriveFolderSelectDialogProps) {
	const dialogRef = useRef<PakkiModalWindowHandle | null>(null);
	const settledRef = useRef(false);
	const [selected, setSelected] = useState<Array<Misskey.entities.DriveFolder | null>>([]);

	const handleOk = useCallback(() => {
		if (!settledRef.current) {
			settledRef.current = true;
			onDone?.(selected);
		}
		dialogRef.current?.close();
	}, [onDone, selected]);

	const handleCancel = useCallback(() => {
		if (!settledRef.current) {
			settledRef.current = true;
			onDone?.(undefined);
		}
		dialogRef.current?.close();
	}, [onDone]);

	const handleClosed = useCallback(() => {
		if (!settledRef.current) {
			settledRef.current = true;
			onDone?.(undefined);
		}
		onClosed?.();
	}, [onClosed, onDone]);

	return h(PakkiModalWindow, {
		ref: dialogRef,
		width: 800,
		height: 500,
		withOkButton: true,
		okButtonDisabled: selected.length === 0,
		header: [
			multiple ? pakkiI18n.ts.selectFolders : pakkiI18n.ts.selectFolder,
			multiple && selected.length > 0 && h('span', {
				key: 'count',
				style: { marginLeft: '8px', opacity: 0.5 },
			}, `(${selected.length})`),
		],
		onClick: handleCancel,
		onClose: handleCancel,
		onEsc: handleCancel,
		onOk: handleOk,
		onClosed: handleClosed,
	},
	h(PakkiDrive, {
		multiple,
		maxSelect,
		select: 'folder',
		initialFolder,
		onChangeSelectedFolders: setSelected,
	}),
	);
}

registerLazyPakkiOverlay('drive-folder-select-dialog', PakkiDriveFolderSelectDialog);
