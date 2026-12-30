/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createElement } from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePakkiComposerUploader } from '../src/composer/composer-context.js';
import { PakkiDriveProvider } from '../src/drive/PakkiDriveProvider.js';
import {
	createPakkiPreprocessConcurrencyLimiter,
	getDefaultPakkiPreprocessConcurrency,
	getPakkiImageCompressionSettings,
	hasPakkiImagePrivacyMetadata,
	isPakkiImageBlobAnimated,
	preparePakkiDirectUploadFile,
	preprocessPakkiUploadItem,
	resizeAndCompressPakkiImageBlob,
	resetPakkiWebpEncodeSupportForTest,
} from '../src/drive/upload-preprocess.js';
import type * as Misskey from 'misskey-js';
import type { PakkiDriveContextValue, PakkiUploadItem, PakkiUploaderController } from '../src/drive/drive-types.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function writeUint32BE(target: Uint8Array, offset: number, value: number): void {
	const view = new DataView(target.buffer, target.byteOffset, target.byteLength);
	view.setUint32(offset, value, false);
}

function buildPngChunk(type: string, dataLength: number): Uint8Array {
	const buf = new Uint8Array(8 + dataLength + 4);
	writeUint32BE(buf, 0, dataLength);
	for (let i = 0; i < 4; i++) {
		buf[4 + i] = type.charCodeAt(i);
	}
	return buf;
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array<ArrayBuffer> {
	const total = chunks.reduce((acc, c) => acc + c.byteLength, 0);
	const out = new Uint8Array(new ArrayBuffer(total));
	let pos = 0;
	for (const chunk of chunks) {
		out.set(chunk, pos);
		pos += chunk.byteLength;
	}
	return out;
}

function buildStaticPngBytes(payloadSize = 64): Uint8Array<ArrayBuffer> {
	const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
	return concatBytes(
		sig,
		buildPngChunk('IHDR', 13),
		buildPngChunk('IDAT', payloadSize),
		buildPngChunk('IEND', 0),
	);
}

function buildAnimatedApngBytes(): Uint8Array<ArrayBuffer> {
	const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
	return concatBytes(
		sig,
		buildPngChunk('IHDR', 13),
		buildPngChunk('acTL', 8),
		buildPngChunk('fcTL', 26),
		buildPngChunk('IDAT', 32),
		buildPngChunk('IEND', 0),
	);
}

function buildWebpBytes(animated: boolean): Uint8Array<ArrayBuffer> {
	const buf = new Uint8Array(new ArrayBuffer(40));
	const ascii = 'RIFF\0\0\0\0WEBPVP8X';
	for (let i = 0; i < ascii.length; i++) {
		buf[i] = ascii.charCodeAt(i);
	}
	buf[16] = 10;
	buf[20] = animated ? 0x02 : 0x00;
	return buf;
}

function makeMockUploadItem(file: File, compressionLevel: 0 | 1 | 2 | 3 = 2): PakkiUploadItem {
	return {
		id: 'item-1',
		name: file.name,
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
		watermarkPreset: null,
		watermarkLayers: null,
		imageFrameParams: null,
		isSensitive: false,
		caption: null,
	};
}

describe('Pakki client-side upload compression', () => {
	const originalCreateImageBitmap = globalThis.createImageBitmap;
	let drawnDimensions: Array<{ width: number; height: number; mimeType?: string; quality?: number }> = [];
	let bitmapCloseSpy = vi.fn();

	beforeEach(() => {
		drawnDimensions = [];
		bitmapCloseSpy = vi.fn();
		resetPakkiWebpEncodeSupportForTest();
	});

	afterEach(() => {
		vi.restoreAllMocks();
		resetPakkiWebpEncodeSupportForTest();
		if (originalCreateImageBitmap) {
			globalThis.createImageBitmap = originalCreateImageBitmap;
		} else {
			Reflect.deleteProperty(globalThis, 'createImageBitmap');
		}
	});

	function installCanvasAndBitmapMocks(opts: {
		srcWidth?: number;
		srcHeight?: number;
		webpSupported?: boolean;
		outputBytes?: string;
	} = {}) {
		const srcWidth = opts.srcWidth ?? 3200;
		const srcHeight = opts.srcHeight ?? 2400;
		const webpSupported = opts.webpSupported ?? true;
		const outputBytes = opts.outputBytes ?? 'compressed-payload';

		globalThis.createImageBitmap = vi.fn(async () => ({
			width: srcWidth,
			height: srcHeight,
			close: bitmapCloseSpy,
		} as unknown as ImageBitmap));

		vi.spyOn(window.HTMLCanvasElement.prototype, 'getContext').mockImplementation((contextId: string) => {
			if (contextId !== '2d') return null;
			return {
				imageSmoothingEnabled: true,
				imageSmoothingQuality: 'high',
				clearRect: vi.fn(),
				drawImage: vi.fn(),
				fillRect: vi.fn(),
				save: vi.fn(),
				restore: vi.fn(),
			} as unknown as CanvasRenderingContext2D;
		});

		vi.spyOn(window.HTMLCanvasElement.prototype, 'toDataURL').mockImplementation((type?: string) => (
			type === 'image/webp' && webpSupported
				? 'data:image/webp;base64,UklGRg=='
				: 'data:image/png;base64,iVBORw=='
		));

		vi.spyOn(window.HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
			this: HTMLCanvasElement,
			callback: BlobCallback,
			type?: string,
			quality?: number,
		) {
			const effectiveMime = type ?? 'image/png';
			drawnDimensions.push({
				width: this.width,
				height: this.height,
				mimeType: effectiveMime,
				quality,
			});
			callback(new Blob([outputBytes], { type: effectiveMime }));
		});
	}

	it('matches Misskey image compression bounding boxes for levels 0..3', () => {
		expect(getPakkiImageCompressionSettings(0)).toBeNull();
		expect(getPakkiImageCompressionSettings(1)).toEqual({ maxWidth: 2000, maxHeight: 2000 });
		expect(getPakkiImageCompressionSettings(2)).toEqual({ maxWidth: 1500, maxHeight: 1500 });
		expect(getPakkiImageCompressionSettings(3)).toEqual({ maxWidth: 1125, maxHeight: 1125 });
	});

	it('detects APNG and animated WebP without misclassifying static PNG/WebP', async () => {
		const staticPng = new Blob([buildStaticPngBytes()], { type: 'image/png' });
		const animatedApng = new Blob([buildAnimatedApngBytes()], { type: 'image/png' });
		const staticWebp = new Blob([buildWebpBytes(false)], { type: 'image/webp' });
		const animatedWebp = new Blob([buildWebpBytes(true)], { type: 'image/webp' });

		expect(await isPakkiImageBlobAnimated(staticPng)).toBe(false);
		expect(await isPakkiImageBlobAnimated(animatedApng)).toBe(true);
		expect(await isPakkiImageBlobAnimated(staticWebp)).toBe(false);
		expect(await isPakkiImageBlobAnimated(animatedWebp)).toBe(true);
	});

	it('downscales 3200x2400 photo to 1500x1125 WebP at default level 2 and closes ImageBitmap', async () => {
		installCanvasAndBitmapMocks({ srcWidth: 3200, srcHeight: 2400, webpSupported: true });
		const bigJpeg = new File([new Uint8Array(200_000)], 'camera.jpg', { type: 'image/jpeg' });
		const item = makeMockUploadItem(bigJpeg, 2);

		const res = await preprocessPakkiUploadItem(item, new AbortController().signal, () => {});
		expect(res).not.toBeNull();
		expect(res!.suffix).toBe('.webp');
		expect(res!.blob.type).toBe('image/webp');
		expect(res!.blob.size).toBeLessThan(bigJpeg.size);
		expect(bitmapCloseSpy).toHaveBeenCalledTimes(1);

		const finalExport = drawnDimensions[drawnDimensions.length - 1]!;
		expect(finalExport).toEqual({
			width: 1500,
			height: 1125,
			mimeType: 'image/webp',
			quality: 0.85,
		});
	});

	it('falls back to JPEG 0.8 when WebP canvas encoding is unsupported and skips tiny files that grow', async () => {
		installCanvasAndBitmapMocks({
			srcWidth: 2400,
			srcHeight: 1200,
			webpSupported: false,
			outputBytes: '012345678901234567890123456789',
		});

		const largePng = new File([buildStaticPngBytes(4096)], 'screen.png', { type: 'image/png' });
		const compressed = await preprocessPakkiUploadItem(
			makeMockUploadItem(largePng, 3),
			new AbortController().signal,
			() => {},
		);
		expect(compressed).not.toBeNull();
		expect(compressed!.suffix).toBe('.jpg');
		expect(compressed!.blob.type).toBe('image/jpeg');
		expect(drawnDimensions[drawnDimensions.length - 1]).toEqual({
			width: 1125,
			height: 562,
			mimeType: 'image/jpeg',
			quality: 0.8,
		});

		// Tiny 10-byte clean image without EXIF where encoded output (30 bytes) is larger: keep original untouched
		const tinyJpeg = new File(['0123456789'], 'tiny.jpg', { type: 'image/jpeg' });
		const skipped = await preprocessPakkiUploadItem(
			makeMockUploadItem(tinyJpeg, 2),
			new AbortController().signal,
			() => {},
		);
		expect(skipped).toBeNull();

		// Clean static WebP without EXIF where re-encoded output (30 bytes) is larger must NOT be bloated
		const cleanSmallWebp = new File([buildWebpBytes(false).slice(0, 22)], 'clean.webp', { type: 'image/webp' });
		const skippedWebp = await preprocessPakkiUploadItem(
			makeMockUploadItem(cleanSmallWebp, 2),
			new AbortController().signal,
			() => {},
		);
		expect(skippedWebp).toBeNull();

		// JPEG containing APP1 Exif metadata MUST still be re-encoded to strip EXIF even if re-encoded size >= original
		const jpegWithExif = new Uint8Array([
			0xff, 0xd8, // SOI
			0xff, 0xe1, 0x00, 0x08, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00, // APP1 Exif
			0xff, 0xd9, // EOI
		]);
		const exifFile = new File([jpegWithExif], 'gps.jpg', { type: 'image/jpeg' });
		expect(await hasPakkiImagePrivacyMetadata(exifFile)).toBe(true);
		const strippedExif = await preprocessPakkiUploadItem(
			makeMockUploadItem(exifFile, 1),
			new AbortController().signal,
			() => {},
		);
		expect(strippedExif).not.toBeNull();

		// iPadOS 13+ desktop-class UA (MacIntel + maxTouchPoints > 1) enforces 16.7MP WebKit canvas cap
		vi.spyOn(window.navigator, 'platform', 'get').mockReturnValue('MacIntel');
		vi.spyOn(window.navigator, 'maxTouchPoints', 'get').mockReturnValue(5);
		installCanvasAndBitmapMocks({ srcWidth: 6000, srcHeight: 4000, webpSupported: true });
		const hugePhoto = new File([new Uint8Array(500_000)], 'ipad-24mp.jpg', { type: 'image/jpeg' });
		await preprocessPakkiUploadItem(makeMockUploadItem(hugePhoto, 1), new AbortController().signal, () => {});
		for (const d of drawnDimensions) {
			expect(d.width * d.height).toBeLessThanOrEqual(16_777_216);
		}
	});

	it('skips canvas re-encoding for animated APNG and animated WebP', async () => {
		installCanvasAndBitmapMocks();
		const apngFile = new File([buildAnimatedApngBytes()], 'sticker.png', { type: 'image/png' });
		const animWebpFile = new File([buildWebpBytes(true)], 'dance.webp', { type: 'image/webp' });

		expect(await preprocessPakkiUploadItem(makeMockUploadItem(apngFile, 2), new AbortController().signal, () => {})).toBeNull();
		expect(await preprocessPakkiUploadItem(makeMockUploadItem(animWebpFile, 2), new AbortController().signal, () => {})).toBeNull();
		expect(globalThis.createImageBitmap).not.toHaveBeenCalled();
	});

	it('prepares direct quick-composer / chat uploads with compression, filename policy, and NSFW flag', async () => {
		installCanvasAndBitmapMocks({ srcWidth: 3000, srcHeight: 2000, webpSupported: true });
		const rawPhoto = new File([new Uint8Array(120_000)], 'vacation.png', { type: 'image/png' });

		const prepared = await preparePakkiDirectUploadFile(rawPhoto, {
			idSeed: 'gen99',
			keepOriginalFilename: false,
			defaultImageCompressionLevel: 2,
			alwaysMarkNsfw: true,
		});

		expect(prepared.name).toBe('gen99.png.webp');
		expect(prepared.isSensitive).toBe(true);
		expect(prepared.blob.type).toBe('image/webp');
		expect(prepared.compressedSize).toBe(prepared.blob.size);
		expect(prepared.blob.size).toBeLessThan(rawPhoto.size);
	});

	it('compresses attachments in usePakkiComposerUploader (PakkiPostForm) and awaits preprocessing before upload', async () => {
		installCanvasAndBitmapMocks({ srcWidth: 2800, srcHeight: 1400, webpSupported: true });

		let uploadedBlob: Blob | File | null = null;
		let uploadedName: string | undefined;
		const mockCreatedFile = {
			id: 'df-compressed-1',
			name: 'shot.jpg.webp',
			type: 'image/webp',
			size: 18,
			url: 'https://example.com/files/df-compressed-1',
			thumbnailUrl: null,
			blurhash: null,
			isSensitive: false,
			comment: null,
			properties: { width: 1500, height: 750 },
			createdAt: new Date().toISOString(),
			folderId: null,
			folder: null,
			userId: 'u1',
			user: null,
			md5: '0000',
		} as Misskey.entities.DriveFile;

		const uploadFileSpy = vi.fn<NonNullable<PakkiDriveContextValue['uploadFile']>>((file, opts) => {
			uploadedBlob = file;
			uploadedName = opts?.name;
			return {
				filePromise: Promise.resolve(mockCreatedFile),
				abort: () => {},
			};
		});

		const completedFiles: Misskey.entities.DriveFile[] = [];
		let controller!: PakkiUploaderController & { reset: () => void };

		function Host() {
			controller = usePakkiComposerUploader({
				keepOriginalFilename: true,
				onItemUploaded: (f) => completedFiles.push(f),
			});
			return null;
		}

		const container = window.document.createElement('div');
		window.document.body.appendChild(container);
		const root = createRoot(container);

		try {
			act(() => {
				root.render(
					createElement(
						PakkiDriveProvider,
						{
							value: {
								defaultImageCompressionLevel: 2,
								uploadFile: uploadFileSpy,
							},
						},
						createElement(Host),
					),
				);
			});

			const rawJpeg = new File([new Uint8Array(90_000)], 'shot.jpg', { type: 'image/jpeg' });

			// 1. Add file, allow preprocessing to finish, and verify settled compressedSize + Compress menu
			await act(async () => {
				controller.addFiles([rawJpeg]);
				for (let i = 0; i < 8; i++) {
					await Promise.resolve();
				}
			});

			expect(controller.items).toHaveLength(1);
			expect(controller.items[0]!.preprocessing).toBe(false);
			expect(controller.items[0]!.compressionLevel).toBe(2);
			expect(controller.items[0]!.compressedSize).toBeLessThan(rawJpeg.size);
			const menu = controller.getMenu?.(controller.items[0]!);
			expect(menu?.some((entry) => entry && 'icon' in entry && entry.icon === 'ti ti-leaf')).toBe(true);

			act(() => {
				controller.removeItem(controller.items[0]!);
			});

			// 2. Add file and IMMEDIATELY call upload() while preprocessing is in-flight
			const raceJpeg = new File([new Uint8Array(90_000)], 'shot.jpg', { type: 'image/jpeg' });
			await act(async () => {
				controller.addFiles([raceJpeg]);
				await controller.upload();
			});

			expect(uploadFileSpy).toHaveBeenCalledTimes(1);
			expect(uploadedName).toBe('shot.jpg.webp');
			expect(uploadedBlob).not.toBeNull();
			expect(uploadedBlob!.type).toBe('image/webp');
			expect(uploadedBlob!.size).toBeLessThan(raceJpeg.size);
			expect(completedFiles).toEqual([mockCreatedFile]);
		} finally {
			act(() => {
				root.unmount();
			});
			container.remove();
		}
	});

	it('caps concurrent preprocessing tasks, honors queued AbortSignal, and releases bitmap and intermediate canvases before toBlob resolves', async () => {
		vi.spyOn(window.navigator, 'platform', 'get').mockReturnValue('MacIntel');
		vi.spyOn(window.navigator, 'maxTouchPoints', 'get').mockReturnValue(5);
		expect(getDefaultPakkiPreprocessConcurrency()).toBe(1);

		vi.spyOn(window.navigator, 'maxTouchPoints', 'get').mockReturnValue(0);
		Object.defineProperty(window.navigator, 'deviceMemory', { value: 4, configurable: true });
		expect(getDefaultPakkiPreprocessConcurrency()).toBe(1);
		Object.defineProperty(window.navigator, 'deviceMemory', { value: 8, configurable: true });
		expect(getDefaultPakkiPreprocessConcurrency()).toBe(2);

		const limiter = createPakkiPreprocessConcurrencyLimiter(() => 2);
		let peakActive = 0;
		const gates = Array.from({ length: 5 }, () => Promise.withResolvers<number>());
		const controllers = Array.from({ length: 6 }, () => new AbortController());

		const tasks = controllers.map((ctrl, idx) => limiter.run(ctrl.signal, async () => {
			peakActive = Math.max(peakActive, limiter.getActiveCount());
			return await gates[Math.min(idx, 4)]!.promise;
		}));

		await Promise.resolve();
		expect(limiter.getActiveCount()).toBe(2);
		expect(limiter.getPendingCount()).toBe(4);

		controllers[4]!.abort();
		await expect(tasks[4]).rejects.toThrow();
		expect(limiter.getPendingCount()).toBe(3);

		for (let i = 0; i < gates.length; i++) {
			gates[i]!.resolve(i);
			await Promise.resolve();
			await Promise.resolve();
		}
		await Promise.all([tasks[0], tasks[1], tasks[2], tasks[3], tasks[5]]);
		expect(peakActive).toBe(2);
		expect(limiter.getActiveCount()).toBe(0);

		const createdCanvases: HTMLCanvasElement[] = [];
		const origCreateElement = window.document.createElement.bind(window.document);
		vi.spyOn(window.document, 'createElement').mockImplementation(((tagName: string) => {
			const el = origCreateElement(tagName);
			if (tagName.toLowerCase() === 'canvas') {
				createdCanvases.push(el as HTMLCanvasElement);
			}
			return el;
		}) as typeof window.document.createElement);

		installCanvasAndBitmapMocks({ srcWidth: 4032, srcHeight: 3024, webpSupported: true });
		let pendingBlobCb: (() => void) | null = null;
		vi.spyOn(window.HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
			this: HTMLCanvasElement,
			callback: BlobCallback,
			type?: string,
		) {
			pendingBlobCb = () => callback(new Blob(['encoded'], { type: type ?? 'image/webp' }));
		});

		const resizePromise = resizeAndCompressPakkiImageBlob(
			new Blob([new Uint8Array(64)], { type: 'image/jpeg' }),
			{ maxWidth: 1500, maxHeight: 1500, mimeType: 'image/webp', quality: 0.85 },
		);

		await vi.waitFor(() => {
			expect(pendingBlobCb).not.toBeNull();
		});

		expect(bitmapCloseSpy).toHaveBeenCalledTimes(1);
		expect(createdCanvases.length).toBeGreaterThanOrEqual(2);
		for (const intermediate of createdCanvases.slice(0, -1)) {
			expect(intermediate.width).toBe(0);
			expect(intermediate.height).toBe(0);
		}
		const encodeCanvas = createdCanvases.at(-1)!;
		expect(encodeCanvas.width).toBe(1500);
		expect(encodeCanvas.height).toBe(1125);

		pendingBlobCb!();
		await resizePromise;
		expect(encodeCanvas.width).toBe(0);
		expect(encodeCanvas.height).toBe(0);
	});

	it('detects ICCP animated WebP, falls back to JPEG on Safari WebP MIME mismatch, and scans privacy metadata via Blob.slice', async () => {
		const buildIccpWebp = (fourCcAfterIccp: 'ANIM' | 'VP8 ', vp8xFlags: number): Uint8Array<ArrayBuffer> => {
			const buf = new Uint8Array(new ArrayBuffer(700));
			const write = (pos: number, s: string) => {
				for (let i = 0; i < s.length; i++) buf[pos + i] = s.charCodeAt(i);
			};
			const view = new DataView(buf.buffer);
			write(0, 'RIFF');
			view.setUint32(4, buf.byteLength - 8, true);
			write(8, 'WEBP');
			write(12, 'VP8X');
			view.setUint32(16, 10, true);
			buf[20] = vp8xFlags;
			write(30, 'ICCP');
			view.setUint32(34, 600, true);
			write(638, fourCcAfterIccp);
			view.setUint32(642, 16, true);
			return buf;
		};

		expect(await isPakkiImageBlobAnimated(new Blob([buildIccpWebp('ANIM', 0x20)], { type: 'image/webp' }))).toBe(true);
		expect(await isPakkiImageBlobAnimated(new Blob([buildIccpWebp('VP8 ', 0x20)], { type: 'image/webp' }))).toBe(false);

		const exifJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x08, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0xff, 0xda]);
		const raw = new Blob([exifJpeg], { type: 'image/jpeg' });
		let rootRead = 0;
		const guarded = {
			size: raw.size,
			type: raw.type,
			arrayBuffer: () => {
				rootRead += 1;
				throw new Error('full arrayBuffer forbidden');
			},
			slice: (start?: number, end?: number, ct?: string) => raw.slice(start, end, ct),
		} as unknown as Blob;
		expect(await hasPakkiImagePrivacyMetadata(guarded)).toBe(true);
		expect(rootRead).toBe(0);

		installCanvasAndBitmapMocks({ srcWidth: 3200, srcHeight: 2400, webpSupported: true });
		vi.spyOn(window.HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, cb: BlobCallback, mime?: string) {
			if (mime === 'image/webp') {
				cb(new Blob(['silent-png'], { type: 'image/png' }));
			} else {
				cb(new Blob(['jpg'], { type: mime ?? 'image/jpeg' }));
			}
		});
		const bigJpeg = new File([new Uint8Array(100_000)], 'safari.jpg', { type: 'image/jpeg' });
		const res = await preprocessPakkiUploadItem(makeMockUploadItem(bigJpeg, 2), new AbortController().signal, () => {});
		expect(res).not.toBeNull();
		expect(res!.blob.type).toBe('image/jpeg');
		expect(res!.suffix).toBe('.jpg');
	});

	it('compresses watermark and frame overlays directly without intermediate PNG, keeps PNG at level 0, and reads EXIF via Blob.slice', async () => {
		const fillTexts: string[] = [];
		const toBlobMimes: Array<string | undefined> = [];
		vi.spyOn(window.HTMLCanvasElement.prototype, 'getContext').mockImplementation((contextId: string) => {
			if (contextId !== '2d') return null;
			return {
				imageSmoothingEnabled: true,
				imageSmoothingQuality: 'high',
				clearRect: vi.fn(),
				drawImage: vi.fn(),
				fillRect: vi.fn(),
				fillText: (text: string) => { fillTexts.push(text); },
				measureText: (text: string) => ({ width: text.length * 10 }),
				translate: vi.fn(),
				rotate: vi.fn(),
				save: vi.fn(),
				restore: vi.fn(),
				beginPath: vi.fn(),
				roundRect: vi.fn(),
				clip: vi.fn(),
			} as unknown as CanvasRenderingContext2D;
		});
		vi.spyOn(window.HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/webp;base64,UklGRg==');
		vi.spyOn(window.HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb: BlobCallback, mime?: string) => {
			toBlobMimes.push(mime);
			cb(new Blob(['out'], { type: mime ?? 'image/png' }));
		});
		const createBitmapSpy = vi.fn(async () => ({
			width: 2400,
			height: 1600,
			close: bitmapCloseSpy,
		} as unknown as ImageBitmap));
		globalThis.createImageBitmap = createBitmapSpy;

		const encoder = new TextEncoder();
		const model = encoder.encode('PakkiCam\0');
		const tiff = new Uint8Array(8 + 2 + 12 + 4 + model.length);
		tiff[0] = 0x49;
		tiff[1] = 0x49;
		const tv = new DataView(tiff.buffer);
		tv.setUint16(2, 0x002a, true);
		tv.setUint32(4, 8, true);
		tv.setUint16(8, 1, true);
		tv.setUint16(10, 0x0110, true);
		tv.setUint16(12, 2, true);
		tv.setUint32(14, model.length, true);
		tv.setUint32(18, 26, true);
		tiff.set(model, 26);

		const exifPrefix = encoder.encode('Exif\0\0');
		const segLen = 2 + exifPrefix.length + tiff.length;
		const jpeg = new Uint8Array(2 + 2 + segLen + 2);
		jpeg[0] = 0xff;
		jpeg[1] = 0xd8;
		jpeg[2] = 0xff;
		jpeg[3] = 0xe1;
		jpeg[4] = (segLen >> 8) & 0xff;
		jpeg[5] = segLen & 0xff;
		jpeg.set(exifPrefix, 6);
		jpeg.set(tiff, 6 + exifPrefix.length);
		jpeg[jpeg.length - 2] = 0xff;
		jpeg[jpeg.length - 1] = 0xda;

		const exifFile = new File([jpeg], 'framed.jpg', { type: 'image/jpeg' });
		const arrayBufferSpy = vi.spyOn(exifFile, 'arrayBuffer').mockImplementation(() => {
			throw new Error('full arrayBuffer forbidden');
		});

		const item = makeMockUploadItem(exifFile, 2);
		item.watermarkLayers = [{
			id: 'wm1',
			type: 'text',
			text: 'hello',
			repeat: false,
			noBoundingBoxExpansion: false,
			scale: 1,
			angle: 0,
			align: { x: 'right', y: 'bottom' },
			opacity: 0.5,
		}];
		item.imageFrameParams = {
			borderThickness: 0.05,
			borderRadius: 0,
			labelTop: { enabled: false, scale: 1, padding: 0.1, textBig: '', textSmall: '', centered: false, withQrCode: false },
			labelBottom: { enabled: true, scale: 1, padding: 0.1, textBig: '{camera_model}', textSmall: '', centered: false, withQrCode: false },
			bgColor: [1, 1, 1],
			fgColor: [0, 0, 0],
			font: 'sans-serif',
		};

		const directResult = await preprocessPakkiUploadItem(item, new AbortController().signal, () => {}, { watermarkAvailable: true });
		expect(directResult).not.toBeNull();
		expect(directResult!.suffix).toBe('.webp');
		expect(directResult!.blob.type).toBe('image/webp');
		expect(createBitmapSpy).toHaveBeenCalledTimes(1);
		expect(toBlobMimes).toEqual(['image/webp']);
		expect(fillTexts).toContain('PakkiCam');
		expect(arrayBufferSpy).not.toHaveBeenCalled();

		toBlobMimes.length = 0;
		const pngResult = await preprocessPakkiUploadItem({ ...item, compressionLevel: 0 }, new AbortController().signal, () => {}, { watermarkAvailable: true });
		expect(pngResult?.suffix).toBe('.png');
		expect(pngResult?.blob.type).toBe('image/png');
		expect(toBlobMimes).toEqual(['image/png']);
	});
});
