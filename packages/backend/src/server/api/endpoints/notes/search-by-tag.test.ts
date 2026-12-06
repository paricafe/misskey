/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { DataSource } from 'typeorm';
import { describe, expect, test, vi } from 'vitest';
import { endpointRegistry } from '@/server/api/endpoint-list.js';

describe('notes/search-by-tag query groups', () => {
	test('binds every AND and OR tag independently in the PostgreSQL query', async () => {
		const query = new DataSource({ type: 'postgres' }).createQueryBuilder().select('note.*').from('note', 'note');
		vi.spyOn(query, 'innerJoinAndSelect').mockReturnValue(query);
		vi.spyOn(query, 'leftJoinAndSelect').mockReturnValue(query);
		vi.spyOn(query, 'getMany').mockResolvedValue([]);
		const endpoint = endpointRegistry['notes/search-by-tag'].create({
			notesRepository: { createQueryBuilder: () => query },
			noteEntityService: { packMany: vi.fn().mockResolvedValue([]) },
			queryService: {
				makePaginationQuery: () => query,
				generateVisibilityQuery: vi.fn(),
				generateUgcVisibilityQueryForVisitor: vi.fn(),
				generateBaseNoteFilteringQuery: vi.fn(),
			},
		} as never);
		await endpoint.exec({ query: [['Alpha', 'Ｂｅｔａ'], ['Gamma']], limit: 10 }, null, null);
		const [sql, parameters] = query.getQueryAndParameters();
		expect(parameters).toEqual([['alpha'], ['beta'], ['gamma']]);
		expect(sql).toContain('($1 <@ note.tags AND $2 <@ note.tags) OR ($3 <@ note.tags)');
	});

	test('restricts to public non-channel notes when publicOnly is true', async () => {
		const query = new DataSource({ type: 'postgres' }).createQueryBuilder().select('note.*').from('note', 'note');
		vi.spyOn(query, 'innerJoinAndSelect').mockReturnValue(query);
		vi.spyOn(query, 'leftJoinAndSelect').mockReturnValue(query);
		vi.spyOn(query, 'getMany').mockResolvedValue([]);
		const endpoint = endpointRegistry['notes/search-by-tag'].create({
			notesRepository: { createQueryBuilder: () => query },
			noteEntityService: { packMany: vi.fn().mockResolvedValue([]) },
			queryService: {
				makePaginationQuery: () => query,
				generateVisibilityQuery: vi.fn(),
				generateUgcVisibilityQueryForVisitor: vi.fn(),
				generateBaseNoteFilteringQuery: vi.fn(),
			},
		} as never);
		await endpoint.exec({ tag: 'news', publicOnly: true, limit: 10 }, null, null);
		const [sql] = query.getQueryAndParameters();
		expect(sql).toContain("note.visibility = 'public'");
		expect(sql).toContain('note.channelId IS NULL');
	});
});
