/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createApp } from 'vue';
import {
	getMediaPreprocessConcurrency,
	hasImagePrivacyMetadata,
	interpolateImageFrameText,
	isImageBlobAnimated,
	readImageFrameExif,
	resetWebpEncodeSupportForTest,
	resizeAndCompressImageBlob,
	resizeAndCompressImageSource,
} from '@@/js/image-upload-preprocess.js';
import { useUploader } from '@/composables/use-uploader.js';
import type { UploaderItem } from '@/composables/use-uploader.js';
import { prefer } from '@/preferences.js';

const mocks = vi.hoisted(() => ({
	compressImage: null as ((...args: unknown[]) => Promise<Blob>) | null,
	webpSupported: false,
	user: { policies: { watermarkAvailable: false } },
	renderWatermark: vi.fn(),
	destroyWatermark: vi.fn(),
	initializeConversion: vi.fn(),
	disposeInput: vi.fn(),
	cropImageFile: vi.fn(),
	uploadFile: vi.fn(),
}));

vi.mock('@@/js/image-upload-preprocess.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@@/js/image-upload-preprocess.js')>();
	return {
		...actual,
		isWebpEncodeSupported: () => mocks.webpSupported,
		resizeAndCompressImageBlob: (...args: Parameters<typeof actual.resizeAndCompressImageBlob>) => (
			mocks.compressImage ? mocks.compressImage(...args) : actual.resizeAndCompressImageBlob(...args)
		),
	};
});
vi.mock('@/i.js', () => ({ ensureSignin: () => mocks.user }));
vi.mock('@/utility/drive.js', () => ({ uploadFile: mocks.uploadFile, UploadAbortedError: class extends Error {} }));
vi.mock('@/utility/lightbox.js', () => ({ isPreviewable: () => false, getType: vi.fn() }));
vi.mock('@/os.js', () => ({ cropImageFile: mocks.cropImageFile }));
vi.mock('@/utility/watermark/WatermarkRenderer.js', () => ({
	WatermarkRenderer: class {
		render = mocks.renderWatermark;
		destroy = mocks.destroyWatermark;
	},
}));
vi.mock('mediabunny', () => ({
	BlobSource: class {},
	Input: class { dispose = mocks.disposeInput; },
	Output: class {
		target: { buffer: ArrayBuffer };
		format: { mimeType: string };
		constructor(options: { target: { buffer: ArrayBuffer }; format: { mimeType: string } }) {
			this.target = options.target;
			this.format = options.format;
		}
	},
	BufferTarget: class { buffer = new ArrayBuffer(5); },
	Mp4OutputFormat: class { mimeType = 'video/mp4'; },
	Conversion: { init: mocks.initializeConversion },
	ALL_FORMATS: [],
	QUALITY_VERY_HIGH: 1,
	QUALITY_MEDIUM: 2,
	QUALITY_VERY_LOW: 3,
}));

const allocatedUrls = new Set<string>();
const cleanups: (() => void)[] = [];
let nextUrl = 0;

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason: unknown) => void;
	const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
	return { promise, resolve, reject };
}

function bitmap() {
	return { width: 4000, height: 3000, close: vi.fn() } as unknown as ImageBitmap;
}

function mountUploader() {
	let uploader!: ReturnType<typeof useUploader>;
	const app = createApp({
		setup() {
			uploader = useUploader();
			return () => null;
		},
	});
	app.mount(document.createElement('div'));
	cleanups.push(() => app.unmount());
	return uploader;
}

function compressionActions(uploader: ReturnType<typeof useUploader>, item: UploaderItem) {
	const entry = uploader.getMenu(item).find(x => typeof x === 'object' && x !== null && 'icon' in x && x.icon === 'ti ti-leaf');
	return (entry as { children: { action?: () => void }[] }).children.filter(x => x.action).map(x => x.action!);
}

beforeEach(() => {
	allocatedUrls.clear();
	mocks.compressImage = null;
	mocks.webpSupported = false;
	resetWebpEncodeSupportForTest();
	mocks.user.policies.watermarkAvailable = false;
	mocks.renderWatermark.mockResolvedValue(undefined);
	Object.assign(prefer.s, {
		keepOriginalFilename: true,
		defaultImageCompressionLevel: 0,
		defaultVideoCompressionLevel: 0,
		imageFramePresets: [],
		watermarkPresets: [],
	});
	vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
		const url = `blob:upload-${nextUrl++}`;
		allocatedUrls.add(url);
		return url;
	});
	vi.spyOn(URL, 'revokeObjectURL').mockImplementation(url => { allocatedUrls.delete(url); });
	vi.stubGlobal('createImageBitmap', vi.fn().mockImplementation(async () => bitmap()));
});

afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	mocks.compressImage = null;
	mocks.webpSupported = false;
	resetWebpEncodeSupportForTest();
	mocks.renderWatermark.mockReset();
	mocks.destroyWatermark.mockReset();
	mocks.initializeConversion.mockReset();
	mocks.disposeInput.mockReset();
});

