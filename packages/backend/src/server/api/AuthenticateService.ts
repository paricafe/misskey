/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, OnApplicationShutdown } from '@nestjs/common';
import { DI } from '@/di-symbols.js';
import type { AccessTokensRepository, AppsRepository, UsersRepository } from '@/models/_.js';
import type { MiLocalUser } from '@/models/User.js';
import type { MiAccessToken, MiApp } from '@/models/user-models.js';
import { MemoryKVCache } from '@/misc/cache.js';
import { CacheService } from '@/core/CacheService.js';
import { isNativeUserToken } from '@/misc/token.js';
import { bindThis } from '@/decorators.js';

export class AuthenticationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'AuthenticationError';
	}
}

const LAST_USED_AT_UPDATE_INTERVAL_MS = 60_000;

@Injectable()
export class AuthenticateService implements OnApplicationShutdown {
	private appCache = new MemoryKVCache<MiApp>(1000 * 60 * 60 * 24 * 7, 5_000);
	private lastUsedAtCache = new MemoryKVCache<number>(LAST_USED_AT_UPDATE_INTERVAL_MS, 20_000);

	constructor(
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.accessTokensRepository) private accessTokensRepository: AccessTokensRepository,
		@Inject(DI.appsRepository) private appsRepository: AppsRepository,
		private cacheService: CacheService,
	) {}

	@bindThis
	public async authenticate(token: string | null | undefined, options: { fresh?: boolean; updateLastUsedAt?: boolean } = {}): Promise<[MiLocalUser | null, MiAccessToken | null]> {
		if (token == null) return [null, null];

		if (isNativeUserToken(token)) {
			const findUser = () => this.usersRepository.findOneBy({ token }) as Promise<MiLocalUser | null>;
			const user = await (options.fresh ? findUser() : this.cacheService.localUserByNativeTokenCache.fetch(token, findUser));
			if (user == null) throw new AuthenticationError('user not found');
			return [user, null];
		}

		const accessToken = await this.accessTokensRepository.findOne({ where: [{ hash: token.toLowerCase() }, { token }] });
		if (accessToken == null) throw new AuthenticationError('invalid signature');

		if (options.updateLastUsedAt !== false) {
			const now = Date.now();
			const lastRecorded = Math.max(accessToken.lastUsedAt?.getTime() ?? 0, this.lastUsedAtCache.get(accessToken.id) ?? 0);
			if (lastRecorded === 0 || now - lastRecorded >= LAST_USED_AT_UPDATE_INTERVAL_MS) {
				this.lastUsedAtCache.set(accessToken.id, now);
				this.accessTokensRepository.update(accessToken.id, { lastUsedAt: new Date(now) });
			}
		}

		const findUser = () => this.usersRepository.findOneBy({ id: accessToken.userId }) as Promise<MiLocalUser>;
		const user = await (options.fresh ? findUser() : this.cacheService.localUserByIdCache.fetch(accessToken.userId, findUser));
		if (user == null) throw new AuthenticationError('user not found');

		if (accessToken.appId) {
			const findApp = () => this.appsRepository.findOneByOrFail({ id: accessToken.appId! });
			const app = await (options.fresh ? findApp() : this.appCache.fetch(accessToken.appId, findApp));
			return [user, { id: accessToken.id, permission: app.permission } as MiAccessToken];
		}
		return [user, accessToken];
	}

	@bindThis
	public async isCredentialValid(token: string, userId: MiLocalUser['id'], accessToken: MiAccessToken | null): Promise<boolean> {
		let latest: MiLocalUser | null;
		if (accessToken == null) {
			latest = await this.cacheService.localUserByNativeTokenCache.fetch(token,
				() => this.usersRepository.findOneBy({ token }) as Promise<MiLocalUser | null>);
		} else {
			if (!await this.accessTokensRepository.existsBy({ id: accessToken.id })) return false;
			latest = await this.cacheService.localUserByIdCache.fetch(userId,
				() => this.usersRepository.findOneBy({ id: userId }) as Promise<MiLocalUser>);
		}
		return latest != null && latest.id === userId && !latest.isSuspended && !latest.isDeleted;
	}

	@bindThis public dispose(): void { this.appCache.dispose(); this.lastUsedAtCache.dispose(); }
	@bindThis public onApplicationShutdown(_signal?: string): void { this.dispose(); }
}
