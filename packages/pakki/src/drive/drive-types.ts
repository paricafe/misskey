/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';
import type { PakkiUploadFileOptions, PakkiUploadHandle } from '../core/api-client.js';
import type { PakkiMenuItemInput } from '../overlays/PakkiMenu.js';

export type PakkiDriveSortKey = 'createdAt' | 'size' | 'name';
export type PakkiDriveSortOrder = 'desc' | 'asc';
export type PakkiDriveFileFilter = 'all' | 'image' | 'video' | 'audio';

export type PakkiUploaderFeatures = {
	imageEditing?: boolean;
	watermark?: boolean;
};

export type PakkiWatermarkPresetLike = {
	id: string;
	name: string;
	layers: unknown;
};

export type PakkiImageFramePresetLike = {
	id: string;
	name: string;
	params: unknown;
};

export type PakkiUploadItem = {
	id: string;
	name: string;
	suffix: string;
	progress: { max: number; value: number } | null;
	thumbnail: string | null;
	preprocessing: boolean;
	preprocessProgress: number | null;
	uploading: boolean;
	uploaded: Misskey.entities.DriveFile | null;
	uploadFailed: boolean;
	aborted: boolean;
	compressionLevel: 0 | 1 | 2 | 3;
	compressedSize?: number | null;
	preprocessedFile?: Blob | null;
	file: File;
	objectUrl: string;
	watermarkPreset: PakkiWatermarkPresetLike | null;
	watermarkLayers: unknown | null;
	imageFrameParams: unknown | null;
	isSensitive?: boolean;
	caption?: string | null;
	abort?: (() => void) | null;
	abortPreprocess?: (() => void) | null;
};

export type PakkiUploaderController = {
	items: readonly PakkiUploadItem[];
	hasUnuploadedFiles: boolean;
	hasUploadingFiles: boolean;
	hasUploadFailedFiles: boolean;
	allUploaded: boolean;
	addFiles: (files: readonly File[]) => void;
	removeItem: (item: PakkiUploadItem) => void;
	renameItem: (item: PakkiUploadItem, name: string) => void;
	setItemSensitive: (item: PakkiUploadItem, sensitive: boolean) => void;
	setItemCaption: (item: PakkiUploadItem, caption: string | null) => void;
	setItemCompressionLevel: (item: PakkiUploadItem, level: 0 | 1 | 2 | 3) => void;
	setItemWatermark: (item: PakkiUploadItem, layers: unknown | null, preset?: PakkiWatermarkPresetLike | null) => void;
	setItemFrame: (item: PakkiUploadItem, params: unknown | null) => void;
	upload: () => Promise<void>;
	uploadOne: (item: PakkiUploadItem) => Promise<void>;
	abortAll: () => void;
	dispose: () => void;
	getItems?: () => readonly PakkiUploadItem[];
	getMenu?: (item: PakkiUploadItem) => PakkiMenuItemInput[];
};

export type PakkiDriveUserLike = {
	id?: string;
	alwaysMarkNsfw?: boolean;
	policies?: {
		alwaysMarkNsfw?: boolean;
		watermarkAvailable?: boolean;
		maxFileSizeMb?: number;
		driveCapacityMb?: number;
	};
};

export type PakkiDriveInstanceLike = {
	maxFileSize?: number;
};

