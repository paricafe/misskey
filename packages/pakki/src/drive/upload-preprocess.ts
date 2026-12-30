/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	getImageCompressionSettings,
	getMediaPreprocessConcurrency,
	hasImagePrivacyMetadata,
	isImageBlobAnimated,
	isWebpEncodeSupported,
	readImageFrameExif,
	resetWebpEncodeSupportForTest,
	resizeAndCompressImageBlob,
	resizeAndCompressImageSource,
} from '@@/js/image-upload-preprocess.js';
import type { ImageCompressionBounds } from '@@/js/image-upload-preprocess.js';
import { retryDynamicImport } from '@@/js/network.js';
import type { PakkiUploadItem, PakkiWatermarkPresetLike } from './drive-types.js';
import type {
	PakkiImageFrameParams,
	PakkiMediaRenderContext,
	PakkiWatermarkLayers,
} from '../overlays/pakki-media-renderers.js';

const IMAGE_PREPROCESS_TYPES: Record<string, true> = {
	'image/jpeg': true,
	'image/png': true,
	'image/webp': true,
};

const VIDEO_PREPROCESS_TYPES: Record<string, true> = {
	'video/mp4': true,
	'video/quicktime': true,
	'video/x-matroska': true,
};

const MIME_EXTENSION_MAP: Record<'image/webp' | 'image/jpeg' | 'image/png', string> = {
	'image/webp': 'webp',
	'image/jpeg': 'jpg',
	'image/png': 'png',
};

export type PakkiImageCompressionBounds = ImageCompressionBounds;

export {
	getImageCompressionSettings as getPakkiImageCompressionSettings,
	getMediaPreprocessConcurrency as getDefaultPakkiPreprocessConcurrency,
	hasImagePrivacyMetadata as hasPakkiImagePrivacyMetadata,
	isImageBlobAnimated as isPakkiImageBlobAnimated,
	isWebpEncodeSupported as isPakkiWebpEncodeSupported,
	readImageFrameExif as readPakkiImageFrameExif,
	resetWebpEncodeSupportForTest as resetPakkiWebpEncodeSupportForTest,
	resizeAndCompressImageBlob as resizeAndCompressPakkiImageBlob,
	resizeAndCompressImageSource as resizeAndCompressPakkiImageSource,
};

export type PakkiPreprocessFileResult = {
	blob: Blob;
	suffix?: string;
};

export type PakkiPreprocessUploadOptions = {
	watermarkAvailable?: boolean;
	renderContext?: PakkiMediaRenderContext;
};

export type PakkiDirectUploadPrepareOptions = {
	idSeed?: string;
	keepOriginalFilename?: boolean;
	defaultImageCompressionLevel?: 0 | 1 | 2 | 3;
	defaultVideoCompressionLevel?: 0 | 1 | 2 | 3;
	watermarkPresets?: readonly PakkiWatermarkPresetLike[];
	defaultWatermarkPresetId?: string | null;
	watermarkAvailable?: boolean;
	applyDefaultWatermark?: boolean;
	alwaysMarkNsfw?: boolean;
	renderContext?: PakkiMediaRenderContext;
	signal?: AbortSignal;
};

export type PakkiPreparedDirectUpload = {
	blob: Blob | File;
	name: string;
	isSensitive: boolean;
	compressedSize: number | null;
};

export function isPakkiImagePreprocessType(mime: string): boolean {
	return Object.hasOwn(IMAGE_PREPROCESS_TYPES, mime);
}

export function isPakkiVideoPreprocessType(mime: string): boolean {
	return Object.hasOwn(VIDEO_PREPROCESS_TYPES, mime);
}

export function canPakkiRuntimePreprocessMedia(mime: string): boolean {
	if (Object.hasOwn(IMAGE_PREPROCESS_TYPES, mime)) {
		return typeof globalThis.createImageBitmap === 'function' && typeof window !== 'undefined' && typeof window.document !== 'undefined';
	}
	if (Object.hasOwn(VIDEO_PREPROCESS_TYPES, mime)) {
		return typeof globalThis.VideoDecoder === 'function' && typeof globalThis.VideoEncoder === 'function';
	}
	return false;
}

function canvasToBlob(
	canvas: HTMLCanvasElement,
	mimeType: string,
	quality?: number,
): Promise<Blob> {
	return new Promise((resolve, reject) => {
		canvas.toBlob((blob) => {
			if (blob == null) {
				reject(new Error('Failed to convert canvas to blob'));
			} else {
				resolve(blob);
			}
		}, mimeType, quality);
	});
}

function releaseCanvas(canvas: HTMLCanvasElement): void {
	canvas.width = 0;
	canvas.height = 0;
}

