/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createHash } from 'node:crypto';
import { Inject, Injectable, OnApplicationShutdown } from '@nestjs/common';
import * as Redis from 'ioredis';
import { In, IsNull } from 'typeorm';
import { EmojiEntityService } from '@/core/entities/moderation-entities.js';
import { GlobalEventService, type GlobalEvents } from '@/core/GlobalEventService.js';
import { IdService } from '@/core/IdService.js';
import { ModerationLogService } from '@/core/ModerationLogService.js';
import { UtilityService } from '@/core/UtilityService.js';
import { bindThis } from '@/decorators.js';
import { DI } from '@/di-symbols.js';
import { MemoryKVCache, MemorySingleCache, RedisSingleCache } from '@/misc/cache.js';
import type { Packed } from '@/misc/json-schema.js';
import { subscribeInternalEvent } from '@/misc/redis-pubsub-bus.js';
import { sqlLikeEscape } from '@/misc/sql-like-escape.js';
import type { EmojisRepository, MiRole, MiUser } from '@/models/_.js';
import type { MiEmoji } from '@/models/moderation-models.js';
import type { Serialized } from '@/types.js';

function compareLowerNullsLast(a: string | null, b: string | null): number {
	if (a == null && b == null) return 0;
	if (a == null) return 1;
	if (b == null) return -1;
	const la = a.toLowerCase();
	const lb = b.toLowerCase();
	return la < lb ? -1 : la > lb ? 1 : 0;
}

export type PublicLocalEmojisSnapshot = {
	emojis: Packed<'EmojiSimple'>[];
	etag: string;
};

const parseEmojiStrRegexp = /^([-\w]+)(?:@([\w.-]+))?$/;

export const fetchEmojisHostTypes = [
	'local',
	'remote',
	'all',
] as const;
export type FetchEmojisHostTypes = typeof fetchEmojisHostTypes[number];
export const fetchEmojisSortKeys = [
	'+id',
	'-id',
	'+updatedAt',
	'-updatedAt',
	'+name',
	'-name',
	'+host',
	'-host',
	'+uri',
	'-uri',
	'+publicUrl',
	'-publicUrl',
	'+type',
	'-type',
	'+aliases',
	'-aliases',
	'+category',
	'-category',
	'+license',
	'-license',
	'+isSensitive',
	'-isSensitive',
	'+localOnly',
	'-localOnly',
	'+roleIdsThatCanBeUsedThisEmojiAsReaction',
	'-roleIdsThatCanBeUsedThisEmojiAsReaction',
] as const;
export type FetchEmojisSortKeys = typeof fetchEmojisSortKeys[number];

@Injectable()
export class CustomEmojiService implements OnApplicationShutdown {
	private emojisCache: MemoryKVCache<MiEmoji>;
	private missingSingleEmojiCache: MemoryKVCache<true>;
	private publicLocalEmojisSnapshotCache: MemorySingleCache<PublicLocalEmojisSnapshot>;
	private unsubscribeInternal: (() => void) | undefined;
	public localEmojisCache: RedisSingleCache<Map<string, MiEmoji>>;

	constructor(
		@Inject(DI.redis)
		private redisClient: Redis.Redis,
		@Inject(DI.redisForSub)
		private redisForSub: Redis.Redis,
		@Inject(DI.emojisRepository)
		private emojisRepository: EmojisRepository,
		private utilityService: UtilityService,
		private idService: IdService,
		private emojiEntityService: EmojiEntityService,
		private moderationLogService: ModerationLogService,
		private globalEventService: GlobalEventService,
	) {
		this.emojisCache = new MemoryKVCache<MiEmoji>(1000 * 60 * 60 * 12, 50_000);
		this.missingSingleEmojiCache = new MemoryKVCache<true>(1000 * 60, 20_000);
		this.publicLocalEmojisSnapshotCache = new MemorySingleCache<PublicLocalEmojisSnapshot>(1000 * 60 * 10);

		this.localEmojisCache = new RedisSingleCache<Map<string, MiEmoji>>(this.redisClient, 'localEmojis', {
			lifetime: 1000 * 60 * 30,
			memoryCacheLifetime: 1000 * 60 * 10,
			fetcher: () => this.emojisRepository.find({ where: { host: IsNull() } }).then(emojis => new Map(emojis.map(emoji => [emoji.name, emoji]))),
			toRedisConverter: (value) => JSON.stringify(Array.from(value.values())),
			fromRedisConverter: (value) => {
				return new Map(JSON.parse(value).map((x: Serialized<MiEmoji>) => [x.name, {
					...x,
					updatedAt: x.updatedAt ? new Date(x.updatedAt) : null,
				}]));
			},
		});

		this.unsubscribeInternal = subscribeInternalEvent(this.redisForSub, this.onInternalEvent);
	}

