/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import * as Bull from 'bullmq';
import sharp, { type Sharp } from 'sharp';
import { sharpBmp } from '@misskey-dev/sharp-read-bmp';
import { EntityNotFoundError, In, IsNull, QueryFailedError } from 'typeorm';
import type { PutObjectCommandInput } from '@aws-sdk/client-s3';
import { DI } from '@/di-symbols.js';
import type { DriveFilesRepository, UsersRepository, DriveFoldersRepository, UserProfilesRepository, MiMeta } from '@/models/_.js';
import type { Config } from '@/config.js';
import Logger from '@/logger.js';
import type { MiRemoteUser, MiUser } from '@/models/User.js';
import { MiDriveFile } from '@/models/DriveFile.js';
import { IdService } from '@/core/IdService.js';
import { isDuplicateKeyValueError } from '@/misc/is-duplicate-key-value-error.js';
import { FILE_TYPE_BROWSERSAFE } from '@/const.js';
import { IdentifiableError } from '@/misc/identifiable-error.js';
import { StatusError } from '@/misc/status-error.js';
import { contentDisposition } from '@/misc/content-disposition.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { VideoProcessingService } from '@/core/VideoProcessingService.js';
import { ImageProcessingService, type IImage } from '@/core/ImageProcessingService.js';
import { QueueService } from '@/core/QueueService.js';
import type { MiDriveFolder } from '@/models/content-models.js';
import { createTemp } from '@/misc/create-temp.js';
import { DriveChart, InstanceChart, PerUserDriveChart } from '@/core/chart/charts.js';
import { DownloadService } from '@/core/DownloadService.js';
import { resolveObjectStorageEndpointUrl, S3Service, type S3UploadSource } from '@/core/S3Service.js';
import { InternalStorageService } from '@/core/InternalStorageService.js';
import { DriveFileEntityService } from '@/core/entities/DriveFileEntityService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { FileInfoService } from '@/core/FileInfoService.js';
import { bindThis } from '@/decorators.js';
import { RoleService } from '@/core/RoleService.js';
import { correctFilename } from '@/misc/correct-filename.js';
import { isMimeImage } from '@/misc/is-mime-image.js';
import { ModerationLogService } from '@/core/ModerationLogService.js';
import { UtilityService } from '@/core/UtilityService.js';

type AddFileArgs = {
	user: { id: MiUser['id']; host: MiUser['host'] } | null;
	path: string;
	name?: string | null;
	comment?: string | null;
	folderId?: any;
	force?: boolean;
	isLink?: boolean;
	url?: string | null;
	uri?: string | null;
	sensitive?: boolean | null;
	ext?: string | null;
	skipPolicyCheck?: boolean;
	requestIp?: string | null;
	requestHeaders?: Record<string, string> | null;
};

type UploadFromUrlArgs = {
	url: string;
	user: { id: MiUser['id']; host: MiUser['host'] } | null;
	folderId?: MiDriveFolder['id'] | null;
	uri?: string | null;
	sensitive?: boolean;
	force?: boolean;
	isLink?: boolean;
	comment?: string | null;
	requestIp?: string | null;
	requestHeaders?: Record<string, string> | null;
};

const MIME_TO_EXT: Record<string, string> = {
	'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp',
	'image/avif': '.avif', 'image/apng': '.apng', 'image/vnd.mozilla.apng': '.apng',
};
const SENSITIVITY_THRESHOLD: Record<string, number> = { veryHigh: 0.1, high: 0.3, low: 0.7, veryLow: 0.9 };
export const DRIVE_FILE_MAX_URL_LENGTH = 1024;
const DRIVE_FILE_USER_FK_CONSTRAINT = 'FK_860fa6f6c7df5bb887249fba22e';

export function exceedsDriveFileUrlLimit(value: string | null | undefined): boolean {
	if (value == null || value.length <= DRIVE_FILE_MAX_URL_LENGTH) return false;
	return Array.from(value).length > DRIVE_FILE_MAX_URL_LENGTH;
}

