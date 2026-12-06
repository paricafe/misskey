/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Readable } from 'node:stream';
import { Injectable } from '@nestjs/common';
import sharp from 'sharp';
import type { Sharp, WebpOptions, AvifOptions } from 'sharp';
import { bindThis } from '@/decorators.js';

export type IImage = { data: Buffer; ext: string | null; type: string };
export type IImageStream = { data: Readable; ext: string | null; type: string };
export type IImageSharp = { data: Sharp; ext: string | null; type: string };
export type IImageStreamable = IImage | IImageStream | IImageSharp;

export const webpDefault: WebpOptions = {
	quality: 77,
	alphaQuality: 95,
	lossless: false,
	nearLossless: false,
	smartSubsample: true,
	mixed: true,
	effort: 2,
	loop: 0,
};

export const avifDefault: AvifOptions = {
	quality: 60,
	lossless: false,
	effort: 2,
};

@Injectable()
export class ImageProcessingService {
	private resizeAndRotate(input: Sharp, width: number, height: number): Sharp {
		return input.resize(width, height, { fit: 'inside', withoutEnlargement: true }).rotate();
	}

	private async finalizeBuffer(streamed: IImageSharp): Promise<IImage> {
		return { data: await streamed.data.toBuffer(), ext: streamed.ext, type: streamed.type };
	}

	@bindThis
	public async convertToWebp(path: string, width: number, height: number, options: WebpOptions = webpDefault): Promise<IImage> {
		return this.convertSharpToWebp(sharp(path), width, height, options);
	}

	@bindThis
	public async convertSharpToWebp(s: Sharp, width: number, height: number, options: WebpOptions = webpDefault): Promise<IImage> {
		return this.finalizeBuffer(this.convertSharpToWebpStream(s, width, height, options));
	}

	@bindThis
	public convertToWebpStream(path: string, width: number, height: number, options: WebpOptions = webpDefault): IImageSharp {
		return this.convertSharpToWebpStream(sharp(path), width, height, options);
	}

	@bindThis
	public convertSharpToWebpStream(s: Sharp, width: number, height: number, options: WebpOptions = webpDefault): IImageSharp {
		return { data: this.resizeAndRotate(s, width, height).webp(options), ext: 'webp', type: 'image/webp' };
	}

	@bindThis
	public async convertToAvif(path: string, width: number, height: number, options: AvifOptions = avifDefault): Promise<IImage> {
		return this.convertSharpToAvif(sharp(path), width, height, options);
	}

	@bindThis
	public async convertSharpToAvif(s: Sharp, width: number, height: number, options: AvifOptions = avifDefault): Promise<IImage> {
		return this.finalizeBuffer(this.convertSharpToAvifStream(s, width, height, options));
	}

	@bindThis
	public convertToAvifStream(path: string, width: number, height: number, options: AvifOptions = avifDefault): IImageSharp {
		return this.convertSharpToAvifStream(sharp(path), width, height, options);
	}

	@bindThis
	public convertSharpToAvifStream(s: Sharp, width: number, height: number, options: AvifOptions = avifDefault): IImageSharp {
		return { data: this.resizeAndRotate(s, width, height).avif(options), ext: 'avif', type: 'image/avif' };
	}

	@bindThis
	public async convertToPng(path: string, width: number, height: number): Promise<IImage> {
		return this.convertSharpToPng(sharp(path), width, height);
	}

	@bindThis
	public async convertSharpToPng(s: Sharp, width: number, height: number): Promise<IImage> {
		return { data: await this.resizeAndRotate(s, width, height).png().toBuffer(), ext: 'png', type: 'image/png' };
	}
}
