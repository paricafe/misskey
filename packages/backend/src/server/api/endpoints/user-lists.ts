/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import ms from 'ms';
import { UserListService } from '@/core/UserListService.js';
import { err, p, s } from '@/misc/schema-dsl.js';
import { defineEndpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import type { MiUserList } from '@/models/social-models.js';

export const userListsEndpoints = {
	'users/lists/create-from-public': defineEndpoint({
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:account',
		res: s.ref('UserList'),
		errors: {
			tooManyUserLists: err('TOO_MANY_USERLISTS', 'You cannot create user list any more.', 'e9c105b2-c595-47de-97fb-7f7c2c33e92f'),
			noSuchList: err('NO_SUCH_LIST', 'No such list.', '9292f798-6175-4f7d-93f4-b6742279667d'),
			noSuchUser: err('NO_SUCH_USER', 'No such user.', '13c457db-a8cb-4d88-b70a-211ceeeabb5f'),
			alreadyAdded: err('ALREADY_ADDED', 'That user has already been added to that list.', 'c3ad6fdb-692b-47ee-a455-7bd12c7af615'),
			youHaveBeenBlocked: err('YOU_HAVE_BEEN_BLOCKED', 'You cannot push this user because you have been blocked by this user.', 'a2497f2a-2389-439c-8626-5298540530f4'),
			tooManyUsers: err('TOO_MANY_USERS', 'You can not push users any more.', '1845ea77-38d1-426e-8e4e-8b83b24f5bd7'),
		},
	}, p.obj({ name: p.str({ minLength: 1, maxLength: 100 }), listId: p.id() }, ['name', 'listId']), async (ps, me, ctx, ext) => {
		const listExist = await ctx.userListsRepository.exists({
			where: {
				id: ps.listId,
				isPublic: true,
			},
		});
		if (!listExist) throw new ApiError(ext.errors.noSuchList);
		const currentCount = await ctx.userListsRepository.countBy({
			userId: me.id,
		});
		if (currentCount >= (await ctx.roleService.getUserPolicies(me.id)).userListLimit) {
			throw new ApiError(ext.errors.tooManyUserLists);
		}

		const userList = await ctx.userListsRepository.insertOne({
			id: ctx.idService.gen(),
			userId: me.id,
			name: ps.name,
		} as MiUserList);

		const users = (await ctx.userListMembershipsRepository.findBy({
			userListId: ps.listId,
		})).map(x => x.userId);

		for (const user of users) {
			const currentUser = await ctx.getterService.getUser(user).catch(err => {
				if (err.id === '15348ddd-432d-49c2-8a5a-8069753becff') throw new ApiError(ext.errors.noSuchUser);
				throw err;
			});

			if (currentUser.id !== me.id) {
				const blockExist = await ctx.blockingsRepository.exists({
					where: {
						blockerId: currentUser.id,
						blockeeId: me.id,
					},
				});
				if (blockExist) {
					throw new ApiError(ext.errors.youHaveBeenBlocked);
				}
			}

			const exist = await ctx.userListMembershipsRepository.exists({
				where: {
					userListId: userList.id,
					userId: currentUser.id,
				},
			});

			if (exist) {
				throw new ApiError(ext.errors.alreadyAdded);
			}

			try {
				await ctx.userListService.addMember(currentUser, userList, me);
			} catch (err) {
				if (err instanceof UserListService.TooManyUsersError) {
					throw new ApiError(ext.errors.tooManyUsers);
				}
				throw err;
			}
		}
		return await ctx.userListEntityService.pack(userList);
	}),
	'users/lists/create': defineEndpoint({
		tags: ['lists'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:account',
		description: 'Create a new list of users.',
		res: s.ref('UserList'),
		errors: {
			tooManyUserLists: err('TOO_MANY_USERLISTS', 'You cannot create user list any more.', '0cf21a28-7715-4f39-a20d-777bfdb8d138'),
		},
	}, p.obj({ name: p.str({ minLength: 1, maxLength: 100 }) }, ['name']), async (ps, me, ctx, ext) => {
		const currentCount = await ctx.userListsRepository.countBy({
			userId: me.id,
		});
		if (currentCount >= (await ctx.roleService.getUserPolicies(me.id)).userListLimit) {
			throw new ApiError(ext.errors.tooManyUserLists);
		}

		const userList = await ctx.userListsRepository.insertOne({
			id: ctx.idService.gen(),
			userId: me.id,
			name: ps.name,
		} as MiUserList);

		return await ctx.userListEntityService.pack(userList);
	}),
	'users/lists/delete': defineEndpoint({
		tags: ['lists'],
		requireCredential: true,
		kind: 'write:account',
		description: 'Delete an existing list of users.',
		errors: { noSuchList: err('NO_SUCH_LIST', 'No such list.', '78436795-db79-42f5-b1e2-55ea2cf19166') },
	}, p.obj({ listId: p.id() }, ['listId']), async (ps, me, ctx, ext) => {
		const userList = await ctx.userListsRepository.findOneBy({
			id: ps.listId,
			userId: me.id,
		});

		if (userList == null) {
			throw new ApiError(ext.errors.noSuchList);
		}

		await ctx.userListsRepository.delete(userList.id);
		ctx.globalEventService.publishUserListStream(userList.id, 'internalListDeleted');
	}),
	'users/lists/favorite': defineEndpoint({
		requireCredential: true,
		kind: 'write:account',
		errors: {
			noSuchList: err('NO_SUCH_USER_LIST', 'No such user list.', '7dbaf3cf-7b42-4b8f-b431-b3919e580dbe'),
			alreadyFavorited: err('ALREADY_FAVORITED', 'The list has already been favorited.', '6425bba0-985b-461e-af1b-518070e72081'),
		},
	}, p.obj({ listId: p.id() }, ['listId']), async (ps, me, ctx, ext) => {
		const userListExist = await ctx.userListsRepository.exists({
			where: {
				id: ps.listId,
				isPublic: true,
			},
		});

		if (!userListExist) {
			throw new ApiError(ext.errors.noSuchList);
		}

		const exist = await ctx.userListFavoritesRepository.exists({
			where: {
				userId: me.id,
				userListId: ps.listId,
			},
		});

		if (exist) {
			throw new ApiError(ext.errors.alreadyFavorited);
		}

		await ctx.userListFavoritesRepository.insert({
			id: ctx.idService.gen(),
			userId: me.id,
			userListId: ps.listId,
		});
	}),
	'users/lists/get-memberships': defineEndpoint({
		tags: ['lists', 'account'],
		requireCredential: false,
		kind: 'read:account',
		errors: { noSuchList: err('NO_SUCH_LIST', 'No such list.', '7bc05c21-1d7a-41ae-88f1-66820f4dc686') },
		res: s.bareArr({
			type: 'object',
			nullable: false,
			properties: {
				id: { type: 'string', format: 'misskey:id' },
				createdAt: { type: 'string', format: 'date-time' },
				userId: { type: 'string', format: 'misskey:id' },
				user: { type: 'object', ref: 'UserLite' },
				withReplies: { type: 'boolean' },
			},
		}),
	}, p.paged({
		listId: p.id(),
		forPublic: p.bool({ default: false }),
	}, ['listId'], 30), async (ps, me, ctx, ext) => {
		const userList = await ctx.userListsRepository.findOneBy(!ps.forPublic && me !== null ? {
			id: ps.listId,
			userId: me.id,
		} : {
			id: ps.listId,
			isPublic: true,
		});

		if (userList == null) {
			throw new ApiError(ext.errors.noSuchList);
		}

		const query = ctx.queryService.makePaginationQuery(ctx.userListMembershipsRepository.createQueryBuilder('membership'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere('membership.userListId = :userListId', { userListId: userList.id })
			.innerJoinAndSelect('membership.user', 'user');

		const memberships = await query
			.limit(ps.limit)
			.getMany();

		return ctx.userListEntityService.packMembershipsMany(memberships);
	}),
	'users/lists/list': defineEndpoint({
		tags: ['lists', 'account'],
		requireCredential: false,
		kind: 'read:account',
		description: 'Show all lists that the authenticated user has created.',
		res: s.arr(s.ref('UserList')),
		errors: {
			noSuchUser: err('NO_SUCH_USER', 'No such user.', 'a8af4a82-0980-4cc4-a6af-8b0ffd54465e'),
			remoteUser: err('REMOTE_USER_NOT_ALLOWED', 'Not allowed to load the remote user\'s list', '53858f1b-3315-4a01-81b7-db9b48d4b79a'),
			invalidParam: err('INVALID_PARAM', 'Invalid param.', 'ab36de0e-29e9-48cb-9732-d82f1281620d'),
		},
	}, p.obj({ userId: p.id() }, []), async (ps, me, ctx, ext) => {
		if (typeof ps.userId !== 'undefined') {
			const user = await ctx.usersRepository.findOneBy({ id: ps.userId });
			if (user === null) throw new ApiError(ext.errors.noSuchUser);
			if (user.host !== null) throw new ApiError(ext.errors.remoteUser);
		} else if (me === null) {
			throw new ApiError(ext.errors.invalidParam);
		}

		const userLists = await ctx.userListsRepository.findBy(typeof ps.userId === 'undefined' && me !== null ? {
			userId: me.id,
		} : {
			userId: ps.userId,
			isPublic: true,
		});

		return await ctx.userListEntityService.packMany(userLists);
	}),
	'users/lists/pull': defineEndpoint({
		tags: ['lists', 'users'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:account',
		description: 'Remove a user from a list.',
		errors: {
			noSuchList: err('NO_SUCH_LIST', 'No such list.', '7f44670e-ab16-43b8-b4c1-ccd2ee89cc02'),
			noSuchUser: err('NO_SUCH_USER', 'No such user.', '588e7f72-c744-4a61-b180-d354e912bda2'),
		},
	}, p.obj({ listId: p.id(), userId: p.id() }, ['listId', 'userId']), async (ps, me, ctx, ext) => {
		const userList = await ctx.userListsRepository.findOneBy({
			id: ps.listId,
			userId: me.id,
		});

		if (userList == null) {
			throw new ApiError(ext.errors.noSuchList);
		}

		const user = await ctx.getterService.getUser(ps.userId).catch(err => {
			if (err.id === '15348ddd-432d-49c2-8a5a-8069753becff') throw new ApiError(ext.errors.noSuchUser);
			throw err;
		});

		await ctx.userListService.removeMember(user, userList);
	}),
	'users/lists/push': defineEndpoint({
		tags: ['lists', 'users'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:account',
		description: 'Add a user to an existing list.',
		limit: {
			duration: ms('1hour'),
			max: 30,
		},
		errors: {
			noSuchList: err('NO_SUCH_LIST', 'No such list.', '2214501d-ac96-4049-b717-91e42272a711'),
			noSuchUser: err('NO_SUCH_USER', 'No such user.', 'a89abd3d-f0bc-4cce-beb1-2f446f4f1e6a'),
			alreadyAdded: err('ALREADY_ADDED', 'That user has already been added to that list.', '1de7c884-1595-49e9-857e-61f12f4d4fc5'),
			youHaveBeenBlocked: err('YOU_HAVE_BEEN_BLOCKED', 'You cannot push this user because you have been blocked by this user.', '990232c5-3f9d-4d83-9f3f-ef27b6332a4b'),
			tooManyUsers: err('TOO_MANY_USERS', 'You can not push users any more.', '2dd9752e-a338-413d-8eec-41814430989b'),
		},
	}, p.obj({ listId: p.id(), userId: p.id() }, ['listId', 'userId']), async (ps, me, ctx, ext) => {
		const userList = await ctx.userListsRepository.findOneBy({
			id: ps.listId,
			userId: me.id,
		});

		if (userList == null) {
			throw new ApiError(ext.errors.noSuchList);
		}

		const user = await ctx.getterService.getUser(ps.userId).catch(err => {
			if (err.id === '15348ddd-432d-49c2-8a5a-8069753becff') throw new ApiError(ext.errors.noSuchUser);
			throw err;
		});

		if (user.id !== me.id) {
			const blockExist = await ctx.blockingsRepository.exists({
				where: {
					blockerId: user.id,
					blockeeId: me.id,
				},
			});
			if (blockExist) {
				throw new ApiError(ext.errors.youHaveBeenBlocked);
			}
		}

		const exist = await ctx.userListMembershipsRepository.exists({
			where: {
				userListId: userList.id,
				userId: user.id,
			},
		});

		if (exist) {
			throw new ApiError(ext.errors.alreadyAdded);
		}

		try {
			await ctx.userListService.addMember(user, userList, me);
		} catch (err) {
			if (err instanceof UserListService.TooManyUsersError) {
				throw new ApiError(ext.errors.tooManyUsers);
			}

			throw err;
		}
	}),
	'users/lists/show': defineEndpoint({
		tags: ['lists', 'account'],
		requireCredential: false,
		kind: 'read:account',
		description: 'Show the properties of a list.',
		res: {
			type: 'object',
			optional: false,
			nullable: false,
			allOf: [
				{ type: 'object', ref: 'UserList' },
				s.obj({ likedCount: s.numO(), isLiked: s.boolO() }),
			],
		},
		errors: { noSuchList: err('NO_SUCH_LIST', 'No such list.', '7bc05c21-1d7a-41ae-88f1-66820f4dc686') },
	}, p.obj({ listId: p.id(), forPublic: p.bool({ default: false }) }, ['listId']), async (ps, me, ctx, ext) => {
		const additionalProperties: Partial<{ likedCount: number, isLiked: boolean }> = {};
		const userList = await ctx.userListsRepository.findOneBy(!ps.forPublic && me !== null ? {
			id: ps.listId,
			userId: me.id,
		} : {
			id: ps.listId,
			isPublic: true,
		});

		if (userList == null) {
			throw new ApiError(ext.errors.noSuchList);
		}

		if (ps.forPublic && userList.isPublic) {
			additionalProperties.likedCount = await ctx.userListFavoritesRepository.countBy({
				userListId: ps.listId,
			});
			if (me !== null) {
				additionalProperties.isLiked = await ctx.userListFavoritesRepository.exists({
					where: {
						userId: me.id,
						userListId: ps.listId,
					},
				});
			} else {
				additionalProperties.isLiked = false;
			}
		}
		return {
			...await ctx.userListEntityService.pack(userList),
			...additionalProperties,
		};
	}),
	'users/lists/unfavorite': defineEndpoint({
		requireCredential: true,
		kind: 'write:account',
		errors: {
			noSuchList: err('NO_SUCH_USER_LIST', 'No such user list.', 'baedb33e-76b8-4b0c-86a8-9375c0a7b94b'),
			notFavorited: err('ALREADY_FAVORITED', 'You have not favorited the list.', '835c4b27-463d-4cfa-969b-a9058678d465'),
		},
	}, p.obj({ listId: p.id() }, ['listId']), async (ps, me, ctx, ext) => {
		const userListExist = await ctx.userListsRepository.exists({
			where: {
				id: ps.listId,
				isPublic: true,
			},
		});

		if (!userListExist) {
			throw new ApiError(ext.errors.noSuchList);
		}

		const exist = await ctx.userListFavoritesRepository.findOneBy({
			userListId: ps.listId,
			userId: me.id,
		});

		if (exist === null) {
			throw new ApiError(ext.errors.notFavorited);
		}

		await ctx.userListFavoritesRepository.delete({ id: exist.id });
	}),
	'users/lists/update-membership': defineEndpoint({
		tags: ['lists', 'users'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:account',
		errors: {
			noSuchList: err('NO_SUCH_LIST', 'No such list.', '7f44670e-ab16-43b8-b4c1-ccd2ee89cc02'),
			noSuchUser: err('NO_SUCH_USER', 'No such user.', '588e7f72-c744-4a61-b180-d354e912bda2'),
		},
	}, p.obj({ listId: p.id(), userId: p.id(), withReplies: p.bool() }, ['listId', 'userId']), async (ps, me, ctx, ext) => {
		const userList = await ctx.userListsRepository.findOneBy({
			id: ps.listId,
			userId: me.id,
		});

		if (userList == null) {
			throw new ApiError(ext.errors.noSuchList);
		}

		const user = await ctx.getterService.getUser(ps.userId).catch(err => {
			if (err.id === '15348ddd-432d-49c2-8a5a-8069753becff') throw new ApiError(ext.errors.noSuchUser);
			throw err;
		});

		await ctx.userListService.updateMembership(user, userList, {
			withReplies: ps.withReplies,
		});
	}),
	'users/lists/update': defineEndpoint({
		tags: ['lists'],
		requireCredential: true,
		kind: 'write:account',
		description: 'Update the properties of a list.',
		res: s.ref('UserList'),
		errors: { noSuchList: err('NO_SUCH_LIST', 'No such list.', '796666fe-3dff-4d39-becb-8a5932c1d5b7') },
	}, p.obj({ listId: p.id(), name: p.str({ minLength: 1, maxLength: 100 }), isPublic: p.bool() }, ['listId']), async (ps, me, ctx, ext) => {
		const userList = await ctx.userListsRepository.findOneBy({
			id: ps.listId,
			userId: me.id,
		});

		if (userList == null) {
			throw new ApiError(ext.errors.noSuchList);
		}

		await ctx.userListsRepository.update(userList.id, {
			name: ps.name,
			isPublic: ps.isPublic,
		});

		return await ctx.userListEntityService.pack(userList.id);
	}),
};