	@bindThis
	private onInternalEvent(event: GlobalEvents['internal']['payload']): void {
		if (event.type === 'localEmojisUpdated') {
			this.publicLocalEmojisSnapshotCache.delete();
			void this.localEmojisCache.delete().catch(() => {});
		}
	}

	@bindThis
	private async refreshLocalEmojis(): Promise<void> {
		this.publicLocalEmojisSnapshotCache.delete();
		await this.localEmojisCache.delete().catch(() => {});
		this.globalEventService.publishInternalEvent('localEmojisUpdated', {});
	}

	@bindThis
	public async getPublicLocalEmojisSnapshot(): Promise<PublicLocalEmojisSnapshot> {
		return this.publicLocalEmojisSnapshotCache.fetch(async () => {
			const localMap = await this.localEmojisCache.fetch();
			const sorted = Array.from(localMap.values()).sort(
				(a, b) => compareLowerNullsLast(a.category, b.category) || compareLowerNullsLast(a.name, b.name),
			);
			const emojis = await this.emojiEntityService.packSimpleMany(sorted);
			const digest = createHash('sha256').update(JSON.stringify(emojis)).digest('base64url').slice(0, 24);
			return {
				emojis,
				etag: `W/"${digest}"`,
			};
		});
	}

	@bindThis
	public async add(data: {
		originalUrl: string;
		publicUrl: string;
		fileType: string;
		name: string;
		category: string | null;
		aliases: string[];
		host: string | null;
		license: string | null;
		isSensitive: boolean;
		localOnly: boolean;
		roleIdsThatCanBeUsedThisEmojiAsReaction: MiRole['id'][];
	}, moderator?: MiUser): Promise<MiEmoji> {
		const emoji = await this.emojisRepository.insertOne({
			id: this.idService.gen(),
			updatedAt: new Date(),
			name: data.name,
			category: data.category,
			host: data.host,
			aliases: data.aliases,
			originalUrl: data.originalUrl,
			publicUrl: data.publicUrl,
			type: data.fileType,
			license: data.license,
			isSensitive: data.isSensitive,
			localOnly: data.localOnly,
			roleIdsThatCanBeUsedThisEmojiAsReaction: data.roleIdsThatCanBeUsedThisEmojiAsReaction,
		});

		if (data.host == null) {
			await this.refreshLocalEmojis();

			this.globalEventService.publishBroadcastStream('emojiAdded', {
				emoji: await this.emojiEntityService.packDetailed(emoji.id),
			});

			if (moderator) {
				this.moderationLogService.log(moderator, 'addCustomEmoji', {
					emojiId: emoji.id,
					emoji: emoji,
				});
			}
		} else {
			const key = `${emoji.name} ${emoji.host}`;
			this.missingSingleEmojiCache.delete(key);
			this.emojisCache.set(key, emoji);
		}

		return emoji;
	}