export type PakkiDriveContextValue = {
	currentUser?: PakkiDriveUserLike | null;
	instance?: PakkiDriveInstanceLike | null;
	uploadFolder?: string | null;
	keepOriginalFilename?: boolean;
	defaultImageCompressionLevel?: 0 | 1 | 2 | 3;
	defaultVideoCompressionLevel?: 0 | 1 | 2 | 3;
	watermarkPresets?: readonly PakkiWatermarkPresetLike[];
	defaultWatermarkPresetId?: string | null;
	imageFramePresets?: readonly PakkiImageFramePresetLike[];
	onUploadFolderChanged?: (folderId: string | null) => void;
	onFileCreated?: (file: Misskey.entities.DriveFile) => void;
	onFileUpdated?: (file: Misskey.entities.DriveFile) => void;
	onFileDeleted?: (fileId: string) => void;
	onFolderCreated?: (folder: Misskey.entities.DriveFolder) => void;
	onFolderUpdated?: (folder: Misskey.entities.DriveFolder) => void;
	onFolderDeleted?: (folderId: string) => void;
	onCreateNoteFromFile?: (file: Misskey.entities.DriveFile) => void;
	onOpenFileInWindow?: (file: Misskey.entities.DriveFile) => void;
	onOpenFolderInWindow?: (folder: Misskey.entities.DriveFolder) => void;
	onPreviewFile?: (file: Misskey.entities.DriveFile) => void;
	uploadFile?: (file: File | Blob, options?: PakkiUploadFileOptions) => PakkiUploadHandle;
	preprocessFile?: (
		item: PakkiUploadItem,
		signal: AbortSignal,
		onProgress: (progress: number) => void,
	) => Promise<{ blob: Blob; suffix?: string } | null>;
	editImageFile?: (
		mode: 'crop' | 'effects' | 'watermark' | 'frame',
		item: PakkiUploadItem,
	) => Promise<{
		blob?: Blob;
		watermarkLayers?: unknown | null;
		watermarkPreset?: PakkiWatermarkPresetLike | null;
		imageFrameParams?: unknown | null;
	} | null>;
};

export type PakkiSelectFileOptions<M extends boolean = boolean> = {
	anchorElement: HTMLElement | EventTarget | null;
	multiple: M;
	label?: string | null;
	features?: PakkiUploaderFeatures;
};

export type PakkiChooseDriveFileOptions = {
	multiple?: boolean;
	excludeSensitive?: boolean;
};

export type PakkiChooseFileFromPcOptions = {
	multiple?: boolean;
	accept?: string;
};

export type PakkiChooseFileFromPcAndUploadOptions = {
	multiple?: boolean;
	features?: PakkiUploaderFeatures;
	folderId?: string | null;
};

export type PakkiLaunchUploaderOptions = {
	multiple?: boolean;
	folderId?: string | null;
	features?: PakkiUploaderFeatures;
};

export type PakkiSelectDriveFolderResult =
	| {
		canceled: false;
		folders: Array<Misskey.entities.DriveFolder | null>;
	}
	| {
		canceled: true;
		folders: undefined;
	};

export type PakkiDriveLaunchers = {
	chooseDriveFile: (options?: PakkiChooseDriveFileOptions) => Promise<Misskey.entities.DriveFile[]>;
	selectDriveFolder: (initialFolder: Misskey.entities.DriveFolder['id'] | null) => Promise<PakkiSelectDriveFolderResult>;
	selectFile: <M extends boolean>(
		opts: PakkiSelectFileOptions<M>,
	) => Promise<M extends true ? Misskey.entities.DriveFile[] : Misskey.entities.DriveFile>;
	chooseFileFromPc: (options?: PakkiChooseFileFromPcOptions) => Promise<File[]>;
	chooseFileFromPcAndUpload: (options?: PakkiChooseFileFromPcAndUploadOptions) => Promise<Misskey.entities.DriveFile[]>;
	chooseFileFromUrl: (options?: { folderId?: string | null }) => Promise<Misskey.entities.DriveFile | null>;
	launchUploader: (files: readonly File[], options?: PakkiLaunchUploaderOptions) => Promise<Misskey.entities.DriveFile[]>;
	selectUser: () => Promise<Misskey.entities.UserDetailed | null>;
	editFileCaption: (file: Misskey.entities.DriveFile) => Promise<Misskey.entities.DriveFile | null>;
};

let registeredLaunchers: PakkiDriveLaunchers | null = null;

export function setDefaultPakkiDriveLaunchers(launchers: PakkiDriveLaunchers | null): void {
	registeredLaunchers = launchers;
}

export function getDefaultPakkiDriveLaunchers(): PakkiDriveLaunchers | null {
	return registeredLaunchers;
}
