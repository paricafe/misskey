/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Brackets, IsNull } from 'typeorm';
import { FanoutTimelineName } from '@/core/FanoutTimelineService.js';
import { fetchNoteFilterContext } from '@/core/note-filter-context.js';
import { canTokenReadDirectMessages, excludeDirectMessages } from '@/misc/is-direct-message-note.js';
import { isUserRelated } from '@/misc/is-user-related.js';
import { maximum } from '@/misc/prelude/array.js';
import { err, p, s } from '@/misc/schema-dsl.js';
import { birthdaySchema, MiLocalUser } from '@/models/User.js';
import { defineEndpoint, defineEndpointWith } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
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
	}, p.obj({ limit: p.int({ minimum: 1, maximum: 100, default: 10 }), untilId: p.id(), userId: p.id() }, ['userId']), async (ps, me, ctx) => {
		const userIdsWhoBlockingMe = me ? await ctx.cacheService.userBlockedCache.fetch(me.id) : new Set<string>();

		if (userIdsWhoBlockingMe.has(ps.userId)) {
			return [];
		}

		let noteIds = await ctx.featuredService.getPerUserNotesRanking(ps.userId, 50);

		noteIds.sort((a, b) => a > b ? -1 : 1);
		if (ps.untilId) {
			noteIds = noteIds.filter(id => id < ps.untilId!);
		}
		noteIds = noteIds.slice(0, ps.limit);

		if (noteIds.length === 0) {
			return [];
		}

		const [
			userIdsWhoMeMuting,
		] = me ? await Promise.all([
			ctx.cacheService.userMutingsCache.fetch(me.id),
		]) : [new Set<string>()];

		const query = ctx.notesRepository.createQueryBuilder('note')
			.where('note.id IN (:...noteIds)', { noteIds: noteIds })
			.innerJoinAndSelect('note.user', 'user')
			.leftJoinAndSelect('note.reply', 'reply')
			.leftJoinAndSelect('note.renote', 'renote')
			.leftJoinAndSelect('reply.user', 'replyUser')
			.leftJoinAndSelect('renote.user', 'renoteUser')
			.leftJoinAndSelect('note.channel', 'channel');

		ctx.queryService.generateBlockedHostQueryForNote(query);
		ctx.queryService.generateSuspendedUserQueryForNote(query);

		const notes = (await query.getMany()).filter(note => {
			if (me && isUserRelated(note, userIdsWhoBlockingMe, false)) return false;
			if (me && isUserRelated(note, userIdsWhoMeMuting, true)) return false;

			return true;
		});

		notes.sort((a, b) => a.id > b.id ? -1 : 1);

		return await ctx.noteEntityService.packMany(notes, me);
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
	}, ['userId']), (ctx, errors) => {
		async function getFromDb(ps: {
			untilId: string | null,
			sinceId: string | null,
			limit: number,
			userId: string,
			withChannelNotes: boolean,
			withFiles: boolean,
			withRenotes: boolean,
			excludeDirectMessages: boolean,
		}, me: MiLocalUser | null) {
			const [mutingChannelIds, filterContext] = me
				? await Promise.all([
					ctx.channelMutingService.mutingChannelsCache.fetch(me.id).then(set => [...set]),
					fetchNoteFilterContext(ctx.cacheService, me.id, { includeFollowings: true }),
				])
				: [[], undefined];
			const isSelf = me && (me.id === ps.userId);

			const query = ctx.queryService.makePaginationQuery(ctx.notesRepository.createQueryBuilder('note'), ps.sinceId, ps.untilId)
				.andWhere('note.userId = :userId', { userId: ps.userId })
				.innerJoinAndSelect('note.user', 'user')
				.leftJoinAndSelect('note.reply', 'reply')
				.leftJoinAndSelect('note.renote', 'renote')
				.leftJoinAndSelect('note.channel', 'channel')
				.leftJoinAndSelect('reply.user', 'replyUser')
				.leftJoinAndSelect('renote.user', 'renoteUser');

			if (ps.withChannelNotes) {
				query.andWhere(new Brackets(qb => {
					if (mutingChannelIds.length > 0) {
						qb.andWhere(new Brackets(qb2 => {
							qb2.orWhere('note.channelId IS NULL');
							qb2.orWhere('note.channelId NOT IN (:...mutingChannelIds)', { mutingChannelIds });
						}));
					}

					if (!isSelf) {
						qb.andWhere(new Brackets(qb2 => {
							qb2.orWhere('note.channelId IS NULL');
							qb2.orWhere('channel.isSensitive = false');
						}));
					}
				}));
			} else {
				query.andWhere('note.channelId IS NULL');
			}

			if (mutingChannelIds.length > 0) {
				query.andWhere(new Brackets(qb => {
					qb.orWhere('note.renoteChannelId IS NULL');
					qb.orWhere('note.renoteChannelId NOT IN (:...mutingChannelIds)', { mutingChannelIds });
				}));
			}

			ctx.queryService.generateVisibilityQuery(query, me, { followingUserIds: filterContext?.followingUserIds });
			if (ps.excludeDirectMessages) excludeDirectMessages(query);
			if (me == null) ctx.queryService.generateUgcVisibilityQueryForVisitor(query);
			ctx.queryService.generateBaseNoteFilteringQuery(query, me, {
				excludeAuthor: true,
				excludeUserFromMute: ps.userId,
				filterContext,
			});

			if (ps.withFiles) {
				query.andWhere('note.fileIds != \'{}\'');
			}

			if (ps.withRenotes === false) {
				query.andWhere(new Brackets(qb => {
					qb.orWhere('note.userId != :userId', { userId: ps.userId });
					qb.orWhere('note.renoteId IS NULL');
					qb.orWhere('note.text IS NOT NULL');
					qb.orWhere('note.fileIds != \'{}\'');
					qb.orWhere('note.hasPoll = TRUE');
				}));
			}

			return await query.limit(ps.limit).getMany();
		}

		return {
			exec: async (ps, me, ext) => {
				const untilId = ps.untilId ?? (ps.untilDate ? ctx.idService.gen(ps.untilDate!) : null);
				const sinceId = ps.sinceId ?? (ps.sinceDate ? ctx.idService.gen(ps.sinceDate!) : null);
				const isSelf = me && (me.id === ps.userId);
				const shouldExcludeDirectMessages = ps.excludeDirectMessages || !canTokenReadDirectMessages(ext.token);

				if (ps.withReplies && ps.withFiles) throw new ApiError(errors.bothWithRepliesAndWithFiles);

				if (me != null) {
					const userIdsWhoBlockingMe = await ctx.cacheService.userBlockedCache.fetch(me.id);
					if (userIdsWhoBlockingMe.has(ps.userId)) {
						return [];
					}
				}

				if (!ctx.serverSettings.enableFanoutTimeline) {
					const timeline = await getFromDb({
						untilId,
						sinceId,
						limit: ps.limit,
						userId: ps.userId,
						withChannelNotes: ps.withChannelNotes,
						withFiles: ps.withFiles,
						withRenotes: ps.withRenotes,
						excludeDirectMessages: shouldExcludeDirectMessages,
					}, me);

					return await ctx.noteEntityService.packMany(timeline, me);
				}

				const redisTimelines: FanoutTimelineName[] = [ps.withFiles ? `userTimelineWithFiles:${ps.userId}` : `userTimeline:${ps.userId}`];

				if (ps.withReplies) redisTimelines.push(`userTimelineWithReplies:${ps.userId}`);
				if (ps.withChannelNotes) redisTimelines.push(`userTimelineWithChannel:${ps.userId}`);

				const isFollowing = me && Object.hasOwn(await ctx.cacheService.userFollowingsCache.fetch(me.id), ps.userId);

				const timeline = await ctx.fanoutTimelineEndpointService.timeline({
					untilId,
					sinceId,
					limit: ps.limit,
					allowPartial: ps.allowPartial,
					me,
					redisTimelines,
					useDbFallback: true,
					ignoreAuthorFromMute: true,
					ignoreAuthorFromInstanceBlock: true,
					ignoreAuthorFromUserSuspension: true,
					excludeReplies: ps.withChannelNotes && !ps.withReplies,
					excludeNoFiles: ps.withChannelNotes && ps.withFiles,
					excludePureRenotes: !ps.withRenotes,
					excludeDirectMessages: shouldExcludeDirectMessages,
					noteFilter: note => {
						if (note.channel?.isSensitive && !isSelf) return false;
						if (note.visibility === 'specified' && (!me || (me.id !== note.userId && !note.visibleUserIds.some(v => v === me.id)))) return false;
						if (note.visibility === 'followers' && !isFollowing && !isSelf && (!me || (note.replyUserId !== me.id && !note.mentions.includes(me.id)))) return false;

						return true;
					},
					dbFallback: async (untilId, sinceId, limit) => await getFromDb({
						untilId,
						sinceId,
						limit,
						userId: ps.userId,
						withChannelNotes: ps.withChannelNotes,
						withFiles: ps.withFiles,
						withRenotes: ps.withRenotes,
						excludeDirectMessages: shouldExcludeDirectMessages,
					}, me),
				});

				return timeline;
			},
		};
	}),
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
