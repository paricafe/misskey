/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { PakkiQrCodeOptions } from '../core/settings-context.js';

export type PakkiWatermarkAlign = {
	x: 'left' | 'center' | 'right';
	y: 'top' | 'center' | 'bottom';
	margin?: number;
};

export type PakkiWatermarkLayer =
	| {
		id: string;
		type: 'text';
		text: string;
		repeat: boolean;
		noBoundingBoxExpansion: boolean;
		scale: number;
		angle: number;
		align: PakkiWatermarkAlign;
		opacity: number;
	}
	| {
		id: string;
		type: 'image';
		imageUrl: string | null;
		imageId: string | null;
		cover: boolean;
		repeat: boolean;
		noBoundingBoxExpansion: boolean;
		scale: number;
		angle: number;
		align: PakkiWatermarkAlign;
		opacity: number;
	}
	| {
		id: string;
		type: 'qr';
		data: string;
		scale: number;
		align: PakkiWatermarkAlign;
		opacity: number;
	}
	| {
		id: string;
		type: 'stripe';
		angle: number;
		frequency: number;
		threshold: number;
		color: [r: number, g: number, b: number];
		opacity: number;
	}
	| {
		id: string;
		type: 'polkadot';
		angle: number;
		scale: number;
		majorRadius: number;
		majorOpacity: number;
		minorDivisions: number;
		minorRadius: number;
		minorOpacity: number;
		color: [r: number, g: number, b: number];
		opacity: number;
	}
	| {
		id: string;
		type: 'checker';
		angle: number;
		scale: number;
		color: [r: number, g: number, b: number];
		opacity: number;
	};

export type PakkiWatermarkLayers = PakkiWatermarkLayer[];

export type PakkiWatermarkPreset = {
	id: string;
	name: string;
	layers: PakkiWatermarkLayers;
};

export type PakkiImageFrameLabelParams = {
	enabled: boolean;
	scale: number;
	padding: number;
	textBig: string;
	textSmall: string;
	centered: boolean;
	withQrCode: boolean;
};

export type PakkiImageFrameParams = {
	borderThickness: number;
	labelTop: PakkiImageFrameLabelParams;
	labelBottom: PakkiImageFrameLabelParams;
	bgColor: [r: number, g: number, b: number];
	fgColor: [r: number, g: number, b: number];
	font: 'serif' | 'sans-serif';
	borderRadius: number;
};

export type PakkiImageFramePreset = {
	id: string;
	name: string;
	params: PakkiImageFrameParams;
};

export type PakkiMediaRenderContext = {
	profileUrl?: string;
	renderQrCodeSvg?: (text: string, options?: PakkiQrCodeOptions) => Promise<string>;
};

