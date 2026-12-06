/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import * as Redis from 'ioredis';
import { DataSource } from 'typeorm';
import { DI } from '@/di-symbols.js';
import type { MiUser } from '@/models/User.js';
import { normalizeTag } from '@/misc/normalize-tag.js';
import { IdService } from '@/core/IdService.js';
import { MiHashtag } from '@/models/content-models.js';
import type { HashtagsRepository, MiMeta } from '@/models/_.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { bindThis } from '@/decorators.js';
import { FeaturedService } from '@/core/FeaturedService.js';
import { UtilityService } from '@/core/UtilityService.js';

type AttachedOrMentioned = 'attached' | 'mentioned';
type UpdatingHashtagColumn = {
	totalUserIds: keyof MiHashtag & `${AttachedOrMentioned}UserIds`;
	totalUsersCount: keyof MiHashtag & `${AttachedOrMentioned}UsersCount`;
	localUserIds: keyof MiHashtag & `${AttachedOrMentioned}LocalUserIds`;
	localUsersCount: keyof MiHashtag & `${AttachedOrMentioned}LocalUsersCount`;
	remoteUserIds: keyof MiHashtag & `${AttachedOrMentioned}RemoteUserIds`;
	remoteUsersCount: keyof MiHashtag & `${AttachedOrMentioned}RemoteUsersCount`;
};

const pad2 = (n: number) => n.toString().padStart(2, '0');
const formatWindow = (d: Date) => `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}`;

@Injectable()
export class HashtagService {
	constructor(
		@Inject(DI.db) private db: DataSource,
		@Inject(DI.meta) private meta: MiMeta,
		@Inject(DI.redis) private redisClient: Redis.Redis,
		@Inject(DI.hashtagsRepository) private hashtagsRepository: HashtagsRepository,
		private userEntityService: UserEntityService,
		private featuredService: FeaturedService,
		private idService: IdService,
		private utilityService: UtilityService,
	) {}

	@bindThis
	public async updateHashtags(user: { id: MiUser['id']; host: MiUser['host'] }, tags: string[]) {
		for (const tag of tags) await this.updateHashtag(user, tag);
	}

	@bindThis
	public async updateUsertags(user: MiUser, tags: string[]) {
		for (const tag of tags) await this.updateHashtag(user, tag, true, true);
		for (const tag of user.tags.filter(x => !tags.includes(x))) await this.updateHashtag(user, tag, true, false);
	}

	@bindThis
	public async updateHashtag(user: { id: MiUser['id']; host: MiUser['host'] }, tag: string, isUserAttached = false, inc = true) {
		tag = normalizeTag(tag);
		void this.updateHashtagsRanking(tag, user.id);
		const prefix = isUserAttached ? 'attached' : 'mentioned';
		const column = {
			totalUserIds: `${prefix}UserIds`, totalUsersCount: `${prefix}UsersCount`,
			localUserIds: `${prefix}LocalUserIds`, localUsersCount: `${prefix}LocalUsersCount`,
			remoteUserIds: `${prefix}RemoteUserIds`, remoteUsersCount: `${prefix}RemoteUsersCount`,
		} as UpdatingHashtagColumn;
		await this.mutateHashTag(user, tag, column, inc);
	}

