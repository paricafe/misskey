/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Bull from 'bullmq';
import { EntityNotFoundError, QueryFailedError } from 'typeorm';
import { describe, expect, test, vi } from 'vitest';
import { DriveService, DRIVE_FILE_MAX_URL_LENGTH, exceedsDriveFileUrlLimit } from './DriveService.js';
import { MiDriveFile } from '@/models/DriveFile.js';
import { MiUser } from '@/models/User.js';

function makeUrl(length: number): string {
	const prefix = 'https://remote.example/';
	return prefix + 'a'.repeat(length - prefix.length);
}

function createService(opts: { useObjectStorage?: boolean; isLink?: boolean } = {}) {
	const registerLogger = { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn(), succ: vi.fn() };
	const downloaderLogger = { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn(), succ: vi.fn() };
	const deleteLogger = { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn(), succ: vi.fn() };
	const downloadService = { downloadUrl: vi.fn().mockResolvedValue({ filename: 'pic.png' }) };
	const roleService = { getUserPolicies: vi.fn().mockResolvedValue({ alwaysMarkNsfw: false, uploadableFileTypes: ['*'], driveCapacityMb: 100, maxFileSizeMb: 10 }), isModerator: vi.fn().mockResolvedValue(false) };
	const userEntityService = { isRemoteUser: vi.fn().mockReturnValue(true), isLocalUser: vi.fn().mockReturnValue(false) };
	const fileInfoService = {
		getFileInfo: vi.fn().mockResolvedValue({
			md5: 'deadbeef',
			size: 12,
			type: { mime: 'image/png', ext: 'png' },
			sensitive: false,
			porn: false,
		}),
	};
	const driveFileEntityService = {
		validateFileName: vi.fn().mockReturnValue(true),
		calcDriveUsageOf: vi.fn().mockResolvedValue(0),
		pack: vi.fn().mockResolvedValue({ id: 'df-1' }),
	};
	const driveFoldersRepository = { findOneBy: vi.fn().mockResolvedValue(null) };
	const insertQuery = {
		insert: vi.fn().mockReturnThis(),
		values: vi.fn().mockReturnThis(),
		returning: vi.fn().mockReturnThis(),
		execute: vi.fn().mockResolvedValue({ raw: [{ id: 'df-1', isLink: false }] }),
	};
	const driveFilesRepository = {
		findOneBy: vi.fn().mockResolvedValue(null),
		insertOne: vi.fn(async (file: MiDriveFile) => file),
		createQueryBuilder: vi.fn().mockReturnValue(insertQuery),
		update: vi.fn().mockResolvedValue({ affected: 1 }),
	};
	const userProfilesRepository = { findOneBy: vi.fn().mockResolvedValue(null) };
	const usersRepository = { findOneByOrFail: vi.fn().mockResolvedValue({ id: 'u1', host: 'remote.example' }) };
	const idService = { gen: vi.fn().mockReturnValue('df-1') };
	const utilityService = { isMediaSilencedHost: vi.fn().mockReturnValue(false) };
	const globalEventService = { publishMainStream: vi.fn(), publishDriveStream: vi.fn() };
	const s3Service = { upload: vi.fn().mockResolvedValue(undefined), delete: vi.fn().mockResolvedValue({}) };
	const internalStorageService = {
		saveFromPath: vi.fn((key: string) => `https://local.example/files/${key}`),
		saveFromBuffer: vi.fn((key: string) => `https://local.example/files/${key}`),
		del: vi.fn(),
	};
	const meta = {
		useObjectStorage: opts.useObjectStorage ?? false,
		objectStorageBaseUrl: 'https://cdn.example',
		objectStorageBucket: 'bucket',
		objectStoragePrefix: null,
		objectStorageSetPublicRead: false,
		sensitiveMediaDetection: 'none',
		sensitiveMediaDetectionSensitivity: 'medium',
		enableSensitiveMediaDetectionForVideos: false,
		mediaSilencedHosts: [],
		setSensitiveFlagAutomatically: false,
		enableChartsForFederatedInstances: false,
	};
	const service = Object.create(DriveService.prototype) as DriveService;
	Object.assign(service, {
		meta,
		registerLogger,
		downloaderLogger,
		deleteLogger,
		downloadService,
		roleService,
		userEntityService,
		fileInfoService,
		driveFileEntityService,
		driveFoldersRepository,
		driveFilesRepository,
		userProfilesRepository,
		usersRepository,
		idService,
		utilityService,
		globalEventService,
		s3Service,
		internalStorageService,
		driveChart: { update: vi.fn() },
		perUserDriveChart: { update: vi.fn() },
		instanceChart: { updateDrive: vi.fn() },
	});
	Object.defineProperty(service, 'generateAlts', {
		value: vi.fn().mockResolvedValue({
			webpublic: null,
			thumbnail: { data: Buffer.from('thumb'), ext: 'webp', type: 'image/webp' },
		}),
		configurable: true,
		writable: true,
	});
	return {
		service,
		registerLogger,
		downloaderLogger,
		downloadService,
		roleService,
		driveFilesRepository,
		insertQuery,
		s3Service,
		internalStorageService,
	};
}