describe('uploader preprocessing lifecycle', () => {
	test.each(['remove', 'reset', 'dispose'] as const)('does not recreate URLs after %s during image decode', async (operation) => {
		mocks.user.policies.watermarkAvailable = true;
		Object.assign(prefer.s, { defaultWatermarkPresetId: 'watermark', watermarkPresets: [{ id: 'watermark', layers: [] }] });
		const decoding = deferred<ImageBitmap>();
		vi.mocked(createImageBitmap).mockReturnValueOnce(decoding.promise);
		const uploader = mountUploader();
		uploader.addFiles([new File(['image'], 'large.jpg', { type: 'image/jpeg' })]);
		const item = uploader.items.value[0];
		await vi.waitFor(() => expect(createImageBitmap).toHaveBeenCalledOnce());
		if (operation === 'remove') uploader.removeItem(item);
		else uploader[operation]();
		expect(allocatedUrls.size).toBe(0);

		const decoded = bitmap();
		decoding.resolve(decoded);
		await vi.waitFor(() => expect(decoded.close).toHaveBeenCalledOnce());
		expect(uploader.items.value).toHaveLength(0);
		expect(allocatedUrls.size).toBe(0);
	});

	test('only the newest preprocessing run can replace the file and its metadata', async () => {
		const uploader = mountUploader();
		uploader.addFiles([new File(['original image'], 'large.jpg', { type: 'image/jpeg' })]);
		const item = uploader.items.value[0];
		await vi.waitFor(() => expect(item.preprocessing).toBe(false));
		vi.mocked(createImageBitmap).mockClear();
		const actions = compressionActions(uploader, item);
		const older = deferred<Blob>();
		const newer = deferred<Blob>();
		const compressSpy = vi.fn<() => Promise<Blob>>().mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
		mocks.compressImage = compressSpy;
		actions[1]();
		await vi.waitFor(() => expect(compressSpy).toHaveBeenCalledTimes(1));
		actions[3]();
		await vi.waitFor(() => expect(compressSpy).toHaveBeenCalledTimes(2));
		const newestResult = new Blob(['new'], { type: 'image/jpeg' });
		newer.resolve(newestResult);
		await vi.waitFor(() => expect(item.preprocessing).toBe(false));
		const currentUrl = item.objectUrl;
		older.resolve(new Blob(['old-data'], { type: 'image/jpeg' }));
		await new Promise(resolve => window.setTimeout(resolve, 0));
		expect(createImageBitmap).not.toHaveBeenCalled();
		expect(item.preprocessedFile).toBe(newestResult);
		expect(item.compressedSize).toBe(3);
		expect(item.objectUrl).toBe(currentUrl);
		expect(allocatedUrls.size).toBe(1);
	});

	test('aborting a running compression preserves the previous result and releases its bitmap', async () => {
		const uploader = mountUploader();
		uploader.addFiles([new File(['original image'], 'large.jpg', { type: 'image/jpeg' })]);
		const item = uploader.items.value[0];
		await vi.waitFor(() => expect(item.preprocessing).toBe(false));
		vi.mocked(createImageBitmap).mockClear();
		const originalUrl = item.objectUrl;
		const originalFile = item.preprocessedFile;
		const compression = deferred<Blob>();
		const compressSpy = vi.fn<() => Promise<Blob>>().mockReturnValueOnce(compression.promise);
		mocks.compressImage = compressSpy;
		compressionActions(uploader, item)[1]();
		await vi.waitFor(() => expect(compressSpy).toHaveBeenCalledOnce());
		uploader.abortAll();
		compression.resolve(new Blob(['new'], { type: 'image/jpeg' }));
		await new Promise(resolve => window.setTimeout(resolve, 0));
		expect(createImageBitmap).not.toHaveBeenCalled();
		expect(item.objectUrl).toBe(originalUrl);
		expect(item.preprocessedFile).toBe(originalFile);
		expect(allocatedUrls.size).toBe(1);
		expect(item.preprocessing).toBe(false);
	});

	test('releases the renderer and bitmap if canvas export fails', async () => {
		mocks.user.policies.watermarkAvailable = true;
		Object.assign(prefer.s, { defaultWatermarkPresetId: 'watermark', watermarkPresets: [{ id: 'watermark', layers: [] }] });
		const decoded = bitmap();
		vi.mocked(createImageBitmap).mockResolvedValueOnce(decoded);
		vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(callback => callback(null));
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const uploader = mountUploader();
		uploader.addFiles([new File(['image'], 'large.jpg', { type: 'image/jpeg' })]);
		const item = uploader.items.value[0];
		await vi.waitFor(() => expect(item.preprocessing).toBe(false));
		expect(error).toHaveBeenCalledOnce();
		expect(mocks.destroyWatermark).toHaveBeenCalledOnce();
		expect(decoded.close).toHaveBeenCalledOnce();
		expect(allocatedUrls.size).toBe(1);
	});

	test('cancels a video conversion that initializes after disposal', async () => {
		Object.assign(prefer.s, { defaultVideoCompressionLevel: 1 });
		const initialized = deferred<{ execute: () => Promise<void>; cancel: () => Promise<void> }>();
		mocks.initializeConversion.mockReturnValueOnce(initialized.promise);
		const uploader = mountUploader();
		uploader.addFiles([new File(['video'], 'large.mp4', { type: 'video/mp4' })]);
		await vi.waitFor(() => expect(mocks.initializeConversion).toHaveBeenCalledOnce());
		uploader.dispose();
		const conversion = { execute: vi.fn().mockResolvedValue(undefined), cancel: vi.fn().mockResolvedValue(undefined) };
		initialized.resolve(conversion);
		await vi.waitFor(() => expect(mocks.disposeInput).toHaveBeenCalledOnce());
		expect(conversion.cancel).toHaveBeenCalledOnce();
		expect(conversion.execute).not.toHaveBeenCalled();
		expect(allocatedUrls.size).toBe(0);
	});

	test('commits successful video conversions and disposes their input', async () => {
		Object.assign(prefer.s, { defaultVideoCompressionLevel: 1 });
		const conversion = { execute: vi.fn().mockResolvedValue(undefined), cancel: vi.fn().mockResolvedValue(undefined) };
		mocks.initializeConversion.mockResolvedValueOnce(conversion);
		const uploader = mountUploader();
		uploader.addFiles([new File(['original video'], 'large.mov', { type: 'video/quicktime' })]);
		const item = uploader.items.value[0];
		await vi.waitFor(() => expect(item.preprocessing).toBe(false));
		expect(conversion.execute).toHaveBeenCalledOnce();
		expect(conversion.cancel).not.toHaveBeenCalled();
		expect(mocks.disposeInput).toHaveBeenCalledOnce();
		expect(item.preprocessedFile?.type).toBe('video/mp4');
		expect(item.preprocessedFile?.size).toBe(5);
		expect(item.compressedSize).toBe(5);
		expect(item.suffix).toBe('.mp4');
		expect(allocatedUrls.size).toBe(1);
	});

	test('clears stale preprocessed image on crop so aborting preprocessing uploads the cropped file', async () => {
		const original = new File(['ORIGINAL'], 'photo.jpg', { type: 'image/jpeg' });
		const cropped = new File(['CROPPED'], 'cropped.jpg', { type: 'image/jpeg' });
		const decodingAfterCrop = deferred<ImageBitmap>();
		vi.mocked(createImageBitmap).mockResolvedValueOnce(bitmap()).mockReturnValueOnce(decodingAfterCrop.promise);
		mocks.cropImageFile.mockResolvedValueOnce(cropped);
		mocks.uploadFile.mockReset().mockReturnValue({
			filePromise: Promise.resolve({ id: 'uploaded-cropped' }),
			abort: vi.fn(),
		});

		const uploader = mountUploader();
		uploader.addFiles([original]);
		const current = () => uploader.items.value[0];
		await vi.waitFor(() => expect(current().preprocessing).toBe(false));
		expect(current().preprocessedFile).toBe(original);

		const editMenu = uploader.getMenu(current()).find(x => typeof x === 'object' && x !== null && 'icon' in x && x.icon === 'ti ti-photo-edit') as unknown as { children: { icon: string; action: () => Promise<void> }[] };
		await editMenu.children.find(x => x.icon === 'ti ti-crop')!.action();
		const stopEntry = uploader.getMenu(current()).find(x => typeof x === 'object' && x !== null && 'icon' in x && x.icon === 'ti ti-player-stop') as unknown as { action: () => void };
		stopEntry.action();
		decodingAfterCrop.resolve(bitmap());
		await vi.waitFor(() => expect(current().preprocessing).toBe(false));

		expect(current().file).toBe(cropped);
		expect(current().preprocessedFile).toBeNull();
		await uploader.upload();
		expect(mocks.uploadFile).toHaveBeenCalledWith(cropped, expect.any(Object));
	});
});

