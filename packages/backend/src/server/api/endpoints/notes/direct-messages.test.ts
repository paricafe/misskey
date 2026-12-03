/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { DataSource } from 'typeorm';
import { describe, expect, test, vi } from 'vitest';
import DirectMessagesEndpoint, { meta } from './direct-messages.js';
import { ApiError } from '@/server/api/error.js';

function createQueryServiceMock(baseQuery: ReturnType<DataSource['createQueryBuilder']>) {
	return {
		makePaginationQuery: vi.fn(() => baseQuery),
		generateVisibilityQuery: vi.fn(),
		generateBaseNoteFilteringQuery: vi.fn(),
		generateMutedNoteThreadQuery: vi.fn(),
	};
}

describe('notes/direct-messages', () => {
	test('fetches strictly 1-on-1 specified conversation with optional escaped text search', async () => {
		const query = new DataSource({ type: 'postgres' }).createQueryBuilder().select('note.*').from('note', 'note');
		vi.spyOn(query, 'innerJoinAndSelect').mockReturnValue(query);
		vi.spyOn(query, 'leftJoinAndSelect').mockReturnValue(query);
		vi.spyOn(query, 'getMany').mockResolvedValue([]);

		const chatService = {
			readFederatedDirectMessage: vi.fn().mockResolvedValue(undefined),
		};
		const queryService = createQueryServiceMock(query);
		const endpoint = new DirectMessagesEndpoint(
			{ createQueryBuilder: () => query } as never,
			{ packMany: vi.fn().mockResolvedValue([]) } as never,
			queryService as never,
			{ getUser: vi.fn().mockResolvedValue({ id: '9x00000002', host: 'remote.example' }) } as never,
			chatService as never,
		);

		await endpoint.exec({ userId: '9x00000002', query: '100%_test', limit: 20 }, { id: '9x00000001' } as never, null);

		const [sql, params] = query.getQueryAndParameters();
		expect(sql).toContain("note.visibility = 'specified'");
		expect(sql).toContain('note.visibleUserIds <@');
		expect(sql).toContain('note.text ILIKE');
		expect(params).toContainEqual(['9x00000001', '9x00000002']);
		expect(params).toContain('%100\\%\\_test%');
		expect(queryService.generateBaseNoteFilteringQuery).toHaveBeenCalledWith(query, { id: '9x00000001' }, { excludeUserFromMute: '9x00000002' });
		expect(chatService.readFederatedDirectMessage).toHaveBeenCalledWith('9x00000001', '9x00000002');
	});

	test('maps unknown target user to noSuchUser ApiError', async () => {
		const endpoint = new DirectMessagesEndpoint(
			{ createQueryBuilder: vi.fn() } as never,
			{ packMany: vi.fn() } as never,
			createQueryServiceMock(new DataSource({ type: 'postgres' }).createQueryBuilder()) as never,
			{ getUser: vi.fn().mockRejectedValue({ id: '15348ddd-432d-49c2-8a5a-8069753becff' }) } as never,
			{ readFederatedDirectMessage: vi.fn() } as never,
		);

		await expect(
			endpoint.exec({ userId: '9x00000009', limit: 20 }, { id: '9x00000001' } as never, null),
		).rejects.toMatchObject<Partial<ApiError>>({
			code: meta.errors.noSuchUser.code,
		});
	});

	test('groups latest remote peer direct messages when history is true', async () => {
		const ds = new DataSource({ type: 'postgres' });
		const latestQuery = ds.createQueryBuilder().from('note', 'note');
		vi.spyOn(latestQuery, 'innerJoin').mockReturnValue(latestQuery);
		vi.spyOn(latestQuery, 'leftJoin').mockReturnValue(latestQuery);
		vi.spyOn(latestQuery, 'getRawMany').mockResolvedValue([{ latestId: 'n2' }, { latestId: 'n1' }]);

		const fetchQuery = ds.createQueryBuilder().select('note.*').from('note', 'note');
		vi.spyOn(fetchQuery, 'innerJoinAndSelect').mockReturnValue(fetchQuery);
		vi.spyOn(fetchQuery, 'leftJoinAndSelect').mockReturnValue(fetchQuery);
		const packedRows = [{ id: 'n2' }, { id: 'n1' }];
		vi.spyOn(fetchQuery, 'getMany').mockResolvedValue(packedRows as never);

		const createQueryBuilder = vi.fn()
			.mockReturnValueOnce(latestQuery)
			.mockReturnValueOnce(fetchQuery);

		const packMany = vi.fn().mockResolvedValue(packedRows);
		const endpoint = new DirectMessagesEndpoint(
			{ createQueryBuilder } as never,
			{ packMany } as never,
			createQueryServiceMock(latestQuery) as never,
			{ getUser: vi.fn() } as never,
			{ readFederatedDirectMessage: vi.fn() } as never,
		);

		const result = await endpoint.exec({ history: true, limit: 15 }, { id: 'me-1' } as never, null);
		const [latestSql] = latestQuery.getQueryAndParameters();
		const [fetchSql, fetchParams] = fetchQuery.getQueryAndParameters();

		expect(latestSql).toContain('MAX(note.id)');
		expect(latestSql).toContain('GROUP BY');
		expect(latestSql).toContain('note.userHost IS NOT NULL');
		expect(fetchSql).toContain('note.id IN');
		expect(fetchParams).toContain('n2');
		expect(fetchParams).toContain('n1');
		expect(packMany).toHaveBeenCalledWith(packedRows, { id: 'me-1' });
		expect(result).toEqual(packedRows);
	});

	test('filters 1-on-1 federated direct messages for global search when userId is omitted', async () => {
		const query = new DataSource({ type: 'postgres' }).createQueryBuilder().select('note.*').from('note', 'note');
		vi.spyOn(query, 'innerJoinAndSelect').mockReturnValue(query);
		vi.spyOn(query, 'leftJoinAndSelect').mockReturnValue(query);
		vi.spyOn(query, 'getMany').mockResolvedValue([]);

		const endpoint = new DirectMessagesEndpoint(
			{ createQueryBuilder: () => query } as never,
			{ packMany: vi.fn().mockResolvedValue([]) } as never,
			createQueryServiceMock(query) as never,
			{ getUser: vi.fn() } as never,
			{ readFederatedDirectMessage: vi.fn() } as never,
		);

		await endpoint.exec({ query: 'hello', limit: 10 }, { id: 'me-1' } as never, null);
		const [sql, params] = query.getQueryAndParameters();

		expect(sql).toContain("note.visibility = 'specified'");
		expect(sql).toContain('note.userHost IS NOT NULL');
		expect(sql).toContain('note.text ILIKE');
		expect(params).toContain('%hello%');
	});
});
