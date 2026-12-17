/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { connectPakkiChannel, pakkiApi } from '../core/api-client.js';
import { pakkiI18n } from '../core/runtime.js';
import {
	isLazyPakkiOverlayLoading,
	loadLazyPakkiOverlay,
	renderLazyPakkiOverlay,
	resetLazyPakkiOverlaysForTest,
} from '../overlays/lazy-overlay.js';
import {
	mountPakkiOverlay,
	pakkiAlert,
	pakkiInputText,
	pakkiPopupMenu,
} from '../overlays/PakkiOverlayHost.js';
import {
	emitPakkiDriveEvent,
	genPakkiDriveId,
	getPakkiDriveRuntime,
	resetPakkiDriveEventsForTest,
	resetPakkiDriveRuntimeForTest,
} from './PakkiDriveProvider.js';
import { setDefaultPakkiDriveLaunchers } from './drive-types.js';
import type { PakkiMenuItemInput } from '../overlays/PakkiMenu.js';
import type * as Misskey from 'misskey-js';
import type {
	PakkiChooseDriveFileOptions,
	PakkiChooseFileFromPcAndUploadOptions,
	PakkiChooseFileFromPcOptions,
	PakkiDriveLaunchers,
	PakkiLaunchUploaderOptions,
	PakkiSelectDriveFolderResult,
	PakkiSelectFileOptions,
} from './drive-types.js';

let activeHiddenFileInput: HTMLInputElement | null = null;

function cleanupActiveFileInput(): void {
	if (activeHiddenFileInput) {
		activeHiddenFileInput.remove();
		activeHiddenFileInput = null;
	}
	if (typeof window !== 'undefined') {
		(window as unknown as { __pakki_file_input_ref__?: HTMLInputElement | null }).__pakki_file_input_ref__ = null;
	}
}

const loadDriveFileSelectDialog = () => import('./PakkiDriveFileSelectDialog.js').then((m) => m.PakkiDriveFileSelectDialog);
const loadDriveFolderSelectDialog = () => import('./PakkiDriveFolderSelectDialog.js').then((m) => m.PakkiDriveFolderSelectDialog);
const loadUploaderDialog = () => import('./PakkiUploaderDialog.js').then((m) => m.PakkiUploaderDialog);
const loadUserSelectDialog = () => import('./PakkiUserSelectDialog.js').then((m) => m.PakkiUserSelectDialog);
const loadFileCaptionEditWindow = () => import('./PakkiFileCaptionEditWindow.js').then((m) => m.PakkiFileCaptionEditWindow);

export function warmupPakkiDriveFileSelectDialog(): Promise<unknown> {
	return loadDriveFileSelectDialog().catch(() => {});
}

export function warmupPakkiUploaderDialog(): Promise<unknown> {
	return loadUploaderDialog().catch(() => {});
}

const reportedFailedLoadPromises = new WeakSet<Promise<unknown>>();

function reportDriveOverlayLoadError(loadPromise: Promise<unknown>, err: unknown): void {
	if (reportedFailedLoadPromises.has(loadPromise)) return;
	reportedFailedLoadPromises.add(loadPromise);
	void pakkiAlert({
		type: 'error',
		text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
	});
}

export function chooseDriveFile(
	options: PakkiChooseDriveFileOptions = {},
): Promise<Misskey.entities.DriveFile[]> {
	const overlayId = 'drive-file-select-dialog';
	if (isLazyPakkiOverlayLoading(overlayId)) {
		return Promise.resolve([]);
	}
	const loadPromise = loadLazyPakkiOverlay(overlayId, loadDriveFileSelectDialog);
	void loadPromise.catch(() => {});
	return new Promise((resolve) => {
		let settled = false;
		mountPakkiOverlay((dispose) => renderLazyPakkiOverlay(
			overlayId,
			() => loadPromise,
			{
				multiple: options.multiple ?? false,
				excludeSensitive: options.excludeSensitive ?? false,
				onDone: (files) => {
					if (!settled) {
						settled = true;
						resolve(files ?? []);
					}
				},
				onClosed: () => {
					if (!settled) {
						settled = true;
						resolve([]);
					}
					dispose();
				},
			},
			(err) => {
				reportDriveOverlayLoadError(loadPromise, err);
				if (!settled) {
					settled = true;
					resolve([]);
				}
				dispose();
			},
		));
	});
}

