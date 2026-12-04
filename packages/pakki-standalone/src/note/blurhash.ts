/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

const DIGIT_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~';

function decode83(str: string): number {
	let value = 0;
	for (let i = 0; i < str.length; i++) {
		const digit = DIGIT_CHARS.indexOf(str[i]);
		if (digit < 0) return 0;
		value = value * 83 + digit;
	}
	return value;
}

function srgbToLinear(val: number): number {
	const v = val / 255;
	return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(val: number): number {
	const v = Math.max(0, Math.min(1, val));
	return v <= 0.0031308
		? Math.round(v * 12.92 * 255 + 0.5)
		: Math.round((1.055 * (v ** (1 / 2.4)) - 0.055) * 255 + 0.5);
}

function signPow(val: number, exp: number): number {
	return Math.sign(val) * (Math.abs(val) ** exp);
}

export function drawBlurhashToCanvas(canvas: HTMLCanvasElement, hash: string, width = 64, height = 64): boolean {
	if (typeof hash !== 'string' || hash.length < 6) return false;
	const sizeFlag = decode83(hash[0]);
	const numY = Math.floor(sizeFlag / 9) + 1;
	const numX = (sizeFlag % 9) + 1;
	if (hash.length !== 4 + 2 * numX * numY) return false;

	const quantMax = decode83(hash[1]);
	const maxValue = (quantMax + 1) / 166;
	const colors: Array<[number, number, number]> = [];
	const dcVal = decode83(hash.slice(2, 6));
	colors.push([srgbToLinear(dcVal >> 16), srgbToLinear((dcVal >> 8) & 255), srgbToLinear(dcVal & 255)]);

	for (let i = 1; i < numX * numY; i++) {
		const v = decode83(hash.slice(4 + i * 2, 6 + i * 2));
		colors.push([
			signPow((Math.floor(v / 361) - 9) / 9, 2) * maxValue,
			signPow(((Math.floor(v / 19) % 19) - 9) / 9, 2) * maxValue,
			signPow(((v % 19) - 9) / 9, 2) * maxValue,
		]);
	}

	const ctx = canvas.getContext('2d');
	if (!ctx) return false;
	const imgData = ctx.createImageData(width, height);
	const data = imgData.data;

	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			let r = 0;
			let g = 0;
			let b = 0;
			for (let j = 0; j < numY; j++) {
				const cosY = Math.cos((Math.PI * y * j) / height);
				for (let i = 0; i < numX; i++) {
					const basis = Math.cos((Math.PI * x * i) / width) * cosY;
					const c = colors[i + j * numX];
					r += c[0] * basis;
					g += c[1] * basis;
					b += c[2] * basis;
				}
			}
			const idx = 4 * (x + y * width);
			data[idx] = linearToSrgb(r);
			data[idx + 1] = linearToSrgb(g);
			data[idx + 2] = linearToSrgb(b);
			data[idx + 3] = 255;
		}
	}
	ctx.putImageData(imgData, 0, 0);
	return true;
}
