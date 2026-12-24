/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Brackets, IsNull } from 'typeorm';
import { canTokenReadDirectMessages } from '@/misc/is-direct-message-note.js';
import { isUserRelated } from '@/misc/is-user-related.js';
import { maximum } from '@/misc/prelude/array.js';
import { err, p, s } from '@/misc/schema-dsl.js';
import { birthdaySchema, MiLocalUser } from '@/models/User.js';
import { defineEndpoint, defineEndpointWith } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import { executeUserFeaturedNotes, executeUserNotes } from '@/server/api/user-detail.js';
import type { BackendContext } from '@/server/api/endpoint-context.js';

async function resolveVisibleFollowTarget(
	ps: { userId: string } | { username: string; host: string | null },
	me: MiLocalUser | null,
	ctx: BackendContext,
	errors: { readonly noSuchUser: { readonly code: string; readonly message: string; readonly id: string }; readonly forbidden: { readonly code: string; readonly message: string; readonly id: string } },
	visibilityField: 'followersVisibility' | 'followingVisibility',
) {
	const user = await ctx.usersRepository.findOneBy('userId' in ps
		? { id: ps.userId }
		: { usernameLower: ps.username.toLowerCase(), host: ctx.utilityService.toPunyNullable(ps.host) ?? IsNull() });

	if (user == null) throw new ApiError(errors.noSuchUser);

	const profile = await ctx.userProfilesRepository.findOneByOrFail({ userId: user.id });
	const visibility = profile[visibilityField];

	if (visibility !== 'public' && !await ctx.roleService.isModerator(me)) {
		if (visibility === 'private') {
			if (me == null || me.id !== user.id) throw new ApiError(errors.forbidden);
		} else if (me == null) {
			throw new ApiError(errors.forbidden);
		} else if (me.id !== user.id) {
			const isFollowing = await ctx.followingsRepository.exists({
				where: { followeeId: user.id, followerId: me.id },
			});
			if (!isFollowing) throw new ApiError(errors.forbidden);
		}
	}

	return user;
}

