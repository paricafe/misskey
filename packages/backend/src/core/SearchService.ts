/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import type { SelectQueryBuilder } from 'typeorm';
import type { Index, Meilisearch } from 'meilisearch';
import { DI } from '@/di-symbols.js';
import { type Config, FulltextSearchProvider } from '@/config.js';
import { bindThis } from '@/decorators.js';
import { MiNote } from '@/models/Note.js';
import type { MiMeta, NotesRepository } from '@/models/_.js';
import { MiUser } from '@/models/_.js';
import { sqlLikeEscape } from '@/misc/sql-like-escape.js';
import { isUserRelated } from '@/misc/is-user-related.js';
import { excludeDirectMessages } from '@/misc/is-direct-message-note.js';
import { CacheService } from '@/core/CacheService.js';
import { fetchNoteFilterContext } from '@/core/note-filter-context.js';
import { QueryService } from '@/core/QueryService.js';
import { IdService } from '@/core/IdService.js';
import { LoggerService } from '@/core/LoggerService.js';

type K = string;
type V = string | number | boolean;
type Q =
	{ op: '=' | '!='; k: K; v: V } |
	{ op: '>' | '<' | '>=' | '<='; k: K; v: number } |
	{ op: 'is null' | 'is not null'; k: K } |
	{ op: 'and' | 'or'; qs: Q[] } |
	{ op: 'not'; q: Q };

export type SearchOpts = {
	userId?: MiNote['userId'] | null;
	channelId?: MiNote['channelId'] | null;
	host?: string | null;
	rangeStartAt?: number | null;
	rangeEndAt?: number | null;
	excludeDirectMessages?: boolean;
};

export type SearchPagination = { untilId?: MiNote['id']; sinceId?: MiNote['id']; limit: number };

const INITIAL_SEARCH_WINDOW_MS = 1000 * 60 * 60 * 24;
const SEARCH_WINDOW_GROWTH = 4;
const EARLIEST_SEARCH_WINDOW_TIME = Date.UTC(2000, 0, 1);
const MAX_PGROONGA_SEARCH_BATCHES = 50;

function isPgroongaQuerySyntaxError(err: unknown): boolean {
	if (err == null || typeof err !== 'object') return false;
	const message = 'message' in err && typeof err.message === 'string' ? err.message : '';
	const driverCode = 'driverError' in err && err.driverError != null && typeof err.driverError === 'object' && 'code' in err.driverError
		? String(err.driverError.code) : ('code' in err ? String(err.code) : '');
	return driverCode === '42601' || (/pgroonga/i.test(message) && /syntax|parse|unclosed|invalid/i.test(message));
}

function compileValue(value: V): string {
	if (typeof value === 'string') return `'${value.replaceAll('\\', '\\\\').replaceAll('\'', '\\\'')}'`;
	if (typeof value === 'number' || typeof value === 'boolean') return value.toString();
	throw new Error('unrecognized value');
}

function compileQuery(q: Q): string {
	switch (q.op) {
		case '=':
		case '!=':
		case '>':
		case '<':
		case '>=':
		case '<=': return `(${q.k} ${q.op} ${compileValue(q.v)})`;
		case 'and': return q.qs.length === 0 ? '' : `(${q.qs.map(compileQuery).join(' AND ')})`;
		case 'or': return q.qs.length === 0 ? '' : `(${q.qs.map(compileQuery).join(' OR ')})`;
		case 'is null': return `(${q.k} IS NULL)`;
		case 'is not null': return `(${q.k} IS NOT NULL)`;
		case 'not': return `(NOT ${compileQuery(q.q)})`;
		default: throw new Error('unrecognized query operator');
	}
}

