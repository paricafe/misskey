/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { In } from 'typeorm';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { IdService } from '@/core/IdService.js';
import { QueryService } from '@/core/QueryService.js';
import { RoleService } from '@/core/RoleService.js';
import { awaitAll } from '@/misc/prelude/await-all.js';
import type { Packed } from '@/misc/json-schema.js';
import type {
	AccessTokensRepository,
	AppsRepository,
	AuthSessionsRepository,
	BlockingsRepository,
	FollowRequestsRepository,
	FollowingsRepository,
	MutingsRepository,
	RegistrationTicketsRepository,
	RenoteMutingsRepository,
	UserListMembershipsRepository,
	UserListsRepository,
} from '@/models/_.js';
import type { MiApp } from '@/models/App.js';
import type { MiAuthSession } from '@/models/AuthSession.js';
import { MiBlocking } from '@/models/Blocking.js';
import { MiFollowing } from '@/models/Following.js';
import type { MiFollowRequest } from '@/models/FollowRequest.js';
import type { MiMuting } from '@/models/Muting.js';
import type { MiRegistrationTicket } from '@/models/RegistrationTicket.js';
import type { MiRenoteMuting } from '@/models/RenoteMuting.js';
import type { MiSignin } from '@/models/Signin.js';
import type { MiLocalUser, MiUser } from '@/models/User.js';
import type { MiUserList } from '@/models/UserList.js';
import type { MiUserListMembership } from '@/models/UserListMembership.js';
import { MiUserProfile } from '@/models/UserProfile.js';
import { UserEntityService } from './UserEntityService.js';
import { groupBy, isoIdDate, loadEntity, packUsersToMap, resolveEntitiesById } from './entity-helpers.js';

type LocalFollowerFollowing = MiFollowing & { followerHost: null; followerInbox: null; followerSharedInbox: null };
type RemoteFollowerFollowing = MiFollowing & { followerHost: string; followerInbox: string; followerSharedInbox: string };
type LocalFolloweeFollowing = MiFollowing & { followeeHost: null; followeeInbox: null; followeeSharedInbox: null };
type RemoteFolloweeFollowing = MiFollowing & { followeeHost: string; followeeInbox: string; followeeSharedInbox: string };

interface FollowsQueryParams {
	readonly host: string;
	readonly limit: number;
	readonly includeFollower: boolean;
	readonly includeFollowee: boolean;
	readonly sinceId?: string;
	readonly untilId?: string;
}

@Injectable()
export class FollowingEntityService {
	constructor(
		@Inject(DI.followingsRepository)
		private followingsRepository: FollowingsRepository,
		private userEntityService: UserEntityService,
		private idService: IdService,
		private queryService: QueryService,
		private roleService: RoleService,
	) {}

	@bindThis public isLocalFollower(following: MiFollowing): following is LocalFollowerFollowing { return following.followerHost == null; }
	@bindThis public isRemoteFollower(following: MiFollowing): following is RemoteFollowerFollowing { return following.followerHost != null; }
	@bindThis public isLocalFollowee(following: MiFollowing): following is LocalFolloweeFollowing { return following.followeeHost == null; }
	@bindThis public isRemoteFollowee(following: MiFollowing): following is RemoteFolloweeFollowing { return following.followeeHost != null; }

	@bindThis
	public async getFollowing(me: MiLocalUser, params: FollowsQueryParams) {
		return this.getFollows(me, params, 'following.followerHost = :host');
	}

	@bindThis
	public async getFollowers(me: MiLocalUser, params: FollowsQueryParams) {
		return this.getFollows(me, params, 'following.followeeHost = :host');
	}

	private async getFollows(me: MiLocalUser, params: FollowsQueryParams, condition: string) {
		const builder = this.followingsRepository.createQueryBuilder('following');
		const query = this.queryService
			.makePaginationQuery(builder, params.sinceId, params.untilId)
			.andWhere(condition, { host: params.host })
			.limit(params.limit);

		if (!await this.roleService.isModerator(me)) {
			query.setParameter('me', me.id);
			if (params.includeFollowee) {
				query.leftJoin(MiBlocking, 'followee_blocking', 'followee_blocking."blockerId" = following."followeeId" AND followee_blocking."blockeeId" = :me')
					.andWhere('followee_blocking.id IS NULL');
			}
			if (params.includeFollower) {
				query.leftJoin(MiBlocking, 'follower_blocking', 'follower_blocking."blockerId" = following."followerId" AND follower_blocking."blockeeId" = :me')
					.andWhere('follower_blocking.id IS NULL');
			}
			query.leftJoin(MiUserProfile, 'followee', 'followee."userId" = following."followeeId"')
				.leftJoin(MiFollowing, 'me_following_followee', 'me_following_followee."followerId" = :me AND me_following_followee."followeeId" = following."followeeId"')
				.andWhere('(followee."userId" = :me OR followee."followersVisibility" = \'public\' OR (followee."followersVisibility" = \'followers\' AND me_following_followee.id IS NOT NULL))')
				.leftJoin(MiUserProfile, 'follower', 'follower."userId" = following."followerId"')
				.leftJoin(MiFollowing, 'me_following_follower', 'me_following_follower."followerId" = :me AND me_following_follower."followeeId" = following."followerId"')
				.andWhere('(follower."userId" = :me OR follower."followingVisibility" = \'public\' OR (follower."followingVisibility" = \'followers\' AND me_following_follower.id IS NOT NULL))');
		}

		const followings = await query.getMany();
		return this.packMany(followings, me, { populateFollowee: params.includeFollowee, populateFollower: params.includeFollower });
	}

