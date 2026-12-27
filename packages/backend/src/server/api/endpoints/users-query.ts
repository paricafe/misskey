/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import ms from 'ms';
import { Brackets, In, IsNull } from 'typeorm';
import { maximum } from '@/misc/prelude/array.js';
import { err, p, s } from '@/misc/schema-dsl.js';
import { defineEndpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import { executeUserDetail } from '@/server/api/user-detail.js';
import type { Packed } from '@/misc/json-schema.js';
import type { MiUser } from '@/models/User.js';
import type { FindOptionsWhere } from 'typeorm';

const MAX_USER_IDS = 100;

export const usersQueryEndpoints = {
	'users': defineEndpoint({ tags: ['users'], requireCredential: false, res: s.arr(s.ref('UserDetailed')) }, p.obj({
		limit: p.int({ minimum: 1, maximum: 100, default: 10 }),
		offset: p.int({ default: 0 }),
		sort: p.en(['+follower', '-follower', '+createdAt', '-createdAt', '+updatedAt', '-updatedAt']),
		state: p.en(['all', 'alive'], { default: 'all' }),
		origin: p.en(['combined', 'local', 'remote'], { default: 'local' }),
		hostname: p.strN({ default: null, description: 'The local host is represented with `null`.' }),
	}, []), async (ps, me, ctx) => {
		const query = ctx.usersRepository.createQueryBuilder('user')
			.where('user.isExplorable = TRUE')
			.andWhere('user.isSuspended = FALSE');

		switch (ps.state) {
			case 'alive': query.andWhere('user.updatedAt > :date', { date: new Date(Date.now() - 1000 * 60 * 60 * 24 * 5) }); break;
		}

		switch (ps.origin) {
			case 'local': query.andWhere('user.host IS NULL'); break;
			case 'remote': query.andWhere('user.host IS NOT NULL'); break;
		}

		if (ps.hostname) {
			query.andWhere('user.host = :hostname', { hostname: ps.hostname.toLowerCase() });
		}

		switch (ps.sort) {
			case '+follower': query.orderBy('user.followersCount', 'DESC'); break;
			case '-follower': query.orderBy('user.followersCount', 'ASC'); break;
			case '+createdAt': query.orderBy('user.id', 'DESC'); break;
			case '-createdAt': query.orderBy('user.id', 'ASC'); break;
			case '+updatedAt': query.andWhere('user.updatedAt IS NOT NULL').orderBy('user.updatedAt', 'DESC'); break;
			case '-updatedAt': query.andWhere('user.updatedAt IS NOT NULL').orderBy('user.updatedAt', 'ASC'); break;
			default: query.orderBy('user.id', 'ASC'); break;
		}

		if (me) ctx.queryService.generateMutedUserQueryForUsers(query, me);
		if (me) ctx.queryService.generateBlockQueryForUsers(query, me);

		query.limit(ps.limit);
		query.offset(ps.offset);

		const users = await query.getMany();

		return await ctx.userEntityService.packMany(users, me, { schema: 'UserDetailed' });
	}),
	'users/get-following-users-by-birthday': defineEndpoint({
		tags: ['users'],
		requireCredential: true,
		kind: 'read:account',
		description: 'Retrieve users who have a birthday on the specified range.',
		res: s.arr(s.obj({ id: s.str({ format: 'misskey:id' }), birthday: s.str(), user: s.ref('UserLite') })),
	}, p.obj({
		limit: p.int({ minimum: 1, maximum: 100, default: 10 }),
		offset: p.int({ default: 0 }),
		birthday: {
			oneOf: [
				p.obj({ month: p.int({ minimum: 1, maximum: 12 }), day: p.int({ minimum: 1, maximum: 31 }) }, ['month', 'day']),
				p.obj({
					begin: p.obj({ month: p.int({ minimum: 1, maximum: 12 }), day: p.int({ minimum: 1, maximum: 31 }) }, ['month', 'day']),
					end: p.obj({ month: p.int({ minimum: 1, maximum: 12 }), day: p.int({ minimum: 1, maximum: 31 }) }, ['month', 'day']),
				}, ['begin', 'end']),
			],
		},
	}, ['birthday']), async (ps, me, ctx) => {
		const query = ctx.followingsRepository
			.createQueryBuilder('following')
			.andWhere('following.followerId = :userId', { userId: me.id })
			.innerJoin(ctx.userProfilesRepository.metadata.targetName, 'followeeProfile', 'followeeProfile.userId = following.followeeId');

		query.select('following.followeeId', 'user_id');
		query.addSelect('get_birthday_date(followeeProfile.birthday)', 'birthday_date');

		if (Object.hasOwn(ps.birthday, 'begin') && Object.hasOwn(ps.birthday, 'end')) {
			const range = ps.birthday as { begin: { month: number; day: number }; end: { month: number; day: number }; };

			const begin = range.begin.month * 100 + range.begin.day;
			const end = range.end.month * 100 + range.end.day;

			if (begin <= end) {
				query.andWhere('get_birthday_date(followeeProfile.birthday) BETWEEN :begin AND :end', { begin, end });
				query.orderBy('birthday_date', 'ASC');
			} else {
				query.andWhere(new Brackets(qb => {
					qb.where('get_birthday_date(followeeProfile.birthday) BETWEEN :begin AND 1231', { begin });
					qb.orWhere('get_birthday_date(followeeProfile.birthday) BETWEEN 101 AND :end', { end });
				}));

				query.addSelect('CASE WHEN get_birthday_date(followeeProfile.birthday) >= :begin THEN 0 ELSE 1 END', 'birthday_year_offset');
				query.orderBy('birthday_year_offset', 'ASC');
				query.addOrderBy('birthday_date', 'ASC');
			}
		} else {
			const { month, day } = ps.birthday as { month: number; day: number };
			query.andWhere('get_birthday_date(followeeProfile.birthday) BETWEEN :birthday AND :birthday', { birthday: month * 100 + day });
			query.orderBy('birthday_date', 'ASC');
		}

		const birthdayUsers = await query
			.offset(ps.offset).limit(ps.limit)
			.getRawMany<{ birthday_date: number; user_id: string }>();

		const users = new Map<string, Packed<'UserLite'>>((
			await ctx.userEntityService.packMany(
				birthdayUsers.map(u => u.user_id),
				me,
				{ schema: 'UserLite' },
			)
		).map(u => [u.id, u]));

		return birthdayUsers
			.map(item => {
				const birthday = new Date();
				birthday.setHours(0, 0, 0, 0);
				birthday.setMonth(Math.floor(item.birthday_date / 100) - 1, item.birthday_date % 100);

				if (birthday.getTime() < new Date().setHours(0, 0, 0, 0)) {
					birthday.setFullYear(new Date().getFullYear() + 1);
				}

				const birthdayStr = `${birthday.getFullYear()}-${(birthday.getMonth() + 1).toString().padStart(2, '0')}-${(birthday.getDate()).toString().padStart(2, '0')}`;
				return {
					id: item.user_id,
					birthday: birthdayStr,
					user: users.get(item.user_id),
				};
			})
			.filter(item => item.user != null)
			.map(item => item as { id: string; birthday: string; user: Packed<'UserLite'> });
	}),
	'users/get-frequently-replied-users': defineEndpoint({
		tags: ['users'],
		requireCredential: false,
		description: 'Get a list of other users that the specified user frequently replies to.',
		res: s.arr(s.obj({ user: s.ref('UserDetailed'), weight: s.num() })),
		errors: { noSuchUser: err('NO_SUCH_USER', 'No such user.', 'e6965129-7b2a-40a4-bae2-cd84cd434822') },
	}, p.obj({ userId: p.id(), limit: p.int({ minimum: 1, maximum: 100, default: 10 }) }, ['userId']), async (ps, me, ctx, ext) => {
		const user = await ctx.getterService.getUser(ps.userId).catch(err => {
			if (err.id === '15348ddd-432d-49c2-8a5a-8069753becff') throw new ApiError(ext.errors.noSuchUser);
			throw err;
		});

		const recentNotesQuery = ctx.notesRepository.createQueryBuilder('note')
			.select(['note.id', 'note.replyId'])
			.where('note.userId = :userId', { userId: user.id })
			.andWhere('note.replyId IS NOT NULL')
			.orderBy('note.id', 'DESC')
			.limit(1000);

		const isSelf = me != null && me.id === user.id;
		if (!isSelf) {
			ctx.queryService.generateVisibilityQuery(recentNotesQuery, me);
		}

		const recentNotes = await recentNotesQuery.getMany();

		if (recentNotes.length === 0) {
			return [];
		}

		const replyTargetNotesQuery = ctx.notesRepository.createQueryBuilder('note')
			.select(['note.id', 'note.userId'])
			.where('note.id IN (:...replyIds)', { replyIds: recentNotes.map(p => p.replyId) });

		ctx.queryService.generateVisibilityQuery(replyTargetNotesQuery, me);

		const replyTargetNotes = await replyTargetNotesQuery.getMany();

		const repliedUsers: any = {};

		for (const userId of replyTargetNotes.map(x => x.userId.toString())) {
			if (repliedUsers[userId]) {
				repliedUsers[userId]++;
			} else {
				repliedUsers[userId] = 1;
			}
		}

		const peak = maximum(Object.values(repliedUsers));

		const repliedUsersSorted = Object.keys(repliedUsers).sort((a, b) => repliedUsers[b] - repliedUsers[a]);

		const topRepliedUserIds = repliedUsersSorted.slice(0, ps.limit);

		const _userMap = await ctx.userEntityService.packMany(topRepliedUserIds, me, { schema: 'UserDetailed' })
			.then(users => new Map(users.map(u => [u.id, u])));
		const repliesObj = await Promise.all(topRepliedUserIds.map(async (userId) => ({
			user: _userMap.get(userId) ?? (await ctx.userEntityService.pack(userId, me, { schema: 'UserDetailed' })),
			weight: repliedUsers[userId] / peak,
		})));

		return repliesObj;
	}),
	'users/recommendation': defineEndpoint({
		tags: ['users'],
		requireCredential: true,
		kind: 'read:account',
		description: 'Show users that the authenticated user might be interested to follow.',
		res: s.arr(s.ref('UserDetailed')),
	}, p.obj({ limit: p.int({ minimum: 1, maximum: 100, default: 10 }), offset: p.int({ default: 0 }) }, []), async (ps, me, ctx) => {
		const query = ctx.usersRepository.createQueryBuilder('user')
			.where('user.isLocked = FALSE')
			.andWhere('user.isExplorable = TRUE')
			.andWhere('user.host IS NULL')
			.andWhere('user.updatedAt >= :date', { date: new Date(Date.now() - ms('7days')) })
			.andWhere('user.id != :meId', { meId: me.id })
			.orderBy('user.followersCount', 'DESC');

		ctx.queryService.generateMutedUserQueryForUsers(query, me);
		ctx.queryService.generateBlockQueryForUsers(query, me);

		const followingQuery = ctx.followingsRepository.createQueryBuilder('following')
			.select('following.followeeId')
			.where('following.followerId = :followerId', { followerId: me.id });

		query
			.andWhere(`user.id NOT IN (${ followingQuery.getQuery() })`);

		query.setParameters(followingQuery.getParameters());

		const users = await query.limit(ps.limit).offset(ps.offset).getMany();

		return await ctx.userEntityService.packMany(users, me, { schema: 'UserDetailed' });
	}),
	'users/relation': defineEndpoint({
		tags: ['users'],
		requireCredential: true,
		kind: 'read:account',
		description: 'Show the different kinds of relations between the authenticated user and the specified user(s).',
		res: {
			optional: false,
			nullable: false,
			oneOf: [
				s.bareObj({
					id: s.id(),
					isFollowing: s.bool(),
					hasPendingFollowRequestFromYou: s.bool(),
					hasPendingFollowRequestToYou: s.bool(),
					isFollowed: s.bool(),
					isBlocking: s.bool(),
					isBlocked: s.bool(),
					isMuted: s.bool(),
					isRenoteMuted: s.bool(),
				}),
				s.bareArr(s.obj({
					id: s.id(),
					isFollowing: s.bool(),
					hasPendingFollowRequestFromYou: s.bool(),
					hasPendingFollowRequestToYou: s.bool(),
					isFollowed: s.bool(),
					isBlocking: s.bool(),
					isBlocked: s.bool(),
					isMuted: s.bool(),
					isRenoteMuted: s.bool(),
				})),
			],
		},
	}, p.obj({ userId: { oneOf: [p.id(), p.arr(p.id())] } }, ['userId']), async (ps, me, ctx) => {
		return Array.isArray(ps.userId)
			? await ctx.userEntityService.getRelations(me.id, ps.userId).then(it => [...it.values()])
			: await ctx.userEntityService.getRelation(me.id, ps.userId).then(it => [it]);
	}),
	'users/report-abuse': defineEndpoint({
		tags: ['users'],
		requireCredential: true,
		kind: 'write:report-abuse',
		description: 'File a report.',
		res: s.obj({ id: s.str({ format: 'misskey:id' }) }),
		errors: {
			noSuchUser: err('NO_SUCH_USER', 'No such user.', '1acefcb5-0959-43fd-9685-b48305736cb5'),
			cannotReportYourself: err('CANNOT_REPORT_YOURSELF', 'Cannot report yourself.', '1e13149e-b1e8-43cf-902e-c01dbfcb202f'),
			cannotReportAdmin: err('CANNOT_REPORT_THE_ADMIN', 'Cannot report the admin.', '35e166f5-05fb-4f87-a2d5-adb42676d48f'),
		},
	}, p.obj({ userId: p.id(), comment: p.str({ minLength: 1, maxLength: 2048 }) }, ['userId', 'comment']), async (ps, me, ctx, ext) => {
		const targetUser = await ctx.getterService.getUser(ps.userId).catch(err => {
			if (err.id === '15348ddd-432d-49c2-8a5a-8069753becff') throw new ApiError(ext.errors.noSuchUser);
			throw err;
		});

		if (targetUser.id === me.id) {
			throw new ApiError(ext.errors.cannotReportYourself);
		}

		if (await ctx.roleService.isAdministrator(targetUser)) {
			throw new ApiError(ext.errors.cannotReportAdmin);
		}

		const [report] = await ctx.abuseReportService.report([{
			targetUserId: targetUser.id,
			targetUserHost: targetUser.host,
			reporterId: me.id,
			reporterHost: null,
			comment: ps.comment,
		}]);

		return { id: report.id };
	}),
	'users/search-by-username-and-host': defineEndpoint({
		tags: ['users'],
		requireCredential: false,
		description: 'Search for a user by username and/or host.',
		res: s.arr(s.ref('User')),
	}, {
		allOf: [
			{
				anyOf: [p.obj({ username: p.strN() }, ['username']), p.obj({ host: p.strN() }, ['host'])],
			},
			p.obj({
				limit: p.int({ minimum: 1, maximum: 100, default: 10 }),
				detail: p.bool({ default: true }),
			}),
		],
	}, (ps, me, ctx) => {
		return ctx.userSearchService.searchByUsernameAndHost({
			username: 'username' in ps ? ps.username : undefined,
			host: 'host' in ps ? ps.host : undefined,
		}, {
			limit: ps.limit,
			detail: ps.detail,
		}, me);
	}),
	'users/search': defineEndpoint({
		tags: ['users'],
		requireCredential: false,
		requiredRolePolicy: 'canSearchUsers',
		description: 'Search for users.',
		res: s.arr(s.ref('User')),
	}, p.obj({
		query: p.str(),
		offset: p.int({ default: 0 }),
		limit: p.int({ minimum: 1, maximum: 100, default: 10 }),
		origin: p.en(['local', 'remote', 'combined'], { default: 'combined' }),
		detail: p.bool({ default: true }),
		cardOnly: p.bool({ default: false }),
	}, ['query']), async (ps, me, ctx) => {
		const users = await ctx.userSearchService.search(ps.query.trim(), me?.id ?? null, {
			offset: ps.offset,
			limit: ps.limit,
			origin: ps.origin,
		});

		return await ctx.userEntityService.packMany(users, me, {
			schema: ps.detail ? 'UserDetailed' : 'UserLite',
			skipCardExtras: ps.cardOnly,
		});
	}),
	'users/detail': defineEndpoint({
		tags: ['users', 'notes'],
		requireCredential: false,
		description: 'Show the properties of a user along with initial profile notes.',
		res: s.obj({
			user: s.ref('UserDetailed'),
			notes: s.arr(s.ref('Note')),
			mediaNotes: s.arrN(s.ref('Note')),
			featuredNotes: s.arrN(s.ref('Note')),
		}),
		errors: {
			failedToResolveRemoteUser: {
				message: 'Failed to resolve remote user.',
				code: 'FAILED_TO_RESOLVE_REMOTE_USER',
				id: '19623241-36da-4abf-a12b-d189f651fc26',
				kind: 'server',
			},
			noSuchUser: {
				message: 'No such user.',
				code: 'NO_SUCH_USER',
				id: '3a1b0cf3-61a9-48b5-9c76-f3ac7422e408',
				httpStatusCode: 404,
			},
		},
	}, {
		allOf: [
			{
				anyOf: [
					p.obj({ userId: p.id() }, ['userId']),
					p.obj({ username: p.str() }, ['username']),
				],
			},
			p.obj({
				host: p.strN({ description: 'The local host is represented with `null`.' }),
				notesLimit: p.int({ minimum: 0, maximum: 30, default: 10 }),
				filesLimit: p.int({ minimum: 0, maximum: 30, default: 0 }),
				includeFeatured: p.bool({ default: false }),
				featuredLimit: p.int({ minimum: 0, maximum: 30, default: 10 }),
				skipViewCount: p.bool({ default: false }),
			}),
		],
	}, (ps, me, ctx, ext) => executeUserDetail(ps, me, ctx, ext)),
	'users/show': defineEndpoint({
		tags: ['users'],
		requireCredential: false,
		description: 'Show the properties of a user.',
		res: {
			optional: false,
			nullable: false,
			oneOf: [
				{ type: 'object', ref: 'UserDetailed' },
				s.bareArr({ type: 'object', ref: 'UserDetailed' }),
			],
		},
		errors: {
			failedToResolveRemoteUser: {
				message: 'Failed to resolve remote user.',
				code: 'FAILED_TO_RESOLVE_REMOTE_USER',
				id: 'ef7b9be4-9cba-4e6f-ab41-90ed171c7d3c',
				kind: 'server',
			},
			noSuchUser: {
				message: 'No such user.',
				code: 'NO_SUCH_USER',
				id: '4362f8dc-731f-4ad8-a694-be5a88922a24',
				httpStatusCode: 404,
			},
			tooManyUserIds: {
				message: 'Too many userIds.',
				code: 'TOO_MANY_USER_IDS',
				id: '3c2b5348-2d79-4fc9-b7fa-0ea4d3325ab3',
			},
		},
	}, {
		allOf: [
			{
				anyOf: [
					p.obj({ userId: p.id() }, ['userId']),
					p.obj({ userIds: p.arr(p.id(), { uniqueItems: true, maxItems: MAX_USER_IDS }) }, ['userIds']),
					p.obj({ username: p.str() }, ['username']),
				],
			},
			p.obj({ host: p.strN({ description: 'The local host is represented with `null`.' }) }),
		],
	}, async (ps, me, ctx, ext) => {
		let user;

		const isModerator = await ctx.roleService.isModerator(me);
		if ('username' in ps) {
			ps.username = ps.username.trim();
		}

		if ('userIds' in ps) {
			if (ps.userIds.length === 0) {
				return [];
			}

			if (ps.userIds.length > MAX_USER_IDS) {
				throw new ApiError(ext.errors.tooManyUserIds);
			}

			const users = await ctx.usersRepository.findBy(isModerator ? {
				id: In(ps.userIds),
			} : {
				id: In(ps.userIds),
				isSuspended: false,
				...(ctx.serverSettings.ugcVisibilityForVisitor === 'local' && me == null ? { host: IsNull() } : {}),
			});

			const userMap = new Map(users.map(u => [u.id, u]));
			const _users: MiUser[] = [];
			for (const id of ps.userIds) {
				const found = userMap.get(id);
				if (found != null) _users.push(found);
			}

			const _userMap = await ctx.userEntityService.packMany(_users, me, { schema: 'UserDetailed' })
				.then(users => new Map(users.map(u => [u.id, u])));
			return _users.map(u => _userMap.get(u.id)!);
		} else {
			if (typeof ps.host === 'string' && 'username' in ps) {
				if (ctx.serverSettings.ugcVisibilityForVisitor === 'local' && me == null) {
					throw new ApiError(ext.errors.noSuchUser);
				}

				user = await ctx.remoteUserResolveService.resolveUser(ps.username, ps.host).catch(err => {
					ctx.apiLoggerService.logger.warn(`failed to resolve remote user: ${err}`);
					throw new ApiError(ext.errors.failedToResolveRemoteUser);
				});
			} else {
				const q: FindOptionsWhere<MiUser> = 'userId' in ps
					? { id: ps.userId }
					: { usernameLower: ps.username!.toLowerCase(), host: IsNull() };

				user = await ctx.usersRepository.findOneBy(q);
			}

			if (user == null || (!isModerator && user.isSuspended)) {
				throw new ApiError(ext.errors.noSuchUser);
			}

			if (ctx.serverSettings.ugcVisibilityForVisitor === 'local' && user.host != null && me == null) {
				throw new ApiError(ext.errors.noSuchUser);
			}

			if (user.host == null) {
				if (me == null && ext.ip != null) {
					ctx.perUserPvChart.commitByVisitor(user, ext.ip);
				} else if (me && me.id !== user.id) {
					ctx.perUserPvChart.commitByUser(user, me.id);
				}
			}

			return await ctx.userEntityService.pack(user, me, {
				schema: 'UserDetailed',
			});
		}
	}),
	'users/update-memo': defineEndpoint({
		tags: ['account'],
		requireCredential: true,
		kind: 'write:account',
		errors: { noSuchUser: err('NO_SUCH_USER', 'No such user.', '6fef56f3-e765-4957-88e5-c6f65329b8a5') },
	}, p.obj({
		userId: p.id(),
		memo: p.strN({ description: 'A personal memo for the target user. If null or empty, delete the memo.' }),
	}, ['userId', 'memo']), async (ps, me, ctx, ext) => {
		const target = await ctx.getterService.getUser(ps.userId).catch(err => {
			if (err.id === '15348ddd-432d-49c2-8a5a-8069753becff') throw new ApiError(ext.errors.noSuchUser);
			throw err;
		});

		if (ps.memo === '' || ps.memo == null) {
			await ctx.userMemosRepository.delete({
				userId: me.id,
				targetUserId: target.id,
			});
			return;
		}

		const previousMemo = await ctx.userMemosRepository.findOneBy({
			userId: me.id,
			targetUserId: target.id,
		});

		if (!previousMemo) {
			await ctx.userMemosRepository.insert({
				id: ctx.idService.gen(),
				userId: me.id,
				targetUserId: target.id,
				memo: ps.memo,
			});
		} else {
			await ctx.userMemosRepository.update(previousMemo.id, {
				userId: me.id,
				targetUserId: target.id,
				memo: ps.memo,
			});
		}
	}),
};
