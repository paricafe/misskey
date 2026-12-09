/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Test } from '@nestjs/testing';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { mockDeep, mockReset } from 'vitest-mock-extended';
import type { BlockingsRepository, ChatRoomInvitationsRepository, ChatRoomsRepository, FollowingsRepository, FollowRequestsRepository } from '@/models/_.js';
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
		userEntity.isLocalUser.mockReturnValue(true);
		userEntity.isRemoteUser.mockReturnValue(false);
		userEntity.pack.mockResolvedValue({} as never);
		cache.userBlockingCache.refresh.mockResolvedValue();
		cache.userBlockedCache.refresh.mockResolvedValue();
		userList.removeMemberFromAllLists.mockResolvedValue();
		txQuery.mockResolvedValue([]);

		const em = {
			query: txQuery,
			getRepository: (entity: unknown): unknown => {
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
				ApRendererService,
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
		expect(cache.userBlockingCache.refresh).toHaveBeenCalledWith(blocker.id);
		expect(cache.userBlockedCache.refresh).toHaveBeenCalledWith(blockee.id);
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

		expect(cache.userBlockingCache.refresh).not.toHaveBeenCalled();
		expect(queue.deliver).not.toHaveBeenCalled();
	});
});
