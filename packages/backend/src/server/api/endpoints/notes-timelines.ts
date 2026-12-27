/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Brackets } from 'typeorm';
import { FanoutTimelineName } from '@/core/FanoutTimelineService.js';
import { fetchNoteFilterContext } from '@/core/note-filter-context.js';
import { excludeDirectMessages } from '@/misc/is-direct-message-note.js';
import { err, p, s } from '@/misc/schema-dsl.js';
import { MiLocalUser } from '@/models/User.js';
import { defineEndpoint, defineEndpointWith } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import { sanitizePackedNotesForViewer } from '@/server/api/note-detail.js';
import type { MiNote, MiUserList } from '@/models/_.js';
import type { BackendContext } from '@/server/api/endpoint-context.js';
import type { SelectQueryBuilder } from 'typeorm';

const NON_PURE_RENOTE_SQL = '(note.renoteId IS NULL OR note.text IS NOT NULL OR note.fileIds != \'{}\' OR note.hasPoll = TRUE)';

function createTimelineQuery(
	ctx: BackendContext,
	sinceId: string | null | undefined,
	untilId: string | null | undefined,
	sinceDate?: number | null,
	untilDate?: number | null,
) {
	return ctx.queryService.makePaginationQuery(ctx.notesRepository.createQueryBuilder('note'), sinceId, untilId, sinceDate, untilDate)
		.innerJoinAndSelect('note.user', 'user')
		.leftJoinAndSelect('note.reply', 'reply')
		.leftJoinAndSelect('note.renote', 'renote')
		.leftJoinAndSelect('reply.user', 'replyUser')
		.leftJoinAndSelect('renote.user', 'renoteUser')
		.leftJoinAndSelect('note.channel', 'channel');
}

function resolveCursorIds(ctx: BackendContext, ps: { untilId?: string; untilDate?: number; sinceId?: string; sinceDate?: number }) {
	return {
		untilId: ps.untilId ?? (ps.untilDate ? ctx.idService.gen(ps.untilDate) : null),
		sinceId: ps.sinceId ?? (ps.sinceDate ? ctx.idService.gen(ps.sinceDate) : null),
	};
}

function applyTimelineFilters(
	query: SelectQueryBuilder<MiNote>,
	me: MiLocalUser | null,
	opts: {
		mutedChannelIds?: string[];
		selfRepliesOnly?: boolean;
		includeMyRenotes?: boolean;
		includeRenotedMyNotes?: boolean;
		includeLocalRenotes?: boolean;
		withRenotes?: boolean;
		withFiles?: boolean;
	},
) {
	if (opts.mutedChannelIds && opts.mutedChannelIds.length > 0) {
		query.andWhere('(note.channelId IS NULL OR note.channelId NOT IN (:...mutedChannelIds))', { mutedChannelIds: opts.mutedChannelIds });
		query.andWhere('(note.renoteChannelId IS NULL OR note.renoteChannelId NOT IN (:...mutedChannelIds))', { mutedChannelIds: opts.mutedChannelIds });
	}
	if (opts.selfRepliesOnly) {
		query.andWhere('(note.replyId IS NULL OR (note.replyId IS NOT NULL AND note.replyUserId = note.userId))');
	}
	if (opts.includeMyRenotes === false && me) {
		query.andWhere(`(note.userId != :meId OR ${NON_PURE_RENOTE_SQL})`, { meId: me.id });
	}
	if (opts.includeRenotedMyNotes === false && me) {
		query.andWhere(`(note.renoteUserId != :meId OR ${NON_PURE_RENOTE_SQL})`, { meId: me.id });
	}
	if (opts.includeLocalRenotes === false) {
		query.andWhere(`(note.renoteUserHost IS NOT NULL OR ${NON_PURE_RENOTE_SQL})`);
	}
	if (opts.withFiles) {
		query.andWhere('note.fileIds != \'{}\'');
	}
	if (opts.withRenotes === false) {
		query.andWhere(NON_PURE_RENOTE_SQL);
	}
}

function followerReplyFilter(followings: Record<string, unknown>, me: MiLocalUser) {
	return (note: { reply?: { visibility: string; userId: string } | null }) => {
		if (note.reply && note.reply.visibility === 'followers') {
			if (!Object.hasOwn(followings, note.reply.userId) && note.reply.userId !== me.id) return false;
		}
		return true;
	};
}

