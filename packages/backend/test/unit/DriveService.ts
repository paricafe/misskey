/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, test, expect, vi } from 'vitest';
import { mockDeep } from 'vitest-mock-extended';
import { Test } from '@nestjs/testing';
import {
	DeleteObjectCommand,
	DeleteObjectCommandOutput,
	InvalidObjectState,
	NoSuchKey,
	S3Client,
} from '@aws-sdk/client-s3';
import { mockClient } from 'aws-sdk-client-mock';
import { GlobalModule } from '@/GlobalModule.js';
import { DriveService } from '@/core/DriveService.js';
import { CoreModule } from '@/core/CoreModule.js';
import { MiDriveFile } from '@/models/DriveFile.js';
import type { DriveFilesRepository, MiMeta } from '@/models/_.js';
import type { S3Service } from '@/core/S3Service.js';
import type { TestingModule } from '@nestjs/testing';

describe('DriveService', () => {
	let app: TestingModule;
	let driveService: DriveService;
	const s3Mock = mockClient(S3Client);

	beforeAll(async () => {
		app = await Test.createTestingModule({
			imports: [GlobalModule, CoreModule],
			providers: [DriveService],
		}).compile();
		app.enableShutdownHooks();
		driveService = app.get<DriveService>(DriveService);
	});

	beforeEach(async () => {
		s3Mock.reset();
	});

	afterAll(async () => {
		await app.close();
	});

	describe('Object storage', () => {
		test('delete a file', async () => {
			s3Mock.on(DeleteObjectCommand)
				.resolves({} as DeleteObjectCommandOutput);

			await driveService.deleteObjectStorageFile('peace of the world');
		});

		test('delete a file then unexpected error', async () => {
			s3Mock.on(DeleteObjectCommand)
				.rejects(new InvalidObjectState({ $metadata: {}, message: '' }));

			await expect(driveService.deleteObjectStorageFile('unexpected')).rejects.toThrow(Error);
		});

		test('delete a file with no valid key', async () => {
			s3Mock.on(DeleteObjectCommand)
				.rejects(new NoSuchKey({ $metadata: {}, message: 'allowed error.' }));

			await driveService.deleteObjectStorageFile('lol no way');
		});
	});

	describe('Object storage upload error propagation & cleanup', () => {
		function createIsolatedDriveService() {
			const s3Service = mockDeep<S3Service>();
			const driveFilesRepository = mockDeep<DriveFilesRepository>();
			const logger = {
				info: vi.fn(),
				debug: vi.fn(),
				warn: vi.fn(),
				error: vi.fn(),
			};
			const meta = {
				useObjectStorage: true,
				objectStorageBaseUrl: null,
				objectStorageUseSSL: false,
				objectStorageEndpoint: '127.0.0.1',
				objectStoragePort: 19000,
				objectStorageBucket: 'misskey-bucket',
				objectStoragePrefix: null,
				objectStorageSetPublicRead: false,
			} as unknown as MiMeta;

			const instance = Object.assign(Object.create(DriveService.prototype) as DriveService, {
				meta,
				s3Service,
				driveFilesRepository,
				registerLogger: logger,
				deleteLogger: logger,
			});
			const generateAlts = vi.fn(async () => ({ webpublic: null, thumbnail: null }));
			Object.defineProperty(instance, 'generateAlts', {
				value: generateAlts,
				configurable: true,
				writable: true,
			});

			return { instance, s3Service, driveFilesRepository, generateAlts };
		}

		test('S3 アップロード失敗時はエラーを伝播し drive_file を DB へ保存しない', async () => {
			const { instance, s3Service, driveFilesRepository } = createIsolatedDriveService();
			s3Service.upload.mockRejectedValue(new Error('S3 connection refused'));
			const tmpFile = path.join(os.tmpdir(), `misskey-drive-test-${Date.now()}-fail.txt`);
			await fs.writeFile(tmpFile, 'hello');

			try {
				await expect((instance as unknown as {
					save: (file: MiDriveFile, filePath: string, name: string, type: string, hash: string, size: number) => Promise<MiDriveFile>;
				}).save({ id: 'df1', uri: null } as MiDriveFile, tmpFile, 'hello.txt', 'text/plain', 'abc', 5))
					.rejects.toThrow('S3 connection refused');
				expect(driveFilesRepository.insertOne).not.toHaveBeenCalled();
				expect(s3Service.delete).not.toHaveBeenCalled();
			} finally {
				await fs.rm(tmpFile, { force: true });
			}
		});

		test('Multipart Abort 等で Bucket が返らない場合も失敗扱いとし drive_file を保存しない', async () => {
			const { instance, s3Service, driveFilesRepository } = createIsolatedDriveService();
			s3Service.upload.mockResolvedValue({ AbortDate: new Date() } as never);
			const tmpFile = path.join(os.tmpdir(), `misskey-drive-test-${Date.now()}-abort.txt`);
			await fs.writeFile(tmpFile, 'hello');

			try {
				await expect((instance as unknown as {
					save: (file: MiDriveFile, filePath: string, name: string, type: string, hash: string, size: number) => Promise<MiDriveFile>;
				}).save({ id: 'df2', uri: null } as MiDriveFile, tmpFile, 'hello.txt', 'text/plain', 'abc', 5))
					.rejects.toThrow('Upload Result Aborted');
				expect(driveFilesRepository.insertOne).not.toHaveBeenCalled();
			} finally {
				await fs.rm(tmpFile, { force: true });
			}
		});

		test('複数オブジェクトの一部が失敗した場合は成功済み S3 オブジェクトを削除してエラー伝播する', async () => {
			const { instance, s3Service, driveFilesRepository, generateAlts } = createIsolatedDriveService();
			generateAlts.mockResolvedValue({
				webpublic: null,
				thumbnail: { data: Buffer.from('thumb'), ext: 'webp', type: 'image/webp' },
			} as never);
			s3Service.upload
				.mockResolvedValueOnce({ Bucket: 'misskey-bucket', Key: 'orig', Location: 'http://127.0.0.1:19000/misskey-bucket/orig' } as never)
				.mockRejectedValueOnce(new Error('thumbnail upload failed'));
			s3Service.delete.mockResolvedValue({} as DeleteObjectCommandOutput);
			const tmpFile = path.join(os.tmpdir(), `misskey-drive-test-${Date.now()}-partial.png`);
			await fs.writeFile(tmpFile, 'pngdata');

			try {
				await expect((instance as unknown as {
					save: (file: MiDriveFile, filePath: string, name: string, type: string, hash: string, size: number) => Promise<MiDriveFile>;
				}).save({ id: 'df3', uri: null } as MiDriveFile, tmpFile, 'a.png', 'image/png', 'abc', 7))
					.rejects.toThrow('thumbnail upload failed');
				expect(driveFilesRepository.insertOne).not.toHaveBeenCalled();
				expect(s3Service.delete).toHaveBeenCalledTimes(1);
			} finally {
				await fs.rm(tmpFile, { force: true });
			}
		});

		test('S3 アップロード成功後に insertOne が失敗した場合はアップロード済み S3 オブジェクトを削除する', async () => {
			const { instance, s3Service, driveFilesRepository } = createIsolatedDriveService();
			s3Service.upload.mockResolvedValue({ Bucket: 'misskey-bucket', Key: 'orig', Location: 'http://127.0.0.1:19000/misskey-bucket/orig' } as never);
			s3Service.delete.mockResolvedValue({} as DeleteObjectCommandOutput);
			driveFilesRepository.insertOne.mockRejectedValue(new Error('db insert failed'));
			const tmpFile = path.join(os.tmpdir(), `misskey-drive-test-${Date.now()}-db.txt`);
			await fs.writeFile(tmpFile, 'hello');

			try {
				await expect((instance as unknown as {
					save: (file: MiDriveFile, filePath: string, name: string, type: string, hash: string, size: number) => Promise<MiDriveFile>;
				}).save({ id: 'df4', uri: null } as MiDriveFile, tmpFile, 'hello.txt', 'text/plain', 'abc', 5))
					.rejects.toThrow('db insert failed');
				expect(s3Service.delete).toHaveBeenCalledTimes(1);
			} finally {
				await fs.rm(tmpFile, { force: true });
			}
		});
	});
});
