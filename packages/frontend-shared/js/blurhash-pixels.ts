/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

const BASE83_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~';

function decode83(str: string): number {
	let value = 0;
	for (let i = 0; i < str.length; i++) {
		const digit = BASE83_CHARS.indexOf(str[i]!);
		if (digit === -1) return -1;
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
const blurhashPixelCache = new Map<string, Uint8ClampedArray>();

export function decodeBlurhashPixels(
	blurhash: string,
	width: number,
	height: number,
	punch = 1,
): Uint8ClampedArray | null {
	if (!blurhash || blurhash.length < 6 || width <= 0 || height <= 0) return null;
	const sizeFlag = decode83(blurhash[0]!);
	if (sizeFlag < 0) return null;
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
	if (quantisedMax < 0) return null;
	const maximumValue = (quantisedMax + 1) / 166;
	const numColors = numX * numY;
	const colorR = new Float64Array(numColors);
	const colorG = new Float64Array(numColors);
	const colorB = new Float64Array(numColors);
	for (let i = 0; i < numColors; i++) {
		const encoded = i === 0
			? decode83(blurhash.slice(2, 6))
			: decode83(blurhash.slice(4 + i * 2, 6 + i * 2));
		if (encoded < 0) return null;
		const [r, g, b] = i === 0
			? decodeDC(encoded)
			: decodeAC(encoded, maximumValue * punch);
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

export function renderBlurhashToCanvas(
	blurhash: string,
	canvas: HTMLCanvasElement | OffscreenCanvas,
	punch = 1,
): boolean {
	const width = canvas.width;
	const height = canvas.height;
	const pixels = decodeBlurhashPixels(blurhash, width, height, punch);
	if (!pixels) return false;
	const ctx = canvas.getContext('2d');
	if (!ctx || typeof ctx.putImageData !== 'function') return false;
	const clamped = new Uint8ClampedArray(pixels.length);
	clamped.set(pixels);
	if (typeof ImageData === 'function') {
		ctx.putImageData(new ImageData(clamped, width, height), 0, 0);
		return true;
	}
	if (typeof ctx.createImageData === 'function') {
		const imageData = ctx.createImageData(width, height);
		imageData.data.set(clamped);
		ctx.putImageData(imageData, 0, 0);
		return true;
	}
	return false;
}