	@bindThis
	public async update(data: (
		{ id: MiEmoji['id'], name?: string; } | { name: string; id?: MiEmoji['id'], }
		) & {
			originalUrl?: string;
			publicUrl?: string;
			fileType?: string;
			category?: string | null;
			aliases?: string[];
			license?: string | null;
			isSensitive?: boolean;
			localOnly?: boolean;
			roleIdsThatCanBeUsedThisEmojiAsReaction?: MiRole['id'][];
		}, moderator?: MiUser): Promise<
		null
		| 'NO_SUCH_EMOJI'
		| 'SAME_NAME_EMOJI_EXISTS'
		> {
		const emoji = data.id
			? await this.getEmojiById(data.id)
			: data.name ? await this.getEmojiByName(data.name) : null;
		if (emoji === null) return 'NO_SUCH_EMOJI';
		const id = emoji.id;

		const doNameUpdate = data.id && data.name && (data.name !== emoji.name);
		if (doNameUpdate) {
			if (data.name) {
				const isDuplicate = await this.checkDuplicate(data.name);
				if (isDuplicate) return 'SAME_NAME_EMOJI_EXISTS';
			}
		}

		await this.emojisRepository.update(emoji.id, {
			updatedAt: new Date(),
			name: data.name,
			category: data.category,
			aliases: data.aliases,
			license: data.license,
			isSensitive: data.isSensitive,
			localOnly: data.localOnly,
			originalUrl: data.originalUrl,
			publicUrl: data.publicUrl,
			type: data.fileType,
			roleIdsThatCanBeUsedThisEmojiAsReaction: data.roleIdsThatCanBeUsedThisEmojiAsReaction ?? undefined,
		});

		await this.refreshLocalEmojis();

		const packed = await this.emojiEntityService.packDetailed(emoji.id);

		if (!doNameUpdate) {
			this.globalEventService.publishBroadcastStream('emojiUpdated', {
				emojis: [packed],
			});
		} else {
			this.globalEventService.publishBroadcastStream('emojiDeleted', {
				emojis: [await this.emojiEntityService.packDetailed(emoji)],
			});

			this.globalEventService.publishBroadcastStream('emojiAdded', {
				emoji: packed,
			});
		}

		if (moderator) {
			const updated = await this.emojisRepository.findOneByOrFail({ id: id });
			this.moderationLogService.log(moderator, 'updateCustomEmoji', {
				emojiId: emoji.id,
				before: emoji,
				after: updated,
			});
		}
		return null;
	}

	@bindThis
	public async addAliasesBulk(ids: MiEmoji['id'][], aliases: string[]) {
		const emojis = await this.emojisRepository.findBy({
			id: In(ids),
		});

		for (const emoji of emojis) {
			await this.emojisRepository.update(emoji.id, {
				updatedAt: new Date(),
				aliases: [...new Set(emoji.aliases.concat(aliases))],
			});
		}

		await this.refreshLocalEmojis();

		this.globalEventService.publishBroadcastStream('emojiUpdated', {
			emojis: await this.emojiEntityService.packDetailedMany(ids),
		});
	}

	@bindThis
	public async setAliasesBulk(ids: MiEmoji['id'][], aliases: string[]) {
		await this.emojisRepository.update({
			id: In(ids),
		}, {
			updatedAt: new Date(),
			aliases: aliases,
		});

		await this.refreshLocalEmojis();

		this.globalEventService.publishBroadcastStream('emojiUpdated', {
			emojis: await this.emojiEntityService.packDetailedMany(ids),
		});
	}

	@bindThis
	public async removeAliasesBulk(ids: MiEmoji['id'][], aliases: string[]) {
		const emojis = await this.emojisRepository.findBy({
			id: In(ids),
		});

		for (const emoji of emojis) {
			await this.emojisRepository.update(emoji.id, {
				updatedAt: new Date(),
				aliases: emoji.aliases.filter(x => !aliases.includes(x)),
			});
		}

		await this.refreshLocalEmojis();

		this.globalEventService.publishBroadcastStream('emojiUpdated', {
			emojis: await this.emojiEntityService.packDetailedMany(ids),
		});
	}

	@bindThis
	public async setCategoryBulk(ids: MiEmoji['id'][], category: string | null) {
		await this.emojisRepository.update({
			id: In(ids),
		}, {
			updatedAt: new Date(),
			category: category,
		});

		await this.refreshLocalEmojis();

		this.globalEventService.publishBroadcastStream('emojiUpdated', {
			emojis: await this.emojiEntityService.packDetailedMany(ids),
		});
	}