function isMissingDriveUserEntityError(err: unknown): boolean {
	if (!(err instanceof EntityNotFoundError) && !(err instanceof Error && err.name === 'EntityNotFoundError')) {
		return false;
	}
	return /\bMiUser\b/.test(err.message);
}

function isDriveFileUserFkError(err: unknown): boolean {
	if (!(err instanceof QueryFailedError)) return false;
	const driverError = err.driverError as { code?: string; constraint?: string } | undefined;
	if (driverError?.code !== undefined && driverError.code !== '23503') return false;
	if (driverError?.constraint !== undefined) {
		return driverError.constraint === DRIVE_FILE_USER_FK_CONSTRAINT;
	}
	return err.message.includes(DRIVE_FILE_USER_FK_CONSTRAINT);
}

@Injectable()
export class DriveService {
	public static NoSuchFolderError = class extends Error {};
	public static InvalidFileNameError = class extends Error {};
	public static CannotUnmarkSensitiveError = class extends Error {};
	private registerLogger: Logger;
	private downloaderLogger: Logger;
	private deleteLogger: Logger;

	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.meta) private meta: MiMeta,
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.userProfilesRepository) private userProfilesRepository: UserProfilesRepository,
		@Inject(DI.driveFilesRepository) private driveFilesRepository: DriveFilesRepository,
		@Inject(DI.driveFoldersRepository) private driveFoldersRepository: DriveFoldersRepository,
		private fileInfoService: FileInfoService,
		private userEntityService: UserEntityService,
		private driveFileEntityService: DriveFileEntityService,
		private idService: IdService,
		private downloadService: DownloadService,
		private internalStorageService: InternalStorageService,
		private s3Service: S3Service,
		private imageProcessingService: ImageProcessingService,
		private videoProcessingService: VideoProcessingService,
		private globalEventService: GlobalEventService,
		private queueService: QueueService,
		private roleService: RoleService,
		private moderationLogService: ModerationLogService,
		private driveChart: DriveChart,
		private perUserDriveChart: PerUserDriveChart,
		private instanceChart: InstanceChart,
		private utilityService: UtilityService,
	) {
		const logger = new Logger('drive', 'blue');
		this.registerLogger = logger.createSubLogger('register', 'yellow');
		this.downloaderLogger = logger.createSubLogger('downloader');
		this.deleteLogger = logger.createSubLogger('delete');
	}

	private getStorageKeys(file: MiDriveFile): string[] {
		const keys = [file.accessKey!];
		if (file.thumbnailUrl) keys.push(file.thumbnailAccessKey!);
		if (file.webpublicUrl) keys.push(file.webpublicAccessKey!);
		return keys;
	}

	private updateDriveCharts(file: MiDriveFile, isAdded: boolean) {
		this.driveChart.update(file, isAdded);
		if (file.userHost == null) this.perUserDriveChart.update(file, isAdded);
		else if (this.meta.enableChartsForFederatedInstances) this.instanceChart.updateDrive(file, isAdded);
	}

	private async logFileModeration(
		actor: MiUser,
		action: 'markSensitiveDriveFile' | 'unmarkSensitiveDriveFile' | 'deleteDriveFile',
		file: MiDriveFile,
	) {
		if (file.userId === actor.id || !(await this.roleService.isModerator(actor))) return;
		const owner = file.userId ? await this.usersRepository.findOneByOrFail({ id: file.userId }) : null;
		this.moderationLogService.log(actor, action, {
			fileId: file.id,
			fileUserId: file.userId,
			fileUserUsername: owner?.username ?? null,
			fileUserHost: owner?.host ?? null,
		});
	}

	@bindThis
	private async save(file: MiDriveFile, path: string, name: string, type: string, hash: string, size: number): Promise<MiDriveFile> {
		const alts = await this.generateAlts(path, type, !file.uri);
		file.webpublicType = alts.webpublic?.type ?? null;
		file.name = name;
		file.type = type;
		file.md5 = hash;
		file.size = size;

		const uploadedKeys: string[] = [];
		const internalKeys: string[] = [];

		if (this.meta.useObjectStorage) {
			let [ext] = name.match(/\.([a-zA-Z0-9_-]+)$/) ?? [''];
			if (ext === '') ext = MIME_TO_EXT[type] ?? '';
			if (!FILE_TYPE_BROWSERSAFE.includes(type)) ext = '';

			const baseUrl = this.meta.objectStorageBaseUrl
				?? `${resolveObjectStorageEndpointUrl(this.meta).href.replace(/\/$/, '')}/${this.meta.objectStorageBucket}`;
			const prefix = this.meta.objectStoragePrefix ? `${this.meta.objectStoragePrefix}/` : '';
			const key = `${prefix}${randomUUID()}${ext}`;

			const trackUpload = async (objectKey: string, source: S3UploadSource, objectType: string, objectExt?: string | null, filename?: string) => {
				await this.upload(objectKey, source, objectType, objectExt, filename);
				uploadedKeys.push(objectKey);
			};

			this.registerLogger.info(`uploading original: ${key}`);
			const uploads = [trackUpload(key, { path, size }, type, null, name)];
			let webpublicKey: string | null = null;
			let webpublicUrl: string | null = null;
			let thumbnailKey: string | null = null;
			let thumbnailUrl: string | null = null;

			if (alts.webpublic) {
				webpublicKey = `${prefix}webpublic-${randomUUID()}.${alts.webpublic.ext}`;
				webpublicUrl = `${baseUrl}/${webpublicKey}`;
				this.registerLogger.info(`uploading webpublic: ${webpublicKey}`);
				uploads.push(trackUpload(webpublicKey, alts.webpublic.data, alts.webpublic.type, alts.webpublic.ext, name));
			}
			if (alts.thumbnail) {
				thumbnailKey = `${prefix}thumbnail-${randomUUID()}.${alts.thumbnail.ext}`;
				thumbnailUrl = `${baseUrl}/${thumbnailKey}`;
				this.registerLogger.info(`uploading thumbnail: ${thumbnailKey}`);
				uploads.push(trackUpload(thumbnailKey, alts.thumbnail.data, alts.thumbnail.type, alts.thumbnail.ext, `${name}.thumbnail`));
			}

			const results = await Promise.allSettled(uploads);
			const rejected = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
			if (rejected) {
				await this.cleanupUploads(uploadedKeys);
				throw rejected.reason;
			}

			file.storedInternal = false;
			file.url = `${baseUrl}/${key}`;
			file.thumbnailUrl = thumbnailUrl;
			file.webpublicUrl = webpublicUrl;
			file.accessKey = key;
			file.thumbnailAccessKey = thumbnailKey;
			file.webpublicAccessKey = webpublicKey;
		} else {
			const accessKey = randomUUID();
			const thumbnailAccessKey = `thumbnail-${randomUUID()}`;
			const webpublicAccessKey = `webpublic-${randomUUID()}`;
			file.storedInternal = true;
			try {
				file.url = this.internalStorageService.saveFromPath(accessKey, path);
				internalKeys.push(accessKey);
				file.thumbnailUrl = alts.thumbnail ? this.internalStorageService.saveFromBuffer(thumbnailAccessKey, alts.thumbnail.data) : null;
				if (file.thumbnailUrl) {
					internalKeys.push(thumbnailAccessKey);
					this.registerLogger.info(`thumbnail stored: ${thumbnailAccessKey}`);
				}
				file.webpublicUrl = alts.webpublic ? this.internalStorageService.saveFromBuffer(webpublicAccessKey, alts.webpublic.data) : null;
				if (file.webpublicUrl) {
					internalKeys.push(webpublicAccessKey);
					this.registerLogger.info(`web stored: ${webpublicAccessKey}`);
				}
			} catch (err) {
				for (const key of internalKeys) this.internalStorageService.del(key);
				throw err;
			}
			file.accessKey = accessKey;
			file.thumbnailAccessKey = thumbnailAccessKey;
			file.webpublicAccessKey = webpublicAccessKey;
		}

		if (uploadedKeys.length === 0) {
			try {
				return await this.driveFilesRepository.insertOne(file);
			} catch (err) {
				if (err instanceof QueryFailedError && /^(22|23)[0-9A-Z]{3}$/.test((err.driverError as { code?: string } | undefined)?.code ?? '')) {
					for (const key of internalKeys) this.internalStorageService.del(key);
				}
				throw err;
			}
		}

		try {
			const result = await this.driveFilesRepository.createQueryBuilder().insert().values(file).returning('*').execute();
			return result.raw[0];
		} catch (err) {
			// A lost response can mean the row was committed. Only clean up confirmed data/constraint failures.
			if (err instanceof QueryFailedError && /^(22|23)[0-9A-Z]{3}$/.test(err.driverError.code)) {
				await this.cleanupUploads(uploadedKeys);
			} else {
				this.registerLogger.error(`Unconfirmed drive_file insert for ${file.id}, retained objects: ${uploadedKeys.join(', ')}`, err instanceof Error ? err : { err });
			}
			throw err;
		}
	}

	private async cleanupUploads(keys: string[]) {
		const results = await Promise.allSettled(keys.map(key => this.deleteObjectStorageFile(key)));
		for (const result of results) {
			if (result.status === 'rejected') this.deleteLogger.error(result.reason);
		}
	}

	@bindThis
	public async generateAlts(path: string, type: string, generateWeb: boolean) {
		if (type.startsWith('video/')) {
			if (this.config.videoThumbnailGenerator != null) return { webpublic: null, thumbnail: null };
			try {
				return { webpublic: null, thumbnail: await this.videoProcessingService.generateVideoThumbnail(path) };
			} catch (err) {
				this.registerLogger.warn(`GenerateVideoThumbnail failed: ${err}`);
				return { webpublic: null, thumbnail: null };
			}
		}

		if (!isMimeImage(type, 'sharp-convertible-image-with-bmp')) {
			this.registerLogger.debug('web image and thumbnail not created (cannot convert by sharp)');
			return { webpublic: null, thumbnail: null };
		}

		let img: Sharp;
		let satisfyWebpublic: boolean;
		let isAnimated: boolean;
		try {
			img = await sharpBmp(path, type);
			const metadata = await img.metadata();
			isAnimated = Boolean(metadata.pages && metadata.pages > 1);
			satisfyWebpublic = Boolean(
				type !== 'image/svg+xml' && type !== 'image/avif' &&
				!(metadata.exif ?? metadata.iptc ?? metadata.xmp ?? metadata.tifftagPhotoshop) &&
				metadata.width && metadata.width <= 2048 && metadata.height && metadata.height <= 2048,
			);
		} catch (err) {
			this.registerLogger.warn(`sharp failed: ${err}`);
			return { webpublic: null, thumbnail: null };
		}

		let webpublic: IImage | null = null;
		if (generateWeb && !satisfyWebpublic && !isAnimated) {
			this.registerLogger.info('creating web image');
			try {
				if (['image/jpeg', 'image/webp', 'image/avif'].includes(type)) webpublic = await this.imageProcessingService.convertSharpToWebp(img, 2048, 2048);
				else if (['image/png', 'image/bmp', 'image/svg+xml'].includes(type)) webpublic = await this.imageProcessingService.convertSharpToPng(img, 2048, 2048);
				else this.registerLogger.debug('web image not created (not an required image)');
			} catch (err) {
				this.registerLogger.warn('web image not created (an error occurred)', err as Error);
			}
		} else {
			this.registerLogger.info(satisfyWebpublic ? 'web image not created (original satisfies webpublic)' : isAnimated ? 'web image not created (animated image)' : 'web image not created (from remote)');
		}

		let thumbnail: IImage | null = null;
		try {
			thumbnail = isAnimated
				? await this.imageProcessingService.convertSharpToWebp(sharp(path, { animated: true }), 374, 317, { alphaQuality: 70 })
				: await this.imageProcessingService.convertSharpToWebp(img, 498, 422);
		} catch (err) {
			this.registerLogger.warn('thumbnail not created (an error occurred)', err as Error);
		}

		return { webpublic, thumbnail };
	}

	@bindThis
	private async upload(key: string, source: S3UploadSource, type: string, ext?: string | null, filename?: string) {
		if (type === 'image/apng') type = 'image/png';
		if (!FILE_TYPE_BROWSERSAFE.includes(type)) type = 'application/octet-stream';

		const params: Omit<PutObjectCommandInput, 'Body'> = {
			Bucket: this.meta.objectStorageBucket ?? undefined,
			Key: key,
			ContentType: type,
			CacheControl: 'max-age=31536000, immutable',
			...(filename ? { ContentDisposition: contentDisposition('inline', ext ? correctFilename(filename, ext) : filename) } : {}),
			...(this.meta.objectStorageSetPublicRead ? { ACL: 'public-read' } : {}),
		};

		try {
			await this.s3Service.upload(this.meta, params, source);
			this.registerLogger.debug(`Uploaded: ${params.Bucket}/${key}`);
			return key;
		} catch (err) {
			this.registerLogger.error(`Upload Failed: key = ${key}, filename = ${filename}`, err instanceof Error ? err : { err });
			throw err;
		}
	}

	@bindThis
	private async expireOldFile(user: MiRemoteUser, driveCapacity: number) {
		const q = this.driveFilesRepository.createQueryBuilder('file')
			.where('file.userId = :userId', { userId: user.id })
			.andWhere('file.isLink = FALSE');
		if (user.avatarId) q.andWhere('file.id != :avatarId', { avatarId: user.avatarId });
		if (user.bannerId) q.andWhere('file.id != :bannerId', { bannerId: user.bannerId });
		q.addSelect('SUM("file"."size") OVER (ORDER BY "file"."id" DESC ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)', 'acc_usage').orderBy('file.id', 'ASC');

		const rows = await q.getRawMany<{ acc_usage: number; file_id: string }>();
		for (const row of rows) {
			if (row.acc_usage <= driveCapacity) continue;
			const file = await this.driveFilesRepository.findOneBy({ id: row.file_id });
			if (file != null) this.deleteFile(file, true);
		}
	}

	@bindThis
	public async addFile({
		user, path, name = null, comment = null, folderId = null, force = false, isLink = false,
		url = null, uri = null, sensitive = null, requestIp = null, requestHeaders = null, ext = null, skipPolicyCheck = false,
	}: AddFileArgs): Promise<MiDriveFile> {
		if (exceedsDriveFileUrlLimit(url) || exceedsDriveFileUrlLimit(uri)) {
			this.registerLogger.warn(`Skipped drive file with overlong URL/URI (url=${url?.length ?? 0}, uri=${uri?.length ?? 0})`);
			throw new Bull.UnrecoverableError('skip: drive file URL or URI exceeds 1024 characters');
		}
		try {
			const userRoleNSFW = Boolean(user && (await this.roleService.getUserPolicies(user.id)).alwaysMarkNsfw);
			const skipNsfwCheck = user == null || userRoleNSFW || this.meta.sensitiveMediaDetection === 'none' ||
				(this.meta.sensitiveMediaDetection === 'local' && this.userEntityService.isRemoteUser(user)) ||
				(this.meta.sensitiveMediaDetection === 'remote' && this.userEntityService.isLocalUser(user));

			const info = await this.fileInfoService.getFileInfo(path, {
				fileName: name,
				skipSensitiveDetection: skipNsfwCheck,
				sensitiveThreshold: SENSITIVITY_THRESHOLD[this.meta.sensitiveMediaDetectionSensitivity] ?? 0.5,
				sensitiveThresholdForPorn: 0.75,
				enableSensitiveMediaDetectionForVideos: this.meta.enableSensitiveMediaDetectionForVideos,
			});
			this.registerLogger.info(JSON.stringify(info));

			const detectedName = correctFilename((name && this.driveFileEntityService.validateFileName(name)) ? name : 'untitled', ext ?? info.type.ext);
			const folder = folderId ? await this.driveFoldersRepository.findOneBy({ id: folderId, userId: user ? user.id : IsNull() }) : null;
			if (folderId && folder == null) throw new IdentifiableError('b9adda75-abe9-4c6d-bf12-b5575833960d', 'No such folder.');

			if (user && !force) {
				const matched = await this.driveFilesRepository.findOneBy({ md5: info.md5, userId: user.id });
				if (matched) {
					this.registerLogger.info(`file with same hash is found: ${matched.id}`);
					if (sensitive && !matched.isSensitive) {
						await this.driveFilesRepository.update({ id: matched.id }, { isSensitive: true });
						matched.isSensitive = true;
					}
					return matched;
				}
			}

			this.registerLogger.debug(`ADD DRIVE FILE: user ${user?.id ?? 'not set'}, name ${detectedName}, tmp ${path}`);

			if (user != null && !isLink && !skipPolicyCheck) {
				const isLocalUser = this.userEntityService.isLocalUser(user);
				const isModerator = isLocalUser ? await this.roleService.isModerator(user) : false;
				if (!isModerator) {
					const policies = await this.roleService.getUserPolicies(user.id);
					const isAllowed = policies.uploadableFileTypes.some(mimeType =>
						mimeType === '*' || mimeType === '*/*' || (mimeType.endsWith('/*') ? info.type.mime.startsWith(mimeType.slice(0, -1)) : info.type.mime === mimeType));
					if (!isAllowed) throw new IdentifiableError('bd71c601-f9b0-4808-9137-a330647ced9b', `Unallowed file type: ${info.type.mime}`);

					const driveCapacity = 1024 * 1024 * policies.driveCapacityMb;
					const maxFileSize = 1024 * 1024 * policies.maxFileSizeMb;
					if (maxFileSize < info.size && isLocalUser) throw new IdentifiableError('f9e4e5f3-4df4-40b5-b400-f236945f7073', 'Max file size exceeded.');

					const usage = await this.driveFileEntityService.calcDriveUsageOf(user);
					this.registerLogger.debug('drive capacity override applied');
					this.registerLogger.debug(`overrideCap: ${driveCapacity}bytes, usage: ${usage}bytes, u+s: ${usage + info.size}bytes`);
					if (driveCapacity < usage + info.size) {
						if (isLocalUser) throw new IdentifiableError('c6244ed2-a39a-4e1c-bf93-f0fbd7764fa6', 'No free space.');
						await this.expireOldFile(await this.usersRepository.findOneByOrFail({ id: user.id }) as MiRemoteUser, driveCapacity - info.size);
					}
				}
			}

			const properties: { width?: number; height?: number; orientation?: number } = {};
			if (info.width) { properties.width = info.width; properties.height = info.height; }
			if (info.orientation != null) properties.orientation = info.orientation;

			const profile = user ? await this.userProfilesRepository.findOneBy({ userId: user.id }) : null;
			let file = new MiDriveFile();
			file.id = this.idService.gen();
			file.userId = user ? user.id : null;
			file.userHost = user ? user.host : null;
			file.folderId = folder !== null ? folder.id : null;
			file.comment = comment;
			file.properties = properties;
			file.blurhash = info.blurhash ?? null;
			file.isLink = isLink;
			file.requestIp = requestIp;
			file.requestHeaders = requestHeaders;
			file.maybeSensitive = info.sensitive;
			file.maybePorn = info.porn;
			file.isSensitive = Boolean(
				(user && this.userEntityService.isLocalUser(user) && profile!.alwaysMarkNsfw) ||
				(user ? (sensitive ?? false) : false) ||
				(user && this.utilityService.isMediaSilencedHost(this.meta.mediaSilencedHosts, user.host)) ||
				(info.sensitive && (profile?.autoSensitive || this.meta.setSensitiveFlagAutomatically)) ||
				userRoleNSFW,
			);

			if (url !== null) {
				file.src = url;
				if (isLink) {
					file.url = url;
					file.accessKey = randomUUID();
					file.thumbnailAccessKey = `thumbnail-${randomUUID()}`;
					file.webpublicAccessKey = `webpublic-${randomUUID()}`;
				}
			}
			if (uri !== null) file.uri = uri;

			if (isLink) {
				file.size = 0;
				file.md5 = info.md5;
				file.name = detectedName;
				file.type = info.type.mime;
				file.storedInternal = false;
				try {
					file = await this.driveFilesRepository.insertOne(file);
				} catch (err) {
					if (!isDuplicateKeyValueError(err)) {
						if (!(user != null && isDriveFileUserFkError(err))) {
							this.registerLogger.error(err as Error);
						}
						throw err;
					}
					this.registerLogger.info(`already registered ${file.uri}`);
					file = (await this.driveFilesRepository.findOneBy({ uri: file.uri!, userId: user ? user.id : IsNull() }))!;
				}
			} else {
				file = await this.save(file, path, detectedName, info.type.mime, info.md5, info.size);
			}

			this.registerLogger.succ(`drive file has been created ${file.id}`);
			if (user) {
				this.driveFileEntityService.pack(file, { self: true }).then(packedFile => {
					this.globalEventService.publishMainStream(user.id, 'driveFileCreated', packedFile);
					this.globalEventService.publishDriveStream(user.id, 'fileCreated', packedFile);
				});
			}
			this.updateDriveCharts(file, true);
			return file;
		} catch (err) {
			if (user != null && (isMissingDriveUserEntityError(err) || isDriveFileUserFkError(err))) {
				this.registerLogger.warn(`Skipped drive file registration for missing user ${user.id}: ${err}`);
				throw new Bull.UnrecoverableError(`skip: drive file owner not found (${user.id})`);
			}
			throw err;
		}
	}

	@bindThis
	public async updateFile(file: MiDriveFile, values: Partial<MiDriveFile>, updater: MiUser) {
		const alwaysMarkNsfw = (await this.roleService.getUserPolicies(file.userId)).alwaysMarkNsfw;
		if (values.name != null && !this.driveFileEntityService.validateFileName(values.name)) throw new DriveService.InvalidFileNameError();
		if (values.isSensitive !== undefined && values.isSensitive !== file.isSensitive && alwaysMarkNsfw && !values.isSensitive) {
			throw new DriveService.CannotUnmarkSensitiveError();
		}
		if (values.folderId != null && (await this.driveFoldersRepository.findOneBy({ id: values.folderId, userId: file.userId! })) == null) {
			throw new DriveService.NoSuchFolderError();
		}

		await this.driveFilesRepository.update(file.id, values);
		const fileObj = await this.driveFileEntityService.pack(file.id, { self: true });
		if (file.userId) this.globalEventService.publishDriveStream(file.userId, 'fileUpdated', fileObj);
		if (values.isSensitive !== undefined && values.isSensitive !== file.isSensitive) {
			await this.logFileModeration(updater, values.isSensitive ? 'markSensitiveDriveFile' : 'unmarkSensitiveDriveFile', file);
		}
		return fileObj;
	}

	@bindThis
	public async moveFiles(fileIds: MiDriveFile['id'][], folderId: MiDriveFolder['id'] | null, userId: MiUser['id']) {
		const folder = folderId ? await this.driveFoldersRepository.findOneByOrFail({ id: folderId, userId }) : null;
		await this.driveFilesRepository.update({ id: In(fileIds), userId }, { folderId: folder ? folder.id : null });
	}

	@bindThis
	public async deleteFile(file: MiDriveFile, isExpired = false, deleter?: MiUser) {
		if (file.storedInternal) for (const k of this.getStorageKeys(file)) this.internalStorageService.del(k);
		else if (!file.isLink) for (const k of this.getStorageKeys(file)) this.queueService.createDeleteObjectStorageFileJob(k);
		this.deletePostProcess(file, isExpired, deleter);
	}

	@bindThis
	public async deleteFileSync(file: MiDriveFile, isExpired = false, deleter?: MiUser) {
		if (file.storedInternal) for (const k of this.getStorageKeys(file)) this.internalStorageService.del(k);
		else if (!file.isLink) await Promise.all(this.getStorageKeys(file).map(k => this.deleteObjectStorageFile(k)));
		await this.deletePostProcess(file, isExpired, deleter);
	}

	@bindThis
	private async deletePostProcess(file: MiDriveFile, isExpired = false, deleter?: MiUser) {
		if (isExpired && file.userHost !== null && file.uri != null) {
			await this.driveFilesRepository.update(file.id, {
				isLink: true, url: file.uri, thumbnailUrl: null, webpublicUrl: null, storedInternal: false,
				accessKey: randomUUID(), thumbnailAccessKey: `thumbnail-${randomUUID()}`, webpublicAccessKey: `webpublic-${randomUUID()}`,
			});
		} else {
			await this.driveFilesRepository.delete(file.id);
		}
		this.updateDriveCharts(file, false);
		if (file.userId) this.globalEventService.publishDriveStream(file.userId, 'fileDeleted', file.id);
		if (deleter) await this.logFileModeration(deleter, 'deleteDriveFile', file);
	}

	@bindThis
	public async deleteObjectStorageFile(key: string) {
		try {
			await this.s3Service.delete(this.meta, key);
		} catch (err) {
			if (err instanceof Error && err.name === 'NoSuchKey') {
				this.deleteLogger.warn(`The object storage had no such key to delete: ${key}. Skipping this.`, err);
				return;
			}
			throw new Error(`Failed to delete the file from the object storage with the given key: ${key}`, { cause: err });
		}
	}

	@bindThis
	public async uploadFromUrl({
		url, user, folderId = null, uri = null, sensitive = false, force = false,
		isLink = false, comment = null, requestIp = null, requestHeaders = null,
	}: UploadFromUrlArgs): Promise<MiDriveFile> {
		if (exceedsDriveFileUrlLimit(url) || exceedsDriveFileUrlLimit(uri)) {
			this.downloaderLogger.warn(`Skipped overlong remote media URL/URI (url=${url.length}, uri=${uri?.length ?? 0})`);
			throw new Bull.UnrecoverableError('skip: remote media URL or URI exceeds 1024 characters');
		}
		const [path, cleanup] = await createTemp();
		try {
			const { filename: name } = await this.downloadService.downloadUrl(url, path);
			if (comment !== null && name === comment) comment = null;
			const driveFile = await this.addFile({ user, path, name, comment, folderId, force, isLink, url, uri, sensitive, requestIp, requestHeaders });
			this.downloaderLogger.succ(`Got: ${driveFile.id}`);
			return driveFile;
		} catch (err) {
			const isRoutineRemoteMediaError = (err instanceof StatusError && (!err.isRetryable || err.statusCode === 429))
				|| (err instanceof Bull.UnrecoverableError)
				|| (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError'));
			if (isRoutineRemoteMediaError) {
				this.downloaderLogger.warn(`Failed to create drive file: ${err}`, { url });
			} else {
				this.downloaderLogger.error(`Failed to create drive file: ${err}`, { url, e: err });
			}
			throw err;
		} finally {
			cleanup();
		}
	}
}