	@bindThis
	public async pack(
		src: MiFollowing['id'] | MiFollowing,
		me?: { id: MiUser['id'] } | null,
		opts: { populateFollowee?: boolean; populateFollower?: boolean } = {},
		hint?: { packedFollowee?: Packed<'UserDetailedNotMe'>; packedFollower?: Packed<'UserDetailedNotMe'> },
	): Promise<Packed<'Following'>> {
		const following = await loadEntity(this.followingsRepository, src);
		return awaitAll({
			id: following.id,
			createdAt: isoIdDate(this.idService, following.id),
			followeeId: following.followeeId,
			followerId: following.followerId,
			followee: opts.populateFollowee ? hint?.packedFollowee ?? this.userEntityService.pack(following.followee ?? following.followeeId, me, { schema: 'UserDetailedNotMe' }) : undefined,
			follower: opts.populateFollower ? hint?.packedFollower ?? this.userEntityService.pack(following.follower ?? following.followerId, me, { schema: 'UserDetailedNotMe' }) : undefined,
		});
	}

	@bindThis
	public async packMany(
		followings: MiFollowing[],
		me?: { id: MiUser['id'] } | null,
		opts?: { populateFollowee?: boolean; populateFollower?: boolean },
	) {
		const users = [
			...(opts?.populateFollowee ? followings.map(({ followee, followeeId }) => followee ?? followeeId) : []),
			...(opts?.populateFollower ? followings.map(({ follower, followerId }) => follower ?? followerId) : []),
		];
		const userMap = await packUsersToMap(this.userEntityService, users, me, { schema: 'UserDetailedNotMe' });
		return Promise.all(followings.map(following => this.pack(following, me, opts, {
			packedFollowee: opts?.populateFollowee ? userMap.get(following.followeeId) : undefined,
			packedFollower: opts?.populateFollower ? userMap.get(following.followerId) : undefined,
		})));
	}
}

@Injectable()
export class FollowRequestEntityService {
	constructor(
		@Inject(DI.followRequestsRepository)
		private followRequestsRepository: FollowRequestsRepository,
		private userEntityService: UserEntityService,
	) {}

	@bindThis
	public async pack(
		src: MiFollowRequest['id'] | MiFollowRequest,
		me?: { id: MiUser['id'] } | null,
		hint?: { packedFollower?: Packed<'UserLite'>; packedFollowee?: Packed<'UserLite'> },
	) {
		const request = await loadEntity(this.followRequestsRepository, src);
		return {
			id: request.id,
			follower: hint?.packedFollower ?? await this.userEntityService.pack(request.followerId, me),
			followee: hint?.packedFollowee ?? await this.userEntityService.pack(request.followeeId, me),
		};
	}

	@bindThis
	public async packMany(requests: MiFollowRequest[], me?: { id: MiUser['id'] } | null) {
		const userMap = await packUsersToMap(
			this.userEntityService,
			requests.flatMap(r => [r.follower ?? r.followerId, r.followee ?? r.followeeId]),
			me,
		);
		return Promise.all(requests.map(req => this.pack(req, me, {
			packedFollower: userMap.get(req.followerId),
			packedFollowee: userMap.get(req.followeeId),
		})));
	}
}

@Injectable()
export class BlockingEntityService {
	constructor(
		@Inject(DI.blockingsRepository)
		private blockingsRepository: BlockingsRepository,
		private userEntityService: UserEntityService,
		private idService: IdService,
	) {}

	@bindThis
	public async pack(
		src: MiBlocking['id'] | MiBlocking,
		me?: { id: MiUser['id'] } | null,
		hint?: { blockee?: Packed<'UserDetailedNotMe'> },
	): Promise<Packed<'Blocking'>> {
		const blocking = await loadEntity(this.blockingsRepository, src);
		return awaitAll({
			id: blocking.id,
			createdAt: isoIdDate(this.idService, blocking.id),
			blockeeId: blocking.blockeeId,
			blockee: hint?.blockee ?? this.userEntityService.pack(blocking.blockeeId, me, { schema: 'UserDetailedNotMe' }),
		});
	}

