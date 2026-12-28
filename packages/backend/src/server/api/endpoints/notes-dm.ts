/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Brackets } from 'typeorm';
import { err, p, s } from '@/misc/schema-dsl.js';
import { sqlLikeEscape } from '@/misc/sql-like-escape.js';
import { defineEndpointWith } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import type { BackendContext } from '@/server/api/endpoint-context.js';
import type { NotesRepository } from '@/models/_.js';
import type { MiUser } from '@/models/User.js';

const CANONICAL_PARTICIPANTS_SQL = 'ARRAY(SELECT DISTINCT pid::text FROM unnest(array_append("note"."visibleUserIds", "note"."userId")) AS pid ORDER BY pid::text)';

function applyNoteJoins(query: ReturnType<NotesRepository['createQueryBuilder']>, selectAll: boolean) {
	if (selectAll) {
		return query
			.innerJoinAndSelect('note.user', 'user')
			.leftJoinAndSelect('note.reply', 'reply')
			.leftJoinAndSelect('note.renote', 'renote')
			.leftJoinAndSelect('reply.user', 'replyUser')
			.leftJoinAndSelect('renote.user', 'renoteUser');
	}
	return query
		.innerJoin('note.user', 'user')
		.leftJoin('note.reply', 'reply')
		.leftJoin('note.renote', 'renote')
		.leftJoin('reply.user', 'replyUser')
		.leftJoin('renote.user', 'renoteUser');
}

function applyDirectMessageFilter(query: ReturnType<NotesRepository['createQueryBuilder']>, me: Pick<MiUser, 'id'>) {
	return query
		.andWhere('note.visibility = \'specified\'')
		.andWhere('note.channelId IS NULL')
		.andWhere(new Brackets(qb => {
			qb
				.where('note.userId = :meId')
				.orWhere(':meIdAsList <@ note.visibleUserIds');
		}))
		.andWhere('cardinality(array_remove(note.visibleUserIds, note.userId)) >= 1')
		.setParameter('meId', me.id)
		.setParameter('meIdAsList', [me.id]);
}

export async function fetchDirectMessageHistory(ctx: BackendContext, me: MiUser, limit: number) {
	const latestQuery = ctx.notesRepository.createQueryBuilder('note');
	applyNoteJoins(latestQuery, false);
	applyDirectMessageFilter(latestQuery, me);

	ctx.queryService.generateVisibilityQuery(latestQuery, me);
	ctx.queryService.generateBaseNoteFilteringQuery(latestQuery, me);
	ctx.queryService.generateMutedNoteThreadQuery(latestQuery, me);

	const latestRows = await latestQuery
		.select('MAX(note.id)', 'latestId')
		.groupBy(CANONICAL_PARTICIPANTS_SQL)
		.orderBy('MAX(note.id)', 'DESC')
		.limit(limit)
		.getRawMany<{ latestId: string }>();

	const latestIds = latestRows.map(row => row.latestId).filter(Boolean);
	if (latestIds.length === 0) return [];

	const notesQuery = ctx.notesRepository.createQueryBuilder('note')
		.where('note.id IN (:...latestIds)', { latestIds })
		.orderBy('note.id', 'DESC');
	applyNoteJoins(notesQuery, true);

	const notes = await notesQuery.getMany();
	return await ctx.noteEntityService.packMany(notes, me);
}

