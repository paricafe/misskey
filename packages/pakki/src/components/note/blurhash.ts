/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

const DIGIT_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~';
const DIGIT_MAP = new Map<string, number>(Array.from(DIGIT_CHARS, (ch, idx) => [ch, idx]));

const cachedDataUrls = new Map<string, string>();
const MAX_CACHE_SIZE = 120;

function decode83(str: string): number {
	let value = 0;
	for (let i = 0; i < str.length; i++) {
		const digit = DIGIT_MAP.get(str[i]);
		if (digit == null) throw new Error('Invalid BlurHash character');
		value = value * 83 + digit;
	}
	return value;
}

function srgbToLinear(value: number): number {
	const v = value / 255;
	return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(value: number): number {
	const v = Math.max(0, Math.min(1, value));
	return v <= 0.0031308 ? Math.round(v * 12.92 * 255 + 0.5) : Math.round((1.055 * v ** (1 / 2.4) - 0.055) * 255 + 0.5);
}

function signPow(val: number, exp: number): number {
	return Math.sign(val) * Math.abs(val) ** exp;
}

function decodeDc(value: number): [number, number, number] {
	return [srgbToLinear(value >> 16), srgbToLinear((value >> 8) & 255), srgbToLinear(value & 255)];
}

function decodeAc(value: number, maxValue: number): [number, number, number] {
	const qR = Math.floor(value / (19 * 19));
	const qG = Math.floor(value / 19) % 19;
	const qB = value % 19;
	return [
		signPow((qR - 9) / 9, 2) * maxValue,
		signPow((qG - 9) / 9, 2) * maxValue,
		signPow((qB - 9) / 9, 2) * maxValue,
	];
}

export function decodeBlurHashToDataUrl(hash: string | null | undefined, width = 28, height = 28): string | null {
	if (!hash || hash.length < 6 || typeof window === 'undefined') return null;
	const cacheKey = `${hash}:${width}x${height}`;
	const hit = cachedDataUrls.get(cacheKey);
	if (hit) return hit;

	try {
		const sizeFlag = decode83(hash[0]);
		const numY = Math.floor(sizeFlag / 9) + 1;
		const numX = (sizeFlag % 9) + 1;
		if (hash.length !== 4 + 2 * numX * numY) return null;

		const quantisedMax = decode83(hash[1]);
		const maxValue = (quantisedMax + 1) / 166;
		const colors: [number, number, number][] = [decodeDc(decode83(hash.slice(2, 6)))];
		for (let i = 1; i < numX * numY; i++) {
			colors.push(decodeAc(decode83(hash.slice(4 + i * 2, 6 + i * 2)), maxValue));
		}

		const canvas = window.document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		const ctx = canvas.getContext('2d');
		if (!ctx) return null;

		const imageData = ctx.createImageData(width, height);
		const pixels = imageData.data;

		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				let r = 0;
				let g = 0;
				let b = 0;
				for (let j = 0; j < numY; j++) {
					const yBasis = Math.cos((Math.PI * y * j) / height);
					for (let i = 0; i < numX; i++) {
						const basis = Math.cos((Math.PI * x * i) / width) * yBasis;
						const color = colors[i + j * numX];
						r += color[0] * basis;
						g += color[1] * basis;
						b += color[2] * basis;
					}
				}
				const offset = 4 * (x + y * width);
				pixels[offset] = linearToSrgb(r);
				pixels[offset + 1] = linearToSrgb(g);
				pixels[offset + 2] = linearToSrgb(b);
				pixels[offset + 3] = 255;
			}
		}

		ctx.putImageData(imageData, 0, 0);
		const url = canvas.toDataURL('image/png');
		if (cachedDataUrls.size >= MAX_CACHE_SIZE) {
			const oldest = cachedDataUrls.keys().next().value;
			if (oldest) cachedDataUrls.delete(oldest);
		}
		cachedDataUrls.set(cacheKey, url);
		return url;
	} catch {
		return null;
	}
}