	@bindThis
	public async packMany(blockings: MiBlocking[], me: { id: MiUser['id'] }) {
		const userMap = await packUsersToMap(this.userEntityService, blockings.map(b => b.blockee ?? b.blockeeId), me, { schema: 'UserDetailedNotMe' });
		return Promise.all(blockings.map(b => this.pack(b, me, { blockee: userMap.get(b.blockeeId) })));
	}
}

@Injectable()
export class MutingEntityService {
	constructor(
		@Inject(DI.mutingsRepository)
		private mutingsRepository: MutingsRepository,
		private userEntityService: UserEntityService,
		private idService: IdService,
	) {}

	@bindThis
	public async pack(
		src: MiMuting['id'] | MiMuting,
		me?: { id: MiUser['id'] } | null,
		hints?: { packedMutee?: Packed<'UserDetailedNotMe'> },
	): Promise<Packed<'Muting'>> {
		const muting = await loadEntity(this.mutingsRepository, src);
		return awaitAll({
			id: muting.id,
			createdAt: isoIdDate(this.idService, muting.id),
			expiresAt: muting.expiresAt ? muting.expiresAt.toISOString() : null,
			muteeId: muting.muteeId,
			mutee: hints?.packedMutee ?? this.userEntityService.pack(muting.muteeId, me, { schema: 'UserDetailedNotMe' }),
		});
	}

	@bindThis
	public async packMany(mutings: MiMuting[], me: { id: MiUser['id'] }) {
		const userMap = await packUsersToMap(this.userEntityService, mutings.map(m => m.mutee ?? m.muteeId), me, { schema: 'UserDetailedNotMe' });
		return Promise.all(mutings.map(m => this.pack(m, me, { packedMutee: userMap.get(m.muteeId) })));
	}
}

@Injectable()
export class RenoteMutingEntityService {
	constructor(
		@Inject(DI.renoteMutingsRepository)
		private renoteMutingsRepository: RenoteMutingsRepository,
		private userEntityService: UserEntityService,
		private idService: IdService,
	) {}

	@bindThis
	public async pack(
		src: MiRenoteMuting['id'] | MiRenoteMuting,
		me?: { id: MiUser['id'] } | null,
		hints?: { packedMutee?: Packed<'UserDetailedNotMe'> },
	): Promise<Packed<'RenoteMuting'>> {
		const muting = await loadEntity(this.renoteMutingsRepository, src);
		return awaitAll({
			id: muting.id,
			createdAt: isoIdDate(this.idService, muting.id),
			muteeId: muting.muteeId,
			mutee: hints?.packedMutee ?? this.userEntityService.pack(muting.muteeId, me, { schema: 'UserDetailedNotMe' }),
		});
	}

	@bindThis
	public async packMany(mutings: MiRenoteMuting[], me: { id: MiUser['id'] }) {
		const userMap = await packUsersToMap(this.userEntityService, mutings.map(m => m.mutee ?? m.muteeId), me, { schema: 'UserDetailedNotMe' });
		return Promise.all(mutings.map(m => this.pack(m, me, { packedMutee: userMap.get(m.muteeId) })));
	}
}

@Injectable()
export class UserListEntityService {
	constructor(
		@Inject(DI.userListsRepository)
		private userListsRepository: UserListsRepository,
		@Inject(DI.userListMembershipsRepository)
		private userListMembershipsRepository: UserListMembershipsRepository,
		private userEntityService: UserEntityService,
		private idService: IdService,
	) {}

	@bindThis
	public async pack(src: MiUserList['id'] | MiUserList): Promise<Packed<'UserList'>> {
		const userList = await loadEntity(this.userListsRepository, src);
		const users = await this.userListMembershipsRepository.findBy({ userListId: userList.id });
		return {
			id: userList.id,
			createdAt: isoIdDate(this.idService, userList.id),
			name: userList.name,
			userIds: users.map(x => x.userId),
			isPublic: userList.isPublic,
		};
	}

	@bindThis
	public async packMany(srcs: (MiUserList['id'] | MiUserList)[]): Promise<Packed<'UserList'>[]> {
		const userLists = await resolveEntitiesById(this.userListsRepository, srcs);
		if (userLists.length === 0) return [];
		const memberships = await this.userListMembershipsRepository.find({
			where: { userListId: In([...new Set(userLists.map(x => x.id))]) },
			select: { userListId: true, userId: true },
		});
		const userIdsByListId = groupBy(memberships, m => m.userListId);
		return userLists.map(userList => ({
			id: userList.id,
			createdAt: isoIdDate(this.idService, userList.id),
			name: userList.name,
			userIds: userIdsByListId.get(userList.id)?.map(m => m.userId) ?? [],
			isPublic: userList.isPublic,
		}));
	}

