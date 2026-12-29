/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { isIOSWebKit } from './device-dark-mode.js';

const MAX_IOS_CANVAS_PIXELS = 16_777_216;
const SLICE_WINDOW_BYTES = 256;
const MAX_ANIMATION_CHUNKS = 256;
const MAX_PRIVACY_MARKERS = 512;
const MAX_PRIVACY_CHUNKS = 4096;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

let webpEncodeSupportedCache: boolean | undefined;

export type ImageCompressionBounds = {
	maxWidth: number;
	maxHeight: number;
};

export function getImageCompressionSettings(level: 0 | 1 | 2 | 3): ImageCompressionBounds | null {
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

export function isWebpEncodeSupported(): boolean {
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
		canvas.width = 0;
		canvas.height = 0;
	} catch {
		webpEncodeSupportedCache = false;
	}
	return webpEncodeSupportedCache;
}

export function resetWebpEncodeSupportForTest(): void {
	webpEncodeSupportedCache = undefined;
}

export function getMediaPreprocessConcurrency(): number {
	if (isIOSWebKit()) return 1;
	if (typeof navigator !== 'undefined' && 'deviceMemory' in navigator) {
		const mem = Number((navigator as Navigator & { deviceMemory?: number }).deviceMemory);
		if (Number.isFinite(mem) && mem > 0 && mem <= 4) {
			return 1;
		}
	}
	return 2;
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
	if (offset < 0 || offset + length > bytes.byteLength) return '';
	let out = '';
	for (let i = 0; i < length; i++) {
		out += String.fromCharCode(bytes[offset + i]!);
	}
	return out;
}

function matchesPngSignature(bytes: Uint8Array): boolean {
	if (bytes.byteLength < PNG_SIGNATURE.length) return false;
	for (let i = 0; i < PNG_SIGNATURE.length; i++) {
		if (bytes[i] !== PNG_SIGNATURE[i]) return false;
	}
	return true;
}

async function readSlice(blob: Blob, start: number, length: number): Promise<Uint8Array> {
	if (start < 0 || start >= blob.size || length <= 0) {
		return new Uint8Array(0);
	}
	const end = Math.min(blob.size, start + length);
	const buf = await blob.slice(start, end).arrayBuffer();
	return new Uint8Array(buf);
}