export const usersActivityEndpoints = {
	'users/achievements': defineEndpoint({ requireCredential: false, res: s.bareArr({ ref: 'Achievement' }) }, p.obj({ userId: p.id() }, ['userId']), async (ps, _me, ctx) => {
		const profile = await ctx.userProfilesRepository.findOneByOrFail({ userId: ps.userId });

		return profile.achievements;
	}),
	'users/clips': defineEndpoint({
		tags: ['users', 'clips'],
		description: 'Show all clips this user owns.',
		res: s.arr(s.ref('Clip')),
	}, p.paged({ userId: p.id() }, ['userId']), async (ps, me, ctx) => {
		const query = ctx.queryService.makePaginationQuery(ctx.clipsRepository.createQueryBuilder('clip'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere('clip.userId = :userId', { userId: ps.userId })
			.andWhere('clip.isPublic = true');

		const clips = await query
			.limit(ps.limit)
			.getMany();

		return await ctx.clipEntityService.packMany(clips, me);
	}),
	'users/featured-notes': defineEndpoint({
		tags: ['notes'],
		requireCredential: false,
		allowGet: true,
		cacheSec: 3600,
		res: s.arr(s.ref('Note')),
	}, p.obj({ limit: p.int({ minimum: 1, maximum: 100, default: 10 }), untilId: p.id(), userId: p.id() }, ['userId']), async (ps, me, ctx, ext) => {
		return await executeUserFeaturedNotes(ps, me, ctx, ext.token);
	}),
	'users/flashs': defineEndpoint({
		tags: ['users', 'flashs'],
		description: 'Show all flashs this user created.',
		res: s.arr(s.ref('Flash')),
	}, p.paged({ userId: p.id() }, ['userId']), async (ps, _me, ctx) => {
		const query = ctx.queryService.makePaginationQuery(ctx.flashsRepository.createQueryBuilder('flash'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere('flash.userId = :userId', { userId: ps.userId })
			.andWhere('flash.visibility = \'public\'');

		const flashs = await query
			.limit(ps.limit)
			.getMany();

		return await ctx.flashEntityService.packMany(flashs);
	}),
	'users/followers': defineEndpoint({
		tags: ['users'],
		requireCredential: false,
		description: 'Show everyone that follows this user.',
		res: s.arr(s.ref('Following')),
		errors: {
			noSuchUser: err('NO_SUCH_USER', 'No such user.', '27fa5435-88ab-43de-9360-387de88727cd'),
			forbidden: err('FORBIDDEN', 'Forbidden.', '3c6a84db-d619-26af-ca14-06232a21df8a'),
		},
	}, {
		allOf: [
			{
				anyOf: [
					p.obj({ userId: p.id() }, ['userId']),
					p.obj({
						username: p.str(),
						host: p.strN({ description: 'The local host is represented with `null`.' }),
					}, ['username', 'host']),
				],
			},
			p.paged(),
		],
	}, async (ps, me, ctx, ext) => {
		const user = await resolveVisibleFollowTarget(ps, me, ctx, ext.errors, 'followersVisibility');

		const query = ctx.queryService.makePaginationQuery(ctx.followingsRepository.createQueryBuilder('following'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere('following.followeeId = :userId', { userId: user.id })
			.innerJoinAndSelect('following.follower', 'follower');

		const followings = await query
			.limit(ps.limit)
			.getMany();

		return await ctx.followingEntityService.packMany(followings, me, { populateFollower: true });
	}),
	'users/following': defineEndpoint({
		tags: ['users'],
		requireCredential: false,
		description: 'Show everyone that this user is following.',
		res: s.arr(s.ref('Following')),
		errors: {
			noSuchUser: err('NO_SUCH_USER', 'No such user.', '63e4aba4-4156-4e53-be25-c9559e42d71b'),
			forbidden: err('FORBIDDEN', 'Forbidden.', 'f6cdb0df-c19f-ec5c-7dbb-0ba84a1f92ba'),
			birthdayInvalid: err('BIRTHDAY_DATE_FORMAT_INVALID', 'Birthday date format is invalid.', 'a2b007b9-4782-4eba-abd3-93b05ed4130d'),
		},
	}, {
		allOf: [
			{
				anyOf: [
					p.obj({ userId: p.id() }, ['userId']),
					p.obj({
						username: p.str(),
						host: p.strN({ description: 'The local host is represented with `null`.' }),
					}, ['username', 'host']),
				],
			},
			p.paged({
				birthday: {
					...birthdaySchema,
					nullable: true,
					description: '@deprecated use get-following-users-by-birthday instead.',
				},
			}),
		],
	}, async (ps, me, ctx, ext) => {
		const user = await resolveVisibleFollowTarget(ps, me, ctx, ext.errors, 'followingVisibility');

		const query = ctx.queryService.makePaginationQuery(ctx.followingsRepository.createQueryBuilder('following'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere('following.followerId = :userId', { userId: user.id })
			.innerJoinAndSelect('following.followee', 'followee');

		if (ps.birthday) {
			query.innerJoin(ctx.userProfilesRepository.metadata.targetName, 'followeeProfile', 'followeeProfile.userId = following.followeeId');

			try {
				const birthday = ps.birthday.split('-');
				birthday.shift();
				query.andWhere('get_birthday_date(followeeProfile.birthday) BETWEEN :birthday AND :birthday', { birthday: parseInt(birthday.join('')) });
			} catch (_) {
				throw new ApiError(ext.errors.birthdayInvalid);
			}
		}

		const followings = await query
			.limit(ps.limit)
			.getMany();

		return await ctx.followingEntityService.packMany(followings, me, { populateFollowee: true });
	}),
	'users/gallery/posts': defineEndpoint({
		tags: ['users', 'gallery'],
		description: 'Show all gallery posts by the given user.',
		res: s.arr(s.ref('GalleryPost')),
	}, p.paged({ userId: p.id() }, ['userId']), async (ps, me, ctx) => {
		const query = ctx.queryService.makePaginationQuery(ctx.galleryPostsRepository.createQueryBuilder('post'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere('post.userId = :userId', { userId: ps.userId });

		const posts = await query
			.limit(ps.limit)
			.getMany();

		return await ctx.galleryPostEntityService.packMany(posts, me);
	}),
	'users/notes': defineEndpointWith({
		tags: ['users', 'notes'],
		res: s.arr(s.ref('Note')),
		errors: {
			noSuchUser: err('NO_SUCH_USER', 'No such user.', '27e494ba-2ac2-48e8-893b-10d4d8c2387b'),
			bothWithRepliesAndWithFiles: err('BOTH_WITH_REPLIES_AND_WITH_FILES', 'Specifying both withReplies and withFiles is not supported', '91c8cb9f-36ed-46e7-9ca2-7df96ed6e222'),
			signinRequired: err('SIGNIN_REQUIRED', 'Signin required.', 'd1588a9e-4b4d-4c07-807f-16f1486577a2'),
		},
	}, p.paged({
		userId: p.id(),
		withReplies: p.bool({ default: false }),
		withRenotes: p.bool({ default: true }),
		withChannelNotes: p.bool({ default: false }),
		allowPartial: p.bool({ default: false }),
		withFiles: p.bool({ default: false }),
		excludeDirectMessages: p.bool({ default: false }),
	}, ['userId']), (ctx, errors) => ({
		exec: async (ps, me, ext) => {
			return await executeUserNotes(ps, me, ctx, ext.token, errors.bothWithRepliesAndWithFiles);
		},
	})),
	'users/pages': defineEndpoint({
		tags: ['users', 'pages'],
		description: 'Show all pages this user created.',
		res: s.arr(s.ref('Page')),
	}, p.paged({ userId: p.id() }, ['userId']), async (ps, _me, ctx) => {
		const query = ctx.queryService.makePaginationQuery(ctx.pagesRepository.createQueryBuilder('page'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere('page.userId = :userId', { userId: ps.userId })
			.andWhere('page.visibility = \'public\'');

		const pages = await query
			.limit(ps.limit)
			.getMany();

		return await ctx.pageEntityService.packMany(pages);
	}),
	'users/reactions': defineEndpoint({
		tags: ['users', 'reactions'],
		requireCredential: false,
		description: 'Show all reactions this user made.',
		res: s.arr(s.ref('NoteReactionWithNote')),
		errors: {
			reactionsNotPublic: err('REACTIONS_NOT_PUBLIC', 'Reactions of the user is not public.', '673a7dd2-6924-1093-e0c0-e68456ceae5c'),
			isRemoteUser: err('IS_REMOTE_USER', 'Currently unavailable to display reactions of remote users. See https://github.com/misskey-dev/misskey/issues/12964', '6b95fa98-8cf9-2350-e284-f0ffdb54a805'),
		},
	}, p.paged({
		userId: p.id(),
		type: p.strN(),
	}, ['userId']), async (ps, me, ctx, ext) => {
		const userIdsWhoBlockingMe = me ? await ctx.cacheService.userBlockedCache.fetch(me.id) : new Set<string>();
		const iAmModerator = me ? await ctx.roleService.isModerator(me) : false;
		if (!iAmModerator) {
			const user = await ctx.cacheService.findUserById(ps.userId);
			if (ctx.userEntityService.isRemoteUser(user)) {
				throw new ApiError(ext.errors.isRemoteUser);
			}

			const profile = await ctx.userProfilesRepository.findOneByOrFail({ userId: ps.userId });
			if ((me == null || me.id !== ps.userId) && !profile.publicReactions) {
				throw new ApiError(ext.errors.reactionsNotPublic);
			}

			if (userIdsWhoBlockingMe.has(ps.userId)) {
				return [];
			}
		}

		const userIdsWhoMeMuting = me ? await ctx.cacheService.userMutingsCache.fetch(me.id) : new Set<string>();

		const query = ctx.queryService.makePaginationQuery(ctx.noteReactionsRepository.createQueryBuilder('reaction'),
			ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere('reaction.userId = :userId', { userId: ps.userId })
			.leftJoinAndSelect('reaction.note', 'note')
			.leftJoinAndSelect('note.user', 'user')
			.leftJoinAndSelect('note.reply', 'reply')
			.leftJoinAndSelect('note.renote', 'renote')
			.leftJoinAndSelect('reply.user', 'replyUser')
			.leftJoinAndSelect('renote.user', 'renoteUser');

		ctx.queryService.generateVisibilityQuery(query, me);
		ctx.queryService.generateBlockedHostQueryForNote(query);
		ctx.queryService.generateSuspendedUserQueryForNote(query);

		if (ps.type) {
			const suffix = '@.:';
			const type = ps.type.endsWith(suffix) ? ps.type.slice(0, ps.type.length - suffix.length) + ':' : ps.type;
			if (type === '❤' || type === '❤️') {
				query.andWhere('reaction.reaction IN (:...heartTypes)', { heartTypes: ['❤', '❤️'] });
			} else {
				query.andWhere('reaction.reaction = :type', { type });
			}
		}

		const reactions = (await query
			.limit(ps.limit)
			.getMany()).filter(reaction => {
			if (reaction.note?.userId === ps.userId) return true;
			if (me && isUserRelated(reaction.note, userIdsWhoBlockingMe)) return false;
			if (me && isUserRelated(reaction.note, userIdsWhoMeMuting)) return false;

			return true;
		});

		return await ctx.noteReactionEntityService.packManyWithNote(reactions, me);
	}),
};