	@bindThis
	public async packMembershipsMany(memberships: MiUserListMembership[]) {
		const userMap = await packUsersToMap(this.userEntityService, memberships.map(m => m.user ?? m.userId));
		return Promise.all(memberships.map(async x => ({
			id: x.id,
			createdAt: isoIdDate(this.idService, x.id),
			userId: x.userId,
			user: userMap.get(x.userId) ?? await this.userEntityService.pack(x.userId),
			withReplies: x.withReplies,
		})));
	}
}

@Injectable()
export class SigninEntityService {
	constructor(private idService: IdService) {}

	@bindThis
	public async pack(src: MiSignin) {
		return {
			id: src.id,
			createdAt: isoIdDate(this.idService, src.id),
			ip: src.ip,
			headers: src.headers,
			success: src.success,
		};
	}
}

@Injectable()
export class AppEntityService {
	constructor(
		@Inject(DI.appsRepository)
		private appsRepository: AppsRepository,
		@Inject(DI.accessTokensRepository)
		private accessTokensRepository: AccessTokensRepository,
	) {}

	@bindThis
	public async pack(
		src: MiApp['id'] | MiApp,
		me?: { id: MiUser['id'] } | null,
		options?: { detail?: boolean; includeSecret?: boolean; includeProfileImageIds?: boolean },
	): Promise<Packed<'App'>> {
		const opts = Object.assign({ detail: false, includeSecret: false, includeProfileImageIds: false }, options);
		const app = await loadEntity(this.appsRepository, src);
		return {
			id: app.id,
			name: app.name,
			callbackUrl: app.callbackUrl,
			permission: app.permission,
			...(opts.includeSecret ? { secret: app.secret } : {}),
			...(me ? {
				isAuthorized: await this.accessTokensRepository.countBy({ appId: app.id, userId: me.id }).then(count => count > 0),
			} : {}),
		};
	}
}

@Injectable()
export class AuthSessionEntityService {
	constructor(
		@Inject(DI.authSessionsRepository)
		private authSessionsRepository: AuthSessionsRepository,
		private appEntityService: AppEntityService,
	) {}

	@bindThis
	public async pack(src: MiAuthSession['id'] | MiAuthSession, me?: { id: MiUser['id'] } | null) {
		const session = await loadEntity(this.authSessionsRepository, src);
		return awaitAll({
			id: session.id,
			app: this.appEntityService.pack(session.appId, me),
			token: session.token,
		});
	}
}

@Injectable()
export class InviteCodeEntityService {
	constructor(
		@Inject(DI.registrationTicketsRepository)
		private registrationTicketsRepository: RegistrationTicketsRepository,
		private userEntityService: UserEntityService,
		private idService: IdService,
	) {}

	@bindThis
	public async pack(
		src: MiRegistrationTicket['id'] | MiRegistrationTicket,
		me?: { id: MiUser['id'] } | null,
		hints?: { packedCreatedBy?: Packed<'UserLite'>; packedUsedBy?: Packed<'UserLite'> },
	): Promise<Packed<'InviteCode'>> {
		const target = typeof src === 'object' ? src : await this.registrationTicketsRepository.findOneOrFail({
			where: { id: src },
			relations: { createdBy: true, usedBy: true },
		});
		return awaitAll({
			id: target.id,
			code: target.code,
			expiresAt: target.expiresAt ? target.expiresAt.toISOString() : null,
			createdAt: isoIdDate(this.idService, target.id),
			createdBy: target.createdBy ? hints?.packedCreatedBy ?? await this.userEntityService.pack(target.createdBy, me) : null,
			usedBy: target.usedBy ? hints?.packedUsedBy ?? await this.userEntityService.pack(target.usedBy, me) : null,
			usedAt: target.usedAt ? target.usedAt.toISOString() : null,
			used: !!target.usedAt,
		});
	}

	@bindThis
	public async packMany(tickets: MiRegistrationTicket[], me: { id: MiUser['id'] }) {
		const userMap = await packUsersToMap(
			this.userEntityService,
			tickets.flatMap(t => [t.createdBy ?? t.createdById, t.usedBy ?? t.usedById]),
			me,
		);
		return Promise.all(tickets.map(ticket => this.pack(ticket, me, {
			packedCreatedBy: ticket.createdById != null ? userMap.get(ticket.createdById) : undefined,
			packedUsedBy: ticket.usedById != null ? userMap.get(ticket.usedById) : undefined,
		})));
	}
}

export const USER_RELATION_ENTITY_SERVICES = [
	FollowingEntityService,
	FollowRequestEntityService,
	BlockingEntityService,
	MutingEntityService,
	RenoteMutingEntityService,
	UserListEntityService,
	SigninEntityService,
	AppEntityService,
	AuthSessionEntityService,
	InviteCodeEntityService,
] as const;