export async function isImageBlobAnimated(blob: Blob): Promise<boolean> {
	if (blob.type === 'image/gif') return true;
	if (blob.size < 16) return false;

	try {
		const head = await readSlice(blob, 0, 64);
		const gifMagic = readAscii(head, 0, 6);
		if (gifMagic === 'GIF87a' || gifMagic === 'GIF89a') {
			return true;
		}

		if (
			head.byteLength >= 20
			&& readAscii(head, 0, 4) === 'RIFF'
			&& readAscii(head, 8, 4) === 'WEBP'
		) {
			let offset = 12;
			let chunksScanned = 0;
			while (offset + 8 <= blob.size && chunksScanned < MAX_ANIMATION_CHUNKS) {
				chunksScanned += 1;
				const chunkHeader = offset + 8 <= head.byteLength
					? head.subarray(offset, offset + 8)
					: await readSlice(blob, offset, 8);
				if (chunkHeader.byteLength < 8) return false;
				const chunkView = new DataView(chunkHeader.buffer, chunkHeader.byteOffset, chunkHeader.byteLength);
				const chunkFourCc = readAscii(chunkHeader, 0, 4);
				const chunkSize = chunkView.getUint32(4, true);

				if (chunkFourCc === 'VP8X' && chunkSize >= 1) {
					const flagByte = offset + 9 <= head.byteLength
						? head[offset + 8]!
						: ((await readSlice(blob, offset + 8, 1))[0] ?? 0);
					if ((flagByte & 0x02) !== 0) {
						return true;
					}
				} else if (chunkFourCc === 'ANIM' || chunkFourCc === 'ANMF') {
					return true;
				} else if (chunkFourCc === 'VP8 ' || chunkFourCc === 'VP8L') {
					return false;
				}

				const nextOffset = offset + 8 + chunkSize + (chunkSize & 1);
				if (!Number.isFinite(nextOffset) || nextOffset <= offset) return false;
				offset = nextOffset;
			}
			return false;
		}

		if (!matchesPngSignature(head)) return false;

		let offset = 8;
		let chunksScanned = 0;
		while (offset + 8 <= blob.size && chunksScanned < MAX_ANIMATION_CHUNKS) {
			chunksScanned += 1;
			const chunkHeader = await readSlice(blob, offset, 8);
			if (chunkHeader.byteLength < 8) return false;
			const chunkView = new DataView(chunkHeader.buffer, chunkHeader.byteOffset, chunkHeader.byteLength);
			const chunkLength = chunkView.getUint32(0, false);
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

export async function hasImagePrivacyMetadata(blob: Blob): Promise<boolean> {
	if (blob.size < 12) return false;

	try {
		let winBytes = await readSlice(blob, 0, SLICE_WINDOW_BYTES);
		let winStart = 0;

		const readByteAt = async (pos: number): Promise<number> => {
			if (pos < 0 || pos >= blob.size) return -1;
			if (pos < winStart || pos >= winStart + winBytes.byteLength) {
				winBytes = await readSlice(blob, pos, SLICE_WINDOW_BYTES);
				winStart = pos;
			}
			const idx = pos - winStart;
			if (idx < 0 || idx >= winBytes.byteLength) return -1;
			return winBytes[idx]!;
		};

		if (winBytes.byteLength >= 4 && winBytes[0] === 0xff && winBytes[1] === 0xd8) {
			let offset = 2;
			let markersScanned = 0;
			while (offset < blob.size && markersScanned < MAX_PRIVACY_MARKERS) {
				markersScanned += 1;
				const first = await readByteAt(offset);
				if (first !== 0xff) break;
				offset += 1;
				let marker = await readByteAt(offset);
				while (marker === 0xff) {
					offset += 1;
					marker = await readByteAt(offset);
				}
				if (marker < 0 || marker === 0x00 || marker === 0xd9 || marker === 0xda) break;
				offset += 1;
				if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
				const lenHi = await readByteAt(offset);
				const lenLo = await readByteAt(offset + 1);
				if (lenHi < 0 || lenLo < 0) break;
				const segLen = (lenHi << 8) | lenLo;
				if (segLen < 2) break;
				if (marker === 0xe1 || marker === 0xed || marker === 0xfe) {
					return true;
				}
				offset += segLen;
			}
			return false;
		}

		if (
			winBytes.byteLength >= 20
			&& readAscii(winBytes, 0, 4) === 'RIFF'
			&& readAscii(winBytes, 8, 4) === 'WEBP'
		) {
			let offset = 12;
			let chunksScanned = 0;
			while (offset + 8 <= blob.size && chunksScanned < MAX_PRIVACY_CHUNKS) {
				chunksScanned += 1;
				const chunkHeader = offset + 8 <= winBytes.byteLength
					? winBytes.subarray(offset, offset + 8)
					: await readSlice(blob, offset, 8);
				if (chunkHeader.byteLength < 8) break;
				const chunkView = new DataView(chunkHeader.buffer, chunkHeader.byteOffset, chunkHeader.byteLength);
				const chunkFourCc = readAscii(chunkHeader, 0, 4);
				const chunkSize = chunkView.getUint32(4, true);
				if (chunkFourCc === 'EXIF' || chunkFourCc === 'XMP ') {
					return true;
				}
				const nextOffset = offset + 8 + chunkSize + (chunkSize & 1);
				if (!Number.isFinite(nextOffset) || nextOffset <= offset) break;
				offset = nextOffset;
			}
			return false;
		}

		if (matchesPngSignature(winBytes)) {
			let offset = 8;
			let chunksScanned = 0;
			while (offset + 8 <= blob.size && chunksScanned < MAX_PRIVACY_CHUNKS) {
				chunksScanned += 1;
				const chunkHeader = offset + 8 <= winBytes.byteLength
					? winBytes.subarray(offset, offset + 8)
					: await readSlice(blob, offset, 8);
				if (chunkHeader.byteLength < 8) break;
				const chunkView = new DataView(chunkHeader.buffer, chunkHeader.byteOffset, chunkHeader.byteLength);
				const chunkLen = chunkView.getUint32(0, false);
				const chunkType = readAscii(chunkHeader, 4, 4);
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

export async function resizeAndCompressImageBlob(
	sourceBlob: Blob,
	options: {
		maxWidth: number;
		maxHeight: number;
		mimeType: 'image/webp' | 'image/jpeg';
		quality: number;
		jpegFallbackQuality?: number;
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

		let blob = await canvasToBlob(encodeCanvas, options.mimeType, options.quality);
		options.signal?.throwIfAborted();
		if (options.mimeType === 'image/webp' && blob.type !== 'image/webp') {
			webpEncodeSupportedCache = false;
			blob = await canvasToBlob(encodeCanvas, 'image/jpeg', options.jpegFallbackQuality ?? 0.8);
			options.signal?.throwIfAborted();
		}
		return blob;
	} finally {
		closeBitmapOnce();
		for (const canvas of canvasesToRelease) {
			releaseCanvas(canvas);
		}
	}
}
