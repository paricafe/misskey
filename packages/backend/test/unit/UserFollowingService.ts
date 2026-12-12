/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Test } from '@nestjs/testing';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { mockDeep, mockReset } from 'vitest-mock-extended';
import type { BlockingsRepository, FollowingsRepository, FollowRequestsRepository, MiMeta, UserProfilesRepository, UsersRepository } from '@/models/_.js';
import { MiBlocking, MiFollowing, MiFollowRequest } from '@/models/social-models.js';
import { MiUser, type MiLocalUser, type MiRemoteUser } from '@/models/User.js';
import { IdentifiableError } from '@/misc/identifiable-error.js';
import type { Config } from '@/config.js';
import { UserFollowingService } from '@/core/UserFollowingService.js';
import { DI } from '@/di-symbols.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { IdService } from '@/core/IdService.js';
import { ApRendererService } from '@/core/activitypub/ApRendererService.js';
import { QueueService } from '@/core/QueueService.js';
import { UtilityService } from '@/core/UtilityService.js';
import { CacheService } from '@/core/CacheService.js';
import type { UserBlockingService } from '@/core/UserBlockingService.js';

describe('鍵解除時のフォローリクエスト承認', () => {
	let service: UserFollowingService;
	const users = mockDeep<UsersRepository>();
	const profiles = mockDeep<UserProfilesRepository>();
	const requests = mockDeep<FollowRequestsRepository>();
	const followings = mockDeep<FollowingsRepository>();
	const userEntity = mockDeep<UserEntityService>();
	const idService = mockDeep<IdService>();
	const receiver = { id: 'receiver', host: null, uri: null, inbox: null, sharedInbox: null };
	const follower = { id: 'follower', host: null } as MiUser;
	const unexpectedError = new Error('DB error');
	const createdAt = new Date();

	beforeEach(async () => {
		mockReset(users);
		mockReset(profiles);
		mockReset(requests);
		mockReset(followings);
		mockReset(userEntity);
		mockReset(idService);
		const module = await Test.createTestingModule({
			providers: [
				UserFollowingService,
				{ provide: DI.usersRepository, useValue: users },
				{ provide: DI.userProfilesRepository, useValue: profiles },
				{ provide: DI.followRequestsRepository, useValue: requests },
				{ provide: DI.followingsRepository, useValue: followings as unknown }, // 型推論が TS2590 (union type too complex) になるため unknown にする
				{ provide: UserEntityService, useValue: userEntity },
				{ provide: IdService, useValue: idService },
			],
		}).useMocker(() => mockDeep()).compile();
		service = module.get(UserFollowingService);
		requests.find.mockResolvedValue([
			{ followerId: 'first', follower }, { followerId: 'second', follower },
		] as Awaited<ReturnType<FollowRequestsRepository['find']>>);
		profiles.findOneByOrFail.mockResolvedValue({} as Awaited<ReturnType<UserProfilesRepository['findOneByOrFail']>>);
		userEntity.isRemoteUser.mockReturnValue(false);
		idService.parse.mockReturnValue({ date: createdAt } as ReturnType<IdService['parse']>);
	});

	test('処理中に削除された相手をスキップし、残りのリクエストを処理する', async () => {
		requests.find.mockResolvedValue([
			{ followerId: 'first', follower: null }, { followerId: 'second', follower },
		] as Awaited<ReturnType<FollowRequestsRepository['find']>>);
		requests.findOneBy.mockRejectedValue(unexpectedError);
		await expect(service.acceptAllFollowRequests(receiver)).rejects.toBe(unexpectedError);
	});

	test('処理中に取り消されたリクエストをスキップし、残りの想定外エラーは伝播する', async () => {
		requests.findOneBy.mockResolvedValueOnce(null).mockRejectedValueOnce(unexpectedError);
		await expect(service.acceptAllFollowRequests(receiver)).rejects.toBe(unexpectedError);
	});

	test.each([false, true])('複数の申請者とフォロー済みの相手を一括取得し、自動承認の対象だけを承認する（リモート: %s）', async remote => {
		const host = remote ? 'example.com' : null;
		const followed = { id: 'first', host } as MiUser;
		const pending = { id: 'second', host } as MiUser;
		requests.find.mockResolvedValue([
			{ followerId: followed.id, follower: followed }, { followerId: pending.id, follower: pending },
		] as Awaited<ReturnType<FollowRequestsRepository['find']>>);
		profiles.findOneByOrFail.mockResolvedValue({
			followApprovalLocalSeconds: remote ? 0 : 43200,
			followApprovalRemoteSeconds: remote ? 43200 : 0,
			autoAcceptFollowed: true,
		} as Awaited<ReturnType<UserProfilesRepository['findOneByOrFail']>>);
		userEntity.isRemoteUser.mockReturnValue(remote);
		followings.find.mockResolvedValue([{ followeeId: followed.id }] as Awaited<ReturnType<FollowingsRepository['find']>>);
		const accept = vi.spyOn(service, 'acceptFollowRequest').mockResolvedValue();

		await service.acceptAllFollowRequests(receiver);

		expect(accept).toHaveBeenCalledExactlyOnceWith(receiver, followed);
		expect(requests.find).toHaveBeenCalledTimes(1);
		expect(followings.find).toHaveBeenCalledTimes(1);
		expect(followings.exists).not.toHaveBeenCalled();
		expect(users.findOneBy).not.toHaveBeenCalled();
	});
});

