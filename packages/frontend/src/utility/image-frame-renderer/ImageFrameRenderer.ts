/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { url } from '@@/js/config.js';
import { interpolateImageFrameText } from '@@/js/image-upload-preprocess.js';
import type { ImageFrameExif } from '@@/js/image-upload-preprocess.js';
import { FN_frame } from './frame.js';
import { ImageCompositor } from '@/lib/ImageCompositor.js';
import { qrOptions, qrcodeImageBitmap } from '@/utility/qr-code.js';
import { ensureSignin } from '@/i.js';

const $i = ensureSignin();

type LabelParams = {
	enabled: boolean;
	scale: number;
	padding: number;
	textBig: string;
	textSmall: string;
	centered: boolean;
	withQrCode: boolean;
};

export type ImageFrameParams = {
	borderThickness: number;
	labelTop: LabelParams;
	labelBottom: LabelParams;
	bgColor: [r: number, g: number, b: number];
	fgColor: [r: number, g: number, b: number];
	font: 'serif' | 'sans-serif';
	borderRadius: number;
};

export type ImageFramePreset = {
	id: string;
	name: string;
	params: ImageFrameParams;
};

export class ImageFrameRenderer {
	private compositor: ImageCompositor<{ frame: typeof FN_frame }>;
	private image: HTMLImageElement | ImageBitmap;
	private exif: ImageFrameExif | null;
	private caption: string | null = null;
	private filename: string | null = null;
	private renderAsPreview = false;

	constructor(options: {
		canvas: HTMLCanvasElement,
		image: HTMLImageElement | ImageBitmap,
		exif: ImageFrameExif | null,
		filename: string | null,
		caption: string | null,
		renderAsPreview?: boolean,
	}) {
		this.image = options.image;
		this.exif = options.exif;
		this.caption = options.caption ?? null;
		this.filename = options.filename ?? null;
		this.renderAsPreview = options.renderAsPreview ?? false;

		this.compositor = new ImageCompositor({
			canvas: options.canvas,
			renderWidth: 1,
			renderHeight: 1,
			image: null,
			functions: { frame: FN_frame },
		});

		this.compositor.registerTexture('image', this.image);
	}

	private interpolateTemplateText(text: string) {
		return interpolateImageFrameText(text, {
			caption: this.caption,
			filename: this.filename,
			exif: this.exif,
		});
	}

	private async renderLabel(renderWidth: number, renderHeight: number, paddingLeft: number, paddingRight: number, imageAreaH: number, fgColor: [number, number, number], font: string, params: LabelParams) {
		const scaleBase = imageAreaH * params.scale;
		const labelCanvasCtx = window.document.createElement('canvas').getContext('2d')!;
		labelCanvasCtx.canvas.width = renderWidth;
		labelCanvasCtx.canvas.height = renderHeight;
		try {
			const fontSize = scaleBase / 30;
			const textsMarginLeft = Math.max(fontSize * 2, paddingLeft);
			const textsMarginRight = textsMarginLeft;
			const withQrCode = params.withQrCode;
			const qrSize = scaleBase * 0.1;
			const qrMarginRight = Math.max((labelCanvasCtx.canvas.height - qrSize) / 2, paddingRight);

			labelCanvasCtx.fillStyle = `rgb(${Math.floor(fgColor[0] * 255)}, ${Math.floor(fgColor[1] * 255)}, ${Math.floor(fgColor[2] * 255)})`;
			labelCanvasCtx.font = `bold ${fontSize}px ${font}`;
			labelCanvasCtx.textBaseline = 'middle';

			const titleY = params.textSmall === '' ? (labelCanvasCtx.canvas.height / 2) : (labelCanvasCtx.canvas.height / 2) - (fontSize * 0.9);
			if (params.centered) {
				labelCanvasCtx.textAlign = 'center';
				labelCanvasCtx.fillText(this.interpolateTemplateText(params.textBig), labelCanvasCtx.canvas.width / 2, titleY, labelCanvasCtx.canvas.width - textsMarginLeft - textsMarginRight);
			} else {
				labelCanvasCtx.textAlign = 'left';
				labelCanvasCtx.fillText(this.interpolateTemplateText(params.textBig), textsMarginLeft, titleY, labelCanvasCtx.canvas.width - textsMarginLeft - (withQrCode ? (qrSize + qrMarginRight + (fontSize * 1)) : textsMarginRight));
			}

			labelCanvasCtx.fillStyle = `rgba(${Math.floor(fgColor[0] * 255)}, ${Math.floor(fgColor[1] * 255)}, ${Math.floor(fgColor[2] * 255)}, 0.5)`;
			labelCanvasCtx.font = `${fontSize * 0.85}px ${font}`;
			labelCanvasCtx.textBaseline = 'middle';

			const textY = params.textBig === '' ? (labelCanvasCtx.canvas.height / 2) : (labelCanvasCtx.canvas.height / 2) + (fontSize * 0.9);
			if (params.centered) {
				labelCanvasCtx.textAlign = 'center';
				labelCanvasCtx.fillText(this.interpolateTemplateText(params.textSmall), labelCanvasCtx.canvas.width / 2, textY, labelCanvasCtx.canvas.width - textsMarginLeft - textsMarginRight);
			} else {
				labelCanvasCtx.textAlign = 'left';
				labelCanvasCtx.fillText(this.interpolateTemplateText(params.textSmall), textsMarginLeft, textY, labelCanvasCtx.canvas.width - textsMarginLeft - (withQrCode ? (qrSize + qrMarginRight + (fontSize * 1)) : textsMarginRight));
			}

			if (withQrCode) {
				try {
					const qrImageBitmap = await qrcodeImageBitmap(`${url}/users/${$i.id}`, {
						...qrOptions,
						size: labelCanvasCtx.canvas.height,
						color: `rgb(${Math.floor(fgColor[0] * 255)}, ${Math.floor(fgColor[1] * 255)}, ${Math.floor(fgColor[2] * 255)})`,
						background: 'transparent',
					});

					labelCanvasCtx.drawImage(
						qrImageBitmap,
						labelCanvasCtx.canvas.width - qrSize - qrMarginRight,
						(labelCanvasCtx.canvas.height - qrSize) / 2,
						qrSize,
						qrSize,
					);
					qrImageBitmap.close();
				} catch (_) {
				}
			}

			return labelCanvasCtx.getImageData(0, 0, labelCanvasCtx.canvas.width, labelCanvasCtx.canvas.height);
		} finally {
			labelCanvasCtx.canvas.width = 0;
			labelCanvasCtx.canvas.height = 0;
		}
	}

