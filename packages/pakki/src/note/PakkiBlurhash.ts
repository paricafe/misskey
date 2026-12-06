/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { extractAvgColorFromBlurhash } from '@@/js/extract-avg-color-from-blurhash.js';
import { cx, h } from '../shell/h.js';
import { usePakkiNoteContext } from './note-context.js';
import styles from './pakki-blurhash.module.scss';
import type { CSSProperties } from 'react';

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

export function decodeBlurhashPixels(
	blurhash: string,
	width: number,
	height: number,
	punch = 1,
): Uint8ClampedArray | null {
	if (!blurhash || blurhash.length < 6) return null;
	const sizeFlag = decode83(blurhash[0]!);
	const numY = Math.floor(sizeFlag / 9) + 1;
	const numX = (sizeFlag % 9) + 1;
	if (blurhash.length !== 4 + 2 * numX * numY) return null;

	const quantisedMax = decode83(blurhash[1]!);
	const maximumValue = (quantisedMax + 1) / 166;
	const colors: Array<[number, number, number]> = new Array(numX * numY);
	for (let i = 0; i < colors.length; i++) {
		if (i === 0) {
			colors[i] = decodeDC(decode83(blurhash.slice(2, 6)));
		} else {
			colors[i] = decodeAC(decode83(blurhash.slice(4 + i * 2, 6 + i * 2)), maximumValue * punch);
		}
	}

	const bytesPerRow = width * 4;
	const pixels = new Uint8ClampedArray(bytesPerRow * height);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			let r = 0;
			let g = 0;
			let b = 0;
			for (let j = 0; j < numY; j++) {
				const basisY = Math.cos((Math.PI * y * j) / height);
				for (let i = 0; i < numX; i++) {
					const basis = Math.cos((Math.PI * x * i) / width) * basisY;
					const color = colors[i + j * numX]!;
					r += color[0] * basis;
					g += color[1] * basis;
					b += color[2] * basis;
				}
			}
			const offset = 4 * x + y * bytesPerRow;
			pixels[offset] = linearTosRGB(r);
			pixels[offset + 1] = linearTosRGB(g);
			pixels[offset + 2] = linearTosRGB(b);
			pixels[offset + 3] = 255;
		}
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

export function PakkiBlurhash({
	blurhash,
	onlyAvgColor = false,
	width = 64,
	height = 64,
	show = true,
	className,
}: PakkiBlurhashProps) {
	const noteCtx = usePakkiNoteContext();
	const canvasRef = useRef<HTMLCanvasElement | null>(null);

	const { canvasWidth, canvasHeight } = useMemo(() => {
		const ratio = width / height;
		if (!Number.isFinite(ratio) || ratio <= 0) {
			return { canvasWidth: 64, canvasHeight: 64 };
		}
		if (ratio > 1) {
			return { canvasWidth: Math.round(64 * ratio), canvasHeight: 64 };
		}
		return { canvasWidth: 64, canvasHeight: Math.round(64 / ratio) };
	}, [height, width]);

	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas) return;
		const ctx = canvas.getContext('2d');
		if (!ctx) return;

		const avgColor = (blurhash != null && extractAvgColorFromBlurhash(blurhash)) || '#888';
		ctx.beginPath();
		ctx.fillStyle = avgColor;
		ctx.fillRect(0, 0, canvasWidth, canvasHeight);

		if (blurhash == null || onlyAvgColor) return;

		let cancelled = false;
		if (noteCtx?.renderBlurhash) {
			void Promise.resolve(noteCtx.renderBlurhash(blurhash, canvas)).catch(() => {});
			return () => {
				cancelled = true;
			};
		}

		const pixels = decodeBlurhashPixels(blurhash, canvasWidth, canvasHeight);
		if (!cancelled && pixels && typeof ImageData !== 'undefined') {
			const imageData = new ImageData(new Uint8ClampedArray(pixels), canvasWidth, canvasHeight);
			ctx.putImageData(imageData, 0, 0);
		}
		return () => {
			cancelled = true;
		};
	}, [blurhash, canvasHeight, canvasWidth, noteCtx, onlyAvgColor]);

	return h('canvas', {
		ref: canvasRef,
		className: cx(styles.canvas, className),
		width: canvasWidth,
		height: canvasHeight,
		draggable: false,
		tabIndex: -1,
		style: {
			WebkitUserDrag: 'none',
			display: show ? undefined : 'none',
		},
	});
}

export type PakkiImgWithBlurhashProps = {
	src?: string | null;
	hash?: string | null;
	alt?: string | null;
	title?: string | null;
	height?: number;
	width?: number;
	cover?: boolean;
	forceBlurhash?: boolean;
	onlyAvgColor?: boolean;
	marker?: string;
	className?: string;
	style?: CSSProperties;
};

export function PakkiImgWithBlurhash({
	src = null,
	hash = null,
	alt = '',
	title = null,
	height = 64,
	width = 64,
	cover = true,
	forceBlurhash = false,
	onlyAvgColor = false,
	marker,
	className,
	style,
}: PakkiImgWithBlurhashProps) {
	const imgRef = useRef<HTMLImageElement | null>(null);
	const [loaded, setLoaded] = useState(false);

	useEffect(() => {
		if (src == null || src === '') {
			setLoaded(false);
			return;
		}
		setLoaded(false);
		let cancelled = false;
		const img = imgRef.current;
		if (img && typeof img.decode === 'function') {
			void img.decode().then(
				() => {
					if (!cancelled) setLoaded(true);
				},
				() => {},
			);
		}
		return () => {
			cancelled = true;
		};
	}, [src]);

	const hide = !loaded || forceBlurhash;

	return h('div', {
		className: cx('chromatic-ignore', styles.root, cover && styles.cover, className),
		title: title ?? '',
		style,
	},
	h(PakkiBlurhash, {
		blurhash: hash ?? null,
		height,
		width,
		onlyAvgColor,
		show: hide,
		className: styles.canvas,
	}),
	h('img', {
		ref: imgRef,
		height: height || undefined,
		width: width || undefined,
		className: styles.img,
		src: src ?? undefined,
		title: title ?? undefined,
		alt: alt ?? undefined,
		'data-marker': marker ?? undefined,
		loading: 'eager',
		decoding: 'async',
		draggable: false,
		tabIndex: -1,
		style: {
			WebkitUserDrag: 'none',
			display: hide ? 'none' : undefined,
		},
		onLoad: () => setLoaded(true),
	}),
	);
}
