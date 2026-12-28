/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import type { MiNotification } from '@/models/Notification.js';
import { NotificationEntityService } from './NotificationEntityService.js';

describe('NotificationEntityService followeeId filtering and notifier reuse', () => {
	function createService(activeFollowRequests: Array<{ followerId: string; followeeId: string }>) {
		const usersRepository = {
			find: vi.fn().mockResolvedValue([
				{ id: 'requester', isSuspended: false },
				{ id: 'liker', isSuspended: false },
			]),
		};
		const followRequestsRepository = {
			find: vi.fn(async ({ where }: { where: { followeeId: string; followerId: { value: string[] } } }) => {
				const followerIds = where.followerId.value;
				return activeFollowRequests
					.filter(r => r.followeeId === where.followeeId && followerIds.includes(r.followerId))
					.map(r => ({ followerId: r.followerId }));
			}),
		};
		const userEntityService = {
			packMany: vi.fn(async (users: Array<{ id: string }>) => users.map(u => ({ id: u.id, username: u.id }))),
		};
		const noteEntityService = {
			packMany: vi.fn(async (notes: Array<{ id: string }>) => notes.map(n => ({ id: n.id }))),
		};
		const services: Record<string, unknown> = {
			UserEntityService: userEntityService,
			NoteEntityService: noteEntityService,
			RoleEntityService: {},
			ChatEntityService: {},
		};
		const moduleRef = { get: (name: string) => services[name] };

		const service = new NotificationEntityService(
			moduleRef as never,
			{ find: vi.fn().mockResolvedValue([{ id: 'note-1' }]) } as never,
			usersRepository as never,
			followRequestsRepository as never,
			{
				userBlockedCache: { fetch: vi.fn().mockResolvedValue(new Set()) },
				userBlockingCache: { fetch: vi.fn().mockResolvedValue(new Set()) },
				userMutingsCache: { fetch: vi.fn().mockResolvedValue(new Set()) },
				userProfileCache: { fetch: vi.fn().mockResolvedValue({ mutedInstances: [] }) },
			} as never,
		);
		service.onModuleInit();

		return { service, usersRepository, followRequestsRepository, userEntityService };
	}

	test('filters withdrawn receiveFollowRequest per followeeId in both packMany and packGroupedMany', async () => {
		const { service, usersRepository, followRequestsRepository } = createService([
			{ followerId: 'requester', followeeId: 'user-b' },
		]);

		const notification: MiNotification = {
			id: 'notif-1',
			createdAt: '2026-01-01T00:00:00.000Z',
			type: 'receiveFollowRequest',
			notifierId: 'requester',
		};

		const packedForA = await service.packMany([notification], 'user-a');
		const packedForB = await service.packMany([notification], 'user-b');
		const groupedForA = await service.packGroupedMany([notification], 'user-a');
		const groupedForB = await service.packGroupedMany([notification], 'user-b');

		expect(packedForA).toEqual([]);
		expect(groupedForA).toEqual([]);
		expect(packedForB).toHaveLength(1);
		expect(groupedForB).toHaveLength(1);
		expect(followRequestsRepository.find).toHaveBeenCalledWith(expect.objectContaining({
			where: expect.objectContaining({ followeeId: 'user-a' }),
			select: { followerId: true },
		}));
		expect(usersRepository.find).toHaveBeenCalledTimes(4);
	});

	test('reuses notifier entities from #filterValidNotifier without querying usersRepository a second time', async () => {
		const { service, usersRepository, userEntityService } = createService([]);

		const notifications: MiNotification[] = [
			{
				id: 'notif-1',
				createdAt: '2026-01-01T00:00:00.000Z',
				type: 'follow',
				notifierId: 'requester',
			},
			{
				id: 'notif-2',
				createdAt: '2026-01-01T00:00:01.000Z',
				type: 'follow',
				notifierId: 'liker',
			},
		];

		const packed = await service.packMany(notifications, 'user-a');

		expect(packed).toHaveLength(2);
		expect(usersRepository.find).toHaveBeenCalledTimes(1);
		expect(userEntityService.packMany).toHaveBeenCalledTimes(1);
	});

	test('keeps direct message notifications by default in packMany and filters them when excludeDirectMessages is true', async () => {
		const users = [
			{ id: 'requester', isSuspended: false, host: null },
			{ id: 'liker', isSuspended: false, host: null },
			{ id: 'remote-carol', isSuspended: false, host: 'remote.example' },
			{ id: 'remote-dave', isSuspended: false, host: 'other.example' },
		];
		const notes = [
			{ id: 'note-public', visibility: 'public', userId: 'liker', userHost: null, visibleUserIds: [] },
			{ id: 'note-remote-dm', visibility: 'specified', userId: 'remote-carol', userHost: 'remote.example', visibleUserIds: ['user-a'] },
			{ id: 'note-local-dm', visibility: 'specified', userId: 'user-a', userHost: null, visibleUserIds: ['local-bob'] },
			{ id: 'note-group', visibility: 'specified', userId: 'remote-carol', userHost: 'remote.example', visibleUserIds: ['user-a', 'remote-dave'] },
		];
		const services: Record<string, unknown> = {
			UserEntityService: {
				packMany: vi.fn(async (list: Array<{ id: string }>) => list.map(u => ({ id: u.id, username: u.id }))),
			},
			NoteEntityService: {
				packMany: vi.fn(async (list: Array<{ id: string }>) => list.map(n => ({ id: n.id }))),
			},
			RoleEntityService: {},
			ChatEntityService: {},
		};
		const service = new NotificationEntityService(
			{ get: (name: string) => services[name] } as never,
			{ find: vi.fn().mockResolvedValue(notes) } as never,
			{ find: vi.fn().mockResolvedValue(users) } as never,
			{ find: vi.fn().mockResolvedValue([]) } as never,
			{
				userBlockedCache: { fetch: vi.fn().mockResolvedValue(new Set()) },
				userBlockingCache: { fetch: vi.fn().mockResolvedValue(new Set()) },
				userMutingsCache: { fetch: vi.fn().mockResolvedValue(new Set()) },
				userProfileCache: { fetch: vi.fn().mockResolvedValue({ mutedInstances: [] }) },
			} as never,
		);
		service.onModuleInit();

		const notifications: MiNotification[] = [
			{ id: 'n-public', createdAt: '2026-01-01T00:00:00.000Z', type: 'mention', notifierId: 'liker', noteId: 'note-public' },
			{ id: 'n-remote-dm', createdAt: '2026-01-01T00:00:01.000Z', type: 'mention', notifierId: 'remote-carol', noteId: 'note-remote-dm' },
			{ id: 'n-local-dm', createdAt: '2026-01-01T00:00:02.000Z', type: 'reaction', notifierId: 'remote-carol', noteId: 'note-local-dm', reaction: '❤️' },
			{ id: 'n-group', createdAt: '2026-01-01T00:00:03.000Z', type: 'mention', notifierId: 'remote-carol', noteId: 'note-group' },
		];

		const packedAll = await service.packMany(notifications, 'user-a');
		expect(packedAll.map(x => x.id)).toEqual(['n-public', 'n-remote-dm', 'n-local-dm', 'n-group']);

		const packedFiltered = await service.packMany(notifications, 'user-a', { excludeDirectMessages: true });
		expect(packedFiltered.map(x => x.id)).toEqual(['n-public']);
	});

	test('packs newestId on reaction:grouped and renote:grouped notifications when present', async () => {
		const { service } = createService([]);

		const packed = await service.packGroupedMany([
			{
				id: 'n-100',
				newestId: 'n-200',
				createdAt: '2026-12-28T10:00:05.000Z',
				type: 'reaction:grouped',
				noteId: 'note-1',
				reactions: [
					{ userId: 'requester', reaction: '👍' },
					{ userId: 'liker', reaction: '❤️' },
				],
			},
			{
				id: 'n-300',
				newestId: 'n-400',
				createdAt: '2026-12-28T10:01:05.000Z',
				type: 'renote:grouped',
				noteId: 'note-1',
				userIds: ['requester', 'liker'],
			},
		], 'user-a');

		expect(packed).toEqual([
			expect.objectContaining({
				id: 'n-100',
				newestId: 'n-200',
				type: 'reaction:grouped',
			}),
			expect.objectContaining({
				id: 'n-300',
				newestId: 'n-400',
				type: 'renote:grouped',
			}),
		]);
	});

	test('falls back to surviving renoteNoteIds and filters deleted renote users in renote:grouped', async () => {
		const { service } = createService([]);

		const packed = await service.packGroupedMany([
			{
				id: 'n-300',
				newestId: 'n-400',
				createdAt: '2026-12-28T10:01:05.000Z',
				type: 'renote:grouped',
				noteId: 'deleted-rn',
				renoteNoteIds: ['deleted-rn', 'note-1'],
				userIds: ['requester', 'liker'],
			},
		], 'user-a');

		expect(packed).toEqual([
			expect.objectContaining({
				id: 'n-300',
				newestId: 'n-400',
				type: 'renote:grouped',
				note: expect.objectContaining({ id: 'note-1' }),
				users: [expect.objectContaining({ id: 'liker' })],
			}),
		]);
	});
});
