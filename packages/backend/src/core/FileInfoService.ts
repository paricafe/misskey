/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs';
import * as crypto from 'node:crypto';
import { join } from 'node:path';
import * as stream from 'node:stream/promises';
import { Injectable } from '@nestjs/common';
import { FSWatcher } from 'chokidar';
import * as fileType from 'file-type';
import FFmpeg from 'fluent-ffmpeg';
import isSvg from 'is-svg';
// HTTP 用の依存（needle、iconv-lite）を読み込まないようストリーム版を使う
import probeImageSize from 'probe-image-size/stream.js';
import { sharpBmp } from '@misskey-dev/sharp-read-bmp';
import * as blurhash from 'blurhash';
import { createTempDir } from '@/misc/create-temp.js';
import { SensitiveMediaDetectionService, type Prediction } from '@/core/SensitiveMediaDetectionService.js';
import { LoggerService } from '@/core/LoggerService.js';
import type Logger from '@/logger.js';
import { bindThis } from '@/decorators.js';
import { isMimeImage } from '@/misc/is-mime-image.js';

export type FileInfo = {
	size: number;
	md5: string;
	type: { mime: string; ext: string | null };
	width?: number;
	height?: number;
	orientation?: number;
	blurhash?: string;
	sensitive: boolean;
	porn: boolean;
	warnings: string[];
};

const TYPE_OCTET_STREAM = { mime: 'application/octet-stream', ext: null };
const TYPE_SVG = { mime: 'image/svg+xml', ext: 'svg' };
const FALLBACK_EXT_TYPES = new Map<string, { mime: string; ext: string }>([
	['txt', { mime: 'text/plain', ext: 'txt' }],
	['csv', { mime: 'text/csv', ext: 'csv' }],
	['json', { mime: 'application/json', ext: 'json' }],
]);
const IMAGE_SIZE_MIMES = new Set([
	'image/png', 'image/gif', 'image/jpeg', 'image/webp', 'image/avif',
	'image/apng', 'image/bmp', 'image/tiff', 'image/svg+xml', 'image/vnd.adobe.photoshop',
]);
const BLURHASH_MIMES = new Set(['image/jpeg', 'image/gif', 'image/png', 'image/apng', 'image/webp', 'image/avif', 'image/svg+xml']);
const MIME_FIXES = new Map<string, string>([
	['audio/x-flac', 'audio/flac'],
	['audio/vnd.wave', 'audio/wav'],
]);

@Injectable()
export class FileInfoService {
	private logger: Logger;

	constructor(
		private sensitiveMediaDetectionService: SensitiveMediaDetectionService,
		private loggerService: LoggerService,
	) {
		this.logger = this.loggerService.getLogger('file-info');
	}

	@bindThis
	public async getFileInfo(path: string, opts: {
		fileName?: string | null;
		skipSensitiveDetection: boolean;
		sensitiveThreshold?: number;
		sensitiveThresholdForPorn?: number;
		enableSensitiveMediaDetectionForVideos?: boolean;
	}): Promise<FileInfo> {
		const warnings: string[] = [];
		const [size, md5] = await Promise.all([this.getFileSize(path), this.calcHash(path)]);
		let type = await this.detectType(path);

		if (type.mime === TYPE_OCTET_STREAM.mime && opts.fileName != null) {
			type = FALLBACK_EXT_TYPES.get(opts.fileName.split('.').pop() ?? '') ?? type;
		}

		let width: number | undefined;
		let height: number | undefined;
		let orientation: number | undefined;
		if (IMAGE_SIZE_MIMES.has(type.mime)) {
			const imageSize = await this.detectImageSize(path).catch(e => (warnings.push(`detectImageSize failed: ${e}`), undefined));
			if (!imageSize) {
				warnings.push('cannot detect image dimensions');
				type = TYPE_OCTET_STREAM;
			} else if (imageSize.wUnits === 'px') {
				({ width, height, orientation } = imageSize);
				if (imageSize.width > 16383 || imageSize.height > 16383) {
					warnings.push('image dimensions exceeds limits');
					type = TYPE_OCTET_STREAM;
				}
			} else {
				warnings.push(`unsupported unit type: ${imageSize.wUnits}`);
			}
		}

		const blurhash = BLURHASH_MIMES.has(type.mime)
			? await this.getBlurhash(path, type.mime).catch(e => (warnings.push(`getBlurhash failed: ${e}`), undefined))
			: undefined;

		let sensitive = false;
		let porn = false;
		if (!opts.skipSensitiveDetection) {
			await this.detectSensitivity(path, type.mime, opts.sensitiveThreshold ?? 0.5, opts.sensitiveThresholdForPorn ?? 0.75, opts.enableSensitiveMediaDetectionForVideos ?? false)
				.then(([s, p]) => { sensitive = s; porn = p; }, err => warnings.push(`detectSensitivity failed: ${err}`));
		}

		return { size, md5, type, width, height, orientation, blurhash, sensitive, porn, warnings };
	}

