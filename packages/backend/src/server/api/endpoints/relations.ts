/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import ms from 'ms';
import { IdentifiableError } from '@/misc/identifiable-error.js';
import { err, p, s } from '@/misc/schema-dsl.js';
import { defineEndpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';

export const relationsEndpoints = {
	'blocking/create': defineEndpoint({
		tags: ['account'],
		limit: {
			duration: ms('1hour'),
			max: 20,
		},
		requireCredential: true,
		kind: 'write:blocks',
		errors: {
			noSuchUser: err('NO_SUCH_USER', 'No such user.', '7cc4f851-e2f1-4621-9633-ec9e1d00c01e'),
			blockeeIsYourself: err('BLOCKEE_IS_YOURSELF', 'Blockee is yourself.', '88b19138-f28d-42c0-8499-6a31bbd0fdc6'),
			alreadyBlocking: err('ALREADY_BLOCKING', 'You are already blocking that user.', '787fed64-acb9-464a-82eb-afbd745b9614'),
		},
		res: s.ref('UserDetailedNotMe'),
	}, p.obj({ userId: p.id() }, ['userId']), async (ps, me, ctx, ext) => {
		const blocker = await ctx.usersRepository.findOneByOrFail({ id: me.id });

		if (me.id === ps.userId) {
			throw new ApiError(ext.errors.blockeeIsYourself);
		}

		const blockee = await ctx.getterService.getUser(ps.userId).catch(err => {
			if (err.id === '15348ddd-432d-49c2-8a5a-8069753becff') throw new ApiError(ext.errors.noSuchUser);
			throw err;
		});

		const exist = await ctx.blockingsRepository.exists({
			where: {
				blockerId: blocker.id,
				blockeeId: blockee.id,
			},
		});

		if (exist) {
			throw new ApiError(ext.errors.alreadyBlocking);
		}

		await ctx.userBlockingService.block(blocker, blockee);

		return await ctx.userEntityService.pack(blockee.id, blocker, {
			schema: 'UserDetailedNotMe',
		});
	}),
	'blocking/delete': defineEndpoint({
		tags: ['account'],
		limit: {
			duration: ms('1hour'),
			max: 100,
		},
		requireCredential: true,
		kind: 'write:blocks',
		errors: {
			noSuchUser: err('NO_SUCH_USER', 'No such user.', '8621d8bf-c358-4303-a066-5ea78610eb3f'),
			blockeeIsYourself: err('BLOCKEE_IS_YOURSELF', 'Blockee is yourself.', '06f6fac6-524b-473c-a354-e97a40ae6eac'),
			notBlocking: err('NOT_BLOCKING', 'You are not blocking that user.', '291b2efa-60c6-45c0-9f6a-045c8f9b02cd'),
		},
		res: s.ref('UserDetailedNotMe'),
	}, p.obj({ userId: p.id() }, ['userId']), async (ps, me, ctx, ext) => {
		const blocker = await ctx.usersRepository.findOneByOrFail({ id: me.id });

		if (me.id === ps.userId) {
			throw new ApiError(ext.errors.blockeeIsYourself);
		}

		const blockee = await ctx.getterService.getUser(ps.userId).catch(err => {
			if (err.id === '15348ddd-432d-49c2-8a5a-8069753becff') throw new ApiError(ext.errors.noSuchUser);
			throw err;
		});

		const exist = await ctx.blockingsRepository.exists({
			where: {
				blockerId: blocker.id,
				blockeeId: blockee.id,
			},
		});

		if (!exist) {
			throw new ApiError(ext.errors.notBlocking);
		}

		await ctx.userBlockingService.unblock(blocker, blockee);

		return await ctx.userEntityService.pack(blockee.id, blocker, {
			schema: 'UserDetailedNotMe',
		});
	}),
	'blocking/list': defineEndpoint({
		tags: ['account'],
		requireCredential: true,
		kind: 'read:blocks',
		res: s.arr(s.ref('Blocking')),
	}, p.paged({}, [], 30), async (ps, me, ctx) => {
		const query = ctx.queryService.makePaginationQuery(ctx.blockingsRepository.createQueryBuilder('blocking'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere('blocking.blockerId = :meId', { meId: me.id });

		const blockings = await query
			.limit(ps.limit)
			.getMany();

		return await ctx.blockingEntityService.packMany(blockings, me);
	}),
	'following/create': defineEndpoint({
		tags: ['following', 'users'],
		limit: {
			duration: ms('1hour'),
			max: 100,
		},
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:following',
		errors: {
			noSuchUser: err('NO_SUCH_USER', 'No such user.', 'fcd2eef9-a9b2-4c4f-8624-038099e90aa5'),
			followeeIsYourself: err('FOLLOWEE_IS_YOURSELF', 'Followee is yourself.', '26fbe7bb-a331-4857-af17-205b426669a9'),
			alreadyFollowing: err('ALREADY_FOLLOWING', 'You are already following that user.', '35387507-38c7-4cb9-9197-300b93783fa0'),
			blocking: err('BLOCKING', 'You are blocking that user.', '4e2206ec-aa4f-4960-b865-6c23ac38e2d9'),
			blocked: err('BLOCKED', 'You are blocked by that user.', 'c4ab57cc-4e41-45e9-bfd9-584f61e35ce0'),
		},
		res: s.ref('UserLite'),
	}, p.obj({ userId: p.id(), withReplies: p.bool() }, ['userId']), async (ps, me, ctx, ext) => {
		const follower = me;

		if (me.id === ps.userId) {
			throw new ApiError(ext.errors.followeeIsYourself);
		}

		const followee = await ctx.getterService.getUser(ps.userId).catch(err => {
			if (err.id === '15348ddd-432d-49c2-8a5a-8069753becff') throw new ApiError(ext.errors.noSuchUser);
			throw err;
		});

		try {
			await ctx.userFollowingService.follow(follower, followee, { withReplies: ps.withReplies });
		} catch (e) {
			if (e instanceof IdentifiableError) {
				if (e.id === 'ec3f65c0-a9d1-47d9-8791-b2e7b9dcdced') throw new ApiError(ext.errors.alreadyFollowing);
				if (e.id === '710e8fb0-b8c3-4922-be49-d5d93d8e6a6e') throw new ApiError(ext.errors.blocking);
				if (e.id === '3338392a-f764-498d-8855-db939dcf8c48') throw new ApiError(ext.errors.blocked);
			}
			throw e;
		}

		return await ctx.userEntityService.pack(followee.id, me);
	}),
	'following/delete': defineEndpoint({
		tags: ['following', 'users'],
		limit: {
			duration: ms('1hour'),
			max: 100,
		},
		requireCredential: true,
		kind: 'write:following',
		errors: {
			noSuchUser: err('NO_SUCH_USER', 'No such user.', '5b12c78d-2b28-4dca-99d2-f56139b42ff8'),
			followeeIsYourself: err('FOLLOWEE_IS_YOURSELF', 'Followee is yourself.', 'd9e400b9-36b0-4808-b1d8-79e707f1296c'),
			notFollowing: err('NOT_FOLLOWING', 'You are not following that user.', '5dbf82f5-c92b-40b1-87d1-6c8c0741fd09'),
		},
		res: s.ref('UserLite'),
	}, p.obj({ userId: p.id() }, ['userId']), async (ps, me, ctx, ext) => {
		const follower = me;

		if (me.id === ps.userId) {
			throw new ApiError(ext.errors.followeeIsYourself);
		}

		const followee = await ctx.getterService.getUser(ps.userId).catch(err => {
			if (err.id === '15348ddd-432d-49c2-8a5a-8069753becff') throw new ApiError(ext.errors.noSuchUser);
			throw err;
		});

		const exist = await ctx.followingsRepository.exists({
			where: {
				followerId: follower.id,
				followeeId: followee.id,
			},
		});

		if (!exist) {
			throw new ApiError(ext.errors.notFollowing);
		}

		await ctx.userFollowingService.unfollow(follower, followee);

		return await ctx.userEntityService.pack(followee.id, me);
	}),
	'following/invalidate': defineEndpoint({
		tags: ['following', 'users'],
		limit: {
			duration: ms('1hour'),
			max: 100,
		},
		requireCredential: true,
		kind: 'write:following',
		errors: {
			noSuchUser: err('NO_SUCH_USER', 'No such user.', 'b77e6ae6-a3e5-40da-9cc8-c240115479cc'),
			followerIsYourself: err('FOLLOWER_IS_YOURSELF', 'Follower is yourself.', '07dc03b9-03da-422d-885b-438313707662'),
			notFollowing: err('NOT_FOLLOWING', 'The other use is not following you.', '918faac3-074f-41ae-9c43-ed5d2946770d'),
		},
		res: s.ref('UserLite'),
	}, p.obj({ userId: p.id() }, ['userId']), async (ps, me, ctx, ext) => {
		const followee = me;

		if (me.id === ps.userId) {
			throw new ApiError(ext.errors.followerIsYourself);
		}

		const follower = await ctx.getterService.getUser(ps.userId).catch(err => {
			if (err.id === '15348ddd-432d-49c2-8a5a-8069753becff') throw new ApiError(ext.errors.noSuchUser);
			throw err;
		});

		const exist = await ctx.followingsRepository.findOneBy({
			followerId: follower.id,
			followeeId: followee.id,
		});

		if (exist == null) {
			throw new ApiError(ext.errors.notFollowing);
		}

		await ctx.userFollowingService.unfollow(follower, followee);

		return await ctx.userEntityService.pack(follower.id, me);
	}),
	'following/list': defineEndpoint({
		tags: ['users'],
		requireCredential: true,
		kind: 'read:following',
		description: 'List of following users',
		res: s.arr(s.ref('Following')),
	}, p.paged({ notification: p.bool({ default: false }) }), async (ps, me, ctx) => {
		const query = ctx.queryService.makePaginationQuery(ctx.followingsRepository.createQueryBuilder('following'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere('following.followerId = :userId', { userId: me.id });

		if (ps.notification) {
			query.andWhere('following.notify IS NOT NULL');
		}

		query.innerJoinAndSelect('following.followee', 'followee');

		const followings = await query
			.limit(ps.limit)
			.getMany();

		return await ctx.followingEntityService.packMany(followings, me, { populateFollowee: true });
	}),
	'following/requests/accept': defineEndpoint({
		tags: ['following', 'account'],
		requireCredential: true,
		kind: 'write:following',
		errors: {
			noSuchUser: err('NO_SUCH_USER', 'No such user.', '66ce1645-d66c-46bb-8b79-96739af885bd'),
			noFollowRequest: err('NO_FOLLOW_REQUEST', 'No follow request.', 'bcde4f8b-0913-4614-8881-614e522fb041'),
		},
	}, p.obj({ userId: p.id() }, ['userId']), async (ps, me, ctx, ext) => {
		const follower = await ctx.getterService.getUser(ps.userId).catch(err => {
			if (err.id === '15348ddd-432d-49c2-8a5a-8069753becff') throw new ApiError(ext.errors.noSuchUser);
			throw err;
		});

		await ctx.userFollowingService.acceptFollowRequest(me, follower).catch(err => {
			if (err.id === '8884c2dd-5795-4ac9-b27e-6a01d38190f9') throw new ApiError(ext.errors.noFollowRequest);
			throw err;
		});

		return;
	}),
	'following/requests/cancel': defineEndpoint({
		tags: ['following', 'account'],
		requireCredential: true,
		kind: 'write:following',
		errors: {
			noSuchUser: err('NO_SUCH_USER', 'No such user.', '4e68c551-fc4c-4e46-bb41-7d4a37bf9dab'),
			followRequestNotFound: err('FOLLOW_REQUEST_NOT_FOUND', 'Follow request not found.', '089b125b-d338-482a-9a09-e2622ac9f8d4'),
		},
		res: s.ref('UserLite'),
	}, p.obj({ userId: p.id() }, ['userId']), async (ps, me, ctx, ext) => {
		const followee = await ctx.getterService.getUser(ps.userId).catch(err => {
			if (err.id === '15348ddd-432d-49c2-8a5a-8069753becff') throw new ApiError(ext.errors.noSuchUser);
			throw err;
		});

		try {
			await ctx.userFollowingService.cancelFollowRequest(followee, me);
		} catch (err) {
			if (err instanceof IdentifiableError) {
				if (err.id === '17447091-ce07-46dd-b331-c1fd4f15b1e7') throw new ApiError(ext.errors.followRequestNotFound);
			}
			throw err;
		}

		return await ctx.userEntityService.pack(followee.id, me);
	}),
	'following/requests/list': defineEndpoint({
		tags: ['following', 'account'],
		requireCredential: true,
		kind: 'read:following',
		res: s.arr(s.obj({ id: s.id(), follower: s.ref('UserLite'), followee: s.ref('UserLite') })),
	}, p.paged({}, []), async (ps, me, ctx) => {
		const query = ctx.queryService.makePaginationQuery(ctx.followRequestsRepository.createQueryBuilder('request'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere('request.followeeId = :meId', { meId: me.id });

		const requests = await query
			.limit(ps.limit)
			.getMany();

		return await ctx.followRequestEntityService.packMany(requests, me);
	}),
	'following/requests/reject': defineEndpoint({
		tags: ['following', 'account'],
		requireCredential: true,
		kind: 'write:following',
		errors: { noSuchUser: err('NO_SUCH_USER', 'No such user.', 'abc2ffa6-25b2-4380-ba99-321ff3a94555') },
	}, p.obj({ userId: p.id() }, ['userId']), async (ps, me, ctx, ext) => {
		const follower = await ctx.getterService.getUser(ps.userId).catch(err => {
			if (err.id === '15348ddd-432d-49c2-8a5a-8069753becff') throw new ApiError(ext.errors.noSuchUser);
			throw err;
		});

		await ctx.userFollowingService.rejectFollowRequest(me, follower);

		return;
	}),
	'following/requests/sent': defineEndpoint({
		tags: ['following', 'account'],
		requireCredential: true,
		kind: 'read:following',
		res: s.arr(s.obj({ id: s.id(), follower: s.ref('UserLite'), followee: s.ref('UserLite') })),
	}, p.paged({}, []), async (ps, me, ctx) => {
		const query = ctx.queryService.makePaginationQuery(ctx.followRequestsRepository.createQueryBuilder('request'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere('request.followerId = :meId', { meId: me.id });

		const requests = await query
			.limit(ps.limit)
			.getMany();

		return await ctx.followRequestEntityService.packMany(requests, me);
	}),
	'following/update-all': defineEndpoint({
		tags: ['following', 'users'],
		limit: {
			duration: ms('1hour'),
			max: 10,
		},
		requireCredential: true,
		kind: 'write:following',
	}, p.obj({ notify: p.en(['normal', 'none']), withReplies: p.bool() }), async (ps, me, ctx) => {
		await ctx.followingsRepository.update({
			followerId: me.id,
		}, {
			notify: ps.notify != null ? (ps.notify === 'none' ? null : ps.notify) : undefined,
			withReplies: ps.withReplies != null ? ps.withReplies : undefined,
		});

		return;
	}),
	'following/update': defineEndpoint({
		tags: ['following', 'users'],
		limit: {
			duration: ms('1hour'),
			max: 100,
		},
		requireCredential: true,
		kind: 'write:following',
		errors: {
			noSuchUser: err('NO_SUCH_USER', 'No such user.', '14318698-f67e-492a-99da-5353a5ac52be'),
			followeeIsYourself: err('FOLLOWEE_IS_YOURSELF', 'Followee is yourself.', '4c4cbaf9-962a-463b-8418-a5e365dbf2eb'),
			notFollowing: err('NOT_FOLLOWING', 'You are not following that user.', 'b8dc75cf-1cb5-46c9-b14b-5f1ffbd782c9'),
		},
		res: s.ref('UserLite'),
	}, p.obj({ userId: p.id(), notify: p.en(['normal', 'none']), withReplies: p.bool() }, ['userId']), async (ps, me, ctx, ext) => {
		const follower = me;

		if (me.id === ps.userId) {
			throw new ApiError(ext.errors.followeeIsYourself);
		}

		const followee = await ctx.getterService.getUser(ps.userId).catch(err => {
			if (err.id === '15348ddd-432d-49c2-8a5a-8069753becff') throw new ApiError(ext.errors.noSuchUser);
			throw err;
		});

		const exist = await ctx.followingsRepository.findOneBy({
			followerId: follower.id,
			followeeId: followee.id,
		});

		if (exist == null) {
			throw new ApiError(ext.errors.notFollowing);
		}

		await ctx.followingsRepository.update({
			id: exist.id,
		}, {
			notify: ps.notify != null ? (ps.notify === 'none' ? null : ps.notify) : undefined,
			withReplies: ps.withReplies != null ? ps.withReplies : undefined,
		});

		return await ctx.userEntityService.pack(follower.id, me);
	}),
	'mute/create': defineEndpoint({
		tags: ['account'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:mutes',
		limit: {
			duration: ms('1hour'),
			max: 20,
		},
		errors: {
			noSuchUser: err('NO_SUCH_USER', 'No such user.', '6fef56f3-e765-4957-88e5-c6f65329b8a5'),
			muteeIsYourself: err('MUTEE_IS_YOURSELF', 'Mutee is yourself.', 'a4619cb2-5f23-484b-9301-94c903074e10'),
			alreadyMuting: err('ALREADY_MUTING', 'You are already muting that user.', '7e7359cb-160c-4956-b08f-4d1c653cd007'),
		},
	}, p.obj({
		userId: p.id(),
		expiresAt: p.intN({
			description: 'A Unix Epoch timestamp that must lie in the future. `null` means an indefinite mute.',
		}),
	}, ['userId']), async (ps, me, ctx, ext) => {
		const muter = me;

		if (me.id === ps.userId) {
			throw new ApiError(ext.errors.muteeIsYourself);
		}

		const mutee = await ctx.getterService.getUser(ps.userId).catch(err => {
			if (err.id === '15348ddd-432d-49c2-8a5a-8069753becff') throw new ApiError(ext.errors.noSuchUser);
			throw err;
		});

		const exist = await ctx.mutingsRepository.exists({
			where: {
				muterId: muter.id,
				muteeId: mutee.id,
			},
		});

		if (exist) {
			throw new ApiError(ext.errors.alreadyMuting);
		}

		if (ps.expiresAt && ps.expiresAt <= Date.now()) {
			return;
		}

		await ctx.userMutingService.mute(muter, mutee, ps.expiresAt ? new Date(ps.expiresAt) : null);
	}),
	'mute/delete': defineEndpoint({
		tags: ['account'],
		requireCredential: true,
		kind: 'write:mutes',
		errors: {
			noSuchUser: err('NO_SUCH_USER', 'No such user.', 'b851d00b-8ab1-4a56-8b1b-e24187cb48ef'),
			muteeIsYourself: err('MUTEE_IS_YOURSELF', 'Mutee is yourself.', 'f428b029-6b39-4d48-a1d2-cc1ae6dd5cf9'),
			notMuting: err('NOT_MUTING', 'You are not muting that user.', '5467d020-daa9-4553-81e1-135c0c35a96d'),
		},
	}, p.obj({ userId: p.id() }, ['userId']), async (ps, me, ctx, ext) => {
		const muter = me;

		if (me.id === ps.userId) {
			throw new ApiError(ext.errors.muteeIsYourself);
		}

		const mutee = await ctx.getterService.getUser(ps.userId).catch(err => {
			if (err.id === '15348ddd-432d-49c2-8a5a-8069753becff') throw new ApiError(ext.errors.noSuchUser);
			throw err;
		});

		const exist = await ctx.mutingsRepository.findOneBy({
			muterId: muter.id,
			muteeId: mutee.id,
		});

		if (exist == null) {
			throw new ApiError(ext.errors.notMuting);
		}

		await ctx.userMutingService.unmute([exist]);
	}),
	'mute/list': defineEndpoint({
		tags: ['account'],
		requireCredential: true,
		kind: 'read:mutes',
		res: s.arr(s.ref('Muting')),
	}, p.paged({}, [], 30), async (ps, me, ctx) => {
		const query = ctx.queryService.makePaginationQuery(ctx.mutingsRepository.createQueryBuilder('muting'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere('muting.muterId = :meId', { meId: me.id });

		const mutings = await query
			.limit(ps.limit)
			.getMany();

		return await ctx.mutingEntityService.packMany(mutings, me);
	}),
	'renote-mute/create': defineEndpoint({
		tags: ['account'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:mutes',
		limit: {
			duration: ms('1hour'),
			max: 20,
		},
		errors: {
			noSuchUser: err('NO_SUCH_USER', 'No such user.', '5e0a5dff-1e94-4202-87ae-4d9c89eb2271'),
			muteeIsYourself: err('MUTEE_IS_YOURSELF', 'Mutee is yourself.', '37285718-52f7-4aef-b7de-c38b8e8a8420'),
			alreadyMuting: err('ALREADY_MUTING', 'You are already muting that user.', 'ccfecbe4-1f1c-4fc2-8a3d-c3ffee61cb7b'),
		},
	}, p.obj({ userId: p.id() }, ['userId']), async (ps, me, ctx, ext) => {
		const muter = me;

		if (me.id === ps.userId) {
			throw new ApiError(ext.errors.muteeIsYourself);
		}

		const mutee = await ctx.getterService.getUser(ps.userId).catch(err => {
			if (err.id === '15348ddd-432d-49c2-8a5a-8069753becff') throw new ApiError(ext.errors.noSuchUser);
			throw err;
		});

		const exist = await ctx.renoteMutingsRepository.exists({
			where: {
				muterId: muter.id,
				muteeId: mutee.id,
			},
		});

		if (exist === true) {
			throw new ApiError(ext.errors.alreadyMuting);
		}

		await ctx.userRenoteMutingService.mute(muter, mutee);
	}),
	'renote-mute/delete': defineEndpoint({
		tags: ['account'],
		requireCredential: true,
		kind: 'write:mutes',
		errors: {
			noSuchUser: err('NO_SUCH_USER', 'No such user.', '9b6728cf-638c-4aa1-bedb-e07d8101474d'),
			muteeIsYourself: err('MUTEE_IS_YOURSELF', 'Mutee is yourself.', '619b1314-0850-4597-a242-e245f3da42af'),
			notMuting: err('NOT_MUTING', 'You are not muting that user.', '2e4ef874-8bf0-4b4b-b069-4598f6d05817'),
		},
	}, p.obj({ userId: p.id() }, ['userId']), async (ps, me, ctx, ext) => {
		const muter = me;

		if (me.id === ps.userId) {
			throw new ApiError(ext.errors.muteeIsYourself);
		}

		const mutee = await ctx.getterService.getUser(ps.userId).catch(err => {
			if (err.id === '15348ddd-432d-49c2-8a5a-8069753becff') throw new ApiError(ext.errors.noSuchUser);
			throw err;
		});

		const exist = await ctx.renoteMutingsRepository.findOneBy({
			muterId: muter.id,
			muteeId: mutee.id,
		});

		if (exist == null) {
			throw new ApiError(ext.errors.notMuting);
		}

		await ctx.userRenoteMutingService.unmute([exist]);
	}),
	'renote-mute/list': defineEndpoint({
		tags: ['account'],
		requireCredential: true,
		kind: 'read:mutes',
		res: s.arr(s.ref('RenoteMuting')),
	}, p.paged({}, [], 30), async (ps, me, ctx) => {
		const query = ctx.queryService.makePaginationQuery(ctx.renoteMutingsRepository.createQueryBuilder('muting'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere('muting.muterId = :meId', { meId: me.id });

		const mutings = await query
			.limit(ps.limit)
			.getMany();

		return await ctx.renoteMutingEntityService.packMany(mutings, me);
	}),
};