	private async mutateHashTag(user: { id: MiUser['id']; host: MiUser['host'] }, tag: string, columns: UpdatingHashtagColumn, inc: boolean) {
		const isLocal = this.userEntityService.isLocalUser(user);
		const { totalUserIds, totalUsersCount } = columns;
		const scopeIds = isLocal ? columns.localUserIds : columns.remoteUserIds;
		const scopeCount = isLocal ? columns.localUsersCount : columns.remoteUsersCount;
		const runner = this.db.createQueryRunner('master');
		try {
			if (inc) {
				const append = (col: string) => `CASE WHEN NOT ("hashtag"."${col}" @> ARRAY[$2 ::varchar]) THEN array_append("hashtag"."${col}", $2) ELSE "hashtag"."${col}" END`;
				const incCol = (col: string, cnt: string) => `CASE WHEN NOT ("hashtag"."${col}" @> ARRAY[$2 ::varchar]) THEN "hashtag"."${cnt}" + 1 ELSE "hashtag"."${cnt}" END`;
				await runner.query(
					`INSERT into "hashtag"("id", "name", "${totalUserIds}", "${totalUsersCount}", "${scopeIds}", "${scopeCount}")
					 VALUES ($3, $1, ARRAY [$2], 1, ARRAY [$2], 1)
					 ON CONFLICT ("name") DO UPDATE SET
					   "${totalUserIds}" = ${append(totalUserIds)}, "${totalUsersCount}" = ${incCol(totalUserIds, totalUsersCount)},
					   "${scopeIds}" = ${append(scopeIds)}, "${scopeCount}" = ${incCol(scopeIds, scopeCount)}`,
					[tag, user.id, this.idService.gen()],
				);
			} else {
				const decCol = (col: string, cnt: string) => `CASE WHEN ("${col}" @> ARRAY[$2]) THEN "${cnt}" - 1 ELSE "${cnt}" END`;
				await runner.query(
					`UPDATE "hashtag" SET
					   "${totalUserIds}" = array_remove("${totalUserIds}", $2), "${totalUsersCount}" = ${decCol(totalUserIds, totalUsersCount)},
					   "${scopeIds}" = array_remove("${scopeIds}", $2), "${scopeCount}" = ${decCol(scopeIds, scopeCount)}
					 WHERE "name" = $1`,
					[tag, user.id],
				);
			}
		} finally { await runner.release(); }
	}

	@bindThis
	public async updateHashtagsRanking(hashtag: string, userId: MiUser['id']): Promise<void> {
		if (this.meta.hiddenTags.map(normalizeTag).includes(hashtag) || this.utilityService.isKeyWordIncluded(hashtag, this.meta.sensitiveWords)) return;
		const now = new Date();
		now.setMinutes(Math.floor(now.getMinutes() / 10) * 10, 0, 0);
		if (await this.redisClient.sismember(`hashtagUsers:${hashtag}`, userId) === 1) return;

		this.featuredService.updateHashtagsRanking(hashtag, 1);
		const p = this.redisClient.pipeline();
		p.pfadd(`hashtagUsers:${hashtag}:${formatWindow(now)}`, userId);
		p.expire(`hashtagUsers:${hashtag}:${formatWindow(now)}`, 60 * 60 * 24 * 3, 'NX');
		p.sadd(`hashtagUsers:${hashtag}`, userId);
		p.expire(`hashtagUsers:${hashtag}`, 60 * 60, 'NX');
		p.exec();
	}

	@bindThis
	public async getChart(hashtag: string, range: number): Promise<number[]> {
		const now = new Date();
		now.setMinutes(Math.floor(now.getMinutes() / 10) * 10, 0, 0);
		const p = this.redisClient.pipeline();
		for (let i = 0; i < range; i++) {
			p.pfcount(`hashtagUsers:${hashtag}:${formatWindow(now)}`);
			now.setMinutes(now.getMinutes() - (i * 10), 0, 0);
		}
		return (await p.exec())?.map(x => x[1] as number) ?? [];
	}

	@bindThis
	public async getCharts(hashtags: string[], range: number): Promise<Record<string, number[]>> {
		const now = new Date();
		now.setMinutes(Math.floor(now.getMinutes() / 10) * 10, 0, 0);
		const p = this.redisClient.pipeline();
		for (let i = 0; i < range; i++) {
			const w = formatWindow(now);
			for (const h of hashtags) p.pfcount(`hashtagUsers:${h}:${w}`);
			now.setMinutes(now.getMinutes() - (i * 10), 0, 0);
		}
		const result = await p.exec();
		if (result == null) return {};
		const charts = Object.fromEntries(hashtags.map(h => [h, [] as number[]]));
		for (let i = 0; i < range; i++) for (let j = 0; j < hashtags.length; j++) charts[hashtags[j]].push(result[(i * hashtags.length) + j][1] as number);
		return charts;
	}
}
