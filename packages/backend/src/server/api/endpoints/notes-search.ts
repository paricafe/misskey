/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { URLSearchParams } from 'node:url';
import { Brackets } from 'typeorm';
import { fetchNoteFilterContext } from '@/core/note-filter-context.js';
import { canTokenReadDirectMessages, excludeDirectMessages } from '@/misc/is-direct-message-note.js';
import { isUserRelated } from '@/misc/is-user-related.js';
import { shouldHideNoteByTime } from '@/misc/should-hide-note-by-time.js';
import { normalizeTag } from '@/misc/normalize-tag.js';
import { safeForSql } from '@/misc/safe-for-sql.js';
import { err, p, s } from '@/misc/schema-dsl.js';
import { defineEndpoint, defineEndpointWith } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import { sanitizePackedNotesForViewer } from '@/server/api/note-detail.js';

export const notesSearchEndpoints = {
	'notes/featured': defineEndpointWith({
		tags: ['notes'],
		requireCredential: false,
		allowGet: true,
		res: s.arr(s.ref('Note')),
	}, p.obj({
		limit: p.int({ minimum: 1, maximum: 100, default: 10 }),
		untilId: p.id(),
		channelId: p.idN(),
	}, []), (ctx) => {
		let globalNotesRankingCache: string[] = [];
		let globalNotesRankingCacheLastFetchedAt = 0;
		return {
			exec: async (ps, me, ext) => {
				let noteIds: string[];
				if (ps.channelId) {
					noteIds = await ctx.featuredService.getInChannelNotesRanking(ps.channelId, 50);
				} else {
					if (globalNotesRankingCacheLastFetchedAt !== 0 && (Date.now() - globalNotesRankingCacheLastFetchedAt < 1000 * 60 * 30)) {
						noteIds = globalNotesRankingCache;
					} else {
						noteIds = await ctx.featuredService.getGlobalNotesRanking(100);
						globalNotesRankingCache = noteIds;
						globalNotesRankingCacheLastFetchedAt = Date.now();
					}
				}

				noteIds.sort((a, b) => a > b ? -1 : 1);
				if (ps.untilId) {
					noteIds = noteIds.filter(id => id < ps.untilId!);
				}
				if (noteIds.length === 0) {
					return [];
				}

				const [
					userIdsWhoMeMuting,
					userIdsWhoBlockingMe,
				] = me ? await Promise.all([
					ctx.cacheService.userMutingsCache.fetch(me.id),
					ctx.cacheService.userBlockedCache.fetch(me.id),
				]) : [new Set<string>(), new Set<string>()];

				const query = ctx.notesRepository.createQueryBuilder('note')
					.where('note.id IN (:...noteIds)', { noteIds: noteIds })
					.innerJoinAndSelect('note.user', 'user')
					.leftJoinAndSelect('note.reply', 'reply')
					.leftJoinAndSelect('note.renote', 'renote')
					.leftJoinAndSelect('reply.user', 'replyUser')
					.leftJoinAndSelect('renote.user', 'renoteUser')
					.leftJoinAndSelect('note.channel', 'channel');

				if (ps.channelId) {
					query
						.andWhere('note.channelId = :channelId', { channelId: ps.channelId })
						.andWhere('note.visibility IN (\'public\', \'home\')');
				} else {
					query
						.andWhere('note.visibility = \'public\'')
						.andWhere('note.channelId IS NULL');
				}

				ctx.queryService.generateBlockedHostQueryForNote(query);
				ctx.queryService.generateSuspendedUserQueryForNote(query);
				if (me == null) ctx.queryService.generateUgcVisibilityQueryForVisitor(query);

				const notes = (await query.getMany()).filter(note => {
					const createdIso = ctx.idService?.parse ? ctx.idService.parse(note.id).date.toISOString() : null;
					if (createdIso != null && me?.id !== note.userId) {
						if (shouldHideNoteByTime(note.user?.makeNotesHiddenBefore, createdIso)) return false;
						if (!ps.channelId && shouldHideNoteByTime(note.user?.makeNotesFollowersOnlyBefore, createdIso)) return false;
					}
					if (me && isUserRelated(note, userIdsWhoBlockingMe)) return false;
					if (me && isUserRelated(note, userIdsWhoMeMuting)) return false;

					return true;
				});

				notes.sort((a, b) => a.id > b.id ? -1 : 1);

				const sliced = notes.slice(0, ps.limit);
				const packed = await ctx.noteEntityService.packMany(sliced, me);
				return await sanitizePackedNotesForViewer(packed, sliced, me, ctx, ext.token);
			},
		};
	}),
	'notes/mentions': defineEndpoint({
		tags: ['notes'],
		requireCredential: true,
		kind: 'read:account',
		res: s.arr(s.ref('Note')),
	}, p.paged({
		following: p.bool({ default: false }),
		visibility: p.str(),
		excludeDirectMessages: p.bool({ default: false }),
	}, []), async (ps, me, ctx) => {
		const followingQuery = ctx.followingsRepository.createQueryBuilder('following')
			.select('following.followeeId')
			.where('following.followerId = :followerId', { followerId: me.id });

		const query = ctx.queryService.makePaginationQuery(ctx.notesRepository.createQueryBuilder('note'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere(new Brackets(qb => {
				qb
					.where(':meIdAsList <@ note.mentions')
					.orWhere(':meIdAsList <@ note.visibleUserIds');
			}))
			.orderBy('CONCAT(note.id)', (ps.sinceDate || ps.sinceId) ? 'ASC' : 'DESC')
			.innerJoinAndSelect('note.user', 'user')
			.leftJoinAndSelect('note.reply', 'reply')
			.leftJoinAndSelect('note.renote', 'renote')
			.leftJoinAndSelect('reply.user', 'replyUser')
			.leftJoinAndSelect('renote.user', 'renoteUser');

		ctx.queryService.generateVisibilityQuery(query, me);
		if (ps.excludeDirectMessages) excludeDirectMessages(query);
		ctx.queryService.generateBaseNoteFilteringQuery(query, me);
		ctx.queryService.generateMutedNoteThreadQuery(query, me);

		if (ps.visibility) {
			query.andWhere('note.visibility = :visibility', { visibility: ps.visibility });
		}

		if (ps.following) {
			query.andWhere(`((note.userId IN (${ followingQuery.getQuery() })) OR (note.userId = :meId))`, { meId: me.id });
			query.setParameters(followingQuery.getParameters());
		}

		const mentions = await query.limit(ps.limit).getMany();

		return await ctx.noteEntityService.packMany(mentions, me);
	}),
	'notes/search-by-tag': defineEndpoint({ tags: ['notes', 'hashtags'], res: s.arr(s.ref('Note')) }, {
		allOf: [
			{
				anyOf: [
					p.obj({ tag: p.str({ minLength: 1, maxLength: 128 }) }, ['tag']),
					p.obj({
						query: p.arr(p.arr(p.str({ minLength: 1, maxLength: 128 }), { minItems: 1 }), {
							description: 'The outer arrays are chained with OR, the inner arrays are chained with AND.',
							minItems: 1,
						}),
					}, ['query']),
				],
			},
			p.paged({
				localHostOnly: p.bool({ default: false }),
				publicOnly: p.bool({ default: false }),
				reply: p.boolN({ default: null }),
				renote: p.boolN({ default: null }),
				withFiles: p.bool({ default: false, description: 'Only show notes that have attached files.' }),
				poll: p.boolN({ default: null }),
				excludeDirectMessages: p.bool({ default: false }),
			}),
		],
	}, async (ps, me, ctx, ext) => {
		const query = ctx.queryService.makePaginationQuery(ctx.notesRepository.createQueryBuilder('note'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.innerJoinAndSelect('note.user', 'user')
			.leftJoinAndSelect('note.reply', 'reply')
			.leftJoinAndSelect('note.renote', 'renote')
			.leftJoinAndSelect('reply.user', 'replyUser')
			.leftJoinAndSelect('renote.user', 'renoteUser');

		const filterContext = me && ctx.cacheService?.userMutingsCache
			? await fetchNoteFilterContext(ctx.cacheService, me.id, { includeFollowings: true, includeRenoteMutings: false })
			: undefined;

		ctx.queryService.generateVisibilityQuery(query, me, { followingUserIds: filterContext?.followingUserIds });
		if (ps.excludeDirectMessages || !canTokenReadDirectMessages(ext.token)) excludeDirectMessages(query);
		if (me == null) ctx.queryService.generateUgcVisibilityQueryForVisitor(query);
		ctx.queryService.generateBaseNoteFilteringQuery(query, me, { filterContext });

		try {
			if ('tag' in ps) {
				if (!safeForSql(normalizeTag(ps.tag))) throw new Error('Injection');
				query.andWhere(':tag <@ note.tags', { tag: [normalizeTag(ps.tag)] });
			} else {
				query.andWhere(new Brackets(qb => {
					for (const [groupIndex, tags] of ps.query.entries()) {
						qb.orWhere(new Brackets(qb => {
							for (const [tagIndex, tag] of tags.entries()) {
								if (!safeForSql(normalizeTag(tag))) throw new Error('Injection');
								const parameter = `tag_${groupIndex}_${tagIndex}`;
								qb.andWhere(`:${parameter} <@ note.tags`, { [parameter]: [normalizeTag(tag)] });
							}
						}));
					}
				}));
			}
		} catch (e) {
			if (e === 'Injection') return [];
			throw e;
		}

		if (ps.reply != null) {
			if (ps.reply) {
				query.andWhere('note.replyId IS NOT NULL');
			} else {
				query.andWhere('note.replyId IS NULL');
			}
		}

		if (ps.renote != null) {
			if (ps.renote) {
				query.andWhere('note.renoteId IS NOT NULL');
			} else {
				query.andWhere('note.renoteId IS NULL');
			}
		}

		if (ps.withFiles) {
			query.andWhere('note.fileIds != \'{}\'');
		}

		if (ps.poll != null) {
			if (ps.poll) {
				query.andWhere('note.hasPoll = TRUE');
			} else {
				query.andWhere('note.hasPoll = FALSE');
			}
		}

		if (ps.localHostOnly) {
			query.andWhere('note.userHost IS NULL');
		}

		if (ps.publicOnly) {
			query.andWhere('note.visibility = \'public\'');
			query.andWhere('note.channelId IS NULL');
		}

		const notes = await query.limit(ps.limit).getMany();

		return await ctx.noteEntityService.packMany(notes, me);
	}),
	'notes/search': defineEndpoint({
		tags: ['notes'],
		requireCredential: false,
		res: s.arr(s.ref('Note')),
		errors: {
			unavailable: err('UNAVAILABLE', 'Search of notes unavailable.', '0b44998d-77aa-4427-80d0-d2c9b8523011'),
			noSuchNote: err('QUERY_IS_EMPTY', 'Query is empty.', 'd0410b51-f409-4667-8118-cfe999e453c3'),
		},
	}, p.paged({
		query: p.str(),
		rangeStartAt: p.intN(),
		rangeEndAt: p.intN(),
		offset: p.int({ default: 0 }),
		host: p.str({ description: 'The local host is represented with `.`.' }),
		userId: p.idN({ default: null }),
		channelId: p.idN({ default: null }),
		excludeDirectMessages: p.bool({ default: false }),
	}, ['query']), async (ps, me, ctx, ext) => {
		const untilId = ps.untilId ?? (ps.untilDate ? ctx.idService.gen(ps.untilDate!) : undefined);
		const sinceId = ps.sinceId ?? (ps.sinceDate ? ctx.idService.gen(ps.sinceDate!) : undefined);

		const policies = await ctx.roleService.getUserPolicies(me ? me.id : null);
		if (!policies.canSearchNotes) {
			throw new ApiError(ext.errors.unavailable);
		}

		const notes = await ctx.searchService.searchNote(ps.query, me, {
			userId: ps.userId,
			channelId: ps.channelId,
			host: ps.host,
			rangeStartAt: ps.rangeStartAt,
			rangeEndAt: ps.rangeEndAt,
			excludeDirectMessages: ps.excludeDirectMessages || !canTokenReadDirectMessages(ext.token),
		}, {
			untilId: untilId,
			sinceId: sinceId,
			limit: ps.limit,
		});

		return await ctx.noteEntityService.packMany(notes, me);
	}),
	'notes/translate': defineEndpoint({
		tags: ['notes'],
		requireCredential: true,
		kind: 'read:account',
		res: s.objO({ sourceLang: { type: 'string' }, text: { type: 'string' } }),
		errors: {
			unavailable: err('UNAVAILABLE', 'Translate of notes unavailable.', '50a70314-2d8a-431b-b433-efa5cc56444c'),
			noSuchNote: err('NO_SUCH_NOTE', 'No such note.', 'bea9b03f-36e0-49c5-a4db-627a029f8971'),
			cannotTranslateInvisibleNote: err('CANNOT_TRANSLATE_INVISIBLE_NOTE', 'Cannot translate invisible note.', 'ea29f2ca-c368-43b3-aaf1-5ac3e74bbe5d'),
		},
	}, p.obj({ noteId: p.id(), targetLang: p.str() }, ['noteId', 'targetLang']), async (ps, me, ctx, ext) => {
		const policies = await ctx.roleService.getUserPolicies(me.id);
		if (!policies.canUseTranslator) {
			throw new ApiError(ext.errors.unavailable);
		}

		const note = await ctx.getterService.getNote(ps.noteId).catch(err => {
			if (err.id === '9725d0ce-ba28-4dde-95a7-2cbb2c15de24') throw new ApiError(ext.errors.noSuchNote);
			throw err;
		});

		if (!(await ctx.noteEntityService.isVisibleForMe(note, me.id))) {
			throw new ApiError(ext.errors.cannotTranslateInvisibleNote);
		}

		const packedNote = await ctx.noteEntityService.pack(note, me);
		if (packedNote.isHidden) {
			throw new ApiError(ext.errors.cannotTranslateInvisibleNote);
		}

		let text = note.text ?? '';
		if (note.cw != null) {
			text = `${note.cw}\n-----\n${text}`;
		}

		if (text.trim() === '') {
			return;
		}

		if (ctx.serverSettings.deeplAuthKey == null) {
			throw new ApiError(ext.errors.unavailable);
		}

		let targetLang = ps.targetLang;
		if (/^zh-(hant|tw|hk|mo)\b/i.test(targetLang)) {
			targetLang = 'ZH-HANT';
		} else if (targetLang.includes('-')) {
			targetLang = targetLang.split('-')[0];
		}

		const params = new URLSearchParams();
		params.append('text', text);
		params.append('target_lang', targetLang);

		const endpoint = ctx.serverSettings.deeplIsPro ? 'https://api.deepl.com/v2/translate' : 'https://api-free.deepl.com/v2/translate';

		const res = await ctx.httpRequestService.send(endpoint, {
			method: 'POST',
			headers: {
				'Authorization': `DeepL-Auth-Key ${ctx.serverSettings.deeplAuthKey}`,
				'Content-Type': 'application/x-www-form-urlencoded',
				Accept: 'application/json, */*',
			},
			body: params.toString(),
		});

		const json = (await res.json()) as {
			translations: {
				detected_source_language: string;
				text: string;
			}[];
		};

		return {
			sourceLang: json.translations[0].detected_source_language,
			text: json.translations[0].text,
		};
	}),
};