function homeTimelineNoteFilter(
	followings: Record<string, unknown>,
	followingChannels: Set<string>,
	me: MiLocalUser,
	includeLocalPublic: boolean,
) {
	const checkFollowerReply = followerReplyFilter(followings, me);
	return (note: MiNote) => {
		if (!checkFollowerReply(note)) return false;
		if (note.visibility === 'followers') {
			const canViewFollowers = note.userId === me.id
				|| Object.hasOwn(followings, note.userId)
				|| note.replyUserId === me.id
				|| note.mentions.includes(me.id);
			if (!canViewFollowers) return false;
		} else if (note.visibility === 'specified') {
			if (note.userId !== me.id && !note.visibleUserIds.includes(me.id)) return false;
		}
		if (note.channelId == null) {
			return note.userId === me.id
				|| Object.hasOwn(followings, note.userId)
				|| (includeLocalPublic && note.visibility === 'public' && note.userHost == null)
				|| (note.visibility === 'specified' && note.visibleUserIds.includes(me.id));
		}
		if (followingChannels.has(note.channelId)) return true;
		if (note.visibility === 'public') {
			return includeLocalPublic || note.userId === me.id || Object.hasOwn(followings, note.userId);
		}
		return false;
	};
}

type HomeTimelineDbParams = {
	untilId: string | null;
	sinceId: string | null;
	limit: number;
	includeMyRenotes: boolean;
	includeRenotedMyNotes: boolean;
	includeLocalRenotes: boolean;
	withFiles: boolean;
	withReplies?: boolean;
	withRenotes?: boolean;
	excludeDirectMessages?: boolean;
};

async function queryHomeTimelineDb(ctx: BackendContext, ps: HomeTimelineDbParams, me: MiLocalUser, includeLocalPublic: boolean) {
	const [followingsObj, mutingChannelsSet, followingChannelsSet, filterContext] = await Promise.all([
		ctx.cacheService.userFollowingsCache.fetch(me.id),
		ctx.channelMutingService.mutingChannelsCache.fetch(me.id),
		ctx.channelFollowingService.userFollowingChannelsCache.fetch(me.id),
		fetchNoteFilterContext(ctx.cacheService, me.id),
	]);

	const followeeIds = Object.keys(followingsObj);
	const mutingChannelIds = [...mutingChannelsSet];
	const followingChannelIds = [...followingChannelsSet].filter(id => !mutingChannelsSet.has(id));
	const query = createTimelineQuery(ctx, ps.sinceId, ps.untilId);

	if (includeLocalPublic) {
		query.andWhere(new Brackets(qb => {
			if (followeeIds.length > 0) {
				qb.where('note.userId IN (:...meOrFolloweeIds)', { meOrFolloweeIds: [me.id, ...followeeIds] });
			} else {
				qb.where('note.userId = :meId', { meId: me.id });
			}
			qb.orWhere('(note.visibility = \'public\') AND (note.userHost IS NULL)');
			if (followingChannelIds.length > 0) {
				qb.orWhere('note.channelId IN (:...followingChannelIds)', { followingChannelIds });
			}
		}));
		if (followingChannelIds.length > 0) {
			query.andWhere('(note.channelId IS NULL OR note.channelId IN (:...followingChannelIds) OR note.visibility = \'public\')', { followingChannelIds });
		} else {
			query.andWhere('(note.channelId IS NULL OR note.visibility = \'public\')');
		}
		applyTimelineFilters(query, me, { mutedChannelIds: mutingChannelIds });
	} else {
		const meOrFolloweeIds = [me.id, ...followeeIds];
		query.andWhere(new Brackets(qb => {
			qb.where('(note.userId IN (:...meOrFolloweeIds) AND (note.channelId IS NULL OR note.visibility = \'public\'))', { meOrFolloweeIds });
			if (followingChannelIds.length > 0) {
				qb.orWhere('note.channelId IN (:...followingChannelIds)', { followingChannelIds });
			}
		}));
		applyTimelineFilters(query, me, { mutedChannelIds: mutingChannelIds });
	}

	ctx.queryService.generateVisibilityQuery(query, me, { followingUserIds: followeeIds });
	if (ps.excludeDirectMessages) excludeDirectMessages(query);
	ctx.queryService.generateBaseNoteFilteringQuery(query, me, { filterContext });
	ctx.queryService.generateMutedUserRenotesQueryForNotes(query, me, { renoteMutedUserIds: filterContext.renoteMutedUserIds });
	applyTimelineFilters(query, me, {
		selfRepliesOnly: !ps.withReplies,
		includeMyRenotes: ps.includeMyRenotes,
		includeRenotedMyNotes: ps.includeRenotedMyNotes,
		includeLocalRenotes: ps.includeLocalRenotes,
		withRenotes: ps.withRenotes,
		withFiles: ps.withFiles,
	});

	return await query.limit(ps.limit).getMany();
}