describe('Undo / Reject が元の Follow アクティビティの ID を参照する', () => {
	const LOCAL_URL = 'https://local.example';
	const REMOTE_FOLLOW_ID = 'https://remote.example/follows/1';

	let service: UserFollowingService;
	const users = mockDeep<UsersRepository>();
	const profiles = mockDeep<UserProfilesRepository>();
	const requests = mockDeep<FollowRequestsRepository>();
	const followings = mockDeep<FollowingsRepository>();
	const blockings = mockDeep<BlockingsRepository>();
	const userEntity = mockDeep<UserEntityService>();
	const idService = mockDeep<IdService>();
	const utility = mockDeep<UtilityService>();
	const queue = mockDeep<QueueService>();
	const cache = mockDeep<CacheService>();
	const blocking = mockDeep<UserBlockingService>();
	const txQuery = vi.fn();

	const localUser = {
		id: 'local', host: null, uri: null, inbox: null, sharedInbox: null, movedToUri: null,
	} as MiLocalUser;
	const remoteUser = {
		id: 'remote', host: 'remote.example', uri: 'https://remote.example/users/remote', inbox: 'https://remote.example/inbox', sharedInbox: null, movedToUri: null,
	} as MiRemoteUser;

	/** 最後に配送されたアクティビティ */
	function lastDelivered() {
		const content = queue.deliver.mock.lastCall?.[1];
		return content as unknown as { type: string; id?: string; object: { type: string; id?: string } } | undefined;
	}

	beforeEach(async () => {
		mockReset(users);
		mockReset(profiles);
		mockReset(requests);
		mockReset(followings);
		mockReset(blockings);
		mockReset(userEntity);
		mockReset(idService);
		mockReset(utility);
		mockReset(queue);
		mockReset(cache);
		mockReset(blocking);
		txQuery.mockReset();

		const em = {
			query: txQuery,
			getRepository: (entity: unknown): unknown => {
				if (entity === MiFollowing) return followings;
				if (entity === MiFollowRequest) return requests;
				if (entity === MiBlocking) return blockings;
				if (entity === MiUser) return users;
				throw new Error(`Unexpected repository: ${String(entity)}`);
			},
		};
		const runTx = async (cb: (m: typeof em) => Promise<unknown>) => await cb(em);
		(followings.manager as unknown as { transaction: typeof runTx }).transaction = vi.fn(runTx) as never;
		(requests.manager as unknown as { transaction: typeof runTx }).transaction = vi.fn(runTx) as never;
		txQuery.mockResolvedValue([]);
		blockings.exists.mockResolvedValue(false);
		followings.exists.mockResolvedValue(false);
		followings.delete.mockResolvedValue({ raw: [], affected: 1 } as never);
		requests.delete.mockResolvedValue({ raw: [], affected: 1 } as never);

		const module = await Test.createTestingModule({
			providers: [
				UserFollowingService,
				ApRendererService,
				{ provide: DI.config, useValue: { url: LOCAL_URL } as Config },
				{ provide: DI.meta, useValue: { enableStatsForFederatedInstances: false } as MiMeta },
				{ provide: DI.usersRepository, useValue: users },
				{ provide: DI.userProfilesRepository, useValue: profiles },
				{ provide: DI.followRequestsRepository, useValue: requests },
				{ provide: DI.followingsRepository, useValue: followings as unknown }, // 型推論が TS2590 (union type too complex) になるため unknown にする
				{ provide: UserEntityService, useValue: userEntity },
				{ provide: IdService, useValue: idService },
				{ provide: UtilityService, useValue: utility },
				{ provide: QueueService, useValue: queue },
				{ provide: CacheService, useValue: cache },
				{ provide: 'UserBlockingService', useValue: blocking },
			],
		}).useMocker(() => mockDeep()).compile();
		service = module.get(UserFollowingService);
		service.onModuleInit();

		userEntity.isLocalUser.mockImplementation(((user: { host: string | null }) => user.host == null) as never);
		userEntity.isRemoteUser.mockImplementation(((user: { host: string | null }) => user.host != null) as never);
		userEntity.genLocalUserUri.mockImplementation(id => `${LOCAL_URL}/users/${id}`);
		userEntity.getUserUri.mockImplementation(user => user.host == null ? `${LOCAL_URL}/users/${user.id}` : user.uri);
		userEntity.pack.mockResolvedValue({} as never);
		utility.isUriLocal.mockImplementation(uri => uri.startsWith(`${LOCAL_URL}/`));
		users.findOneByOrFail.mockResolvedValue({ movedToUri: null } as MiUser);
		profiles.findOneByOrFail.mockResolvedValue({
			followApprovalLocalSeconds: 0,
			followApprovalRemoteSeconds: 0,
			carefulBot: false,
			autoAcceptFollowed: false,
		} as never);
		idService.parse.mockReturnValue({ date: new Date() } as never);
		followings.insert.mockResolvedValue({} as never);
		cache.userProfileCache.fetch.mockResolvedValue({ followedMessage: null } as never);
		cache.userFollowingsCache.delete.mockResolvedValue();
	});

	describe('フォロー関係の成立', () => {
		test('ローカル → リモートのフォローリクエストが承認されたとき、送信した Follow の ID を保存する', async () => {
			requests.findOneBy.mockResolvedValue({ id: 'req1', requestId: null, withReplies: false } as MiFollowRequest);

			await service.acceptFollowRequest(remoteUser, localUser);

			expect(followings.insert).toHaveBeenCalledWith(expect.objectContaining({ requestId: `${LOCAL_URL}/follows/req1` }));
		});

		test('リモート → ローカルのフォローリクエストを承認したとき、受信した Follow の ID を保存する', async () => {
			requests.findOneBy.mockResolvedValue({ id: 'req1', requestId: REMOTE_FOLLOW_ID, withReplies: false } as MiFollowRequest);

			await service.acceptFollowRequest(localUser, remoteUser);

			expect(followings.insert).toHaveBeenCalledWith(expect.objectContaining({ requestId: REMOTE_FOLLOW_ID }));
		});

		test('フォロー済みのリモートユーザーから再度 Follow を受け取ったとき、保存する Follow の ID を更新する', async () => {
			const newFollowId = 'https://remote.example/follows/2';
			users.findOneByOrFail.mockResolvedValueOnce(remoteUser).mockResolvedValueOnce(localUser);
			blocking.checkBlocked.mockResolvedValue(false);
			followings.exists.mockResolvedValue(true);

			await service.follow(remoteUser, localUser, { requestId: newFollowId });

			expect(followings.update).toHaveBeenCalledWith({ followerId: remoteUser.id, followeeId: localUser.id }, { requestId: newFollowId });
			expect(lastDelivered()?.type).toBe('Accept');
			expect(lastDelivered()?.object.id).toBe(newFollowId);
		});
	});

	describe('フォロー解除', () => {
		test('リモートユーザーのフォローを解除したときの Undo は、送信した Follow の ID を参照する', async () => {
			followings.findOne.mockResolvedValue({
				id: 'following1', follower: localUser, followee: remoteUser, requestId: `${LOCAL_URL}/follows/req1`,
			} as MiFollowing);

			await service.unfollow(localUser, remoteUser);

			expect(lastDelivered()?.type).toBe('Undo');
			expect(lastDelivered()?.object.id).toBe(`${LOCAL_URL}/follows/req1`);
			// Undo 自体の ID もフォローごとに一意になる
			expect(lastDelivered()?.id).toBe(`${LOCAL_URL}/follows/req1/undo`);
		});

		test('does not report a committed unfollow as failed if delivery cannot be queued', async () => {
			followings.findOne.mockResolvedValue({
				id: 'following1', follower: localUser, followee: remoteUser, requestId: null,
			} as MiFollowing);
			queue.deliver.mockRejectedValueOnce(new Error('queue unavailable'));
			await expect(service.unfollow(localUser, remoteUser)).resolves.toBeUndefined();
			expect(queue.deliver).toHaveBeenCalledTimes(1);
		});

		test('Follow の ID が保存されていないフォロー関係では、従来の ID にフォールバックする', async () => {
			followings.findOne.mockResolvedValue({
				id: 'following1', follower: localUser, followee: remoteUser, requestId: null,
			} as MiFollowing);

			await service.unfollow(localUser, remoteUser);

			expect(lastDelivered()?.type).toBe('Undo');
			expect(lastDelivered()?.object.id).toBe(`${LOCAL_URL}/follows/${localUser.id}/${remoteUser.id}`);
		});

		test('リモートユーザーからのフォロー関係を解除したときの Reject は、受信した Follow の ID を参照する', async () => {
			followings.findOne.mockResolvedValue({
				id: 'following1', follower: remoteUser, followee: localUser, requestId: REMOTE_FOLLOW_ID,
			} as MiFollowing);

			await service.unfollow(remoteUser, localUser);

			expect(lastDelivered()?.type).toBe('Reject');
			expect(lastDelivered()?.object.id).toBe(REMOTE_FOLLOW_ID);
		});

		test('並行 unblock/unfollow 等で affected === 0 のときはカウンタを減算しない', async () => {
			followings.findOne.mockResolvedValue({
				id: 'following1', follower: localUser, followee: remoteUser, requestId: null,
			} as MiFollowing);
			followings.delete.mockResolvedValue({ raw: [], affected: 0 } as never);

			await service.unfollow(localUser, remoteUser);

			expect(txQuery).toHaveBeenCalledTimes(1); // advisory lock のみ
			expect(txQuery).toHaveBeenCalledWith(expect.stringContaining('pg_advisory_xact_lock'), [expect.any(String)]);
			expect(cache.userFollowingsCache.delete).not.toHaveBeenCalled();
			expect(queue.deliver).not.toHaveBeenCalled();
		});

		test('deleted row が affected === 1 のときは GREATEST(..., 0) で非負減算する', async () => {
			followings.findOne.mockResolvedValue({
				id: 'following1', follower: localUser, followee: remoteUser, requestId: null,
			} as MiFollowing);

			await service.unfollow(localUser, remoteUser);

			expect(txQuery).toHaveBeenCalledWith(expect.stringContaining('GREATEST("followingCount" - 1, 0)'), [localUser.id]);
			expect(txQuery).toHaveBeenCalledWith(expect.stringContaining('GREATEST("followersCount" - 1, 0)'), [remoteUser.id]);
		});

		test('キャッシュ未反映のブロックが DB トランザクション内で検出された場合はフォローを拒否する', async () => {
			const otherLocal = { ...localUser, id: 'local2' } as MiLocalUser;
			users.findOneByOrFail.mockResolvedValueOnce(localUser).mockResolvedValueOnce(otherLocal);
			blocking.checkBlocked.mockResolvedValue(false);
			blockings.exists.mockResolvedValueOnce(false).mockResolvedValueOnce(true);

			await expect(service.follow(localUser, otherLocal)).rejects.toMatchObject({
				constructor: IdentifiableError,
				id: '3338392a-f764-498d-8855-db939dcf8c48',
			});
			expect(followings.insert).not.toHaveBeenCalled();
		});

		test('リモートからの Follow が DB トランザクション内で被ブロックを検出した場合は Reject を配送する', async () => {
			users.findOneByOrFail.mockResolvedValueOnce(remoteUser).mockResolvedValueOnce(localUser);
			blocking.checkBlocked.mockResolvedValue(false);
			blockings.exists.mockResolvedValueOnce(false).mockResolvedValueOnce(true);

			await service.follow(remoteUser, localUser, { requestId: REMOTE_FOLLOW_ID });

			expect(followings.insert).not.toHaveBeenCalled();
			expect(lastDelivered()?.type).toBe('Reject');
			expect(lastDelivered()?.object.id).toBe(REMOTE_FOLLOW_ID);
		});
	});

	test('フォローリクエストを取り消したときの Undo は、送信した Follow の ID を参照する', async () => {
		requests.findOneBy.mockResolvedValue({ id: 'req1', requestId: null } as MiFollowRequest);

		await service.cancelFollowRequest(remoteUser, localUser);

		expect(lastDelivered()?.type).toBe('Undo');
		expect(lastDelivered()?.object.id).toBe(`${LOCAL_URL}/follows/req1`);
	});

	test('フォロワーを解除したときの Reject は、受信した Follow の ID を参照する', async () => {
		requests.findOneBy.mockResolvedValue(null);
		followings.findOneBy.mockResolvedValue({ requestId: REMOTE_FOLLOW_ID } as MiFollowing);
		followings.findOne.mockResolvedValue({
			id: 'following1', follower: remoteUser, followee: localUser, requestId: REMOTE_FOLLOW_ID,
		} as MiFollowing);

		await service.rejectFollow(localUser, remoteUser);

		expect(cache.userFollowingsCache.delete).toHaveBeenCalledWith(remoteUser.id);
		// Reject の配送は await されないため、配送されるまで待つ
		await vi.waitFor(() => expect(queue.deliver).toHaveBeenCalled());
		expect(lastDelivered()?.type).toBe('Reject');
		expect(lastDelivered()?.object.id).toBe(REMOTE_FOLLOW_ID);
	});

	test('リモートから Reject を受信したとき、フォロワーの userFollowingsCache を同期的に削除する', async () => {
		requests.findOneBy.mockResolvedValue(null);
		followings.findOne.mockResolvedValue({
			id: 'following1', follower: localUser, followee: remoteUser, requestId: REMOTE_FOLLOW_ID,
		} as MiFollowing);

		await service.remoteReject(remoteUser, localUser);

		expect(followings.delete).toHaveBeenCalledWith('following1');
		expect(cache.userFollowingsCache.delete).toHaveBeenCalledWith(localUser.id);
	});
});
