/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { IsNull, In, MoreThan, Not } from 'typeorm';
import { bindThis } from '@/decorators.js';
import { DI } from '@/di-symbols.js';
import type { MiLocalUser, MiRemoteUser, MiUser } from '@/models/User.js';
import type { BlockingsRepository, FollowingsRepository, InstancesRepository, MiMeta, MutingsRepository, UsersRepository } from '@/models/_.js';
import type { RelationshipJobData, ThinUser } from '@/queue/types.js';
import { IdService } from '@/core/IdService.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { QueueService } from '@/core/QueueService.js';
import { RelayService } from '@/core/RelayService.js';
import { ApPersonService } from '@/core/activitypub/models/ApPersonService.js';
import { ApDeliverManagerService } from '@/core/activitypub/ApDeliverManagerService.js';
import { ApRendererService } from '@/core/activitypub/ApRendererService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { FederatedInstanceService } from '@/core/FederatedInstanceService.js';
import { InstanceChart, PerUserFollowingChart } from '@/core/chart/charts.js';
import { SystemAccountService } from '@/core/SystemAccountService.js';
import { RoleService } from '@/core/RoleService.js';
import { AntennaService } from '@/core/AntennaService.js';
import { UserListService } from '@/core/UserListService.js';
import { CacheService } from '@/core/CacheService.js';

