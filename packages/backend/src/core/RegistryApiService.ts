/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { DI } from '@/di-symbols.js';
import type { MiRegistryItem, RegistryItemsRepository } from '@/models/_.js';
import type { MiUser } from '@/models/User.js';
import { IdService } from '@/core/IdService.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { bindThis } from '@/decorators.js';

@Injectable()
export class RegistryApiService {
	constructor(
		@Inject(DI.registryItemsRepository) private registryItemsRepository: RegistryItemsRepository,
		private idService: IdService,
		private globalEventService: GlobalEventService,
	) {}

	private scopedQuery(userId: MiUser['id'], domain: string | null, scope: string[], key?: string) {
		const q = this.registryItemsRepository.createQueryBuilder('item')
			.where(domain != null ? 'item.domain = :domain' : 'item.domain IS NULL', domain != null ? { domain } : {})
			.andWhere('item.userId = :userId', { userId })
			.andWhere('item.scope = :scope', { scope });
		if (key !== undefined) q.andWhere('item.key = :key', { key });
		return q;
	}

	@bindThis
	public async set(userId: MiUser['id'], domain: string | null, scope: string[], key: string, value: any) {
		const existing = await this.scopedQuery(userId, domain, scope, key).limit(1).getOne();
		if (existing) {
			await this.registryItemsRepository.update(existing.id, { updatedAt: new Date(), value });
		} else {
			await this.registryItemsRepository.insert({ id: this.idService.gen(), updatedAt: new Date(), userId, domain, scope, key, value });
		}
		if (domain == null) this.globalEventService.publishMainStream(userId, 'registryUpdated', { scope, key, value });
	}

	@bindThis
	public async getItem(userId: MiUser['id'], domain: string | null, scope: string[], key: string): Promise<MiRegistryItem | null> {
		return this.scopedQuery(userId, domain, scope, key).limit(1).getOne();
	}

	@bindThis
	public async getAllItemsOfScope(userId: MiUser['id'], domain: string | null, scope: string[]): Promise<MiRegistryItem[]> {
		return this.scopedQuery(userId, domain, scope).getMany();
	}

	@bindThis
	public async getAllKeysOfScope(userId: MiUser['id'], domain: string | null, scope: string[]): Promise<string[]> {
		return (await this.scopedQuery(userId, domain, scope).select('item.key').getMany()).map(x => x.key);
	}

	@bindThis
	public async getAllScopeAndDomains(userId: MiUser['id']): Promise<{ domain: string | null; scopes: string[][] }[]> {
		const items = await this.registryItemsRepository.createQueryBuilder('item')
			.select(['item.scope', 'item.domain'])
			.where('item.userId = :userId', { userId })
			.getMany();

		const res: { domain: string | null; scopes: string[][] }[] = [];
		for (const item of items) {
			const target = res.find(x => x.domain === item.domain);
			if (!target) {
				res.push({ domain: item.domain, scopes: [item.scope] });
			} else if (!target.scopes.some(s => s.join('.') === item.scope.join('.'))) {
				target.scopes.push(item.scope);
			}
		}
		return res;
	}

	@bindThis
	public async remove(userId: MiUser['id'], domain: string | null, scope: string[], key: string) {
		await this.registryItemsRepository.createQueryBuilder().delete()
			.where(domain ? 'domain = :domain' : 'domain IS NULL', domain ? { domain } : {})
			.andWhere('userId = :userId', { userId })
			.andWhere('key = :key', { key })
			.andWhere('scope = :scope', { scope })
			.execute();
	}
}
