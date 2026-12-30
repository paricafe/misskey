/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
import { EventEmitter } from 'eventemitter3';
import { computed, markRaw, onUnmounted, ref, triggerRef } from 'vue';
import type { MenuItem } from '@/types/menu.js';
import type { WatermarkLayers, WatermarkPreset } from '@/utility/watermark/WatermarkRenderer.js';
import type { ImageFrameParams, ImageFramePreset } from '@/utility/image-frame-renderer/ImageFrameRenderer.js';
import type { Content } from '@/components/MkLightbox.item.vue';
import { genId } from '@/utility/id.js';
import { i18n } from '@/i18n.js';
import { prefer } from '@/preferences.js';
import {
	getMediaPreprocessConcurrency,
	hasImagePrivacyMetadata,
	isImageBlobAnimated,
	isWebpEncodeSupported,
	readImageFrameExif,
	resizeAndCompressImageBlob,
	resizeAndCompressImageSource,
} from '@@/js/image-upload-preprocess.js';
import { uploadFile, UploadAbortedError } from '@/utility/drive.js';
import * as os from '@/os.js';
import { isPreviewable, getType } from '@/utility/lightbox.js';
import { ensureSignin } from '@/i.js';

export type UploaderFeatures = {
	imageEditing?: boolean;
	watermark?: boolean;
};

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

const IMAGE_PREPROCESS_NEEDED_TYPES = [
	...IMAGE_EDITING_SUPPORTED_TYPES,
];

const VIDEO_PREPROCESS_NEEDED_TYPES = [
	...VIDEO_COMPRESSION_SUPPORTED_TYPES,
];

const mimeTypeMap = {
	'image/webp': 'webp',
	'image/jpeg': 'jpg',
	'image/png': 'png',
} as const;

export type UploaderItem = {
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
	watermarkPreset: WatermarkPreset | null;
	watermarkLayers: WatermarkLayers | null;
	imageFrameParams: ImageFrameParams | null;
	isSensitive?: boolean;
	caption?: string | null;
	abort?: (() => void) | null;
	abortPreprocess?: (() => void) | null;
};

export function getUploadName(item: UploaderItem): string {
	return item.name + (item.name.endsWith(item.suffix) ? '' : item.suffix);
}

function getCompressionSettings(level: 0 | 1 | 2 | 3) {
	if (level === 1) {
		return {
			maxWidth: 2000,
			maxHeight: 2000,
		};
	} else if (level === 2) {
		return {
			maxWidth: 2000 * 0.75,
			maxHeight: 2000 * 0.75,
		};
	} else if (level === 3) {
		return {
			maxWidth: 2000 * 0.75 * 0.75,
			maxHeight: 2000 * 0.75 * 0.75,
		};
	} else {
		return null;
	}
}