const remoteUser = { id: 'remote-user', host: 'remote.example' };

describe('DriveService URL limits, missing user references, and internal storage cleanup', () => {
	test('exceedsDriveFileUrlLimit counts Unicode code points without truncating', () => {
		expect(exceedsDriveFileUrlLimit(null)).toBe(false);
		expect(exceedsDriveFileUrlLimit(makeUrl(DRIVE_FILE_MAX_URL_LENGTH))).toBe(false);
		expect(exceedsDriveFileUrlLimit(makeUrl(DRIVE_FILE_MAX_URL_LENGTH + 1))).toBe(true);
		const emojiPrefix = 'https://remote.example/';
		const exactEmojiUrl = emojiPrefix + '😀'.repeat(DRIVE_FILE_MAX_URL_LENGTH - emojiPrefix.length);
		expect(exactEmojiUrl.length).toBeGreaterThan(DRIVE_FILE_MAX_URL_LENGTH);
		expect(exceedsDriveFileUrlLimit(exactEmojiUrl)).toBe(false);
	});

	test('uploadFromUrl rejects overlong url and uri before downloading and logs warn', async () => {
		const { service, downloadService, downloaderLogger } = createService();
		const overlong = makeUrl(DRIVE_FILE_MAX_URL_LENGTH + 1);

		await expect(service.uploadFromUrl({ url: overlong, user: remoteUser, isLink: true })).rejects.toBeInstanceOf(Bull.UnrecoverableError);
		await expect(service.uploadFromUrl({ url: 'https://remote.example/ok.png', uri: overlong, user: remoteUser, isLink: true })).rejects.toBeInstanceOf(Bull.UnrecoverableError);
		expect(downloadService.downloadUrl).not.toHaveBeenCalled();
		expect(downloaderLogger.warn).toHaveBeenCalledTimes(2);
		expect(downloaderLogger.error).not.toHaveBeenCalled();
	});

	test('uploadFromUrl and addFile preserve exact 1024-char url and uri verbatim', async () => {
		const { service, downloadService, driveFilesRepository } = createService();
		const exact = makeUrl(DRIVE_FILE_MAX_URL_LENGTH);

		const file = await service.uploadFromUrl({ url: exact, uri: exact, user: remoteUser, isLink: true });
		expect(downloadService.downloadUrl).toHaveBeenCalledWith(exact, expect.any(String));
		expect(file.url).toBe(exact);
		expect(file.uri).toBe(exact);
		expect(file.src).toBe(exact);
		expect(driveFilesRepository.insertOne).toHaveBeenCalledOnce();
	});

	test('addFile rejects overlong url or uri before role/file inspection', async () => {
		const { service, roleService } = createService();
		const overlong = makeUrl(DRIVE_FILE_MAX_URL_LENGTH + 1);

		await expect(service.addFile({ user: remoteUser, path: '/tmp/x', url: overlong, isLink: true })).rejects.toBeInstanceOf(Bull.UnrecoverableError);
		await expect(service.addFile({ user: remoteUser, path: '/tmp/x', uri: overlong, isLink: true })).rejects.toBeInstanceOf(Bull.UnrecoverableError);
		expect(roleService.getUserPolicies).not.toHaveBeenCalled();
	});

	test('addFile converts MiUser EntityNotFoundError to UnrecoverableError while rethrowing other entities', async () => {
		const { service, roleService } = createService();
		roleService.getUserPolicies.mockRejectedValueOnce(new EntityNotFoundError(MiUser, { id: remoteUser.id }));
		await expect(service.addFile({ user: remoteUser, path: '/tmp/x', isLink: true })).rejects.toBeInstanceOf(Bull.UnrecoverableError);

		const otherErr = new EntityNotFoundError('MiRole', { id: 'role-1' });
		roleService.getUserPolicies.mockRejectedValueOnce(otherErr);
		await expect(service.addFile({ user: remoteUser, path: '/tmp/x', isLink: true })).rejects.toBe(otherErr);
	});

	test('addFile converts FK_860fa6f6c7df5bb887249fba22e to UnrecoverableError across isLink, S3, and internal storage with cleanup', async () => {
		const userFkError = new QueryFailedError('INSERT INTO "drive_file"', [], Object.assign(
			new Error('insert or update on table "drive_file" violates foreign key constraint "FK_860fa6f6c7df5bb887249fba22e"'),
			{ code: '23503', constraint: 'FK_860fa6f6c7df5bb887249fba22e' },
		));

		const linkCtx = createService();
		linkCtx.driveFilesRepository.insertOne.mockRejectedValueOnce(userFkError);
		await expect(linkCtx.service.addFile({ user: remoteUser, path: '/tmp/x', url: 'https://remote.example/a.png', uri: 'https://remote.example/a.png', isLink: true }))
			.rejects.toBeInstanceOf(Bull.UnrecoverableError);
		expect(linkCtx.registerLogger.error).not.toHaveBeenCalled();

		const s3Ctx = createService({ useObjectStorage: true });
		s3Ctx.insertQuery.execute.mockRejectedValueOnce(userFkError);
		await expect(s3Ctx.service.addFile({ user: remoteUser, path: '/tmp/x', url: 'https://remote.example/a.png', uri: 'https://remote.example/a.png', isLink: false }))
			.rejects.toBeInstanceOf(Bull.UnrecoverableError);
		expect(s3Ctx.s3Service.delete).toHaveBeenCalledTimes(2);

		const internalCtx = createService({ useObjectStorage: false });
		internalCtx.driveFilesRepository.insertOne.mockRejectedValueOnce(userFkError);
		await expect(internalCtx.service.addFile({ user: remoteUser, path: '/tmp/x', url: 'https://remote.example/a.png', uri: 'https://remote.example/a.png', isLink: false }))
			.rejects.toBeInstanceOf(Bull.UnrecoverableError);
		expect(internalCtx.internalStorageService.del).toHaveBeenCalledTimes(2);
	});

	test('addFile rethrows non-user FK violations and transient database errors', async () => {
		const folderFkError = new QueryFailedError('INSERT INTO "drive_file"', [], Object.assign(
			new Error('violates foreign key constraint "FK_bb90d1956dafc4068c28aa7560a"'),
			{ code: '23503', constraint: 'FK_bb90d1956dafc4068c28aa7560a' },
		));
		const transientErr = new Error('connection terminated unexpectedly');

		const ctx = createService();
		ctx.driveFilesRepository.insertOne.mockRejectedValueOnce(folderFkError);
		await expect(ctx.service.addFile({ user: remoteUser, path: '/tmp/x', url: 'https://remote.example/a.png', isLink: true }))
			.rejects.toBe(folderFkError);
		expect(ctx.registerLogger.error).toHaveBeenCalledWith(folderFkError);

		ctx.driveFilesRepository.insertOne.mockRejectedValueOnce(transientErr);
		await expect(ctx.service.addFile({ user: remoteUser, path: '/tmp/x', url: 'https://remote.example/a.png', isLink: true }))
			.rejects.toBe(transientErr);
	});

	test('internal storage save cleans up written files on write failure or confirmed DB constraint error, but retains on unknown error', async () => {
		const writeCtx = createService({ useObjectStorage: false });
		writeCtx.internalStorageService.saveFromBuffer.mockImplementationOnce(() => {
			throw new Error('disk full');
		});
		await expect((writeCtx.service as unknown as {
			save: (file: MiDriveFile, p: string, name: string, type: string, hash: string, size: number) => Promise<MiDriveFile>;
		}).save(new MiDriveFile(), '/tmp/x', 'a.png', 'image/png', 'md5', 10)).rejects.toThrow('disk full');
		expect(writeCtx.internalStorageService.del).toHaveBeenCalledTimes(1);

		const dbConstraintCtx = createService({ useObjectStorage: false });
		const uniqueErr = new QueryFailedError('INSERT', [], Object.assign(new Error('duplicate'), { code: '23505' }));
		dbConstraintCtx.driveFilesRepository.insertOne.mockRejectedValueOnce(uniqueErr);
		await expect((dbConstraintCtx.service as unknown as {
			save: (file: MiDriveFile, p: string, name: string, type: string, hash: string, size: number) => Promise<MiDriveFile>;
		}).save(new MiDriveFile(), '/tmp/x', 'a.png', 'image/png', 'md5', 10)).rejects.toBe(uniqueErr);
		expect(dbConstraintCtx.internalStorageService.del).toHaveBeenCalledTimes(2);

		const unknownErrCtx = createService({ useObjectStorage: false });
		const lostErr = new Error('connection lost');
		unknownErrCtx.driveFilesRepository.insertOne.mockRejectedValueOnce(lostErr);
		await expect((unknownErrCtx.service as unknown as {
			save: (file: MiDriveFile, p: string, name: string, type: string, hash: string, size: number) => Promise<MiDriveFile>;
		}).save(new MiDriveFile(), '/tmp/x', 'a.png', 'image/png', 'md5', 10)).rejects.toBe(lostErr);
		expect(unknownErrCtx.internalStorageService.del).not.toHaveBeenCalled();
	});
});
