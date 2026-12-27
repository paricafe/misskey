/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { decodeBlurhashPixels, renderBlurhashToCanvas } from '@@/js/blurhash-pixels.js';
import { createBlurhashRenderer } from '@/utility/blurhash-renderer.js';

class FakeWorker {
	listeners: Array<(ev: MessageEvent) => void> = [];
	errorListeners: Array<(ev: Event) => void> = [];
	posted: unknown[] = [];
	terminated = false;

	addEventListener(type: string, listener: (ev: MessageEvent) => void) {
		if (type === 'message') this.listeners.push(listener);
		if (type === 'error' || type === 'messageerror') this.errorListeners.push(listener as unknown as (ev: Event) => void);
	}

	removeEventListener(type: string, listener: (ev: MessageEvent) => void) {
		if (type === 'message') {
			this.listeners = this.listeners.filter(fn => fn !== listener);
		}
		if (type === 'error' || type === 'messageerror') {
			this.errorListeners = this.errorListeners.filter(fn => fn !== (listener as unknown as (ev: Event) => void));
		}
	}

	postMessage(data: unknown) {
		this.posted.push(data);
	}

	emitMessage(data: unknown) {
		const ev = { data } as MessageEvent;
		for (const listener of [...this.listeners]) listener(ev);
	}

	emitError() {
		const ev = new Event('error');
		for (const listener of [...this.errorListeners]) listener.call(this, ev);
	}

	terminate() {
		this.terminated = true;
	}
}

describe('createBlurhashRenderer', () => {
	test('does not create any workers until render is requested', () => {
		const createTestWorker = vi.fn(() => new FakeWorker() as unknown as Worker);
		const createDrawWorker = vi.fn(() => new FakeWorker() as unknown as Worker);
		const renderer = createBlurhashRenderer({
			isTest: () => false,
			createTestWorker,
			createDrawWorker,
			getConcurrency: () => 8,
			createFallbackCanvas: () => document.createElement('canvas'),
		});

		expect(renderer.hasStarted()).toBe(false);
		expect(createTestWorker).not.toHaveBeenCalled();
		expect(createDrawWorker).not.toHaveBeenCalled();
	});

	test('registers one shared listener per draw worker, unicasts by id, and closes canceled bitmaps', async () => {
		const testWorkers: FakeWorker[] = [];
		const drawWorkers: FakeWorker[] = [];
		const renderer = createBlurhashRenderer({
			isTest: () => false,
			createTestWorker: () => {
				const w = new FakeWorker();
				testWorkers.push(w);
				return w as unknown as Worker;
			},
			createDrawWorker: () => {
				const w = new FakeWorker();
				drawWorkers.push(w);
				return w as unknown as Worker;
			},
			getConcurrency: () => 8,
			createFallbackCanvas: () => document.createElement('canvas'),
		});

		const cb1 = vi.fn();
		const cb2 = vi.fn();
		const cb3 = vi.fn();
		const p1 = renderer.render('req-1', 'hash-1', cb1, () => false);
		const p2 = renderer.render('req-2', 'hash-2', cb2, () => false);
		const p3 = renderer.render('req-3', 'hash-3', cb3, () => false);

		expect(testWorkers).toHaveLength(1);
		testWorkers[0].emitMessage({ result: true });
		await Promise.all([p1, p2, p3]);

		expect(testWorkers[0].terminated).toBe(true);
		expect(drawWorkers).toHaveLength(4);
		for (const w of drawWorkers) {
			expect(w.listeners).toHaveLength(1);
		}

		const bmp1 = { close: vi.fn() } as unknown as ImageBitmap;
		drawWorkers[0].emitMessage({ id: 'req-1', bitmap: bmp1 });
		expect(cb1).toHaveBeenCalledOnce();
		expect(cb1).toHaveBeenCalledWith(bmp1);
		expect(cb2).not.toHaveBeenCalled();
		expect(cb3).not.toHaveBeenCalled();

		renderer.cancel('req-2');
		const bmp2 = { close: vi.fn() } as unknown as ImageBitmap;
		drawWorkers[1].emitMessage({ id: 'req-2', bitmap: bmp2 });
		expect(cb2).not.toHaveBeenCalled();
		expect(bmp2.close).toHaveBeenCalledOnce();

		drawWorkers[2].emitMessage({ id: 'req-3', bitmap: null });
		expect(cb3).not.toHaveBeenCalled();
		const staleBmp3 = { close: vi.fn() } as unknown as ImageBitmap;
		drawWorkers[2].emitMessage({ id: 'req-3', bitmap: staleBmp3 });
		expect(cb3).not.toHaveBeenCalled();
		expect(staleBmp3.close).toHaveBeenCalledOnce();

		const cb4 = vi.fn();
		const cb5 = vi.fn();
		await Promise.all([
			renderer.render('req-4', 'hash-4', cb4, () => false),
			renderer.render('req-5', 'hash-5', cb5, () => false),
		]);
		drawWorkers[0].emitError();
		const healthyBmp5 = { close: vi.fn() } as unknown as ImageBitmap;
		drawWorkers[1].emitMessage({ id: 'req-5', bitmap: healthyBmp5 });
		expect(cb5).toHaveBeenCalledOnce();
		expect(cb5).toHaveBeenCalledWith(healthyBmp5);
		const lateFaultedBmp4 = { close: vi.fn() } as unknown as ImageBitmap;
		drawWorkers[0].emitMessage({ id: 'req-4', bitmap: lateFaultedBmp4 });
		expect(cb4).not.toHaveBeenCalled();
		expect(lateFaultedBmp4.close).toHaveBeenCalledOnce();
	});

	test('decodes valid blurhashes in pure JS 2D canvas and rejects malformed non-Base83 hashes without throwing', () => {
		const pixels = decodeBlurhashPixels('LEHV6nWB2yk8pyo0adR*.7kCMdnj', 16, 16);
		expect(pixels).not.toBeNull();
		expect(pixels).toHaveLength(16 * 16 * 4);
		expect(pixels![3]).toBe(255);

		expect(decodeBlurhashPixels('', 16, 16)).toBeNull();
		expect(decodeBlurhashPixels('      ', 16, 16)).toBeNull();
		expect(decodeBlurhashPixels('LEHV6n!invalid', 16, 16)).toBeNull();

		const putImageData = vi.fn();
		const fakeCanvas = {
			width: 8,
			height: 8,
			getContext: (type: string) => (type === '2d'
				? {
					putImageData,
					createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
				}
				: null),
		} as unknown as HTMLCanvasElement;
		expect(renderBlurhashToCanvas('LEHV6nWB2yk8pyo0adR*.7kCMdnj', fakeCanvas)).toBe(true);
		expect(putImageData).toHaveBeenCalledOnce();
		expect(renderBlurhashToCanvas('      ', fakeCanvas)).toBe(false);
	});
});