function writeUint32BE(target: Uint8Array, offset: number, value: number): void {
	new DataView(target.buffer, target.byteOffset, target.byteLength).setUint32(offset, value, false);
}

function writeUint32LE(target: Uint8Array, offset: number, value: number): void {
	new DataView(target.buffer, target.byteOffset, target.byteLength).setUint32(offset, value, true);
}

function writeAscii(target: Uint8Array, offset: number, text: string): void {
	for (let i = 0; i < text.length; i++) {
		target[offset + i] = text.charCodeAt(i);
	}
}

function buildGuardedBlob(bytes: Uint8Array, type: string) {
	const raw = new Blob([bytes as unknown as BlobPart], { type });
	let totalSlicedBytes = 0;
	let maxSliceBytes = 0;
	let rootArrayBufferCalls = 0;
	const blob = {
		size: raw.size,
		type: raw.type,
		arrayBuffer() {
			rootArrayBufferCalls += 1;
			throw new Error('full arrayBuffer forbidden');
		},
		slice(start?: number, end?: number, contentType?: string) {
			const s = Math.max(0, start ?? 0);
			const endPos = Math.min(raw.size, end ?? raw.size);
			const len = Math.max(0, endPos - s);
			totalSlicedBytes += len;
			if (len > maxSliceBytes) maxSliceBytes = len;
			return raw.slice(s, endPos, contentType);
		},
	} as unknown as Blob;
	return {
		blob,
		stats: () => ({ totalSlicedBytes, maxSliceBytes, rootArrayBufferCalls }),
	};
}

function buildJpegWithSegment(marker: number, options?: { prefixApp2Len?: number; fillBytes?: boolean }): Uint8Array {
	const prefixLen = options?.prefixApp2Len ?? 0;
	const extraFill = options?.fillBytes ? 3 : 0;
	const prefixChunk = prefixLen > 0 ? 2 + 2 + prefixLen : 0;
	const segChunk = marker === 0 ? 0 : 2 + extraFill + 2 + 6;
	const out = new Uint8Array(2 + prefixChunk + segChunk + 2);
	out[0] = 0xff;
	out[1] = 0xd8;
	let pos = 2;
	if (prefixLen > 0) {
		out[pos] = 0xff;
		out[pos + 1] = 0xe2;
		const app2SegLen = prefixLen + 2;
		out[pos + 2] = (app2SegLen >> 8) & 0xff;
		out[pos + 3] = app2SegLen & 0xff;
		pos += 2 + app2SegLen;
	}
	if (marker !== 0) {
		out[pos] = 0xff;
		pos += 1;
		for (let i = 0; i < extraFill; i++) {
			out[pos++] = 0xff;
		}
		out[pos++] = marker;
		out[pos++] = 0x00;
		out[pos++] = 0x08;
		writeAscii(out, pos, 'META00');
		pos += 6;
	}
	out[pos] = 0xff;
	out[pos + 1] = 0xda;
	return out;
}