	@bindThis
	private async detectSensitivity(
		source: string, mime: string, sensitiveThreshold: number, sensitiveThresholdForPorn: number, analyzeVideo: boolean,
	): Promise<[sensitive: boolean, porn: boolean]> {
		const prob = (res: readonly Prediction[], name: Prediction['className']) => res.find(x => x.className === name)?.probability ?? 0;
		const judgePrediction = (res: readonly Prediction[]): [boolean, boolean] => [
			prob(res, 'Sexy') > sensitiveThreshold || prob(res, 'Hentai') > sensitiveThreshold || prob(res, 'Porn') > sensitiveThreshold,
			prob(res, 'Porn') > sensitiveThresholdForPorn,
		];

		if (analyzeVideo && (mime === 'image/apng' || mime.startsWith('video/'))) {
			const [outDir, disposeOutDir] = await createTempDir();
			try {
				const command = FFmpeg().input(source).inputOptions(['-skip_frame', 'nokey', '-lowres', '3']).noAudio().videoFilters([
					{ filter: 'select', options: { e: 'eq(pict_type,PICT_TYPE_I)' } },
					{ filter: 'blackframe', options: { amount: '0' } },
					{ filter: 'metadata', options: { mode: 'select', key: 'lavfi.blackframe.pblack', value: '50', function: 'less' } },
					{ filter: 'scale', options: { w: 299, h: 299 } },
				]).format('image2').output(join(outDir, '%d.png')).outputOptions(['-vsync', '0']);

				const frameBuffers: Buffer[] = [];
				let frameIndex = 0;
				let targetIndex = 0;
				let nextIndex = 1;
				for await (const path of this.asyncIterateFrames(outDir, command)) {
					try {
						const index = frameIndex++;
						if (index !== targetIndex) continue;
						targetIndex = nextIndex;
						nextIndex += index;
						frameBuffers.push(await fs.promises.readFile(path));
					} finally {
						fs.promises.unlink(path);
					}
				}
				const results = (await this.sensitiveMediaDetectionService.detectSensitiveMany(frameBuffers))
					.filter((x): x is Prediction[] => x != null)
					.map(judgePrediction);
				if (results.length > 0) {
					return [
						results.filter(x => x[0]).length >= Math.ceil(results.length * sensitiveThreshold),
						results.filter(x => x[1]).length >= Math.ceil(results.length * sensitiveThresholdForPorn),
					];
				}
			} finally {
				disposeOutDir();
			}
		} else if (isMimeImage(mime, 'sharp-convertible-image-with-bmp')) {
			const png = await (await sharpBmp(source, mime))
				.resize(299, 299, { withoutEnlargement: false }).rotate().flatten({ background: { r: 119, g: 119, b: 119 } }).png().toBuffer();
			const result = await this.sensitiveMediaDetectionService.detectSensitive(png);
			if (result) return judgePrediction(result);
		}
		return [false, false];
	}