export const notesDmEndpoints = {
	'notes/direct-messages': defineEndpointWith({
		tags: ['notes'],
		requireCredential: true,
		kind: 'read:account',
		res: s.arr(s.ref('Note')),
		errors: { noSuchUser: err('NO_SUCH_USER', 'No such user.', 'd2413be9-e44d-4da4-88d9-f4632047caf2') },
	}, p.paged({
		userId: p.id(),
		participantIds: p.arr(p.id(), { uniqueItems: true, minItems: 1, maxItems: 50 }),
		history: p.bool({ default: false }),
		receivedOnly: p.bool({ default: false }),
		query: p.str({ minLength: 1, maxLength: 256 }),
	}, [], 20), (ctx, errors) => {
		async function fetchConversation(ps: {
			userId?: string;
			query?: string;
			limit: number;
			sinceId?: string;
			untilId?: string;
			sinceDate?: number;
			untilDate?: number;
		}, me: MiUser) {
			const other = await ctx.getterService.getUser(ps.userId!).catch(err => {
				if (err.id === '15348ddd-432d-49c2-8a5a-8069753becff') throw new ApiError(errors.noSuchUser);
				throw err;
			});

			const query = ctx.queryService.makePaginationQuery(
				ctx.notesRepository.createQueryBuilder('note'),
				ps.sinceId,
				ps.untilId,
				ps.sinceDate,
				ps.untilDate,
			);
			applyNoteJoins(query, true);

			query
				.andWhere('note.visibility = \'specified\'')
				.andWhere('note.channelId IS NULL')
				.andWhere('note.visibleUserIds <@ :pairIds', { pairIds: [me.id, other.id] })
				.andWhere(new Brackets(qb => {
					qb
						.where(new Brackets(outQb => {
							outQb
								.where('note.userId = :meId', { meId: me.id })
								.andWhere(':otherIdAsList <@ note.visibleUserIds', { otherIdAsList: [other.id] });
						}))
						.orWhere(new Brackets(inQb => {
							inQb
								.where('note.userId = :otherId', { otherId: other.id })
								.andWhere(':meIdAsList <@ note.visibleUserIds', { meIdAsList: [me.id] });
						}));
				}));

			ctx.queryService.generateVisibilityQuery(query, me);
			ctx.queryService.generateBaseNoteFilteringQuery(query, me, { excludeUserFromMute: other.id });
			ctx.queryService.generateMutedNoteThreadQuery(query, me);

			const searchTerm = ps.query?.trim();
			if (searchTerm) {
				query.andWhere('note.text ILIKE :searchQuery', { searchQuery: `%${sqlLikeEscape(searchTerm)}%` });
			}

			const notes = await query.limit(ps.limit).getMany();
			await ctx.chatService?.readDirectMessage(me.id, `fed:${other.id}`);
			return await ctx.noteEntityService.packMany(notes, me);
		}

		async function fetchParticipantsConversation(ps: {
			participantIds?: readonly string[];
			query?: string;
			limit: number;
			sinceId?: string;
			untilId?: string;
			sinceDate?: number;
			untilDate?: number;
		}, me: MiUser) {
			const canonicalIds = [...new Set([me.id, ...(ps.participantIds ?? [])])].sort();
			if (canonicalIds.length < 2) {
				return [];
			}

			const query = ctx.queryService.makePaginationQuery(
				ctx.notesRepository.createQueryBuilder('note'),
				ps.sinceId,
				ps.untilId,
				ps.sinceDate,
				ps.untilDate,
			);
			applyNoteJoins(query, true);

			query
				.andWhere('note.visibility = \'specified\'')
				.andWhere('note.channelId IS NULL')
				.andWhere(new Brackets(qb => {
					qb
						.where('note.userId = :meId', { meId: me.id })
						.orWhere(':meIdAsList <@ note.visibleUserIds', { meIdAsList: [me.id] });
				}))
				.andWhere(`${CANONICAL_PARTICIPANTS_SQL} = :canonicalIds`, { canonicalIds });

			ctx.queryService.generateVisibilityQuery(query, me);
			ctx.queryService.generateBaseNoteFilteringQuery(query, me);
			ctx.queryService.generateMutedNoteThreadQuery(query, me);

			const searchTerm = ps.query?.trim();
			if (searchTerm) {
				query.andWhere('note.text ILIKE :searchQuery', { searchQuery: `%${sqlLikeEscape(searchTerm)}%` });
			}

			const notes = await query.limit(ps.limit).getMany();
			const otherIds = canonicalIds.filter(id => id !== me.id);
			const conversationKey = otherIds.length === 1 ? `fed:${otherIds[0]}` : `fedGroup:${canonicalIds.join(',')}`;
			await ctx.chatService?.readDirectMessage(me.id, conversationKey);
			return await ctx.noteEntityService.packMany(notes, me);
		}

		async function fetchDirectMessageNotes(ps: {
			receivedOnly: boolean;
			query?: string;
			limit: number;
			sinceId?: string;
			untilId?: string;
			sinceDate?: number;
			untilDate?: number;
		}, me: MiUser) {
			const query = ctx.queryService.makePaginationQuery(
				ctx.notesRepository.createQueryBuilder('note'),
				ps.sinceId,
				ps.untilId,
				ps.sinceDate,
				ps.untilDate,
			);
			applyNoteJoins(query, true);
			applyDirectMessageFilter(query, me);
			if (ps.receivedOnly) query.andWhere('note.userId != :meId');

			ctx.queryService.generateVisibilityQuery(query, me);
			ctx.queryService.generateBaseNoteFilteringQuery(query, me);
			ctx.queryService.generateMutedNoteThreadQuery(query, me);

			const searchTerm = ps.query?.trim();
			if (searchTerm) {
				query.andWhere('note.text ILIKE :searchQuery', { searchQuery: `%${sqlLikeEscape(searchTerm)}%` });
			}

			const notes = await query.limit(ps.limit).getMany();
			return await ctx.noteEntityService.packMany(notes, me);
		}

		return {
			exec: async (ps, me) => {
				if (ps.participantIds != null) {
					return await fetchParticipantsConversation(ps, me);
				}
				if (ps.userId != null) {
					return await fetchConversation(ps, me);
				}
				if (ps.history) {
					return await fetchDirectMessageHistory(ctx, me, ps.limit);
				}
				return await fetchDirectMessageNotes(ps, me);
			},
		};
	}),
};
