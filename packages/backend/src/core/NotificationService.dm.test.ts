/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, test, vi } from 'vitest';

vi.mock('node:timers/promises', () => ({
	setTimeout: vi.fn(async () => undefined),
}));

import { iCoreEndpoints } from '@/server/api/endpoints/i-core.js';
import { antennasEndpoints } from '@/server/api/endpoints/antennas.js';
import { notesSearchEndpoints } from '@/server/api/endpoints/notes-search.js';
import { usersActivityEndpoints } from '@/server/api/endpoints/users-activity.js';
import { HashtagChannel } from '@/server/api/stream/channels/timeline-channels.js';
import { PostScheduledNoteProcessorService } from '@/queue/processors/PostScheduledNoteProcessorService.js';
import { NotificationService } from './NotificationService.js';
import { truncateBody } from './PushNotificationService.js';

describe('DM notification, push, pagination, and token scope isolation', () => {
	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	test('tags DM notifications in Redis, cancels push when DM is read within 2s, and redacts push body when unread', async () => {
		const xaddCalls: unknown[][] = [];
		const sismember = vi.fn().mockResolvedValueOnce(0).mockResolvedValueOnce(1);
		const redisClient = {
			xadd: vi.fn(async (...args: unknown[]) => {
				xaddCalls.push(args);
				return `${1000 + xaddCalls.length}-0`;
			}),
			get: vi.fn().mockResolvedValue(null),
			sismember,
		};
		const publishMainStream = vi.fn();
		const pushNotification = vi.fn();
		const packed = {
			id: 'notif-1',
			type: 'mention',
			createdAt: '2026-01-01T00:00:00.000Z',
			userId: 'bob',
			note: {
				id: 'dm-1',
				userId: 'bob',
				visibility: 'specified',
				visibleUserIds: ['alice'],
				channelId: null,
				text: 'top secret dm body',
				cw: 'secret cw',
				replyId: 'dm-parent',
				reply: {
					id: 'dm-parent',
					userId: 'alice',
					visibility: 'specified',
					visibleUserIds: ['bob'],
					channelId: null,
					text: 'private-parent',
					cw: null,
				},
				renoteId: 'dm-quote',
				renote: {
					id: 'dm-quote',
					userId: 'alice',
					visibility: 'specified',
					visibleUserIds: ['bob'],
					channelId: null,
					text: 'private-quote',
					cw: null,
				},
				threadRoot: {
					id: 'dm-root',
					userId: 'alice',
					visibility: 'specified',
					visibleUserIds: ['bob'],
					channelId: null,
					text: 'private-root',
					cw: 'private-root-cw',
					files: [{ id: 'f0', name: 'private-root-file' }],
				},
				files: [{ id: 'f1' }],
				fileIds: ['f1'],
				poll: { choices: [{ text: 'yes' }] },
			},
		};
		const service = new NotificationService(
			{ perUserNotificationsMaxCount: 100 } as never,
			redisClient as never,
			{ pack: vi.fn().mockResolvedValue(packed) } as never,
			{
				gen: vi.fn().mockReturnValue('notif-1'),
				parseFull: vi.fn().mockReturnValue({ date: 1000, additional: 0n }),
			} as never,
			{ publishMainStream } as never,
			{ pushNotification } as never,
			{
				userProfileCache: { fetch: vi.fn().mockResolvedValue({ notificationRecieveConfig: {} }) },
				userMutingsCache: { fetch: vi.fn().mockResolvedValue(new Set()) },
			} as never,
			{} as never,
		);

		// 1. DM read before 2s timer fires -> cancels unreadNotification and WebPush
		service.createNotification('alice', 'mention', { noteId: 'dm-1' }, 'bob', {
			isDirectMessage: true,
			directConversationKey: 'fed:bob',
		});
		await new Promise(resolve => setTimeout(resolve, 0));

		const stored = JSON.parse(String(xaddCalls[0][6]));
		expect(stored.isDirectMessage).toBe(true);
		expect(sismember).toHaveBeenCalledWith('newDirectMessagesExists:alice', 'fed:bob');
		expect(publishMainStream).not.toHaveBeenCalledWith('alice', 'unreadNotification', expect.anything());
		expect(pushNotification).not.toHaveBeenCalled();

		// 2. DM still unread when 2s timer fires (even if normal notifications were read) -> emits full unreadNotification and redacts push body
		publishMainStream.mockClear();
		pushNotification.mockClear();
		redisClient.get.mockResolvedValue('9999999999-0');
		service.createNotification('alice', 'mention', { noteId: 'dm-1' }, 'bob', {
			isDirectMessage: true,
			directConversationKey: 'fed:bob',
		});
		await new Promise(resolve => setTimeout(resolve, 0));

		expect(publishMainStream).toHaveBeenCalledWith('alice', 'unreadNotification', packed);
		expect(pushNotification).toHaveBeenCalledWith(
			'alice',
			'notification',
			expect.objectContaining({
				note: expect.objectContaining({
					id: 'dm-1',
					text: null,
					cw: null,
					reply: null,
					replyId: null,
					renote: null,
					renoteId: null,
				}),
			}),
		);
		const finalPushBody = truncateBody('notification', pushNotification.mock.calls[0][2]);
		expect(finalPushBody.note?.text).toBe('');
		expect(JSON.stringify(finalPushBody)).not.toContain('private-parent');
		expect(JSON.stringify(finalPushBody)).not.toContain('private-quote');
		expect(JSON.stringify(finalPushBody)).not.toContain('private-root');
		expect(JSON.stringify(finalPushBody)).not.toContain('top secret dm body');

		// Renote notification on DM note also redacts cleanly via truncateBody without dereferencing null renote
		const dmRenotePush = truncateBody('notification', {
			...packed,
			type: 'renote',
			note: { ...packed.note, renote: null },
		} as never);
		expect((dmRenotePush as { note?: { text?: string } }).note?.text).toBe('');

		service.createNotification('alice', 'mention', { noteId: 'pub-1' }, 'bob');
		service.createNotification('alice', 'follow', {}, 'bob');
		service.createNotification('alice', 'mention', { noteId: 'dm-auto' }, 'bob', {
			note: {
				id: 'dm-auto',
				userId: 'bob',
				visibility: 'specified',
				visibleUserIds: ['alice'],
				channelId: null,
			} as never,
		});
		await new Promise(resolve => setTimeout(resolve, 0));
		expect(JSON.parse(String(xaddCalls[2][6])).isDirectMessage).toBe(false);
		expect(JSON.parse(String(xaddCalls[3][6])).isDirectMessage).toBeUndefined();
		expect(JSON.parse(String(xaddCalls[4][6])).isDirectMessage).toBe(true);
	});

	test('PostScheduledNoteProcessorService tags scheduledNotePosted as isDirectMessage for scheduled DMs', async () => {
		const createNotification = vi.fn();
		const processor = new PostScheduledNoteProcessorService(
			{
				findOne: vi.fn().mockResolvedValue({
					id: 'draft1',
					userId: 'alice',
					user: { id: 'alice', isSuspended: false, isDeleted: false, movedToUri: null },
					scheduledAt: new Date(Date.now() - 1000),
					isActuallyScheduled: true,
					scheduleRevision: 1,
					text: '@bob hello',
					fileIds: [],
					hasPoll: false,
					replyId: null,
					renoteId: null,
					cw: null,
					localOnly: false,
					reactionAcceptance: null,
					visibility: 'specified',
					visibleUserIds: ['bob'],
					channelId: null,
				}),
			} as never,
			{
				fetchAndCreate: vi.fn().mockResolvedValue({
					id: 'dmPosted1',
					userId: 'alice',
					visibility: 'specified',
					visibleUserIds: ['bob'],
					channelId: null,
				}),
			} as never,
			{ createNotification } as never,
			{ logger: { createSubLogger: vi.fn() } } as never,
			{} as never,
		);

		await processor.process({ data: { noteDraftId: 'draft1', scheduleRevision: 1 } } as never);
		expect(createNotification).toHaveBeenCalledWith(
			'alice',
			'scheduledNotePosted',
			{ noteId: 'dmPosted1' },
			undefined,
			{ isDirectMessage: true },
		);
	});

	test('i/notifications-grouped marks notifications as read even when all entries are filtered out as DMs', async () => {
		const readAllNotification = vi.fn();
		const ep = iCoreEndpoints['i/notifications-grouped'].create({
			notificationService: {
				getNotifications: vi.fn().mockResolvedValue([
					{ id: 'n1', type: 'mention', noteId: 'dm-1', isDirectMessage: true },
				]),
				readAllNotification,
			},
			notificationEntityService: { packGroupedMany: vi.fn() },
			idService: { gen: vi.fn() },
		} as never);

		const res = await ep.exec(
			{ limit: 20, markAsRead: true, excludeDirectMessages: true },
			{ id: 'alice' } as never,
			null,
		);
		expect(res).toEqual([]);
		expect(readAllNotification).toHaveBeenCalledExactlyOnceWith('alice');
	});

	test('antennas/notes fetches subsequent batches when initial candidates are filtered out by excludeDirectMessages', async () => {
		const dmIds = Array.from({ length: 40 }, (_, i) => `dm${String(40 - i).padStart(2, '0')}`);
		const allIds = [...dmIds, 'pub01'];
		const dbNotesById = new Map<string, { id: string; visibility: string; userId: string; visibleUserIds: string[]; channelId: null }>([
			...dmIds.map((id): [string, { id: string; visibility: string; userId: string; visibleUserIds: string[]; channelId: null }] => [
				id,
				{ id, visibility: 'specified', userId: 'bob', visibleUserIds: ['alice'], channelId: null },
			]),
			['pub01', { id: 'pub01', visibility: 'public', userId: 'bob', visibleUserIds: [], channelId: null }],
		]);

		let currentBatchIds: string[] = [];
		let excludeApplied = false;
		const batchQueryCount = vi.fn();
		const qb = {
			where: vi.fn((_sql: string, params?: { noteIds?: string[] }) => {
				if (params?.noteIds) currentBatchIds = params.noteIds;
				return qb;
			}),
			andWhere: vi.fn(() => {
				excludeApplied = true;
				return qb;
			}),
			innerJoinAndSelect: vi.fn().mockReturnThis(),
			leftJoinAndSelect: vi.fn().mockReturnThis(),
			getMany: vi.fn(async () => {
				batchQueryCount(currentBatchIds.length);
				return currentBatchIds
					.map(id => dbNotesById.get(id)!)
					.filter(n => !excludeApplied || n.visibility !== 'specified');
			}),
		};
		const ep = antennasEndpoints['antennas/notes'].create({
			antennasRepository: {
				findOneBy: vi.fn().mockResolvedValue({ id: 'ant1', userId: 'alice', isActive: true }),
				update: vi.fn().mockResolvedValue(undefined),
			},
			globalEventService: { publishInternalEvent: vi.fn() },
			fanoutTimelineService: {
				get: vi.fn().mockResolvedValue(allIds),
			},
			channelMutingService: {
				list: vi.fn().mockResolvedValue([]),
			},
			notesRepository: {
				createQueryBuilder: vi.fn(() => {
					excludeApplied = false;
					return qb;
				}),
			},
			queryService: {
				generateVisibilityQuery: vi.fn(),
				generateBaseNoteFilteringQuery: vi.fn(),
			},
			noteEntityService: {
				packMany: vi.fn(async (notes: unknown[]) => notes),
			},
		} as never);

		const res = await ep.exec(
			{ antennaId: 'ant1', limit: 2, excludeDirectMessages: true },
			{ id: 'alice' } as never,
			null,
		);
		expect(batchQueryCount).toHaveBeenCalledTimes(2);
		expect(res.map((n: { id: string }) => n.id)).toEqual(['pub01']);
	});

	test('enforces excludeDirectMessages on notes/search, users/notes, and HashtagChannel for tokens without read:account', async () => {
		// 1. notes/search
		const searchNote = vi.fn().mockResolvedValue([]);
		const searchEp = notesSearchEndpoints['notes/search'].create({
			roleService: { getUserPolicies: vi.fn().mockResolvedValue({ canSearchNotes: true }) },
			searchService: { searchNote },
			noteEntityService: { packMany: vi.fn().mockResolvedValue([]) },
		} as never);

		await searchEp.exec(
			{ query: 'secret', limit: 10, excludeDirectMessages: false },
			{ id: 'alice' } as never,
			{ permission: ['write:notes'] } as never,
		);
		expect(searchNote).toHaveBeenLastCalledWith(
			'secret',
			{ id: 'alice' },
			expect.objectContaining({ excludeDirectMessages: true }),
			expect.anything(),
		);

		await searchEp.exec(
			{ query: 'secret', limit: 10, excludeDirectMessages: false },
			{ id: 'alice' } as never,
			{ permission: ['read:account'] } as never,
		);
		expect(searchNote).toHaveBeenLastCalledWith(
			'secret',
			{ id: 'alice' },
			expect.objectContaining({ excludeDirectMessages: false }),
			expect.anything(),
		);

		// 2. users/notes
		const timeline = vi.fn().mockResolvedValue([]);
		const usersNotesEp = usersActivityEndpoints['users/notes'].create({
			serverSettings: { enableFanoutTimeline: true },
			cacheService: {
				userBlockedCache: { fetch: vi.fn().mockResolvedValue(new Set()) },
				userFollowingsCache: { fetch: vi.fn().mockResolvedValue({}) },
			},
			fanoutTimelineEndpointService: { timeline },
		} as never);

		await usersNotesEp.exec(
			{ userId: 'alice', limit: 10, excludeDirectMessages: false },
			{ id: 'alice' } as never,
			{ permission: ['read:drive'] } as never,
		);
		expect(timeline).toHaveBeenLastCalledWith(expect.objectContaining({ excludeDirectMessages: true }));

		await usersNotesEp.exec(
			{ userId: 'alice', limit: 10, excludeDirectMessages: false },
			{ id: 'alice' } as never,
			null,
		);
		expect(timeline).toHaveBeenLastCalledWith(expect.objectContaining({ excludeDirectMessages: false }));

		// 3. HashtagChannel
		const runHashtagWithToken = async (token?: { permission: string[] }) => {
			const subscriber = new EventEmitter();
			const sendMessageToWs = vi.fn();
			const channel = new HashtagChannel(
				{
					id: 'ch-1',
					connection: {
						user: { id: 'alice' },
						token,
						subscriber,
						userMutedInstances: new Set(),
						userIdsWhoMeMuting: new Set(),
						userIdsWhoBlockingMe: new Set(),
						userIdsWhoMeMutingRenotes: new Set(),
						mutingChannels: new Set(),
						following: {},
						sendMessageToWs,
					},
				} as never,
				{
					withMyRenoteReaction: vi.fn(async (n: unknown) => n),
				} as never,
				{
					filter: vi.fn(async (n: unknown) => n),
				} as never,
			);
			await channel.init({ q: [['secret']] });
			subscriber.emit('notesStream', {
				id: 'dm-1',
				userId: 'bob',
				visibility: 'specified',
				visibleUserIds: ['alice'],
				channelId: null,
				tags: ['secret'],
				user: { id: 'bob', host: null },
			});
			await new Promise(resolve => setTimeout(resolve, 0));
			return sendMessageToWs;
		};

		const restrictedWs = await runHashtagWithToken({ permission: ['write:notes'] });
		expect(restrictedWs).not.toHaveBeenCalled();

		const permittedWs = await runHashtagWithToken({ permission: ['read:account'] });
		expect(permittedWs).toHaveBeenCalledOnce();

		// 4. i/notifications and i/notifications-grouped enforce excludeDirectMessages without read:account
		const dmNotif = { id: 'n-dm', type: 'mention', noteId: 'dm-1', isDirectMessage: true };
		const pubNotif = { id: 'n-pub', type: 'mention', noteId: 'pub-1', isDirectMessage: false };
		const makeNotifCtx = () => {
			const packMany = vi.fn(async (list: unknown[]) => list);
			const packGroupedMany = vi.fn(async (list: unknown[]) => list);
			return {
				packMany,
				packGroupedMany,
				ctx: {
					notificationService: {
						getNotifications: vi.fn().mockResolvedValue([dmNotif, pubNotif]),
						readAllNotification: vi.fn(),
					},
					notificationEntityService: { packMany, packGroupedMany },
					idService: { gen: vi.fn() },
				} as never,
			};
		};

		const notifRestricted = makeNotifCtx();
		const notifEp = iCoreEndpoints['i/notifications'].create(notifRestricted.ctx);
		const restrictedNotifs = await notifEp.exec(
			{ limit: 20, markAsRead: false, excludeDirectMessages: false },
			{ id: 'alice' } as never,
			{ permission: ['read:notifications'] } as never,
		);
		expect(restrictedNotifs).toEqual([pubNotif]);
		expect(notifRestricted.packMany).toHaveBeenCalledWith([pubNotif], 'alice', { excludeDirectMessages: true });

		const notifAllowed = makeNotifCtx();
		const notifAllowedEp = iCoreEndpoints['i/notifications'].create(notifAllowed.ctx);
		const allowedNotifs = await notifAllowedEp.exec(
			{ limit: 20, markAsRead: false, excludeDirectMessages: false },
			{ id: 'alice' } as never,
			{ permission: ['read:notifications', 'read:account'] } as never,
		);
		expect(allowedNotifs).toEqual([dmNotif, pubNotif]);
		expect(notifAllowed.packMany).toHaveBeenCalledWith([dmNotif, pubNotif], 'alice', { excludeDirectMessages: false });

		const groupedRestricted = makeNotifCtx();
		const groupedEp = iCoreEndpoints['i/notifications-grouped'].create(groupedRestricted.ctx);
		const restrictedGrouped = await groupedEp.exec(
			{ limit: 20, markAsRead: false, excludeDirectMessages: false },
			{ id: 'alice' } as never,
			{ permission: ['read:notifications'] } as never,
		);
		expect(restrictedGrouped).toEqual([pubNotif]);
		expect(groupedRestricted.packGroupedMany).toHaveBeenCalledWith([pubNotif], 'alice', { excludeDirectMessages: true });
	});

	test('filters tagged DM notifications without querying notesRepository and expands scan batch on page 2', async () => {
		const getNotifications = vi.fn()
			.mockResolvedValueOnce([
				{ id: 'n-pub-1', type: 'mention', noteId: 'pub-1', isDirectMessage: false },
				{ id: 'n-dm-1', type: 'mention', noteId: 'dm-1', isDirectMessage: true },
			])
			.mockResolvedValueOnce([
				{ id: 'n-dm-2', type: 'mention', noteId: 'dm-2', isDirectMessage: true },
				{ id: 'n-pub-2', type: 'reaction', noteId: 'pub-2', isDirectMessage: false },
			]);
		const notesFind = vi.fn();
		const packGroupedMany = vi.fn(async (list: unknown[]) => list);
		const ep = iCoreEndpoints['i/notifications-grouped'].create({
			notificationService: {
				getNotifications,
				readAllNotification: vi.fn(),
			},
			notesRepository: { find: notesFind },
			notificationEntityService: { packGroupedMany },
			idService: { gen: vi.fn() },
		} as never);

		const res = await ep.exec(
			{ limit: 2, markAsRead: false, excludeDirectMessages: true },
			{ id: 'alice' } as never,
			null,
		);

		expect(getNotifications).toHaveBeenNthCalledWith(1, 'alice', expect.objectContaining({ limit: 2 }));
		expect(getNotifications).toHaveBeenNthCalledWith(2, 'alice', expect.objectContaining({ untilId: 'n-dm-1', limit: 64 }));
		expect(notesFind).not.toHaveBeenCalled();
		expect(res.map((x: { id: string }) => x.id)).toEqual(['n-pub-1', 'n-pub-2']);

		notesFind.mockClear();
		getNotifications.mockReset().mockResolvedValueOnce([
			{ id: 'n-fast-1', type: 'mention', noteId: 'pub-1', isDirectMessage: false },
			{ id: 'n-fast-2', type: 'reaction', noteId: 'pub-2', isDirectMessage: false },
		]);
		const fastRes = await ep.exec(
			{ limit: 2, markAsRead: false, excludeDirectMessages: true },
			{ id: 'alice' } as never,
			null,
		);
		expect(getNotifications).toHaveBeenCalledTimes(1);
		expect(getNotifications).toHaveBeenCalledWith('alice', expect.objectContaining({ limit: 2 }));
		expect(notesFind).not.toHaveBeenCalled();
		expect(fastRes.map((x: { id: string }) => x.id)).toEqual(['n-fast-1', 'n-fast-2']);
	});

	test('i/notifications-grouped preserves oldest id for untilId, exposes newestId for sinceId, and normalizes ascending sinceId batches', async () => {
		const storedDesc = [
			{
				id: 'a000000200',
				createdAt: '2026-12-28T10:00:05.000Z',
				type: 'reaction' as const,
				notifierId: 'bob',
				noteId: 'note1',
				reaction: '🎉',
				isDirectMessage: false,
			},
			{
				id: 'a000000100',
				createdAt: '2026-12-28T10:00:01.000Z',
				type: 'reaction' as const,
				notifierId: 'carol',
				noteId: 'note1',
				reaction: '❤️',
				isDirectMessage: false,
			},
		];

		const getNotifications = vi.fn(async (_userId: string, opts: { sinceId?: string; untilId?: string }) => {
			if (opts.sinceId && !opts.untilId) {
				return [...storedDesc]
					.reverse()
					.filter((item) => item.id > opts.sinceId!);
			}
			if (opts.untilId && !opts.sinceId) {
				return storedDesc.filter((item) => item.id < opts.untilId!);
			}
			return [...storedDesc];
		});
		const packGroupedMany = vi.fn(async (list: unknown[]) => list);
		const ep = iCoreEndpoints['i/notifications-grouped'].create({
			notificationService: {
				getNotifications,
				readAllNotification: vi.fn(),
			},
			notesRepository: { find: vi.fn().mockResolvedValue([]) },
			notificationEntityService: { packGroupedMany },
			idService: { gen: vi.fn() },
		} as never);

		const initial = await ep.exec(
			{ limit: 20, markAsRead: false, excludeDirectMessages: true },
			{ id: 'alice' } as never,
			null,
		) as Array<{ id: string; newestId?: string; createdAt: string; type: string; reactions?: Array<{ userId: string; reaction: string }>; userIds?: string[] }>;

		expect(initial).toEqual([{
			type: 'reaction:grouped',
			id: 'a000000100',
			newestId: 'a000000200',
			createdAt: '2026-12-28T10:00:05.000Z',
			noteId: 'note1',
			reactions: [
				{ userId: 'bob', reaction: '🎉' },
				{ userId: 'carol', reaction: '❤️' },
			],
		}]);

		const catchUpNone = await ep.exec(
			{ limit: 20, sinceId: initial[0]!.newestId, markAsRead: false, excludeDirectMessages: true },
			{ id: 'alice' } as never,
			null,
		);
		expect(catchUpNone).toEqual([]);

		storedDesc.unshift(
			{
				id: 'a000000600',
				createdAt: '2026-12-28T10:02:05.000Z',
				type: 'renote' as never,
				notifierId: 'erin',
				noteId: 'rn2',
				targetNoteId: 'target9',
				isDirectMessage: false,
			} as never,
			{
				id: 'a000000500',
				createdAt: '2026-12-28T10:02:01.000Z',
				type: 'renote' as never,
				notifierId: 'dave',
				noteId: 'rn1',
				targetNoteId: 'target9',
				isDirectMessage: false,
			} as never,
			{
				id: 'a000000400',
				createdAt: '2026-12-28T10:01:05.000Z',
				type: 'reaction' as const,
				notifierId: 'dave',
				noteId: 'note2',
				reaction: '👍',
				isDirectMessage: false,
			},
			{
				id: 'a000000300',
				createdAt: '2026-12-28T10:01:01.000Z',
				type: 'reaction' as const,
				notifierId: 'bob',
				noteId: 'note2',
				reaction: '🔥',
				isDirectMessage: false,
			},
		);

		const catchUpAsc = await ep.exec(
			{ limit: 20, sinceId: initial[0]!.newestId, markAsRead: false, excludeDirectMessages: true },
			{ id: 'alice' } as never,
			null,
		) as Array<{ id: string; newestId?: string; createdAt: string; type: string; noteId?: string; reactions?: Array<{ userId: string; reaction: string }>; userIds?: string[] }>;

		expect(catchUpAsc).toEqual([
			{
				type: 'reaction:grouped',
				id: 'a000000300',
				newestId: 'a000000400',
				createdAt: '2026-12-28T10:01:05.000Z',
				noteId: 'note2',
				reactions: [
					{ userId: 'dave', reaction: '👍' },
					{ userId: 'bob', reaction: '🔥' },
				],
			},
			{
				type: 'renote:grouped',
				id: 'a000000500',
				newestId: 'a000000600',
				createdAt: '2026-12-28T10:02:05.000Z',
				noteId: 'rn2',
				renoteNoteIds: ['rn2', 'rn1'],
				userIds: ['erin', 'dave'],
			},
		]);
	});

	test('i/notifications-grouped tops up full raw pages when deleted renote members reduce packed raw count below limit', async () => {
		const rawAsc = [
			{ id: 'a000000101', createdAt: '2026-12-28T10:00:01.000Z', type: 'follow' as const, notifierId: 'u1' },
			{ id: 'a000000102', createdAt: '2026-12-28T10:00:02.000Z', type: 'renote' as const, notifierId: 'u2', noteId: 'rn1', targetNoteId: 'target1', isDirectMessage: false },
			{ id: 'a000000103', createdAt: '2026-12-28T10:00:03.000Z', type: 'renote' as const, notifierId: 'u3', noteId: 'rnDeleted', targetNoteId: 'target1', isDirectMessage: false },
			{ id: 'a000000104', createdAt: '2026-12-28T10:00:04.000Z', type: 'renote' as const, notifierId: 'u4', noteId: 'rn3', targetNoteId: 'target1', isDirectMessage: false },
			{ id: 'a000000105', createdAt: '2026-12-28T10:00:05.000Z', type: 'follow' as const, notifierId: 'u5' },
		];
		const getNotifications = vi.fn(async (_userId: string, opts: { sinceId?: string; limit?: number }) => {
			return rawAsc
				.filter((item) => !opts.sinceId || item.id > opts.sinceId)
				.slice(0, opts.limit ?? 20);
		});
		const packGroupedMany = vi.fn(async (list: Array<{ id: string; type: string; renoteNoteIds?: string[]; userIds?: string[] }>) => {
			return list.map((item) => {
				if (item.type === 'renote:grouped' && item.renoteNoteIds && item.userIds) {
					const users = item.userIds
						.filter((_, idx) => item.renoteNoteIds![idx] !== 'rnDeleted')
						.map((id) => ({ id }));
					return { ...item, users };
				}
				return item;
			});
		});
		const ep = iCoreEndpoints['i/notifications-grouped'].create({
			notificationService: {
				getNotifications,
				readAllNotification: vi.fn(),
			},
			notesRepository: { find: vi.fn().mockResolvedValue([]) },
			notificationEntityService: { packGroupedMany },
			idService: { gen: vi.fn() },
		} as never);

		const res = await ep.exec(
			{ limit: 4, sinceId: 'a000000100', markAsRead: false, excludeDirectMessages: true },
			{ id: 'alice' } as never,
			null,
		) as Array<{ id: string }>;

		expect(res.map((x) => x.id)).toEqual(['a000000101', 'a000000102', 'a000000105']);

		const singleDeletedRaw = [
			{ id: 'a000000201', createdAt: '2026-12-28T10:01:01.000Z', type: 'follow' as const, notifierId: 'u1' },
			{ id: 'a000000202', createdAt: '2026-12-28T10:01:02.000Z', type: 'renote' as const, notifierId: 'u2', noteId: 'rnSingleDeleted', targetNoteId: 'targetSolo', isDirectMessage: false },
			{ id: 'a000000203', createdAt: '2026-12-28T10:01:03.000Z', type: 'follow' as const, notifierId: 'u3' },
			{ id: 'a000000204', createdAt: '2026-12-28T10:01:04.000Z', type: 'follow' as const, notifierId: 'u4' },
		];
		getNotifications.mockImplementation(async (_userId: string, opts: { sinceId?: string; limit?: number }) => {
			return singleDeletedRaw
				.filter((item) => !opts.sinceId || item.id > opts.sinceId)
				.slice(0, opts.limit ?? 20);
		});
		packGroupedMany.mockImplementation(async (list: Array<{ id: string; type: string; noteId?: string }>) => {
			return list.filter((item) => item.noteId !== 'rnSingleDeleted');
		});

		const resSingleDeleted = await ep.exec(
			{ limit: 3, sinceId: 'a000000200', markAsRead: false, excludeDirectMessages: true },
			{ id: 'alice' } as never,
			null,
		) as Array<{ id: string }>;

		expect(resSingleDeleted.map((x) => x.id)).toEqual(['a000000201', 'a000000203', 'a000000204']);
	});

	test('i/notifications tops up after packMany filters out untagged historical DM records', async () => {
		const rawDesc = [
			{ id: 'n-0002', createdAt: '2026-12-28T10:00:02.000Z', type: 'mention' as const, notifierId: 'bob', noteId: 'dm-1' },
			{ id: 'n-0001', createdAt: '2026-12-28T10:00:01.000Z', type: 'follow' as const, notifierId: 'carol' },
		];
		const getNotifications = vi.fn(async (_userId: string, opts: { untilId?: string; limit?: number }) => {
			return rawDesc
				.filter((item) => !opts.untilId || item.id < opts.untilId)
				.slice(0, opts.limit ?? 20);
		});
		const packMany = vi.fn(async (list: Array<{ id: string }>) => list.filter((item) => item.id !== 'n-0002'));
		const readAllNotification = vi.fn();
		const ep = iCoreEndpoints['i/notifications'].create({
			notificationService: { getNotifications, readAllNotification },
			notificationEntityService: { packMany },
			idService: { gen: vi.fn() },
		} as never);

		const res = await ep.exec(
			{ limit: 1, markAsRead: true, excludeDirectMessages: true },
			{ id: 'alice' } as never,
			null,
		) as Array<{ id: string }>;

		expect(res.map((x) => x.id)).toEqual(['n-0001']);
		expect(readAllNotification).toHaveBeenCalledTimes(1);

		const groupedLegacyRaw = [
			{ id: 'n-0015', createdAt: '2026-12-28T10:00:05.000Z', type: 'mention' as const, notifierId: 'bob', noteId: 'dm-4' },
			{ id: 'n-0014', createdAt: '2026-12-28T10:00:04.000Z', type: 'mention' as const, notifierId: 'bob', noteId: 'dm-3' },
			{ id: 'n-0013', createdAt: '2026-12-28T10:00:03.000Z', type: 'mention' as const, notifierId: 'bob', noteId: 'dm-2' },
			{ id: 'n-0012', createdAt: '2026-12-28T10:00:02.000Z', type: 'mention' as const, notifierId: 'bob', noteId: 'dm-1' },
			{ id: 'n-0011', createdAt: '2026-12-28T10:00:01.000Z', type: 'follow' as const, notifierId: 'carol' },
		];
		const getGroupedNotifs = vi.fn(async (_userId: string, opts: { untilId?: string; limit?: number }) => (
			groupedLegacyRaw
				.filter((item) => !opts.untilId || item.id < opts.untilId)
				.slice(0, opts.limit ?? 20)
		));
		const packGroupedMany = vi.fn(async (list: Array<{ id: string; noteId?: string }>) => (
			list.filter((item) => !item.noteId?.startsWith('dm-'))
		));
		const groupedEp = iCoreEndpoints['i/notifications-grouped'].create({
			notificationService: { getNotifications: getGroupedNotifs, readAllNotification: vi.fn() },
			notificationEntityService: { packGroupedMany },
			idService: { gen: vi.fn() },
		} as never);
		const groupedRes = await groupedEp.exec(
			{ limit: 1, markAsRead: false, excludeDirectMessages: true },
			{ id: 'alice' } as never,
			null,
		) as Array<{ id: string }>;
		expect(groupedRes.map((x) => x.id)).toEqual(['n-0011']);

		readAllNotification.mockClear();
		const packAllFiltered = vi.fn(async () => []);
		const readOnceEp = iCoreEndpoints['i/notifications'].create({
			notificationService: {
				getNotifications: vi.fn(async () => [{ id: 'n-0021', createdAt: '2026-12-28T10:00:01.000Z', type: 'mention' as const, notifierId: 'bob', noteId: 'deleted-note' }]),
				readAllNotification,
			},
			notificationEntityService: { packMany: packAllFiltered },
			idService: { gen: vi.fn() },
		} as never);
		const filteredRes = await readOnceEp.exec(
			{ limit: 1, markAsRead: true, excludeDirectMessages: true },
			{ id: 'alice' } as never,
			null,
		) as Array<{ id: string }>;
		expect(filteredRes).toEqual([]);
		expect(readAllNotification).toHaveBeenCalledTimes(1);
	});
});
