/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs';
import type { IncomingHttpHeaders } from 'node:http';
import type { DriveFilesRepository, MiDriveFile } from '@/models/_.js';
import { createTemp } from '@/misc/create-temp.js';
import type { DownloadService } from '@/core/DownloadService.js';
import type { FileInfoService } from '@/core/FileInfoService.js';
import type { InternalStorageService } from '@/core/InternalStorageService.js';
import { RemoteVideoRangeCache, canRetainVideo } from './RemoteVideoRangeCache.js';

export type DownloadedFileResult = { kind: 'downloaded'; mime: string; ext: string | null; path: string; cleanup: () => void; filename: string };

export type FileResolveResult =
	| { kind: 'not-found' }
	| { kind: 'unavailable' }
	| { kind: 'stored'; fileRole: 'thumbnail' | 'webpublic' | 'original'; file: MiDriveFile; filename: string; mime: string; ext: string | null; path: string }
	| { kind: 'remote'; fileRole: 'thumbnail' | 'webpublic' | 'original'; file: MiDriveFile; filename: string; url: string; mime: string; ext: string | null; path: string; cleanup: () => void };

export class FileServerFileResolver {
	private readonly videoRanges = new RemoteVideoRangeCache();

	constructor(
		private driveFilesRepository: DriveFilesRepository,
		private fileInfoService: FileInfoService,
		private downloadService: DownloadService,
		private internalStorageService: InternalStorageService,
	) {}

	public clearVideoRanges() {
		this.videoRanges.clear();
	}

	public async downloadAndDetectTypeFromUrl(url: string, onResponseHeaders?: (headers: IncomingHttpHeaders) => void): Promise<DownloadedFileResult> {
		const [path, cleanup] = await createTemp();
		try {
			const { filename } = await this.downloadService.downloadUrl(url, path, { onResponseHeaders });
			const { mime, ext } = await this.fileInfoService.detectType(path);
			return { kind: 'downloaded', mime, ext, path, cleanup, filename };
		} catch (e) {
			cleanup();
			throw e;
		}
	}

	private async downloadDriveFile(url: string, stopSharing?: () => void) {
		let headers: IncomingHttpHeaders | undefined;
		const downloaded = await this.downloadAndDetectTypeFromUrl(url, responseHeaders => {
			if (!stopSharing) return;
			if (canRetainVideo(responseHeaders)) headers = responseHeaders;
			else stopSharing();
		});
		try {
			const { size } = await fs.promises.stat(downloaded.path);
			return { ...downloaded, size, reusable: downloaded.mime.startsWith('video/') && canRetainVideo(headers) };
		} catch (error) {
			downloaded.cleanup();
			throw error;
		}
	}

	public async resolveFileByAccessKey(key: string, canShareRange = false): Promise<FileResolveResult> {
		const file = await this.driveFilesRepository.createQueryBuilder('file')
			.where('file.accessKey = :accessKey', { accessKey: key })
			.orWhere('file.thumbnailAccessKey = :thumbnailAccessKey', { thumbnailAccessKey: key })
			.orWhere('file.webpublicAccessKey = :webpublicAccessKey', { webpublicAccessKey: key })
			.getOne();
		if (file == null) return { kind: 'not-found' };

		const fileRole = file.thumbnailAccessKey === key ? 'thumbnail' : file.webpublicAccessKey === key ? 'webpublic' : 'original';

		if (!file.storedInternal) {
			if (!(file.isLink && file.uri)) return { kind: 'unavailable' };
			const url = file.uri;
			const { mime, ext, path, cleanup, size } = canShareRange && fileRole !== 'thumbnail' && file.type.startsWith('video/')
				? await this.videoRanges.acquire(JSON.stringify([file.id, key, url, file.md5, file.type, file.size]), stopSharing => this.downloadDriveFile(url, stopSharing))
				: await this.downloadDriveFile(url);
			file.size = size;
			return { kind: 'remote', mime, ext, path, cleanup, url, fileRole, file, filename: file.name };
		}

		if (!/^[a-zA-Z0-9._-]+$/.test(key) || key === '.' || key === '..') return { kind: 'not-found' };
		const path = this.internalStorageService.resolvePath(key);
		const meta = fileRole === 'original'
			? { mime: this.fileInfoService.fixMime(file.type), ext: null }
			: await this.fileInfoService.detectType(path);
		return { kind: 'stored', fileRole, file, filename: file.name, ...meta, path };
	}
}
