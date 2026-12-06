/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs';
import type { DriveFilesRepository, MiDriveFile } from '@/models/_.js';
import { createTemp } from '@/misc/create-temp.js';
import type { DownloadService } from '@/core/DownloadService.js';
import type { FileInfoService } from '@/core/FileInfoService.js';
import type { InternalStorageService } from '@/core/InternalStorageService.js';

export type DownloadedFileResult = { kind: 'downloaded'; mime: string; ext: string | null; path: string; cleanup: () => void; filename: string };

export type FileResolveResult =
	| { kind: 'not-found' }
	| { kind: 'unavailable' }
	| { kind: 'stored'; fileRole: 'thumbnail' | 'webpublic' | 'original'; file: MiDriveFile; filename: string; mime: string; ext: string | null; path: string }
	| { kind: 'remote'; fileRole: 'thumbnail' | 'webpublic' | 'original'; file: MiDriveFile; filename: string; url: string; mime: string; ext: string | null; path: string; cleanup: () => void };

export class FileServerFileResolver {
	constructor(
		private driveFilesRepository: DriveFilesRepository,
		private fileInfoService: FileInfoService,
		private downloadService: DownloadService,
		private internalStorageService: InternalStorageService,
	) {}

	public async downloadAndDetectTypeFromUrl(url: string): Promise<DownloadedFileResult> {
		const [path, cleanup] = await createTemp();
		try {
			const { filename } = await this.downloadService.downloadUrl(url, path);
			const { mime, ext } = await this.fileInfoService.detectType(path);
			return { kind: 'downloaded', mime, ext, path, cleanup, filename };
		} catch (e) {
			cleanup();
			throw e;
		}
	}

	public async resolveFileByAccessKey(key: string): Promise<FileResolveResult> {
		const file = await this.driveFilesRepository.createQueryBuilder('file')
			.where('file.accessKey = :accessKey', { accessKey: key })
			.orWhere('file.thumbnailAccessKey = :thumbnailAccessKey', { thumbnailAccessKey: key })
			.orWhere('file.webpublicAccessKey = :webpublicAccessKey', { webpublicAccessKey: key })
			.getOne();
		if (file == null) return { kind: 'not-found' };

		const fileRole = file.thumbnailAccessKey === key ? 'thumbnail' : file.webpublicAccessKey === key ? 'webpublic' : 'original';

		if (!file.storedInternal) {
			if (!(file.isLink && file.uri)) return { kind: 'unavailable' };
			const { kind: _kind, ...downloaded } = await this.downloadAndDetectTypeFromUrl(file.uri);
			file.size = (await fs.promises.stat(downloaded.path)).size;
			return { kind: 'remote', ...downloaded, url: file.uri, fileRole, file, filename: file.name };
		}

		if (!/^[a-zA-Z0-9._-]+$/.test(key) || key === '.' || key === '..') return { kind: 'not-found' };
		const path = this.internalStorageService.resolvePath(key);
		const meta = fileRole === 'original'
			? { mime: this.fileInfoService.fixMime(file.type), ext: null }
			: await this.fileInfoService.detectType(path);
		return { kind: 'stored', fileRole, file, filename: file.name, ...meta, path };
	}
}
