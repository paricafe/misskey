/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { DataSource } from 'typeorm';
import { describe, expect, test, vi } from 'vitest';
import { endpointRegistry } from '@/server/api/endpoint-list.js';
import { ApiError } from '@/server/api/error.js';

const { meta } = endpointRegistry['notes/direct-messages'];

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
			readDirectMessage: vi.fn().mockResolvedValue(undefined),
		};
		const queryService = createQueryServiceMock(query);
		const endpoint = endpointRegistry['notes/direct-messages'].create({
			notesRepository: { createQueryBuilder: () => query },
			noteEntityService: { packMany: vi.fn().mockResolvedValue([]) },
			queryService,
			getterService: { getUser: vi.fn().mockResolvedValue({ id: '9x00000002', host: null }) },
			chatService,
		} as never);

		await endpoint.exec({ userId: '9x00000002', query: '100%_test', limit: 20 }, { id: '9x00000001' } as never, null);

		const [sql, params] = query.getQueryAndParameters();
		expect(sql).toContain("note.visibility = 'specified'");
		expect(sql).toContain('note.visibleUserIds <@');
		expect(sql).toContain('note.text ILIKE');
		expect(params).toContainEqual(['9x00000001', '9x00000002']);
		expect(params).toContain('%100\\%\\_test%');
		expect(queryService.generateBaseNoteFilteringQuery).toHaveBeenCalledWith(query, { id: '9x00000001' }, { excludeUserFromMute: '9x00000002' });
		expect(chatService.readDirectMessage).toHaveBeenCalledWith('9x00000001', 'fed:9x00000002');
	});

	test('fetches exact canonical participant set conversation for multi-user DMs and marks fedGroup read', async () => {
		const query = new DataSource({ type: 'postgres' }).createQueryBuilder().select('note.*').from('note', 'note');
		vi.spyOn(query, 'innerJoinAndSelect').mockReturnValue(query);
		vi.spyOn(query, 'leftJoinAndSelect').mockReturnValue(query);
		vi.spyOn(query, 'getMany').mockResolvedValue([]);

		const chatService = {
			readDirectMessage: vi.fn().mockResolvedValue(undefined),
		};
		const endpoint = endpointRegistry['notes/direct-messages'].create({
			notesRepository: { createQueryBuilder: () => query },
			noteEntityService: { packMany: vi.fn().mockResolvedValue([]) },
			queryService: createQueryServiceMock(query),
			getterService: { getUser: vi.fn() },
			chatService,
		} as never);

		await endpoint.exec({ participantIds: ['u3', 'u2'], limit: 20 }, { id: 'u1' } as never, null);

		const [sql, params] = query.getQueryAndParameters();
		expect(sql).toContain("note.visibility = 'specified'");
		expect(sql).toContain('unnest(array_append');
		expect(params).toContainEqual(['u1', 'u2', 'u3']);
		expect(chatService.readDirectMessage).toHaveBeenCalledWith('u1', 'fedGroup:u1,u2,u3');
	});

	test('maps unknown target user to noSuchUser ApiError', async () => {
		const endpoint = endpointRegistry['notes/direct-messages'].create({
			notesRepository: { createQueryBuilder: vi.fn() },
			noteEntityService: { packMany: vi.fn() },
			queryService: createQueryServiceMock(new DataSource({ type: 'postgres' }).createQueryBuilder()),
			getterService: { getUser: vi.fn().mockRejectedValue({ id: '15348ddd-432d-49c2-8a5a-8069753becff' }) },
			chatService: { readDirectMessage: vi.fn() },
		} as never);

		await expect(
			endpoint.exec({ userId: '9x00000009', limit: 20 }, { id: '9x00000001' } as never, null),
		).rejects.toMatchObject<Partial<ApiError>>({
			code: meta.errors.noSuchUser.code,
		});
	});

	test.each(['notes/direct-messages', 'chat/history-combined'] as const)('%s groups the latest direct messages across canonical participant sets', async name => {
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
		const endpoint = endpointRegistry[name].create({
			notesRepository: { createQueryBuilder },
			noteEntityService: { packMany },
			queryService: createQueryServiceMock(latestQuery),
			getterService: { getUser: vi.fn() },
			chatService: { getChatAvailability: vi.fn().mockResolvedValue({ read: false }) },
		} as never);

		const params = name === 'notes/direct-messages' ? { history: true, limit: 15 } : { limit: 15 };
		const result = await endpoint.exec(params, { id: 'me-1' } as never, null);
		const [latestSql] = latestQuery.getQueryAndParameters();
		const [fetchSql, fetchParams] = fetchQuery.getQueryAndParameters();

		expect(latestSql).toContain('MAX(note.id)');
		expect(latestSql).toContain('GROUP BY ARRAY(SELECT DISTINCT pid::text');
		expect(latestSql).toContain('cardinality(array_remove(note.visibleUserIds, note.userId)) >= 1');
		expect(fetchSql).toContain('note.id IN');
		expect(fetchParams).toContain('n2');
		expect(fetchParams).toContain('n1');
		expect(packMany).toHaveBeenCalledWith(packedRows, { id: 'me-1' });
		expect(result).toEqual(name === 'notes/direct-messages' ? packedRows : { users: null, rooms: null, notes: packedRows });
	});

	test('combined history keeps read states and never queries direct notes without read:account', async () => {
		const users = [{ fromUserId: 'me', toUserId: 'peer' }, { fromUserId: 'another', toUserId: 'me' }];
		const rooms = [{ toRoomId: 'room' }];
		const chatService = {
			getChatAvailability: vi.fn().mockResolvedValue({ read: true }),
			userHistory: vi.fn().mockResolvedValue(users),
			roomHistory: vi.fn().mockResolvedValue(rooms),
			getUserReadStateMap: vi.fn().mockResolvedValue({ peer: true }),
			getRoomReadStateMap: vi.fn().mockResolvedValue({ room: true }),
		};
		const createQueryBuilder = vi.fn();
		const endpoint = endpointRegistry['chat/history-combined'].create({
			chatService,
			chatEntityService: { packMessagesDetailed: structuredClone },
			notesRepository: { createQueryBuilder },
		} as never);
		const result = await endpoint.exec({ limit: 50 }, { id: 'me' } as never, { permission: ['read:chat'] } as never);
		expect(chatService.getChatAvailability).toHaveBeenCalledExactlyOnceWith('me');
		expect(chatService.userHistory).toHaveBeenCalledWith('me', 50);
		expect(chatService.roomHistory).toHaveBeenCalledWith('me', 50);
		expect(chatService.getUserReadStateMap).toHaveBeenCalledWith('me', ['peer', 'another']);
		expect(chatService.getRoomReadStateMap).toHaveBeenCalledWith('me', ['room']);
		expect(createQueryBuilder).not.toHaveBeenCalled();
		expect(result).toEqual({
			users: [{ ...users[0], isRead: true }, { ...users[1], isRead: false }],
			rooms: [{ ...rooms[0], isRead: true }],
			notes: null,
		});
	});

	test.each([true, false])('filters the inbox before pagination without marking read (receivedOnly=%s)', async receivedOnly => {
		const readDirectMessage = vi.fn();
		const query = new DataSource({ type: 'postgres' }).createQueryBuilder().select('note.*').from('note', 'note');
		vi.spyOn(query, 'innerJoinAndSelect').mockReturnValue(query);
		vi.spyOn(query, 'leftJoinAndSelect').mockReturnValue(query);
		vi.spyOn(query, 'getMany').mockResolvedValue([]);

		const endpoint = endpointRegistry['notes/direct-messages'].create({
			notesRepository: { createQueryBuilder: () => query },
			noteEntityService: { packMany: vi.fn().mockResolvedValue([]) },
			queryService: createQueryServiceMock(query),
			getterService: { getUser: vi.fn() },
			chatService: { readDirectMessage },
		} as never);

		await endpoint.exec({ query: 'hello', limit: 10, receivedOnly }, { id: 'me-1' } as never, null);
		const [sql, params] = query.getQueryAndParameters();

		expect(sql).toContain("note.visibility = 'specified'");
		expect(sql).toContain('cardinality(array_remove(note.visibleUserIds, note.userId)) >= 1');
		expect(sql).toContain('note.text ILIKE');
		expect(params).toContain('%hello%');
		expect(sql.includes('note.userId !=')).toBe(receivedOnly);
		expect(readDirectMessage).not.toHaveBeenCalled();
	});
});
