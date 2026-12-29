/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import { decodeBlurhashPixels, renderBlurhashToCanvas } from '@@/js/blurhash-pixels.js';
import MkBlurhash from '@/components/MkBlurhash.vue';

const VALID_HASH = 'LEHV6nWB2yk8pyo0adR*.7kCMdnj';

function stubCanvas2d() {
	const putImageData = vi.fn();
	const fillRect = vi.fn();
	const beginPath = vi.fn();
	const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(((type: string) => {
		if (type !== '2d') return null;
		return {
			putImageData,
			fillRect,
			beginPath,
			fillStyle: '',
			createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
		};
	}) as typeof HTMLCanvasElement.prototype.getContext);
	return { putImageData, fillRect, beginPath, spy };
}

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe('blurhash direct pixel rendering', () => {
	test('decodes valid blurhashes in pure JS 2D canvas and rejects malformed non-Base83 hashes without throwing', () => {
		const pixels = decodeBlurhashPixels(VALID_HASH, 16, 16);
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
		expect(renderBlurhashToCanvas(VALID_HASH, fakeCanvas)).toBe(true);
		expect(putImageData).toHaveBeenCalledOnce();
		expect(renderBlurhashToCanvas('      ', fakeCanvas)).toBe(false);
	});

	test('MkBlurhash renders synchronously on mount without constructing any Worker', () => {
		const workerCtor = vi.fn();
		vi.stubGlobal('Worker', workerCtor);
		const ctx = stubCanvas2d();

		render(MkBlurhash, {
			props: {
				blurhash: VALID_HASH,
				width: 128,
				height: 64,
			},
		});

		expect(workerCtor).not.toHaveBeenCalled();
		expect(ctx.putImageData).toHaveBeenCalledOnce();
		expect(ctx.fillRect).not.toHaveBeenCalled();
	});

	test('MkBlurhash falls back to average color fillRect for onlyAvgColor and malformed hashes', async () => {
		const ctx = stubCanvas2d();
		const view = render(MkBlurhash, {
			props: {
				blurhash: VALID_HASH,
				onlyAvgColor: true,
			},
		});

		expect(ctx.putImageData).not.toHaveBeenCalled();
		expect(ctx.fillRect).toHaveBeenCalledOnce();

		ctx.fillRect.mockClear();
		await view.rerender({ blurhash: '      ', onlyAvgColor: false });
		await nextTick();
		expect(ctx.putImageData).not.toHaveBeenCalled();
		expect(ctx.fillRect).toHaveBeenCalledOnce();
	});

	test('MkBlurhash skips drawing while hidden and redraws after show or dimension changes', async () => {
		const ctx = stubCanvas2d();
		const view = render(MkBlurhash, {
			props: {
				blurhash: VALID_HASH,
				width: 64,
				height: 64,
				show: false,
			},
		});

		expect(ctx.putImageData).not.toHaveBeenCalled();
		expect(ctx.fillRect).not.toHaveBeenCalled();

		await view.rerender({ show: true });
		await nextTick();
		expect(ctx.putImageData).toHaveBeenCalledTimes(1);

		const canvasEl = view.container.querySelector('canvas')!;
		expect(canvasEl.width).toBe(64);
		expect(canvasEl.height).toBe(64);

		await view.rerender({ width: 160, height: 80 });
		await nextTick();
		expect(canvasEl.width).toBe(128);
		expect(canvasEl.height).toBe(64);
		expect(ctx.putImageData).toHaveBeenCalledTimes(2);
	});
});