export function selectDriveFolder(
	initialFolder: Misskey.entities.DriveFolder['id'] | null,
): Promise<PakkiSelectDriveFolderResult> {
	const overlayId = 'drive-folder-select-dialog';
	if (isLazyPakkiOverlayLoading(overlayId)) {
		return Promise.resolve({ canceled: true, folders: undefined });
	}
	const loadPromise = loadLazyPakkiOverlay(overlayId, loadDriveFolderSelectDialog);
	void loadPromise.catch(() => {});
	return new Promise((resolve) => {
		let settled = false;
		mountPakkiOverlay((dispose) => renderLazyPakkiOverlay(
			overlayId,
			() => loadPromise,
			{
				initialFolder,
				onDone: (folders) => {
					if (!settled) {
						settled = true;
						resolve(folders == null
							? { canceled: true, folders: undefined }
							: { canceled: false, folders });
					}
				},
				onClosed: () => {
					if (!settled) {
						settled = true;
						resolve({ canceled: true, folders: undefined });
					}
					dispose();
				},
			},
			(err) => {
				reportDriveOverlayLoadError(loadPromise, err);
				if (!settled) {
					settled = true;
					resolve({ canceled: true, folders: undefined });
				}
				dispose();
			},
		));
	});
}

export function chooseFileFromPc(
	options: PakkiChooseFileFromPcOptions = {},
): Promise<File[]> {
	if (typeof window === 'undefined' || !window.document?.body) {
		return Promise.resolve([]);
	}
	cleanupActiveFileInput();
	return new Promise((resolve) => {
		let settled = false;
		const input = window.document.createElement('input');
		input.type = 'file';
		input.multiple = options.multiple ?? false;
		if (options.accept) {
			input.accept = options.accept;
		}
		input.style.display = 'none';
		input.setAttribute('data-pakki-file-input', 'true');

		const finish = (files: File[]) => {
			if (settled) return;
			settled = true;
			input.removeEventListener('change', onChange);
			input.removeEventListener('cancel', onCancel);
			if (activeHiddenFileInput === input) {
				cleanupActiveFileInput();
			} else {
				input.remove();
			}
			resolve(files);
		};

		const onChange = () => {
			finish(input.files ? Array.from(input.files) : []);
		};

		const onCancel = () => {
			finish([]);
		};

		input.addEventListener('change', onChange);
		input.addEventListener('cancel', onCancel);

		activeHiddenFileInput = input;
		(window as unknown as { __pakki_file_input_ref__?: HTMLInputElement | null }).__pakki_file_input_ref__ = input;
		window.document.body.appendChild(input);
		input.click();
	});
}

export function launchUploader(
	files: readonly File[],
	options: PakkiLaunchUploaderOptions = {},
): Promise<Misskey.entities.DriveFile[]> {
	if (files.length === 0) {
		return Promise.resolve([]);
	}
	const overlayId = 'drive-uploader-dialog';
	const loadPromise = loadLazyPakkiOverlay(overlayId, loadUploaderDialog);
	void loadPromise.catch(() => {});
	return new Promise((resolve) => {
		let settled = false;
		mountPakkiOverlay((dispose) => renderLazyPakkiOverlay(
			overlayId,
			() => loadPromise,
			{
				files,
				folderId: options.folderId,
				multiple: options.multiple ?? true,
				features: options.features,
				onDone: (driveFiles) => {
					if (!settled) {
						settled = true;
						resolve(driveFiles);
					}
				},
				onCanceled: () => {
					if (!settled) {
						settled = true;
						resolve([]);
					}
				},
				onClosed: () => {
					if (!settled) {
						settled = true;
						resolve([]);
					}
					dispose();
				},
			},
			(err) => {
				reportDriveOverlayLoadError(loadPromise, err);
				if (!settled) {
					settled = true;
					resolve([]);
				}
				dispose();
			},
		));
	});
}

