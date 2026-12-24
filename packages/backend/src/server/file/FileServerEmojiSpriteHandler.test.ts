/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { buildEmojiSpriteLayout } from '@/core/emoji-sprite-layout.js';
import type { CustomEmojiService, PublicLocalEmojisSnapshot } from '@/core/CustomEmojiService.js';
import type { Config } from '@/config.js';
import { FileServerService } from '@/server/FileServerService.js';
import type { FileInfoService } from '@/core/FileInfoService.js';
import type { DownloadService } from '@/core/DownloadService.js';
import type { ImageProcessingService } from '@/core/ImageProcessingService.js';
import type { VideoProcessingService } from '@/core/VideoProcessingService.js';
import type { InternalStorageService } from '@/core/InternalStorageService.js';
import type { LoggerService } from '@/core/LoggerService.js';
import type { DriveFilesRepository } from '@/models/_.js';

describe('FileServerEmojiSpriteHandler', () => {
	let tmpDir: string;
	let fastify: FastifyInstance;
	let snapshot: PublicLocalEmojisSnapshot;
	const filesByKey = new Map<string, { path: string; mime: string; name: string }>();

	const baseUrl = 'https://misskey.test';

	async function makeSolidGifFrame0BlueFrame1Yellow(): Promise<Buffer> {
		const w = 32;
		const h = 32;
		const raw = Buffer.alloc(w * h * 2 * 4);
		for (let i = 0; i < w * h; i++) {
			raw[i * 4 + 0] = 0;
			raw[i * 4 + 1] = 0;
			raw[i * 4 + 2] = 255;
			raw[i * 4 + 3] = 255;
		}
		for (let i = w * h; i < w * h * 2; i++) {
			raw[i * 4 + 0] = 255;
			raw[i * 4 + 1] = 255;
			raw[i * 4 + 2] = 0;
			raw[i * 4 + 3] = 255;
		}
		return await sharp(raw, {
			raw: { width: w, height: h * 2, channels: 4, pageHeight: h },
		})
			.gif({ loop: 0 })
			.toBuffer();
	}

	function expectRgbNear(data: Buffer, width: number, x: number, y: number, expected: [number, number, number], tol = 20) {
		const offset = (y * width + x) * 4;
		const r = data[offset]!;
		const g = data[offset + 1]!;
		const b = data[offset + 2]!;
		const a = data[offset + 3]!;
		expect(a).toBeGreaterThan(240);
		expect(Math.abs(r - expected[0])).toBeLessThanOrEqual(tol);
		expect(Math.abs(g - expected[1])).toBeLessThanOrEqual(tol);
		expect(Math.abs(b - expected[2])).toBeLessThanOrEqual(tol);
	}

	beforeAll(async () => {
		tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mk-emoji-sprite-test-'));

		const redPng = await sharp({ create: { width: 32, height: 32, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } } }).png().toBuffer();
		const greenWebp = await sharp({ create: { width: 32, height: 32, channels: 4, background: { r: 0, g: 255, b: 0, alpha: 1 } } }).webp({ lossless: true }).toBuffer();
		const blueGif = await makeSolidGifFrame0BlueFrame1Yellow();

		const redPath = path.join(tmpDir, 'red.png');
		const greenPath = path.join(tmpDir, 'green.webp');
		const bluePath = path.join(tmpDir, 'blue.gif');
		fs.writeFileSync(redPath, redPng);
		fs.writeFileSync(greenPath, greenWebp);
		fs.writeFileSync(bluePath, blueGif);

		filesByKey.set('key-red', { path: redPath, mime: 'image/png', name: 'red.png' });
		filesByKey.set('key-green', { path: greenPath, mime: 'image/webp', name: 'green.webp' });
		filesByKey.set('key-blue', { path: bluePath, mime: 'image/gif', name: 'blue.gif' });

		snapshot = {
			etag: 'W/"v1"',
			emojis: [
				{ name: 'a_red', category: 'CatA', aliases: [], url: `${baseUrl}/files/key-red` },
				{ name: 'b_green', category: 'CatA', aliases: [], url: `${baseUrl}/files/key-green` },
				{ name: 'c_blue', category: 'CatA', aliases: [], url: `${baseUrl}/files/key-blue` },
				{ name: 'other_red', category: 'CatB', aliases: [], url: `${baseUrl}/files/key-red` },
			],
		};

		const mockDriveRepo = {
			createQueryBuilder: () => {
				let targetKey = '';
				const qb = {
					where: (_expr: string, params: { accessKey: string }) => {
						targetKey = params.accessKey;
						return qb;
					},
					orWhere: () => qb,
					getOne: async () => {
						const hit = filesByKey.get(targetKey);
						if (!hit) return null;
						return {
							storedInternal: true,
							isLink: false,
							uri: null,
							name: hit.name,
							type: hit.mime,
							accessKey: targetKey,
							thumbnailAccessKey: null,
							webpublicAccessKey: null,
						};
					},
				};
				return qb;
			},
		} as unknown as DriveFilesRepository;

		const mockFileInfo = {
			fixMime: (mime: string) => mime,
			detectType: async () => ({ mime: 'image/png', ext: 'png' }),
		} as unknown as FileInfoService;

		const mockInternalStorage = {
			resolvePath: (key: string) => filesByKey.get(key)?.path ?? path.join(tmpDir, 'missing'),
		} as unknown as InternalStorageService;

		const mockLogger = {
			getLogger: () => ({ error: () => {}, warn: () => {}, info: () => {}, debug: () => {} }),
		} as unknown as LoggerService;

		const mockCustomEmojiService = {
			getPublicLocalEmojisSnapshot: async () => snapshot,
		} as unknown as CustomEmojiService;

		const config = {
			url: baseUrl,
			rootDir: path.resolve(import.meta.dirname, '../../../../../'),
		} as Config;

		const service = new FileServerService(
			config,
			mockDriveRepo,
			mockFileInfo,
			{} as DownloadService,
			{} as ImageProcessingService,
			{} as VideoProcessingService,
			mockInternalStorage,
			mockLogger,
			mockCustomEmojiService,
		);

		fastify = Fastify();
		service.createServer(fastify, {}, () => {});
		await fastify.ready();
	});

	afterEach(() => {
		snapshot = {
			etag: 'W/"v1"',
			emojis: [
				{ name: 'a_red', category: 'CatA', aliases: [], url: `${baseUrl}/files/key-red` },
				{ name: 'b_green', category: 'CatA', aliases: [], url: `${baseUrl}/files/key-green` },
				{ name: 'c_blue', category: 'CatA', aliases: [], url: `${baseUrl}/files/key-blue` },
				{ name: 'other_red', category: 'CatB', aliases: [], url: `${baseUrl}/files/key-red` },
			],
		};
	});

	afterAll(async () => {
		await fastify.close();
		fs.rmSync(tmpDir, { recursive: true, force: true });
	});

	test('keeps backend and frontend-shared emoji-sprite-layout.ts byte-identical', () => {
		const backendFile = path.resolve(import.meta.dirname, '../../core/emoji-sprite-layout.ts');
		const sharedFile = path.resolve(import.meta.dirname, '../../../../frontend-shared/js/emoji-sprite-layout.ts');
		expect(fs.readFileSync(backendFile, 'utf8')).toBe(fs.readFileSync(sharedFile, 'utf8'));
	});

	test('serves immutable WebP sprite sheet with exact pixel quadrants, 304 ETag, and grace window after update', async () => {
		const layoutV1 = buildEmojiSpriteLayout(snapshot.emojis);
		const catASheetV1 = layoutV1.sheetsByCategory.get('CatA')![0]!;
		const catBSheetV1 = layoutV1.sheetsByCategory.get('CatB')![0]!;

		const res = await fastify.inject({ method: 'GET', url: catASheetV1.url });
		expect(res.statusCode).toBe(200);
		expect(res.headers['content-type']).toBe('image/webp');
		expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
		expect(res.headers.etag).toBe(`"${catASheetV1.hash}"`);

		const decoded = await sharp(res.rawPayload).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
		expect(decoded.info.width).toBe(192);
		expect(decoded.info.height).toBe(64);
		expectRgbNear(decoded.data, decoded.info.width, 32, 32, [255, 0, 0]);
		expectRgbNear(decoded.data, decoded.info.width, 96, 32, [0, 255, 0]);
		expectRgbNear(decoded.data, decoded.info.width, 160, 32, [0, 0, 255]);

		const notModified = await fastify.inject({
			method: 'GET',
			url: catASheetV1.url,
			headers: { 'if-none-match': `"${catASheetV1.hash}"` },
		});
		expect(notModified.statusCode).toBe(304);
		expect(notModified.rawPayload.length).toBe(0);

		const unknownHash = '0'.repeat(32);
		const unknownWithEtag = await fastify.inject({
			method: 'GET',
			url: `/emoji-sprites/${unknownHash}.webp`,
			headers: { 'if-none-match': `"${unknownHash}"` },
		});
		expect(unknownWithEtag.statusCode).toBe(404);
		expect(unknownWithEtag.headers['cache-control']).toBe('no-store');

		snapshot = {
			etag: 'W/"v2"',
			emojis: [
				...snapshot.emojis,
				{ name: 'z_new_b', category: 'CatB', aliases: [], url: `${baseUrl}/files/key-green` },
			],
		};
		const layoutV2 = buildEmojiSpriteLayout(snapshot.emojis);
		expect(layoutV2.sheetsByCategory.get('CatA')![0]!.hash).toBe(catASheetV1.hash);
		expect(layoutV2.sheetsByCategory.get('CatB')![0]!.hash).not.toBe(catBSheetV1.hash);

		snapshot = {
			etag: 'W/"v3"',
			emojis: [
				...snapshot.emojis,
				{ name: 'd_extra_a', category: 'CatA', aliases: [], url: `${baseUrl}/files/key-red` },
			],
		};
		const layoutV3 = buildEmojiSpriteLayout(snapshot.emojis);
		expect(layoutV3.sheetsByCategory.get('CatA')![0]!.hash).not.toBe(catASheetV1.hash);

		const graceRes = await fastify.inject({ method: 'GET', url: catASheetV1.url });
		expect(graceRes.statusCode).toBe(200);
	});

	test('returns 404 no-store for invalid filenames or any missing cell without caching partial sheets', async () => {
		for (const badUrl of ['/emoji-sprites/abc.webp', `/emoji-sprites/${'A'.repeat(32)}.webp`, '/emoji-sprites/..%2Ffoo.webp']) {
			const res = await fastify.inject({ method: 'GET', url: badUrl });
			expect(res.statusCode).toBe(404);
			expect(res.headers['cache-control']).toBe('no-store');
		}

		snapshot = {
			etag: 'W/"missing-cell"',
			emojis: [
				{ name: 'ok_red', category: 'Broken', aliases: [], url: `${baseUrl}/files/key-red` },
				{ name: 'missing_img', category: 'Broken', aliases: [], url: `${baseUrl}/files/key-does-not-exist` },
			],
		};
		const brokenSheet = buildEmojiSpriteLayout(snapshot.emojis).sheetsByCategory.get('Broken')![0]!;
		const brokenRes = await fastify.inject({ method: 'GET', url: brokenSheet.url });
		expect(brokenRes.statusCode).toBe(404);
		expect(brokenRes.headers['cache-control']).toBe('no-store');

		const brokenRetry = await fastify.inject({ method: 'GET', url: brokenSheet.url });
		expect(brokenRetry.statusCode).toBe(404);
		expect(brokenRetry.headers['cache-control']).toBe('no-store');

		const brokenIfNoneMatch = await fastify.inject({
			method: 'GET',
			url: brokenSheet.url,
			headers: { 'if-none-match': `"${brokenSheet.hash}"` },
		});
		expect(brokenIfNoneMatch.statusCode).toBe(404);
		expect(brokenIfNoneMatch.headers['cache-control']).toBe('no-store');

		const brokenWildcard = await fastify.inject({
			method: 'GET',
			url: brokenSheet.url,
			headers: { 'if-none-match': '*' },
		});
		expect(brokenWildcard.statusCode).toBe(404);
		expect(brokenWildcard.headers['cache-control']).toBe('no-store');
	});
});