	@bindThis
	public async setLicenseBulk(ids: MiEmoji['id'][], license: string | null) {
		await this.emojisRepository.update({
			id: In(ids),
		}, {
			updatedAt: new Date(),
			license: license,
		});

		await this.refreshLocalEmojis();

		this.globalEventService.publishBroadcastStream('emojiUpdated', {
			emojis: await this.emojiEntityService.packDetailedMany(ids),
		});
	}

	@bindThis
	public async delete(id: MiEmoji['id'], moderator?: MiUser) {
		const emoji = await this.emojisRepository.findOneByOrFail({ id: id });

		await this.emojisRepository.delete(emoji.id);

		await this.refreshLocalEmojis();

		this.globalEventService.publishBroadcastStream('emojiDeleted', {
			emojis: [await this.emojiEntityService.packDetailed(emoji)],
		});

		if (moderator) {
			this.moderationLogService.log(moderator, 'deleteCustomEmoji', {
				emojiId: emoji.id,
				emoji: emoji,
			});
		}
	}

	@bindThis
	public async deleteBulk(ids: MiEmoji['id'][], moderator?: MiUser) {
		const emojis = await this.emojisRepository.findBy({
			id: In(ids),
		});

		for (const emoji of emojis) {
			await this.emojisRepository.delete(emoji.id);

			if (moderator) {
				this.moderationLogService.log(moderator, 'deleteCustomEmoji', {
					emojiId: emoji.id,
					emoji: emoji,
				});
			}
		}

		await this.refreshLocalEmojis();

		this.globalEventService.publishBroadcastStream('emojiDeleted', {
			emojis: await this.emojiEntityService.packDetailedMany(emojis),
		});
	}

	@bindThis
	private normalizeHost(src: string | undefined, noteUserHost: string | null): string | null {
		let host = src === '.' ? null
			: src === undefined ? noteUserHost
			: this.utilityService.isSelfHost(src) ? null
			: (src || noteUserHost);

		host = this.utilityService.toPunyNullable(host);

		return host;
	}

	@bindThis
	public parseEmojiStr(emojiName: string, noteUserHost: string | null) {
		const match = emojiName.match(parseEmojiStrRegexp);
		if (!match) return { name: null, host: null };

		const name = match[1];
		const host = this.normalizeHost(match[2], noteUserHost);

		return { name, host };
	}

