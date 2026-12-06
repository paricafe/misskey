/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { forwardRef, Inject, Injectable } from '@nestjs/common';
import { In } from 'typeorm';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import { bindThis } from '@/decorators.js';
import { IdService } from '@/core/IdService.js';
import { UtilityService } from '@/core/UtilityService.js';
import { VideoProcessingService } from '@/core/VideoProcessingService.js';
import { deepClone } from '@/misc/clone.js';
import { isMimeImage } from '@/misc/is-mime-image.js';
import type { Packed } from '@/misc/json-schema.js';
import { awaitAll } from '@/misc/prelude/await-all.js';
import { appendQuery, query } from '@/misc/prelude/url.js';
import { splitIdAndObjects } from '@/misc/split-id-and-objects.js';
import { uniqueByKey } from '@/misc/unique-by-key.js';
import type { DriveFilesRepository, DriveFoldersRepository, MiDriveFile, MiDriveFolder, MiMeta, MiUser } from '@/models/_.js';
import { UserEntityService } from './UserEntityService.js';
import { indexBy, isoIdDate, packUsersToMap } from './entity-helpers.js';

@Injectable()
export class DriveFolderEntityService {
	constructor(
		@Inject(DI.driveFoldersRepository)
		private driveFoldersRepository: DriveFoldersRepository,
		@Inject(DI.driveFilesRepository)
		private driveFilesRepository: DriveFilesRepository,
		private idService: IdService,
	) {}

	@bindThis
	public async pack(
		src: MiDriveFolder['id'] | MiDriveFolder,
		options?: { detail: boolean },
		hint?: {
			folderMap?: Map<string, MiDriveFolder>;
			foldersCountMap?: Map<string, number> | null;
			filesCountMap?: Map<string, number> | null;
			parentPacker?: (id: string) => Promise<Packed<'DriveFolder'>>;
		},
	): Promise<Packed<'DriveFolder'>> {
		const opts = Object.assign({ detail: false }, options);
		const folder = typeof src === 'object'
			? src
			: hint?.folderMap?.get(src) ?? await this.driveFoldersRepository.findOneByOrFail({ id: src });

		return awaitAll({
			id: folder.id,
			createdAt: isoIdDate(this.idService, folder.id),
			name: folder.name,
			parentId: folder.parentId,
			...(opts.detail ? {
				foldersCount: hint?.foldersCountMap?.get(folder.id) ?? this.driveFoldersRepository.countBy({ parentId: folder.id }),
				filesCount: hint?.filesCountMap?.get(folder.id) ?? this.driveFilesRepository.countBy({ folderId: folder.id }),
				...(folder.parentId ? {
					parent: hint?.parentPacker ? hint.parentPacker(folder.parentId) : this.pack(folder.parentId, { detail: true }, hint),
				} : {}),
			} : {}),
		});
	}

	public async packMany(
		src: Array<MiDriveFolder['id'] | MiDriveFolder>,
		options?: { detail: boolean },
	): Promise<Array<Packed<'DriveFolder'>>> {
		const uniqueSrc = uniqueByKey(src, s => typeof s === 'string' ? s : s.id);
		const { ids, objects } = splitIdAndObjects(uniqueSrc);
		const folderMap = indexBy(objects, s => s.id);
		const needsFetchIds = ids.filter(id => !folderMap.has(id));
		if (needsFetchIds.length > 0) {
			for (const obj of await this.driveFoldersRepository.find({ where: { id: In(needsFetchIds) } })) {
				folderMap.set(obj.id, obj);
			}
		}

		const opts = Object.assign({ detail: false }, options);
		let foldersCountMap: Map<string, number> | null = null;
		let filesCountMap: Map<string, number> | null = null;
		if (opts.detail) {
			for (;;) {
				const parentIds = new Set<string>();
				for (const folder of folderMap.values()) {
					if (folder.parentId != null && !folderMap.has(folder.parentId)) parentIds.add(folder.parentId);
				}
				if (parentIds.size === 0) break;
				const fetchedParents = await this.driveFoldersRepository.find({ where: { id: In([...parentIds]) } });
				if (fetchedParents.length === 0) break;
				for (const parent of fetchedParents) folderMap.set(parent.id, parent);
			}

			const allIds = [...folderMap.keys()];
			if (allIds.length > 0) {
				const [folderCounts, fileCounts] = await Promise.all([
					this.driveFoldersRepository.createQueryBuilder('folder')
						.select('folder.parentId', 'parentId').addSelect('COUNT(*)', 'count')
						.where('folder.parentId IN (:...ids)', { ids: allIds }).groupBy('folder.parentId')
						.getRawMany<{ parentId: string; count: string }>(),
					this.driveFilesRepository.createQueryBuilder('file')
						.select('file.folderId', 'folderId').addSelect('COUNT(*)', 'count')
						.where('file.folderId IN (:...ids)', { ids: allIds }).groupBy('file.folderId')
						.getRawMany<{ folderId: string; count: string }>(),
				]);
				foldersCountMap = new Map(folderCounts.map(r => [r.parentId, Number(r.count)]));
				filesCountMap = new Map(fileCounts.map(r => [r.folderId, Number(r.count)]));
			} else {
				foldersCountMap = new Map();
				filesCountMap = new Map();
			}
		}

		const packedMap = new Map<string, Promise<Packed<'DriveFolder'>>>();
		const packFromId = (id: string): Promise<Packed<'DriveFolder'>> => {
			const cached = packedMap.get(id);
			if (cached) return cached;
			const folder = folderMap.get(id);
			if (!folder) throw new Error(`DriveFolder not found: ${id}`);
			const packedPromise = this.pack(folder, options, { folderMap, foldersCountMap, filesCountMap, parentPacker: packFromId });
			packedMap.set(id, packedPromise);
			return packedPromise;
		};
		return Promise.all(src.map(s => packFromId(typeof s === 'string' ? s : s.id)));
	}
}