export async function chooseFileFromPcAndUpload(
	options: PakkiChooseFileFromPcAndUploadOptions = {},
): Promise<Misskey.entities.DriveFile[]> {
	const files = await chooseFileFromPc({ multiple: options.multiple });
	if (files.length === 0) return [];
	return await launchUploader(files, {
		folderId: options.folderId,
		multiple: options.multiple,
		features: options.features,
	});
}

export async function chooseFileFromUrl(
	options: { folderId?: string | null; timeoutMs?: number } = {},
): Promise<Misskey.entities.DriveFile | null> {
	const { canceled, result: url } = await pakkiInputText({
		title: pakkiI18n.ts.uploadFromUrl,
		type: 'url',
		placeholder: pakkiI18n.ts.uploadFromUrlDescription,
	});
	if (canceled || !url) return null;

	const marker = genPakkiDriveId();
	const connection = connectPakkiChannel('main');
	const timeoutMs = options.timeoutMs ?? 120_000;

	return await new Promise<Misskey.entities.DriveFile | null>((resolve) => {
		let settled = false;
		let timeoutTimer: number | null = null;

		const onFinished = (payload: unknown) => {
			if (!payload || typeof payload !== 'object') return;
			const record = payload as { marker?: unknown; file?: Misskey.entities.DriveFile | null };
			if (record.marker === marker) {
				const file = record.file ?? null;
				if (file) {
					emitPakkiDriveEvent('driveFileCreated', file);
					getPakkiDriveRuntime().onFileCreated?.(file);
				}
				finish(file);
			}
		};

		const finish = (file: Misskey.entities.DriveFile | null) => {
			if (settled) return;
			settled = true;
			if (timeoutTimer != null && typeof window !== 'undefined') {
				window.clearTimeout(timeoutTimer);
				timeoutTimer = null;
			}
			connection.off('urlUploadFinished', onFinished);
			connection.dispose();
			resolve(file);
		};

		if (typeof window !== 'undefined') {
			timeoutTimer = window.setTimeout(() => {
				finish(null);
			}, timeoutMs);
		}

		connection.on('urlUploadFinished', onFinished);

		const folderId = options.folderId !== undefined
			? options.folderId
			: (getPakkiDriveRuntime().uploadFolder ?? null);

		void pakkiApi('drive/files/upload-from-url', {
			url,
			folderId,
			marker,
		}).then(() => {
			if (!settled) {
				void pakkiAlert({
					title: pakkiI18n.ts.uploadFromUrlRequested,
					text: pakkiI18n.ts.uploadFromUrlMayTakeTime,
				});
			}
		}).catch((err: unknown) => {
			void pakkiAlert({
				type: 'error',
				text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
			});
			finish(null);
		});
	});
}

export async function selectFile<M extends boolean>(
	opts: PakkiSelectFileOptions<M>,
): Promise<M extends true ? Misskey.entities.DriveFile[] : Misskey.entities.DriveFile> {
	type Ret = M extends true ? Misskey.entities.DriveFile[] : Misskey.entities.DriveFile;
	const anchorEl = opts.anchorElement instanceof HTMLElement ? opts.anchorElement : null;

	const files = await new Promise<Misskey.entities.DriveFile[]>((resolve, reject) => {
		let actionSelected = false;
		let settled = false;
		const finish = (selected: Misskey.entities.DriveFile[]) => {
			if (settled) return;
			settled = true;
			resolve(selected);
		};
		const fail = (err: unknown) => {
			if (settled) return;
			settled = true;
			reject(err);
		};

		const menu: PakkiMenuItemInput[] = [
			opts.label ? { type: 'label', text: opts.label } : null,
			{
				text: pakkiI18n.ts.upload,
				icon: 'ti ti-upload',
				action: () => {
					actionSelected = true;
					void chooseFileFromPcAndUpload({
						multiple: opts.multiple,
						features: opts.features,
					}).then(finish, fail);
				},
			},
			{
				text: pakkiI18n.ts.fromDrive,
				icon: 'ti ti-cloud',
				action: () => {
					actionSelected = true;
					void chooseDriveFile({ multiple: opts.multiple }).then(finish, fail);
				},
			},
			{
				text: pakkiI18n.ts.fromUrl,
				icon: 'ti ti-link',
				action: () => {
					actionSelected = true;
					void chooseFileFromUrl().then((file) => finish(file ? [file] : []), fail);
				},
			},
		];

		void pakkiPopupMenu(menu, anchorEl).then(() => {
			if (!actionSelected) {
				finish([]);
			}
		}, fail);
	});

	return (opts.multiple ? files : files[0]!) as Ret;
}