export const notesTimelinesEndpoints = {
	'notes': defineEndpoint({ tags: ['notes'], res: s.arr(s.ref('Note')) }, p.paged({
		local: p.bool({ default: false }),
		reply: p.bool(),
		renote: p.bool(),
		withFiles: p.bool(),
		poll: p.bool(),
	}, []), async (ps, me, ctx, ext) => {
		const query = createTimelineQuery(ctx, ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere('note.visibility = \'public\'')
			.andWhere('note.localOnly = FALSE');

		if (ps.local) query.andWhere('note.userHost IS NULL');
		if (me == null) ctx.queryService.generateUgcVisibilityQueryForVisitor(query);
		if (ps.reply !== undefined) query.andWhere(ps.reply ? 'note.replyId IS NOT NULL' : 'note.replyId IS NULL');
		if (ps.renote !== undefined) query.andWhere(ps.renote ? 'note.renoteId IS NOT NULL' : 'note.renoteId IS NULL');
		if (ps.withFiles !== undefined) query.andWhere(ps.withFiles ? 'note.fileIds != \'{}\'' : 'note.fileIds = \'{}\'');
		if (ps.poll !== undefined) query.andWhere(ps.poll ? 'note.hasPoll = TRUE' : 'note.hasPoll = FALSE');

		const notes = await query.limit(ps.limit).getMany();
		const packed = await ctx.noteEntityService.packMany(notes, me);
		return await sanitizePackedNotesForViewer(packed, notes, me, ctx, ext.token);
	}),
	'notes/global-timeline': defineEndpoint({
		tags: ['notes'],
		res: s.arr(s.ref('Note')),
		errors: { gtlDisabled: { message: 'Global timeline has been disabled.', code: 'GTL_DISABLED', id: '0332fc13-6ab2-4427-ae80-a9fadffd1a6b', kind: 'permission', httpStatusCode: 403 } },
	}, p.paged({
		withFiles: p.bool({ default: false }),
		withRenotes: p.bool({ default: true }),
	}, []), async (ps, me, ctx, ext) => {
		if (!await ctx.roleService.getUserPolicy(me ? me.id : null, 'gtlAvailable')) {
			throw new ApiError(ext.errors.gtlDisabled);
		}

		const [mutedChannelIds, filterContext] = me
			? await Promise.all([
				ctx.channelMutingService.mutingChannelsCache.fetch(me.id).then(set => [...set]),
				fetchNoteFilterContext(ctx.cacheService, me.id),
			])
			: [[], undefined];
		const query = createTimelineQuery(ctx, ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere('note.visibility = \'public\'');

		ctx.queryService.generateBaseNoteFilteringQuery(query, me, { filterContext });
		if (me == null) ctx.queryService.generateUgcVisibilityQueryForVisitor(query);
		else ctx.queryService.generateMutedUserRenotesQueryForNotes(query, me, { renoteMutedUserIds: filterContext!.renoteMutedUserIds });
		applyTimelineFilters(query, me, { mutedChannelIds: me ? mutedChannelIds : undefined, withFiles: ps.withFiles, withRenotes: ps.withRenotes });

		const timeline = await query.limit(ps.limit).getMany();
		process.nextTick(() => {
			if (me) ctx.activeUsersChart.read(me);
		});
		return await ctx.noteEntityService.packMany(timeline, me);
	}),
	'notes/hybrid-timeline': defineEndpointWith({
		tags: ['notes'],
		requireCredential: true,
		kind: 'read:account',
		res: s.arr(s.ref('Note')),
		errors: {
			stlDisabled: { message: 'Hybrid timeline has been disabled.', code: 'STL_DISABLED', id: '620763f4-f621-4533-ab33-0577a1a3c342', kind: 'permission', httpStatusCode: 403 },
			bothWithRepliesAndWithFiles: err('BOTH_WITH_REPLIES_AND_WITH_FILES', 'Specifying both withReplies and withFiles is not supported', 'dfaa3eb7-8002-4cb7-bcc4-1095df46656f'),
		},
	}, p.paged({
		allowPartial: p.bool({ default: false }),
		includeMyRenotes: p.bool({ default: true }),
		includeRenotedMyNotes: p.bool({ default: true }),
		includeLocalRenotes: p.bool({ default: true }),
		withFiles: p.bool({ default: false }),
		withRenotes: p.bool({ default: true }),
		withReplies: p.bool({ default: false }),
		excludeDirectMessages: p.bool({ default: false }),
	}, []), (ctx, errors) => ({
		exec: async (ps, me) => {
			const { untilId, sinceId } = resolveCursorIds(ctx, ps);
			if (ps.withReplies && ps.withFiles) throw new ApiError(errors.bothWithRepliesAndWithFiles);

			if (!ctx.serverSettings.enableFanoutTimeline) {
				if (!await ctx.roleService.getUserPolicy(me.id, 'ltlAvailable')) throw new ApiError(errors.stlDisabled);
				const timeline = await queryHomeTimelineDb(ctx, { ...ps, untilId, sinceId }, me, true);
				process.nextTick(() => ctx.activeUsersChart.read(me));
				return await ctx.noteEntityService.packMany(timeline, me);
			}

			const [ltlAvailable, followings, followingChannels] = await Promise.all([
				ctx.roleService.getUserPolicy(me.id, 'ltlAvailable'),
				ctx.cacheService.userFollowingsCache.fetch(me.id),
				ctx.channelFollowingService.userFollowingChannelsCache.fetch(me.id),
			]);
			if (!ltlAvailable) throw new ApiError(errors.stlDisabled);

			const redisTimelines: FanoutTimelineName[] = ps.withFiles
				? [`homeTimelineWithFiles:${me.id}`, 'localTimelineWithFiles']
				: ps.withReplies
					? [`homeTimeline:${me.id}`, 'localTimeline', 'localTimelineWithReplies']
					: [`homeTimeline:${me.id}`, 'localTimeline', `localTimelineWithReplyTo:${me.id}`];

			const redisTimeline = await ctx.fanoutTimelineEndpointService.timeline({
				untilId,
				sinceId,
				limit: ps.limit,
				allowPartial: ps.allowPartial,
				me,
				redisTimelines,
				useDbFallback: ctx.serverSettings.enableFanoutTimelineDbFallback,
				alwaysIncludeMyNotes: true,
				excludePureRenotes: !ps.withRenotes,
				excludeDirectMessages: ps.excludeDirectMessages,
				noteFilter: homeTimelineNoteFilter(followings, followingChannels, me, true),
				dbFallback: (uId, sId, limit) => queryHomeTimelineDb(ctx, { ...ps, untilId: uId, sinceId: sId, limit, withRenotes: true }, me, true),
			});

			process.nextTick(() => ctx.activeUsersChart.read(me));
			return redisTimeline;
		},
	})),
	'notes/local-timeline': defineEndpointWith({
		tags: ['notes'],
		res: s.arr(s.ref('Note')),
		errors: {
			ltlDisabled: { message: 'Local timeline has been disabled.', code: 'LTL_DISABLED', id: '45a6eb02-7695-4393-b023-dd3be9aaaefd', kind: 'permission', httpStatusCode: 403 },
			bothWithRepliesAndWithFiles: err('BOTH_WITH_REPLIES_AND_WITH_FILES', 'Specifying both withReplies and withFiles is not supported', 'dd9c8400-1cb5-4eef-8a31-200c5f933793'),
		},
	}, p.paged({
		withFiles: p.bool({ default: false }),
		withRenotes: p.bool({ default: true }),
		withReplies: p.bool({ default: false }),
		allowPartial: p.bool({ default: false }),
	}, []), (ctx, errors) => {
		async function getFromDb(ps: { sinceId: string | null; untilId: string | null; limit: number; withFiles: boolean; withReplies: boolean }, me: MiLocalUser | null) {
			const [mutedChannelIds, filterContext] = me
				? await Promise.all([
					ctx.channelMutingService.mutingChannelsCache.fetch(me.id).then(set => [...set]),
					fetchNoteFilterContext(ctx.cacheService, me.id, { includeFollowings: true }),
				])
				: [[], undefined];

			const query = createTimelineQuery(ctx, ps.sinceId, ps.untilId)
				.andWhere('(note.visibility = \'public\') AND (note.userHost IS NULL)');

			ctx.queryService.generateVisibilityQuery(query, me, { followingUserIds: filterContext?.followingUserIds });
			ctx.queryService.generateBaseNoteFilteringQuery(query, me, { filterContext });
			if (me) ctx.queryService.generateMutedUserRenotesQueryForNotes(query, me, { renoteMutedUserIds: filterContext!.renoteMutedUserIds });
			applyTimelineFilters(query, me, {
				mutedChannelIds: me ? mutedChannelIds : undefined,
				withFiles: ps.withFiles,
				selfRepliesOnly: !ps.withReplies,
			});
			return await query.limit(ps.limit).getMany();
		}

		return {
			exec: async (ps, me) => {
				const { untilId, sinceId } = resolveCursorIds(ctx, ps);
				if (!await ctx.roleService.getUserPolicy(me ? me.id : null, 'ltlAvailable')) throw new ApiError(errors.ltlDisabled);
				if (ps.withReplies && ps.withFiles) throw new ApiError(errors.bothWithRepliesAndWithFiles);

				if (!ctx.serverSettings.enableFanoutTimeline) {
					const timeline = await getFromDb({ untilId, sinceId, limit: ps.limit, withFiles: ps.withFiles, withReplies: ps.withReplies }, me);
					process.nextTick(() => {
						if (me) ctx.activeUsersChart.read(me);
					});
					return await ctx.noteEntityService.packMany(timeline, me);
				}

				const timeline = await ctx.fanoutTimelineEndpointService.timeline({
					untilId,
					sinceId,
					limit: ps.limit,
					allowPartial: ps.allowPartial,
					me,
					useDbFallback: ctx.serverSettings.enableFanoutTimelineDbFallback,
					redisTimelines: ps.withFiles
						? ['localTimelineWithFiles']
						: ps.withReplies
							? ['localTimeline', 'localTimelineWithReplies']
							: me
								? ['localTimeline', `localTimelineWithReplyTo:${me.id}`]
								: ['localTimeline'],
					alwaysIncludeMyNotes: true,
					excludePureRenotes: !ps.withRenotes,
					noteFilter: (note) => note.visibility === 'public',
					dbFallback: (uId, sId, limit) => getFromDb({ untilId: uId, sinceId: sId, limit, withFiles: ps.withFiles, withReplies: ps.withReplies }, me),
				});

				process.nextTick(() => {
					if (me) ctx.activeUsersChart.read(me);
				});
				return timeline;
			},
		};
	}),
	'notes/timeline': defineEndpointWith({
		tags: ['notes'],
		requireCredential: true,
		kind: 'read:account',
		res: s.arr(s.ref('Note')),
	}, p.paged({
		allowPartial: p.bool({ default: false }),
		includeMyRenotes: p.bool({ default: true }),
		includeRenotedMyNotes: p.bool({ default: true }),
		includeLocalRenotes: p.bool({ default: true }),
		withFiles: p.bool({ default: false }),
		withRenotes: p.bool({ default: true }),
		excludeDirectMessages: p.bool({ default: false }),
	}, []), (ctx) => ({
		exec: async (ps, me) => {
			const { untilId, sinceId } = resolveCursorIds(ctx, ps);

			if (!ctx.serverSettings.enableFanoutTimeline) {
				const timeline = await queryHomeTimelineDb(ctx, { ...ps, untilId, sinceId }, me, false);
				process.nextTick(() => ctx.activeUsersChart.read(me));
				return await ctx.noteEntityService.packMany(timeline, me);
			}

			const [followings, followingChannels] = await Promise.all([
				ctx.cacheService.userFollowingsCache.fetch(me.id),
				ctx.channelFollowingService.userFollowingChannelsCache.fetch(me.id),
			]);
			const timeline = ctx.fanoutTimelineEndpointService.timeline({
				untilId,
				sinceId,
				limit: ps.limit,
				allowPartial: ps.allowPartial,
				me,
				useDbFallback: ctx.serverSettings.enableFanoutTimelineDbFallback,
				redisTimelines: ps.withFiles ? [`homeTimelineWithFiles:${me.id}`] : [`homeTimeline:${me.id}`],
				alwaysIncludeMyNotes: true,
				excludePureRenotes: !ps.withRenotes,
				excludeDirectMessages: ps.excludeDirectMessages,
				noteFilter: homeTimelineNoteFilter(followings, followingChannels, me, false),
				dbFallback: (uId, sId, limit) => queryHomeTimelineDb(ctx, { ...ps, untilId: uId, sinceId: sId, limit }, me, false),
			});

			process.nextTick(() => ctx.activeUsersChart.read(me));
			return timeline;
		},
	})),
	'notes/user-list-timeline': defineEndpointWith({
		tags: ['notes', 'lists'],
		requireCredential: true,
		kind: 'read:account',
		res: s.arr(s.ref('Note')),
		errors: { noSuchList: err('NO_SUCH_LIST', 'No such list.', '8fb1fbd5-e476-4c37-9fb0-43d55b63a2ff') },
	}, p.paged({
		listId: p.id(),
		allowPartial: p.bool({ default: false }),
		includeMyRenotes: p.bool({ default: true }),
		includeRenotedMyNotes: p.bool({ default: true }),
		includeLocalRenotes: p.bool({ default: true }),
		withRenotes: p.bool({ default: true }),
		withFiles: p.bool({ default: false, description: 'Only show notes that have attached files.' }),
		excludeDirectMessages: p.bool({ default: false }),
	}, ['listId']), (ctx, errors) => {
		async function getFromDb(list: MiUserList, ps: HomeTimelineDbParams, me: MiLocalUser) {
			const [mutedChannelIds, filterContext] = await Promise.all([
				ctx.channelMutingService.mutingChannelsCache.fetch(me.id).then(set => [...set]),
				fetchNoteFilterContext(ctx.cacheService, me.id, { includeFollowings: true }),
			]);

			const query = createTimelineQuery(ctx, ps.sinceId, ps.untilId)
				.innerJoin(ctx.userListMembershipsRepository.metadata.targetName, 'userListMemberships', 'userListMemberships.userId = note.userId')
				.andWhere('userListMemberships.userListId = :userListId', { userListId: list.id })
				.andWhere('note.channelId IS NULL')
				.andWhere('(note.replyId IS NULL OR (note.replyId IS NOT NULL AND note.replyUserId = note.userId) OR (note.replyId IS NOT NULL AND note.replyUserId = :meId) OR (note.replyId IS NOT NULL AND userListMemberships.withReplies = true))', { meId: me.id });

			ctx.queryService.generateVisibilityQuery(query, me, { followingUserIds: filterContext.followingUserIds });
			if (ps.excludeDirectMessages) excludeDirectMessages(query);
			ctx.queryService.generateBaseNoteFilteringQuery(query, me, { filterContext });
			ctx.queryService.generateMutedUserRenotesQueryForNotes(query, me, { renoteMutedUserIds: filterContext.renoteMutedUserIds });
			applyTimelineFilters(query, me, {
				mutedChannelIds,
				includeMyRenotes: ps.includeMyRenotes,
				includeRenotedMyNotes: ps.includeRenotedMyNotes,
				includeLocalRenotes: ps.includeLocalRenotes,
				withRenotes: ps.withRenotes,
				withFiles: ps.withFiles,
			});

			return await query.limit(ps.limit).getMany();
		}

		return {
			exec: async (ps, me) => {
				const { untilId, sinceId } = resolveCursorIds(ctx, ps);
				const list = await ctx.userListsRepository.findOneBy({ id: ps.listId, userId: me.id });
				if (list == null) throw new ApiError(errors.noSuchList);

				if (!ctx.serverSettings.enableFanoutTimeline) {
					const timeline = await getFromDb(list, { ...ps, untilId, sinceId }, me);
					ctx.activeUsersChart.read(me);
					return await ctx.noteEntityService.packMany(timeline, me);
				}

				const timeline = await ctx.fanoutTimelineEndpointService.timeline({
					untilId,
					sinceId,
					limit: ps.limit,
					allowPartial: ps.allowPartial,
					me,
					useDbFallback: ctx.serverSettings.enableFanoutTimelineDbFallback,
					redisTimelines: ps.withFiles ? [`userListTimelineWithFiles:${list.id}`] : [`userListTimeline:${list.id}`],
					alwaysIncludeMyNotes: true,
					excludePureRenotes: !ps.withRenotes,
					excludeDirectMessages: ps.excludeDirectMessages,
					dbFallback: (uId, sId, limit) => getFromDb(list, { ...ps, untilId: uId, sinceId: sId, limit }, me),
				});

				ctx.activeUsersChart.read(me);
				return timeline;
			},
		};
	}),
};
