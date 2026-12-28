/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Brackets, IsNull } from 'typeorm';
import type { FindOptionsWhere } from 'typeorm';
import { FanoutTimelineName } from '@/core/FanoutTimelineService.js';
import { fetchNoteFilterContext } from '@/core/note-filter-context.js';
import type { Packed } from '@/misc/json-schema.js';
import { canTokenReadDirectMessages, excludeDirectMessages } from '@/misc/is-direct-message-note.js';
import { isUserRelated } from '@/misc/is-user-related.js';
import { shouldHideNoteByTime } from '@/misc/should-hide-note-by-time.js';
import type { MiLocalUser, MiUser } from '@/models/User.js';
import { ApiError } from '@/server/api/error.js';
import type { BackendContext } from '@/server/api/endpoint-context.js';
import type { ApiErrorSpec } from '@/server/api/endpoint-helpers.js';
import { sanitizePackedNotesForViewer } from '@/server/api/note-detail.js';

export type UserNotesParams = {
	userId: string;
	limit: number;
	untilId?: string | null;
	sinceId?: string | null;
	untilDate?: number | null;
	sinceDate?: number | null;
	withReplies: boolean;
	withRenotes: boolean;
	withChannelNotes: boolean;
	allowPartial: boolean;
	withFiles: boolean;
	excludeDirectMessages: boolean;
};

export type UserFeaturedNotesParams = {
	userId: string;
	limit: number;
	untilId?: string | null;
};

export type UserDetailParams = ({ userId: string } | { username: string }) & {
	host?: string | null;
	notesLimit: number;
	filesLimit: number;
	includeFeatured: boolean;
	featuredLimit: number;
	skipViewCount?: boolean;
};

export type UserDetailErrors = {
	readonly noSuchUser: ApiErrorSpec;
	readonly failedToResolveRemoteUser: ApiErrorSpec;
};

export type UserDetailResult = {
	user: Packed<'UserDetailed'>;
	notes: Packed<'Note'>[];
	mediaNotes: Packed<'Note'>[] | null;
	featuredNotes: Packed<'Note'>[] | null;
};

async function getUserNotesFromDb(
	ctx: BackendContext,
	ps: {
		untilId: string | null;
		sinceId: string | null;
		limit: number;
		userId: string;
		withChannelNotes: boolean;
		withFiles: boolean;
		withRenotes: boolean;
		excludeDirectMessages: boolean;
	},
	me: MiLocalUser | null,
) {
	const [mutingChannelIds, filterContext] = me
		? await Promise.all([
			ctx.channelMutingService.mutingChannelsCache.fetch(me.id).then(set => [...set]),
			fetchNoteFilterContext(ctx.cacheService, me.id, { includeFollowings: true }),
		])
		: [[], undefined];
	const isSelf = me != null && me.id === ps.userId;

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

export async function executeUserNotes(
	ps: UserNotesParams,
	me: MiLocalUser | null,
	ctx: BackendContext,
	token: { permission?: readonly string[] } | null,
	bothWithRepliesAndWithFilesError?: ApiErrorSpec,
): Promise<Packed<'Note'>[]> {
	const untilId = ps.untilId ?? (ps.untilDate ? ctx.idService.gen(ps.untilDate) : null);
	const sinceId = ps.sinceId ?? (ps.sinceDate ? ctx.idService.gen(ps.sinceDate) : null);
	const isSelf = me != null && me.id === ps.userId;
	const shouldExcludeDirectMessages = ps.excludeDirectMessages || !canTokenReadDirectMessages(token);

	if (ps.withReplies && ps.withFiles) {
		if (bothWithRepliesAndWithFilesError) {
			throw new ApiError(bothWithRepliesAndWithFilesError);
		}
		return [];
	}

	if (me != null) {
		const userIdsWhoBlockingMe = await ctx.cacheService.userBlockedCache.fetch(me.id);
		if (userIdsWhoBlockingMe.has(ps.userId)) {
			return [];
		}
	}

	if (!ctx.serverSettings.enableFanoutTimeline) {
		const timeline = await getUserNotesFromDb(ctx, {
			untilId,
			sinceId,
			limit: ps.limit,
			userId: ps.userId,
			withChannelNotes: ps.withChannelNotes,
			withFiles: ps.withFiles,
			withRenotes: ps.withRenotes,
			excludeDirectMessages: shouldExcludeDirectMessages,
		}, me);

		const packed = await ctx.noteEntityService.packMany(timeline, me);
		return await sanitizePackedNotesForViewer(packed, timeline, me, ctx, token);
	}

	const redisTimelines: FanoutTimelineName[] = [ps.withFiles ? `userTimelineWithFiles:${ps.userId}` : `userTimeline:${ps.userId}`];

	if (ps.withReplies) redisTimelines.push(`userTimelineWithReplies:${ps.userId}`);
	if (ps.withChannelNotes) redisTimelines.push(`userTimelineWithChannel:${ps.userId}`);

	const isFollowing = me != null && Object.hasOwn(await ctx.cacheService.userFollowingsCache.fetch(me.id), ps.userId);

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
		dbFallback: async (fallbackUntilId, fallbackSinceId, fallbackLimit) => await getUserNotesFromDb(ctx, {
			untilId: fallbackUntilId,
			sinceId: fallbackSinceId,
			limit: fallbackLimit,
			userId: ps.userId,
			withChannelNotes: ps.withChannelNotes,
			withFiles: ps.withFiles,
			withRenotes: ps.withRenotes,
			excludeDirectMessages: shouldExcludeDirectMessages,
		}, me),
	});

	return await sanitizePackedNotesForViewer(timeline, [], me, ctx, token);
}