export function useUploader(options: {
	folderId?: string | null;
	multiple?: boolean;
	features?: UploaderFeatures;
} = {}) {
	const $i = ensureSignin();
	const maxPreprocessConcurrency = getMediaPreprocessConcurrency();
	let activePreprocessCount = 0;
	const preprocessWaiters: Array<{ resolve: () => void; reject: (err: unknown) => void; cleanup: () => void }> = [];

	function acquirePreprocessSlot(signal: AbortSignal): Promise<void> {
		if (signal.aborted) {
			return Promise.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
		}
		if (activePreprocessCount < maxPreprocessConcurrency) {
			activePreprocessCount++;
			return Promise.resolve();
		}
		return new Promise((resolve, reject) => {
			const onAbort = () => {
				const idx = preprocessWaiters.indexOf(waiter);
				if (idx !== -1) preprocessWaiters.splice(idx, 1);
				cleanup();
				reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
			};
			const cleanup = () => {
				signal.removeEventListener('abort', onAbort);
			};
			const waiter = { resolve, reject, cleanup };
			signal.addEventListener('abort', onAbort, { once: true });
			preprocessWaiters.push(waiter);
		});
	}

	function releasePreprocessSlot(): void {
		activePreprocessCount = Math.max(0, activePreprocessCount - 1);
		while (activePreprocessCount < maxPreprocessConcurrency && preprocessWaiters.length > 0) {
			const next = preprocessWaiters.shift()!;
			next.cleanup();
			activePreprocessCount++;
			next.resolve();
		}
	}

	const events = new EventEmitter<{
		'itemUploaded': (ctx: { item: UploaderItem; }) => void;
	}>();

	const uploaderFeatures = computed<Required<UploaderFeatures>>(() => {
		return {
			imageEditing: options.features?.imageEditing ?? true,
			watermark: options.features?.watermark ?? true,
		};
	});

	const items = ref<UploaderItem[]>([]);

	function isSensitiveForced(): boolean {
		return $i.alwaysMarkNsfw === true || $i.policies.alwaysMarkNsfw === true;
	}

	function initializeFile(file: File) {
		const id = genId();
		const filename = file.name ?? 'untitled';
		const extension = filename.split('.').length > 1 ? '.' + filename.split('.').pop() : '';
		const watermarkPreset = uploaderFeatures.value.watermark && $i.policies.watermarkAvailable ? (prefer.s.watermarkPresets.find(p => p.id === prefer.s.defaultWatermarkPresetId) ?? null) : null;
		const objectUrl = window.URL.createObjectURL(file);
		items.value.push({
			id,
			name: prefer.s.keepOriginalFilename ? filename : id + extension,
			suffix: '',
			progress: null,
			thumbnail: THUMBNAIL_SUPPORTED_TYPES.includes(file.type) ? objectUrl : null,
			preprocessing: false,
			preprocessProgress: null,
			uploading: false,
			aborted: false,
			uploaded: null,
			uploadFailed: false,
			compressionLevel: IMAGE_EDITING_SUPPORTED_TYPES.includes(file.type) ? prefer.s.defaultImageCompressionLevel : VIDEO_COMPRESSION_SUPPORTED_TYPES.includes(file.type) ? prefer.s.defaultVideoCompressionLevel : 0,
			watermarkPreset,
			watermarkLayers: watermarkPreset?.layers ?? null,
			imageFrameParams: null,
			isSensitive: isSensitiveForced(),
			file: markRaw(file),
			objectUrl,
		});
		const reactiveItem = items.value.at(-1)!;
		preprocess(reactiveItem).then(() => {
			triggerRef(items);
		});
	}

	function addFiles(newFiles: File[]) {
		for (const file of newFiles) {
			initializeFile(file);
		}
	}

	function revokeItemObjectUrls(item: UploaderItem) {
		if (item.thumbnail != null) URL.revokeObjectURL(item.thumbnail);
		URL.revokeObjectURL(item.objectUrl);
	}

	function createItemObjectUrl(item: UploaderItem, file: Blob | File): string {
		revokeItemObjectUrls(item);
		return window.URL.createObjectURL(file);
	}

	function updateItemObjectUrls(item: UploaderItem, file: Blob | File) {
		const newObjectUrl = createItemObjectUrl(item, file);
		item.objectUrl = newObjectUrl;
		item.thumbnail = THUMBNAIL_SUPPORTED_TYPES.includes(file.type) ? newObjectUrl : null;
	}

	function removeItem(item: UploaderItem) {
		const index = items.value.indexOf(item);
		if (index === -1) return;
		item.abortPreprocess?.();
		revokeItemObjectUrls(item);
		items.value.splice(index, 1);
	}

	function getMenu(item: UploaderItem): MenuItem[] {
		const menu: MenuItem[] = [];

		if (
			!item.preprocessing &&
			!item.uploading &&
			!item.uploaded
		) {
			menu.push({
				icon: 'ti ti-forms',
				text: i18n.ts.rename,
				action: async () => {
					const { result, canceled } = await os.inputText({
						type: 'text',
						title: i18n.ts.rename,
						placeholder: item.name,
						default: item.name,
					});
					if (canceled) return;
					if (result.trim() === '') return;

					item.name = result;
				},
			}, {
				type: 'switch',
				text: i18n.ts.sensitive,
				icon: 'ti ti-eye-exclamation',
				disabled: isSensitiveForced(),
				ref: computed({
					get: () => isSensitiveForced() || (item.isSensitive ?? false),
					set: (value) => {
						if (isSensitiveForced()) return;
						item.isSensitive = value;
					},
				}),
			}, {
				text: i18n.ts.describeFile,
				icon: 'ti ti-text-caption',
				action: async () => {
					const { dispose } = await os.popupAsyncWithDialog(import('@/components/MkFileCaptionEditWindow.vue').then(x => x.default), {
						default: item.caption ?? null,
					}, {
						done: caption => {
							if (caption != null) {
								item.caption = caption.trim().length === 0 ? null : caption;
							}
						},
						closed: () => dispose(),
					});
				},
			});

			if (isPreviewable(item.file.type)) {
				menu.push({
					text: i18n.ts.preview,
					icon: 'ti ti-photo-search',
					action: async () => {
						const contents = items.value
							.filter(item => isPreviewable(item.file.type))
							.map<Content>(item => ({
								id: item.id,
								type: getType(item.file.type),
								url: item.objectUrl,
								thumbnail: item.thumbnail,
								filename: getUploadName(item),
								caption: item.caption ?? null,
							}));

						const { dispose } = await os.popupAsyncWithDialog(import('@/components/MkLightbox.vue').then(x => x.default), {
							defaultIndex: contents.findIndex(x => x.id === item.id),
							contents,
						}, {
							closed: () => dispose(),
						});
					},
				});
			}

			menu.push({
				type: 'divider',
			});
		}

		if (
			uploaderFeatures.value.imageEditing &&
			IMAGE_EDITING_SUPPORTED_TYPES.includes(item.file.type) &&
			!item.preprocessing &&
			!item.uploading &&
			!item.uploaded
		) {
			menu.push({
				type: 'parent',
				icon: 'ti ti-photo-edit',
				text: i18n.ts._uploader.editImage,
				children: [{
					icon: 'ti ti-crop',
					text: i18n.ts.cropImage,
					action: async () => {
						const cropped = await os.cropImageFile(item.file, { aspectRatio: null });
						if (!items.value.includes(item)) return;
						const newObjectUrl = createItemObjectUrl(item, cropped);
						items.value.splice(items.value.indexOf(item), 1, {
							...item,
							file: markRaw(cropped),
							preprocessedFile: null,
							compressedSize: null,
							suffix: '',
							thumbnail: THUMBNAIL_SUPPORTED_TYPES.includes(cropped.type) ? newObjectUrl : null,
							objectUrl: newObjectUrl,
						});
						const reactiveItem = items.value.find(x => x.id === item.id)!;
						preprocess(reactiveItem).then(() => {
							triggerRef(items);
						});
					},
				},

 {
					icon: 'ti ti-sparkles',
					text: i18n.ts._imageEffector.title,
					action: async () => {
						const { dispose } = await os.popupAsyncWithDialog(import('@/components/MkImageEffectorDialog.vue').then(x => x.default), {
							image: item.file,
						}, {
							ok: (file) => {
								if (!items.value.includes(item)) return;
								const newObjectUrl = createItemObjectUrl(item, file);
								items.value.splice(items.value.indexOf(item), 1, {
									...item,
									file: markRaw(file),
									preprocessedFile: null,
									compressedSize: null,
									suffix: '',
									thumbnail: THUMBNAIL_SUPPORTED_TYPES.includes(file.type) ? newObjectUrl : null,
									objectUrl: newObjectUrl,
								});
								const reactiveItem = items.value.find(x => x.id === item.id)!;
								preprocess(reactiveItem).then(() => {
									triggerRef(items);
								});
							},
							closed: () => dispose(),
						});
					},
				}],
			});
		}

		if (
			uploaderFeatures.value.watermark &&
			$i.policies.watermarkAvailable &&
			IMAGE_EDITING_SUPPORTED_TYPES.includes(item.file.type) &&
			!item.preprocessing &&
			!item.uploading &&
			!item.uploaded
		) {
			function change(layers: WatermarkLayers | null, preset?: WatermarkPreset | null) {
				item.watermarkPreset = preset ?? null;
				item.watermarkLayers = layers;
				preprocess(item).then(() => {
					triggerRef(items);
				});
			}

			menu.push({
				icon: 'ti ti-copyright',
				text: i18n.ts.watermark,
				caption: computed(() => item.watermarkPreset != null ? item.watermarkPreset.name : item.watermarkLayers != null ? i18n.ts.custom : null),
				type: 'parent',
				children: [{
					type: 'button' as const,
					icon: 'ti ti-pencil',
					text: i18n.ts.edit,
					action: async () => {
						const { dispose } = await os.popupAsyncWithDialog(import('@/components/MkWatermarkEditorDialog.vue').then(x => x.default), {
							layers: item.watermarkLayers,
							image: item.file,
						}, {
							ok: (layers) => {
								change(layers);
							},
							closed: () => dispose(),
						});
					},
				}, {
					type: 'button' as const,
					icon: 'ti ti-x',
					text: i18n.ts.remove,
					action: () => change(null),
				}, {
					type: 'divider',
				}, {
					type: 'label',
					text: i18n.ts.presets,
				}, ...prefer.s.watermarkPresets.map(preset => ({
					type: 'radioOption' as const,
					text: preset.name,
					active: computed(() => item.watermarkPreset?.id === preset.id),
					action: () => change(preset.layers, preset),
				}))],
			});
		}

		if (
			uploaderFeatures.value.imageEditing &&
			IMAGE_EDITING_SUPPORTED_TYPES.includes(item.file.type) &&
			!item.preprocessing &&
			!item.uploading &&
			!item.uploaded
		) {
			function change(params: ImageFrameParams | null) {
				item.imageFrameParams = params;
				preprocess(item).then(() => {
					triggerRef(items);
				});
			}

			menu.push({
				icon: 'ti ti-device-ipad-horizontal',
				text: i18n.ts.frame,
				type: 'parent' as const,
				children: [{
					type: 'button' as const,
					icon: 'ti ti-pencil',
					text: i18n.ts.edit,
					action: async () => {
						const { dispose } = await os.popupAsyncWithDialog(import('@/components/MkImageFrameEditorDialog.vue').then(x => x.default), {
							params: item.imageFrameParams,
							image: item.file,
							imageCaption: item.caption ?? null,
							imageFilename: item.name,
						}, {
							ok: (params) => {
								change(params);
							},
							closed: () => dispose(),
						});
					},
				}, ...(item.imageFrameParams != null ? [{
					type: 'button' as const,
					icon: 'ti ti-x',
					text: i18n.ts.remove,
					action: () => change(null),
				}] : []), {
					type: 'divider' as const,
				}, {
					type: 'label' as const,
					text: i18n.ts.presets,
				}, ...prefer.s.imageFramePresets.map(preset => ({
					type: 'button' as const,
					text: preset.name,
					action: async () => {
						const { dispose } = await os.popupAsyncWithDialog(import('@/components/MkImageFrameEditorDialog.vue').then(x => x.default), {
							params: preset.params,
							image: item.file,
							imageCaption: item.caption ?? null,
							imageFilename: item.name,
						}, {
							ok: (params) => {
								change(params);
							},
							closed: () => dispose(),
						});
					},
				}))],
			});
		}

		if (
			(IMAGE_EDITING_SUPPORTED_TYPES.includes(item.file.type) || VIDEO_COMPRESSION_SUPPORTED_TYPES.includes(item.file.type)) &&
			!item.preprocessing &&
			!item.uploading &&
			!item.uploaded
		) {
			function changeCompressionLevel(level: 0 | 1 | 2 | 3) {
				item.compressionLevel = level;
				preprocess(item).then(() => {
					triggerRef(items);
				});
			}

			menu.push({
				icon: 'ti ti-leaf',
				text: computed(() => {
					let text = i18n.ts.compress;

					if (item.compressionLevel === 0 || item.compressionLevel == null) {
						text += `: ${i18n.ts.none}`;
					} else if (item.compressionLevel === 1) {
						text += `: ${i18n.ts.low}`;
					} else if (item.compressionLevel === 2) {
						text += `: ${i18n.ts.medium}`;
					} else if (item.compressionLevel === 3) {
						text += `: ${i18n.ts.high}`;
					}

					return text;
				}),
				type: 'parent',
				children: [{
					type: 'radioOption',
					text: i18n.ts.none,
					active: computed(() => item.compressionLevel === 0 || item.compressionLevel == null),
					action: () => changeCompressionLevel(0),
				}, {
					type: 'divider',
				}, {
					type: 'radioOption',
					text: `${i18n.ts.low} (${i18n.ts._compression._quality.high}; ${i18n.ts._compression._size.large})`,
					active: computed(() => item.compressionLevel === 1),
					action: () => changeCompressionLevel(1),
				}, {
					type: 'radioOption',
					text: `${i18n.ts.medium} (${i18n.ts._compression._quality.medium}; ${i18n.ts._compression._size.medium})`,
					active: computed(() => item.compressionLevel === 2),
					action: () => changeCompressionLevel(2),
				}, {
					type: 'radioOption',
					text: `${i18n.ts.high} (${i18n.ts._compression._quality.low}; ${i18n.ts._compression._size.small})`,
					active: computed(() => item.compressionLevel === 3),
					action: () => changeCompressionLevel(3),
				}],
			});
		}

		if (!item.preprocessing && !item.uploading && !item.uploaded) {
			menu.push({
				type: 'divider',
			}, {
				icon: 'ti ti-upload',
				text: i18n.ts.upload,
				action: () => {
					uploadOne(item);
				},
			}, {
				icon: 'ti ti-x',
				text: i18n.ts.remove,
				danger: true,
				action: () => {
					removeItem(item);
				},
			});
		} else if (item.preprocessing && item.abortPreprocess != null) {
			menu.push({
				type: 'divider',
			}, {
				icon: 'ti ti-player-stop',
				text: i18n.ts.abort,
				danger: true,
				action: () => {
					if (item.abortPreprocess != null) {
						item.abortPreprocess();
					}
				},
			});
		} else if (item.uploading) {
			menu.push({
				type: 'divider',
			}, {
				icon: 'ti ti-cloud-pause',
				text: i18n.ts.abort,
				danger: true,
				action: () => {
					if (item.abort != null) {
						item.abort();
					}
				},
			});
		}

		return menu;
	}

	async function uploadOne(item: UploaderItem): Promise<void> {
		item.uploadFailed = false;
		item.uploading = true;

		const { filePromise, abort } = uploadFile(item.preprocessedFile ?? item.file, {
			name: getUploadName(item),
			folderId: options.folderId === undefined ? prefer.s.uploadFolder : options.folderId,
			isSensitive: isSensitiveForced() || (item.isSensitive ?? false),
			caption: item.caption ?? null,
			onProgress: (progress) => {
				if (item.progress == null) {
					item.progress = { max: progress.total, value: progress.loaded };
				} else {
					item.progress.value = progress.loaded;
					item.progress.max = progress.total;
				}
			},
		});

		item.abort = () => {
			item.abort = null;
			abort();
			item.uploading = false;
			item.uploadFailed = true;
		};

		await filePromise.then((file) => {
			item.uploaded = file;
			item.abort = null;
			events.emit('itemUploaded', { item });
		}).catch(err => {
			item.uploadFailed = true;
			item.progress = null;
			if (!(err instanceof UploadAbortedError)) {
				throw err;
			}
		}).finally(() => {
			item.uploading = false;
		});
	}

	async function upload() {
		items.value = items.value.map(item => ({
			...item,
			aborted: false,
			uploadFailed: false,
			uploading: false,
		}));

		for (const item of items.value.filter(item => item.uploaded == null)) {
			if (item.aborted) {
				continue;
			}

			await uploadOne(item);
		}
	}

	function abortAll() {
		for (const item of items.value) {
			if (item.uploaded != null) {
				continue;
			}

			if (item.abortPreprocess != null) {
				item.abortPreprocess();
			}

			if (item.abort != null) {
				item.abort();
			}
			item.aborted = true;
			item.uploadFailed = true;
		}
	}

	async function preprocess(item: UploaderItem): Promise<void> {
		if (!items.value.includes(item)) return;
		item.abortPreprocess?.();

		const controller = new AbortController();
		const { signal } = controller;
		const abort = () => {
			controller.abort();
			if (item.abortPreprocess === abort) {
				item.abortPreprocess = null;
				item.preprocessing = false;
				item.preprocessProgress = null;
			}
		};
		item.abortPreprocess = abort;
		item.preprocessing = true;
		item.preprocessProgress = null;

		const processingItem = { ...item };
		let acquired = false;
		try {
			await acquirePreprocessSlot(signal);
			acquired = true;
			if (signal.aborted || !items.value.includes(item)) return;
			if (IMAGE_PREPROCESS_NEEDED_TYPES.includes(processingItem.file.type)) {
				await preprocessForImage(processingItem, signal);
			} else if (VIDEO_PREPROCESS_NEEDED_TYPES.includes(processingItem.file.type)) {
				await preprocessForVideo(processingItem, signal, progress => {
					if (!signal.aborted) item.preprocessProgress = progress;
				});
			}

			if (signal.aborted || !items.value.includes(item)) return;
			if (processingItem.preprocessedFile != null) {
				updateItemObjectUrls(item, processingItem.preprocessedFile);
				item.preprocessedFile = markRaw(processingItem.preprocessedFile);
				item.compressedSize = processingItem.compressedSize;
				item.suffix = processingItem.suffix;
			}
		} catch (err) {
			if (!signal.aborted) console.error('Failed to preprocess file', err);
		} finally {
			if (acquired) releasePreprocessSlot();
			if (item.abortPreprocess === abort) {
				item.abortPreprocess = null;
				item.preprocessing = false;
				item.preprocessProgress = null;
			}
		}
	}

	function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
		return new Promise((resolve, reject) => {
			canvas.toBlob(blob => {
				if (blob == null) {
					reject(new Error('Failed to convert canvas to blob'));
				} else {
					resolve(blob);
				}
			}, 'image/png');
		});
	}

	async function preprocessForImage(item: UploaderItem, signal: AbortSignal): Promise<void> {
		signal.throwIfAborted();
		let preprocessedFile: Blob | File = item.file;
		let compressedDirectly = false;

		const compressionSettings = getCompressionSettings(item.compressionLevel);
		const canCompress = item.compressionLevel !== 0 && compressionSettings != null && IMAGE_EDITING_SUPPORTED_TYPES.includes(preprocessedFile.type);
		const needsWatermark = item.watermarkLayers != null && IMAGE_EDITING_SUPPORTED_TYPES.includes(preprocessedFile.type) && $i.policies.watermarkAvailable;
		const needsImageFrame = item.imageFrameParams != null && IMAGE_EDITING_SUPPORTED_TYPES.includes(preprocessedFile.type);

		const compressOverlayCanvas = async (canvas: HTMLCanvasElement): Promise<Blob> => {
			const webpSupported = isWebpEncodeSupported();
			const mimeType: 'image/webp' | 'image/jpeg' = webpSupported ? 'image/webp' : 'image/jpeg';
			return await resizeAndCompressImageSource(canvas, {
				mimeType,
				maxWidth: compressionSettings!.maxWidth,
				maxHeight: compressionSettings!.maxHeight,
				quality: webpSupported ? 0.85 : 0.8,
				signal,
			});
		};

		if (needsWatermark && item.watermarkLayers != null) {
			const canvas = window.document.createElement('canvas');
			try {
				const watermarkBitmap = await window.createImageBitmap(preprocessedFile);
				try {
					signal.throwIfAborted();
					const WatermarkRenderer = await import('@/utility/watermark/WatermarkRenderer.js').then(x => x.WatermarkRenderer);
					signal.throwIfAborted();
					canvas.width = watermarkBitmap.width;
					canvas.height = watermarkBitmap.height;
					const renderer = new WatermarkRenderer({
						canvas: canvas,
						renderWidth: watermarkBitmap.width,
						renderHeight: watermarkBitmap.height,
						image: watermarkBitmap,
					});

					try {
						await renderer.render(item.watermarkLayers);
						signal.throwIfAborted();
						if (canCompress && !needsImageFrame) {
							preprocessedFile = await compressOverlayCanvas(canvas);
							compressedDirectly = true;
						} else {
							preprocessedFile = await canvasToBlob(canvas);
						}
					} finally {
						renderer.destroy();
					}
				} finally {
					watermarkBitmap.close();
				}
			} finally {
				canvas.width = 0;
				canvas.height = 0;
			}
		}

		signal.throwIfAborted();
		if (needsImageFrame && item.imageFrameParams != null) {
			const canvas = window.document.createElement('canvas');
			try {
				const exif = (await readImageFrameExif(item.file)) ?? {};
				signal.throwIfAborted();
				const ImageFrameRenderer = await import('@/utility/image-frame-renderer/ImageFrameRenderer.js').then(x => x.ImageFrameRenderer);
				signal.throwIfAborted();
				const frameBitmap = await window.createImageBitmap(preprocessedFile);
				try {
					signal.throwIfAborted();
					canvas.width = frameBitmap.width;
					canvas.height = frameBitmap.height;
					const frameRenderer = new ImageFrameRenderer({
						canvas: canvas,
						image: frameBitmap,
						exif,
						caption: item.caption ?? null,
						filename: item.name,
					});

					try {
						await frameRenderer.render(item.imageFrameParams);
						signal.throwIfAborted();
						if (canCompress) {
							preprocessedFile = await compressOverlayCanvas(canvas);
							compressedDirectly = true;
						} else {
							preprocessedFile = await canvasToBlob(canvas);
						}
					} finally {
						frameRenderer.destroy();
					}
				} finally {
					frameBitmap.close();
				}
			} finally {
				canvas.width = 0;
				canvas.height = 0;
			}
		}

		signal.throwIfAborted();
		item.compressedSize = null;
		item.suffix = '';

		if (compressedDirectly) {
			const outputMime: 'image/webp' | 'image/jpeg' = preprocessedFile.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
			item.compressedSize = preprocessedFile.size < item.file.size ? preprocessedFile.size : null;
			item.suffix = '.' + mimeTypeMap[outputMime];
			item.preprocessedFile = preprocessedFile;
			return;
		}

		const needsCompress = canCompress && !(await isImageBlobAnimated(preprocessedFile));
		signal.throwIfAborted();

		if (needsCompress && compressionSettings != null) {
			const webpSupported = isWebpEncodeSupported();
			const mimeType: 'image/webp' | 'image/jpeg' = webpSupported ? 'image/webp' : 'image/jpeg';

			try {
				const result = await resizeAndCompressImageBlob(preprocessedFile, {
					mimeType,
					maxWidth: compressionSettings.maxWidth,
					maxHeight: compressionSettings.maxHeight,
					quality: webpSupported ? 0.85 : 0.8,
					signal,
				});
				const effectiveWebpSupported = webpSupported && result.type === 'image/webp';
				const keepResult = result.size < preprocessedFile.size
					|| (!effectiveWebpSupported && preprocessedFile.type === 'image/webp')
					|| await hasImagePrivacyMetadata(preprocessedFile);
				signal.throwIfAborted();
				if (keepResult) {
					const outputMime: 'image/webp' | 'image/jpeg' = result.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
					item.compressedSize = result.size < preprocessedFile.size && result.size < item.file.size ? result.size : null;
					preprocessedFile = result;
					item.suffix = '.' + mimeTypeMap[outputMime];
				}
			} catch (err) {
				if (signal.aborted) throw err;
				console.error('Failed to resize image', err);
			}
		}

		item.preprocessedFile = preprocessedFile;
	}

	async function preprocessForVideo(item: UploaderItem, signal: AbortSignal, onProgress: (progress: number) => void): Promise<void> {
		let preprocessedFile: Blob | File = item.file;

		const needsCompress = item.compressionLevel !== 0 && VIDEO_COMPRESSION_SUPPORTED_TYPES.includes(preprocessedFile.type);

		if (needsCompress) {
			const mediabunny = await import('mediabunny');
			signal.throwIfAborted();
			const source = new mediabunny.BlobSource(preprocessedFile);
			const input = new mediabunny.Input({
				source,
				formats: mediabunny.ALL_FORMATS,
			});

			try {
				const output = new mediabunny.Output({
					target: new mediabunny.BufferTarget(),
					format: new mediabunny.Mp4OutputFormat(),
				});

				const currentConversion = await mediabunny.Conversion.init({
					input,
					output,
					video: {
						bitrate: item.compressionLevel === 1 ? mediabunny.QUALITY_VERY_HIGH : item.compressionLevel === 2 ? mediabunny.QUALITY_MEDIUM : mediabunny.QUALITY_VERY_LOW,
					},
					audio: {
						discard: false,
					},
				});

				const cancellation: { promise: Promise<void> | null } = { promise: null };
				const cancel = () => {
					cancellation.promise ??= currentConversion.cancel();
					void cancellation.promise.catch(() => {});
				};
				signal.addEventListener('abort', cancel, { once: true });
				try {
					if (signal.aborted) cancel();
					signal.throwIfAborted();
					currentConversion.onProgress = onProgress;
					await currentConversion.execute();
					signal.throwIfAborted();

					preprocessedFile = new Blob([output.target.buffer!], { type: output.format.mimeType });
					item.compressedSize = output.target.buffer!.byteLength;
					item.suffix = '.mp4';
				} finally {
					signal.removeEventListener('abort', cancel);
					await cancellation.promise?.catch(() => {});
				}
			} finally {
				input.dispose();
			}
		} else {
			item.compressedSize = null;
			item.suffix = '';
		}

		item.preprocessedFile = preprocessedFile;
	}

	function reset() {
		for (const item of items.value) {
			revokeItemObjectUrls(item);
		}

		abortAll();
		items.value = [];
	}

	function dispose() {
		reset();
	}

	onUnmounted(() => {
		dispose();
	});

	return {
		items,
		addFiles,
		removeItem,
		abortAll,
		reset,
		dispose,
		upload,
		getMenu,
		uploading: computed(() => items.value.some(item => item.uploading)),
		readyForUpload: computed(() => items.value.length > 0 && items.value.some(item => item.uploaded == null) && !items.value.some(item => item.uploading || item.preprocessing)),
		allItemsUploaded: computed(() => items.value.every(item => item.uploaded != null)),
		events,
	};
}
