/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import { afterAll, beforeAll, beforeEach, describe, test, expect } from 'vitest';
import { Test } from '@nestjs/testing';
import {
	CompleteMultipartUploadCommand,
	CreateMultipartUploadCommand,
	PutObjectCommand,
	S3Client,
	UploadPartCommand,
} from '@aws-sdk/client-s3';
import { mockClient } from 'aws-sdk-client-mock';
import { GlobalModule } from '@/GlobalModule.js';
import { CoreModule } from '@/core/CoreModule.js';
import { S3Service, resolveObjectStorageEndpointUrl } from '@/core/S3Service.js';
import { MiMeta } from '@/models/_.js';
import type { TestingModule } from '@nestjs/testing';

describe('S3Service', () => {
	let app: TestingModule;
	let s3Service: S3Service;
	const s3Mock = mockClient(S3Client);

	beforeAll(async () => {
		app = await Test.createTestingModule({
			imports: [GlobalModule, CoreModule],
			providers: [S3Service],
		}).compile();
		app.enableShutdownHooks();
		s3Service = app.get<S3Service>(S3Service);
	});

	beforeEach(async () => {
		s3Mock.reset();
	});

	afterAll(async () => {
		await app.close();
	});

	describe('upload', () => {
		test('upload a file', async () => {
			s3Mock.on(PutObjectCommand).resolves({});

			await s3Service.upload({ objectStorageRegion: 'us-east-1' } as MiMeta, {
				Bucket: 'fake',
				Key: 'fake',
				Body: 'x',
			});
		});

		test('upload a large file', async () => {
			s3Mock.on(CreateMultipartUploadCommand).resolves({ UploadId: '1' });
			s3Mock.on(UploadPartCommand).resolves({ ETag: '1' });
			s3Mock.on(CompleteMultipartUploadCommand).resolves({ Bucket: 'fake', Key: 'fake' });

			await s3Service.upload({} as MiMeta, {
				Bucket: 'fake',
				Key: 'fake',
				Body: 'x'.repeat(8 * 1024 * 1024 + 1),
			});
		});

		test('upload a file error', async () => {
			s3Mock.on(PutObjectCommand).rejects({ name: 'Fake Error' });

			await expect(s3Service.upload({ objectStorageRegion: 'us-east-1' } as MiMeta, {
				Bucket: 'fake',
				Key: 'fake',
				Body: 'x',
			})).rejects.toThrow(Error);
		});

		test('upload a large file error', async () => {
			s3Mock.on(UploadPartCommand).rejects();

			await expect(s3Service.upload({} as MiMeta, {
				Bucket: 'fake',
				Key: 'fake',
				Body: 'x'.repeat(8 * 1024 * 1024 + 1),
			})).rejects.toThrow(Error);
		});
	});

	describe('getS3Client endpoint port resolution', () => {
		test('objectStorageEndpoint にポートが無ければ objectStoragePort を付与する', async () => {
			const client = s3Service.getS3Client({
				objectStorageEndpoint: '127.0.0.1',
				objectStoragePort: 19000,
				objectStorageUseSSL: false,
				objectStorageUseProxy: false,
				objectStorageAccessKey: null,
				objectStorageSecretKey: null,
			} as MiMeta);

			const endpoint = await client.config.endpoint?.();
			expect(endpoint?.hostname).toBe('127.0.0.1');
			expect(endpoint?.port).toBe(19000);
			expect(resolveObjectStorageEndpointUrl({
				objectStorageEndpoint: 'minio.local',
				objectStoragePort: 9000,
				objectStorageUseSSL: true,
			} as MiMeta).href).toBe('https://minio.local:9000/');
		});

		test('objectStorageEndpoint に明示ポートがある場合は objectStoragePort を重複付与しない', async () => {
			const client = s3Service.getS3Client({
				objectStorageEndpoint: '127.0.0.1:19001',
				objectStoragePort: 9000,
				objectStorageUseSSL: false,
				objectStorageUseProxy: false,
				objectStorageAccessKey: null,
				objectStorageSecretKey: null,
			} as MiMeta);

			const endpoint = await client.config.endpoint?.();
			expect(endpoint?.hostname).toBe('127.0.0.1');
			expect(endpoint?.port).toBe(19001);
			expect(resolveObjectStorageEndpointUrl({
				objectStorageEndpoint: '[::1]',
				objectStoragePort: 19000,
				objectStorageUseSSL: false,
			} as MiMeta).href).toBe('http://[::1]:19000/');
		});
	});
});
