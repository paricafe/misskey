/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import sharp, { type OverlayOptions } from 'sharp';
import { sharpBmp } from '@misskey-dev/sharp-read-bmp';
import type { Config } from '@/config.js';
import type { CustomEmojiService } from '@/core/CustomEmojiService.js';
import {
	EMOJI_SPRITE_CELL_SIZE,
	buildEmojiSpriteLayout,
} from '@/core/emoji-sprite-layout.js';
import type {
	EmojiSpriteLayout,
	EmojiSpriteSheetCell,
	EmojiSpriteSheetSpec,
} from '@/core/emoji-sprite-layout.js';
import { isMimeImage } from '@/misc/is-mime-image.js';
import { needsCleanup } from './FileServerUtils.js';
import type { DownloadedFileResult, FileResolveResult, FileServerFileResolver } from './FileServerFileResolver.js';
import type { FastifyReply, FastifyRequest } from 'fastify';

const SPRITE_FILENAME_RE = /^([0-9a-f]{32})\.webp$/;
const MAX_RECENT_SHEETS = 512;
const MAX_WEBP_CACHE_BYTES = 32 * 1024 * 1024;
const CELL_CONCURRENCY = 8;
const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable';

function matchesIfNoneMatch(headerValue: string | string[] | undefined, hash: string): boolean {
	if (!headerValue) return false;
	const raw = Array.isArray(headerValue) ? headerValue.join(',') : headerValue;
	const exactTag = `"${hash}"`;
	const weakTag = `W/"${hash}"`;
	const tokens = raw.split(',');
	for (let i = 0; i < tokens.length; i++) {
		const token = tokens[i]!.trim();
		if (token === '*' || token === exactTag || token === weakTag) {
			return true;
		}
	}
	return false;
}

export class FileServerEmojiSpriteHandler {
	private cachedLayoutEtag: string | null = null;
	private cachedLayout: EmojiSpriteLayout | null = null;
	private readonly recentSheetsByHash = new Map<string, EmojiSpriteSheetSpec>();
	private readonly webpCacheByHash = new Map<string, Buffer>();
	private webpCacheBytes = 0;
	private readonly inFlightByHash = new Map<string, Promise<Buffer | null>>();
	private activeCellJobs = 0;
	private readonly cellWaiters: Array<() => void> = [];

	private async acquireCellSlot(): Promise<void> {
		if (this.activeCellJobs < CELL_CONCURRENCY) {
			this.activeCellJobs += 1;
			return;
		}
		await new Promise<void>((resolve) => {
			this.cellWaiters.push(resolve);
		});
	}

	private releaseCellSlot(): void {
		const next = this.cellWaiters.shift();
		if (next) {
			next();
			return;
		}
		this.activeCellJobs = Math.max(0, this.activeCellJobs - 1);
	}

	constructor(
		private readonly config: Config,
		private readonly fileResolver: FileServerFileResolver,
		private readonly customEmojiService?: CustomEmojiService,
	) {}

	private rememberSheet(spec: EmojiSpriteSheetSpec): void {
		this.recentSheetsByHash.delete(spec.hash);
		this.recentSheetsByHash.set(spec.hash, spec);
		while (this.recentSheetsByHash.size > MAX_RECENT_SHEETS) {
			const oldest = this.recentSheetsByHash.keys().next().value;
			if (oldest === undefined) break;
			this.recentSheetsByHash.delete(oldest);
		}
	}

	private async resolveSheet(hash: string): Promise<EmojiSpriteSheetSpec | null> {
		if (!this.customEmojiService) return null;
		const snapshot = await this.customEmojiService.getPublicLocalEmojisSnapshot();
		if (this.cachedLayoutEtag !== snapshot.etag || !this.cachedLayout) {
			this.cachedLayoutEtag = snapshot.etag;
			this.cachedLayout = buildEmojiSpriteLayout(snapshot.emojis);
			for (const spec of this.cachedLayout.sheetsByHash.values()) {
				this.rememberSheet(spec);
			}
		}
		const current = this.cachedLayout.sheetsByHash.get(hash);
		if (current) {
			this.rememberSheet(current);
			return current;
		}
		const recent = this.recentSheetsByHash.get(hash);
		if (recent) {
			this.rememberSheet(recent);
			return recent;
		}
		return null;
	}

	private getCachedWebp(hash: string): Buffer | null {
		const buf = this.webpCacheByHash.get(hash);
		if (!buf) return null;
		this.webpCacheByHash.delete(hash);
		this.webpCacheByHash.set(hash, buf);
		return buf;
	}

	private putCachedWebp(hash: string, buf: Buffer): void {
		if (buf.length > MAX_WEBP_CACHE_BYTES) return;
		const existing = this.webpCacheByHash.get(hash);
		if (existing) {
			this.webpCacheBytes -= existing.length;
			this.webpCacheByHash.delete(hash);
		}
		while (this.webpCacheBytes + buf.length > MAX_WEBP_CACHE_BYTES) {
			const oldest = this.webpCacheByHash.entries().next().value;
			if (!oldest) break;
			this.webpCacheByHash.delete(oldest[0]);
			this.webpCacheBytes -= oldest[1].length;
		}
		this.webpCacheByHash.set(hash, buf);
		this.webpCacheBytes += buf.length;
	}