export async function executeUserFeaturedNotes(
	ps: UserFeaturedNotesParams,
	me: MiLocalUser | null,
	ctx: BackendContext,
	token: { permission?: readonly string[] } | null,
): Promise<Packed<'Note'>[]> {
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

	const userIdsWhoMeMuting = me
		? await ctx.cacheService.userMutingsCache.fetch(me.id)
		: new Set<string>();

	const query = ctx.notesRepository.createQueryBuilder('note')
		.where('note.id IN (:...noteIds)', { noteIds })
		.andWhere('note.visibility = \'public\'')
		.andWhere('note.channelId IS NULL')
		.innerJoinAndSelect('note.user', 'user')
		.leftJoinAndSelect('note.reply', 'reply')
		.leftJoinAndSelect('note.renote', 'renote')
		.leftJoinAndSelect('reply.user', 'replyUser')
		.leftJoinAndSelect('renote.user', 'renoteUser')
		.leftJoinAndSelect('note.channel', 'channel');

	ctx.queryService.generateBlockedHostQueryForNote(query);
	ctx.queryService.generateSuspendedUserQueryForNote(query);
	if (me == null) {
		ctx.queryService.generateUgcVisibilityQueryForVisitor(query);
	}

	const notes = (await query.getMany()).filter(note => {
		if (note.visibility !== 'public' || note.channelId != null) return false;
		const createdIso = ctx.idService.parse(note.id).date.toISOString();
		if (me?.id !== note.userId) {
			if (shouldHideNoteByTime(note.user?.makeNotesHiddenBefore, createdIso)) return false;
			if (shouldHideNoteByTime(note.user?.makeNotesFollowersOnlyBefore, createdIso)) return false;
		}
		if (me && isUserRelated(note, userIdsWhoBlockingMe, false)) return false;
		if (me && isUserRelated(note, userIdsWhoMeMuting, true)) return false;

		return true;
	});

	notes.sort((a, b) => a.id > b.id ? -1 : 1);

	const packed = await ctx.noteEntityService.packMany(notes, me);
	return await sanitizePackedNotesForViewer(packed, notes, me, ctx, token);
}