export function createPakkiPreprocessConcurrencyLimiter(
	getMaxConcurrency: () => number = getMediaPreprocessConcurrency,
) {
	let activeCount = 0;
	const waiters: Array<{ resolve: () => void; reject: (err: unknown) => void; cleanup: () => void }> = [];

	const release = (): void => {
		activeCount = Math.max(0, activeCount - 1);
		const max = Math.max(1, getMaxConcurrency());
		while (activeCount < max && waiters.length > 0) {
			const next = waiters.shift()!;
			next.cleanup();
			activeCount += 1;
			next.resolve();
		}
	};

	const acquire = (signal: AbortSignal): Promise<void> => {
		if (signal.aborted) {
			return Promise.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
		}
		const max = Math.max(1, getMaxConcurrency());
		if (activeCount < max) {
			activeCount += 1;
			return Promise.resolve();
		}
		return new Promise((resolve, reject) => {
			const onAbort = () => {
				const idx = waiters.indexOf(waiter);
				if (idx !== -1) waiters.splice(idx, 1);
				cleanup();
				reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
			};
			const cleanup = () => {
				signal.removeEventListener('abort', onAbort);
			};
			const waiter = { resolve, reject, cleanup };
			signal.addEventListener('abort', onAbort, { once: true });
			waiters.push(waiter);
		});
	};

	return {
		async run<T>(signal: AbortSignal, task: () => Promise<T>): Promise<T> {
			await acquire(signal);
			try {
				signal.throwIfAborted();
				return await task();
			} finally {
				release();
			}
		},
		getActiveCount: () => activeCount,
		getPendingCount: () => waiters.length,
	};
}

const defaultPakkiPreprocessLimiter = createPakkiPreprocessConcurrencyLimiter();

