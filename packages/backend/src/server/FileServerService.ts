/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs';
import { resolve } from 'node:path';
import { Inject, Injectable, Optional } from '@nestjs/common';
import type { Config } from '@/config.js';
import type { DriveFilesRepository } from '@/models/_.js';
import { DI } from '@/di-symbols.js';
import { StatusError } from '@/misc/status-error.js';
import type Logger from '@/logger.js';
import { CustomEmojiService } from '@/core/CustomEmojiService.js';
import { DownloadService } from '@/core/DownloadService.js';
import { InternalStorageService } from '@/core/InternalStorageService.js';
import { FileInfoService } from '@/core/FileInfoService.js';
import { ImageProcessingService } from '@/core/ImageProcessingService.js';
import { VideoProcessingService } from '@/core/VideoProcessingService.js';
import { LoggerService } from '@/core/LoggerService.js';
import { bindThis } from '@/decorators.js';
import { handleRequestRedirectToOmitSearch } from '@/misc/fastify-hook-handlers.js';
import { FileServerDriveHandler } from './file/FileServerDriveHandler.js';
import { FileServerEmojiSpriteHandler } from './file/FileServerEmojiSpriteHandler.js';
import { FileServerFileResolver } from './file/FileServerFileResolver.js';
import { FileServerProxyHandler } from './file/FileServerProxyHandler.js';
import type { FastifyInstance, FastifyPluginOptions, FastifyReply, FastifyRequest } from 'fastify';

@Injectable()
export class FileServerService {
	private logger: Logger;
	private driveHandler: FileServerDriveHandler;
	private emojiSpriteHandler: FileServerEmojiSpriteHandler;
	private proxyHandler: FileServerProxyHandler;
	private fileResolver: FileServerFileResolver;
	private readonly assets: string;

	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.driveFilesRepository) private driveFilesRepository: DriveFilesRepository,
		private fileInfoService: FileInfoService,
		private downloadService: DownloadService,
		private imageProcessingService: ImageProcessingService,
		private videoProcessingService: VideoProcessingService,
		private internalStorageService: InternalStorageService,
		private loggerService: LoggerService,
		@Optional() private customEmojiService?: CustomEmojiService,
	) {
		this.logger = this.loggerService.getLogger('server', 'gray');
		this.assets = resolve(this.config.rootDir, 'packages/backend/src/server/assets');
		this.fileResolver = new FileServerFileResolver(this.driveFilesRepository, this.fileInfoService, this.downloadService, this.internalStorageService);
		this.driveHandler = new FileServerDriveHandler(this.config, this.fileResolver, this.assets, this.videoProcessingService);
		this.emojiSpriteHandler = new FileServerEmojiSpriteHandler(this.config, this.fileResolver, this.customEmojiService);
		this.proxyHandler = new FileServerProxyHandler(this.config, this.fileResolver, this.assets, this.imageProcessingService);
	}

	@bindThis
	public createServer(fastify: FastifyInstance, _options: FastifyPluginOptions, done: (err?: Error) => void) {
		fastify.addHook('onRequest', (_request, reply, next) => {
			reply.header('Content-Security-Policy', 'default-src \'none\'; img-src \'self\'; media-src \'self\'; style-src \'unsafe-inline\'');
			if (process.env.NODE_ENV === 'development') reply.header('Access-Control-Allow-Origin', '*');
			next();
		});

		fastify.register((scoped, _opts, next) => {
			scoped.addHook('onRequest', handleRequestRedirectToOmitSearch);
			scoped.get('/files/app-default.jpg', (_req, reply) => {
				reply.header('Content-Type', 'image/jpeg').header('Cache-Control', 'max-age=31536000, immutable');
				return reply.send(fs.createReadStream(`${this.assets}/dummy.png`));
			});
			scoped.get<{ Params: { key: string } }>('/files/:key', (req, reply) =>
				this.driveHandler.handle(req, reply).catch(err => this.errorHandler(req, reply, err)));
			scoped.get<{ Params: { key: string } }>('/files/:key/*', (req, reply) =>
				reply.redirect(`${this.config.url}/files/${req.params.key}`, 301));
			scoped.get<{ Params: { filename: string } }>('/emoji-sprites/:filename', (req, reply) =>
				this.emojiSpriteHandler.handle(req, reply).catch(err => this.errorHandler(req, reply, err)));
			next();
		});

		fastify.get<{ Params: { url: string }; Querystring: { url?: string } }>('/proxy/:url*', (req, reply) =>
			this.proxyHandler.handle(req, reply).catch(err => this.errorHandler(req, reply, err)));

		done();
	}

	@bindThis
	private async errorHandler(request: FastifyRequest<{ Params?: Record<string, any>; Querystring?: Record<string, any> }>, reply: FastifyReply, err?: any) {
		this.logger.error(`${err}`);
		reply.header('Cache-Control', 'max-age=300');
		if (request.query && 'fallback' in request.query) return reply.sendFile('/dummy.png', this.assets);
		reply.code(err instanceof StatusError && (err.statusCode === 302 || err.isClientError) ? err.statusCode : 500);
	}
}