	private async rasterizeCell(cell: EmojiSpriteSheetCell): Promise<Buffer | null> {
		const filesPrefix = `${this.config.url}/files/`;
		let file: FileResolveResult | DownloadedFileResult;
		if (cell.sourceUrl.startsWith(filesPrefix)) {
			const key = cell.sourceUrl.slice(filesPrefix.length).split(/[/?#]/)[0];
			if (!key) return null;
			file = await this.fileResolver.resolveFileByAccessKey(key);
		} else if (/^https?:\/\//i.test(cell.sourceUrl)) {
			file = await this.fileResolver.downloadAndDetectTypeFromUrl(cell.sourceUrl);
		} else {
			return null;
		}

		try {
			if (file.kind === 'not-found' || file.kind === 'unavailable') {
				return null;
			}
			const isSvg = file.mime === 'image/svg+xml';
			if (!isSvg && !isMimeImage(file.mime, 'sharp-convertible-image-with-bmp')) {
				return null;
			}
			const pipeline = isSvg
				? sharp(file.path)
				: await sharpBmp(file.path, file.mime, { animated: false });
			return await pipeline
				.rotate()
				.resize(EMOJI_SPRITE_CELL_SIZE, EMOJI_SPRITE_CELL_SIZE, {
					fit: 'contain',
					background: { r: 0, g: 0, b: 0, alpha: 0 },
				})
				.png()
				.toBuffer();
		} finally {
			if (needsCleanup(file)) {
				file.cleanup();
			}
		}
	}

	private async buildSheetWebp(spec: EmojiSpriteSheetSpec): Promise<Buffer | null> {
		const total = spec.cells.length;
		if (total === 0) return null;
		const tiles = new Array<Buffer | null>(total).fill(null);
		let nextIdx = 0;
		let failed = false;

		const workerCount = Math.min(CELL_CONCURRENCY, total);
		const runWorker = async () => {
			while (!failed) {
				const idx = nextIdx++;
				if (idx >= total) break;
				await this.acquireCellSlot();
				try {
					if (failed) return;
					const tileBuf = await this.rasterizeCell(spec.cells[idx]!);
					if (!tileBuf) {
						failed = true;
						return;
					}
					tiles[idx] = tileBuf;
				} catch {
					failed = true;
					return;
				} finally {
					this.releaseCellSlot();
				}
			}
		};

		await Promise.all(Array.from({ length: workerCount }, runWorker));
		if (failed) return null;

		const overlays: OverlayOptions[] = [];
		for (let i = 0; i < total; i++) {
			const tileBuf = tiles[i];
			if (!tileBuf) return null;
			const cell = spec.cells[i]!;
			overlays.push({
				input: tileBuf,
				left: cell.col * EMOJI_SPRITE_CELL_SIZE,
				top: cell.row * EMOJI_SPRITE_CELL_SIZE,
			});
		}

		return await sharp({
			create: {
				width: spec.width,
				height: spec.height,
				channels: 4,
				background: { r: 0, g: 0, b: 0, alpha: 0 },
			},
		})
			.composite(overlays)
			.webp({ quality: 82, alphaQuality: 90, effort: 4 })
			.toBuffer();
	}

	private async getOrBuildWebp(spec: EmojiSpriteSheetSpec): Promise<Buffer | null> {
		const cached = this.getCachedWebp(spec.hash);
		if (cached) return cached;
		const existing = this.inFlightByHash.get(spec.hash);
		if (existing) return existing;

		const task = this.buildSheetWebp(spec)
			.then((buf) => {
				if (buf) {
					this.putCachedWebp(spec.hash, buf);
				}
				return buf;
			})
			.finally(() => {
				this.inFlightByHash.delete(spec.hash);
			});

		this.inFlightByHash.set(spec.hash, task);
		return task;
	}

	public async handle(
		request: FastifyRequest<{ Params: { filename: string } }>,
		reply: FastifyReply,
	) {
		const match = SPRITE_FILENAME_RE.exec(request.params.filename);
		if (!match) {
			return reply.code(404).header('Cache-Control', 'no-store').send();
		}
		const hash = match[1]!;
		const sheet = await this.resolveSheet(hash);
		if (!sheet) {
			return reply.code(404).header('Cache-Control', 'no-store').send();
		}
		const etag = `"${hash}"`;
		const buf = await this.getOrBuildWebp(sheet);
		if (!buf) {
			return reply.code(404).header('Cache-Control', 'no-store').send();
		}
		if (matchesIfNoneMatch(request.headers['if-none-match'], hash)) {
			return reply.code(304)
				.header('ETag', etag)
				.header('Cache-Control', IMMUTABLE_CACHE_CONTROL)
				.send();
		}
		return reply.code(200)
			.header('Content-Type', 'image/webp')
			.header('Cache-Control', IMMUTABLE_CACHE_CONTROL)
			.header('ETag', etag)
			.header('Content-Length', String(buf.length))
			.send(buf);
	}
}
