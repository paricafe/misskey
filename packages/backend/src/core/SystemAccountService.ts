/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { OnApplicationShutdown } from '@nestjs/common';
import { DataSource, IsNull } from 'typeorm';
import * as Redis from 'ioredis';
import bcrypt from 'bcryptjs';
import { MiLocalUser, MiUser } from '@/models/User.js';
import { MiSystemAccount, MiUsedUsername, MiUserKeypair, MiUserProfile, type UsersRepository, type SystemAccountsRepository } from '@/models/_.js';
import type { MiMeta, UserProfilesRepository } from '@/models/_.js';
import type { GlobalEvents } from '@/core/GlobalEventService.js';
import { subscribeInternalEvent } from '@/misc/redis-pubsub-bus.js';
import { MemoryKVCache } from '@/misc/cache.js';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { generateNativeUserToken } from '@/misc/token.js';
import { IdService } from '@/core/IdService.js';
import { genRsaKeyPair } from '@/misc/gen-key-pair.js';

export const SYSTEM_ACCOUNT_TYPES = ['actor', 'relay', 'proxy'] as const;

@Injectable()
export class SystemAccountService implements OnApplicationShutdown {
	private cache = new MemoryKVCache<MiLocalUser>(1000 * 60 * 10);
	private unsubscribeInternal?: () => void;

	constructor(
		@Inject(DI.redisForSub) private redisForSub: Redis.Redis,
		@Inject(DI.db) private db: DataSource,
		@Inject(DI.meta) private meta: MiMeta,
		@Inject(DI.systemAccountsRepository) private systemAccountsRepository: SystemAccountsRepository,
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.userProfilesRepository) private userProfilesRepository: UserProfilesRepository,
		private idService: IdService,
	) {
		this.unsubscribeInternal = subscribeInternalEvent(this.redisForSub, this.onInternalEvent);
	}

	@bindThis
	private async onInternalEvent(event: GlobalEvents['internal']['payload']): Promise<void> {
		if (event.type === 'metaUpdated' && event.body.before != null && event.body.before.name !== event.body.after.name) {
			for (const account of SYSTEM_ACCOUNT_TYPES) {
				await this.updateCorrespondingUserProfile(account, { name: event.body.after.name });
			}
		}
	}

	@bindThis
	public async list(): Promise<MiSystemAccount[]> {
		return this.systemAccountsRepository.findBy({});
	}

	@bindThis
	public async fetch(type: typeof SYSTEM_ACCOUNT_TYPES[number]): Promise<MiLocalUser> {
		const cached = this.cache.get(type);
		if (cached) return cached;

		const systemAccount = await this.systemAccountsRepository.findOne({ where: { type }, relations: { user: true } });
		const user = systemAccount
			? (systemAccount.user as MiLocalUser)
			: await this.createCorrespondingUser(type, { username: `system.${type}`, name: this.meta.name });
		this.cache.set(type, user);
		return user;
	}

	@bindThis
	private async createCorrespondingUser(type: typeof SYSTEM_ACCOUNT_TYPES[number], extra: {
		username: MiUser['username'];
		name?: MiUser['name'];
	}): Promise<MiLocalUser> {
		const hash = await bcrypt.hash(randomUUID(), await bcrypt.genSalt(8));
		const secret = generateNativeUserToken();
		const keyPair = await genRsaKeyPair();
		const usernameLower = extra.username.toLowerCase();
		let account!: MiUser;

		await this.db.transaction(async em => {
			const exist = await em.findOneBy(MiUser, { usernameLower, host: IsNull() });
			if (exist) {
				account = exist;
				return;
			}
			account = await em.insert(MiUser, {
				id: this.idService.gen(),
				username: extra.username,
				usernameLower,
				host: null,
				token: secret,
				isLocked: true,
				isExplorable: false,
				isBot: true,
				name: extra.name,
			}).then(x => em.findOneByOrFail(MiUser, x.identifiers[0]));

			await em.insert(MiUserKeypair, { publicKey: keyPair.publicKey, privateKey: keyPair.privateKey, userId: account.id });
			await em.insert(MiUserProfile, { userId: account.id, autoAcceptFollowed: false, password: hash });
			await em.insert(MiUsedUsername, { createdAt: new Date(), username: usernameLower });
			await em.insert(MiSystemAccount, { id: this.idService.gen(), userId: account.id, type });
		});

		return account as MiLocalUser;
	}

	@bindThis
	public async updateCorrespondingUserProfile(type: typeof SYSTEM_ACCOUNT_TYPES[number], extra: {
		name?: string | null;
		description?: MiUserProfile['description'];
	}): Promise<MiLocalUser> {
		const user = await this.fetch(type);
		if (extra.name !== undefined) await this.usersRepository.update(user.id, { name: extra.name });
		if (extra.description !== undefined) await this.userProfilesRepository.update(user.id, { description: extra.description });

		const updated = await this.usersRepository.findOneByOrFail({ id: user.id }) as MiLocalUser;
		this.cache.set(type, updated);
		return updated;
	}

	@bindThis
	public dispose(): void {
		this.unsubscribeInternal?.();
		this.unsubscribeInternal = undefined;
		this.cache.dispose();
	}

	@bindThis
	public onApplicationShutdown(_signal?: string): void {
		this.dispose();
	}
}