	@bindThis
	public async populateEmoji(emojiName: string, noteUserHost: string | null, missingKeys?: ReadonlySet<string>): Promise<string | null> {
		const { name, host } = this.parseEmojiStr(emojiName, noteUserHost);
		if (name == null) return null;
		if (host == null) return null;

		const cacheKey = `${name} ${host}`;
		if (missingKeys?.has(cacheKey)) return null;
		if (this.missingSingleEmojiCache.get(cacheKey) !== undefined) return null;

		const emoji = await this.emojisCache.fetchMaybe(cacheKey, async () => {
			const found = await this.emojisRepository.findOneBy({
				name,
				host,
			});
			if (found == null) {
				this.missingSingleEmojiCache.set(cacheKey, true);
				return undefined;
			}
			return found;
		});

		if (emoji == null) return null;
		const url = emoji.publicUrl || emoji.originalUrl;
		if (!/^https?:\/\//i.test(url)) return null;
		return url;
	}

	@bindThis
	public async populateEmojis(emojiNames: string[], noteUserHost: string | null, missingKeys?: ReadonlySet<string>): Promise<Record<string, string>> {
		if (emojiNames.length === 0) return {};

		const res = {} as Record<string, string>;
		let misses: { rawName: string; promise: Promise<string | null> }[] | undefined;

		for (let i = 0; i < emojiNames.length; i++) {
			const emojiName = emojiNames[i];
			const { name, host } = this.parseEmojiStr(emojiName, noteUserHost);
			if (name == null || host == null) continue;

			const cacheKey = `${name} ${host}`;
			if (missingKeys?.has(cacheKey)) continue;
			if (this.missingSingleEmojiCache.get(cacheKey) !== undefined) continue;

			const cached = this.emojisCache.get(cacheKey);
			if (cached !== undefined) {
				const url = cached.publicUrl || cached.originalUrl;
				if (/^https?:\/\//i.test(url)) {
					res[emojiName] = url;
				}
				continue;
			}

			const promise = this.populateEmoji(emojiName, noteUserHost, missingKeys);
			if (misses == null) {
				misses = [{ rawName: emojiName, promise }];
			} else {
				misses.push({ rawName: emojiName, promise });
			}
		}

		if (misses != null) {
			const resolved = await Promise.all(misses.map(m => m.promise));
			for (let i = 0; i < misses.length; i++) {
				const resolvedEmoji = resolved[i];
				if (resolvedEmoji != null) {
					res[misses[i].rawName] = resolvedEmoji;
				}
			}
		}

		return res;
	}

	@bindThis
	public async prefetchEmojis(emojis: { name: string; host: string | null; }[]): Promise<Set<string>> {
		const namesByHost = new Map<string, Set<string>>();
		const queriedKeys = new Set<string>();
		for (const emoji of emojis) {
			if (emoji.host == null) continue;
			const key = `${emoji.name} ${emoji.host}`;
			if (this.emojisCache.get(key) !== undefined) continue;
			if (this.missingSingleEmojiCache.get(key) !== undefined) {
				queriedKeys.add(key);
				continue;
			}
			queriedKeys.add(key);
			let hostNames = namesByHost.get(emoji.host);
			if (hostNames == null) {
				hostNames = new Set();
				namesByHost.set(emoji.host, hostNames);
			}
			hostNames.add(emoji.name);
		}
		const emojisQuery = [...namesByHost.entries()].map(([host, names]) => ({
			name: In([...names]),
			host,
		}));
		const _emojis = emojisQuery.length > 0 ? await this.emojisRepository.find({
			where: emojisQuery,
			select: {
				name: true,
				host: true,
				originalUrl: true,
				publicUrl: true,
			},
		}) : [];
		for (const emoji of _emojis) {
			const key = `${emoji.name} ${emoji.host}`;
			this.missingSingleEmojiCache.delete(key);
			this.emojisCache.set(key, emoji);
			queriedKeys.delete(key);
		}
		return queriedKeys;
	}

	@bindThis
	public checkDuplicate(name: string): Promise<boolean> {
		return this.emojisRepository.exists({ where: { name, host: IsNull() } });
	}

	@bindThis
	public getEmojiById(id: string): Promise<MiEmoji | null> {
		return this.emojisRepository.findOneBy({ id });
	}

	@bindThis
	public getEmojiByName(name: string): Promise<MiEmoji | null> {
		return this.emojisRepository.findOneBy({ name, host: IsNull() });
	}

	@bindThis
	public async fetchEmojis(
		params?: {
			query?: {
				updatedAtFrom?: string;
				updatedAtTo?: string;
				name?: string;
				host?: string;
				uri?: string;
				publicUrl?: string;
				type?: string;
				aliases?: string;
				category?: string;
				license?: string;
				isSensitive?: boolean;
				localOnly?: boolean;
				hostType?: FetchEmojisHostTypes;
				roleIds?: string[];
			},
			sinceId?: string;
			untilId?: string;
		},
		opts?: {
			limit?: number;
			page?: number;
			sortKeys?: FetchEmojisSortKeys[]
		},
	) {
		function multipleWordsToQuery(words: string) {
			return words.split(/\s/).filter(x => x.length > 0).map(x => `%${sqlLikeEscape(x)}%`);
		}

		const builder = this.emojisRepository.createQueryBuilder('emoji');
		if (params?.query) {
			const q = params.query;
			if (q.updatedAtFrom) {
				builder.andWhere('CAST(emoji.updatedAt AS DATE) >= :updateAtFrom', { updateAtFrom: q.updatedAtFrom });
			}
			if (q.updatedAtTo) {
				builder.andWhere('CAST(emoji.updatedAt AS DATE) <= :updateAtTo', { updateAtTo: q.updatedAtTo });
			}
			if (q.name) {
				builder.andWhere('emoji.name ~~ ANY(ARRAY[:...name])', { name: multipleWordsToQuery(q.name) });
			}

			switch (true) {
				case q.hostType === 'local': {
					builder.andWhere('emoji.host IS NULL');
					break;
				}
				case q.hostType === 'remote': {
					if (q.host) {
						builder.andWhere('emoji.host ~~ ANY(ARRAY[:...host])', { host: multipleWordsToQuery(q.host) });
					} else {
						builder.andWhere('emoji.host IS NOT NULL');
					}
					break;
				}
			}

			if (q.uri) {
				builder.andWhere('emoji.uri ~~ ANY(ARRAY[:...uri])', { uri: multipleWordsToQuery(q.uri) });
			}
			if (q.publicUrl) {
				builder.andWhere('emoji.publicUrl ~~ ANY(ARRAY[:...publicUrl])', { publicUrl: multipleWordsToQuery(q.publicUrl) });
			}
			if (q.type) {
				builder.andWhere('emoji.type ~~ ANY(ARRAY[:...type])', { type: multipleWordsToQuery(q.type) });
			}
			if (q.aliases) {
				const subQueryBuilder = builder.subQuery()
					.select('COUNT(0)', 'count')
					.from(
						sq2 => sq2
							.select('unnest(subEmoji.aliases)', 'alias')
							.addSelect('subEmoji.id', 'id')
							.from('emoji', 'subEmoji'),
						'aliasTable',
					)
					.where('"emoji"."id" = "aliasTable"."id"')
					.andWhere('"aliasTable"."alias" ~~ ANY(ARRAY[:...aliases])', { aliases: multipleWordsToQuery(q.aliases) });

				builder.andWhere(`(${subQueryBuilder.getQuery()}) > 0`);
			}
			if (q.category) {
				builder.andWhere('emoji.category ~~ ANY(ARRAY[:...category])', { category: multipleWordsToQuery(q.category) });
			}
			if (q.license) {
				builder.andWhere('emoji.license ~~ ANY(ARRAY[:...license])', { license: multipleWordsToQuery(q.license) });
			}
			if (q.isSensitive != null) {
				builder.andWhere('emoji.isSensitive = :isSensitive', { isSensitive: q.isSensitive });
			}
			if (q.localOnly != null) {
				builder.andWhere('emoji.localOnly = :localOnly', { localOnly: q.localOnly });
			}
			if (q.roleIds && q.roleIds.length > 0) {
				builder.andWhere('emoji.roleIdsThatCanBeUsedThisEmojiAsReaction && ARRAY[:...roleIds]::VARCHAR[]', { roleIds: q.roleIds });
			}
		}

		if (params?.sinceId) {
			builder.andWhere('emoji.id > :sinceId', { sinceId: params.sinceId });
		}
		if (params?.untilId) {
			builder.andWhere('emoji.id < :untilId', { untilId: params.untilId });
		}

		if (opts?.sortKeys && opts.sortKeys.length > 0) {
			for (const sortKey of opts.sortKeys) {
				const direction = sortKey.startsWith('-') ? 'DESC' : 'ASC';
				const key = sortKey.replace(/^[+-]/, '');
				builder.addOrderBy(`emoji.${key}`, direction);
			}
		} else {
			builder.addOrderBy('emoji.id', 'DESC');
		}

		const limit = opts?.limit ?? 10;
		if (opts?.page) {
			builder.skip((opts.page - 1) * limit);
		}

		builder.take(limit);

		const [emojis, count] = await builder.getManyAndCount();

		return {
			emojis,
			count: (count > limit ? emojis.length : count),
			allCount: count,
			allPages: Math.ceil(count / limit),
		};
	}

	@bindThis
	public dispose(): void {
		this.unsubscribeInternal?.();
		this.unsubscribeInternal = undefined;
		this.emojisCache.dispose();
		this.missingSingleEmojiCache.dispose();
	}

	@bindThis
	public onApplicationShutdown(signal?: string | undefined): void {
		this.dispose();
	}
}
