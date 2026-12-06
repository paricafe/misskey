/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { pakkiI18n } from '../core/runtime.js';
import { pakkiStorage } from '../core/storage.js';
import { formatPakkiBytes } from '../note/note-context.js';
import { PakkiModalWindow } from '../overlays/PakkiModalWindow.js';
import {
	pakkiConfirm,
	pakkiContextMenu,
	pakkiPopupMenu,
} from '../overlays/PakkiOverlayHost.js';
import { PakkiTip } from '../overlays/PakkiTip.js';
import { cx, h } from '../shell/h.js';
import { PakkiButton } from '../ui/PakkiButton.js';
import { useResolvedPakkiDriveContext } from './PakkiDriveProvider.js';
import { PakkiUploaderItems } from './PakkiUploaderItems.js';
import { getDefaultPakkiDriveLaunchers } from './drive-types.js';
import { usePakkiUploader } from './use-pakki-uploader.js';
import styles from './pakki-uploader.module.scss';
import type { PakkiUploadItem, PakkiUploaderFeatures } from './drive-types.js';
import type { PakkiModalWindowHandle } from '../overlays/PakkiModalWindow.js';
import type * as Misskey from 'misskey-js';
import type { CSSProperties, MouseEvent as ReactMouseEvent } from 'react';

const DISMISSED_TIPS_STORAGE_KEY = 'pakki:dismissedTips';

export type PakkiUploaderDialogProps = {
	files: readonly File[];
	folderId?: string | null;
	multiple?: boolean;
	features?: PakkiUploaderFeatures;
	onDone?: (driveFiles: Misskey.entities.DriveFile[]) => void;
	onCanceled?: () => void;
	onClosed?: () => void;
};

