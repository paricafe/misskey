/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PakkiUploadAbortedError, pakkiUploadFileWithProgress } from '../core/api-client.js';
import { pakkiI18n } from '../core/runtime.js';
import { isPakkiPreviewableMime, getPakkiMediaType } from '../note/note-context.js';
import {
	pakkiAlert,
	pakkiInputText,
	pakkiOpenLightbox,
} from '../overlays/PakkiOverlayHost.js';
import { h } from '../shell/h.js';
import {
	emitPakkiDriveEvent,
	genPakkiDriveId,
	useResolvedPakkiDriveContext,
} from './PakkiDriveProvider.js';
import { editDraftFileCaption } from './drive-launchers.js';
import {
	canPakkiRuntimePreprocessMedia,
	preprocessPakkiUploadItem,
} from './upload-preprocess.js';
import type { PakkiMenuItemInput } from '../overlays/PakkiMenu.js';
import type {
	PakkiDriveContextValue,
	PakkiUploadItem,
	PakkiUploaderController,
	PakkiUploaderFeatures,
	PakkiWatermarkPresetLike,
} from './drive-types.js';

const THUMBNAIL_SUPPORTED_TYPES = [
	'image/jpeg',
	'image/png',
	'image/webp',
	'image/svg+xml',
	'image/gif',
];

const IMAGE_EDITING_SUPPORTED_TYPES = [
	'image/jpeg',
	'image/png',
	'image/webp',
];

const VIDEO_COMPRESSION_SUPPORTED_TYPES = [
	'video/mp4',
	'video/quicktime',
	'video/x-matroska',
];

export function getPakkiUploadName(item: Pick<PakkiUploadItem, 'name' | 'suffix'>): string {
	return item.name + (item.name.endsWith(item.suffix) ? '' : item.suffix);
}

export function getPakkiUploadNameParts(item: Pick<PakkiUploadItem, 'name' | 'suffix'>): {
	baseName: string;
	extension: string | null;
} {
	const name = getPakkiUploadName(item);
	const extensionIndex = name.lastIndexOf('.');
	if (extensionIndex === -1) {
		return {
			baseName: name,
			extension: null,
		};
	}
	return {
		baseName: name.substring(0, extensionIndex),
		extension: name.substring(extensionIndex),
	};
}

function createObjectUrlSafe(blob: Blob | File): string {
	if (typeof window !== 'undefined' && typeof window.URL?.createObjectURL === 'function') {
		return window.URL.createObjectURL(blob);
	}
	return '';
}

function revokeObjectUrlSafe(url: string | null | undefined): void {
	if (!url) return;
	if (typeof window !== 'undefined' && typeof window.URL?.revokeObjectURL === 'function') {
		window.URL.revokeObjectURL(url);
	}
}

function revokeItemObjectUrls(item: Pick<PakkiUploadItem, 'thumbnail' | 'objectUrl'>): void {
	if (item.thumbnail != null && item.thumbnail !== item.objectUrl) {
		revokeObjectUrlSafe(item.thumbnail);
	}
	revokeObjectUrlSafe(item.objectUrl);
}

function isPreprocessSupportedType(mime: string): boolean {
	return IMAGE_EDITING_SUPPORTED_TYPES.includes(mime) || VIDEO_COMPRESSION_SUPPORTED_TYPES.includes(mime);
}

export type UsePakkiUploaderOptions = {
	driveContext?: PakkiDriveContextValue | null;
	folderId?: string | null;
	keepOriginalFilename?: boolean;
	defaultKeepOriginalFilename?: boolean;
	multiple?: boolean;
	features?: PakkiUploaderFeatures;
	onItemUploaded?: (item: PakkiUploadItem) => void;
};

export type UsePakkiUploaderResult = PakkiUploaderController & {
	uploading: boolean;
	readyForUpload: boolean;
	allItemsUploaded: boolean;
	getMenu: (item: PakkiUploadItem) => PakkiMenuItemInput[];
	reset: () => void;
};

