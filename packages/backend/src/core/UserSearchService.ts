/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { Brackets, type SelectQueryBuilder } from 'typeorm';
import { DI } from '@/di-symbols.js';
import { type FollowingsRepository, MiUser, type MutingsRepository, type UserProfilesRepository, type UsersRepository } from '@/models/_.js';
import { bindThis } from '@/decorators.js';
import { sqlLikeEscape } from '@/misc/sql-like-escape.js';
import type { Config } from '@/config.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { Packed } from '@/misc/json-schema.js';

type SearchParams = { username?: string | null; host?: string | null; activeThreshold?: Date };
const defaultActiveThreshold = () => new Date(Date.now() - 1000 * 60 * 60 * 24 * 30);

@Injectable()
export class UserSearchService {
	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.userProfilesRepository) private userProfilesRepository: UserProfilesRepository,
		@Inject(DI.followingsRepository) private followingsRepository: FollowingsRepository,
		@Inject(DI.mutingsRepository) private mutingsRepository: MutingsRepository,
		private userEntityService: UserEntityService,
	) {}

	@bindThis
	public async searchByUsernameAndHost(
		params: SearchParams,
		opts?: { limit?: number; detail?: boolean },
		me?: MiUser | null,
	): Promise<Packed<'User'>[]> {
		const queries = me ? this.buildSearchUserQueries(me, params) : this.buildSearchUserNoLoginQueries(params);
		let resultSet = new Set<MiUser['id']>();
		const limit = opts?.limit ?? 10;
		for (const query of queries) {
			const ids = (await query.select('user.id').limit(limit - resultSet.size).orderBy('user.usernameLower', 'ASC').getRawMany<{ user_id: MiUser['id'] }>()).map(x => x.user_id);
			resultSet = new Set([...resultSet, ...ids]);
			if (resultSet.size >= limit) break;
		}
		return this.userEntityService.packMany<'UserLite' | 'UserDetailed'>([...resultSet].slice(0, limit), me, { schema: opts?.detail ? 'UserDetailed' : 'UserLite' });
	}

	@bindThis
	private buildSearchUserQueries(me: MiUser, params: SearchParams) {
		const activeThreshold = params.activeThreshold ?? defaultActiveThreshold();
		const followQ = this.followingsRepository.createQueryBuilder('following').select('following.followeeId').where('following.followerId = :followerId', { followerId: me.id });
		const make = (cond: string, inactiveOrNull: boolean | null) => {
			const q = this.generateUserQueryBuilder(params).andWhere(`user.id ${cond} (${followQ.getQuery()})`);
			if (inactiveOrNull === true) q.andWhere('user.updatedAt > :activeThreshold', { activeThreshold });
			else if (inactiveOrNull === false) q.andWhere(new Brackets(qb => qb.where('user.updatedAt IS NULL').orWhere('user.updatedAt <= :activeThreshold', { activeThreshold })));
			else q.andWhere('user.updatedAt <= :activeThreshold', { activeThreshold });
			return q.setParameters(followQ.getParameters());
		};
		return [make('IN', true), make('IN', false), make('NOT IN', true), make('NOT IN', null)];
	}

	@bindThis
	private buildSearchUserNoLoginQueries(params: SearchParams) {
		const activeThreshold = params.activeThreshold ?? defaultActiveThreshold();
		return [
			this.generateUserQueryBuilder(params).andWhere(new Brackets(qb => qb.where('user.updatedAt IS NULL').orWhere('user.updatedAt > :activeThreshold', { activeThreshold }))),
			this.generateUserQueryBuilder(params).andWhere('user.updatedAt <= :activeThreshold', { activeThreshold }),
		];
	}

	@bindThis
	private generateUserQueryBuilder(params: SearchParams): SelectQueryBuilder<MiUser> {
		const q = this.usersRepository.createQueryBuilder('user');
		if (params.username) q.andWhere('user.usernameLower LIKE :username', { username: `${sqlLikeEscape(params.username.toLowerCase())}%` });
		if (params.host) {
			if (params.host === this.config.hostname || params.host === '.') q.andWhere('user.host IS NULL');
			else q.andWhere('user.host LIKE :host', { host: `${sqlLikeEscape(params.host.toLowerCase())}%` });
		}
		return q.andWhere('user.isSuspended = FALSE');
	}

	@bindThis
	public async search(query: string, meId: MiUser['id'] | null, options: Partial<{ limit: number; offset: number; origin: 'local' | 'remote' | 'combined' }> = {}) {
		const activeThreshold = defaultActiveThreshold();
		const isUsername = query.startsWith('@') && !query.includes(' ') && query.indexOf('@', 1) === -1;
		const mutingQuery = meId == null ? null : this.mutingsRepository.createQueryBuilder('muting').select('muting.muteeId').where('muting.muterId = :muterId', { muterId: meId });

		const applyOrigin = <T extends import('typeorm').ObjectLiteral>(qb: SelectQueryBuilder<T>, col: string) => {
			if (options.origin === 'local') qb.andWhere(`${col} IS NULL`);
			else if (options.origin === 'remote') qb.andWhere(`${col} IS NOT NULL`);
		};

		const usePgroonga = this.config.fulltextSearch?.provider === 'sqlPgroonga';
		const likePattern = usePgroonga ? null : `%${sqlLikeEscape(query)}%`;

		const nameQuery = this.usersRepository.createQueryBuilder('user')
			.where(new Brackets(qb => {
				if (usePgroonga) qb.where('user.name &@ :query', { query });
				else qb.where('user.name ILIKE :query', { query: likePattern });
				if (isUsername) qb.orWhere('user.usernameLower LIKE :username', { username: `${sqlLikeEscape(query.replace('@', '').toLowerCase())}%` });
				else if (this.userEntityService.validateLocalUsername(query)) qb.orWhere('user.usernameLower LIKE :username', { username: `%${sqlLikeEscape(query.toLowerCase())}%` });
			}))
			.andWhere(new Brackets(qb => qb.where('user.updatedAt IS NULL').orWhere('user.updatedAt > :activeThreshold', { activeThreshold })))
			.andWhere('user.isSuspended = FALSE');
		if (mutingQuery) nameQuery.andWhere(`user.id NOT IN (${mutingQuery.getQuery()})`).setParameters(mutingQuery.getParameters());
		applyOrigin(nameQuery, 'user.host');

		let users = await nameQuery.orderBy('user.updatedAt', 'DESC', 'NULLS LAST').limit(options.limit).offset(options.offset).getMany();
		if (users.length < (options.limit ?? 30)) {
			const profQuery = this.userProfilesRepository.createQueryBuilder('prof').select('prof.userId');
			if (usePgroonga) profQuery.where('prof.description &@ :query', { query });
			else profQuery.where('prof.description ILIKE :query', { query: likePattern });
			if (mutingQuery) profQuery.andWhere(`prof.userId NOT IN (${mutingQuery.getQuery()})`).setParameters(mutingQuery.getParameters());
			applyOrigin(profQuery, 'prof.userHost');
			const userQuery = this.usersRepository.createQueryBuilder('user')
				.where(`user.id IN (${profQuery.getQuery()})`)
				.andWhere(new Brackets(qb => qb.where('user.updatedAt IS NULL').orWhere('user.updatedAt > :activeThreshold', { activeThreshold })))
				.andWhere('user.isSuspended = FALSE')
				.setParameters(profQuery.getParameters());
			users = users.concat(await userQuery.orderBy('user.updatedAt', 'DESC', 'NULLS LAST').limit(options.limit).offset(options.offset).getMany());
		}
		return users;
	}
}
