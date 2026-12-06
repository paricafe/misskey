/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs';
import sharp from 'sharp';
import { sharpBmp } from '@misskey-dev/sharp-read-bmp';
import type { Config } from '@/config.js';
import { FILE_TYPE_BROWSERSAFE } from '@/const.js';
import { StatusError } from '@/misc/status-error.js';
import { contentDisposition } from '@/misc/content-disposition.js';
import { correctFilename } from '@/misc/correct-filename.js';
import { isMimeImage } from '@/misc/is-mime-image.js';
import { IImageStreamable, ImageProcessingService, webpDefault } from '@/core/ImageProcessingService.js';
import { handleRangeRequest, attachStreamCleanup, needsCleanup } from './FileServerUtils.js';
import type { DownloadedFileResult, FileResolveResult, FileServerFileResolver } from './FileServerFileResolver.js';
import type { FastifyReply, FastifyRequest } from 'fastify';

type ProxySource = DownloadedFileResult | FileResolveResult;
type AvailableFile = Exclude<ProxySource, { kind: 'not-found' | 'unavailable' }>;
type ProxyQuery = { emoji?: string; avatar?: string; static?: string; preview?: string; badge?: string; origin?: string; url?: string };

export class FileServerProxyHandler {
	constructor(
		private config: Config,
		private fileResolver: FileServerFileResolver,
		private assetsPath: string,
		private imageProcessingService: ImageProcessingService,
	) {}

	public async handle(request: FastifyRequest<{ Params: { url: string }; Querystring: ProxyQuery }>, reply: FastifyReply) {
		const rawUrl = 'url' in request.query ? request.query.url : 'https://' + request.params.url;
		if (typeof rawUrl !== 'string') { reply.code(400); return; }

		if (this.config.externalMediaProxyEnabled && !('origin' in request.query)) {
			reply.header('Cache-Control', 'public, max-age=259200');
			const target = new URL(`${this.config.mediaProxy}/${request.params.url || ''}`);
			for (const [k, v] of Object.entries(request.query)) target.searchParams.append(k, v);
			return reply.redirect(target.toString(), 301);
		}

		const ua = request.headers['user-agent'];
		if (!ua) throw new StatusError('User-Agent is required', 400, 'User-Agent is required');
		if (ua.toLowerCase().includes('misskey/')) throw new StatusError('Refusing to proxy a request from another proxy', 403, 'Proxy is recursive');

		const file = rawUrl.startsWith(`${this.config.url}/files/`)
			? await (() => {
				const key = rawUrl.replace(`${this.config.url}/files/`, '').split('/').shift();
				if (!key) throw new StatusError('Invalid File Key', 400, 'Invalid File Key');
				return this.fileResolver.resolveFileByAccessKey(key);
			})()
			: await this.fileResolver.downloadAndDetectTypeFromUrl(rawUrl);

		if (file.kind === 'not-found') { reply.code(404).header('Cache-Control', 'max-age=86400'); return reply.sendFile('/dummy.png', this.assetsPath); }
		if (file.kind === 'unavailable') { reply.code(204).header('Cache-Control', 'max-age=86400'); return; }

		try {
			const image = await this.processImage(file, request, reply);
			if (needsCleanup(file)) attachStreamCleanup(image.data, file.cleanup);
			reply.header('Content-Type', image.type)
				.header('Cache-Control', 'max-age=31536000, immutable')
				.header('Content-Disposition', contentDisposition('inline', correctFilename(file.filename, image.ext)));
			return image.data;
		} catch (e) {
			if (needsCleanup(file)) file.cleanup();
			throw e;
		}
	}

	private async processImage(
		file: AvailableFile,
		request: FastifyRequest<{ Params: { url: string }; Querystring: ProxyQuery }>,
		reply: FastifyReply,
	): Promise<IImageStreamable> {
		const query = request.query;
		const requiresConversion = 'emoji' in query || 'avatar' in query || 'static' in query || 'preview' in query || 'badge' in query;
		if (requiresConversion && !isMimeImage(file.mime, 'sharp-convertible-image-with-bmp')) {
			throw new StatusError('Unexpected mime', 404);
		}

		if ('emoji' in query || 'avatar' in query) {
			if (!isMimeImage(file.mime, 'sharp-animation-convertible-image-with-bmp') && !('static' in query)) {
				return { data: fs.createReadStream(file.path), ext: file.ext, type: file.mime };
			}
			const data = (await sharpBmp(file.path, file.mime, { animated: !('static' in query) }))
				.resize({ height: 'emoji' in query ? 128 : 320, withoutEnlargement: true })
				.webp(webpDefault);
			return { data, ext: 'webp', type: 'image/webp' };
		}
		if ('static' in query) return this.imageProcessingService.convertSharpToWebpStream(await sharpBmp(file.path, file.mime), 498, 422);
		if ('preview' in query) return this.imageProcessingService.convertSharpToWebpStream(await sharpBmp(file.path, file.mime), 200, 200);
		if ('badge' in query) return this.processBadge(file);
		if (file.mime === 'image/svg+xml') return this.imageProcessingService.convertToWebpStream(file.path, 2048, 2048);
		if (!file.mime.startsWith('image/') || !FILE_TYPE_BROWSERSAFE.includes(file.mime)) throw new StatusError('Rejected type', 403, 'Rejected type');

		return {
			data: request.headers.range
				? handleRangeRequest(reply, request.headers.range, (await fs.promises.stat(file.path)).size, file.path)
				: fs.createReadStream(file.path),
			ext: file.ext,
			type: file.mime,
		};
	}

	private async processBadge(file: AvailableFile): Promise<IImageStreamable> {
		const mask = (await sharpBmp(file.path, file.mime))
			.resize(96, 96, { fit: 'contain', position: 'centre', withoutEnlargement: false })
			.greyscale().normalise().linear(1.75, -(128 * 1.75) + 128).flatten({ background: '#000' }).toColorspace('b-w');
		if ((await mask.clone().stats()).entropy < 0.1) throw new StatusError('Skip to provide badge', 404);
		const data = sharp({ create: { width: 96, height: 96, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
			.pipelineColorspace('b-w').boolean(await mask.png().toBuffer(), 'eor');
		return { data: await data.png().toBuffer(), ext: 'png', type: 'image/png' };
	}
}
