/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, Optional } from '@nestjs/common';
import { Brackets, type SelectQueryBuilder } from 'typeorm';
import { DI } from '@/di-symbols.js';
import { type FollowingsRepository, MiUser, type MutingsRepository, type UserProfilesRepository, type UsersRepository } from '@/models/_.js';
import { bindThis } from '@/decorators.js';
import { sqlLikeEscape } from '@/misc/sql-like-escape.js';
import type { Config } from '@/config.js';
import { CacheService } from '@/core/CacheService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { Packed } from '@/misc/json-schema.js';

type SearchParams = { username?: string | null; host?: string | null; activeThreshold?: Date };
const defaultActiveThreshold = () => new Date(Date.now() - 1000 * 60 * 60 * 24 * 30);
const INLINE_MUTING_LIMIT = 500;

@Injectable()
export class UserSearchService {
	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.userProfilesRepository) private userProfilesRepository: UserProfilesRepository,
		@Inject(DI.followingsRepository) private followingsRepository: FollowingsRepository,
		@Inject(DI.mutingsRepository) private mutingsRepository: MutingsRepository,
		private userEntityService: UserEntityService,
		@Optional() private cacheService?: CacheService,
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
		const limit = options.limit ?? 30;
		const offset = options.offset ?? 0;
		const activeThreshold = defaultActiveThreshold();
		const isUsername = query.startsWith('@') && !query.includes(' ') && query.indexOf('@', 1) === -1;
		const mutedUserIds = meId != null && this.cacheService?.userMutingsCache
			? await this.cacheService.userMutingsCache.fetch(meId)
			: null;
		const mutingQuery = meId != null && (mutedUserIds == null || mutedUserIds.size > INLINE_MUTING_LIMIT)
			? this.mutingsRepository.createQueryBuilder('muting').select('muting.muteeId').where('muting.muterId = :muterId', { muterId: meId })
			: null;

		const applyOrigin = <T extends import('typeorm').ObjectLiteral>(qb: SelectQueryBuilder<T>, col: string) => {
			if (options.origin === 'local') qb.andWhere(`${col} IS NULL`);
			else if (options.origin === 'remote') qb.andWhere(`${col} IS NOT NULL`);
		};

		const applyMuting = <T extends import('typeorm').ObjectLiteral>(qb: SelectQueryBuilder<T>, col: string) => {
			if (mutedUserIds != null && mutedUserIds.size <= INLINE_MUTING_LIMIT) {
				if (mutedUserIds.size > 0) {
					qb.andWhere(`${col} != ALL(:mutedUserIds::varchar[])`, { mutedUserIds: [...mutedUserIds] });
				}
				return;
			}
			if (mutingQuery) {
				qb.andWhere(`${col} NOT IN (${mutingQuery.getQuery()})`).setParameters(mutingQuery.getParameters());
			}
		};

		const applyOrder = (qb: SelectQueryBuilder<MiUser>) => {
			qb.orderBy('user.updatedAt', 'DESC', 'NULLS LAST');
			if (typeof qb.addOrderBy === 'function') qb.addOrderBy('user.id', 'DESC');
			return qb;
		};

		const usePgroonga = this.config.fulltextSearch?.provider === 'sqlPgroonga';
		const likePattern = usePgroonga ? null : `%${sqlLikeEscape(query)}%`;
		const matchesLocalUsername = !isUsername && this.userEntityService.validateLocalUsername(query);
		const usernamePattern = isUsername
			? `${sqlLikeEscape(query.replace('@', '').toLowerCase())}%`
			: matchesLocalUsername
				? `%${sqlLikeEscape(query.toLowerCase())}%`
				: null;

		const buildNameBaseQuery = (alias = 'user') => {
			const qb = this.usersRepository.createQueryBuilder(alias)
				.where(new Brackets(inner => {
					if (usePgroonga) inner.where(`${alias}.name &@ :query`, { query });
					else inner.where(`${alias}.name ILIKE :query`, { query: likePattern });
					if (usernamePattern != null) inner.orWhere(`${alias}.usernameLower LIKE :username`, { username: usernamePattern });
				}))
				.andWhere(new Brackets(inner => inner.where(`${alias}.updatedAt IS NULL`).orWhere(`${alias}.updatedAt > :activeThreshold`, { activeThreshold })))
				.andWhere(`${alias}.isSuspended = FALSE`);
			applyMuting(qb, `${alias}.id`);
			applyOrigin(qb, `${alias}.host`);
			return qb;
		};

		const nameQuery = applyOrder(buildNameBaseQuery('user'));
		let users = await nameQuery.limit(limit).offset(offset).getMany();
		if (users.length < limit) {
			const remaining = limit - users.length;
			let descOffset = 0;
			if (offset > 0 && users.length === 0) {
				const nameTotal = await buildNameBaseQuery('name_count').getCount();
				descOffset = Math.max(0, offset - nameTotal);
			}

			const profQuery = this.userProfilesRepository.createQueryBuilder('prof').select('prof.userId');
			if (usePgroonga) profQuery.where('prof.description &@ :query', { query });
			else profQuery.where('prof.description ILIKE :query', { query: likePattern });
			applyMuting(profQuery, 'prof.userId');
			applyOrigin(profQuery, 'prof.userHost');

			const userQuery = this.usersRepository.createQueryBuilder('user')
				.where(`user.id IN (${profQuery.getQuery()})`)
				.andWhere(new Brackets(qb => qb.where('user.updatedAt IS NULL').orWhere('user.updatedAt > :activeThreshold', { activeThreshold })))
				.andWhere('user.isSuspended = FALSE')
				.setParameters(profQuery.getParameters());

			if (offset === 0) {
				if (users.length > 0) {
					userQuery.andWhere('user.id NOT IN (:...matchedNameUserIds)', { matchedNameUserIds: users.map(u => u.id) });
				}
			} else {
				const nameIdsSubquery = buildNameBaseQuery('name_match').select('name_match.id');
				userQuery.andWhere(`user.id NOT IN (${nameIdsSubquery.getQuery()})`).setParameters(nameIdsSubquery.getParameters());
			}

			users = users.concat(await applyOrder(userQuery).limit(remaining).offset(descOffset).getMany());
		}
		return users;
	}
}
