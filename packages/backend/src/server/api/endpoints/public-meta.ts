/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createHash } from 'node:crypto';
import * as os from 'node:os';
import ms from 'ms';
import Parser from 'rss-parser';
import { Brackets, EntityNotFoundError, IsNull, MoreThan } from 'typeorm';
import { USER_ONLINE_THRESHOLD } from '@/const.js';
import { fetchEmojisHostTypes, fetchEmojisSortKeys } from '@/core/CustomEmojiService.js';
import * as Acct from '@/misc/acct.js';
import { err, p, s } from '@/misc/schema-dsl.js';
import { defineEndpoint, defineEndpointWith } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';

let endpointsPromise: Promise<typeof import('../endpoints.js').default> | undefined;

function getEndpoints() {
	return endpointsPromise ??= import('../endpoints.js').then(module => module.default);
}

const MAX_URL_LENGTH = 8192;
const MAX_RESPONSE_SIZE = 1024 * 1024;
const MAX_CONCURRENT_REQUESTS = 32;

export const publicMetaEndpoints = {
	'announcements': defineEndpoint({ tags: ['meta'], requireCredential: false, res: s.arr(s.ref('Announcement')) }, p.paged({ isActive: p.bool({ default: true }) }, []), async (ps, me, ctx) => {
		const now = new Date();
		const query = ctx.queryService.makePaginationQuery(ctx.announcementsRepository.createQueryBuilder('announcement'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere(new Brackets(qb => {
				if (me) qb.orWhere('announcement.userId = :meId', { meId: me.id });
				qb.orWhere('announcement.userId IS NULL');
			}));

		if (ps.isActive) {
			query.andWhere('announcement.isActive = true');
			query.andWhere(new Brackets(qb => {
				qb.where('announcement.autoArchiveAt IS NULL');
				qb.orWhere('announcement.autoArchiveAt > :now', { now });
			}));
		} else {
			query.andWhere(new Brackets(qb => {
				qb.where('announcement.isActive = false');
				qb.orWhere('announcement.autoArchiveAt <= :now', { now });
			}));
		}

		const announcements = await query.limit(ps.limit).getMany();

		return ctx.announcementEntityService.packMany(announcements, me);
	}),
	'announcements/show': defineEndpoint({
		tags: ['meta'],
		requireCredential: false,
		res: s.ref('Announcement'),
		errors: {
			noSuchAnnouncement: err('NO_SUCH_ANNOUNCEMENT', 'No such announcement.', 'b57b5e1d-4f49-404a-9edb-46b00268f121'),
		},
	}, p.obj({ announcementId: p.id() }, ['announcementId']), async (ps, me, ctx, ext) => {
		try {
			return await ctx.announcementService.getAnnouncement(ps.announcementId, me);
		} catch (err) {
			if (err instanceof EntityNotFoundError) throw new ApiError(ext.errors.noSuchAnnouncement);
			throw err;
		}
	}),
	'emoji': defineEndpoint({
		tags: ['meta'],
		requireCredential: false,
		allowGet: true,
		cacheSec: 3600,
		res: s.ref('EmojiDetailed'),
	}, p.obj({ name: p.str() }, ['name']), async (ps, _me, ctx) => {
		const emoji = await ctx.emojisRepository.findOneOrFail({
			where: {
				name: ps.name,
				host: IsNull(),
			},
		});

		return ctx.emojiEntityService.packDetailed(emoji);
	}),
	'emojis': defineEndpointWith({
		tags: ['meta'],
		requireCredential: false,
		allowGet: true,
		cacheSec: 3600,
		res: s.obj({ emojis: s.arr(s.ref('EmojiSimple')) }),
	}, p.obj({}, []), (ctx) => {
		return {
			exec: async () => {
				const snapshot = await ctx.customEmojiService.getPublicLocalEmojisSnapshot();
				return {
					emojis: snapshot.emojis,
				};
			},
			getEtag: async (): Promise<string> => {
				const snapshot = await ctx.customEmojiService.getPublicLocalEmojisSnapshot();
				return snapshot.etag;
			},
		};
	}),
	'endpoint': defineEndpoint({
		requireCredential: false,
		tags: ['meta'],
		res: {
			type: 'object',
			nullable: true,
			properties: { params: s.bareArr(s.bareObj({ name: { type: 'string' }, type: { type: 'string' } })) },
		},
	}, p.obj({ endpoint: p.str() }, ['endpoint']), async (ps) => {
		const endpoints = await getEndpoints();
		const ep = endpoints.find(x => x.name === ps.endpoint);
		if (ep == null) return null;
		return {
			params: Object.entries(ep.params.properties ?? {}).map(([k, v]) => ({
				name: k,
				type: v.type ? v.type.charAt(0).toUpperCase() + v.type.slice(1) : 'string',
			})),
		};
	}),
	'endpoints': defineEndpoint({
		requireCredential: false,
		tags: ['meta'],
		res: s.arr(s.str(), {
			example: [
				'admin/abuse-user-reports',
				'admin/accounts/create',
				'admin/announcements/create',
				'...',
			],
		}),
	}, p.obj({}, []), async () => {
		const endpoints = await getEndpoints();
		return endpoints.map(x => x.name);
	}),
	'export-custom-emojis': defineEndpoint({
		secure: true,
		requireCredential: true,
		limit: {
			duration: ms('1hour'),
			max: 1,
		},
	}, p.obj({}, []), async (_ps, me, ctx) => {
		ctx.queueService.createExportCustomEmojisJob(me);
	}),
	'fetch-external-resources': defineEndpoint({
		tags: ['meta'],
		requireCredential: true,
		secure: true,
		limit: {
			duration: ms('1hour'),
			max: 50,
		},
		errors: {
			invalidSchema: err('EXT_RESOURCE_RETURNED_INVALID_SCHEMA', 'External resource returned invalid schema.', 'bb774091-7a15-4a70-9dc5-6ac8cf125856'),
			hashUnmached: err('EXT_RESOURCE_HASH_DIDNT_MATCH', 'Hash did not match.', '693ba8ba-b486-40df-a174-72f8279b56a4'),
		},
		res: s.bareObj({ type: { type: 'string' }, data: { type: 'string' } }),
	}, p.obj({ url: p.str(), hash: p.str() }, ['url', 'hash']), async (ps, _me, ctx, ext) => {
		const res = await ctx.httpRequestService.getJson<{
			type: string;
			data: string;
		}>(ps.url);

		if (!res.data || !res.type) {
			throw new ApiError(ext.errors.invalidSchema);
		}

		const resHash = createHash('sha512').update(res.data.replace(/\r\n/g, '\n')).digest('hex');
		if (resHash !== ps.hash) {
			throw new ApiError(ext.errors.hashUnmached);
		}

		return {
			type: res.type,
			data: res.data,
		};
	}),
	'fetch-rss': defineEndpointWith({
		tags: ['meta'],
		requireCredential: false,
		allowGet: true,
		cacheSec: 60 * 3,
		limit: {
			duration: 60 * 1000,
			max: 300,
		},
		errors: {
			invalidUrl: {
				message: 'Invalid URL.',
				code: 'INVALID_URL',
				id: '89b7ee05-ccfc-4bdd-9b13-61172fd1e06c',
				httpStatusCode: 400,
			},
			fetchRssFailed: {
				message: 'Failed to fetch RSS.',
				code: 'FETCH_RSS_FAILED',
				id: '8db5d3d8-31d7-452f-b0cc-ca3b8925de12',
				kind: 'server',
				httpStatusCode: 422,
			},
			fetchRssUnavailable: {
				message: 'RSS fetching is temporarily unavailable.',
				code: 'FETCH_RSS_UNAVAILABLE',
				id: '91e6ff44-c63f-4725-9ad0-b7a40d7f7655',
				kind: 'server',
				httpStatusCode: 503,
			},
		},
		res: s.bareObj({
			image: {
				type: 'object',
				optional: true,
				properties: {
					link: { type: 'string', optional: true },
					url: { type: 'string', optional: false },
					title: { type: 'string', optional: true },
				},
			},
			paginationLinks: {
				type: 'object',
				optional: true,
				properties: {
					self: { type: 'string', optional: true },
					first: { type: 'string', optional: true },
					next: { type: 'string', optional: true },
					last: { type: 'string', optional: true },
					prev: { type: 'string', optional: true },
				},
			},
			link: { type: 'string', optional: true },
			title: { type: 'string', optional: true },
			items: {
				type: 'array',
				optional: false,
				items: s.bareObj({
					link: { type: 'string', optional: true },
					guid: { type: 'string', optional: true },
					title: { type: 'string', optional: true },
					pubDate: { type: 'string', optional: true },
					creator: { type: 'string', optional: true },
					summary: { type: 'string', optional: true },
					content: { type: 'string', optional: true },
					isoDate: { type: 'string', optional: true },
					categories: { type: 'array', optional: true, items: { type: 'string' } },
					contentSnippet: { type: 'string', optional: true },
					enclosure: {
						type: 'object',
						optional: true,
						properties: {
							url: { type: 'string', optional: false },
							length: { type: 'number', optional: true },
							type: { type: 'string', optional: true },
						},
					},
				}),
			},
			feedUrl: { type: 'string', optional: true },
			description: { type: 'string', optional: true },
			itunes: {
				type: 'object',
				optional: true,
				additionalProperties: true,
				properties: {
					image: { type: 'string', optional: true },
					owner: {
						type: 'object',
						optional: true,
						properties: { name: { type: 'string', optional: true }, email: { type: 'string', optional: true } },
					},
					author: { type: 'string', optional: true },
					summary: { type: 'string', optional: true },
					explicit: { type: 'string', optional: true },
					categories: { type: 'array', optional: true, items: { type: 'string' } },
					keywords: { type: 'array', optional: true, items: { type: 'string' } },
				},
			},
		}),
	}, p.obj({ url: p.str() }, ['url']), (ctx, errors) => {
		const inFlightRequests = new Map<string, Promise<Awaited<ReturnType<Parser['parseString']>>>>();
		let activeRequestCount = 0;

		function normalizeUrl(input: string): string {
			if (input.length === 0 || input.length > MAX_URL_LENGTH) {
				throw new ApiError(errors.invalidUrl);
			}

			let url: URL;
			try {
				url = new URL(input);
			} catch {
				throw new ApiError(errors.invalidUrl);
			}

			if (
				(url.protocol !== 'http:' && url.protocol !== 'https:') ||
			url.username !== '' ||
			url.password !== ''
			) {
				throw new ApiError(errors.invalidUrl);
			}

			url.hash = '';
			return url.href;
		}

		async function fetchRss(url: string): Promise<Awaited<ReturnType<Parser['parseString']>>> {
			const res = await ctx.httpRequestService.send(url, {
				method: 'GET',
				headers: {
					Accept: 'application/rss+xml, */*',
				},
				timeout: 5000,
				size: MAX_RESPONSE_SIZE,
			});

			const finalUrl = new URL(res.url);
			if (finalUrl.protocol !== 'http:' && finalUrl.protocol !== 'https:') {
				throw new Error('Invalid final URL protocol');
			}

			const text = await res.text();
			const rssParser = new Parser({
				xml2js: {
					async: true,
				},
			});

			return await rssParser.parseString(text);
		}

		return {
			exec: async (ps) => {
				const url = normalizeUrl(ps.url);
				const inFlightRequest = inFlightRequests.get(url);
				if (inFlightRequest != null) {
					return await inFlightRequest;
				}

				if (activeRequestCount >= MAX_CONCURRENT_REQUESTS) {
					throw new ApiError(errors.fetchRssUnavailable);
				}

				activeRequestCount++;
				const request = fetchRss(url)
					.catch(() => {
						throw new ApiError(errors.fetchRssFailed);
					})
					.finally(() => {
						inFlightRequests.delete(url);
						activeRequestCount--;
					});
				inFlightRequests.set(url, request);

				return await request;
			},
		};
	}),
	'get-avatar-decorations': defineEndpoint({
		tags: ['users'],
		requireCredential: false,
		res: s.arr(s.obj({
			id: s.id({ example: 'xxxxxxxxxx' }),
			name: s.str(),
			description: s.str(),
			url: s.str(),
			roleIdsThatCanBeUsedThisDecoration: s.arr(s.id()),
			category: s.strON(),
		})),
	}, p.obj({}, []), async (_ps, me, ctx) => {
		const decorations = await ctx.avatarDecorationService.getAll(true);
		const allRoles = await ctx.roleService.getRoles();
		const visibleRoles = me == null ? allRoles.filter(role => role.isPublic) : allRoles;

		return decorations.map(decoration => ({
			id: decoration.id,
			name: decoration.name,
			description: decoration.description,
			url: decoration.url,
			roleIdsThatCanBeUsedThisDecoration: decoration.roleIdsThatCanBeUsedThisDecoration.filter(roleId => visibleRoles.some(role => role.id === roleId)),
			category: decoration.category,
		}));
	}),
	'get-online-users-count': defineEndpoint({
		tags: ['meta'],
		requireCredential: false,
		allowGet: true,
		cacheSec: 60 * 1,
		res: s.obj({ count: { type: 'number', nullable: false } }),
	}, p.obj({}, []), async (_ps, _me, ctx) => {
		const count = await ctx.usersRepository.countBy({
			lastActiveDate: MoreThan(new Date(Date.now() - USER_ONLINE_THRESHOLD)),
		});

		return {
			count,
		};
	}),
	'meta': defineEndpoint({
		tags: ['meta'],
		requireCredential: false,
		res: {
			type: 'object',
			oneOf: [{ type: 'object', ref: 'MetaLite' }, { type: 'object', ref: 'MetaDetailed' }],
		},
	}, p.obj({ detail: p.bool({ default: true }) }, []), async (ps, _me, ctx) => {
		return ps.detail ? await ctx.metaEntityService.packDetailed() : await ctx.metaEntityService.pack();
	}),
	'ping': defineEndpoint({ requireCredential: false, tags: ['meta'], res: s.obj({ pong: s.num() }) }, p.obj({}, []), async () => {
		return {
			pong: Date.now(),
		};
	}),
	'pinned-users': defineEndpoint({ tags: ['users'], requireCredential: false, res: s.arr(s.ref('UserDetailed')) }, p.obj({}, []), async (_ps, me, ctx) => {
		const users = await Promise.all(ctx.serverSettings.pinnedUsers.map(acct => Acct.parse(acct)).map(acct => ctx.usersRepository.findOneBy({
			usernameLower: acct.username.toLowerCase(),
			host: acct.host ?? IsNull(),
		})));

		return await ctx.userEntityService.packMany(users.filter(x => x != null), me, { schema: 'UserDetailed' });
	}),
	'promo/read': defineEndpoint({
		tags: ['notes'],
		requireCredential: true,
		kind: 'write:account',
		errors: { noSuchNote: err('NO_SUCH_NOTE', 'No such note.', 'd785b897-fcd3-4fe9-8fc3-b85c26e6c932') },
	}, p.obj({ noteId: p.id() }, ['noteId']), async (ps, me, ctx, ext) => {
		const note = await ctx.getterService.getNote(ps.noteId).catch(err => {
			if (err.id === '9725d0ce-ba28-4dde-95a7-2cbb2c15de24') throw new ApiError(ext.errors.noSuchNote);
			throw err;
		});

		const exist = await ctx.promoReadsRepository.exists({
			where: {
				noteId: note.id,
				userId: me.id,
			},
		});

		if (exist) {
			return;
		}

		await ctx.promoReadsRepository.insert({
			id: ctx.idService.gen(),
			noteId: note.id,
			userId: me.id,
		});
	}),
	'retention': defineEndpoint({
		tags: ['users'],
		requireCredential: false,
		res: s.bareArr({
			type: 'object',
			properties: {
				createdAt: { type: 'string', format: 'date-time' },
				users: { type: 'number' },
				data: { type: 'object', additionalProperties: { anyOf: [{ type: 'number' }] } },
			},
			required: ['createdAt', 'users', 'data'],
		}),
		allowGet: true,
		cacheSec: 60 * 60,
	}, p.obj({}, []), async (_ps, _me, ctx) => {
		const records = await ctx.retentionAggregationsRepository.find({
			order: {
				id: 'DESC',
			},
			take: 30,
		});

		return records.map(record => ({
			createdAt: record.createdAt.toISOString(),
			users: record.usersCount,
			data: record.data,
		}));
	}),
	'server-info': defineEndpoint({
		requireCredential: false,
		allowGet: true,
		cacheSec: 60 * 1,
		tags: ['meta'],
		res: s.obj({
			machine: { type: 'string', nullable: false },
			cpu: {
				type: 'object',
				nullable: false,
				properties: { model: { type: 'string', nullable: false }, cores: { type: 'number', nullable: false } },
			},
			mem: s.bareObj({ total: { type: 'number', nullable: false } }),
			fs: {
				type: 'object',
				nullable: false,
				properties: { total: { type: 'number', nullable: false }, used: { type: 'number', nullable: false } },
			},
		}),
	}, p.obj({}, []), async (_ps, _me, ctx) => {
		if (!ctx.serverSettings.enableServerMachineStats) return {
			machine: '?',
			cpu: {
				model: '?',
				cores: 0,
			},
			mem: {
				total: 0,
			},
			fs: {
				total: 0,
				used: 0,
			},
		};

		const si = await import('systeminformation');

		const memStats = await si.mem();
		const fsStats = await si.fsSize();

		return {
			machine: os.hostname(),
			cpu: {
				model: os.cpus()[0].model,
				cores: os.cpus().length,
			},
			mem: {
				total: memStats.total,
			},
			fs: {
				total: fsStats[0].size,
				used: fsStats[0].used,
			},
		};
	}),
	'stats': defineEndpoint({
		requireCredential: false,
		tags: ['meta'],
		res: s.obj({
			notesCount: s.num(),
			originalNotesCount: s.num(),
			usersCount: s.num(),
			originalUsersCount: s.num(),
			reactionsCount: s.num(),
			instances: s.num(),
			activeUsersCount: s.numO(),
			driveUsageLocal: s.num(),
			driveUsageRemote: s.num(),
		}),
	}, p.obj({}, []), async (_ps, _me, ctx) => {
		const notesChart = await ctx.notesChart.getChart('hour', 1, null);
		const notesCount = notesChart.local.total[0] + notesChart.remote.total[0];
		const originalNotesCount = notesChart.local.total[0];

		const usersChart = await ctx.usersChart.getChart('hour', 1, null);
		const usersCount = usersChart.local.total[0] + usersChart.remote.total[0];
		const originalUsersCount = usersChart.local.total[0];

		const [
			reactionsCount,
			instances,
			activeUsersCount,
		] = await Promise.all([
			ctx.noteReactionsRepository.count({ cache: 3600000 }),
			ctx.instancesRepository.count({ cache: 3600000 }),
			ctx.usersRepository.count({ where: { host: IsNull(), lastActiveDate: MoreThan(new Date(Date.now() - 2592000000)) }, cache: { id: 'stats_active_users_30d_v1', milliseconds: 3600000 } }),
		]);

		return {
			notesCount,
			originalNotesCount,
			usersCount,
			originalUsersCount,
			reactionsCount,
			instances,
			activeUsersCount,
			driveUsageLocal: 0,
			driveUsageRemote: 0,
		};
	}),
	'test': defineEndpoint({
		tags: ['non-productive'],
		description: 'Endpoint for testing input validation.',
		requireCredential: false,
		res: s.bareObj({
			id: s.strO({ format: 'misskey:id' }),
			required: s.bool(),
			string: s.strO(),
			default: s.strO(),
			nullableDefault: s.strON({ default: 'hello' }),
		}),
	}, p.obj({
		required: p.bool(),
		string: p.str(),
		default: p.str({ default: 'hello' }),
		nullableDefault: p.strN({ default: 'hello' }),
		id: p.id(),
	}, ['required']), async (ps) => {
		return ps;
	}),
	'v2/admin/emoji/list': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requiredRolePolicy: 'canManageCustomEmojis',
		kind: 'read:admin:emoji',
		res: s.bareObj({
			emojis: s.bareArr({ type: 'object', ref: 'EmojiDetailedAdmin' }),
			count: { type: 'integer' },
			allCount: { type: 'integer' },
			allPages: { type: 'integer' },
		}),
	}, p.paged({
		query: {
			type: 'object',
			nullable: true,
			properties: {
				updatedAtFrom: p.str(),
				updatedAtTo: p.str(),
				name: p.str(),
				host: p.str(),
				uri: p.str(),
				publicUrl: p.str(),
				originalUrl: p.str(),
				type: p.str(),
				aliases: p.str(),
				category: p.str(),
				license: p.str(),
				isSensitive: p.bool(),
				localOnly: p.bool(),
				hostType: p.en(fetchEmojisHostTypes, { default: 'all' }),
				roleIds: p.arr(p.id()),
			},
		},
		page: p.int(),
		sortKeys: p.arr(p.en(fetchEmojisSortKeys), { default: ['-id'] }),
	}, []), async (ps, _me, ctx) => {
		const untilId = ps.untilId ?? (ps.untilDate ? ctx.idService.gen(ps.untilDate!) : undefined);
		const sinceId = ps.sinceId ?? (ps.sinceDate ? ctx.idService.gen(ps.sinceDate!) : undefined);

		const q = ps.query;
		const result = await ctx.customEmojiService.fetchEmojis(
			{
				query: {
					updatedAtFrom: q?.updatedAtFrom,
					updatedAtTo: q?.updatedAtTo,
					name: q?.name,
					host: q?.host,
					uri: q?.uri,
					publicUrl: q?.publicUrl,
					type: q?.type,
					aliases: q?.aliases,
					category: q?.category,
					license: q?.license,
					isSensitive: q?.isSensitive,
					localOnly: q?.localOnly,
					hostType: q?.hostType,
					roleIds: q?.roleIds,
				},
				sinceId: sinceId,
				untilId: untilId,
			},
			{
				limit: ps.limit,
				page: ps.page,
				sortKeys: ps.sortKeys,
			},
		);

		return {
			emojis: await ctx.emojiEntityService.packDetailedAdminMany(result.emojis),
			count: result.count,
			allCount: result.allCount,
			allPages: result.allPages,
		};
	}),
};