@Injectable()
export class SearchService {
	private readonly meilisearchIndexScope: 'local' | 'global' | string[] = 'local';
	private readonly meilisearchNoteIndex: Index | null = null;
	private readonly provider: FulltextSearchProvider;

	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.meilisearch) private meilisearch: Meilisearch | null,
		@Inject(DI.notesRepository) private notesRepository: NotesRepository,
		private cacheService: CacheService,
		private queryService: QueryService,
		private idService: IdService,
		private loggerService: LoggerService,
		@Inject(DI.meta) private meta: MiMeta,
	) {
		if (meilisearch) {
			this.meilisearchNoteIndex = meilisearch.index(`${config.meilisearch!.index}---notes`);
			this.meilisearchNoteIndex.updateSettings({
				searchableAttributes: ['text', 'cw'],
				sortableAttributes: ['createdAt'],
				filterableAttributes: ['createdAt', 'userId', 'userHost', 'channelId', 'tags'],
				typoTolerance: { enabled: false },
				pagination: { maxTotalHits: 10000 },
			});
		}
		if (config.meilisearch?.scope) this.meilisearchIndexScope = config.meilisearch.scope;
		this.provider = config.fulltextSearch?.provider ?? 'sqlLike';
		this.loggerService.getLogger('SearchService').info(`-- Provider: ${this.provider}`);
	}

	private joinNoteRelations(qb: SelectQueryBuilder<MiNote>) {
		return qb.innerJoinAndSelect('note.user', 'user')
			.leftJoinAndSelect('note.reply', 'reply')
			.leftJoinAndSelect('note.renote', 'renote')
			.leftJoinAndSelect('reply.user', 'replyUser')
			.leftJoinAndSelect('renote.user', 'renoteUser');
	}

	@bindThis
	public async indexNote(note: MiNote): Promise<void> {
		if (!this.meilisearch || (note.text == null && note.cw == null) || !['home', 'public'].includes(note.visibility)) return;
		if (this.meilisearchIndexScope === 'local' && note.userHost != null) return;
		if (Array.isArray(this.meilisearchIndexScope) && note.userHost != null && !this.meilisearchIndexScope.includes(note.userHost)) return;

		await this.meilisearchNoteIndex?.addDocuments([{
			id: note.id, createdAt: this.idService.parse(note.id).date.getTime(),
			userId: note.userId, userHost: note.userHost, channelId: note.channelId,
			cw: note.cw, text: note.text, tags: note.tags,
		}], { primaryKey: 'id' });
	}

	@bindThis
	public async unindexNote(note: MiNote): Promise<void> {
		if (this.meilisearch) {
			await this.meilisearchNoteIndex?.deleteDocument(note.id);
		}
	}

	@bindThis
	public async searchNote(q: string, me: MiUser | null, opts: SearchOpts, pagination: SearchPagination): Promise<MiNote[]> {
		if (q.trim() === '') return [];
		if (me == null && this.meta.ugcVisibilityForVisitor === 'none') return [];
		switch (this.provider) {
			case 'sqlLike':
			case 'sqlPgroonga': return this.searchNoteByLike(q, me, opts, pagination);
			case 'meilisearch': return this.searchNoteByMeilisearch(q, me, opts, pagination);
			default: { const _: never = this.provider; return []; }
		}
	}

	@bindThis
	private async searchNoteByLike(q: string, me: MiUser | null, opts: SearchOpts, pagination: SearchPagination): Promise<MiNote[]> {
		const query = this.queryService.makePaginationQuery(this.notesRepository.createQueryBuilder('note'), pagination.sinceId, pagination.untilId);
		if (opts.userId) query.andWhere('note.userId = :userId', { userId: opts.userId });
		else if (opts.channelId) query.andWhere('note.channelId = :channelId', { channelId: opts.channelId });
		if (opts.host) {
			if (opts.host === '.') query.andWhere('note.userHost IS NULL');
			else query.andWhere('note.userHost = :host', { host: opts.host });
		}
		if (opts.rangeStartAt != null) query.andWhere('note.id > :rangeStartAt', { rangeStartAt: this.idService.gen(opts.rangeStartAt - 1) });
		if (opts.rangeEndAt != null) query.andWhere('note.id < :rangeEndAt', { rangeEndAt: this.idService.gen(opts.rangeEndAt + 1) });
		if (opts.excludeDirectMessages) excludeDirectMessages(query);
		if (me == null && this.meta.ugcVisibilityForVisitor === 'local') {
			query.andWhere('note.userHost IS NULL');
		}

		let matches: SelectQueryBuilder<MiNote> | undefined;
		if (this.provider === 'sqlPgroonga') {
			matches = query.clone().select('note.id', 'id').orderBy()
				.andWhere('note_search_text(note.text, note.replyId) &@~ (:q, NULL, \'"IDX_note_search_text"\')::pgroonga_full_text_search_condition', { q });
		} else {
			query.andWhere('LOWER(note_search_text(note.text, note.replyId)) LIKE :q', { q: `%${sqlLikeEscape(q.toLowerCase())}%` });
		}

		const filterContext = me && this.cacheService?.userMutingsCache
			? await fetchNoteFilterContext(this.cacheService, me.id, { includeFollowings: true, includeRenoteMutings: false })
			: undefined;

		this.joinNoteRelations(query);
		this.queryService.generateVisibilityQuery(query, me, { followingUserIds: filterContext?.followingUserIds });
		if (me == null) this.queryService.generateUgcVisibilityQueryForVisitor(query);
		this.queryService.generateBaseNoteFilteringQuery(query, me, { filterContext });

		return matches ? this.fetchPgroongaNotes(matches, query, opts, pagination) : query.limit(pagination.limit).getMany();
	}

	@bindThis
	private async fetchPgroongaNotes(matches: SelectQueryBuilder<MiNote>, query: SelectQueryBuilder<MiNote>, opts: SearchOpts, pagination: SearchPagination): Promise<MiNote[]> {
		const ascending = Boolean(pagination.sinceId && !pagination.untilId);
		const batchSize = Math.max(100, pagination.limit);
		const notes: MiNote[] = [];
		let cursor: MiNote['id'] | undefined;
		const startId = ascending ? pagination.sinceId : pagination.untilId;
		let edge = startId != null ? this.idService.parse(startId).date.getTime() : Date.now();
		if (!ascending && opts.rangeEndAt != null) edge = Math.min(edge, opts.rangeEndAt);
		if (ascending && opts.rangeStartAt != null) edge = Math.max(edge, opts.rangeStartAt);
		const sinceFloor = !ascending && pagination.sinceId != null
			? this.idService.parse(pagination.sinceId).date.getTime()
			: EARLIEST_SEARCH_WINDOW_TIME;
		const floor = Math.max(opts.rangeStartAt ?? EARLIEST_SEARCH_WINDOW_TIME, sinceFloor, EARLIEST_SEARCH_WINDOW_TIME);
		const ceiling = opts.rangeEndAt ?? Date.now();
		let span = INITIAL_SEARCH_WINDOW_MS;
		let denseBoundTime: number | undefined;
		let batches = 0;
		let probedRemaining = false;

		const sortIds = (rows: { id: MiNote['id'] }[]) =>
			rows.map(n => n.id).sort((a, b) => (a > b ? 1 : a < b ? -1 : 0) * (ascending ? 1 : -1));
		const hydrateIds = async (ids: MiNote['id'][]) => {
			if (ids.length === 0) return;
			notes.push(...await query.clone().andWhere('note.id IN (:...searchResultIds)', { searchResultIds: ids }).limit(pagination.limit - notes.length).getMany());
		};

		try {
			while (batches < MAX_PGROONGA_SEARCH_BATCHES) {
				const remainingSpan = Math.max(0, ascending ? ceiling - edge : edge - floor);
				const effectiveSpan = Math.min(span, Math.max(INITIAL_SEARCH_WINDOW_MS, remainingSpan));
				const farTime = ascending ? edge + effectiveSpan : edge - effectiveSpan;
				const far = (ascending ? farTime >= ceiling : farTime <= floor) ? undefined : this.idService.gen(farTime);

				if (effectiveSpan > INITIAL_SEARCH_WINDOW_MS) {
					batches++;
					const windowProbeMatches = matches.clone();
					if (cursor != null) windowProbeMatches.andWhere(`note.id ${ascending ? '>' : '<'} :searchCursor`, { searchCursor: cursor });
					if (far != null) windowProbeMatches.andWhere(`note.id ${ascending ? '<=' : '>='} :searchWindow`, { searchWindow: far });

					const windowCandidates = await this.notesRepository.manager.createQueryBuilder()
						.addCommonTableExpression(windowProbeMatches, 'matched_note', { materialized: true })
						.select('matched_note.id', 'id')
						.from('matched_note', 'matched_note')
						.limit(batchSize + 1)
						.getRawMany<{ id: MiNote['id'] }>();

					if (windowCandidates.length > batchSize) {
						const bound = far != null ? farTime : (ascending ? ceiling : floor);
						denseBoundTime = denseBoundTime == null
							? bound
							: (ascending ? Math.min(denseBoundTime, bound) : Math.max(denseBoundTime, bound));
						span = Math.max(INITIAL_SEARCH_WINDOW_MS, Math.floor(effectiveSpan / SEARCH_WINDOW_GROWTH));
						continue;
					}

					await hydrateIds(sortIds(windowCandidates));
					if (notes.length >= pagination.limit || far == null) return notes;
					cursor = far;
					edge = farTime;
					if (denseBoundTime != null && (ascending ? edge >= denseBoundTime : edge <= denseBoundTime)) {
						denseBoundTime = undefined;
					}
					span = denseBoundTime != null ? effectiveSpan : effectiveSpan * SEARCH_WINDOW_GROWTH;
					continue;
				}

				let windowCandidatesCount = 0;
				while (batches < MAX_PGROONGA_SEARCH_BATCHES) {
					batches++;
					const batchMatches = matches.clone();
					if (cursor != null) batchMatches.andWhere(`note.id ${ascending ? '>' : '<'} :searchCursor`, { searchCursor: cursor });
					if (far != null) batchMatches.andWhere(`note.id ${ascending ? '<=' : '>='} :searchWindow`, { searchWindow: far });

					const candidates = await this.notesRepository.manager.createQueryBuilder()
						.addCommonTableExpression(batchMatches, 'matched_note', { materialized: true })
						.select('matched_note.id', 'id').from('matched_note', 'matched_note')
						.orderBy('matched_note.id', ascending ? 'ASC' : 'DESC').limit(batchSize).getRawMany<{ id: MiNote['id'] }>();

					windowCandidatesCount += candidates.length;
					if (candidates.length > 0) {
						await hydrateIds(candidates.map(n => n.id));
						if (notes.length >= pagination.limit) return notes;
					}
					if (candidates.length < batchSize) break;
					cursor = candidates[candidates.length - 1].id;
				}
				if (far == null) return notes;
				if (!probedRemaining && batches < MAX_PGROONGA_SEARCH_BATCHES) {
					probedRemaining = true;
					if (
						!ascending
						&& opts.rangeStartAt == null
						&& pagination.sinceId == null
						&& windowCandidatesCount < batchSize
						&& farTime - floor > INITIAL_SEARCH_WINDOW_MS * SEARCH_WINDOW_GROWTH
					) {
						batches++;
						const probeLimit = batchSize + 1;
						const probeMatches = matches.clone()
							.andWhere('note.id < :searchProbeCursor', { searchProbeCursor: far });
						const probeCandidates = await this.notesRepository.manager.createQueryBuilder()
							.addCommonTableExpression(probeMatches, 'matched_note', { materialized: true })
							.select('matched_note.id', 'id')
							.from('matched_note', 'matched_note')
							.limit(probeLimit)
							.getRawMany<{ id: MiNote['id'] }>();

						if (probeCandidates.length <= batchSize) {
							await hydrateIds(sortIds(probeCandidates));
							return notes;
						}
					}
				}
				cursor = far;
				edge = farTime;
				if (denseBoundTime != null && (ascending ? edge >= denseBoundTime : edge <= denseBoundTime)) {
					denseBoundTime = undefined;
				}
				span = denseBoundTime != null ? effectiveSpan : effectiveSpan * SEARCH_WINDOW_GROWTH;
			}
			return notes;
		} catch (err) {
			if (isPgroongaQuerySyntaxError(err)) return [];
			throw err;
		}
	}

	@bindThis
	private async searchNoteByMeilisearch(q: string, me: MiUser | null, opts: SearchOpts, pagination: SearchPagination): Promise<MiNote[]> {
		if (!this.meilisearch || !this.meilisearchNoteIndex) throw new Error('Meilisearch is not available');

		const qs: Q[] = [];
		if (pagination.untilId) qs.push({ op: '<', k: 'createdAt', v: this.idService.parse(pagination.untilId).date.getTime() });
		if (opts.rangeEndAt) qs.push({ op: '<=', k: 'createdAt', v: opts.rangeEndAt });
		if (pagination.sinceId) qs.push({ op: '>', k: 'createdAt', v: this.idService.parse(pagination.sinceId).date.getTime() });
		if (opts.rangeStartAt) qs.push({ op: '>=', k: 'createdAt', v: opts.rangeStartAt });
		if (opts.userId) qs.push({ op: '=', k: 'userId', v: opts.userId });
		if (opts.channelId) qs.push({ op: '=', k: 'channelId', v: opts.channelId });
		if (opts.host) qs.push(opts.host === '.' ? { op: 'is null', k: 'userHost' } : { op: '=', k: 'userHost', v: opts.host });
		if (me == null) {
			if (this.meta.ugcVisibilityForVisitor === 'none') return [];
			if (this.meta.ugcVisibilityForVisitor === 'local') qs.push({ op: 'is null', k: 'userHost' });
		}

		const ascending = Boolean(pagination.sinceId && !pagination.untilId);
		const [res, [muting, blocking]] = await Promise.all([
			this.meilisearchNoteIndex.search(q, {
				sort: [ascending ? 'createdAt:asc' : 'createdAt:desc'], matchingStrategy: 'all', attributesToRetrieve: ['id'],
				filter: compileQuery({ op: 'and', qs }), limit: pagination.limit,
			}),
			me
				? Promise.all([this.cacheService.userMutingsCache.fetch(me.id), this.cacheService.userBlockedCache.fetch(me.id)])
				: Promise.resolve([new Set<string>(), new Set<string>()] as const),
		]);
		if (res.hits.length === 0) return [];

		const query = this.joinNoteRelations(this.notesRepository.createQueryBuilder('note'))
			.where('note.id IN (:...noteIds)', { noteIds: res.hits.map(x => x.id) });
		this.queryService.generateVisibilityQuery(query, me);
		if (opts.excludeDirectMessages) excludeDirectMessages(query);
		if (me == null) this.queryService.generateUgcVisibilityQueryForVisitor(query);
		this.queryService.generateBlockedHostQueryForNote(query);
		this.queryService.generateSuspendedUserQueryForNote(query);

		return (await query.getMany())
			.filter(note => !me || (!isUserRelated(note, blocking) && !isUserRelated(note, muting)))
			.sort((a, b) => (a.id > b.id ? 1 : a.id < b.id ? -1 : 0) * (ascending ? 1 : -1));
	}
}
