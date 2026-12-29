/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import * as telemetry from '@@/js/telemetry/index.js';
import { uploadFile, UploadAbortedError } from '@/utility/drive.js';
import { i18n } from '@/i18n.js';

const mocks = vi.hoisted(() => ({
	alert: vi.fn(),
	emit: vi.fn(),
	readAndCompressImage: vi.fn(),
	watermarkRender: vi.fn(),
	watermarkDestroy: vi.fn(),
	preferState: {
		keepOriginalFilename: false,
		defaultImageCompressionLevel: 1 as 0 | 1 | 2 | 3,
		defaultVideoCompressionLevel: 0 as 0 | 1 | 2 | 3,
		watermarkPresets: [] as Array<{ id: string; layers: unknown }>,
		defaultWatermarkPresetId: null as string | null,
		uploadFolder: null as string | null,
	},
	account: {
		token: 'test-token',
		alwaysMarkNsfw: false,
		policies: {
			maxFileSizeMb: 100,
			watermarkAvailable: true,
			alwaysMarkNsfw: false,
		},
	},
}));

vi.mock('@/os.js', () => ({ alert: mocks.alert }));
vi.mock('@/i.js', () => ({
	$i: mocks.account,
	ensureSignin: () => mocks.account,
}));
vi.mock('@/preferences.js', () => ({
	prefer: { s: mocks.preferState },
}));
vi.mock('@@/js/image-upload-preprocess.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@@/js/image-upload-preprocess.js')>();
	return {
		...actual,
		isWebpEncodeSupported: () => true,
		isImageBlobAnimated: async () => false,
		resizeAndCompressImageBlob: (...args: unknown[]) => mocks.readAndCompressImage(...args),
	};
});
vi.mock('@/utility/watermark/WatermarkRenderer.js', () => ({
	WatermarkRenderer: class MockWatermarkRenderer {
		render = mocks.watermarkRender;
		destroy = mocks.watermarkDestroy;
	},
}));
vi.mock('@/instance.js', () => ({ instance: { maxFileSize: 100 * 1024 * 1024 } }));
vi.mock('@/events.js', () => ({ globalEvents: { emit: mocks.emit } }));
vi.mock('@/stream.js', () => ({ useStream: vi.fn() }));

class MockXMLHttpRequest {
	static instances: MockXMLHttpRequest[] = [];
	status = 0;
	response = '';
	onload: ((event: ProgressEvent<XMLHttpRequest>) => void) | null = null;
	onerror: (() => void) | null = null;
	ontimeout: (() => void) | null = null;
	onabort: (() => void) | null = null;
	upload = { onprogress: null };
	open = vi.fn();
	send = vi.fn();
	abort = vi.fn(() => this.onabort?.());

	constructor() {
		MockXMLHttpRequest.instances.push(this);
	}

	respond(status: number, response: string) {
		this.status = status;
		this.response = response;
		this.onload?.({ target: this } as unknown as ProgressEvent<XMLHttpRequest>);
	}
}

function startUpload() {
	const upload = uploadFile(new File(['upload'], 'test.txt', { type: 'text/plain' }));
	return { ...upload, xhr: MockXMLHttpRequest.instances.at(-1)! };
}