export function selectUser(
	opts: { includeSelf?: boolean; localOnly?: boolean } = {},
): Promise<Misskey.entities.UserDetailed | null> {
	const overlayId = 'user-select-dialog';
	if (isLazyPakkiOverlayLoading(overlayId)) {
		return Promise.resolve(null);
	}
	const loadPromise = loadLazyPakkiOverlay(overlayId, loadUserSelectDialog);
	void loadPromise.catch(() => {});
	return new Promise((resolve) => {
		let settled = false;
		mountPakkiOverlay((dispose) => renderLazyPakkiOverlay(
			overlayId,
			() => loadPromise,
			{
				includeSelf: opts.includeSelf,
				localOnly: opts.localOnly,
				onDone: (user) => {
					if (!settled) {
						settled = true;
						resolve(user);
					}
				},
				onCancel: () => {
					if (!settled) {
						settled = true;
						resolve(null);
					}
				},
				onClosed: () => {
					if (!settled) {
						settled = true;
						resolve(null);
					}
					dispose();
				},
			},
			(err) => {
				reportDriveOverlayLoadError(loadPromise, err);
				if (!settled) {
					settled = true;
					resolve(null);
				}
				dispose();
			},
		));
	});
}

export function editFileCaption(
	file: Misskey.entities.DriveFile,
): Promise<Misskey.entities.DriveFile | null> {
	const overlayId = 'file-caption-edit-window';
	if (isLazyPakkiOverlayLoading(overlayId)) {
		return Promise.resolve(null);
	}
	const loadPromise = loadLazyPakkiOverlay(overlayId, loadFileCaptionEditWindow);
	void loadPromise.catch(() => {});
	return new Promise((resolve) => {
		let settled = false;
		mountPakkiOverlay((dispose) => renderLazyPakkiOverlay(
			overlayId,
			() => loadPromise,
			{
				file,
				defaultValue: file.comment ?? '',
				onDone: (updated) => {
					if (!settled) {
						settled = true;
						resolve(updated);
					}
				},
				onCancel: () => {
					if (!settled) {
						settled = true;
						resolve(null);
					}
				},
				onClosed: () => {
					if (!settled) {
						settled = true;
						resolve(null);
					}
					dispose();
				},
			},
			(err) => {
				reportDriveOverlayLoadError(loadPromise, err);
				if (!settled) {
					settled = true;
					resolve(null);
				}
				dispose();
			},
		));
	});
}

export function editDraftFileCaption(
	defaultValue: string | null,
	onDoneCaption: (caption: string) => void,
): void {
	const overlayId = 'file-caption-edit-window';
	if (isLazyPakkiOverlayLoading(overlayId)) {
		return;
	}
	const loadPromise = loadLazyPakkiOverlay(overlayId, loadFileCaptionEditWindow);
	void loadPromise.catch(() => {});
	mountPakkiOverlay((dispose) => renderLazyPakkiOverlay(
		overlayId,
		() => loadPromise,
		{
			defaultValue,
			saveToApi: false,
			onDoneCaption,
			onClosed: dispose,
		},
		(err) => {
			reportDriveOverlayLoadError(loadPromise, err);
			dispose();
		},
	));
}

export const defaultPakkiDriveLaunchers: PakkiDriveLaunchers = {
	chooseDriveFile,
	selectDriveFolder,
	selectFile,
	chooseFileFromPc,
	chooseFileFromPcAndUpload,
	chooseFileFromUrl,
	launchUploader,
	selectUser,
	editFileCaption,
};

setDefaultPakkiDriveLaunchers(defaultPakkiDriveLaunchers);

export function resetPakkiDriveLaunchersForTest(): void {
	cleanupActiveFileInput();
	resetLazyPakkiOverlaysForTest();
	resetPakkiDriveRuntimeForTest();
	resetPakkiDriveEventsForTest();
	setDefaultPakkiDriveLaunchers(defaultPakkiDriveLaunchers);
}
