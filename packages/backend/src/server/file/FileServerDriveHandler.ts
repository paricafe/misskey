/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs';
import { join, parse } from 'node:path';
import type { Config } from '@/config.js';
import type { IImageStreamable } from '@/core/ImageProcessingService.js';
import { contentDisposition } from '@/misc/content-disposition.js';
import { correctFilename } from '@/misc/correct-filename.js';
import { isMimeImage } from '@/misc/is-mime-image.js';
import { VideoProcessingService } from '@/core/VideoProcessingService.js';
import { attachStreamCleanup, handleRangeRequest, setFileResponseHeaders, getSafeContentType } from './FileServerUtils.js';
import type { FileServerFileResolver } from './FileServerFileResolver.js';
import type { FastifyReply, FastifyRequest } from 'fastify';

export class FileServerDriveHandler {
	constructor(
		private config: Config,
		private fileResolver: FileServerFileResolver,
		private assetsPath: string,
		private videoProcessingService: VideoProcessingService,
	) {}

	public async handle(request: FastifyRequest<{ Params: { key: string } }>, reply: FastifyReply) {
		const canShareRange = request.method === 'GET' && !!request.headers.range
			&& !request.headers['if-range'] && !request.headers['cache-control'] && !request.headers.pragma;
		const file = await this.fileResolver.resolveFileByAccessKey(request.params.key, canShareRange);
		if (file.kind === 'not-found') { reply.code(404).header('Cache-Control', 'max-age=86400'); return reply.sendFile('/dummy.png', this.assetsPath); }
		if (file.kind === 'unavailable') { reply.code(204).header('Cache-Control', 'max-age=86400'); return; }

		try {
			if (file.kind === 'remote') {
				let image: IImageStreamable | null = null;
				const redirectClean = (url: string) => { file.cleanup(); return reply.redirect(url, 301); };

				if (file.fileRole === 'thumbnail') {
					if (isMimeImage(file.mime, 'sharp-convertible-image-with-bmp')) {
						reply.header('Cache-Control', 'max-age=31536000, immutable');
						const url = new URL(`${this.config.mediaProxy}/static.webp`);
						url.searchParams.set('url', file.url);
						url.searchParams.set('static', '1');
						return await redirectClean(url.toString());
					} else if (file.mime.startsWith('video/')) {
						const extThumb = this.videoProcessingService.getExternalVideoThumbnailUrl(file.url);
						if (extThumb) return await redirectClean(extThumb);
						image = await this.videoProcessingService.generateVideoThumbnail(file.path);
					}
				}
				if (file.fileRole === 'webpublic' && file.mime === 'image/svg+xml') {
					reply.header('Cache-Control', 'max-age=31536000, immutable');
					const url = new URL(`${this.config.mediaProxy}/svg.webp`);
					url.searchParams.set('url', file.url);
					return await redirectClean(url.toString());
				}

				image ??= {
					data: handleRangeRequest(reply, request.headers.range as string | undefined, file.file.size, file.path),
					ext: file.ext,
					type: file.mime,
				};
				attachStreamCleanup(image.data, file.cleanup);
				reply.header('Content-Type', getSafeContentType(image.type))
					.header('Cache-Control', 'max-age=31536000, immutable')
					.header('Content-Disposition', contentDisposition('inline', correctFilename(file.filename, image.ext)));
				return image.data;
			}

			if (file.fileRole !== 'original') {
				const { dir, name } = parse(file.filename);
				const suffix = file.fileRole === 'thumbnail' ? 'thumb' : 'web';
				const filename = join(dir, `${name}-${suffix}.${file.ext || 'unknown'}`);
				setFileResponseHeaders(reply, { mime: file.mime, filename });
				const size = (await fs.promises.stat(file.path)).size;
				return handleRangeRequest(reply, request.headers.range as string | undefined, size, file.path);
			}
			setFileResponseHeaders(reply, { mime: file.file.type, filename: file.filename });
			return handleRangeRequest(reply, request.headers.range as string | undefined, file.file.size, file.path);
		} catch (e) {
			if (file.kind === 'remote') file.cleanup();
			throw e;
		}
	}
}
