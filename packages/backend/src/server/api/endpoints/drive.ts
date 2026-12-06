/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import ms from 'ms';
import { IsNull } from 'typeorm';
import { DB_MAX_IMAGE_COMMENT_LENGTH } from '@/const.js';
import { DriveService } from '@/core/DriveService.js';
import { IdentifiableError } from '@/misc/identifiable-error.js';
import { err, p, s } from '@/misc/schema-dsl.js';
import { defineEndpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';

export const driveEndpoints = {
	'drive': defineEndpoint({
		tags: ['drive', 'account'],
		requireCredential: true,
		kind: 'read:drive',
		res: s.obj({ capacity: s.num(), usage: s.num() }),
	}, p.obj({}, []), async (_ps, me, ctx) => {
		const usage = await ctx.driveFileEntityService.calcDriveUsageOf(me.id);

		const policies = await ctx.roleService.getUserPolicies(me.id);

		return {
			capacity: 1024 * 1024 * policies.driveCapacityMb,
			usage: usage,
		};
	}),
	'drive/files': defineEndpoint({
		tags: ['drive'],
		requireCredential: true,
		kind: 'read:drive',
		res: s.arr(s.ref('DriveFile')),
	}, p.paged({
		folderId: p.idN({ default: null }),
		type: p.strN({ pattern: /^[a-zA-Z\/\-*]+$/.toString().slice(1, -1) }),
		sort: p.enN(['+createdAt', '-createdAt', '+name', '-name', '+size', '-size', null]),
	}, []), async (ps, me, ctx) => {
		const query = ctx.queryService.makePaginationQuery(ctx.driveFilesRepository.createQueryBuilder('file'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere('file.userId = :userId', { userId: me.id });

		if (ps.folderId) {
			query.andWhere('file.folderId = :folderId', { folderId: ps.folderId });
		} else {
			query.andWhere('file.folderId IS NULL');
		}

		if (ps.type) {
			if (ps.type.endsWith('/*')) {
				query.andWhere('file.type like :type', { type: ps.type.replace('/*', '/') + '%' });
			} else {
				query.andWhere('file.type = :type', { type: ps.type });
			}
		}

		switch (ps.sort) {
			case '+createdAt': query.orderBy('file.id', 'DESC'); break;
			case '-createdAt': query.orderBy('file.id', 'ASC'); break;
			case '+name': query.orderBy('file.name', 'DESC'); break;
			case '-name': query.orderBy('file.name', 'ASC'); break;
			case '+size': query.orderBy('file.size', 'DESC'); break;
			case '-size': query.orderBy('file.size', 'ASC'); break;
		}

		const idOrder = query.expressionMap.orderBys['file.id'];
		if (!ps.folderId && typeof idOrder === 'string') {
			query.orderBy('file.folderId', idOrder).addOrderBy('file.id', idOrder);
		}

		const files = await query.limit(ps.limit).getMany();

		return await ctx.driveFileEntityService.packMany(files, { detail: false, self: true });
	}),
	'drive/files/attached-chat-messages': defineEndpoint({
		tags: ['drive', 'chat'],
		requireCredential: true,
		kind: 'read:drive',
		res: s.arr(s.ref('ChatMessage')),
		errors: { noSuchFile: err('NO_SUCH_FILE', 'No such file.', '485ce26d-f5d2-4313-9783-e689d131eafb') },
	}, p.paged({ fileId: p.id() }, ['fileId']), async (ps, me, ctx, ext) => {
		const isModerator = await ctx.roleService.isModerator(me);

		if (!isModerator) {
			await ctx.chatService.checkChatAvailability(me.id, 'read');
		}

		const file = await ctx.driveFilesRepository.findOneBy({
			id: ps.fileId,
			userId: isModerator ? undefined : me.id,
		});

		if (file == null) {
			throw new ApiError(ext.errors.noSuchFile);
		}

		const query = ctx.queryService.makePaginationQuery(ctx.chatMessagesRepository.createQueryBuilder('message'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate);
		query.andWhere('message.fileId = :fileId', { fileId: file.id });

		const messages = await query.limit(ps.limit).getMany();

		return await ctx.chatEntityService.packMessagesDetailed(messages, me);
	}),
	'drive/files/attached-notes': defineEndpoint({
		tags: ['drive', 'notes'],
		requireCredential: true,
		kind: 'read:drive',
		description: 'Find the notes to which the given file is attached.',
		res: s.arr(s.ref('Note')),
		errors: { noSuchFile: err('NO_SUCH_FILE', 'No such file.', 'c118ece3-2e4b-4296-99d1-51756e32d232') },
	}, p.paged({ fileId: p.id() }, ['fileId']), async (ps, me, ctx, ext) => {
		const file = await ctx.driveFilesRepository.findOneBy({
			id: ps.fileId,
			userId: await ctx.roleService.isModerator(me) ? undefined : me.id,
		});

		if (file == null) {
			throw new ApiError(ext.errors.noSuchFile);
		}

		const query = ctx.queryService.makePaginationQuery(ctx.notesRepository.createQueryBuilder('note'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate);
		query.andWhere(':file <@ note.fileIds', { file: [file.id] });

		const notes = await query.limit(ps.limit).getMany();

		return await ctx.noteEntityService.packMany(notes, me, {
			detail: true,
		});
	}),
	'drive/files/check-existence': defineEndpoint({
		tags: ['drive'],
		requireCredential: true,
		kind: 'read:drive',
		description: 'Check if a given file exists.',
		res: s.bool(),
	}, p.obj({ md5: p.str() }, ['md5']), async (ps, me, ctx) => {
		const exist = await ctx.driveFilesRepository.exists({
			where: {
				md5: ps.md5,
				userId: me.id,
			},
		});

		return exist;
	}),
	'drive/files/create': defineEndpoint({
		tags: ['drive'],
		requireCredential: true,
		prohibitMoved: true,
		limit: {
			duration: ms('1hour'),
			max: 120,
		},
		requireFile: true,
		kind: 'write:drive',
		description: 'Upload a new drive file.',
		res: s.ref('DriveFile'),
		errors: {
			invalidFileName: err('INVALID_FILE_NAME', 'Invalid file name.', 'f449b209-0c60-4e51-84d5-29486263bfd4'),
			inappropriate: err('INAPPROPRIATE', 'Cannot upload the file because it has been determined that it possibly contains inappropriate content.', 'bec5bd69-fba3-43c9-b4fb-2894b66ad5d2'),
			noFreeSpace: err('NO_FREE_SPACE', 'Cannot upload the file because you have no free space of drive.', 'd08dbc37-a6a9-463a-8c47-96c32ab5f064'),
			maxFileSizeExceeded: {
				message: 'Cannot upload the file because it exceeds the maximum file size.',
				code: 'MAX_FILE_SIZE_EXCEEDED',
				id: 'b9d8c348-33f0-4673-b9a9-5d4da058977a',
				httpStatusCode: 413,
			},
			unallowedFileType: err('UNALLOWED_FILE_TYPE', 'Cannot upload the file because it is an unallowed file type.', '4becd248-7f2c-48c4-a9f0-75edc4f9a1ea'),
			noSuchFolder: err('NO_SUCH_FOLDER', 'No such folder.', 'b9adda75-abe9-4c6d-bf12-b5575833960d'),
		},
	}, p.obj({
		folderId: p.idN({ default: null }),
		name: p.strN({ default: null }),
		comment: p.strN({ maxLength: DB_MAX_IMAGE_COMMENT_LENGTH, default: null }),
		isSensitive: p.bool({ default: false }),
		force: p.bool({ default: false }),
	}, []), async (ps, me, ctx, ext) => {
		let name = ps.name ?? ext.file!.name ?? null;
		if (name != null) {
			name = name.trim();
			if (name.length === 0) {
				name = null;
			} else if (name === 'blob') {
				name = null;
			} else if (!ctx.driveFileEntityService.validateFileName(name)) {
				throw new ApiError(ext.errors.invalidFileName);
			}
		}

		try {
			const driveFile = await ctx.driveService.addFile({
				user: me,
				path: ext.file!.path,
				name,
				comment: ps.comment,
				folderId: ps.folderId,
				force: ps.force,
				sensitive: ps.isSensitive,
				requestIp: ctx.serverSettings.enableIpLogging ? ext.ip : null,
				requestHeaders: ctx.serverSettings.enableIpLogging ? ext.headers : null,
			});
			return await ctx.driveFileEntityService.pack(driveFile, { self: true });
		} catch (err) {
			if (err instanceof Error || typeof err === 'string') {
				console.error(err);
			}
			if (err instanceof IdentifiableError) {
				if (err.id === '282f77bf-5816-4f72-9264-aa14d8261a21') throw new ApiError(ext.errors.inappropriate);
				if (err.id === 'c6244ed2-a39a-4e1c-bf93-f0fbd7764fa6') throw new ApiError(ext.errors.noFreeSpace);
				if (err.id === 'f9e4e5f3-4df4-40b5-b400-f236945f7073') throw new ApiError(ext.errors.maxFileSizeExceeded);
				if (err.id === 'bd71c601-f9b0-4808-9137-a330647ced9b') throw new ApiError(ext.errors.unallowedFileType);
				if (err.id === 'b9adda75-abe9-4c6d-bf12-b5575833960d') throw new ApiError(ext.errors.noSuchFolder);
			}
			throw new ApiError();
		} finally {
			ext.cleanup!();
		}
	}),
	'drive/files/delete': defineEndpoint({
		tags: ['drive'],
		requireCredential: true,
		kind: 'write:drive',
		description: 'Delete an existing drive file.',
		errors: {
			noSuchFile: err('NO_SUCH_FILE', 'No such file.', '908939ec-e52b-4458-b395-1025195cea58'),
			accessDenied: err('ACCESS_DENIED', 'Access denied.', '5eb8d909-2540-4970-90b8-dd6f86088121'),
		},
	}, p.obj({ fileId: p.id() }, ['fileId']), async (ps, me, ctx, ext) => {
		const file = await ctx.driveFilesRepository.findOneBy({ id: ps.fileId });

		if (file == null) {
			throw new ApiError(ext.errors.noSuchFile);
		}

		if (!await ctx.roleService.isModerator(me) && (file.userId !== me.id)) {
			throw new ApiError(ext.errors.accessDenied);
		}

		await ctx.driveService.deleteFile(file, false, me);
	}),
	'drive/files/find-by-hash': defineEndpoint({
		tags: ['drive'],
		requireCredential: true,
		kind: 'read:drive',
		description: 'Search for a drive file by a hash of the contents.',
		res: s.arr(s.ref('DriveFile')),
	}, p.obj({ md5: p.str() }, ['md5']), async (ps, me, ctx) => {
		const files = await ctx.driveFilesRepository.findBy({
			md5: ps.md5,
			userId: me.id,
		});

		return await ctx.driveFileEntityService.packMany(files, { self: true });
	}),
	'drive/files/find': defineEndpoint({
		requireCredential: true,
		tags: ['drive'],
		kind: 'read:drive',
		description: 'Search for a drive file by the given parameters.',
		res: s.arr(s.ref('DriveFile')),
	}, p.obj({ name: p.str(), folderId: p.idN({ default: null }) }, ['name']), async (ps, me, ctx) => {
		const files = await ctx.driveFilesRepository.findBy({
			name: ps.name,
			userId: me.id,
			folderId: ps.folderId ?? IsNull(),
		});

		return await ctx.driveFileEntityService.packMany(files, { self: true });
	}),
	'drive/files/move-bulk': defineEndpoint({ tags: ['drive'], requireCredential: true, kind: 'write:drive', errors: {} }, p.obj({
		fileIds: p.arr(p.id(), { uniqueItems: true, minItems: 1, maxItems: 100 }),
		folderId: p.idN(),
	}, ['fileIds']), async (ps, me, ctx) => {
		await ctx.driveService.moveFiles(ps.fileIds, ps.folderId ?? null, me.id);
	}),
	'drive/files/show': defineEndpoint({
		tags: ['drive'],
		requireCredential: true,
		kind: 'read:drive',
		description: 'Show the properties of a drive file.',
		res: s.ref('DriveFile'),
		errors: {
			noSuchFile: err('NO_SUCH_FILE', 'No such file.', '067bc436-2718-4795-b0fb-ecbe43949e31'),
			accessDenied: err('ACCESS_DENIED', 'Access denied.', '25b73c73-68b1-41d0-bad1-381cfdf6579f'),
		},
	}, { anyOf: [p.obj({ fileId: p.id() }, ['fileId']), p.obj({ url: p.str() }, ['url'])] }, async (ps, me, ctx, ext) => {
		const file = await ctx.driveFilesRepository.findOneBy(
			'fileId' in ps
				? { id: ps.fileId }
				: [{ url: ps.url }, { webpublicUrl: ps.url }, { thumbnailUrl: ps.url }],
		);

		if (file == null) {
			throw new ApiError(ext.errors.noSuchFile);
		}

		if (!await ctx.roleService.isModerator(me) && (file.userId !== me.id)) {
			throw new ApiError(ext.errors.accessDenied);
		}

		return await ctx.driveFileEntityService.pack(file, {
			detail: true,
			withUser: true,
			self: true,
		});
	}),
	'drive/files/update': defineEndpoint({
		tags: ['drive'],
		requireCredential: true,
		kind: 'write:drive',
		description: 'Update the properties of a drive file.',
		errors: {
			invalidFileName: err('INVALID_FILE_NAME', 'Invalid file name.', '395e7156-f9f0-475e-af89-53c3c23080c2'),
			noSuchFile: err('NO_SUCH_FILE', 'No such file.', 'e7778c7e-3af9-49cd-9690-6dbc3e6c972d'),
			accessDenied: err('ACCESS_DENIED', 'Access denied.', '01a53b27-82fc-445b-a0c1-b558465a8ed2'),
			noSuchFolder: err('NO_SUCH_FOLDER', 'No such folder.', 'ea8fb7a5-af77-4a08-b608-c0218176cd73'),
			restrictedByRole: err('RESTRICTED_BY_ROLE', 'This feature is restricted by your role.', '7f59dccb-f465-75ab-5cf4-3ce44e3282f7'),
		},
		res: s.ref('DriveFile'),
	}, p.obj({
		fileId: p.id(),
		folderId: p.idN(),
		name: p.str(),
		isSensitive: p.bool(),
		comment: p.strN({ maxLength: 512 }),
	}, ['fileId']), async (ps, me, ctx, ext) => {
		const file = await ctx.driveFilesRepository.findOneBy({ id: ps.fileId });
		if (file == null) {
			throw new ApiError(ext.errors.noSuchFile);
		}

		if (!await ctx.roleService.isModerator(me) && (file.userId !== me.id)) {
			throw new ApiError(ext.errors.accessDenied);
		}

		let packedFile;

		try {
			packedFile = await ctx.driveService.updateFile(file, {
				folderId: ps.folderId,
				name: ps.name,
				isSensitive: ps.isSensitive,
				comment: ps.comment,
			}, me);
		} catch (e) {
			if (e instanceof DriveService.InvalidFileNameError) {
				throw new ApiError(ext.errors.invalidFileName);
			} else if (e instanceof DriveService.NoSuchFolderError) {
				throw new ApiError(ext.errors.noSuchFolder);
			} else if (e instanceof DriveService.CannotUnmarkSensitiveError) {
				throw new ApiError(ext.errors.restrictedByRole);
			} else {
				throw e;
			}
		}

		return packedFile;
	}),
	'drive/files/upload-from-url': defineEndpoint({
		tags: ['drive'],
		limit: {
			duration: ms('1hour'),
			max: 60,
		},
		description: 'Request the server to download a new drive file from the specified URL.',
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:drive',
	}, p.obj({
		url: p.str(),
		folderId: p.idN({ default: null }),
		isSensitive: p.bool({ default: false }),
		comment: p.strN({ maxLength: 512, default: null }),
		marker: p.strN({ default: null }),
		force: p.bool({ default: false }),
	}, ['url']), async (ps, user, ctx, ext) => {
		ctx.driveService.uploadFromUrl({ url: ps.url, user, folderId: ps.folderId, sensitive: ps.isSensitive, force: ps.force, comment: ps.comment, requestIp: ext.ip, requestHeaders: ext.headers }).then(file => {
			ctx.driveFileEntityService.pack(file, { self: true }).then(packedFile => {
				ctx.globalEventService.publishMainStream(user.id, 'urlUploadFinished', {
					marker: ps.marker,
					file: packedFile,
				});
			});
		});
	}),
	'drive/folders': defineEndpoint({
		tags: ['drive'],
		requireCredential: true,
		kind: 'read:drive',
		res: s.arr(s.ref('DriveFolder')),
	}, p.paged({ folderId: p.idN({ default: null }) }, []), async (ps, me, ctx) => {
		const query = ctx.queryService.makePaginationQuery(ctx.driveFoldersRepository.createQueryBuilder('folder'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere('folder.userId = :userId', { userId: me.id });

		if (ps.folderId) {
			query.andWhere('folder.parentId = :parentId', { parentId: ps.folderId });
		} else {
			query.andWhere('folder.parentId IS NULL');
		}

		const folders = await query.limit(ps.limit).getMany();

		return await Promise.all(folders.map(folder => ctx.driveFolderEntityService.pack(folder)));
	}),
	'drive/folders/create': defineEndpoint({
		tags: ['drive'],
		requireCredential: true,
		kind: 'write:drive',
		limit: {
			duration: ms('1hour'),
			max: 10,
		},
		errors: {
			noSuchFolder: err('NO_SUCH_FOLDER', 'No such folder.', '53326628-a00d-40a6-a3cd-8975105c0f95'),
		},
		res: s.ref('DriveFolder'),
	}, p.obj({ name: p.str({ default: 'Untitled', maxLength: 200 }), parentId: p.idN() }, []), async (ps, me, ctx, ext) => {
		let parent = null;
		if (ps.parentId) {
			parent = await ctx.driveFoldersRepository.findOneBy({
				id: ps.parentId,
				userId: me.id,
			});

			if (parent == null) {
				throw new ApiError(ext.errors.noSuchFolder);
			}
		}

		const folder = await ctx.driveFoldersRepository.insertOne({
			id: ctx.idService.gen(),
			name: ps.name,
			parentId: parent !== null ? parent.id : null,
			userId: me.id,
		});

		const folderObj = await ctx.driveFolderEntityService.pack(folder);

		ctx.globalEventService.publishDriveStream(me.id, 'folderCreated', folderObj);

		return folderObj;
	}),
	'drive/folders/delete': defineEndpoint({
		tags: ['drive'],
		requireCredential: true,
		kind: 'write:drive',
		errors: {
			noSuchFolder: err('NO_SUCH_FOLDER', 'No such folder.', '1069098f-c281-440f-b085-f9932edbe091'),
			hasChildFilesOrFolders: err('HAS_CHILD_FILES_OR_FOLDERS', 'This folder has child files or folders.', 'b0fc8a17-963c-405d-bfbc-859a487295e1'),
		},
	}, p.obj({ folderId: p.id() }, ['folderId']), async (ps, me, ctx, ext) => {
		const folder = await ctx.driveFoldersRepository.findOneBy({
			id: ps.folderId,
			userId: me.id,
		});

		if (folder == null) {
			throw new ApiError(ext.errors.noSuchFolder);
		}

		const [childFoldersCount, childFilesCount] = await Promise.all([
			ctx.driveFoldersRepository.countBy({ parentId: folder.id }),
			ctx.driveFilesRepository.countBy({ folderId: folder.id }),
		]);

		if (childFoldersCount !== 0 || childFilesCount !== 0) {
			throw new ApiError(ext.errors.hasChildFilesOrFolders);
		}

		await ctx.driveFoldersRepository.delete(folder.id);

		ctx.globalEventService.publishDriveStream(me.id, 'folderDeleted', folder.id);
	}),
	'drive/folders/find': defineEndpoint({
		tags: ['drive'],
		requireCredential: true,
		kind: 'read:drive',
		res: s.arr(s.ref('DriveFolder')),
	}, p.obj({ name: p.str(), parentId: p.idN({ default: null }) }, ['name']), async (ps, me, ctx) => {
		const folders = await ctx.driveFoldersRepository.findBy({
			name: ps.name,
			userId: me.id,
			parentId: ps.parentId ?? IsNull(),
		});

		return await Promise.all(folders.map(folder => ctx.driveFolderEntityService.pack(folder)));
	}),
	'drive/folders/show': defineEndpoint({
		tags: ['drive'],
		requireCredential: true,
		kind: 'read:drive',
		res: s.ref('DriveFolder'),
		errors: {
			noSuchFolder: err('NO_SUCH_FOLDER', 'No such folder.', 'd74ab9eb-bb09-4bba-bf24-fb58f761e1e9'),
		},
	}, p.obj({ folderId: p.id() }, ['folderId']), async (ps, me, ctx, ext) => {
		const folder = await ctx.driveFoldersRepository.findOneBy({
			id: ps.folderId,
			userId: me.id,
		});

		if (folder == null) {
			throw new ApiError(ext.errors.noSuchFolder);
		}

		return await ctx.driveFolderEntityService.pack(folder, {
			detail: true,
		});
	}),
	'drive/folders/update': defineEndpoint({
		tags: ['drive'],
		requireCredential: true,
		kind: 'write:drive',
		errors: {
			noSuchFolder: err('NO_SUCH_FOLDER', 'No such folder.', 'f7974dac-2c0d-4a27-926e-23583b28e98e'),
			noSuchParentFolder: err('NO_SUCH_PARENT_FOLDER', 'No such parent folder.', 'ce104e3a-faaf-49d5-b459-10ff0cbbcaa1'),
			recursiveNesting: err('RECURSIVE_NESTING', 'It can not be structured like nesting folders recursively.', 'dbeb024837894013aed44279f9199740'),
		},
		res: s.ref('DriveFolder'),
	}, p.obj({ folderId: p.id(), name: p.str({ maxLength: 200 }), parentId: p.idN() }, ['folderId']), async (ps, me, ctx, ext) => {
		const folder = await ctx.driveFoldersRepository.findOneBy({
			id: ps.folderId,
			userId: me.id,
		});

		if (folder == null) {
			throw new ApiError(ext.errors.noSuchFolder);
		}

		if (ps.name) folder.name = ps.name;

		if (ps.parentId !== undefined) {
			if (ps.parentId === folder.id) {
				throw new ApiError(ext.errors.recursiveNesting);
			} else if (ps.parentId === null) {
				folder.parentId = null;
			} else {
				const parent = await ctx.driveFoldersRepository.findOneBy({
					id: ps.parentId,
					userId: me.id,
				});

				if (parent == null) {
					throw new ApiError(ext.errors.noSuchParentFolder);
				}

				const checkCircle = async (folderId: string): Promise<boolean> => {
					const folder2 = await ctx.driveFoldersRepository.findOneByOrFail({
						id: folderId,
					});

					if (folder2.id === folder.id) {
						return true;
					} else if (folder2.parentId) {
						return await checkCircle(folder2.parentId);
					} else {
						return false;
					}
				};

				if (parent.parentId !== null) {
					if (await checkCircle(parent.parentId)) {
						throw new ApiError(ext.errors.recursiveNesting);
					}
				}

				folder.parentId = parent.id;
			}
		}

		await ctx.driveFoldersRepository.update(folder.id, {
			name: folder.name,
			parentId: folder.parentId,
		});

		const folderObj = await ctx.driveFolderEntityService.pack(folder);

		ctx.globalEventService.publishDriveStream(me.id, 'folderUpdated', folderObj);

		return folderObj;
	}),
	'drive/stream': defineEndpoint({
		tags: ['drive'],
		requireCredential: true,
		kind: 'read:drive',
		res: s.arr(s.ref('DriveFile')),
	}, p.paged({ type: p.str({ pattern: /^[a-zA-Z\/\-*]+$/.toString().slice(1, -1) }) }, []), async (ps, me, ctx) => {
		const query = ctx.queryService.makePaginationQuery(ctx.driveFilesRepository.createQueryBuilder('file'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere('file.userId = :userId', { userId: me.id });

		if (ps.type) {
			if (ps.type.endsWith('/*')) {
				query.andWhere('file.type like :type', { type: ps.type.replace('/*', '/') + '%' });
			} else {
				query.andWhere('file.type = :type', { type: ps.type });
			}
		}

		const files = await query.limit(ps.limit).getMany();

		return await ctx.driveFileEntityService.packMany(files, { detail: false, self: true });
	}),
};
