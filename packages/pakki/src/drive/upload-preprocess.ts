/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { isIOSWebKit } from '@@/js/device-dark-mode.js';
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

const MAX_IOS_CANVAS_PIXELS = 16_777_216;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

let webpEncodeSupportedCache: boolean | undefined;

export type PakkiImageCompressionBounds = {
	maxWidth: number;
	maxHeight: number;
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

export function getPakkiImageCompressionSettings(level: 0 | 1 | 2 | 3): PakkiImageCompressionBounds | null {
	if (level === 1) {
		return { maxWidth: 2000, maxHeight: 2000 };
	}
	if (level === 2) {
		return { maxWidth: 2000 * 0.75, maxHeight: 2000 * 0.75 };
	}
	if (level === 3) {
		return { maxWidth: 2000 * 0.75 * 0.75, maxHeight: 2000 * 0.75 * 0.75 };
	}
	return null;
}

export function isPakkiWebpEncodeSupported(): boolean {
	if (webpEncodeSupportedCache !== undefined) {
		return webpEncodeSupportedCache;
	}
	if (typeof window === 'undefined' || typeof window.document === 'undefined') {
		return false;
	}
	try {
		const canvas = window.document.createElement('canvas');
		canvas.width = 1;
		canvas.height = 1;
		webpEncodeSupportedCache = canvas.toDataURL('image/webp').startsWith('data:image/webp');
	} catch {
		webpEncodeSupportedCache = false;
	}
	return webpEncodeSupportedCache;
}

export function resetPakkiWebpEncodeSupportForTest(): void {
	webpEncodeSupportedCache = undefined;
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
	if (offset < 0 || offset + length > bytes.byteLength) return '';
	let out = '';
	for (let i = 0; i < length; i++) {
		out += String.fromCharCode(bytes[offset + i]!);
	}
	return out;
}

export async function isPakkiImageBlobAnimated(blob: Blob): Promise<boolean> {
	if (blob.type === 'image/gif') return true;
	if (blob.size < 16) return false;

	try {
		const headBuf = await blob.slice(0, 64).arrayBuffer();
		const head = new Uint8Array(headBuf);

		// WebP container: RIFF <size> WEBP
		if (
			head.byteLength >= 21
			&& readAscii(head, 0, 4) === 'RIFF'
			&& readAscii(head, 8, 4) === 'WEBP'
		) {
			const chunkFourCc = readAscii(head, 12, 4);
			if (chunkFourCc === 'VP8X' && (head[20]! & 0x02) !== 0) {
				return true;
			}
			if (head.byteLength >= 34 && readAscii(head, 30, 4) === 'ANIM') {
				return true;
			}
			return false;
		}

		// PNG container: scan chunk headers before IDAT for acTL (APNG)
		let isPng = head.byteLength >= PNG_SIGNATURE.length;
		for (let i = 0; isPng && i < PNG_SIGNATURE.length; i++) {
			if (head[i] !== PNG_SIGNATURE[i]) isPng = false;
		}
		if (!isPng) return false;

		let offset = 8;
		let chunksScanned = 0;
		while (offset + 8 <= blob.size && chunksScanned < 256) {
			chunksScanned += 1;
			const chunkHeader = new Uint8Array(await blob.slice(offset, offset + 8).arrayBuffer());
			if (chunkHeader.byteLength < 8) return false;
			const view = new DataView(chunkHeader.buffer, chunkHeader.byteOffset, chunkHeader.byteLength);
			const chunkLength = view.getUint32(0, false);
			const chunkType = readAscii(chunkHeader, 4, 4);

			if (chunkType === 'acTL') return true;
			if (chunkType === 'IDAT' || chunkType === 'IEND') return false;

			const nextOffset = offset + 8 + chunkLength + 4;
			if (!Number.isFinite(nextOffset) || nextOffset <= offset) return false;
			offset = nextOffset;
		}
	} catch {
		return false;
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

export async function hasPakkiImagePrivacyMetadata(blob: Blob): Promise<boolean> {
	if (blob.size < 12) return false;
	try {
		const bytes = new Uint8Array(await blob.arrayBuffer());

		// JPEG: SOI (0xFF 0xD8) -> scan markers before SOS (0xDA) / EOI (0xD9) for APP1 (Exif/XMP), APP13 (IPTC), or COM
		if (bytes.byteLength >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
			let offset = 2;
			while (offset + 4 <= bytes.byteLength) {
				if (bytes[offset] !== 0xff) break;
				while (offset < bytes.byteLength && bytes[offset] === 0xff) {
					offset += 1;
				}
				if (offset >= bytes.byteLength) break;
				const marker = bytes[offset]!;
				offset += 1;
				if (marker === 0xd9 || marker === 0xda) break;
				if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
				if (offset + 2 > bytes.byteLength) break;
				const segLen = (bytes[offset]! << 8) | bytes[offset + 1]!;
				if (segLen < 2) break;
				if (marker === 0xe1 || marker === 0xed || marker === 0xfe) {
					return true;
				}
				offset += segLen;
			}
			return false;
		}

		// WebP: RIFF <size> WEBP -> scan chunks for EXIF or 'XMP '
		if (
			bytes.byteLength >= 20
			&& readAscii(bytes, 0, 4) === 'RIFF'
			&& readAscii(bytes, 8, 4) === 'WEBP'
		) {
			const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
			let offset = 12;
			while (offset + 8 <= bytes.byteLength) {
				const chunkFourCc = readAscii(bytes, offset, 4);
				const chunkSize = view.getUint32(offset + 4, true);
				if (chunkFourCc === 'EXIF' || chunkFourCc === 'XMP ') {
					return true;
				}
				const nextOffset = offset + 8 + chunkSize + (chunkSize & 1);
				if (!Number.isFinite(nextOffset) || nextOffset <= offset) break;
				offset = nextOffset;
			}
			return false;
		}

		// PNG: scan chunks for eXIf / tEXt / zTXt / iTXt
		let isPng = bytes.byteLength >= PNG_SIGNATURE.length;
		for (let i = 0; isPng && i < PNG_SIGNATURE.length; i++) {
			if (bytes[i] !== PNG_SIGNATURE[i]) isPng = false;
		}
		if (isPng) {
			const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
			let offset = 8;
			while (offset + 8 <= bytes.byteLength) {
				const chunkLen = view.getUint32(offset, false);
				const chunkType = readAscii(bytes, offset + 4, 4);
				if (chunkType === 'eXIf' || chunkType === 'tEXt' || chunkType === 'zTXt' || chunkType === 'iTXt') {
					return true;
				}
				if (chunkType === 'IEND') break;
				const nextOffset = offset + 8 + chunkLen + 4;
				if (!Number.isFinite(nextOffset) || nextOffset <= offset) break;
				offset = nextOffset;
			}
		}
	} catch {
		return false;
	}
	return false;
}

function releaseCanvas(canvas: HTMLCanvasElement): void {
	canvas.width = 0;
	canvas.height = 0;
}

export function getDefaultPakkiPreprocessConcurrency(): number {
	if (isIOSWebKit()) return 1;
	if (typeof navigator !== 'undefined' && 'deviceMemory' in navigator) {
		const mem = Number((navigator as Navigator & { deviceMemory?: number }).deviceMemory);
		if (Number.isFinite(mem) && mem > 0 && mem <= 4) {
			return 1;
		}
	}
	return 2;
}

export function createPakkiPreprocessConcurrencyLimiter(
	getMaxConcurrency: () => number = getDefaultPakkiPreprocessConcurrency,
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

export async function resizeAndCompressPakkiImageBlob(
	sourceBlob: Blob,
	options: {
		maxWidth: number;
		maxHeight: number;
		mimeType: 'image/webp' | 'image/jpeg';
		quality: number;
		signal?: AbortSignal;
	},
): Promise<Blob> {
	options.signal?.throwIfAborted();
	const bitmap = await globalThis.createImageBitmap(sourceBlob);
	let bitmapClosed = false;
	const closeBitmapOnce = (): void => {
		if (!bitmapClosed) {
			bitmapClosed = true;
			bitmap.close();
		}
	};
	const canvasesToRelease: HTMLCanvasElement[] = [];

	try {
		options.signal?.throwIfAborted();
		const srcW = Math.max(1, bitmap.width);
		const srcH = Math.max(1, bitmap.height);

		const iosWebKit = isIOSWebKit();
		let scale = Math.min(1, options.maxWidth / srcW, options.maxHeight / srcH);
		if (iosWebKit && (srcW * scale) * (srcH * scale) > MAX_IOS_CANVAS_PIXELS) {
			scale = Math.min(scale, Math.sqrt(MAX_IOS_CANVAS_PIXELS / (srcW * srcH)));
		}

		const targetW = Math.max(1, Math.floor(srcW * scale));
		const targetH = Math.max(1, Math.floor(srcH * scale));

		let curSource: CanvasImageSource = bitmap;
		let curW = srcW;
		let curH = srcH;

		if (iosWebKit && curW * curH > MAX_IOS_CANVAS_PIXELS) {
			const capScale = Math.sqrt(MAX_IOS_CANVAS_PIXELS / (curW * curH));
			const cappedCanvas = window.document.createElement('canvas');
			canvasesToRelease.push(cappedCanvas);
			cappedCanvas.width = Math.max(targetW, Math.floor(curW * capScale));
			cappedCanvas.height = Math.max(targetH, Math.floor(curH * capScale));
			const cappedCtx = cappedCanvas.getContext('2d');
			if (!cappedCtx) throw new Error('Canvas 2D context is unavailable');
			cappedCtx.imageSmoothingEnabled = true;
			cappedCtx.imageSmoothingQuality = 'high';
			cappedCtx.drawImage(curSource, 0, 0, cappedCanvas.width, cappedCanvas.height);
			closeBitmapOnce();
			curSource = cappedCanvas;
			curW = cappedCanvas.width;
			curH = cappedCanvas.height;
		}

		while (curW * 0.5 >= targetW && curH * 0.5 >= targetH) {
			options.signal?.throwIfAborted();
			const stepW = Math.max(targetW, Math.floor(curW * 0.5));
			const stepH = Math.max(targetH, Math.floor(curH * 0.5));
			const stepCanvas = window.document.createElement('canvas');
			canvasesToRelease.push(stepCanvas);
			stepCanvas.width = stepW;
			stepCanvas.height = stepH;
			const stepCtx = stepCanvas.getContext('2d');
			if (!stepCtx) throw new Error('Canvas 2D context is unavailable');
			stepCtx.imageSmoothingEnabled = true;
			stepCtx.imageSmoothingQuality = 'high';
			stepCtx.drawImage(curSource, 0, 0, stepW, stepH);
			if (curSource === bitmap) {
				closeBitmapOnce();
			} else if (canvasesToRelease.length > 1) {
				releaseCanvas(canvasesToRelease[canvasesToRelease.length - 2]!);
			}
			curSource = stepCanvas;
			curW = stepW;
			curH = stepH;
		}

		options.signal?.throwIfAborted();
		let encodeCanvas: HTMLCanvasElement;
		if (curSource !== bitmap && curW === targetW && curH === targetH) {
			encodeCanvas = curSource as HTMLCanvasElement;
		} else {
			const destCanvas = window.document.createElement('canvas');
			canvasesToRelease.push(destCanvas);
			destCanvas.width = targetW;
			destCanvas.height = targetH;
			const destCtx = destCanvas.getContext('2d');
			if (!destCtx) throw new Error('Canvas 2D context is unavailable');
			destCtx.imageSmoothingEnabled = true;
			destCtx.imageSmoothingQuality = 'high';
			destCtx.drawImage(curSource, 0, 0, targetW, targetH);
			if (curSource === bitmap) {
				closeBitmapOnce();
			} else {
				releaseCanvas(curSource as HTMLCanvasElement);
			}
			encodeCanvas = destCanvas;
		}

		const blob = await canvasToBlob(encodeCanvas, options.mimeType, options.quality);
		options.signal?.throwIfAborted();
		return blob;
	} finally {
		closeBitmapOnce();
		for (const c of canvasesToRelease) {
			releaseCanvas(c);
		}
	}
}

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
	const compressionSettings = getPakkiImageCompressionSettings(item.compressionLevel);
	const canCompress = item.compressionLevel !== 0
		&& compressionSettings != null
		&& isPakkiImagePreprocessType(item.file.type);

	if (!needsWatermark && !needsFrame && !canCompress) {
		return null;
	}

	if (!needsWatermark && !needsFrame && canCompress && await isPakkiImageBlobAnimated(item.file)) {
		return null;
	}

	signal.throwIfAborted();
	let workingBlob: Blob = item.file;
	let modifiedByOverlay = false;

	if (needsWatermark && watermarkLayers != null) {
		// Lazy-load overlay canvas renderers so cold-boot bundle stays slim.
		const { renderWatermarkToCanvas } = await retryDynamicImport(() => import('../overlays/pakki-media-renderers.js'));
		signal.throwIfAborted();
		const wmBitmap = await globalThis.createImageBitmap(workingBlob);
		let wmBitmapClosed = false;
		const closeWmBitmap = () => {
			if (!wmBitmapClosed) {
				wmBitmapClosed = true;
				wmBitmap.close();
			}
		};
		const canvas = window.document.createElement('canvas');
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
			workingBlob = await canvasToBlob(canvas, 'image/png');
			modifiedByOverlay = true;
		} finally {
			closeWmBitmap();
			releaseCanvas(canvas);
		}
	}

	signal.throwIfAborted();
	if (needsFrame && frameParams != null) {
		// Lazy-load overlay canvas renderers and EXIF parser only when an image frame is active.
		const [{ renderImageFrameToCanvas }, exifMod] = await Promise.all([
			retryDynamicImport(() => import('../overlays/pakki-media-renderers.js')),
			retryDynamicImport(() => import('exifreader')).catch(() => null),
		]);
		signal.throwIfAborted();
		let exif: Record<string, { description?: string } | undefined> | null = null;
		if (exifMod) {
			try {
				const parsed = await exifMod.default.load(await item.file.arrayBuffer());
				exif = parsed as unknown as Record<string, { description?: string } | undefined>;
			} catch {
				exif = null;
			}
		}
		signal.throwIfAborted();
		const frameBitmap = await globalThis.createImageBitmap(workingBlob);
		let frameBitmapClosed = false;
		const closeFrameBitmap = () => {
			if (!frameBitmapClosed) {
				frameBitmapClosed = true;
				frameBitmap.close();
			}
		};
		const canvas = window.document.createElement('canvas');
		try {
			await renderImageFrameToCanvas({
				canvas,
				image: frameBitmap,
				params: frameParams,
				caption: item.caption ?? null,
				filename: item.name,
				exif,
				renderAsPreview: false,
				context: options.renderContext,
			});
			closeFrameBitmap();
			signal.throwIfAborted();
			workingBlob = await canvasToBlob(canvas, 'image/png');
			modifiedByOverlay = true;
		} finally {
			closeFrameBitmap();
			releaseCanvas(canvas);
		}
	}

	signal.throwIfAborted();
	if (canCompress && compressionSettings != null && isPakkiImagePreprocessType(workingBlob.type)) {
		const animated = modifiedByOverlay ? false : await isPakkiImageBlobAnimated(workingBlob);
		signal.throwIfAborted();
		if (!animated) {
			const webpSupported = isPakkiWebpEncodeSupported();
			const mimeType: 'image/webp' | 'image/jpeg' = webpSupported ? 'image/webp' : 'image/jpeg';
			const quality = webpSupported ? 0.85 : 0.8;
			try {
				const compressed = await resizeAndCompressPakkiImageBlob(workingBlob, {
					maxWidth: compressionSettings.maxWidth,
					maxHeight: compressionSettings.maxHeight,
					mimeType,
					quality,
					signal,
				});
				if (compressed.size < workingBlob.size || await hasPakkiImagePrivacyMetadata(workingBlob)) {
					return {
						blob: compressed,
						suffix: `.${MIME_EXTENSION_MAP[mimeType]}`,
					};
				}
			} catch (err) {
				if (signal.aborted) throw err;
				console.error('Failed to resize image', err);
			}
		}
	}

	if (modifiedByOverlay) {
		return {
			blob: workingBlob,
			suffix: `.${MIME_EXTENSION_MAP['image/png']}`,
		};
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