	private async *asyncIterateFrames(cwd: string, command: FFmpeg.FfmpegCommand): AsyncGenerator<string, void> {
		const watcher = new FSWatcher({ cwd });
		let finished = false;
		command.once('end', () => { finished = true; watcher.close(); });
		command.run();
		for (let i = 1; true; i++) { // eslint-disable-line @typescript-eslint/no-unnecessary-condition
			const current = `${i}.png`;
			const next = `${i + 1}.png`;
			const framePath = join(cwd, current);
			if (await this.exists(join(cwd, next))) {
				yield framePath;
			} else if (!finished) { // eslint-disable-line @typescript-eslint/no-unnecessary-condition
				watcher.add(next);
				await new Promise<void>((resolve, reject) => {
					watcher.on('add', function onAdd(path) {
						if (path === next) { watcher.unwatch(current); watcher.off('add', onAdd); resolve(); }
					});
					command.once('end', resolve);
					command.once('error', reject);
				});
				yield framePath;
			} else if (await this.exists(framePath)) {
				yield framePath;
			} else {
				return;
			}
		}
	}

	@bindThis private exists(path: string): Promise<boolean> { return fs.promises.access(path).then(() => true, () => false); }
	@bindThis public fixMime(mime: string): string { return MIME_FIXES.get(mime) ?? mime; }

	@bindThis
	private hasVideoTrackOnVideoFile(path: string): Promise<boolean> {
		const sublogger = this.logger.createSubLogger('ffprobe');
		sublogger.info(`Checking the video file. File path: ${path}`);
		return new Promise(resolve => {
			try {
				FFmpeg.ffprobe(path, (err, metadata) => {
					if (err) { sublogger.warn(`Could not check the video file. Returns true. File path: ${path}`, err); resolve(true); return; }
					resolve(metadata.streams.some(s => s.codec_type === 'video'));
				});
			} catch (err) {
				sublogger.warn(`Could not check the video file. Returns true. File path: ${path}`, err as Error);
				resolve(true);
			}
		});
	}

	@bindThis
	public async detectType(path: string): Promise<{ mime: string; ext: string | null }> {
		if ((await this.getFileSize(path)) === 0) return TYPE_OCTET_STREAM;
		const type = await fileType.fileTypeFromFile(path);
		if (type) {
			if (type.mime === 'application/xml' && await this.checkSvg(path)) return TYPE_SVG;
			if ((type.mime.startsWith('video') || type.mime === 'application/ogg') && !(await this.hasVideoTrackOnVideoFile(path))) {
				const newMime = `audio/${type.mime.split('/')[1]}`;
				return newMime === 'audio/mp4' ? { mime: 'audio/mp4', ext: 'm4a' } : { mime: newMime, ext: type.ext };
			}
			return { mime: this.fixMime(type.mime), ext: type.ext };
		}
		return (await this.checkSvg(path)) ? TYPE_SVG : TYPE_OCTET_STREAM;
	}

	@bindThis
	public async checkSvg(path: string): Promise<boolean> {
		try {
			if ((await this.getFileSize(path)) > 1024 * 1024) return false;
			return isSvg((await fs.promises.readFile(path)).toString());
		} catch { return false; }
	}

	@bindThis public async getFileSize(path: string): Promise<number> { return (await fs.promises.stat(path)).size; }

	@bindThis
	private async calcHash(path: string): Promise<string> {
		const hash = crypto.createHash('md5').setEncoding('hex');
		await stream.pipeline(fs.createReadStream(path), hash);
		return hash.read();
	}

	@bindThis
	private async detectImageSize(path: string): Promise<{ width: number; height: number; wUnits: string; hUnits: string; orientation?: number }> {
		const readable = fs.createReadStream(path);
		const imageSize = await probeImageSize(readable);
		readable.destroy();
		return imageSize;
	}

	@bindThis
	private async getBlurhash(path: string, type: string): Promise<string> {
		const { data, info } = await (await sharpBmp(path, type)).raw().ensureAlpha().resize(64, 64, { fit: 'inside' }).toBuffer({ resolveWithObject: true });
		return blurhash.encode(new Uint8ClampedArray(data), info.width, info.height, 5, 5);
	}
}
