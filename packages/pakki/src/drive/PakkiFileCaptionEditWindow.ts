/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useRef, useState } from 'react';
import { pakkiApi } from '../core/api-client.js';
import { pakkiI18n } from '../core/runtime.js';
import { PakkiDriveFileThumbnail } from '../note/PakkiDriveFileThumbnail.js';
import { registerLazyPakkiOverlay } from '../overlays/lazy-overlay.js';
import { PakkiModalWindow } from '../overlays/PakkiModalWindow.js';
import { pakkiAlert } from '../overlays/PakkiOverlayHost.js';
import { cx, h } from '../shell/h.js';
import { PakkiTextarea } from '../ui/PakkiTextarea.js';
import { emitPakkiDriveEvent, useResolvedPakkiDriveContext } from './PakkiDriveProvider.js';
import styles from './pakki-drive.module.scss';
import type { PakkiModalWindowHandle } from '../overlays/PakkiModalWindow.js';
import type * as Misskey from 'misskey-js';

export type PakkiFileCaptionEditWindowProps = {
	file?: Misskey.entities.DriveFile | null;
	defaultValue?: string | null;
	saveToApi?: boolean;
	onDone?: (updatedFile: Misskey.entities.DriveFile) => void;
	onDoneCaption?: (caption: string) => void;
	onCancel?: () => void;
	onClosed?: () => void;
};

export function PakkiFileCaptionEditWindow({
	file = null,
	defaultValue,
	saveToApi = true,
	onDone,
	onDoneCaption,
	onCancel,
	onClosed,
}: PakkiFileCaptionEditWindowProps) {
	const ctx = useResolvedPakkiDriveContext();
	const dialogRef = useRef<PakkiModalWindowHandle | null>(null);
	const settledRef = useRef(false);
	const [caption, setCaption] = useState<string>(() => defaultValue ?? file?.comment ?? '');
	const [saving, setSaving] = useState(false);

	const handleCancel = useCallback(() => {
		if (saving) return;
		if (!settledRef.current) {
			settledRef.current = true;
			onCancel?.();
		}
		dialogRef.current?.close();
	}, [onCancel, saving]);

	const handleOk = useCallback(async () => {
		if (saving) return;
		if (file && saveToApi) {
			setSaving(true);
			const nextComment = caption.length === 0 ? null : caption;
			try {
				const updated = await pakkiApi<Misskey.entities.DriveFile>('drive/files/update', {
					fileId: file.id,
					comment: nextComment,
				});
				const mergedFile: Misskey.entities.DriveFile = updated ?? {
					...file,
					comment: nextComment,
				};
				emitPakkiDriveEvent('driveFilesUpdated', [mergedFile]);
				ctx.onFileUpdated?.(mergedFile);
				settledRef.current = true;
				onDoneCaption?.(caption);
				onDone?.(mergedFile);
				dialogRef.current?.close();
			} catch (err: unknown) {
				setSaving(false);
				void pakkiAlert({
					type: 'error',
					title: pakkiI18n.ts.error,
					text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
				});
			}
			return;
		}

		settledRef.current = true;
		onDoneCaption?.(caption);
		dialogRef.current?.close();
	}, [caption, ctx, file, onDone, onDoneCaption, saveToApi, saving]);

	const handleClosed = useCallback(() => {
		if (!settledRef.current) {
			settledRef.current = true;
			onCancel?.();
		}
		onClosed?.();
	}, [onCancel, onClosed]);

	return h(PakkiModalWindow, {
		ref: dialogRef,
		width: 400,
		height: 450,
		withOkButton: true,
		okButtonDisabled: saving,
		header: pakkiI18n.ts.describeFile,
		onOk: () => { void handleOk(); },
		onClose: handleCancel,
		onClick: handleCancel,
		onEsc: handleCancel,
		onClosed: handleClosed,
	},
	h('div', { className: cx('_spacer', styles.captionBody) },
		file && h(PakkiDriveFileThumbnail, {
			file,
			fit: 'contain',
			className: styles.captionThumbnail,
		}),
		h(PakkiTextarea, {
			value: caption,
			onChange: setCaption,
			autofocus: true,
			placeholder: pakkiI18n.ts.inputNewDescription,
			label: pakkiI18n.ts.caption,
			ariaLabel: pakkiI18n.ts.caption,
		}),
	),
	);
}

registerLazyPakkiOverlay('file-caption-edit-window', PakkiFileCaptionEditWindow);