function buildWebpContainer(chunks: Array<{ fourCc: string; payloadSize: number; firstByte?: number }>): Uint8Array {
	const bodySize = chunks.reduce((acc, c) => acc + 8 + c.payloadSize + (c.payloadSize & 1), 0);
	const out = new Uint8Array(12 + bodySize);
	writeAscii(out, 0, 'RIFF');
	writeUint32LE(out, 4, 4 + bodySize);
	writeAscii(out, 8, 'WEBP');
	let pos = 12;
	for (const chunk of chunks) {
		writeAscii(out, pos, chunk.fourCc);
		writeUint32LE(out, pos + 4, chunk.payloadSize);
		if (chunk.firstByte !== undefined && chunk.payloadSize > 0) {
			out[pos + 8] = chunk.firstByte;
		}
		pos += 8 + chunk.payloadSize + (chunk.payloadSize & 1);
	}
	return out;
}

function buildPngContainer(chunks: Array<{ type: string; payloadSize: number }>): Uint8Array {
	const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
	const bodySize = chunks.reduce((acc, c) => acc + 8 + c.payloadSize + 4, 0);
	const out = new Uint8Array(sig.byteLength + bodySize);
	out.set(sig, 0);
	let pos = sig.byteLength;
	for (const chunk of chunks) {
		writeUint32BE(out, pos, chunk.payloadSize);
		writeAscii(out, pos + 4, chunk.type);
		pos += 8 + chunk.payloadSize + 4;
	}
	return out;
}

