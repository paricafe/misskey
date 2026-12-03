/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Brackets } from 'typeorm';
import { Inject, Injectable } from '@nestjs/common';
import type { NotesRepository } from '@/models/_.js';
import type { MiUser } from '@/models/User.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { QueryService } from '@/core/QueryService.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { GetterService } from '@/server/api/GetterService.js';
import { ApiError } from '@/server/api/error.js';
import { sqlLikeEscape } from '@/misc/sql-like-escape.js';
import { ChatService } from '@/core/ChatService.js';
import { DI } from '@/di-symbols.js';

export const meta = {
	tags: ['notes'],

	requireCredential: true,
	kind: 'read:account',

	res: {
		type: 'array',
		optional: false, nullable: false,
		items: {
			type: 'object',
			optional: false, nullable: false,
			ref: 'Note',
		},
	},

	errors: {
		noSuchUser: {
			message: 'No such user.',
			code: 'NO_SUCH_USER',
			id: 'd2413be9-e44d-4da4-88d9-f4632047caf2',
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		userId: { type: 'string', format: 'misskey:id' },
		history: { type: 'boolean', default: false },
		query: { type: 'string', minLength: 1, maxLength: 256 },
		limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
		sinceId: { type: 'string', format: 'misskey:id' },
		untilId: { type: 'string', format: 'misskey:id' },
		sinceDate: { type: 'integer' },
		untilDate: { type: 'integer' },
	},
	required: [],
} as const;

const REMOTE_PAIR_PEER_SQL = 'CASE WHEN note.userId = :meId THEN (array_remove(note.visibleUserIds, :meId))[1] ELSE note.userId END';

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		@Inject(DI.notesRepository)
		private notesRepository: NotesRepository,

		private noteEntityService: NoteEntityService,
		private queryService: QueryService,
		private getterService: GetterService,
		private chatService: ChatService,
	) {
		super(meta, paramDef, async (ps, me) => {
			if (ps.userId != null) {
				return await this.fetchConversation(ps, me);
			}
			if (ps.history) {
				return await this.fetchHistory(ps.limit, me);
			}
			return await this.fetchFederatedNotes(ps, me);
		});
	}

	private applyNoteJoins(query: ReturnType<NotesRepository['createQueryBuilder']>, selectAll: boolean) {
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

	private applyRemoteDirectFilter(query: ReturnType<NotesRepository['createQueryBuilder']>, me: Pick<MiUser, 'id'>) {
		return query
			.andWhere("note.visibility = 'specified'")
			.andWhere(new Brackets(qb => {
				qb
					.where(new Brackets(outQb => {
						outQb
							.where('note.userId = :meId')
							.andWhere('cardinality(array_remove(note.visibleUserIds, :meId)) = 1')
							.andWhere('EXISTS (SELECT 1 FROM "user" "peer" WHERE "peer"."id" = (array_remove(note.visibleUserIds, :meId))[1] AND "peer"."host" IS NOT NULL AND "peer"."isSuspended" = FALSE)');
					}))
					.orWhere(new Brackets(inQb => {
						inQb
							.where(':meIdAsList <@ note.visibleUserIds')
							.andWhere('note.userHost IS NOT NULL')
							.andWhere('cardinality(array_remove(array_remove(note.visibleUserIds, :meId), note.userId)) = 0');
					}));
			}))
			.setParameter('meId', me.id)
			.setParameter('meIdAsList', [me.id]);
	}

	private async fetchConversation(ps: {
		userId?: string;
		query?: string;
		limit: number;
		sinceId?: string;
		untilId?: string;
		sinceDate?: number;
		untilDate?: number;
	}, me: MiUser) {
		const other = await this.getterService.getUser(ps.userId!).catch(err => {
			if (err.id === '15348ddd-432d-49c2-8a5a-8069753becff') throw new ApiError(meta.errors.noSuchUser);
			throw err;
		});

		const query = this.queryService.makePaginationQuery(
			this.notesRepository.createQueryBuilder('note'),
			ps.sinceId,
			ps.untilId,
			ps.sinceDate,
			ps.untilDate,
		);
		this.applyNoteJoins(query, true);

		query
			.andWhere("note.visibility = 'specified'")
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

		this.queryService.generateVisibilityQuery(query, me);
		this.queryService.generateBaseNoteFilteringQuery(query, me, { excludeUserFromMute: other.id });
		this.queryService.generateMutedNoteThreadQuery(query, me);

		const searchTerm = ps.query?.trim();
		if (searchTerm) {
			query.andWhere('note.text ILIKE :searchQuery', { searchQuery: `%${sqlLikeEscape(searchTerm)}%` });
		}

		const notes = await query.limit(ps.limit).getMany();
		if (other.host != null) {
			await this.chatService?.readFederatedDirectMessage(me.id, other.id);
		}
		return await this.noteEntityService.packMany(notes, me);
	}

	private async fetchHistory(limit: number, me: MiUser) {
		const latestQuery = this.notesRepository.createQueryBuilder('note');
		this.applyNoteJoins(latestQuery, false);
		this.applyRemoteDirectFilter(latestQuery, me);

		this.queryService.generateVisibilityQuery(latestQuery, me);
		this.queryService.generateBaseNoteFilteringQuery(latestQuery, me);
		this.queryService.generateMutedNoteThreadQuery(latestQuery, me);

		const latestRows = await latestQuery
			.select('MAX(note.id)', 'latestId')
			.groupBy(REMOTE_PAIR_PEER_SQL)
			.orderBy('MAX(note.id)', 'DESC')
			.limit(limit)
			.getRawMany<{ latestId: string }>();

		const latestIds = latestRows.map(row => row.latestId).filter(Boolean);
		if (latestIds.length === 0) return [];

		const notesQuery = this.notesRepository.createQueryBuilder('note')
			.where('note.id IN (:...latestIds)', { latestIds })
			.orderBy('note.id', 'DESC');
		this.applyNoteJoins(notesQuery, true);

		const notes = await notesQuery.getMany();
		return await this.noteEntityService.packMany(notes, me);
	}

	private async fetchFederatedNotes(ps: {
		query?: string;
		limit: number;
		sinceId?: string;
		untilId?: string;
		sinceDate?: number;
		untilDate?: number;
	}, me: MiUser) {
		const query = this.queryService.makePaginationQuery(
			this.notesRepository.createQueryBuilder('note'),
			ps.sinceId,
			ps.untilId,
			ps.sinceDate,
			ps.untilDate,
		);
		this.applyNoteJoins(query, true);
		this.applyRemoteDirectFilter(query, me);

		this.queryService.generateVisibilityQuery(query, me);
		this.queryService.generateBaseNoteFilteringQuery(query, me);
		this.queryService.generateMutedNoteThreadQuery(query, me);

		const searchTerm = ps.query?.trim();
		if (searchTerm) {
			query.andWhere('note.text ILIKE :searchQuery', { searchQuery: `%${sqlLikeEscape(searchTerm)}%` });
		}

		const notes = await query.limit(ps.limit).getMany();
		return await this.noteEntityService.packMany(notes, me);
	}
}
