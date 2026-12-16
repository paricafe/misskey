/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useMemo, useRef } from 'react';
import { extractAvgColorFromBlurhash } from '@@/js/extract-avg-color-from-blurhash.js';
import { cx, h } from '../shell/h.js';
import styles from './pakki-blurhash.module.scss';

const BASE83_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~';

function decode83(str: string): number {
	let value = 0;
	for (let i = 0; i < str.length; i++) {
		const digit = BASE83_CHARS.indexOf(str[i]!);
		if (digit === -1) return 0;
		value = value * 83 + digit;
	}
	return value;
}

function sRGBToLinear(value: number): number {
	const v = value / 255;
	return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function linearTosRGB(value: number): number {
	const v = Math.max(0, Math.min(1, value));
	return v <= 0.0031308
		? Math.round(v * 12.92 * 255 + 0.5)
		: Math.round((1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 255 + 0.5);
}

function signPow(val: number, exp: number): number {
	return Math.sign(val) * Math.pow(Math.abs(val), exp);
}

function decodeDC(value: number): [number, number, number] {
	const intR = value >> 16;
	const intG = (value >> 8) & 255;
	const intB = value & 255;
	return [sRGBToLinear(intR), sRGBToLinear(intG), sRGBToLinear(intB)];
}

function decodeAC(value: number, maximumValue: number): [number, number, number] {
	const quantR = Math.floor(value / (19 * 19));
	const quantG = Math.floor(value / 19) % 19;
	const quantB = value % 19;
	return [
		signPow((quantR - 9) / 9, 2.0) * maximumValue,
		signPow((quantG - 9) / 9, 2.0) * maximumValue,
		signPow((quantB - 9) / 9, 2.0) * maximumValue,
	];
}

const MAX_BLURHASH_PIXEL_CACHE = 200;
const MAX_BLURHASH_SHORT_SIDE = 32;
const blurhashPixelCache = new Map<string, Uint8ClampedArray>();

export function decodeBlurhashPixels(
	blurhash: string,
	width: number,
	height: number,
	punch = 1,
): Uint8ClampedArray | null {
	if (!blurhash || blurhash.length < 6 || width <= 0 || height <= 0) return null;
	const sizeFlag = decode83(blurhash[0]!);
	const numY = Math.floor(sizeFlag / 9) + 1;
	const numX = (sizeFlag % 9) + 1;
	if (blurhash.length !== 4 + 2 * numX * numY) return null;

	const cacheKey = `${blurhash}|${width}x${height}|${punch}`;
	const cached = blurhashPixelCache.get(cacheKey);
	if (cached) {
		blurhashPixelCache.delete(cacheKey);
		blurhashPixelCache.set(cacheKey, cached);
		return cached;
	}

	const quantisedMax = decode83(blurhash[1]!);
	const maximumValue = (quantisedMax + 1) / 166;
	const numColors = numX * numY;
	const colorR = new Float64Array(numColors);
	const colorG = new Float64Array(numColors);
	const colorB = new Float64Array(numColors);
	for (let i = 0; i < numColors; i++) {
		const [r, g, b] = i === 0
			? decodeDC(decode83(blurhash.slice(2, 6)))
			: decodeAC(decode83(blurhash.slice(4 + i * 2, 6 + i * 2)), maximumValue * punch);
		colorR[i] = r;
		colorG[i] = g;
		colorB[i] = b;
	}

	const cosX = new Float64Array(width * numX);
	for (let x = 0; x < width; x++) {
		const base = x * numX;
		cosX[base] = 1;
		for (let i = 1; i < numX; i++) {
			cosX[base + i] = Math.cos((Math.PI * x * i) / width);
		}
	}
	const cosY = new Float64Array(height * numY);
	for (let y = 0; y < height; y++) {
		const base = y * numY;
		cosY[base] = 1;
		for (let j = 1; j < numY; j++) {
			cosY[base + j] = Math.cos((Math.PI * y * j) / height);
		}
	}

	const bytesPerRow = width * 4;
	const pixels = new Uint8ClampedArray(bytesPerRow * height);
	for (let y = 0; y < height; y++) {
		const yCosBase = y * numY;
		const rowOffset = y * bytesPerRow;
		for (let x = 0; x < width; x++) {
			const xCosBase = x * numX;
			let r = 0;
			let g = 0;
			let b = 0;
			for (let j = 0; j < numY; j++) {
				const basisY = cosY[yCosBase + j]!;
				const jColorBase = j * numX;
				for (let i = 0; i < numX; i++) {
					const basis = cosX[xCosBase + i]! * basisY;
					const cIdx = jColorBase + i;
					r += colorR[cIdx]! * basis;
					g += colorG[cIdx]! * basis;
					b += colorB[cIdx]! * basis;
				}
			}
			const offset = rowOffset + 4 * x;
			pixels[offset] = linearTosRGB(r);
			pixels[offset + 1] = linearTosRGB(g);
			pixels[offset + 2] = linearTosRGB(b);
			pixels[offset + 3] = 255;
		}
	}

	if (width * height <= 16384) {
		if (blurhashPixelCache.size >= MAX_BLURHASH_PIXEL_CACHE) {
			const oldest = blurhashPixelCache.keys().next().value;
			if (oldest !== undefined) blurhashPixelCache.delete(oldest);
		}
		blurhashPixelCache.set(cacheKey, pixels);
	}
	return pixels;
}

export type PakkiBlurhashProps = {
	blurhash: string | null;
	onlyAvgColor?: boolean;
	width?: number;
	height?: number;
	show?: boolean;
	className?: string;
};

export function PakkiBlurhashCanvas({
	blurhash,
	onlyAvgColor = false,
	width = 64,
	height = 64,
	show = true,
	className,
	renderBlurhash,
}: PakkiBlurhashProps & {
	renderBlurhash?: (hash: string, canvas: HTMLCanvasElement) => Promise<void> | void;
}) {
	const canvasRef = useRef<HTMLCanvasElement | null>(null);

	const { canvasWidth, canvasHeight } = useMemo(() => {
		const ratio = width / height;
		if (!Number.isFinite(ratio) || ratio <= 0) {
			return { canvasWidth: MAX_BLURHASH_SHORT_SIDE, canvasHeight: MAX_BLURHASH_SHORT_SIDE };
		}
		if (ratio > 1) {
			return {
				canvasWidth: Math.min(128, Math.max(1, Math.round(MAX_BLURHASH_SHORT_SIDE * ratio))),
				canvasHeight: MAX_BLURHASH_SHORT_SIDE,
			};
		}
		return {
			canvasWidth: MAX_BLURHASH_SHORT_SIDE,
			canvasHeight: Math.min(128, Math.max(1, Math.round(MAX_BLURHASH_SHORT_SIDE / ratio))),
		};
	}, [height, width]);

	const avgColor = useMemo(
		() => (blurhash != null && extractAvgColorFromBlurhash(blurhash)) || '#888',
		[blurhash],
	);

	useEffect(() => {
		if (!show || onlyAvgColor) return;
		const canvas = canvasRef.current;
		if (!canvas) return;
		const ctx = canvas.getContext('2d');
		if (!ctx) return;

		ctx.beginPath();
		ctx.fillStyle = avgColor;
		ctx.fillRect(0, 0, canvasWidth, canvasHeight);

		if (blurhash == null) return;

		if (renderBlurhash) {
			void Promise.resolve().then(() => renderBlurhash(blurhash, canvas)).catch(error => {
				console.warn('[pakki] Blurhash renderer failed, keeping the average color', error);
			});
			return;
		}

		const pixels = decodeBlurhashPixels(blurhash, canvasWidth, canvasHeight);
		if (pixels && typeof ImageData !== 'undefined') {
			const imageData = new ImageData(new Uint8ClampedArray(pixels), canvasWidth, canvasHeight);
			ctx.putImageData(imageData, 0, 0);
		}
	}, [avgColor, blurhash, canvasHeight, canvasWidth, onlyAvgColor, renderBlurhash, show]);

	if (!show) {
		return null;
	}

	if (onlyAvgColor) {
		return h('div', {
			className: cx(styles.canvas, className),
			'aria-hidden': true,
			style: { backgroundColor: avgColor },
		});
	}

	return h('canvas', {
		ref: canvasRef,
		className: cx(styles.canvas, className),
		width: canvasWidth,
		height: canvasHeight,
		draggable: false,
		tabIndex: -1,
		style: {
			backgroundColor: avgColor,
			WebkitUserDrag: 'none',
		},
	});
}