@Injectable()
export class AccountMoveService {
	constructor(
		@Inject(DI.meta) private meta: MiMeta,
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.followingsRepository) private followingsRepository: FollowingsRepository,
		@Inject(DI.blockingsRepository) private blockingsRepository: BlockingsRepository,
		@Inject(DI.mutingsRepository) private mutingsRepository: MutingsRepository,
		@Inject(DI.instancesRepository) private instancesRepository: InstancesRepository,
		private userEntityService: UserEntityService,
		private idService: IdService,
		private apPersonService: ApPersonService,
		private apRendererService: ApRendererService,
		private apDeliverManagerService: ApDeliverManagerService,
		private globalEventService: GlobalEventService,
		private perUserFollowingChart: PerUserFollowingChart,
		private federatedInstanceService: FederatedInstanceService,
		private instanceChart: InstanceChart,
		private relayService: RelayService,
		private queueService: QueueService,
		private systemAccountService: SystemAccountService,
		private roleService: RoleService,
		private antennaService: AntennaService,
		private userListService: UserListService,
		private cacheService?: CacheService,
	) {}

	@bindThis
	public async moveFromLocal(src: MiLocalUser, dst: MiLocalUser | MiRemoteUser): Promise<unknown> {
		this.userEntityService.getUserUri(src);
		const dstUri = this.userEntityService.getUserUri(dst);
		const update: Partial<MiLocalUser> = {
			alsoKnownAs: src.alsoKnownAs?.includes(dstUri) ? src.alsoKnownAs : src.alsoKnownAs?.concat([dstUri]) ?? [dstUri],
			movedToUri: dstUri,
			movedAt: new Date(),
		};
		await this.usersRepository.update(src.id, update);
		Object.assign(src, update);
		this.globalEventService.publishInternalEvent('localUserUpdated', src);

		const updateAct = this.apRendererService.addContext(this.apRendererService.renderUpdate(await this.apRendererService.renderPerson(src), src));
		await this.apDeliverManagerService.deliverToFollowers(src, updateAct);
		this.relayService.deliverToRelays(src, updateAct);
		await this.apDeliverManagerService.deliverToFollowers(src, this.apRendererService.addContext(this.apRendererService.renderMove(src, dst)));

		const iObj = await this.userEntityService.pack(src.id, src, { schema: 'MeDetailed', includeSecrets: true });
		this.globalEventService.publishMainStream(src.id, 'meUpdated', iObj);

		const followings = await this.followingsRepository.findBy({ followerId: src.id });
		this.queueService.createDelayedUnfollowJob(
			followings.map(f => ({ from: { id: src.id }, to: { id: f.followeeId } })),
			process.env.NODE_ENV === 'test' ? 10000 : 1000 * 60 * 60 * 24,
		);
		await this.postMoveProcess(src, dst);
		return iObj;
	}

	@bindThis
	public async postMoveProcess(src: MiUser, dst: MiUser): Promise<void> {
		try {
			await Promise.all([this.copyBlocking(src, dst), this.copyMutings(src, dst), this.copyRoles(src, dst), this.updateLists(src, dst), this.antennaService.onMoveAccount(src, dst)]);
		} catch {}
		const proxy = await this.systemAccountService.fetch('proxy');
		const followings = await this.followingsRepository.findBy({ followeeId: src.id, followerHost: IsNull(), followerId: Not(proxy.id) });
		const followJobs: RelationshipJobData[] = followings.map(f => ({ from: { id: f.followerId }, to: { id: dst.id } }));
		try { await this.adjustFollowingCounts(followJobs.map(j => j.from.id), src); } catch {}
		this.queueService.createFollowJob(followJobs);
	}

	@bindThis
	public async copyBlocking(src: ThinUser, dst: ThinUser): Promise<void> {
		const [srcBlockings, dstBlockings] = await Promise.all([
			this.blockingsRepository.findBy({ blockeeId: src.id }),
			this.blockingsRepository.findBy({ blockeeId: dst.id }),
		]);
		const existing = new Set(dstBlockings.map(b => b.blockerId));
		this.queueService.createBlockJob(srcBlockings.filter(b => !existing.has(b.blockerId)).map(b => ({ from: { id: b.blockerId }, to: { id: dst.id } })));
	}

	@bindThis
	public async copyMutings(src: ThinUser, dst: ThinUser): Promise<void> {
		const oldMutings = await this.mutingsRepository.findBy([{ muteeId: src.id, expiresAt: IsNull() }, { muteeId: src.id, expiresAt: MoreThan(new Date()) }]);
		if (oldMutings.length === 0) return;
		const existing = new Set((await this.mutingsRepository.findBy({ muteeId: dst.id, expiresAt: IsNull() })).map(m => m.muterId));
		const usedIds = new Set<string>();
		const rows = oldMutings.filter(m => !existing.has(m.muterId)).map(m => {
			let id: string;
			do { id = this.idService.gen(); } while (usedIds.has(id));
			usedIds.add(id);
			return { ...m, id, muteeId: dst.id };
		});
		if (rows.length === 0) return;
		await this.mutingsRepository.insert(rows);
		const muterIds = [...new Set(rows.map(r => r.muterId))];
		if (this.cacheService?.userMutingsCache) {
			await Promise.all(muterIds.map(id => this.cacheService!.userMutingsCache.delete(id).catch(() => {})));
		}
		for (const r of rows) {
			this.globalEventService.publishInternalEvent('mute', { muterId: r.muterId, muteeId: dst.id });
		}
	}

	@bindThis
	public async copyRoles(src: ThinUser, dst: ThinUser): Promise<void> {
		const [assigns, roles] = await Promise.all([this.roleService.getUserAssigns(src.id), this.roleService.getRoles()]);
		for (const a of assigns) {
			if (!roles.find(r => r.id === a.roleId)?.preserveAssignmentOnMoveAccount) continue;
			try { await this.roleService.assign(dst.id, a.roleId, a.expiresAt); } catch (e) { if (!(e instanceof RoleService.AlreadyAssignedError)) throw e; }
		}
	}

	@bindThis
	public async updateLists(src: ThinUser, dst: MiUser): Promise<void> {
		await this.userListService.copyMemberships(src, dst);
	}

	@bindThis
	private async adjustFollowingCounts(localFollowerIds: string[], oldAccount: MiUser): Promise<void> {
		if (localFollowerIds.length === 0) return;
		await this.usersRepository.update({ id: oldAccount.id }, { followersCount: 0, followingCount: 0 });
		await this.usersRepository.decrement({ id: In(localFollowerIds) }, 'followingCount', 1);
		const oldFollowings = await this.followingsRepository.findBy({ followerId: oldAccount.id });
		if (oldFollowings.length > 0) await this.usersRepository.decrement({ id: In(oldFollowings.map(f => f.followeeId)) }, 'followersCount', 1);

		if (this.meta.enableStatsForFederatedInstances && this.userEntityService.isRemoteUser(oldAccount)) {
			void this.federatedInstanceService.fetchOrRegister(oldAccount.host).then(i => {
				this.instancesRepository.decrement({ id: i.id }, 'followersCount', localFollowerIds.length);
				if (this.meta.enableChartsForFederatedInstances) this.instanceChart.updateFollowers(i.host, false);
			});
		}
		for (const followerId of localFollowerIds) this.perUserFollowingChart.update({ id: followerId, host: null }, oldAccount, false);
	}

	@bindThis
	public async validateAlsoKnownAs(
		dst: MiLocalUser | MiRemoteUser,
		check: (oldUser: MiLocalUser | MiRemoteUser | null, newUser: MiLocalUser | MiRemoteUser) => boolean | Promise<boolean> = () => true,
		instant = false,
	): Promise<MiLocalUser | MiRemoteUser | null> {
		let resultUser: MiLocalUser | MiRemoteUser | null = null;
		const isRemoteDst = this.userEntityService.isRemoteUser(dst);
		if (this.userEntityService.isRemoteUser(dst)) {
			if (Date.now() - (dst.lastFetchedAt?.getTime() ?? 0) > 10 * 1000) await this.apPersonService.updatePerson(dst.uri);
			dst = await this.apPersonService.fetchPerson(dst.uri) ?? dst;
		}
		if (!dst.alsoKnownAs?.length) return null;
		const dstUri = this.userEntityService.getUserUri(dst);

		for (const srcUri of dst.alsoKnownAs) {
			try {
				let src = await this.apPersonService.fetchPerson(srcUri);
				if (!src) continue;
				if (isRemoteDst) {
					if (Date.now() - (src.lastFetchedAt?.getTime() ?? 0) > 10 * 1000) await this.apPersonService.updatePerson(srcUri);
					src = await this.apPersonService.fetchPerson(srcUri) ?? src;
				}
				if (src.movedToUri === dstUri) {
					if (await check(resultUser, src)) resultUser = src;
					if (instant && resultUser) return resultUser;
				}
			} catch {}
		}
		return resultUser;
	}
}