type PackOptions = {
	detail?: boolean;
	self?: boolean;
	withUser?: boolean;
};

@Injectable()
export class DriveFileEntityService {
	constructor(
		@Inject(DI.config)
		private config: Config,
		@Inject(DI.meta)
		private meta: MiMeta,
		@Inject(DI.driveFilesRepository)
		private driveFilesRepository: DriveFilesRepository,
		@Inject(forwardRef(() => UserEntityService))
		private userEntityService: UserEntityService,
		private utilityService: UtilityService,
		private driveFolderEntityService: DriveFolderEntityService,
		private videoProcessingService: VideoProcessingService,
		private idService: IdService,
	) {}

	@bindThis
	public validateFileName(name: string): boolean {
		return name.trim().length > 0 && name.length <= 200 && !name.includes('\\') && !name.includes('/') && !name.includes('..');
	}

	@bindThis
	public getPublicProperties(file: MiDriveFile): MiDriveFile['properties'] {
		if (file.properties.orientation == null) return file.properties;
		const properties = deepClone(file.properties);
		if (file.properties.orientation >= 5) [properties.width, properties.height] = [properties.height, properties.width];
		properties.orientation = undefined;
		return properties;
	}

	@bindThis
	private getProxiedUrl(url: string, mode?: 'static' | 'avatar'): string {
		return appendQuery(`${this.config.mediaProxy}/${mode ?? 'image'}.webp`, query({ url, ...(mode ? { [mode]: '1' } : {}) }));
	}

	@bindThis
	public getThumbnailUrl(file: MiDriveFile): string | null {
		if (file.type.startsWith('video')) {
			return file.thumbnailUrl || this.videoProcessingService.getExternalVideoThumbnailUrl(file.webpublicUrl ?? file.url);
		}
		if (file.uri != null && ((file.userHost != null && this.config.externalMediaProxyEnabled) || (file.isLink && this.meta.proxyRemoteFiles))) {
			return this.getProxiedUrl(file.uri, 'static');
		}
		const url = file.webpublicUrl ?? file.url;
		return file.thumbnailUrl ?? (isMimeImage(file.type, 'sharp-convertible-image') ? url : null);
	}

	@bindThis
	public getPublicUrl(file: MiDriveFile, mode?: 'avatar'): string {
		if (file.uri != null && file.userHost != null && this.config.externalMediaProxyEnabled) {
			return this.getProxiedUrl(file.uri, mode);
		}
		if (file.uri != null && file.isLink && this.meta.proxyRemoteFiles) {
			const key = file.webpublicAccessKey;
			if (key && !key.match('/')) {
				return mode === 'avatar' ? this.getProxiedUrl(file.uri, 'avatar') : `${this.config.url}/files/${key}`;
			}
		}
		const url = file.webpublicUrl ?? file.url;
		return mode === 'avatar' ? this.getProxiedUrl(url, 'avatar') : url;
	}

	private async calcDriveUsage(where: string, params?: Record<string, unknown>): Promise<number> {
		const { sum } = await this.driveFilesRepository
			.createQueryBuilder('file')
			.where(where, params)
			.andWhere('file.isLink = FALSE')
			.select('SUM(file.size)', 'sum')
			.getRawOne();
		return parseInt(sum, 10) || 0;
	}