describe('shared image upload preprocess primitives and Classic integration', () => {
	test('scans privacy metadata via bounded Blob.slice windows under 4KB without calling root arrayBuffer', async () => {
		for (const marker of [0xe1, 0xed, 0xfe]) {
			const guarded = buildGuardedBlob(buildJpegWithSegment(marker, { prefixApp2Len: 60_000, fillBytes: true }), 'image/jpeg');
			expect(await hasImagePrivacyMetadata(guarded.blob)).toBe(true);
			expect(guarded.stats().rootArrayBufferCalls).toBe(0);
			expect(guarded.stats().maxSliceBytes).toBeLessThanOrEqual(256);
			expect(guarded.stats().totalSlicedBytes).toBeLessThan(4096);
		}
		const cleanJpeg = buildGuardedBlob(buildJpegWithSegment(0), 'image/jpeg');
		expect(await hasImagePrivacyMetadata(cleanJpeg.blob)).toBe(false);
		expect(cleanJpeg.stats().rootArrayBufferCalls).toBe(0);

		for (const fourCc of ['EXIF', 'XMP ']) {
			const guarded = buildGuardedBlob(buildWebpContainer([
				{ fourCc: 'VP8 ', payloadSize: 80_000 },
				{ fourCc, payloadSize: 16 },
			]), 'image/webp');
			expect(await hasImagePrivacyMetadata(guarded.blob)).toBe(true);
			expect(guarded.stats().rootArrayBufferCalls).toBe(0);
			expect(guarded.stats().maxSliceBytes).toBeLessThanOrEqual(256);
			expect(guarded.stats().totalSlicedBytes).toBeLessThan(4096);
		}
		const cleanWebp = buildGuardedBlob(buildWebpContainer([{ fourCc: 'VP8 ', payloadSize: 32 }]), 'image/webp');
		expect(await hasImagePrivacyMetadata(cleanWebp.blob)).toBe(false);

		for (const type of ['eXIf', 'tEXt', 'zTXt', 'iTXt']) {
			const guarded = buildGuardedBlob(buildPngContainer([
				{ type: 'IHDR', payloadSize: 13 },
				{ type: 'IDAT', payloadSize: 80_000 },
				{ type, payloadSize: 16 },
				{ type: 'IEND', payloadSize: 0 },
			]), 'image/png');
			expect(await hasImagePrivacyMetadata(guarded.blob)).toBe(true);
			expect(guarded.stats().rootArrayBufferCalls).toBe(0);
			expect(guarded.stats().maxSliceBytes).toBeLessThanOrEqual(256);
			expect(guarded.stats().totalSlicedBytes).toBeLessThan(4096);
		}
		const cleanPng = buildGuardedBlob(buildPngContainer([
			{ type: 'IHDR', payloadSize: 13 },
			{ type: 'IDAT', payloadSize: 32 },
			{ type: 'IEND', payloadSize: 0 },
		]), 'image/png');
		expect(await hasImagePrivacyMetadata(cleanPng.blob)).toBe(false);
	});

	test('detects animated WebP with ICCP preceding ANIM/ANMF even when VP8X animation flag is unset', async () => {
		const animWithFlag = buildWebpContainer([
			{ fourCc: 'VP8X', payloadSize: 10, firstByte: 0x22 },
			{ fourCc: 'ICCP', payloadSize: 600 },
			{ fourCc: 'ANIM', payloadSize: 6 },
		]);
		const animWithoutFlag = buildWebpContainer([
			{ fourCc: 'VP8X', payloadSize: 10, firstByte: 0x20 },
			{ fourCc: 'ICCP', payloadSize: 600 },
			{ fourCc: 'ANMF', payloadSize: 24 },
		]);
		const staticWithIccp = buildWebpContainer([
			{ fourCc: 'VP8X', payloadSize: 10, firstByte: 0x20 },
			{ fourCc: 'ICCP', payloadSize: 600 },
			{ fourCc: 'VP8 ', payloadSize: 32 },
		]);
		expect(await isImageBlobAnimated(new Blob([animWithFlag as unknown as BlobPart], { type: 'image/webp' }))).toBe(true);
		expect(await isImageBlobAnimated(new Blob([animWithoutFlag as unknown as BlobPart], { type: 'image/webp' }))).toBe(true);
		expect(await isImageBlobAnimated(new Blob([staticWithIccp as unknown as BlobPart], { type: 'image/webp' }))).toBe(false);
	});

	test('locks concurrency to 1 and caps canvases to 16MP on iOS and desktop-class iPadOS', async () => {
		const origDeviceMemory = Object.getOwnPropertyDescriptor(window.navigator, 'deviceMemory');
		delete (window.navigator as Navigator & { deviceMemory?: number }).deviceMemory;
		vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)');
		expect(getMediaPreprocessConcurrency()).toBe(1);

		vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)');
		vi.spyOn(window.navigator, 'platform', 'get').mockReturnValue('MacIntel');
		vi.spyOn(window.navigator, 'maxTouchPoints', 'get').mockReturnValue(5);
		expect(getMediaPreprocessConcurrency()).toBe(1);

		const createdCanvases: HTMLCanvasElement[] = [];
		const observedDimensions: Array<{ width: number; height: number }> = [];
		const origCreateElement = window.document.createElement.bind(window.document);
		vi.spyOn(window.document, 'createElement').mockImplementation(((tagName: string) => {
			const el = origCreateElement(tagName);
			if (tagName.toLowerCase() === 'canvas') createdCanvases.push(el as HTMLCanvasElement);
			return el;
		}) as typeof window.document.createElement);
		vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((ctxId: string) => (
			ctxId === '2d'
				? { imageSmoothingEnabled: true, imageSmoothingQuality: 'high', drawImage: vi.fn() } as unknown as CanvasRenderingContext2D
				: null
		));
		vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, cb: BlobCallback, mime?: string) {
			observedDimensions.push({ width: this.width, height: this.height });
			for (const c of createdCanvases.slice(0, -1)) {
				expect(c.width).toBe(0);
				expect(c.height).toBe(0);
			}
			cb(new Blob(['ok'], { type: mime ?? 'image/jpeg' }));
		});

		const decoded = { width: 6000, height: 4000, close: vi.fn() } as unknown as ImageBitmap;
		vi.mocked(createImageBitmap).mockResolvedValueOnce(decoded);
		await resizeAndCompressImageBlob(new Blob(['huge'], { type: 'image/jpeg' }), {
			maxWidth: 6000,
			maxHeight: 4000,
			mimeType: 'image/jpeg',
			quality: 0.8,
		});
		expect(decoded.close).toHaveBeenCalledTimes(1);
		expect(observedDimensions.every((d) => d.width * d.height <= 16_777_216)).toBe(true);
		expect(createdCanvases.every((c) => c.width === 0 && c.height === 0)).toBe(true);

		let active = 0;
		let maxActive = 0;
		const queue: Array<() => void> = [];
		mocks.compressImage = () => {
			active += 1;
			maxActive = Math.max(maxActive, active);
			return new Promise<Blob>((resolve) => {
				queue.push(() => {
					active -= 1;
					resolve(new Blob(['s'], { type: 'image/jpeg' }));
				});
			});
		};
		Object.assign(prefer.s, { defaultImageCompressionLevel: 1 });
		const uploader = mountUploader();
		uploader.addFiles([
			new File([new Uint8Array(100)], '1.jpg', { type: 'image/jpeg' }),
			new File([new Uint8Array(100)], '2.jpg', { type: 'image/jpeg' }),
		]);
		await vi.waitFor(() => expect(queue).toHaveLength(1));
		expect(maxActive).toBe(1);
		while (queue.length > 0) {
			queue.shift()!();
			await new Promise((r) => window.setTimeout(r, 10));
		}
		expect(maxActive).toBe(1);
		if (origDeviceMemory) Object.defineProperty(window.navigator, 'deviceMemory', origDeviceMemory);
	});

	test('falls back to JPEG on Safari WebP MIME mismatch and avoids WebP inflation and negative compression ratios while stripping EXIF', async () => {
		vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((ctxId: string) => (
			ctxId === '2d'
				? { imageSmoothingEnabled: true, imageSmoothingQuality: 'high', drawImage: vi.fn() } as unknown as CanvasRenderingContext2D
				: null
		));
		const toBlobCalls: Array<{ mime?: string; quality?: number }> = [];
		vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, cb: BlobCallback, mime?: string, quality?: number) {
			toBlobCalls.push({ mime, quality });
			if (mime === 'image/webp') {
				cb(new Blob(['0123456789012345678901234567890123456789'], { type: 'image/png' }));
			} else {
				cb(new Blob(['0123456789012345678901234567890123456789'], { type: mime ?? 'image/jpeg' }));
			}
		});

		Object.assign(prefer.s, { defaultImageCompressionLevel: 2 });
		mocks.webpSupported = true;
		const uploader = mountUploader();

		const cleanSmallWebp = new File([buildWebpContainer([{ fourCc: 'VP8 ', payloadSize: 8 }]) as unknown as BlobPart], 'clean.webp', { type: 'image/webp' });
		uploader.addFiles([cleanSmallWebp]);
		await vi.waitFor(() => expect(uploader.items.value[0].preprocessing).toBe(false));
		expect(toBlobCalls).toEqual([
			{ mime: 'image/webp', quality: 0.85 },
			{ mime: 'image/jpeg', quality: 0.8 },
		]);
		expect(uploader.items.value[0].preprocessedFile?.type).toBe('image/jpeg');
		expect(uploader.items.value[0].suffix).toBe('.jpg');
		expect(uploader.items.value[0].compressedSize).toBeNull();

		vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb: BlobCallback, mime?: string) => {
			cb(new Blob([new Uint8Array(64)], { type: mime ?? 'image/webp' }));
		});
		const keptWebp = new File([buildWebpContainer([{ fourCc: 'VP8 ', payloadSize: 8 }]) as unknown as BlobPart], 'small.webp', { type: 'image/webp' });
		uploader.addFiles([keptWebp]);
		await vi.waitFor(() => expect(uploader.items.value[1].preprocessing).toBe(false));
		expect(uploader.items.value[1].preprocessedFile).toBe(keptWebp);
		expect(uploader.items.value[1].suffix).toBe('');
		expect(uploader.items.value[1].compressedSize).toBeNull();

		const tinyExifJpeg = new File([buildJpegWithSegment(0xe1) as unknown as BlobPart], 'gps.jpg', { type: 'image/jpeg' });
		uploader.addFiles([tinyExifJpeg]);
		await vi.waitFor(() => expect(uploader.items.value[2].preprocessing).toBe(false));
		expect(uploader.items.value[2].preprocessedFile).not.toBe(tinyExifJpeg);
		expect(uploader.items.value[2].preprocessedFile?.type).toBe('image/webp');
		expect(uploader.items.value[2].suffix).toBe('.webp');
		expect(uploader.items.value[2].compressedSize).toBeNull();

		const bigExifJpeg = new File([buildJpegWithSegment(0xe1, { prefixApp2Len: 4000 }) as unknown as BlobPart], 'big.jpg', { type: 'image/jpeg' });
		uploader.addFiles([bigExifJpeg]);
		await vi.waitFor(() => expect(uploader.items.value[3].preprocessing).toBe(false));
		expect(uploader.items.value[3].compressedSize).toBe(64);
		expect(uploader.items.value[3].suffix).toBe('.webp');
	});

	function buildTiffExif(options: {
		littleEndian: boolean;
		model: string;
		dateTime: string;
		lensModel: string;
		focal: [number, number];
		focal35: number;
		exposure: [number, number];
		fNumber: [number, number];
		iso: number;
		lat: [[number, number], [number, number], [number, number]];
		lon: [[number, number], [number, number], [number, number]];
		signedRationals?: boolean;
	}): Uint8Array {
		const le = options.littleEndian;
		const encoder = new TextEncoder();
		const chunks: number[] = [];
		const pushBytes = (arr: Uint8Array) => {
			const start = chunks.length;
			for (let i = 0; i < arr.length; i++) chunks.push(arr[i]!);
			return start;
		};
		const alloc = (len: number) => {
			const start = chunks.length;
			for (let i = 0; i < len; i++) chunks.push(0);
			return start;
		};
		const setU16 = (pos: number, val: number) => {
			const buf = new ArrayBuffer(2);
			new DataView(buf).setUint16(0, val, le);
			const b = new Uint8Array(buf);
			chunks[pos] = b[0]!;
			chunks[pos + 1] = b[1]!;
		};
		const setU32 = (pos: number, val: number) => {
			const buf = new ArrayBuffer(4);
			new DataView(buf).setUint32(0, val, le);
			const b = new Uint8Array(buf);
			for (let i = 0; i < 4; i++) chunks[pos + i] = b[i]!;
		};
		const setRational = (pos: number, num: number, den: number) => {
			const buf = new ArrayBuffer(8);
			const v = new DataView(buf);
			if (options.signedRationals) {
				v.setInt32(0, num, le);
				v.setInt32(4, den, le);
			} else {
				v.setUint32(0, num, le);
				v.setUint32(4, den, le);
			}
			const b = new Uint8Array(buf);
			for (let i = 0; i < 8; i++) chunks[pos + i] = b[i]!;
		};
		const pushAscii = (str: string) => {
			const raw = encoder.encode(`${str}\0`);
			return { offset: pushBytes(raw), count: raw.length };
		};
		const writeEntry = (pos: number, tag: number, type: number, count: number, valueOrOffset: number, inlineU16 = false) => {
			setU16(pos, tag);
			setU16(pos + 2, type);
			setU32(pos + 4, count);
			if (inlineU16) setU16(pos + 8, valueOrOffset);
			else setU32(pos + 8, valueOrOffset);
		};

		alloc(8);
		chunks[0] = le ? 0x49 : 0x4d;
		chunks[1] = le ? 0x49 : 0x4d;
		setU16(2, 0x002a);
		setU32(4, 8);

		const ifd0 = alloc(2 + 3 * 12 + 4);
		const exifIfd = alloc(2 + 7 * 12 + 4);
		const gpsIfd = alloc(2 + 2 * 12 + 4);
		setU16(ifd0, 3);
		setU16(exifIfd, 7);
		setU16(gpsIfd, 2);

		const modelRef = pushAscii(options.model);
		const dateRef = pushAscii(options.dateTime);
		const lensRef = pushAscii(options.lensModel);
		const ratType = options.signedRationals ? 10 : 5;
		const focalPos = alloc(8);
		setRational(focalPos, options.focal[0], options.focal[1]);
		const expPos = alloc(8);
		setRational(expPos, options.exposure[0], options.exposure[1]);
		const fNumPos = alloc(8);
		setRational(fNumPos, options.fNumber[0], options.fNumber[1]);
		const latPos = alloc(24);
		for (let i = 0; i < 3; i++) setRational(latPos + i * 8, options.lat[i]![0], options.lat[i]![1]);
		const lonPos = alloc(24);
		for (let i = 0; i < 3; i++) setRational(lonPos + i * 8, options.lon[i]![0], options.lon[i]![1]);

		writeEntry(ifd0 + 2, 0x0110, 2, modelRef.count, modelRef.offset);
		writeEntry(ifd0 + 2 + 12, 0x8769, 4, 1, exifIfd);
		writeEntry(ifd0 + 2 + 24, 0x8825, 4, 1, gpsIfd);

		writeEntry(exifIfd + 2, 0x9003, 2, dateRef.count, dateRef.offset);
		writeEntry(exifIfd + 2 + 12, 0xa434, 2, lensRef.count, lensRef.offset);
		writeEntry(exifIfd + 2 + 24, 0x920a, ratType, 1, focalPos);
		writeEntry(exifIfd + 2 + 36, 0xa405, 3, 1, options.focal35, true);
		writeEntry(exifIfd + 2 + 48, 0x829a, ratType, 1, expPos);
		writeEntry(exifIfd + 2 + 60, 0x829d, ratType, 1, fNumPos);
		writeEntry(exifIfd + 2 + 72, 0x8827, 3, 1, options.iso, true);

		writeEntry(gpsIfd + 2, 0x0002, ratType, 3, latPos);
		writeEntry(gpsIfd + 2 + 12, 0x0004, ratType, 3, lonPos);

		return new Uint8Array(chunks);
	}

	function buildJpegWithExif(tiff: Uint8Array, opts?: { includeXmpFirst?: boolean; scanTailBytes?: number }): Uint8Array {
		const encoder = new TextEncoder();
		const xmpHeader = encoder.encode('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta/>');
		const xmpSegLen = 2 + xmpHeader.length;
		const exifPrefix = encoder.encode('Exif\0\0');
		const exifSegLen = 2 + exifPrefix.length + tiff.length;
		const tail = opts?.scanTailBytes ?? 0;
		const total = 2 + (opts?.includeXmpFirst ? 2 + xmpSegLen : 0) + 2 + exifSegLen + 2 + tail;
		const out = new Uint8Array(total);
		let pos = 0;
		out[pos++] = 0xff;
		out[pos++] = 0xd8;
		if (opts?.includeXmpFirst) {
			out[pos++] = 0xff;
			out[pos++] = 0xe1;
			out[pos++] = (xmpSegLen >> 8) & 0xff;
			out[pos++] = xmpSegLen & 0xff;
			out.set(xmpHeader, pos);
			pos += xmpHeader.length;
		}
		out[pos++] = 0xff;
		out[pos++] = 0xe1;
		out[pos++] = (exifSegLen >> 8) & 0xff;
		out[pos++] = exifSegLen & 0xff;
		out.set(exifPrefix, pos);
		pos += exifPrefix.length;
		out.set(tiff, pos);
		pos += tiff.length;
		out[pos++] = 0xff;
		out[pos++] = 0xda;
		return out;
	}

	test('reads all 10 EXIF tags across LE/BE JPEG, WebP, and PNG via bounded Blob.slice and skips pure XMP or corrupt TIFF', async () => {
		const leTiff = buildTiffExif({
			littleEndian: true,
			model: 'PariCam LE',
			dateTime: '2026:05:09 07:08:09',
			lensModel: 'Pari 35mm F1.4',
			focal: [350, 10],
			focal35: 52,
			exposure: [1, 250],
			fNumber: [14, 10],
			iso: 400,
			lat: [[35, 1], [39, 1], [36, 1]],
			lon: [[139, 1], [44, 1], [42, 1]],
		});
		const guardedLeJpeg = buildGuardedBlob(buildJpegWithExif(leTiff, { includeXmpFirst: true, scanTailBytes: 120_000 }), 'image/jpeg');
		const leParsed = await readImageFrameExif(guardedLeJpeg.blob);
		expect(guardedLeJpeg.stats().rootArrayBufferCalls).toBe(0);
		expect(guardedLeJpeg.stats().totalSlicedBytes).toBeLessThan(65_536);
		expect(leParsed).toEqual({
			Model: { description: 'PariCam LE' },
			DateTimeOriginal: { description: '2026:05:09 07:08:09' },
			LensModel: { description: 'Pari 35mm F1.4' },
			FocalLength: { description: '35 mm' },
			FocalLengthIn35mmFilm: { description: '52 mm' },
			ExposureTime: { description: '1/250' },
			FNumber: { description: 'f/1.4' },
			ISOSpeedRatings: { description: '400' },
			GPSLatitude: { description: String(35 + 39 / 60 + 36 / 3600) },
			GPSLongitude: { description: String(139 + 44 / 60 + 42 / 3600) },
		});

		const beTiff = buildTiffExif({
			littleEndian: false,
			signedRationals: true,
			model: 'PariCam BE',
			dateTime: '2026:12:30 14:05:06',
			lensModel: 'Macro 50mm',
			focal: [50, 1],
			focal35: 50,
			exposure: [1, 2],
			fNumber: [28, 10],
			iso: 800,
			lat: [[31, 1], [12, 1], [0, 1]],
			lon: [[121, 1], [28, 1], [12, 1]],
		});
		const beParsed = await readImageFrameExif(new Blob([buildJpegWithExif(beTiff) as unknown as BlobPart], { type: 'image/jpeg' }));
		expect(beParsed?.Model?.description).toBe('PariCam BE');
		expect(beParsed?.ExposureTime?.description).toBe('0.5');
		expect(beParsed?.FNumber?.description).toBe('f/2.8');
		expect(beParsed?.FocalLength?.description).toBe('50 mm');

		const webpPrefix = new TextEncoder().encode('Exif\0\0');
		const buildWebpWithPayload = (fourCc: string, payload: Uint8Array) => {
			const pad = payload.length & 1;
			const buf = new Uint8Array(12 + 8 + payload.length + pad);
			writeAscii(buf, 0, 'RIFF');
			writeUint32LE(buf, 4, 4 + 8 + payload.length + pad);
			writeAscii(buf, 8, 'WEBP');
			writeAscii(buf, 12, fourCc);
			writeUint32LE(buf, 16, payload.length);
			buf.set(payload, 20);
			return buf;
		};
		const prefixedWebpPayload = new Uint8Array(webpPrefix.length + leTiff.length);
		prefixedWebpPayload.set(webpPrefix, 0);
		prefixedWebpPayload.set(leTiff, webpPrefix.length);
		expect((await readImageFrameExif(new Blob([buildWebpWithPayload('EXIF', leTiff) as unknown as BlobPart], { type: 'image/webp' })))?.Model?.description).toBe('PariCam LE');
		expect((await readImageFrameExif(new Blob([buildWebpWithPayload('EXIF', prefixedWebpPayload) as unknown as BlobPart], { type: 'image/webp' })))?.Model?.description).toBe('PariCam LE');
		expect(await readImageFrameExif(new Blob([buildWebpWithPayload('XMP ', new TextEncoder().encode('<x:xmpmeta/>')) as unknown as BlobPart], { type: 'image/webp' }))).toBeNull();

		const buildPngWithPayload = (type: string, payload: Uint8Array) => {
			const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
			const buf = new Uint8Array(sig.length + 8 + payload.length + 4 + 12);
			buf.set(sig, 0);
			writeUint32BE(buf, 8, payload.length);
			writeAscii(buf, 12, type);
			buf.set(payload, 16);
			writeUint32BE(buf, 16 + payload.length + 4, 0);
			writeAscii(buf, 16 + payload.length + 8, 'IEND');
			return buf;
		};
		expect((await readImageFrameExif(new Blob([buildPngWithPayload('eXIf', leTiff) as unknown as BlobPart], { type: 'image/png' })))?.Model?.description).toBe('PariCam LE');
		expect((await readImageFrameExif(new Blob([buildPngWithPayload('eXIf', prefixedWebpPayload) as unknown as BlobPart], { type: 'image/png' })))?.Model?.description).toBe('PariCam LE');
		expect(await readImageFrameExif(new Blob([buildPngWithPayload('iTXt', new TextEncoder().encode('XML:com.adobe.xmp\0\0\0\0\0<x/>')) as unknown as BlobPart], { type: 'image/png' }))).toBeNull();
		expect(await readImageFrameExif(new Blob([buildPngWithPayload('eXIf', new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9])) as unknown as BlobPart], { type: 'image/png' }))).toBeNull();

		expect(interpolateImageFrameText('{year}/{0month}/{0day} {hour}:{0minute}:{0second} {camera_model} {camera_mm} {camera_f} {camera_s} {camera_iso}', {
			caption: 'Cap',
			filename: 'a.jpg',
			exif: leParsed,
		})).toBe('2026/05/09 7:08:09 PariCam LE 35 1.4 1/250 400');
		expect(interpolateImageFrameText('{year}/{0month}/{0day} {hour} {camera_model}', { exif: null })).toBe('2012/03/04 5 Example camera');
		expect(interpolateImageFrameText('{camera_model} {year}/{month}', { exif: {} })).toBe('? ????/??');
	});

	test('compresses watermark output canvas directly to WebP without intermediate PNG or second createImageBitmap', async () => {
		mocks.user.policies.watermarkAvailable = true;
		mocks.webpSupported = true;
		Object.assign(prefer.s, {
			defaultImageCompressionLevel: 2,
			defaultWatermarkPresetId: 'wm',
			watermarkPresets: [{ id: 'wm', layers: [] }],
		});
		const toBlobMimes: Array<string | undefined> = [];
		const drawnSources: unknown[] = [];
		vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((ctxId: string) => (
			ctxId === '2d'
				? {
					imageSmoothingEnabled: true,
					imageSmoothingQuality: 'high',
					drawImage: (src: unknown) => { drawnSources.push(src); },
				} as unknown as CanvasRenderingContext2D
				: null
		));
		vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb: BlobCallback, mime?: string) => {
			toBlobMimes.push(mime);
			cb(new Blob(['direct-webp'], { type: mime ?? 'image/webp' }));
		});

		const uploader = mountUploader();
		uploader.addFiles([new File([new Uint8Array(200_000)], 'shot.jpg', { type: 'image/jpeg' })]);
		await vi.waitFor(() => expect(uploader.items.value[0].preprocessing).toBe(false));

		expect(createImageBitmap).toHaveBeenCalledTimes(1);
		expect(toBlobMimes).toEqual(['image/webp']);
		expect(uploader.items.value[0].preprocessedFile?.type).toBe('image/webp');
		expect(uploader.items.value[0].suffix).toBe('.webp');
		expect(uploader.items.value[0].compressedSize).toBe(11);

		const webglSource = window.document.createElement('canvas');
		webglSource.width = 600;
		webglSource.height = 400;
		drawnSources.length = 0;
		let resolveToBlob!: () => void;
		vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb: BlobCallback, mime?: string) => {
			expect(drawnSources[0]).toBe(webglSource);
			expect(webglSource.width).toBe(600);
			expect(webglSource.height).toBe(400);
			resolveToBlob = () => cb(new Blob(['ok'], { type: mime ?? 'image/webp' }));
		});
		const task = resizeAndCompressImageSource(webglSource, {
			maxWidth: 1500,
			maxHeight: 1500,
			mimeType: 'image/webp',
			quality: 0.85,
		});
		expect(drawnSources[0]).toBe(webglSource);
		resolveToBlob();
		await task;
		expect(webglSource.width).toBe(600);
		expect(webglSource.height).toBe(400);
	});
});