async function preprocessImageItem(
	item: PakkiUploadItem,
	signal: AbortSignal,
	options: PakkiPreprocessUploadOptions,
): Promise<PakkiPreprocessFileResult | null> {
	if (typeof globalThis.createImageBitmap !== 'function' || typeof window === 'undefined' || typeof window.document === 'undefined') {
		return null;
	}

	const watermarkLayers = Array.isArray(item.watermarkLayers) && item.watermarkLayers.length > 0
		? (item.watermarkLayers as PakkiWatermarkLayers)
		: null;
	const needsWatermark = watermarkLayers != null
		&& Boolean(options.watermarkAvailable)
		&& isPakkiImagePreprocessType(item.file.type);
	const frameParams = item.imageFrameParams != null
		? (item.imageFrameParams as PakkiImageFrameParams)
		: null;
	const needsFrame = frameParams != null && isPakkiImagePreprocessType(item.file.type);
	const compressionSettings = getImageCompressionSettings(item.compressionLevel);
	const canCompress = item.compressionLevel !== 0
		&& compressionSettings != null
		&& isPakkiImagePreprocessType(item.file.type);

	if (!needsWatermark && !needsFrame && !canCompress) {
		return null;
	}

	if (!needsWatermark && !needsFrame && canCompress && await isImageBlobAnimated(item.file)) {
		return null;
	}

	signal.throwIfAborted();
	let activeOverlayCanvas: HTMLCanvasElement | null = null;
	try {
		if (needsWatermark && watermarkLayers != null) {
			const { renderWatermarkToCanvas } = await retryDynamicImport(() => import('../overlays/pakki-media-renderers.js'));
			signal.throwIfAborted();
			const wmBitmap = await globalThis.createImageBitmap(item.file);
			let wmBitmapClosed = false;
			const closeWmBitmap = () => {
				if (!wmBitmapClosed) {
					wmBitmapClosed = true;
					wmBitmap.close();
				}
			};
			const canvas = window.document.createElement('canvas');
			activeOverlayCanvas = canvas;
			try {
				await renderWatermarkToCanvas({
					canvas,
					renderWidth: wmBitmap.width,
					renderHeight: wmBitmap.height,
					image: wmBitmap,
					layers: watermarkLayers,
					context: options.renderContext,
				});
				closeWmBitmap();
				signal.throwIfAborted();
			} finally {
				closeWmBitmap();
			}
		}

		signal.throwIfAborted();
		if (needsFrame && frameParams != null) {
			const [{ renderImageFrameToCanvas }, parsedExif] = await Promise.all([
				retryDynamicImport(() => import('../overlays/pakki-media-renderers.js')),
				readImageFrameExif(item.file),
			]);
			signal.throwIfAborted();
			const exif = parsedExif ?? {};
			const frameSourceCanvas = activeOverlayCanvas;
			let frameBitmap: ImageBitmap | null = null;
			if (!frameSourceCanvas) {
				frameBitmap = await globalThis.createImageBitmap(item.file);
			}
			let frameBitmapClosed = false;
			const closeFrameBitmap = () => {
				if (!frameBitmapClosed && frameBitmap) {
					frameBitmapClosed = true;
					frameBitmap.close();
				}
			};
			const canvas = window.document.createElement('canvas');
			try {
				await renderImageFrameToCanvas({
					canvas,
					image: frameSourceCanvas ?? frameBitmap!,
					params: frameParams,
					caption: item.caption ?? null,
					filename: item.name,
					exif,
					renderAsPreview: false,
					context: options.renderContext,
				});
				closeFrameBitmap();
				if (frameSourceCanvas) {
					releaseCanvas(frameSourceCanvas);
				}
				activeOverlayCanvas = canvas;
				signal.throwIfAborted();
			} catch (err) {
				releaseCanvas(canvas);
				throw err;
			} finally {
				closeFrameBitmap();
			}
		}

		signal.throwIfAborted();
		if (activeOverlayCanvas != null) {
			if (canCompress && compressionSettings != null) {
				const webpSupported = isWebpEncodeSupported();
				const mimeType: 'image/webp' | 'image/jpeg' = webpSupported ? 'image/webp' : 'image/jpeg';
				const quality = webpSupported ? 0.85 : 0.8;
				const compressed = await resizeAndCompressImageSource(activeOverlayCanvas, {
					maxWidth: compressionSettings.maxWidth,
					maxHeight: compressionSettings.maxHeight,
					mimeType,
					quality,
					signal,
				});
				const outputMime: 'image/webp' | 'image/jpeg' = compressed.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
				return {
					blob: compressed,
					suffix: `.${MIME_EXTENSION_MAP[outputMime]}`,
				};
			}
			const pngBlob = await canvasToBlob(activeOverlayCanvas, 'image/png');
			return {
				blob: pngBlob,
				suffix: `.${MIME_EXTENSION_MAP['image/png']}`,
			};
		}
	} finally {
		if (activeOverlayCanvas != null) {
			releaseCanvas(activeOverlayCanvas);
		}
	}

	signal.throwIfAborted();
	if (canCompress && compressionSettings != null && isPakkiImagePreprocessType(item.file.type)) {
		const animated = await isImageBlobAnimated(item.file);
		signal.throwIfAborted();
		if (!animated) {
			const webpSupported = isWebpEncodeSupported();
			const mimeType: 'image/webp' | 'image/jpeg' = webpSupported ? 'image/webp' : 'image/jpeg';
			const quality = webpSupported ? 0.85 : 0.8;
			try {
				const compressed = await resizeAndCompressImageBlob(item.file, {
					maxWidth: compressionSettings.maxWidth,
					maxHeight: compressionSettings.maxHeight,
					mimeType,
					quality,
					signal,
				});
				if (compressed.size < item.file.size || await hasImagePrivacyMetadata(item.file)) {
					const outputMime: 'image/webp' | 'image/jpeg' = compressed.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
					return {
						blob: compressed,
						suffix: `.${MIME_EXTENSION_MAP[outputMime]}`,
					};
				}
			} catch (err) {
				if (signal.aborted) throw err;
				console.error('Failed to resize image', err);
			}
		}
	}

	return null;
}

async function preprocessVideoItem(
	item: PakkiUploadItem,
	signal: AbortSignal,
	onProgress: (progress: number) => void,
): Promise<PakkiPreprocessFileResult | null> {
	if (
		item.compressionLevel === 0
		|| !isPakkiVideoPreprocessType(item.file.type)
		|| !canPakkiRuntimePreprocessMedia(item.file.type)
	) {
		return null;
	}

	// Lazy-load WebCodecs video transcoder only when compressing an uploaded video.
	const mediabunny = await retryDynamicImport(() => import('mediabunny'));
	signal.throwIfAborted();

	const source = new mediabunny.BlobSource(item.file);
	const input = new mediabunny.Input({
		source,
		formats: mediabunny.ALL_FORMATS,
	});

	try {
		const output = new mediabunny.Output({
			target: new mediabunny.BufferTarget(),
			format: new mediabunny.Mp4OutputFormat(),
		});

		const conversion = await mediabunny.Conversion.init({
			input,
			output,
			video: {
				bitrate: item.compressionLevel === 1
					? mediabunny.QUALITY_VERY_HIGH
					: item.compressionLevel === 2
						? mediabunny.QUALITY_MEDIUM
						: mediabunny.QUALITY_VERY_LOW,
			},
			audio: {
				discard: false,
			},
		});

		const cancellation: { promise: Promise<void> | null } = { promise: null };
		const cancel = () => {
			const pending = (cancellation.promise ??= conversion.cancel());
			void pending.catch(() => {});
		};
		signal.addEventListener('abort', cancel, { once: true });
		try {
			if (signal.aborted) cancel();
			signal.throwIfAborted();
			conversion.onProgress = onProgress;
			await conversion.execute();
			signal.throwIfAborted();

			const buffer = output.target.buffer;
			if (!buffer) return null;
			return {
				blob: new Blob([buffer], { type: output.format.mimeType }),
				suffix: '.mp4',
			};
		} finally {
			signal.removeEventListener('abort', cancel);
			await cancellation.promise?.catch(() => {});
		}
	} finally {
		input.dispose();
	}
}