	public async render(params: ImageFrameParams): Promise<void> {
		let imageAreaW = this.image.width;
		let imageAreaH = this.image.height;

		if (this.renderAsPreview) {
			const MAX_W = 1000;
			const MAX_H = 1000;

			if (imageAreaW > MAX_W || imageAreaH > MAX_H) {
				const scale = Math.min(MAX_W / imageAreaW, MAX_H / imageAreaH);
				imageAreaW = Math.floor(imageAreaW * scale);
				imageAreaH = Math.floor(imageAreaH * scale);
			}
		}

		const paddingLeft = Math.floor(imageAreaH * params.borderThickness);
		const paddingRight = Math.floor(imageAreaH * params.borderThickness);
		const paddingTop = params.labelTop.enabled ? Math.floor(imageAreaH * params.labelTop.padding) : Math.floor(imageAreaH * params.borderThickness);
		const paddingBottom = params.labelBottom.enabled ? Math.floor(imageAreaH * params.labelBottom.padding) : Math.floor(imageAreaH * params.borderThickness);
		const renderWidth = imageAreaW + paddingLeft + paddingRight;
		const renderHeight = imageAreaH + paddingTop + paddingBottom;

		if (params.labelTop.enabled) {
			const topLabelImage = await this.renderLabel(renderWidth, paddingTop, paddingLeft, paddingRight, imageAreaH, params.fgColor, params.font, params.labelTop);
			this.compositor.registerTexture('topLabel', topLabelImage);
		}

		if (params.labelBottom.enabled) {
			const bottomLabelImage = await this.renderLabel(renderWidth, paddingBottom, paddingLeft, paddingRight, imageAreaH, params.fgColor, params.font, params.labelBottom);
			this.compositor.registerTexture('bottomLabel', bottomLabelImage);
		}

		this.compositor.changeResolution(renderWidth, renderHeight);

		this.compositor.render([{
			functionId: 'frame',
			id: 'a',
			params: {
				image: 'image',
				topLabel: 'topLabel',
				bottomLabel: 'bottomLabel',
				topLabelEnabled: params.labelTop.enabled,
				bottomLabelEnabled: params.labelBottom.enabled,
				paddingLeft: paddingLeft / renderWidth,
				paddingRight: paddingRight / renderWidth,
				paddingTop: paddingTop / renderHeight,
				paddingBottom: paddingBottom / renderHeight,
				borderRadius: params.borderRadius,
				bg: params.bgColor,
			},
		}]);
	}

	public destroy(disposeCanvas = true): void {
		this.compositor.destroy(disposeCanvas);
	}
}