export function usePakkiUploader(options: UsePakkiUploaderOptions = {}): UsePakkiUploaderResult {
	const ambientCtx = useResolvedPakkiDriveContext();
	const ctx = useMemo<PakkiDriveContextValue>(() => {
		if (!options.driveContext) return ambientCtx;
		const merged: PakkiDriveContextValue = { ...ambientCtx };
		for (const [k, v] of Object.entries(options.driveContext) as Array<[keyof PakkiDriveContextValue, unknown]>) {
			if (v !== undefined) {
				(merged as Record<string, unknown>)[k] = v;
			}
		}
		return merged;
	}, [ambientCtx, options.driveContext]);
	const ctxRef = useRef(ctx);
	ctxRef.current = ctx;

	const optionsRef = useRef(options);
	optionsRef.current = options;

	const uploaderFeatures = useMemo<Required<PakkiUploaderFeatures>>(() => ({
		imageEditing: options.features?.imageEditing ?? true,
		watermark: options.features?.watermark ?? true,
	}), [options.features?.imageEditing, options.features?.watermark]);

	const [items, setItems] = useState<PakkiUploadItem[]>([]);
	const itemsRef = useRef<PakkiUploadItem[]>([]);
	const preprocessPromisesRef = useRef(new Map<string, Promise<void>>());
	const disposedRef = useRef(false);

	const commitItems = useCallback((updater: (prev: PakkiUploadItem[]) => PakkiUploadItem[]) => {
		const next = updater(itemsRef.current);
		itemsRef.current = next;
		setItems(next);
		return next;
	}, []);

	const updateItemById = useCallback((id: string, patch: Partial<PakkiUploadItem> | ((item: PakkiUploadItem) => PakkiUploadItem)) => {
		commitItems((prev) => prev.map((entry) => {
			if (entry.id !== id) return entry;
			return typeof patch === 'function' ? patch(entry) : { ...entry, ...patch };
		}));
	}, [commitItems]);

	const preprocessItem = useCallback(async (itemId: string): Promise<void> => {
		const initial = itemsRef.current.find((x) => x.id === itemId);
		if (!initial || disposedRef.current) return;

		initial.abortPreprocess?.();

		const customPreprocessFn = ctxRef.current.preprocessFile;
		const canUseBuiltinPreprocess = customPreprocessFn == null
			&& canPakkiRuntimePreprocessMedia(initial.file.type)
			&& (
				initial.compressionLevel > 0
				|| initial.watermarkLayers != null
				|| initial.imageFrameParams != null
			);
		const preprocessFn = customPreprocessFn ?? (
			canUseBuiltinPreprocess
				? (target: PakkiUploadItem, sig: AbortSignal, reportProgress: (p: number) => void) => preprocessPakkiUploadItem(
					target,
					sig,
					reportProgress,
					{ watermarkAvailable: Boolean(ctxRef.current.currentUser?.policies?.watermarkAvailable) },
				)
				: undefined
		);
		const shouldRun = preprocessFn != null && (
			isPreprocessSupportedType(initial.file.type)
			|| initial.compressionLevel > 0
			|| initial.watermarkLayers != null
			|| initial.imageFrameParams != null
		);

		if (!shouldRun) {
			updateItemById(itemId, {
				preprocessing: false,
				preprocessProgress: null,
				abortPreprocess: null,
				preprocessedFile: null,
				compressedSize: null,
				suffix: '',
			});
			return;
		}

		const controller = new window.AbortController();
		const { signal } = controller;
		const abort = () => {
			controller.abort();
			updateItemById(itemId, (entry) => (
				entry.abortPreprocess === abort
					? {
						...entry,
						abortPreprocess: null,
						preprocessing: false,
						preprocessProgress: null,
					}
					: entry
			));
		};

		updateItemById(itemId, {
			abortPreprocess: abort,
			preprocessing: true,
			preprocessProgress: null,
		});

		const runPromise = (async () => {
		try {
			const latestSnapshot = itemsRef.current.find((x) => x.id === itemId);
			if (!latestSnapshot) return;

			const result = await preprocessFn(latestSnapshot, signal, (progress) => {
				if (signal.aborted || disposedRef.current) return;
				updateItemById(itemId, { preprocessProgress: progress });
			});

			if (signal.aborted || disposedRef.current) return;
			const current = itemsRef.current.find((x) => x.id === itemId);
			if (!current) return;

			if (result != null) {
				revokeItemObjectUrls(current);
				const newObjectUrl = createObjectUrlSafe(result.blob);
				const newThumb = THUMBNAIL_SUPPORTED_TYPES.includes(result.blob.type) ? newObjectUrl : null;
				const isSmallerOrWebp = result.blob.size < current.file.size || result.blob.type === 'image/webp';
				updateItemById(itemId, {
					objectUrl: newObjectUrl,
					thumbnail: newThumb,
					preprocessedFile: result.blob,
					compressedSize: isSmallerOrWebp ? result.blob.size : null,
					suffix: result.suffix ?? '',
				});
			} else {
				updateItemById(itemId, {
					preprocessedFile: null,
					compressedSize: null,
					suffix: '',
				});
			}
		} catch (err) {
			if (!signal.aborted) {
				console.error('Failed to preprocess file', err);
			}
		} finally {
			updateItemById(itemId, (entry) => (
				entry.abortPreprocess === abort
					? {
						...entry,
						abortPreprocess: null,
						preprocessing: false,
						preprocessProgress: null,
					}
					: entry
			));
		}
		})();

		preprocessPromisesRef.current.set(itemId, runPromise);
		try {
			await runPromise;
		} finally {
			if (preprocessPromisesRef.current.get(itemId) === runPromise) {
				preprocessPromisesRef.current.delete(itemId);
			}
		}
	}, [updateItemById]);

	const addFiles = useCallback((newFiles: readonly File[]) => {
		if (newFiles.length === 0) return;
		disposedRef.current = false;
		const currentCtx = ctxRef.current;
		const currentOpts = optionsRef.current;
		const keepOriginal = currentOpts.keepOriginalFilename
			?? currentCtx.keepOriginalFilename
			?? currentOpts.defaultKeepOriginalFilename
			?? true;
		const watermarkAvailable = Boolean(uploaderFeatures.watermark && currentCtx.currentUser?.policies?.watermarkAvailable);
		const defaultWatermarkPreset = watermarkAvailable
			? (currentCtx.watermarkPresets?.find((p) => p.id === currentCtx.defaultWatermarkPresetId) ?? null)
			: null;
		const forceSensitive = Boolean(
			currentCtx.currentUser?.alwaysMarkNsfw || currentCtx.currentUser?.policies?.alwaysMarkNsfw,
		);

		const createdItems: PakkiUploadItem[] = [];
		for (const file of newFiles) {
			const id = genPakkiDriveId();
			const filename = file.name || 'untitled';
			const parts = filename.split('.');
			const extension = parts.length > 1 ? `.${parts[parts.length - 1]}` : '';
			const objectUrl = createObjectUrlSafe(file);
			const compressionLevel: 0 | 1 | 2 | 3 = IMAGE_EDITING_SUPPORTED_TYPES.includes(file.type)
				? (currentCtx.defaultImageCompressionLevel ?? 2)
				: VIDEO_COMPRESSION_SUPPORTED_TYPES.includes(file.type)
					? (currentCtx.defaultVideoCompressionLevel ?? 2)
					: 0;

			createdItems.push({
				id,
				name: keepOriginal ? filename : id + extension,
				suffix: '',
				progress: null,
				thumbnail: THUMBNAIL_SUPPORTED_TYPES.includes(file.type) ? objectUrl : null,
				preprocessing: false,
				preprocessProgress: null,
				uploading: false,
				aborted: false,
				uploaded: null,
				uploadFailed: false,
				compressionLevel,
				compressedSize: null,
				preprocessedFile: null,
				watermarkPreset: defaultWatermarkPreset,
				watermarkLayers: defaultWatermarkPreset?.layers ?? null,
				imageFrameParams: null,
				isSensitive: forceSensitive,
				caption: null,
				file,
				objectUrl,
				abort: null,
				abortPreprocess: null,
			});
		}

		commitItems((prev) => [...prev, ...createdItems]);

		for (const item of createdItems) {
			void preprocessItem(item.id);
		}
	}, [commitItems, preprocessItem, uploaderFeatures.watermark]);

	const removeItem = useCallback((item: PakkiUploadItem) => {
		const target = itemsRef.current.find((x) => x.id === item.id);
		if (!target) return;
		target.abortPreprocess?.();
		target.abort?.();
		revokeItemObjectUrls(target);
		commitItems((prev) => prev.filter((x) => x.id !== item.id));
	}, [commitItems]);

	const renameItem = useCallback((item: PakkiUploadItem, name: string) => {
		if (name.trim() === '') return;
		updateItemById(item.id, { name });
	}, [updateItemById]);

	const setItemSensitive = useCallback((item: PakkiUploadItem, sensitive: boolean) => {
		updateItemById(item.id, { isSensitive: sensitive });
	}, [updateItemById]);

	const setItemCaption = useCallback((item: PakkiUploadItem, caption: string | null) => {
		const normalized = caption != null && caption.trim().length === 0 ? null : caption;
		updateItemById(item.id, { caption: normalized });
	}, [updateItemById]);

	const setItemCompressionLevel = useCallback((item: PakkiUploadItem, level: 0 | 1 | 2 | 3) => {
		updateItemById(item.id, { compressionLevel: level });
		void preprocessItem(item.id);
	}, [preprocessItem, updateItemById]);

	const setItemWatermark = useCallback((
		item: PakkiUploadItem,
		layers: unknown | null,
		preset: PakkiWatermarkPresetLike | null = null,
	) => {
		updateItemById(item.id, {
			watermarkPreset: preset ?? null,
			watermarkLayers: layers,
		});
		void preprocessItem(item.id);
	}, [preprocessItem, updateItemById]);

	const setItemFrame = useCallback((item: PakkiUploadItem, params: unknown | null) => {
		updateItemById(item.id, { imageFrameParams: params });
		void preprocessItem(item.id);
	}, [preprocessItem, updateItemById]);

	const replaceEditedBlob = useCallback((item: PakkiUploadItem, blob: Blob) => {
		const current = itemsRef.current.find((x) => x.id === item.id);
		if (!current) return;
		const nextFile = blob instanceof File
			? blob
			: new File([blob], current.file.name, { type: blob.type || current.file.type });
		revokeItemObjectUrls(current);
		const newObjectUrl = createObjectUrlSafe(nextFile);
		updateItemById(item.id, {
			file: nextFile,
			objectUrl: newObjectUrl,
			thumbnail: THUMBNAIL_SUPPORTED_TYPES.includes(nextFile.type) ? newObjectUrl : null,
			preprocessedFile: null,
			compressedSize: null,
			suffix: '',
		});
		void preprocessItem(item.id);
	}, [preprocessItem, updateItemById]);

	const uploadOne = useCallback(async (item: PakkiUploadItem): Promise<void> => {
		const pendingPreprocess = preprocessPromisesRef.current.get(item.id);
		if (pendingPreprocess) {
			await pendingPreprocess;
		}
		const latest = itemsRef.current.find((x) => x.id === item.id);
		if (!latest || latest.uploaded != null || latest.aborted || disposedRef.current) return;

		updateItemById(latest.id, {
			uploadFailed: false,
			aborted: false,
			uploading: true,
		});

		const currentCtx = ctxRef.current;
		const currentOpts = optionsRef.current;
		const fileToUpload = latest.preprocessedFile ?? latest.file;
		const folderId = currentOpts.folderId === undefined
			? (currentCtx.uploadFolder ?? null)
			: currentOpts.folderId;

		const instanceMax = currentCtx.instance?.maxFileSize;
		const userMax = currentCtx.currentUser?.policies?.maxFileSizeMb != null
			? currentCtx.currentUser.policies.maxFileSizeMb * 1024 * 1024
			: undefined;
		const maxFileSize = instanceMax != null && userMax != null
			? Math.min(instanceMax, userMax)
			: (instanceMax ?? userMax);

		if (maxFileSize != null && fileToUpload.size > maxFileSize) {
			updateItemById(latest.id, {
				uploading: false,
				uploadFailed: true,
				progress: null,
				abort: null,
			});
			void pakkiAlert({
				type: 'error',
				title: pakkiI18n.ts.failedToUpload,
				text: pakkiI18n.ts.cannotUploadBecauseExceedsFileSizeLimit,
			});
			return;
		}

		const uploadFn = currentCtx.uploadFile ?? pakkiUploadFileWithProgress;
		const handle = uploadFn(fileToUpload, {
			name: getPakkiUploadName(latest),
			folderId,
			isSensitive: latest.isSensitive ?? false,
			caption: latest.caption ?? null,
			maxFileSize,
			onProgress: (progress) => {
				updateItemById(latest.id, {
					progress: { max: progress.total, value: progress.loaded },
				});
			},
		});

		const itemAbort = () => {
			handle.abort();
			updateItemById(latest.id, {
				abort: null,
				uploading: false,
				aborted: true,
				uploadFailed: true,
				progress: null,
			});
		};

		updateItemById(latest.id, { abort: itemAbort });

		try {
			const uploadedFile = await handle.filePromise;
			if (disposedRef.current) return;
			let updatedItem: PakkiUploadItem | undefined;
			commitItems((prev) => prev.map((entry) => {
				if (entry.id !== latest.id) return entry;
				updatedItem = {
					...entry,
					uploaded: uploadedFile,
					abort: null,
					uploading: false,
					uploadFailed: false,
				};
				return updatedItem;
			}));
			emitPakkiDriveEvent('driveFileCreated', uploadedFile);
			ctxRef.current.onFileCreated?.(uploadedFile);
			if (updatedItem) {
				optionsRef.current.onItemUploaded?.(updatedItem);
			}
		} catch (err: unknown) {
			if (disposedRef.current) return;
			const isAbort = err instanceof PakkiUploadAbortedError
				|| (err instanceof Error && err.name === 'AbortError');
			updateItemById(latest.id, {
				abort: null,
				uploading: false,
				uploadFailed: true,
				progress: null,
			});
			if (!isAbort) {
				void pakkiAlert({
					type: 'error',
					title: pakkiI18n.ts.failedToUpload,
					text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
				});
			}
		}
	}, [commitItems, updateItemById]);

	const upload = useCallback(async (): Promise<void> => {
		const prepared = commitItems((prev) => prev.map((item) => ({
			...item,
			aborted: false,
			uploadFailed: false,
			uploading: false,
		})));

		const pendingIds = prepared
			.filter((item) => item.uploaded == null)
			.map((item) => item.id);

		for (const id of pendingIds) {
			if (disposedRef.current) break;
			const current = itemsRef.current.find((item) => item.id === id);
			if (!current || current.uploaded != null || current.aborted) {
				continue;
			}
			await uploadOne(current);
		}
	}, [commitItems, uploadOne]);

	const abortAll = useCallback(() => {
		for (const item of itemsRef.current) {
			if (item.uploaded != null) continue;
			item.abortPreprocess?.();
			item.abort?.();
		}
		commitItems((prev) => prev.map((item) => {
			if (item.uploaded != null) return item;
			return {
				...item,
				aborted: true,
				uploadFailed: true,
				uploading: false,
				preprocessing: false,
				preprocessProgress: null,
				abort: null,
				abortPreprocess: null,
			};
		}));
	}, [commitItems]);

	const reset = useCallback(() => {
		for (const item of itemsRef.current) {
			revokeItemObjectUrls(item);
		}
		abortAll();
		commitItems(() => []);
	}, [abortAll, commitItems]);

	const dispose = useCallback(() => {
		disposedRef.current = true;
		reset();
	}, [reset]);

	useEffect(() => {
		disposedRef.current = false;
		return () => {
			disposedRef.current = true;
			for (const item of itemsRef.current) {
				item.abortPreprocess?.();
				item.abort?.();
				revokeItemObjectUrls(item);
			}
			itemsRef.current = [];
		};
	}, []);

	const getMenu = useCallback((item: PakkiUploadItem): PakkiMenuItemInput[] => {
		const current = itemsRef.current.find((x) => x.id === item.id) ?? item;
		const currentCtx = ctxRef.current;
		const menu: PakkiMenuItemInput[] = [];
		const isEditable = !current.preprocessing && !current.uploading && !current.uploaded;
		const isImageEditable = IMAGE_EDITING_SUPPORTED_TYPES.includes(current.file.type);
		const isCompressible = isImageEditable || VIDEO_COMPRESSION_SUPPORTED_TYPES.includes(current.file.type);

		if (isEditable) {
			menu.push({
				icon: 'ti ti-forms',
				text: pakkiI18n.ts.rename,
				action: async () => {
					const { result, canceled } = await pakkiInputText({
						type: 'text',
						title: pakkiI18n.ts.rename,
						placeholder: current.name,
						default: current.name,
					});
					if (canceled || result == null) return;
					renameItem(current, result);
				},
			}, {
				type: 'switch',
				text: pakkiI18n.ts.sensitive,
				icon: 'ti ti-eye-exclamation',
				checked: current.isSensitive ?? false,
				onChange: (value) => {
					setItemSensitive(current, value);
				},
			}, {
				text: pakkiI18n.ts.describeFile,
				icon: 'ti ti-text-caption',
				action: () => {
					editDraftFileCaption(current.caption ?? null, (caption) => {
						setItemCaption(current, caption);
					});
				},
			});

			if (isPakkiPreviewableMime(current.file.type)) {
				menu.push({
					text: pakkiI18n.ts.preview,
					icon: 'ti ti-photo-search',
					action: () => {
						const contents = itemsRef.current
							.filter((entry) => isPakkiPreviewableMime(entry.file.type))
							.map((entry) => {
								const mediaType = getPakkiMediaType({ type: entry.file.type });
								return {
									id: entry.id,
									type: (mediaType === 'unknown' ? 'image' : mediaType) as 'image' | 'video' | 'audio',
									url: entry.objectUrl,
									thumbnailUrl: entry.thumbnail,
									filename: getPakkiUploadName(entry),
									comment: entry.caption ?? null,
								};
							});
						const defaultIndex = Math.max(0, contents.findIndex((c) => c.id === current.id));
						pakkiOpenLightbox(contents, { defaultIndex });
					},
				});
			}

			menu.push({ type: 'divider' });
		}

		if (uploaderFeatures.imageEditing && isImageEditable && isEditable) {
			menu.push({
				type: 'parent',
				icon: 'ti ti-photo-edit',
				text: pakkiI18n.ts._uploader.editImage,
				children: [{
					icon: 'ti ti-crop',
					text: pakkiI18n.ts.cropImage,
					action: async () => {
						const edited = await currentCtx.editImageFile?.('crop', current);
						if (edited?.blob) {
							replaceEditedBlob(current, edited.blob);
						}
					},
				}, {
					icon: 'ti ti-sparkles',
					text: pakkiI18n.ts._imageEffector.title,
					action: async () => {
						const edited = await currentCtx.editImageFile?.('effects', current);
						if (edited?.blob) {
							replaceEditedBlob(current, edited.blob);
						}
					},
				}],
			});
		}

		if (
			uploaderFeatures.watermark
			&& currentCtx.currentUser?.policies?.watermarkAvailable
			&& isImageEditable
			&& isEditable
		) {
			const presets = currentCtx.watermarkPresets ?? [];
			menu.push({
				icon: 'ti ti-copyright',
				text: pakkiI18n.ts.watermark,
				caption: current.watermarkPreset != null
					? current.watermarkPreset.name
					: current.watermarkLayers != null
						? pakkiI18n.ts.custom
						: null,
				type: 'parent',
				children: [{
					type: 'button',
					icon: 'ti ti-pencil',
					text: pakkiI18n.ts.edit,
					action: async () => {
						const edited = await currentCtx.editImageFile?.('watermark', current);
						if (!edited) return;
						if (edited.blob) {
							replaceEditedBlob(current, edited.blob);
						}
						if (edited.watermarkLayers !== undefined || edited.watermarkPreset !== undefined) {
							setItemWatermark(current, edited.watermarkLayers ?? null, edited.watermarkPreset ?? null);
						}
					},
				}, {
					type: 'button',
					icon: 'ti ti-x',
					text: pakkiI18n.ts.remove,
					action: () => setItemWatermark(current, null, null),
				}, {
					type: 'divider',
				}, {
					type: 'label',
					text: pakkiI18n.ts.presets,
				}, ...presets.map((preset) => ({
					type: 'radioOption' as const,
					text: preset.name,
					active: current.watermarkPreset?.id === preset.id,
					action: () => setItemWatermark(current, preset.layers, preset),
				}))],
			});
		}

		if (uploaderFeatures.imageEditing && isImageEditable && isEditable) {
			const framePresets = currentCtx.imageFramePresets ?? [];
			menu.push({
				icon: 'ti ti-device-ipad-horizontal',
				text: pakkiI18n.ts.frame,
				type: 'parent',
				children: [{
					type: 'button',
					icon: 'ti ti-pencil',
					text: pakkiI18n.ts.edit,
					action: async () => {
						const edited = await currentCtx.editImageFile?.('frame', current);
						if (!edited) return;
						if (edited.blob) {
							replaceEditedBlob(current, edited.blob);
						}
						if (edited.imageFrameParams !== undefined) {
							setItemFrame(current, edited.imageFrameParams ?? null);
						}
					},
				}, ...(current.imageFrameParams != null ? [{
					type: 'button' as const,
					icon: 'ti ti-x',
					text: pakkiI18n.ts.remove,
					action: () => setItemFrame(current, null),
				}] : []), {
					type: 'divider' as const,
				}, {
					type: 'label' as const,
					text: pakkiI18n.ts.presets,
				}, ...framePresets.map((preset) => ({
					type: 'button' as const,
					text: preset.name,
					action: async () => {
						if (currentCtx.editImageFile) {
							const edited = await currentCtx.editImageFile('frame', {
								...current,
								imageFrameParams: preset.params,
							});
							if (edited) {
								setItemFrame(current, edited.imageFrameParams ?? preset.params);
							}
						} else {
							setItemFrame(current, preset.params);
						}
					},
				}))],
			});
		}

		if (isCompressible && isEditable) {
			const levelLabel = current.compressionLevel === 1
				? pakkiI18n.ts.low
				: current.compressionLevel === 2
					? pakkiI18n.ts.medium
					: current.compressionLevel === 3
						? pakkiI18n.ts.high
						: pakkiI18n.ts.none;
			menu.push({
				icon: 'ti ti-leaf',
				text: `${pakkiI18n.ts.compress}: ${levelLabel}`,
				type: 'parent',
				children: [{
					type: 'radioOption',
					text: pakkiI18n.ts.none,
					active: current.compressionLevel === 0,
					action: () => setItemCompressionLevel(current, 0),
				}, {
					type: 'divider',
				}, {
					type: 'radioOption',
					text: pakkiI18n.ts.low,
					active: current.compressionLevel === 1,
					action: () => setItemCompressionLevel(current, 1),
				}, {
					type: 'radioOption',
					text: pakkiI18n.ts.medium,
					active: current.compressionLevel === 2,
					action: () => setItemCompressionLevel(current, 2),
				}, {
					type: 'radioOption',
					text: pakkiI18n.ts.high,
					active: current.compressionLevel === 3,
					action: () => setItemCompressionLevel(current, 3),
				}],
			});
		}

		if (isEditable) {
			menu.push({
				type: 'divider',
			}, {
				icon: 'ti ti-upload',
				text: pakkiI18n.ts.upload,
				action: () => {
					void uploadOne(current);
				},
			}, {
				icon: 'ti ti-x',
				text: pakkiI18n.ts.remove,
				danger: true,
				action: () => {
					removeItem(current);
				},
			});
		} else if (current.preprocessing && current.abortPreprocess != null) {
			menu.push({
				type: 'divider',
			}, {
				icon: 'ti ti-player-stop',
				text: pakkiI18n.ts.abort,
				danger: true,
				action: () => {
					current.abortPreprocess?.();
				},
			});
		} else if (current.uploading) {
			menu.push({
				type: 'divider',
			}, {
				icon: 'ti ti-cloud-pause',
				text: pakkiI18n.ts.abort,
				danger: true,
				action: () => {
					current.abort?.();
				},
			});
		}

		return menu;
	}, [
		removeItem,
		renameItem,
		replaceEditedBlob,
		setItemCaption,
		setItemCompressionLevel,
		setItemFrame,
		setItemSensitive,
		setItemWatermark,
		uploadOne,
		uploaderFeatures.imageEditing,
		uploaderFeatures.watermark,
	]);

	const hasUnuploadedFiles = useMemo(() => items.some((item) => item.uploaded == null), [items]);
	const hasUploadingFiles = useMemo(() => items.some((item) => item.uploading), [items]);
	const hasUploadFailedFiles = useMemo(() => items.some((item) => item.uploadFailed), [items]);
	const allUploaded = useMemo(() => items.length > 0 && items.every((item) => item.uploaded != null), [items]);
	const allItemsUploaded = useMemo(() => items.every((item) => item.uploaded != null), [items]);
	const readyForUpload = useMemo(
		() => items.length > 0 && hasUnuploadedFiles && !items.some((item) => item.uploading || item.preprocessing),
		[hasUnuploadedFiles, items],
	);

	const getItems = useCallback(() => itemsRef.current, []);

	return {
		items,
		hasUnuploadedFiles,
		hasUploadingFiles,
		hasUploadFailedFiles,
		allUploaded,
		uploading: hasUploadingFiles,
		readyForUpload,
		allItemsUploaded,
		addFiles,
		removeItem,
		renameItem,
		setItemSensitive,
		setItemCaption,
		setItemCompressionLevel,
		setItemWatermark,
		setItemFrame,
		upload,
		uploadOne,
		abortAll,
		dispose,
		reset,
		getItems,
		getMenu,
	};
}
