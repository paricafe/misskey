/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import * as Redis from 'ioredis';
import { ModuleRef } from '@nestjs/core';
import { In } from 'typeorm';
import type { UserListMembershipsRepository } from '@/models/_.js';
import type { MiUser } from '@/models/User.js';
import type { MiUserList, MiUserListMembership } from '@/models/social-models.js';
import { IdService } from '@/core/IdService.js';
import { GlobalEventService, type GlobalEvents } from '@/core/GlobalEventService.js';
import { subscribeInternalEvent } from '@/misc/redis-pubsub-bus.js';
import { DI } from '@/di-symbols.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { bindThis } from '@/decorators.js';
import { QueueService } from '@/core/QueueService.js';
import { RedisKVCache } from '@/misc/cache.js';
import { RoleService } from '@/core/RoleService.js';
import { SystemAccountService } from '@/core/SystemAccountService.js';

@Injectable()
export class UserListService implements OnApplicationShutdown, OnModuleInit {
	public static TooManyUsersError = class extends Error {};

	public membersCache: RedisKVCache<Set<string>>;
	private roleService: RoleService;
	private unsubscribeInternal?: () => void;

	constructor(
		private moduleRef: ModuleRef,
		@Inject(DI.redis) private redisClient: Redis.Redis,
		@Inject(DI.redisForSub) private redisForSub: Redis.Redis,
		@Inject(DI.userListMembershipsRepository) private userListMembershipsRepository: UserListMembershipsRepository,
		private userEntityService: UserEntityService,
		private idService: IdService,
		private globalEventService: GlobalEventService,
		private queueService: QueueService,
		private systemAccountService: SystemAccountService,
	) {
		this.membersCache = new RedisKVCache<Set<string>>(this.redisClient, 'userListMembers', {
			lifetime: 1000 * 60 * 30,
			memoryCacheLifetime: 1000 * 60,
			fetcher: key => this.userListMembershipsRepository.find({ where: { userListId: key }, select: { userId: true } }).then(xs => new Set(xs.map(x => x.userId))),
			toRedisConverter: value => JSON.stringify(Array.from(value)),
			fromRedisConverter: value => new Set(JSON.parse(value)),
		});
		this.unsubscribeInternal = subscribeInternalEvent(this.redisForSub, this.onInternalEvent);
	}

	async onModuleInit() {
		this.roleService = this.moduleRef.get(RoleService.name);
	}

	@bindThis
	private async onInternalEvent(event: GlobalEvents['internal']['payload']): Promise<void> {
		if (event.type === 'userListMemberAdded' || event.type === 'userListMemberRemoved') await this.membersCache.delete(event.body.userListId);
	}

	private emitListMembership(type: 'userListMemberAdded' | 'userListMemberRemoved', userListId: string, memberId: string) {
		this.globalEventService.publishInternalEvent(type, { userListId, memberId });
		this.globalEventService.publishUserListStream(userListId, 'internalMembershipUpdated', { userId: memberId });
	}

	@bindThis
	public async addMember(target: MiUser, list: MiUserList, me: MiUser, options: { withReplies?: boolean } = {}) {
		if (await this.userListMembershipsRepository.countBy({ userListId: list.id }) >= (await this.roleService.getUserPolicies(me.id)).userEachUserListsLimit) {
			throw new UserListService.TooManyUsersError();
		}
		await this.userListMembershipsRepository.insert({
			id: this.idService.gen(), userId: target.id, userListId: list.id, userListUserId: list.userId, withReplies: options.withReplies ?? false,
		} as MiUserListMembership);
		this.emitListMembership('userListMemberAdded', list.id, target.id);
		this.globalEventService.publishUserListStream(list.id, 'userAdded', await this.userEntityService.pack(target));
		if (this.userEntityService.isRemoteUser(target)) {
			const proxy = await this.systemAccountService.fetch('proxy');
			this.queueService.createFollowJob([{ from: { id: proxy.id }, to: { id: target.id } }]);
		}
	}

	@bindThis
	public async removeMember(target: MiUser, list: MiUserList) {
		await this.userListMembershipsRepository.delete({ userId: target.id, userListId: list.id });
		this.emitListMembership('userListMemberRemoved', list.id, target.id);
		this.globalEventService.publishUserListStream(list.id, 'userRemoved', await this.userEntityService.pack(target));
	}

	@bindThis
	public async updateMembership(target: MiUser, list: MiUserList, options: { withReplies?: boolean }) {
		const membership = await this.userListMembershipsRepository.findOneBy({ userId: target.id, userListId: list.id });
		if (membership == null) throw new Error('User is not a member of the list');
		await this.userListMembershipsRepository.update({ id: membership.id }, { withReplies: options.withReplies });
		this.globalEventService.publishUserListStream(list.id, 'internalMembershipUpdated', { userId: target.id });
	}

	@bindThis
	public async removeMemberFromAllLists(listOwner: { id: MiUser['id'] }, target: MiUser, options: { notifyClients?: boolean } = {}) {
		const removed = await this.userListMembershipsRepository.createQueryBuilder().delete()
			.where({ userId: target.id, userListUserId: listOwner.id }).returning(['userListId']).execute()
			.then(r => r.raw as Pick<MiUserListMembership, 'userListId'>[]);
		if (removed.length === 0) return;
		for (const { userListId } of removed) this.emitListMembership('userListMemberRemoved', userListId, target.id);
		if (!(options.notifyClients ?? true)) return;
		const packedTarget = await this.userEntityService.pack(target);
		for (const { userListId } of removed) this.globalEventService.publishUserListStream(userListId, 'userRemoved', packedTarget);
	}

	@bindThis
	public async copyMemberships(src: { id: MiUser['id'] }, dst: MiUser) {
		const oldMemberships = await this.userListMembershipsRepository.find({ where: { userId: src.id }, select: { userListId: true, userListUserId: true } });
		if (oldMemberships.length === 0) return;
		const existing = new Set((await this.userListMembershipsRepository.find({
			where: { userId: dst.id, userListId: In(oldMemberships.map(m => m.userListId)) },
			select: { userListId: true },
		})).map(m => m.userListId));

		const usedIds = new Set<string>();
		const rows = oldMemberships.filter(m => !existing.has(m.userListId)).map(m => {
			let id: string;
			do { id = this.idService.gen(); } while (usedIds.has(id));
			usedIds.add(id);
			return { id, userId: dst.id, userListId: m.userListId, userListUserId: m.userListUserId };
		});
		if (rows.length > 0) {
			await this.userListMembershipsRepository.insert(rows);
			for (const { userListId } of rows) this.emitListMembership('userListMemberAdded', userListId, dst.id);
		}
		const results = await Promise.allSettled([
			(async () => {
				if (rows.length === 0) return;
				const packedDst = await this.userEntityService.pack(dst);
				for (const { userListId } of rows) this.globalEventService.publishUserListStream(userListId, 'userAdded', packedDst);
			})(),
			(async () => {
				if (!this.userEntityService.isRemoteUser(dst)) return;
				const proxy = await this.systemAccountService.fetch('proxy');
				await this.queueService.createFollowJob([{ from: { id: proxy.id }, to: { id: dst.id } }]);
			})(),
		]);
		for (const result of results) if (result.status === 'rejected') throw result.reason;
	}

	@bindThis
	public dispose(): void {
		this.unsubscribeInternal?.();
		this.unsubscribeInternal = undefined;
		this.membersCache.dispose();
	}

	@bindThis
	public onApplicationShutdown(): void { this.dispose(); }
}
