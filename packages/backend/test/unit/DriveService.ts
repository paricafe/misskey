/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, test, expect, vi } from 'vitest';
import { QueryFailedError } from 'typeorm';
import { mockDeep } from 'vitest-mock-extended';
import { Test, type TestingModule } from '@nestjs/testing';
import {
	DeleteObjectCommand,
	DeleteObjectCommandOutput,
	InvalidObjectState,
	NoSuchKey,
	S3Client,
} from '@aws-sdk/client-s3';
import { mockClient } from 'aws-sdk-client-mock';
import { DriveService } from '@/core/DriveService.js';
import { MiDriveFile } from '@/models/DriveFile.js';
import type { DriveFilesRepository, MiMeta } from '@/models/_.js';
import type { S3Service } from '@/core/S3Service.js';

describe('DriveService', () => {
	let app: TestingModule;
	let driveService: DriveService;
	const s3Mock = mockClient(S3Client);

	describe('Object storage', () => {
		beforeAll(async () => {
			const { GlobalModule } = await import('@/GlobalModule.js');
			const { CoreModule } = await import('@/core/CoreModule.js');
			app = await Test.createTestingModule({
				imports: [GlobalModule, CoreModule],
				providers: [DriveService],
			}).compile();
			app.enableShutdownHooks();
			driveService = app.get<DriveService>(DriveService);
		});

		beforeEach(async () => {
			s3Mock.reset();
			vi.restoreAllMocks();
		});

		afterAll(async () => {
			await app.close();
		});

		test('removes a successful upload and skips DB registration when a thumbnail fails', async () => {
			const meta = driveService['meta'];
			const previous = meta.useObjectStorage;
			meta.useObjectStorage = true;
			try {
				vi.spyOn(driveService, 'generateAlts').mockResolvedValue({
					webpublic: null,
					thumbnail: { data: Buffer.from('thumbnail'), ext: 'webp', type: 'image/webp' },
				});
				const upload = vi.spyOn(driveService['s3Service'], 'upload')
					.mockResolvedValueOnce(undefined)
					.mockRejectedValueOnce(new Error('thumbnail failed'));
				const remove = vi.spyOn(driveService, 'deleteObjectStorageFile').mockResolvedValue(undefined);
				const insert = vi.spyOn(driveService['driveFilesRepository'], 'insertOne');

				await expect(driveService['save'](new MiDriveFile(), 'path', 'test.png', 'image/png', 'hash', 42))
					.rejects.toThrow('thumbnail failed');
				expect(upload.mock.calls[0][2]).toEqual({ path: 'path', size: 42 });
				expect(remove).toHaveBeenCalledExactlyOnceWith(upload.mock.calls[0][1].Key);
				expect(insert).not.toHaveBeenCalled();
			} finally {
				meta.useObjectStorage = previous;
			}
		});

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

			const insert = { insert: vi.fn().mockReturnThis(), values: vi.fn().mockReturnThis(), returning: vi.fn().mockReturnThis(), execute: vi.fn() };
			driveFilesRepository.createQueryBuilder.mockReturnValue(insert as never);
			const save = () => (instance as unknown as {
				save: (file: MiDriveFile, filePath: string, name: string, type: string, hash: string, size: number) => Promise<MiDriveFile>;
			}).save({ id: 'df4', uri: null } as MiDriveFile, import.meta.filename, 'hello.txt', 'text/plain', 'abc', 5);
			return { instance, s3Service, driveFilesRepository, generateAlts, save, insert, logger };
		}

		test('propagates S3 upload failure without inserting drive_file into DB', async () => {
			const { instance, s3Service, driveFilesRepository } = createIsolatedDriveService();
			s3Service.upload.mockRejectedValue(new Error('S3 connection refused'));
			const tmpFile = path.join(os.tmpdir(), `misskey-drive-test-${Date.now()}-fail.txt`);
			await fs.writeFile(tmpFile, 'hello');

			try {
				await expect((instance as unknown as {
					save: (file: MiDriveFile, filePath: string, name: string, type: string, hash: string, size: number) => Promise<MiDriveFile>;
				}).save({ id: 'df1', uri: null } as MiDriveFile, tmpFile, 'hello.txt', 'text/plain', 'abc', 5))
					.rejects.toThrow('S3 connection refused');
				expect(driveFilesRepository.createQueryBuilder).not.toHaveBeenCalled();
				expect(s3Service.delete).not.toHaveBeenCalled();
			} finally {
				await fs.rm(tmpFile, { force: true });
			}
		});

		test('deletes already uploaded S3 objects when a sibling alt upload fails', async () => {
			const { instance, s3Service, driveFilesRepository, generateAlts } = createIsolatedDriveService();
			generateAlts.mockResolvedValue({
				webpublic: null,
				thumbnail: { data: Buffer.from('thumb'), ext: 'webp', type: 'image/webp' },
			} as never);
			s3Service.upload
				.mockResolvedValueOnce(undefined)
				.mockRejectedValueOnce(new Error('thumbnail upload failed'));
			s3Service.delete.mockResolvedValue({} as DeleteObjectCommandOutput);
			const tmpFile = path.join(os.tmpdir(), `misskey-drive-test-${Date.now()}-partial.png`);
			await fs.writeFile(tmpFile, 'pngdata');

			try {
				await expect((instance as unknown as {
					save: (file: MiDriveFile, filePath: string, name: string, type: string, hash: string, size: number) => Promise<MiDriveFile>;
				}).save({ id: 'df3', uri: null } as MiDriveFile, tmpFile, 'a.png', 'image/png', 'abc', 7))
					.rejects.toThrow('thumbnail upload failed');
				expect(driveFilesRepository.createQueryBuilder).not.toHaveBeenCalled();
				expect(s3Service.delete).toHaveBeenCalledTimes(1);
			} finally {
				await fs.rm(tmpFile, { force: true });
			}
		});

		test('returns the inserted row without a replica read', async () => {
			const { save, insert, s3Service, driveFilesRepository } = createIsolatedDriveService();
			s3Service.upload.mockResolvedValue(undefined);
			driveFilesRepository.insertOne.mockRejectedValue(new Error('replica lag'));
			insert.execute.mockResolvedValue({ raw: [{ id: 'df4', isLink: false }] });
			await expect(save()).resolves.toMatchObject({ id: 'df4', isLink: false });
			expect(insert.returning).toHaveBeenCalledWith('*');
			expect(s3Service.delete).not.toHaveBeenCalled();
		});

		test('preserves uploaded objects if the insert outcome is unknown', async () => {
			const { save, insert, s3Service, driveFilesRepository, logger } = createIsolatedDriveService();
			s3Service.upload.mockResolvedValue(undefined);
			const error = new Error('connection lost');
			driveFilesRepository.insertOne.mockRejectedValue(error);
			insert.execute.mockRejectedValue(error);
			await expect(save()).rejects.toBe(error);
			expect(s3Service.delete).not.toHaveBeenCalled();
			expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('df4'), error);
		});

		test('deletes uploaded objects on a rejected insert and reports cleanup errors', async () => {
			const { save, insert, s3Service, logger } = createIsolatedDriveService();
			s3Service.upload.mockResolvedValue(undefined);
			s3Service.delete.mockRejectedValue(new Error('storage unavailable'));
			const error = new QueryFailedError('insert', undefined, Object.assign(new Error('duplicate'), { code: '23505' }));
			insert.execute.mockRejectedValue(error);
			await expect(save()).rejects.toBe(error);
			expect(s3Service.delete).toHaveBeenCalledTimes(1);
			expect(logger.error).toHaveBeenCalled();
		});
	});
});