export async function preprocessPakkiUploadItem(
	item: PakkiUploadItem,
	signal: AbortSignal,
	onProgress: (progress: number) => void,
	options: PakkiPreprocessUploadOptions = {},
): Promise<PakkiPreprocessFileResult | null> {
	if (isPakkiImagePreprocessType(item.file.type)) {
		const hasOverlay = (Array.isArray(item.watermarkLayers) && item.watermarkLayers.length > 0 && Boolean(options.watermarkAvailable))
			|| item.imageFrameParams != null;
		if (!hasOverlay && item.compressionLevel === 0) {
			return null;
		}
		return await defaultPakkiPreprocessLimiter.run(signal, () => preprocessImageItem(item, signal, options));
	}
	if (isPakkiVideoPreprocessType(item.file.type)) {
		if (item.compressionLevel === 0 || !canPakkiRuntimePreprocessMedia(item.file.type)) {
			return null;
		}
		return await defaultPakkiPreprocessLimiter.run(signal, () => preprocessVideoItem(item, signal, onProgress));
	}
	return null;
}

export async function preparePakkiDirectUploadFile(
	file: File,
	options: PakkiDirectUploadPrepareOptions = {},
): Promise<PakkiPreparedDirectUpload> {
	const keepOriginal = options.keepOriginalFilename ?? true;
	const rawName = file.name || 'untitled';
	const extIdx = rawName.lastIndexOf('.');
	const ext = extIdx > 0 ? rawName.slice(extIdx) : '';
	const generatedId = options.idSeed ?? Math.random().toString(36).slice(2, 12);
	const baseName = keepOriginal ? rawName : `${generatedId}${ext}`;
	const isSensitive = Boolean(options.alwaysMarkNsfw);

	const compressionLevel: 0 | 1 | 2 | 3 = isPakkiImagePreprocessType(file.type)
		? (options.defaultImageCompressionLevel ?? 2)
		: isPakkiVideoPreprocessType(file.type)
			? (options.defaultVideoCompressionLevel ?? 2)
			: 0;

	const defaultWatermarkPreset = (options.applyDefaultWatermark ?? true) && Boolean(options.watermarkAvailable)
		? (options.watermarkPresets?.find((p) => p.id === options.defaultWatermarkPresetId) ?? null)
		: null;

	const syntheticItem: PakkiUploadItem = {
		id: generatedId,
		name: baseName,
		suffix: '',
		progress: null,
		thumbnail: null,
		preprocessing: false,
		preprocessProgress: null,
		uploading: false,
		uploaded: null,
		uploadFailed: false,
		aborted: false,
		compressionLevel,
		compressedSize: null,
		preprocessedFile: null,
		file,
		objectUrl: '',
		watermarkPreset: defaultWatermarkPreset,
		watermarkLayers: defaultWatermarkPreset?.layers ?? null,
		imageFrameParams: null,
		isSensitive,
		caption: null,
	};

	const controller = new AbortController();
	const externalSignal = options.signal;
	const onAbort = () => controller.abort(externalSignal?.reason);
	if (externalSignal?.aborted) {
		controller.abort(externalSignal.reason);
	} else {
		externalSignal?.addEventListener('abort', onAbort, { once: true });
	}

	try {
		const processed = await preprocessPakkiUploadItem(
			syntheticItem,
			controller.signal,
			() => {},
			{
				watermarkAvailable: options.watermarkAvailable,
				renderContext: options.renderContext,
			},
		);
		if (processed != null) {
			const suffix = processed.suffix ?? '';
			const finalName = suffix && !baseName.endsWith(suffix) ? `${baseName}${suffix}` : baseName;
			return {
				blob: processed.blob,
				name: finalName,
				isSensitive,
				compressedSize: processed.blob.size,
			};
		}
	} catch (err) {
		if (externalSignal?.aborted) throw err;
	} finally {
		externalSignal?.removeEventListener('abort', onAbort);
	}

	return {
		blob: file,
		name: baseName,
		isSensitive,
		compressedSize: null,
	};
}