function toRgbCss(rgb: readonly [number, number, number], alpha = 1): string {
	const r = Math.max(0, Math.min(255, Math.round(rgb[0] * 255)));
	const g = Math.max(0, Math.min(255, Math.round(rgb[1] * 255)));
	const b = Math.max(0, Math.min(255, Math.round(rgb[2] * 255)));
	return alpha >= 1 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

async function svgToImage(svg: string): Promise<HTMLImageElement | null> {
	if (typeof window === 'undefined' || !svg) return null;
	const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
	const objectUrl = URL.createObjectURL(blob);
	try {
		return await new Promise<HTMLImageElement | null>((resolve) => {
			const img = new Image();
			img.onload = () => resolve(img);
			img.onerror = () => resolve(null);
			img.src = objectUrl;
		});
	} finally {
		URL.revokeObjectURL(objectUrl);
	}
}

async function loadImageUrl(url: string): Promise<HTMLImageElement | null> {
	if (typeof window === 'undefined' || !url.trim()) return null;
	return await new Promise<HTMLImageElement | null>((resolve) => {
		const img = new Image();
		img.crossOrigin = 'anonymous';
		img.onload = () => resolve(img);
		img.onerror = () => resolve(null);
		img.src = url;
	});
}

function drawAlignedBox(
	ctx: CanvasRenderingContext2D,
	canvasW: number,
	canvasH: number,
	boxW: number,
	boxH: number,
	align: PakkiWatermarkAlign,
	angleTurns: number,
	draw: () => void,
): void {
	const marginPx = (align.margin ?? 0) * Math.min(canvasW, canvasH);
	const cx = align.x === 'left'
		? marginPx + boxW / 2
		: align.x === 'right'
			? canvasW - marginPx - boxW / 2
			: canvasW / 2;
	const cy = align.y === 'top'
		? marginPx + boxH / 2
		: align.y === 'bottom'
			? canvasH - marginPx - boxH / 2
			: canvasH / 2;
	ctx.save();
	ctx.translate(cx, cy);
	if (angleTurns !== 0) {
		ctx.rotate(angleTurns * Math.PI);
	}
	draw();
	ctx.restore();
}

export async function renderWatermarkToCanvas(options: {
	canvas: HTMLCanvasElement;
	renderWidth: number;
	renderHeight: number;
	image: HTMLImageElement | ImageBitmap;
	layers: readonly PakkiWatermarkLayer[];
	context?: PakkiMediaRenderContext;
}): Promise<void> {
	const { canvas, renderWidth, renderHeight, image, layers, context } = options;
	canvas.width = Math.max(1, renderWidth);
	canvas.height = Math.max(1, renderHeight);
	const ctx = canvas.getContext('2d');
	if (!ctx) return;

	ctx.clearRect(0, 0, canvas.width, canvas.height);
	ctx.drawImage(image, 0, 0, canvas.width, canvas.height);

	for (const layer of layers) {
		ctx.save();
		ctx.globalAlpha = Math.max(0, Math.min(1, layer.opacity));

		if (layer.type === 'text') {
			const fontSize = Math.max(12, Math.round(Math.min(canvas.width, canvas.height) * Math.max(0.04, layer.scale) * 0.25));
			ctx.font = `bold ${fontSize}px sans-serif`;
			ctx.fillStyle = '#ffffff';
			ctx.shadowColor = 'rgba(0, 0, 0, 0.75)';
			ctx.shadowBlur = Math.max(2, fontSize / 4);
			ctx.textBaseline = 'middle';
			ctx.textAlign = 'center';
			const textW = ctx.measureText(layer.text).width;
			if (layer.repeat) {
				const stepX = Math.max(80, textW + fontSize * 2);
				const stepY = Math.max(60, fontSize * 3);
				ctx.translate(canvas.width / 2, canvas.height / 2);
				ctx.rotate(layer.angle * Math.PI);
				const diag = Math.hypot(canvas.width, canvas.height);
				for (let y = -diag / 2; y <= diag / 2; y += stepY) {
					for (let x = -diag / 2; x <= diag / 2; x += stepX) {
						ctx.fillText(layer.text, x, y);
					}
				}
			} else {
				drawAlignedBox(ctx, canvas.width, canvas.height, textW + fontSize, fontSize * 1.4, layer.align, layer.angle, () => {
					ctx.fillText(layer.text, 0, 0);
				});
			}
		} else if (layer.type === 'image' && layer.imageUrl) {
			const overlayImg = await loadImageUrl(layer.imageUrl);
			if (overlayImg) {
				const baseSize = Math.min(canvas.width, canvas.height) * Math.max(0.05, layer.scale);
				const ratio = overlayImg.naturalWidth / Math.max(1, overlayImg.naturalHeight);
				const drawW = layer.cover ? canvas.width : (ratio >= 1 ? baseSize : baseSize * ratio);
				const drawH = layer.cover ? canvas.height : (ratio >= 1 ? baseSize / Math.max(0.01, ratio) : baseSize);
				if (layer.cover) {
					ctx.drawImage(overlayImg, 0, 0, canvas.width, canvas.height);
				} else if (layer.repeat) {
					const stepX = Math.max(32, drawW * 1.5);
					const stepY = Math.max(32, drawH * 1.5);
					ctx.translate(canvas.width / 2, canvas.height / 2);
					ctx.rotate(layer.angle * Math.PI);
					const diag = Math.hypot(canvas.width, canvas.height);
					for (let y = -diag / 2; y <= diag / 2; y += stepY) {
						for (let x = -diag / 2; x <= diag / 2; x += stepX) {
							ctx.drawImage(overlayImg, x - drawW / 2, y - drawH / 2, drawW, drawH);
						}
					}
				} else {
					drawAlignedBox(ctx, canvas.width, canvas.height, drawW, drawH, layer.align, layer.angle, () => {
						ctx.drawImage(overlayImg, -drawW / 2, -drawH / 2, drawW, drawH);
					});
				}
			}
		} else if (layer.type === 'qr' && context?.renderQrCodeSvg) {
			const qrTarget = layer.data.trim() || context.profileUrl || 'https://misskey-hub.net';
			const size = Math.max(32, Math.round(Math.min(canvas.width, canvas.height) * Math.max(0.08, layer.scale) * 0.6));
			const svg = await context.renderQrCodeSvg(qrTarget, { size, margin: 2, color: '#000', background: '#fff' }).catch(() => '');
			const qrImg = await svgToImage(svg);
			if (qrImg) {
				drawAlignedBox(ctx, canvas.width, canvas.height, size, size, layer.align, 0, () => {
					ctx.drawImage(qrImg, -size / 2, -size / 2, size, size);
				});
			}
		} else if (layer.type === 'stripe') {
			const spacing = Math.max(16, canvas.width / Math.max(1, layer.frequency));
			const width = spacing * Math.max(0.05, Math.min(0.95, layer.threshold));
			const diag = Math.hypot(canvas.width, canvas.height);
			ctx.fillStyle = toRgbCss(layer.color, 1);
			ctx.translate(canvas.width / 2, canvas.height / 2);
			ctx.rotate(layer.angle * Math.PI);
			for (let x = -diag; x <= diag; x += spacing) {
				ctx.fillRect(x, -diag, width, diag * 2);
			}
		} else if (layer.type === 'polkadot') {
			const cell = Math.max(24, (Math.min(canvas.width, canvas.height) / Math.max(0.5, layer.scale)) * 0.25);
			const diag = Math.hypot(canvas.width, canvas.height);
			ctx.translate(canvas.width / 2, canvas.height / 2);
			ctx.rotate(layer.angle * Math.PI);
			for (let y = -diag / 2; y <= diag / 2; y += cell) {
				for (let x = -diag / 2; x <= diag / 2; x += cell) {
					ctx.fillStyle = toRgbCss(layer.color, layer.majorOpacity);
					ctx.beginPath();
					ctx.arc(x, y, Math.max(1, (cell * layer.majorRadius) / 2), 0, Math.PI * 2);
					ctx.fill();
					if (layer.minorDivisions > 0 && layer.minorRadius > 0) {
						ctx.fillStyle = toRgbCss(layer.color, layer.minorOpacity);
						ctx.beginPath();
						ctx.arc(x + cell / 2, y + cell / 2, Math.max(1, (cell * layer.minorRadius) / 4), 0, Math.PI * 2);
						ctx.fill();
					}
				}
			}
		} else if (layer.type === 'checker') {
			const size = Math.max(16, (Math.min(canvas.width, canvas.height) / Math.max(0.5, layer.scale)) * 0.2);
			const diag = Math.hypot(canvas.width, canvas.height);
			ctx.fillStyle = toRgbCss(layer.color, 1);
			ctx.translate(canvas.width / 2, canvas.height / 2);
			ctx.rotate(layer.angle * Math.PI);
			let row = 0;
			for (let y = -diag / 2; y <= diag / 2; y += size) {
				let col = 0;
				for (let x = -diag / 2; x <= diag / 2; x += size) {
					if ((row + col) % 2 === 0) {
						ctx.fillRect(x, y, size, size);
					}
					col += 1;
				}
				row += 1;
			}
		}

		ctx.restore();
	}
}

export function interpolateImageFrameText(
	text: string,
	opts: {
		caption?: string | null;
		filename?: string | null;
		exif?: Record<string, { description?: string } | undefined> | null;
	} = {},
): string {
	const exif = opts.exif ?? null;
	const dateRaw = exif == null ? '2012:03:04 05:06:07' : (exif.DateTimeOriginal?.description ?? '????:??:?? ??:??:??');
	const datePart = dateRaw.split(' ')[0]?.replaceAll(':', '/') ?? '????/??/??';
	const timePart = dateRaw.split(' ')[1] ?? '??:??:??';
	const [yyyy = '????', mm = '??', dd = '??'] = datePart.split('/');
	const [hh = '??', min = '??', ss = '??'] = timePart.split(':');
	const model = exif == null ? 'Example camera' : exif.Model?.description;
	const lens = exif == null ? 'Example lens 123mm f/1.23' : exif.LensModel?.description;
	const mmVal = (exif == null ? '123mm' : exif.FocalLength?.description)?.replace(/\s*mm/i, '');
	const mm35Val = (exif == null ? '123mm' : exif.FocalLengthIn35mmFilm?.description)?.replace(/\s*mm/i, '');
	const fVal = (exif == null ? '1.23' : exif.FNumber?.description)?.replace('f/', '');
	const sVal = exif == null ? '1/234' : exif.ExposureTime?.description;
	const isoVal = exif == null ? '123' : exif.ISOSpeedRatings?.description;
	const latVal = exif == null ? '123.000000000000123' : exif.GPSLatitude?.description;
	const longVal = exif == null ? '456.000000000000123' : exif.GPSLongitude?.description;

	return text.replaceAll(/\{(\w+)\}/g, (_: string, key: string) => {
		switch (key) {
			case 'caption': return opts.caption ?? '?';
			case 'filename': return opts.filename ?? '?';
			case 'filename_without_ext': return opts.filename?.replace(/\.[^/.]+$/, '') ?? '?';
			case 'year': return yyyy;
			case 'month': return mm.replace(/^0/, '');
			case 'day': return dd.replace(/^0/, '');
			case 'hour': return hh.replace(/^0/, '');
			case 'minute': return min.replace(/^0/, '');
			case 'second': return ss.replace(/^0/, '');
			case '0month': return mm;
			case '0day': return dd;
			case '0hour': return hh;
			case '0minute': return min;
			case '0second': return ss;
			case 'camera_model': return model ?? '?';
			case 'camera_lens_model': return lens ?? '?';
			case 'camera_mm': return mmVal ?? '?';
			case 'camera_mm_35': return mm35Val ?? '?';
			case 'camera_f': return fVal ?? '?';
			case 'camera_s': return sVal ?? '?';
			case 'camera_iso': return isoVal ?? '?';
			case 'gps_lat': return latVal ?? '?';
			case 'gps_long': return longVal ?? '?';
			default: return '?';
		}
	});
}

export async function renderImageFrameToCanvas(options: {
	canvas: HTMLCanvasElement;
	image: HTMLImageElement | ImageBitmap;
	params: PakkiImageFrameParams;
	caption?: string | null;
	filename?: string | null;
	exif?: Record<string, { description?: string } | undefined> | null;
	renderAsPreview?: boolean;
	context?: PakkiMediaRenderContext;
}): Promise<void> {
	const { canvas, image, params, caption = 'Example caption', filename = 'example_file_name.jpg', exif = null, renderAsPreview = true, context } = options;
	let imageAreaW = image.width;
	let imageAreaH = image.height;
	if (renderAsPreview && (imageAreaW > 1000 || imageAreaH > 1000)) {
		const scale = Math.min(1000 / Math.max(1, imageAreaW), 1000 / Math.max(1, imageAreaH));
		imageAreaW = Math.floor(imageAreaW * scale);
		imageAreaH = Math.floor(imageAreaH * scale);
	}
	const paddingLeft = Math.floor(imageAreaH * params.borderThickness);
	const paddingRight = Math.floor(imageAreaH * params.borderThickness);
	const paddingTop = params.labelTop.enabled ? Math.floor(imageAreaH * params.labelTop.padding) : Math.floor(imageAreaH * params.borderThickness);
	const paddingBottom = params.labelBottom.enabled ? Math.floor(imageAreaH * params.labelBottom.padding) : Math.floor(imageAreaH * params.borderThickness);

	canvas.width = Math.max(1, imageAreaW + paddingLeft + paddingRight);
	canvas.height = Math.max(1, imageAreaH + paddingTop + paddingBottom);
	const ctx = canvas.getContext('2d');
	if (!ctx) return;

	ctx.fillStyle = toRgbCss(params.bgColor, 1);
	ctx.fillRect(0, 0, canvas.width, canvas.height);

	if (params.borderRadius > 0) {
		ctx.save();
		const r = Math.min(imageAreaW, imageAreaH) * 0.2 * params.borderRadius;
		ctx.beginPath();
		ctx.roundRect(paddingLeft, paddingTop, imageAreaW, imageAreaH, r);
		ctx.clip();
		ctx.drawImage(image, paddingLeft, paddingTop, imageAreaW, imageAreaH);
		ctx.restore();
	} else {
		ctx.drawImage(image, paddingLeft, paddingTop, imageAreaW, imageAreaH);
	}

	const drawBand = async (band: PakkiImageFrameLabelParams, yOffset: number, bandH: number) => {
		if (!band.enabled || bandH <= 4) return;
		const scaleBase = imageAreaH * band.scale;
		const fontSize = Math.max(10, scaleBase / 30);
		const marginLeft = Math.max(fontSize * 2, paddingLeft);
		const qrSize = scaleBase * 0.1;
		const qrMarginRight = Math.max((bandH - qrSize) / 2, paddingRight);
		const maxW = canvas.width - marginLeft - (band.withQrCode && !band.centered ? qrSize + qrMarginRight + fontSize : marginLeft);

		const titleY = band.textSmall === '' ? yOffset + bandH / 2 : yOffset + bandH / 2 - fontSize * 0.85;
		ctx.fillStyle = toRgbCss(params.fgColor, 1);
		ctx.font = `bold ${fontSize}px ${params.font}`;
		ctx.textBaseline = 'middle';
		ctx.textAlign = band.centered ? 'center' : 'left';
		ctx.fillText(
			interpolateImageFrameText(band.textBig, { caption, filename, exif }),
			band.centered ? canvas.width / 2 : marginLeft,
			titleY,
			Math.max(20, maxW),
		);

		const subY = band.textBig === '' ? yOffset + bandH / 2 : yOffset + bandH / 2 + fontSize * 0.85;
		ctx.fillStyle = toRgbCss(params.fgColor, 0.55);
		ctx.font = `${fontSize * 0.85}px ${params.font}`;
		ctx.fillText(
			interpolateImageFrameText(band.textSmall, { caption, filename, exif }),
			band.centered ? canvas.width / 2 : marginLeft,
			subY,
			Math.max(20, maxW),
		);

		if (band.withQrCode && context?.renderQrCodeSvg && qrSize > 8) {
			const svg = await context.renderQrCodeSvg(context.profileUrl || 'https://misskey-hub.net', {
				size: Math.round(qrSize * 2),
				color: toRgbCss(params.fgColor, 1),
				background: 'transparent',
			}).catch(() => '');
			const qrImg = await svgToImage(svg);
			if (qrImg) {
				ctx.drawImage(
					qrImg,
					canvas.width - qrSize - qrMarginRight,
					yOffset + (bandH - qrSize) / 2,
					qrSize,
					qrSize,
				);
			}
		}
	};

	await drawBand(params.labelTop, 0, paddingTop);
	await drawBand(params.labelBottom, paddingTop + imageAreaH, paddingBottom);
}