beforeEach(() => {
	MockXMLHttpRequest.instances = [];
	mocks.alert.mockReset();
	mocks.emit.mockReset();
	vi.stubGlobal('XMLHttpRequest', MockXMLHttpRequest);
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('drive upload transport failures', () => {
	test('records one result and duration per attempted upload including late cancellation', async () => {
		const counter = vi.spyOn(telemetry, 'recordTelemetryCounter');
		const histogram = vi.spyOn(telemetry, 'recordTelemetryHistogram');
		try {
			for (const result of [200, 413, 502, 'error', 'timeout', 'cancel'] as const) {
				const { filePromise, abort, xhr } = startUpload();
				if (typeof result === 'number') xhr.respond(result, '{"id":"file"}');
				else if (result === 'cancel') abort();
				else xhr[result === 'error' ? 'onerror' : 'ontimeout']?.();
				if (result === 200) await expect(filePromise).resolves.toMatchObject({ id: 'file' });
				else await expect(filePromise).rejects.not.toBe(null);
				abort();
			}
			expect(counter.mock.calls.map(([name]) => name)).toEqual([
				'upload_ok', 'upload_fail', 'upload_4xx', 'upload_fail', 'upload_5xx',
				'upload_fail', 'upload_network', 'upload_stall', 'upload_cancel',
			]);
			expect(histogram).toHaveBeenCalledTimes(6);
			expect(histogram).toHaveBeenCalledWith('upload_duration_ms', 'global', expect.any(Number));
		} finally {
			counter.mockRestore();
			histogram.mockRestore();
		}
	});

	test.each(['error', 'timeout'] as const)('rejects a transport %s without retrying', async (event) => {
		const { filePromise, xhr } = startUpload();
		const rejected = expect(filePromise).rejects.toThrow(i18n.ts.serverIsDead);
		xhr[event === 'error' ? 'onerror' : 'ontimeout']?.();
		await rejected;
		expect(mocks.alert).toHaveBeenCalledOnce();
		expect(mocks.emit).not.toHaveBeenCalled();
		expect(xhr.send).toHaveBeenCalledOnce();
		expect(MockXMLHttpRequest.instances).toHaveLength(1);
	});

	test.each([
		[502, '<html>Bad Gateway</html>'],
		[504, '<html>Gateway Timeout</html>'],
		[200, '<html>Unexpected proxy page</html>'],
		[200, ''],
		[400, '{invalid JSON'],
	] as const)('rejects an invalid response with HTTP %i', async (status, response) => {
		const { filePromise, xhr } = startUpload();
		const rejected = expect(filePromise).rejects.toThrow(`HTTP ${status}`);
		expect(() => xhr.respond(status, response)).not.toThrow();
		await rejected;
		expect(mocks.alert).toHaveBeenCalledOnce();
		expect(mocks.emit).not.toHaveBeenCalled();
	});

	test.each(['null', 'true', '0', '"file"', '[]', '{}', '{"id":1}', '{"id":""}'])('rejects a success response that is not a drive file: %s', async (response) => {
		const { filePromise, xhr } = startUpload();
		const rejected = expect(filePromise).rejects.toThrow(i18n.ts.somethingHappened);
		expect(() => xhr.respond(200, response)).not.toThrow();
		await rejected;
		expect(mocks.alert).toHaveBeenCalledWith(expect.objectContaining({ text: `${i18n.ts.somethingHappened} (HTTP 200)` }));
		expect(mocks.emit).not.toHaveBeenCalled();
	});

	test('keeps the file-size error for an HTML 413 response', async () => {
		const { filePromise, xhr } = startUpload();
		const rejected = expect(filePromise).rejects.toBeUndefined();
		xhr.respond(413, '<html>Payload Too Large</html>');
		await rejected;
		expect(mocks.alert).toHaveBeenCalledWith(expect.objectContaining({ text: i18n.ts.cannotUploadBecauseExceedsFileSizeLimit }));
	});

	test('keeps the API error message for insufficient drive space', async () => {
		const { filePromise, xhr } = startUpload();
		const rejected = expect(filePromise).rejects.toBeUndefined();
		xhr.respond(400, JSON.stringify({ error: { id: 'd08dbc37-a6a9-463a-8c47-96c32ab5f064' } }));
		await rejected;
		expect(mocks.alert).toHaveBeenCalledWith(expect.objectContaining({ text: i18n.ts.cannotUploadBecauseNoFreeSpace }));
	});

	test('rejects a JSON null error response', async () => {
		const { filePromise, xhr } = startUpload();
		const rejected = expect(filePromise).rejects.toBeUndefined();
		expect(() => xhr.respond(500, 'null')).not.toThrow();
		await rejected;
		expect(mocks.alert).toHaveBeenCalledOnce();
	});

	test('preserves cancellation without showing an upload error', async () => {
		const { filePromise, abort, xhr } = startUpload();
		const rejected = expect(filePromise).rejects.toBeInstanceOf(UploadAbortedError);
		abort();
		await rejected;
		expect(xhr.abort).toHaveBeenCalledOnce();
		expect(mocks.alert).not.toHaveBeenCalled();
		expect(mocks.emit).not.toHaveBeenCalled();
	});

	test('resolves a successful upload and publishes its file', async () => {
		const { filePromise, xhr } = startUpload();
		const file = { id: 'uploaded-file', name: 'test.txt' };
		xhr.respond(200, JSON.stringify(file));
		await expect(filePromise).resolves.toEqual(file);
		expect(mocks.emit).toHaveBeenCalledExactlyOnceWith('driveFileCreated', file);
		expect(mocks.alert).not.toHaveBeenCalled();
	});
});

describe('useUploader image preprocessing memory and concurrency', () => {
	const origCreateImageBitmap = window.createImageBitmap;
	const origCreateObjectURL = window.URL.createObjectURL;
	const origRevokeObjectURL = window.URL.revokeObjectURL;
	const origDeviceMemory = Object.getOwnPropertyDescriptor(window.navigator, 'deviceMemory');
	const origToBlob = HTMLCanvasElement.prototype.toBlob;

	beforeEach(() => {
		mocks.readAndCompressImage.mockReset();
		mocks.watermarkRender.mockReset().mockResolvedValue(undefined);
		mocks.watermarkDestroy.mockReset();
		mocks.preferState.watermarkPresets = [];
		mocks.preferState.defaultWatermarkPresetId = null;
		mocks.preferState.defaultImageCompressionLevel = 1;
		window.URL.createObjectURL = vi.fn(() => 'blob:mock');
		window.URL.revokeObjectURL = vi.fn();
	});

	afterEach(() => {
		window.createImageBitmap = origCreateImageBitmap;
		window.URL.createObjectURL = origCreateObjectURL;
		window.URL.revokeObjectURL = origRevokeObjectURL;
		HTMLCanvasElement.prototype.toBlob = origToBlob;
		if (origDeviceMemory) {
			Object.defineProperty(window.navigator, 'deviceMemory', origDeviceMemory);
		} else {
			delete (window.navigator as Navigator & { deviceMemory?: number }).deviceMemory;
		}
	});

	async function settleQueue() {
		await new Promise((resolve) => setTimeout(resolve, 20));
		for (let i = 0; i < 6; i++) {
			await Promise.resolve();
		}
	}

	test('skips createImageBitmap without watermark, limits concurrency to 2, and skips removed queued items', async () => {
		const { useUploader } = await import('@/composables/use-uploader.js');
		const createBitmapSpy = vi.fn();
		window.createImageBitmap = createBitmapSpy;
		let active = 0;
		let maxActive = 0;
		const deferred: Array<{ resolve: (blob: Blob) => void }> = [];
		mocks.readAndCompressImage.mockImplementation(() => {
			active++;
			if (active > maxActive) maxActive = active;
			return new Promise<Blob>((resolve) => {
				deferred.push({
					resolve: (blob) => {
						active--;
						resolve(blob);
					},
				});
			});
		});

		const uploader = useUploader();
		const files = Array.from({ length: 6 }, (_, i) => new File([new Uint8Array(1000)], `img-${i}.jpg`, { type: 'image/jpeg' }));
		uploader.addFiles(files);
		await vi.waitFor(() => {
			expect(deferred).toHaveLength(2);
		});

		expect(createBitmapSpy).not.toHaveBeenCalled();
		expect(maxActive).toBe(2);
		expect(uploader.readyForUpload.value).toBe(false);

		const removedItem = uploader.items.value[4];
		uploader.removeItem(removedItem);

		while (deferred.length > 0) {
			const batch = deferred.splice(0);
			for (const entry of batch) {
				entry.resolve(new Blob([new Uint8Array(100)], { type: 'image/webp' }));
			}
			await settleQueue();
		}

		expect(mocks.readAndCompressImage).toHaveBeenCalledTimes(5);
		expect(createBitmapSpy).not.toHaveBeenCalled();
		expect(maxActive).toBe(2);
		expect(uploader.readyForUpload.value).toBe(true);
		uploader.dispose();
	});

	test('limits concurrency to 1 when navigator.deviceMemory <= 4', async () => {
		Object.defineProperty(window.navigator, 'deviceMemory', { configurable: true, value: 4 });
		const { useUploader } = await import('@/composables/use-uploader.js');
		let active = 0;
		let maxActive = 0;
		const deferred: Array<() => void> = [];
		mocks.readAndCompressImage.mockImplementation(() => {
			active++;
			if (active > maxActive) maxActive = active;
			return new Promise<Blob>((resolve) => {
				deferred.push(() => {
					active--;
					resolve(new Blob([new Uint8Array(50)], { type: 'image/webp' }));
				});
			});
		});

		const uploader = useUploader();
		uploader.addFiles([
			new File([new Uint8Array(1000)], 'a.jpg', { type: 'image/jpeg' }),
			new File([new Uint8Array(1000)], 'b.jpg', { type: 'image/jpeg' }),
			new File([new Uint8Array(1000)], 'c.jpg', { type: 'image/jpeg' }),
		]);
		await vi.waitFor(() => {
			expect(deferred).toHaveLength(1);
		});

		expect(maxActive).toBe(1);
		while (deferred.length > 0) {
			const fn = deferred.shift()!;
			fn();
			await settleQueue();
		}
		expect(mocks.readAndCompressImage).toHaveBeenCalledTimes(3);
		expect(maxActive).toBe(1);
		uploader.dispose();
	});

	test('decodes once and closes bitmap immediately on watermark path', async () => {
		mocks.preferState.watermarkPresets = [{ id: 'wm-1', layers: [] }];
		mocks.preferState.defaultWatermarkPresetId = 'wm-1';
		mocks.preferState.defaultImageCompressionLevel = 0;
		const closeSpy = vi.fn();
		const createBitmapSpy = vi.fn().mockResolvedValue({ width: 800, height: 600, close: closeSpy });
		window.createImageBitmap = createBitmapSpy;
		HTMLCanvasElement.prototype.toBlob = vi.fn(function (cb: BlobCallback) {
			cb(new Blob([new Uint8Array(120)], { type: 'image/png' }));
		});

		const { useUploader } = await import('@/composables/use-uploader.js');
		const uploader = useUploader();
		uploader.addFiles([new File([new Uint8Array(1000)], 'wm.jpg', { type: 'image/jpeg' })]);
		await vi.waitFor(() => {
			expect(uploader.readyForUpload.value).toBe(true);
		});

		expect(createBitmapSpy).toHaveBeenCalledTimes(1);
		expect(mocks.watermarkRender).toHaveBeenCalledTimes(1);
		expect(mocks.watermarkDestroy).toHaveBeenCalledTimes(1);
		expect(closeSpy).toHaveBeenCalledTimes(1);
		uploader.dispose();
	});
});