export async function resolveVisibleUserForViewer(
	ps: ({ userId: string } | { username: string }) & { host?: string | null },
	me: MiLocalUser | null,
	isModerator: boolean,
	ctx: Pick<BackendContext, 'serverSettings' | 'remoteUserResolveService' | 'apiLoggerService' | 'usersRepository'>,
	errors: UserDetailErrors,
): Promise<MiUser> {
	let user: MiUser | null;
	const rawUsername = 'username' in ps ? ps.username.trim() : null;

	if (typeof ps.host === 'string' && rawUsername !== null) {
		if (ctx.serverSettings.ugcVisibilityForVisitor === 'local' && me == null) {
			throw new ApiError(errors.noSuchUser);
		}

		user = await ctx.remoteUserResolveService.resolveUser(rawUsername, ps.host).catch(err => {
			ctx.apiLoggerService.logger.warn(`failed to resolve remote user: ${err}`);
			throw new ApiError(errors.failedToResolveRemoteUser);
		});
	} else {
		const where: FindOptionsWhere<MiUser> = 'userId' in ps
			? { id: ps.userId }
			: { usernameLower: (rawUsername ?? '').toLowerCase(), host: IsNull() };

		user = await ctx.usersRepository.findOneBy(where);
	}

	if (user == null || (!isModerator && user.isSuspended)) {
		throw new ApiError(errors.noSuchUser);
	}

	if (ctx.serverSettings.ugcVisibilityForVisitor === 'local' && user.host != null && me == null) {
		throw new ApiError(errors.noSuchUser);
	}

	return user;
}

export function commitUserProfileView(
	ctx: Pick<BackendContext, 'perUserPvChart'>,
	user: MiUser,
	me: MiLocalUser | null,
	ip?: string | null,
): void {
	if (user.host != null) return;
	if (me == null && ip != null) {
		ctx.perUserPvChart.commitByVisitor(user, ip);
	} else if (me && me.id !== user.id) {
		ctx.perUserPvChart.commitByUser(user, me.id);
	}
}

export async function executeUserDetail(
	ps: UserDetailParams,
	me: MiLocalUser | null,
	ctx: BackendContext,
	ext: {
		token: { permission?: readonly string[] } | null;
		ip?: string | null;
		errors: UserDetailErrors;
	},
): Promise<UserDetailResult> {
	const isModerator = await ctx.roleService.isModerator(me);
	const user = await resolveVisibleUserForViewer(ps, me, isModerator, ctx, ext.errors);

	if (!ps.skipViewCount) {
		commitUserProfileView(ctx, user, me, ext.ip);
	}

	const [packedUser, notes, mediaNotes, featuredNotes] = await Promise.all([
		ctx.userEntityService.pack(user, me, { schema: 'UserDetailed' }),
		ps.notesLimit > 0
			? executeUserNotes({
				userId: user.id,
				limit: ps.notesLimit,
				withReplies: true,
				withRenotes: true,
				withChannelNotes: true,
				allowPartial: true,
				withFiles: false,
				excludeDirectMessages: true,
			}, me, ctx, ext.token)
			: Promise.resolve([]),
		ps.filesLimit > 0
			? executeUserNotes({
				userId: user.id,
				limit: ps.filesLimit,
				withReplies: false,
				withRenotes: true,
				withChannelNotes: false,
				allowPartial: false,
				withFiles: true,
				excludeDirectMessages: true,
			}, me, ctx, ext.token)
			: Promise.resolve(null),
		ps.includeFeatured && ps.featuredLimit > 0
			? executeUserFeaturedNotes({
				userId: user.id,
				limit: ps.featuredLimit,
			}, me, ctx, ext.token)
			: Promise.resolve(null),
	]);

	if (Array.isArray(packedUser.pinnedNotes) && packedUser.pinnedNotes.length > 0) {
		await sanitizePackedNotesForViewer(packedUser.pinnedNotes, [], me, ctx, ext.token);
	}

	return {
		user: packedUser,
		notes,
		mediaNotes,
		featuredNotes,
	};
}
