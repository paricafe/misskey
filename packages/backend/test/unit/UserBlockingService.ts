/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Test } from '@nestjs/testing';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { mockDeep, mockReset } from 'vitest-mock-extended';
import type { BlockingsRepository, ChatRoomInvitationsRepository, ChatRoomsRepository, FollowingsRepository, FollowRequestsRepository } from '@/models/_.js';
import { MiChatRoom, MiChatRoomInvitation } from '@/models/chat-game-models.js';
import { MiBlocking, MiFollowing, MiFollowRequest } from '@/models/social-models.js';
import type { MiLocalUser, MiUser } from '@/models/User.js';
import { UserBlockingService } from '@/core/UserBlockingService.js';
import { DI } from '@/di-symbols.js';
import { CacheService } from '@/core/CacheService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { UserListService } from '@/core/UserListService.js';
import { IdService } from '@/core/IdService.js';
import { QueueService } from '@/core/QueueService.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { UserWebhookService } from '@/core/UserWebhookService.js';
import { ApRendererService } from '@/core/activitypub/ApRendererService.js';
import { LoggerService } from '@/core/LoggerService.js';
import type { UserFollowingService } from '@/core/UserFollowingService.js';

describe('UserBlockingService', () => {
	let service: UserBlockingService;
	const blockings = mockDeep<BlockingsRepository>();
	const followings = mockDeep<FollowingsRepository>();
	const requests = mockDeep<FollowRequestsRepository>();
	const chatRooms = mockDeep<ChatRoomsRepository>();
	const chatRoomInvitations = mockDeep<ChatRoomInvitationsRepository>();
	const cache = mockDeep<CacheService>();
	const userEntity = mockDeep<UserEntityService>();
	const userList = mockDeep<UserListService>();
	const idService = mockDeep<IdService>();
	const queue = mockDeep<QueueService>();
	const globalEvent = mockDeep<GlobalEventService>();
	const webhook = mockDeep<UserWebhookService>();
	const loggerService = mockDeep<LoggerService>();
	const userFollowing = mockDeep<UserFollowingService>();
	const txQuery = vi.fn();

	const blocker = { id: 'u1', host: null, movedToUri: null } as MiLocalUser;
	const blockee = { id: 'u2', host: null, movedToUri: null } as MiLocalUser;

	beforeEach(async () => {
		mockReset(blockings);
		mockReset(followings);
		mockReset(requests);
		mockReset(chatRooms);
		mockReset(chatRoomInvitations);
		mockReset(cache);
		mockReset(userEntity);
		mockReset(userList);
		mockReset(idService);
		mockReset(queue);
		mockReset(globalEvent);
		mockReset(webhook);
		mockReset(loggerService);
		mockReset(userFollowing);
		txQuery.mockReset();

		loggerService.getLogger.mockReturnValue(mockDeep());
		idService.gen.mockReturnValue('gen-id');
		chatRooms.find.mockResolvedValue([]);
		chatRoomInvitations.find.mockResolvedValue([]);
		userEntity.isLocalUser.mockReturnValue(true);
		userEntity.isRemoteUser.mockReturnValue(false);
		userEntity.pack.mockResolvedValue({} as never);
		cache.userBlockingCache.delete.mockResolvedValue();
		cache.userBlockedCache.delete.mockResolvedValue();
		userList.removeMemberFromAllLists.mockResolvedValue([]);
		txQuery.mockResolvedValue([]);

		const em = {
			query: txQuery,
			getRepository: (entity: unknown): unknown => {
				if (entity === MiChatRoom) return chatRooms;
				if (entity === MiChatRoomInvitation) return chatRoomInvitations;
				if (entity === MiBlocking) return blockings;
				if (entity === MiFollowing) return followings;
				if (entity === MiFollowRequest) return requests;
				throw new Error(`Unexpected repository: ${String(entity)}`);
			},
		};
		const runTx = async (cb: (m: typeof em) => Promise<unknown>) => await cb(em);
		(blockings.manager as unknown as { transaction: typeof runTx }).transaction = vi.fn(runTx) as never;

		const module = await Test.createTestingModule({
			providers: [
				UserBlockingService,
				{ provide: ApRendererService, useValue: mockDeep<ApRendererService>() },
				{ provide: DI.blockingsRepository, useValue: blockings },
				{ provide: DI.chatRoomsRepository, useValue: chatRooms },
				{ provide: DI.chatRoomInvitationsRepository, useValue: chatRoomInvitations },
				{ provide: CacheService, useValue: cache },
				{ provide: UserEntityService, useValue: userEntity },
				{ provide: UserListService, useValue: userList },
				{ provide: IdService, useValue: idService },
				{ provide: QueueService, useValue: queue },
				{ provide: GlobalEventService, useValue: globalEvent },
				{ provide: UserWebhookService, useValue: webhook },
				{ provide: LoggerService, useValue: loggerService },
				{ provide: 'UserFollowingService', useValue: userFollowing },
			],
		}).useMocker(() => mockDeep()).compile();

		service = module.get(UserBlockingService);
		service.onModuleInit();
	});

	test('block は同一トランザクション内で双方向フォロー・申請を解除し、blocking を挿入する', async () => {
		const forwardFollowing = {
			id: 'f1', follower: blocker as MiUser, followee: blockee as MiUser, requestId: null,
		} as MiFollowing;
		requests.findOneBy.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
		followings.findOne.mockResolvedValueOnce(forwardFollowing).mockResolvedValueOnce(null);
		followings.delete.mockResolvedValueOnce({ raw: [], affected: 1 } as never);
		blockings.exists.mockResolvedValue(false);

		await service.block(blocker, blockee);

		expect(txQuery).toHaveBeenCalledWith(expect.stringContaining('pg_advisory_xact_lock'), ['user-pair:u1:u2']);
		expect(txQuery).toHaveBeenCalledWith(expect.stringContaining('GREATEST("followingCount" - 1, 0)'), [blocker.id]);
		expect(txQuery).toHaveBeenCalledWith(expect.stringContaining('GREATEST("followersCount" - 1, 0)'), [blockee.id]);
		expect(blockings.insert).toHaveBeenCalledWith(expect.objectContaining({
			blockerId: blocker.id,
			blockeeId: blockee.id,
		}));
		expect(userFollowing.finalizeUnfollow).toHaveBeenCalledWith(forwardFollowing, blocker, blockee, {
			statsUpdated: true,
			notify: true,
			silent: false,
		});
		expect(cache.userBlockingCache.delete).toHaveBeenCalledWith(blocker.id);
		expect(cache.userBlockedCache.delete).toHaveBeenCalledWith(blockee.id);
	});

	test('block 時に並行削除で following.delete が affected === 0 ならカウンタを減算しない', async () => {
		const forwardFollowing = {
			id: 'f1', follower: blocker as MiUser, followee: blockee as MiUser, requestId: null,
		} as MiFollowing;
		requests.findOneBy.mockResolvedValue(null);
		followings.findOne.mockResolvedValueOnce(forwardFollowing).mockResolvedValueOnce(null);
		followings.delete.mockResolvedValueOnce({ raw: [], affected: 0 } as never);
		blockings.exists.mockResolvedValue(false);

		await service.block(blocker, blockee);

		expect(txQuery).toHaveBeenCalledTimes(1);
		expect(userFollowing.finalizeUnfollow).not.toHaveBeenCalled();
	});

	test('unblock は affected === 0 の場合キャッシュ更新・AP Undo を行わない', async () => {
		blockings.findOneBy.mockResolvedValue({ id: 'b1', blockerId: blocker.id, blockeeId: blockee.id } as MiBlocking);
		blockings.delete.mockResolvedValue({ raw: [], affected: 0 } as never);

		await service.unblock(blocker, blockee);

		expect(cache.userBlockingCache.delete).not.toHaveBeenCalled();
		expect(queue.deliver).not.toHaveBeenCalled();
	});

	test('rolls back without cache changes or notifications when room cleanup fails', async () => {
		chatRooms.find.mockResolvedValueOnce([{ id: 'room' }] as never);
		chatRoomInvitations.find.mockResolvedValueOnce([{ id: 'inv-1', roomId: 'room' }] as never);
		chatRoomInvitations.delete.mockRejectedValueOnce(new Error('invitation cleanup failed'));
		await expect(service.block(blocker, blockee)).rejects.toThrow('invitation cleanup failed');
		await expect(blockings.manager.transaction.mock.results[0].value).rejects.toThrow('invitation cleanup failed');
		expect(cache.userBlockingCache.delete).not.toHaveBeenCalled();
		expect(globalEvent.publishInternalEvent).not.toHaveBeenCalled();
		expect(userList.notifyMemberRemoved).not.toHaveBeenCalled();
	});

	test('keeps cache invalidation and federation independent after commit', async () => {
		userList.removeMemberFromAllLists.mockResolvedValue(['list']);
		userList.notifyMemberRemoved.mockRejectedValue(new Error('list event failed'));
		cache.userBlockingCache.delete.mockRejectedValue(new Error('cache unavailable'));
		globalEvent.publishInternalEvent.mockRejectedValueOnce(new Error('disconnected')).mockResolvedValueOnce(1);
		userEntity.isRemoteUser.mockReturnValue(true);
		await expect(service.block(blocker, { ...blockee, host: 'remote.test', inbox: 'https://remote.test/inbox' } as MiUser)).resolves.toBeUndefined();
		expect(cache.userBlockedCache.delete).toHaveBeenCalledWith(blockee.id);
		expect(globalEvent.publishInternalEvent).toHaveBeenCalledTimes(2);
		expect(queue.deliver).toHaveBeenCalledTimes(1);
		expect(loggerService.getLogger.mock.results[0].value.error).toHaveBeenCalled();
	});
});
