/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import bcrypt from 'bcryptjs';
import ms from 'ms';
import { err, p, s } from '@/misc/schema-dsl.js';
import { L_CHARS, secureRndstr } from '@/misc/secure-rndstr.js';
import { defineEndpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import type { MiAntenna as _Antenna } from '@/models/_.js';

export const iImportExportEndpoints = {
	'i/export-antennas': defineEndpoint({
		secure: true,
		requireCredential: true,
		limit: {
			duration: ms('1hour'),
			max: 1,
		},
	}, p.obj({}, []), async (_ps, me, ctx) => {
		ctx.queueService.createExportAntennasJob(me);
	}),
	'i/export-blocking': defineEndpoint({
		secure: true,
		requireCredential: true,
		limit: {
			duration: ms('1hour'),
			max: 1,
		},
	}, p.obj({}, []), async (_ps, me, ctx) => {
		ctx.queueService.createExportBlockingJob(me);
	}),
	'i/export-clips': defineEndpoint({
		secure: true,
		requireCredential: true,
		limit: {
			duration: ms('1day'),
			max: 1,
		},
	}, p.obj({}, []), async (_ps, me, ctx) => {
		ctx.queueService.createExportClipsJob(me);
	}),
	'i/export-data': defineEndpoint({
		secure: true,
		requireCredential: true,
		limit: {
			duration: ms('3days'),
			max: 1,
		},
	}, p.obj({}, []), async (_ps, me, ctx) => {
		ctx.queueService.createExportAccountDataJob(me);
	}),
	'i/export-favorites': defineEndpoint({
		secure: true,
		requireCredential: true,
		limit: {
			duration: ms('1day'),
			max: 1,
		},
	}, p.obj({}, []), async (_ps, me, ctx) => {
		ctx.queueService.createExportFavoritesJob(me);
	}),
	'i/export-following': defineEndpoint({
		secure: true,
		requireCredential: true,
		limit: {
			duration: ms('1hour'),
			max: 1,
		},
	}, p.obj({ excludeMuting: p.bool({ default: false }), excludeInactive: p.bool({ default: false }) }, []), async (ps, me, ctx) => {
		ctx.queueService.createExportFollowingJob(me, ps.excludeMuting, ps.excludeInactive);
	}),
	'i/export-mute': defineEndpoint({
		secure: true,
		requireCredential: true,
		limit: {
			duration: ms('1hour'),
			max: 1,
		},
	}, p.obj({}, []), async (_ps, me, ctx) => {
		ctx.queueService.createExportMuteJob(me);
	}),
	'i/export-notes': defineEndpoint({
		secure: true,
		requireCredential: true,
		limit: {
			duration: ms('1day'),
			max: 1,
		},
	}, p.obj({}, []), async (_ps, me, ctx) => {
		ctx.queueService.createExportNotesJob(me);
	}),
	'i/export-user-lists': defineEndpoint({
		secure: true,
		requireCredential: true,
		limit: {
			duration: ms('1min'),
			max: 1,
		},
	}, p.obj({}, []), async (_ps, me, ctx) => {
		ctx.queueService.createExportUserListsJob(me);
	}),
	'i/gallery/likes': defineEndpoint({
		tags: ['account', 'gallery'],
		requireCredential: true,
		kind: 'read:gallery-likes',
		res: s.arr(s.obj({ id: s.id(), post: s.ref('GalleryPost') })),
	}, p.paged({}, []), async (ps, me, ctx) => {
		const query = ctx.queryService.makePaginationQuery(ctx.galleryLikesRepository.createQueryBuilder('like'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere('like.userId = :meId', { meId: me.id })
			.leftJoinAndSelect('like.post', 'post');

		const likes = await query
			.limit(ps.limit)
			.getMany();

		return await ctx.galleryLikeEntityService.packMany(likes, me);
	}),
	'i/gallery/posts': defineEndpoint({
		tags: ['account', 'gallery'],
		requireCredential: true,
		kind: 'read:gallery',
		res: s.arr(s.ref('GalleryPost')),
	}, p.paged({}, []), async (ps, me, ctx) => {
		const query = ctx.queryService.makePaginationQuery(ctx.galleryPostsRepository.createQueryBuilder('post'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere('post.userId = :meId', { meId: me.id });

		const posts = await query
			.limit(ps.limit)
			.getMany();

		return await ctx.galleryPostEntityService.packMany(posts, me);
	}),
	'i/import-antennas': defineEndpoint({
		secure: true,
		requireCredential: true,
		requiredRolePolicy: 'canImportAntennas',
		prohibitMoved: true,
		limit: {
			duration: ms('1hour'),
			max: 1,
		},
		errors: {
			noSuchFile: err('NO_SUCH_FILE', 'No such file.', '3b71d086-c3fa-431c-b01d-ded65a777172'),
			noSuchUser: err('NO_SUCH_USER', 'No such user.', 'e842c379-8ac7-4cf7-b07a-4d4de7e4671c'),
			emptyFile: err('EMPTY_FILE', 'That file is empty.', '7f60115d-8d93-4b0f-bd0e-3815dcbb389f'),
			tooManyAntennas: err('TOO_MANY_ANTENNAS', 'You cannot create antenna any more.', '600917d4-a4cb-4cc5-8ba8-7ac8ea3c7779'),
		},
	}, p.obj({ fileId: p.id() }, ['fileId']), async (ps, me, ctx, ext) => {
		const userExist = await ctx.usersRepository.exists({ where: { id: me.id } });
		if (!userExist) throw new ApiError(ext.errors.noSuchUser);
		const file = await ctx.driveFilesRepository.findOneBy({ id: ps.fileId, userId: me.id });
		if (file === null) throw new ApiError(ext.errors.noSuchFile);
		if (file.size === 0) throw new ApiError(ext.errors.emptyFile);
		const antennas: (_Antenna & { userListAccts: string[] | null })[] = JSON.parse(await ctx.downloadService.downloadTextFile(file.url));
		const currentAntennasCount = await ctx.antennasRepository.countBy({ userId: me.id });
		if (currentAntennasCount + antennas.length >= (await ctx.roleService.getUserPolicies(me.id)).antennaLimit) {
			throw new ApiError(ext.errors.tooManyAntennas);
		}
		ctx.queueService.createImportAntennasJob(me, antennas);
	}),
	'i/import-blocking': defineEndpoint({
		secure: true,
		requireCredential: true,
		requiredRolePolicy: 'canImportBlocking',
		prohibitMoved: true,
		limit: {
			duration: ms('1hour'),
			max: 1,
		},
		errors: {
			noSuchFile: err('NO_SUCH_FILE', 'No such file.', 'ebb53e5f-6574-9c0c-0b92-7ca6def56d7e'),
			unexpectedFileType: err('UNEXPECTED_FILE_TYPE', 'We need csv file.', 'b6fab7d6-d945-d67c-dfdb-32da1cd12cfe'),
			tooBigFile: err('TOO_BIG_FILE', 'That file is too big.', 'b7fbf0b1-aeef-3b21-29ef-fadd4cb72ccf'),
			emptyFile: err('EMPTY_FILE', 'That file is empty.', '6f3a4dcc-f060-a707-4950-806fbdbe60d6'),
		},
	}, p.obj({ fileId: p.id() }, ['fileId']), async (ps, me, ctx, ext) => {
		const file = await ctx.driveFilesRepository.findOneBy({ id: ps.fileId, userId: me.id });

		if (file == null) throw new ApiError(ext.errors.noSuchFile);
		if (file.size === 0) throw new ApiError(ext.errors.emptyFile);

		const checkMoving = await ctx.accountMoveService.validateAlsoKnownAs(
			me,
			(old, src) => !!src.movedAt && src.movedAt.getTime() + 1000 * 60 * 60 * 2 > Date.now(),
			true,
		);
		if (checkMoving ? file.size > 32 * 1024 * 1024 : file.size > 64 * 1024) throw new ApiError(ext.errors.tooBigFile);

		ctx.queueService.createImportBlockingJob(me, file.id);
	}),
	'i/import-following': defineEndpoint({
		secure: true,
		requireCredential: true,
		requiredRolePolicy: 'canImportFollowing',
		prohibitMoved: true,
		limit: {
			duration: ms('1hour'),
			max: 1,
		},
		errors: {
			noSuchFile: err('NO_SUCH_FILE', 'No such file.', 'b98644cf-a5ac-4277-a502-0b8054a709a3'),
			unexpectedFileType: err('UNEXPECTED_FILE_TYPE', 'We need csv file.', '660f3599-bce0-4f95-9dde-311fd841c183'),
			tooBigFile: err('TOO_BIG_FILE', 'That file is too big.', 'dee9d4ed-ad07-43ed-8b34-b2856398bc60'),
			emptyFile: err('EMPTY_FILE', 'That file is empty.', '31a1b42c-06f7-42ae-8a38-a661c5c9f691'),
		},
	}, p.obj({ fileId: p.id(), withReplies: p.bool() }, ['fileId']), async (ps, me, ctx, ext) => {
		const file = await ctx.driveFilesRepository.findOneBy({ id: ps.fileId, userId: me.id });

		if (file == null) throw new ApiError(ext.errors.noSuchFile);
		if (file.size === 0) throw new ApiError(ext.errors.emptyFile);

		const checkMoving = await ctx.accountMoveService.validateAlsoKnownAs(
			me,
			(old, src) => !!src.movedAt && src.movedAt.getTime() + 1000 * 60 * 60 * 2 > Date.now(),
			true,
		);
		if (checkMoving ? file.size > 32 * 1024 * 1024 : file.size > 64 * 1024) throw new ApiError(ext.errors.tooBigFile);

		ctx.queueService.createImportFollowingJob(me, file.id, ps.withReplies);
	}),
	'i/import-muting': defineEndpoint({
		secure: true,
		requireCredential: true,
		requiredRolePolicy: 'canImportMuting',
		prohibitMoved: true,
		limit: {
			duration: ms('1hour'),
			max: 1,
		},
		errors: {
			noSuchFile: err('NO_SUCH_FILE', 'No such file.', 'e674141e-bd2a-ba85-e616-aefb187c9c2a'),
			unexpectedFileType: err('UNEXPECTED_FILE_TYPE', 'We need csv file.', '568c6e42-c86c-ba09-c004-517f83f9f1a8'),
			tooBigFile: err('TOO_BIG_FILE', 'That file is too big.', '9b4ada6d-d7f7-0472-0713-4f558bd1ec9c'),
			emptyFile: err('EMPTY_FILE', 'That file is empty.', 'd2f12af1-e7b4-feac-86a3-519548f2728e'),
		},
	}, p.obj({ fileId: p.id() }, ['fileId']), async (ps, me, ctx, ext) => {
		const file = await ctx.driveFilesRepository.findOneBy({ id: ps.fileId, userId: me.id });

		if (file == null) throw new ApiError(ext.errors.noSuchFile);
		if (file.size === 0) throw new ApiError(ext.errors.emptyFile);

		const checkMoving = await ctx.accountMoveService.validateAlsoKnownAs(
			me,
			(old, src) => !!src.movedAt && src.movedAt.getTime() + 1000 * 60 * 60 * 2 > Date.now(),
			true,
		);
		if (checkMoving ? file.size > 32 * 1024 * 1024 : file.size > 64 * 1024) throw new ApiError(ext.errors.tooBigFile);

		ctx.queueService.createImportMutingJob(me, file.id);
	}),
	'i/import-notes': defineEndpoint({
		secure: true,
		requireCredential: true,
		prohibitMoved: true,
		limit: {
			duration: ms('1hour'),
			max: 2,
		},
		errors: {
			noSuchFile: err('NO_SUCH_FILE', 'No such file.', 'b98644cf-a5ac-4277-a502-0b8054a709a3'),
			emptyFile: err('EMPTY_FILE', 'That file is empty.', '31a1b42c-06f7-42ae-8a38-a661c5c9f691'),
			notPermitted: err('NO_PERMISSION', 'You are not allowed to import notes.', '31a1b42c-06f7-42ae-8a38-a661c5c9f692'),
		},
	}, p.obj({ fileId: p.id(), type: p.strN() }, ['fileId']), async (ps, me, ctx, ext) => {
		const file = await ctx.driveFilesRepository.findOneBy({ id: ps.fileId, userId: me.id });

		if (file == null) throw new ApiError(ext.errors.noSuchFile);

		if (file.size === 0) throw new ApiError(ext.errors.emptyFile);

		if ((await ctx.roleService.getUserPolicies(me.id)).canImportNotes === false) {
			throw new ApiError(ext.errors.notPermitted);
		}

		ctx.queueService.createImportNotesJob(me, file.id, ps.type);
	}),
	'i/import-user-lists': defineEndpoint({
		secure: true,
		requireCredential: true,
		requiredRolePolicy: 'canImportUserLists',
		prohibitMoved: true,
		limit: {
			duration: ms('1hour'),
			max: 1,
		},
		errors: {
			noSuchFile: err('NO_SUCH_FILE', 'No such file.', 'ea9cc34f-c415-4bc6-a6fe-28ac40357049'),
			unexpectedFileType: err('UNEXPECTED_FILE_TYPE', 'We need csv file.', 'a3c9edda-dd9b-4596-be6a-150ef813745c'),
			tooBigFile: err('TOO_BIG_FILE', 'That file is too big.', 'ae6e7a22-971b-4b52-b2be-fc0b9b121fe9'),
			emptyFile: err('EMPTY_FILE', 'That file is empty.', '99efe367-ce6e-4d44-93f8-5fae7b040356'),
		},
	}, p.obj({ fileId: p.id() }, ['fileId']), async (ps, me, ctx, ext) => {
		const file = await ctx.driveFilesRepository.findOneBy({ id: ps.fileId, userId: me.id });

		if (file == null) throw new ApiError(ext.errors.noSuchFile);
		if (file.size === 0) throw new ApiError(ext.errors.emptyFile);

		const checkMoving = await ctx.accountMoveService.validateAlsoKnownAs(
			me,
			(old, src) => !!src.movedAt && src.movedAt.getTime() + 1000 * 60 * 60 * 2 > Date.now(),
			true,
		);
		if (checkMoving ? file.size > 32 * 1024 * 1024 : file.size > 64 * 1024) throw new ApiError(ext.errors.tooBigFile);

		ctx.queueService.createImportUserListsJob(me, file.id);
	}),
	'i/page-likes': defineEndpoint({
		tags: ['account', 'pages'],
		requireCredential: true,
		kind: 'read:page-likes',
		res: s.arr(s.bareObj({ id: s.id(), page: s.ref('Page') })),
	}, p.paged({}, []), async (ps, me, ctx) => {
		const query = ctx.queryService.makePaginationQuery(ctx.pageLikesRepository.createQueryBuilder('like'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere('like.userId = :meId', { meId: me.id })
			.leftJoinAndSelect('like.page', 'page');

		const likes = await query
			.limit(ps.limit)
			.getMany();

		return ctx.pageLikeEntityService.packMany(likes, me);
	}),
	'i/pages': defineEndpoint({
		tags: ['account', 'pages'],
		requireCredential: true,
		kind: 'read:pages',
		res: s.arr(s.ref('Page')),
	}, p.paged({}, []), async (ps, me, ctx) => {
		const query = ctx.queryService.makePaginationQuery(ctx.pagesRepository.createQueryBuilder('page'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere('page.userId = :meId', { meId: me.id });

		const pages = await query
			.limit(ps.limit)
			.getMany();

		return await ctx.pageEntityService.packMany(pages);
	}),
	'i/update-email': defineEndpoint({
		requireCredential: true,
		secure: true,
		limit: {
			duration: ms('1hour'),
			max: 3,
		},
		errors: {
			incorrectPassword: err('INCORRECT_PASSWORD', 'Incorrect password.', 'e54c1d7e-e7d6-4103-86b6-0a95069b4ad3'),
			unavailable: err('UNAVAILABLE', 'Unavailable email address.', 'a2defefb-f220-8849-0af6-17f816099323'),
			emailRequired: err('EMAIL_REQUIRED', 'Email address is required.', '324c7a88-59f2-492f-903f-89134f93e47e'),
		},
		res: { type: 'object', ref: 'MeDetailed' },
	}, p.obj({ password: p.str(), email: p.strN(), token: p.strN() }, ['password']), async (ps, me, ctx, ext) => {
		const token = ps.token;
		const profile = await ctx.userProfilesRepository.findOneByOrFail({ userId: me.id });

		if (profile.twoFactorEnabled) {
			if (token == null) {
				throw new Error('authentication failed');
			}

			try {
				await ctx.userAuthService.twoFactorAuthenticate(profile, token);
			} catch (_) {
				throw new Error('authentication failed');
			}
		}

		const passwordMatched = await bcrypt.compare(ps.password, profile.password!);
		if (!passwordMatched) {
			throw new ApiError(ext.errors.incorrectPassword);
		}

		if (ps.email != null) {
			const res = await ctx.emailService.validateEmailForAccount(ps.email);
			if (!res.available) {
				throw new ApiError(ext.errors.unavailable);
			}
		} else if (ctx.serverSettings.emailRequiredForSignup) {
			throw new ApiError(ext.errors.emailRequired);
		}

		await ctx.userProfilesRepository.update(me.id, {
			email: ps.email,
			emailVerified: false,
			emailVerifyCode: null,
		});

		const iObj = await ctx.userEntityService.pack(me.id, me, {
			schema: 'MeDetailed',
			includeSecrets: true,
		});

		ctx.globalEventService.publishMainStream(me.id, 'meUpdated', iObj);

		if (ps.email != null) {
			const code = secureRndstr(16, { chars: L_CHARS });

			await ctx.userProfilesRepository.update(me.id, {
				emailVerifyCode: code,
			});

			const link = `${ctx.config.url}/verify-email/${code}`;

			ctx.emailService.sendEmail(ps.email, 'Email verification',
				`To verify email, please click this link:<br><a href="${link}">${link}</a>`,
				`To verify email, please click this link: ${link}`);
		}

		return iObj;
	}),
};
