/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, OnApplicationShutdown } from '@nestjs/common';
import { DI } from '@/di-symbols.js';
import type { NotesRepository, UserPublickeysRepository, UsersRepository } from '@/models/_.js';
import type { Config } from '@/config.js';
import { MemoryKVCache } from '@/misc/cache.js';
import type { MiUserPublickey } from '@/models/user-models.js';
import { CacheService } from '@/core/CacheService.js';
import { UtilityService } from '@/core/UtilityService.js';
import type { MiNote } from '@/models/Note.js';
import { bindThis } from '@/decorators.js';
import { MiLocalUser, MiRemoteUser } from '@/models/User.js';
import { getApId } from './type.js';
import { ApPersonService } from './models/ApPersonService.js';
import type { IObject } from './type.js';

export type UriParseResult =
	| { local: true; id: string; type: string; rest?: string }
	| { local: false; uri: string };

@Injectable()
export class ApDbResolverService implements OnApplicationShutdown {
	private publicKeyCache = new MemoryKVCache<MiUserPublickey>(1000 * 60 * 60 * 12);
	private publicKeyByUserIdCache = new MemoryKVCache<MiUserPublickey>(1000 * 60 * 60 * 12);

	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.notesRepository) private notesRepository: NotesRepository,
		@Inject(DI.userPublickeysRepository) private userPublickeysRepository: UserPublickeysRepository,
		private cacheService: CacheService,
		private apPersonService: ApPersonService,
		private utilityService: UtilityService,
	) {}

	@bindThis
	public parseUri(value: string | IObject): UriParseResult {
		const uri = new URL(getApId(value));
		if (this.utilityService.toPuny(uri.host) !== this.utilityService.toPuny(this.config.host)) {
			return { local: false, uri: uri.href };
		}
		const [, type, id, ...rest] = uri.pathname.split('/');
		return { local: true, type, id, rest: rest.length === 0 ? undefined : rest.join('/') };
	}

	@bindThis
	public async getNoteFromApId(value: string | IObject): Promise<MiNote | null> {
		const parsed = this.parseUri(value);
		if (parsed.local) {
			return parsed.type === 'notes' ? await this.notesRepository.findOneBy({ id: parsed.id }) : null;
		}
		return await this.notesRepository.findOneBy({ uri: parsed.uri });
	}

	@bindThis
	public async getUserFromApId(value: string | IObject): Promise<MiLocalUser | MiRemoteUser | null> {
		const parsed = this.parseUri(value);
		if (parsed.local) {
			if (parsed.type !== 'users') return null;
			return await this.cacheService.userByIdCache.fetchMaybe(
				parsed.id,
				() => this.usersRepository.findOneBy({ id: parsed.id, isDeleted: false }).then(x => x ?? undefined),
			) as MiLocalUser | undefined ?? null;
		}
		return await this.cacheService.uriPersonCache.fetch(
			parsed.uri,
			() => this.usersRepository.findOneBy({ uri: parsed.uri, isDeleted: false }),
		) as MiRemoteUser | null;
	}

	@bindThis
	public async getAuthUserFromKeyId(keyId: string): Promise<{ user: MiRemoteUser; key: MiUserPublickey } | null> {
		const key = await this.publicKeyCache.fetchMaybe(
			keyId,
			async () => (await this.userPublickeysRepository.findOneBy({ keyId })) ?? undefined,
		);
		if (key == null) return null;
		const user = await this.cacheService.findUserById(key.userId).catch(() => null) as MiRemoteUser | null;
		if (user == null || user.isDeleted) return null;
		return { user, key };
	}

	@bindThis
	public async getAuthUserFromApId(uri: string): Promise<{ user: MiRemoteUser; key: MiUserPublickey | null } | null> {
		const user = await this.apPersonService.resolvePerson(uri) as MiRemoteUser;
		if (user.isDeleted) return null;
		const key = await this.publicKeyByUserIdCache.fetchMaybe(
			user.id,
			async () => (await this.userPublickeysRepository.findOneBy({ userId: user.id })) ?? undefined,
		);
		return { user, key: key ?? null };
	}

	@bindThis
	public dispose(): void {
		this.publicKeyCache.dispose();
		this.publicKeyByUserIdCache.dispose();
	}

	@bindThis
	public onApplicationShutdown(_signal?: string): void {
		this.dispose();
	}
}