	@bindThis public calcDriveUsageOf(user: MiUser['id'] | { id: MiUser['id'] }) { return this.calcDriveUsage('file.userId = :id', { id: typeof user === 'object' ? user.id : user }); }
	@bindThis public calcDriveUsageOfHost(host: string) { return this.calcDriveUsage('file.userHost = :host', { host: this.utilityService.toPuny(host) }); }
	@bindThis public calcDriveUsageOfLocal() { return this.calcDriveUsage('file.userHost IS NULL'); }
	@bindThis public calcDriveUsageOfRemote() { return this.calcDriveUsage('file.userHost IS NOT NULL'); }

	private packFile(
		file: MiDriveFile,
		options: PackOptions | undefined,
		alwaysUserId: boolean,
		hint?: { packedUser?: Packed<'UserLite'>; packedFolder?: Packed<'DriveFolder'> },
	): Promise<Packed<'DriveFile'>> {
		const opts = Object.assign({ detail: false, self: false }, options);
		return awaitAll<Packed<'DriveFile'>>({
			id: file.id,
			createdAt: isoIdDate(this.idService, file.id),
			name: file.name,
			type: file.type,
			md5: file.md5,
			size: file.size,
			isSensitive: file.isSensitive,
			blurhash: file.blurhash,
			properties: opts.self ? file.properties : this.getPublicProperties(file),
			url: opts.self ? file.url : this.getPublicUrl(file),
			thumbnailUrl: this.getThumbnailUrl(file),
			comment: file.comment,
			folderId: file.folderId,
			folder: opts.detail && file.folderId ? (hint?.packedFolder ?? this.driveFolderEntityService.pack(file.folderId, { detail: true })) : null,
			userId: alwaysUserId || opts.withUser ? file.userId : null,
			user: opts.withUser && file.userId ? (hint?.packedUser ?? this.userEntityService.pack(file.userId)) : null,
		});
	}

	@bindThis
	public async pack(src: MiDriveFile['id'] | MiDriveFile, options?: PackOptions): Promise<Packed<'DriveFile'>> {
		const file = typeof src === 'object' ? src : await this.driveFilesRepository.findOneByOrFail({ id: src });
		return this.packFile(file, options, false);
	}

	@bindThis
	public async packNullable(
		src: MiDriveFile['id'] | MiDriveFile,
		options?: PackOptions,
		hint?: { packedUser?: Packed<'UserLite'>; packedFolder?: Packed<'DriveFolder'> },
	): Promise<Packed<'DriveFile'> | null> {
		const file = typeof src === 'object' ? src : await this.driveFilesRepository.findOneBy({ id: src });
		return file == null ? null : this.packFile(file, options, true, hint);
	}

	@bindThis
	public async packMany(files: MiDriveFile[], options?: PackOptions): Promise<Packed<'DriveFile'>[]> {
		const [userMap, folderMap] = await Promise.all([
			options?.withUser
				? packUsersToMap(this.userEntityService, uniqueByKey(files.map(f => f.user ?? f.userId).filter((x): x is MiUser | string => x != null), u => typeof u === 'string' ? u : u.id))
				: null,
			options?.detail
				? this.driveFolderEntityService.packMany(uniqueByKey(files.map(f => f.folder ?? f.folderId).filter((x): x is MiDriveFolder | string => x != null), f => typeof f === 'string' ? f : f.id), { detail: true }).then(xs => indexBy(xs, x => x.id))
				: null,
		]);
		const items = await Promise.all(files.map(f => this.packNullable(f, options, {
			packedUser: f.userId ? userMap?.get(f.userId) : undefined,
			packedFolder: f.folderId ? folderMap?.get(f.folderId) : undefined,
		})));
		return items.filter((x): x is Packed<'DriveFile'> => x != null);
	}

	@bindThis
	public async packManyByIdsMap(fileIds: MiDriveFile['id'][], options?: PackOptions): Promise<Map<Packed<'DriveFile'>['id'], Packed<'DriveFile'> | null>> {
		if (fileIds.length === 0) return new Map();
		const files = await this.driveFilesRepository.findBy({ id: In(fileIds) });
		const packedFiles = await this.packMany(files, options);
		const map = new Map<Packed<'DriveFile'>['id'], Packed<'DriveFile'> | null>(packedFiles.map(f => [f.id, f]));
		for (const id of fileIds) if (!map.has(id)) map.set(id, null);
		return map;
	}

	@bindThis
	public async packManyByIds(fileIds: MiDriveFile['id'][], options?: PackOptions): Promise<Packed<'DriveFile'>[]> {
		if (fileIds.length === 0) return [];
		const filesMap = await this.packManyByIdsMap(fileIds, options);
		return fileIds.map(id => filesMap.get(id)).filter((x): x is Packed<'DriveFile'> => x != null);
	}
}