export function PakkiUploaderDialog({
	files,
	folderId,
	multiple = true,
	features,
	onDone,
	onCanceled,
	onClosed,
}: PakkiUploaderDialogProps) {
	const ctx = useResolvedPakkiDriveContext();
	const dialogRef = useRef<PakkiModalWindowHandle | null>(null);
	const initializedRef = useRef(false);
	const hadItemsRef = useRef(false);
	const settledRef = useRef(false);

	const [firstUploadAttempted, setFirstUploadAttempted] = useState(false);
	const [tipDismissed, setTipDismissed] = useState(() => {
		const map = pakkiStorage.getJson<Record<string, boolean>>(DISMISSED_TIPS_STORAGE_KEY);
		return Boolean(map?.all || map?.uploader);
	});

	const uploader = usePakkiUploader({
		folderId,
		multiple,
		features,
	});

	const addFilesRef = useRef(uploader.addFiles);
	addFilesRef.current = uploader.addFiles;

	useEffect(() => {
		if (initializedRef.current) return;
		if (files.length > 0) {
			addFilesRef.current(files);
		}
		initializedRef.current = true;
	}, [files]);

	const items = uploader.items;
	const canRetry = firstUploadAttempted && uploader.readyForUpload;
	const canDone = useMemo(() => items.some((item) => item.uploaded != null), [items]);

	const overallProgress = useMemo(() => {
		const max = items.length;
		if (max === 0) return 0;
		const total = items.reduce((acc, item) => {
			if (item.uploaded != null) return acc + 1;
			if (item.progress && item.progress.max > 0) {
				return acc + item.progress.value / item.progress.max;
			}
			return acc;
		}, 0);
		return Math.round((total / max) * 100);
	}, [items]);

	useEffect(() => {
		if (settledRef.current) return;
		if (items.length > 0) {
			hadItemsRef.current = true;
			if (items.every((item) => item.uploaded != null)) {
				settledRef.current = true;
				onDone?.(items.map((item) => item.uploaded!));
				dialogRef.current?.close();
			}
			return;
		}
		if (hadItemsRef.current && items.length === 0) {
			settledRef.current = true;
			onCanceled?.();
			dialogRef.current?.close();
		}
	}, [items, onCanceled, onDone]);

	const handleCancel = useCallback(async () => {
		const { canceled } = await pakkiConfirm({
			type: 'question',
			text: pakkiI18n.ts._uploader.abortConfirm,
			okText: pakkiI18n.ts.yes,
			cancelText: pakkiI18n.ts.no,
		});
		if (canceled) return;

		uploader.abortAll();
		if (!settledRef.current) {
			settledRef.current = true;
			onCanceled?.();
		}
		dialogRef.current?.close();
	}, [onCanceled, uploader]);

	const handleUpload = useCallback(() => {
		setFirstUploadAttempted(true);
		void uploader.upload();
	}, [uploader]);

	const handleAbortWithConfirm = useCallback(async () => {
		const { canceled } = await pakkiConfirm({
			type: 'question',
			text: pakkiI18n.ts._uploader.abortConfirm,
			okText: pakkiI18n.ts.yes,
			cancelText: pakkiI18n.ts.no,
		});
		if (canceled) return;
		uploader.abortAll();
	}, [uploader]);

	const handleDone = useCallback(async () => {
		if (!uploader.allItemsUploaded) {
			const { canceled } = await pakkiConfirm({
				type: 'question',
				text: pakkiI18n.ts._uploader.doneConfirm,
				okText: pakkiI18n.ts.yes,
				cancelText: pakkiI18n.ts.no,
			});
			if (canceled) return;
		}
		if (!settledRef.current) {
			settledRef.current = true;
			onDone?.(items.filter((item) => item.uploaded != null).map((item) => item.uploaded!));
		}
		dialogRef.current?.close();
	}, [items, onDone, uploader.allItemsUploaded]);

	const handleChooseMoreFiles = useCallback(async () => {
		const launchers = getDefaultPakkiDriveLaunchers();
		if (!launchers) return;
		const newFiles = await launchers.chooseFileFromPc({ multiple: true });
		if (newFiles.length > 0) {
			uploader.addFiles(newFiles);
		}
	}, [uploader]);

	const handleShowPerItemMenu = useCallback((item: PakkiUploadItem, ev: ReactMouseEvent<HTMLElement>) => {
		const menu = uploader.getMenu(item);
		const anchor = (ev.currentTarget ?? ev.target) instanceof HTMLElement
			? (ev.currentTarget ?? ev.target) as HTMLElement
			: null;
		void pakkiPopupMenu(menu, anchor);
	}, [uploader]);

	const handleShowPerItemMenuContext = useCallback((item: PakkiUploadItem, ev: ReactMouseEvent<HTMLElement>) => {
		const menu = uploader.getMenu(item);
		void pakkiContextMenu(menu, { pageX: ev.pageX, pageY: ev.pageY });
	}, [uploader]);

	const handleDismissTip = useCallback(() => {
		const existing = pakkiStorage.getJson<Record<string, boolean>>(DISMISSED_TIPS_STORAGE_KEY) ?? {};
		pakkiStorage.setJson(DISMISSED_TIPS_STORAGE_KEY, { ...existing, uploader: true });
		setTipDismissed(true);
	}, []);

	const handleHideAllTips = useCallback(() => {
		const existing = pakkiStorage.getJson<Record<string, boolean>>(DISMISSED_TIPS_STORAGE_KEY) ?? {};
		pakkiStorage.setJson(DISMISSED_TIPS_STORAGE_KEY, { ...existing, all: true });
		setTipDismissed(true);
	}, []);

	const maxFileSizeLabel = ctx.currentUser?.policies?.maxFileSizeMb != null
		? `${ctx.currentUser.policies.maxFileSizeMb}MB`
		: ctx.instance?.maxFileSize != null
			? formatPakkiBytes(ctx.instance.maxFileSize)
			: '256MB';

	const handleClosed = useCallback(() => {
		if (!settledRef.current) {
			settledRef.current = true;
			onCanceled?.();
		}
		onClosed?.();
	}, [onCanceled, onClosed]);

	return h(PakkiModalWindow, {
		ref: dialogRef,
		width: 800,
		height: 500,
		header: [
			h('i', { key: 'icon', className: 'ti ti-upload' }),
			' ',
			pakkiI18n.tsx.uploadNFiles({ n: items.length || files.length }),
		],
		footer: h('div', { className: '_buttonsCenter' },
			uploader.uploading
				? h(PakkiButton, {
					rounded: true,
					dataTestId: 'uploader-abort-btn',
					onClick: () => { void handleAbortWithConfirm(); },
				}, h('i', { className: 'ti ti-x' }), ' ', pakkiI18n.ts.abort)
				: !firstUploadAttempted && h(PakkiButton, {
					primary: true,
					rounded: true,
					disabled: !uploader.readyForUpload,
					dataTestId: 'uploader-upload-btn',
					onClick: handleUpload,
				}, h('i', { className: 'ti ti-upload' }), ' ', pakkiI18n.ts.upload),
			canRetry && h(PakkiButton, {
				rounded: true,
				dataTestId: 'uploader-retry-btn',
				onClick: handleUpload,
			}, h('i', { className: 'ti ti-reload' }), ' ', pakkiI18n.ts.retry),
			canDone && h(PakkiButton, {
				rounded: true,
				dataTestId: 'uploader-done-btn',
				onClick: () => { void handleDone(); },
			}, h('i', { className: 'ti ti-arrow-right' }), ' ', pakkiI18n.ts.done),
		),
		onClose: () => { void handleCancel(); },
		onEsc: () => { void handleCancel(); },
		onClosed: handleClosed,
	},
	h('div', { className: styles.root },
		h('div', {
			className: cx(styles.overallProgress, canRetry && styles.overallProgressError),
			style: { '--op-scale': Math.max(0, Math.min(1, overallProgress / 100)) } as CSSProperties,
		}),
		h('div', { className: '_gaps_s _spacer' },
			h(PakkiTip, {
				k: 'uploader',
				dismissed: tipDismissed,
				onClose: handleDismissTip,
				onHideAll: handleHideAllTips,
			}, pakkiI18n.ts._uploader.tip),
			h(PakkiUploaderItems, {
				items,
				onShowMenu: handleShowPerItemMenu,
				onShowMenuViaContextmenu: handleShowPerItemMenuContext,
			}),
			multiple && h('div', null,
				h(PakkiButton, {
					style: { margin: 'auto' },
					iconOnly: true,
					rounded: true,
					ariaLabel: pakkiI18n.ts.add,
					dataTestId: 'uploader-add-more-btn',
					onClick: () => { void handleChooseMoreFiles(); },
				}, h('i', { className: 'ti ti-plus' })),
			),
			h('div', null, pakkiI18n.tsx._uploader.maxFileSizeIsX({ x: maxFileSizeLabel })),
		),
	),
	);
}
