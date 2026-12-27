/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as os from 'node:os';
import { IsNull } from 'typeorm';
import { captchaErrorCodes, supportedCaptchaProviders } from '@/core/CaptchaService.js';
import { generateInviteCode } from '@/misc/generate-invite-code.js';
import { err, p, s } from '@/misc/schema-dsl.js';
import { descriptionSchema } from '@/models/User.js';
import { defineEndpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';

export const adminSystemEndpoints = {
	'admin/captcha/current': defineEndpoint({
		tags: ['admin', 'captcha'],
		requireCredential: true,
		requireAdmin: true,
		kind: 'read:admin:meta',
		res: s.bareObj({
			provider: { type: 'string', enum: supportedCaptchaProviders },
			hcaptcha: s.bareObj({
				siteKey: { type: 'string', nullable: true },
				secretKey: { type: 'string', nullable: true },
			}),
			mcaptcha: s.bareObj({
				siteKey: { type: 'string', nullable: true },
				secretKey: { type: 'string', nullable: true },
				instanceUrl: { type: 'string', nullable: true },
			}),
			recaptcha: s.bareObj({
				siteKey: { type: 'string', nullable: true },
				secretKey: { type: 'string', nullable: true },
			}),
			turnstile: s.bareObj({
				siteKey: { type: 'string', nullable: true },
				secretKey: { type: 'string', nullable: true },
			}),
		}),
	}, {}, async (_ps, _me, ctx) => {
		return ctx.captchaService.get();
	}),
	'admin/captcha/save': defineEndpoint({
		tags: ['admin', 'captcha'],
		requireCredential: true,
		requireAdmin: true,
		kind: 'write:admin:meta',
		errors: {
			invalidProvider: {
				message: 'Invalid provider.',
				code: 'INVALID_PROVIDER',
				id: '14bf7ae1-80cc-4363-acb2-4fd61d086af0',
				httpStatusCode: 400,
			},
			invalidParameters: {
				message: 'Invalid parameters.',
				code: 'INVALID_PARAMETERS',
				id: '26654194-410e-44e2-b42e-460ff6f92476',
				httpStatusCode: 400,
			},
			noResponseProvided: {
				message: 'No response provided.',
				code: 'NO_RESPONSE_PROVIDED',
				id: '40acbba8-0937-41fb-bb3f-474514d40afe',
				httpStatusCode: 400,
			},
			requestFailed: {
				message: 'Request failed.',
				code: 'REQUEST_FAILED',
				id: '0f4fe2f1-2c15-4d6e-b714-efbfcde231cd',
				httpStatusCode: 500,
			},
			verificationFailed: {
				message: 'Verification failed.',
				code: 'VERIFICATION_FAILED',
				id: 'c41c067f-24f3-4150-84b2-b5a3ae8c2214',
				httpStatusCode: 400,
			},
			unknown: {
				message: 'unknown',
				code: 'UNKNOWN',
				id: 'f868d509-e257-42a9-99c1-42614b031a97',
				httpStatusCode: 500,
			},
		},
	}, p.obj({
		provider: p.en(supportedCaptchaProviders),
		captchaResult: p.strN(),
		sitekey: p.strN(),
		secret: p.strN(),
		instanceUrl: p.strN(),
	}, ['provider']), async (ps, _me, ctx, ext) => {
		const result = await ctx.captchaService.save(ps.provider, {
			sitekey: ps.sitekey,
			secret: ps.secret,
			instanceUrl: ps.instanceUrl,
			captchaResult: ps.captchaResult,
		});

		if (!result.success) {
			switch (result.error.code) {
				case captchaErrorCodes.invalidProvider:
					throw new ApiError({
						...ext.errors.invalidProvider,
						message: result.error.message,
					});
				case captchaErrorCodes.invalidParameters:
					throw new ApiError({
						...ext.errors.invalidParameters,
						message: result.error.message,
					});
				case captchaErrorCodes.noResponseProvided:
					throw new ApiError({
						...ext.errors.noResponseProvided,
						message: result.error.message,
					});
				case captchaErrorCodes.requestFailed:
					throw new ApiError({
						...ext.errors.requestFailed,
						message: result.error.message,
					});
				case captchaErrorCodes.verificationFailed:
					throw new ApiError({
						...ext.errors.verificationFailed,
						message: result.error.message,
					});
				default:
					throw new ApiError(ext.errors.unknown);
			}
		}
	}),
	'admin/drive/clean-remote-files': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:drive',
	}, p.obj({}, []), async (_ps, _me, ctx) => {
		ctx.queueService.createCleanRemoteFilesJob();
	}),
	'admin/drive/cleanup': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:drive',
	}, p.obj({}, []), async (_ps, _me, ctx) => {
		const files = await ctx.driveFilesRepository.findBy({
			userId: IsNull(),
		});

		for (const file of files) {
			ctx.driveService.deleteFile(file);
		}
	}),
	'admin/drive/files': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'read:admin:drive',
		res: s.arr(s.ref('DriveFile')),
	}, p.paged({
		userId: p.idN(),
		type: p.strN({ pattern: /^[a-zA-Z0-9\/\-*]+$/.toString().slice(1, -1) }),
		origin: p.en(['combined', 'local', 'remote'], { default: 'local' }),
		hostname: p.strN({ default: null, description: 'The local host is represented with `null`.' }),
	}, []), async (ps, _me, ctx) => {
		const query = ctx.queryService.makePaginationQuery(ctx.driveFilesRepository.createQueryBuilder('file'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate);

		if (ps.userId) {
			query.andWhere('file.userId = :userId', { userId: ps.userId });
		} else {
			if (ps.origin === 'local') {
				query.andWhere('file.userHost IS NULL');
			} else if (ps.origin === 'remote') {
				query.andWhere('file.userHost IS NOT NULL');
			}

			if (ps.hostname) {
				query.andWhere('file.userHost = :hostname', { hostname: ps.hostname });
			}
		}

		if (ps.type) {
			if (ps.type.endsWith('/*')) {
				query.andWhere('file.type like :type', { type: ps.type.replace('/*', '/') + '%' });
			} else {
				query.andWhere('file.type = :type', { type: ps.type });
			}
		}

		const files = await query.limit(ps.limit).getMany();

		return await ctx.driveFileEntityService.packMany(files, { detail: true, withUser: true, self: true });
	}),
	'admin/drive/show-file': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'read:admin:drive',
		errors: { noSuchFile: err('NO_SUCH_FILE', 'No such file.', 'caf3ca38-c6e5-472e-a30c-b05377dcc240') },
		res: s.obj({
			id: s.id({ example: 'xxxxxxxxxx' }),
			createdAt: s.date(),
			userId: s.idN({ example: 'xxxxxxxxxx' }),
			userHost: s.strN({ description: 'The local host is represented with `null`.' }),
			md5: s.str({ format: 'md5', example: '15eca7fba0480996e2245f5185bf39f2' }),
			name: s.str({ example: '192.jpg' }),
			type: s.str({ example: 'image/jpeg' }),
			size: s.num({ example: 51469 }),
			comment: s.strN(),
			blurhash: s.strN(),
			properties: s.obj({ width: s.numO(), height: s.numO(), orientation: s.numO(), avgColor: s.strO() }),
			storedInternal: s.boolN({ example: true }),
			url: s.urlN(),
			thumbnailUrl: s.urlN(),
			webpublicUrl: s.urlN(),
			accessKey: s.strN(),
			thumbnailAccessKey: s.strN(),
			webpublicAccessKey: s.strN(),
			uri: s.strN(),
			src: s.strN(),
			folderId: s.idN({ example: 'xxxxxxxxxx' }),
			isSensitive: s.bool(),
			isLink: s.bool(),
			maybeSensitive: s.bool(),
			maybePorn: s.bool(),
			requestIp: s.strN(),
			requestHeaders: { type: 'object', optional: false, nullable: true },
		}),
	}, { anyOf: [p.obj({ fileId: p.id() }, ['fileId']), p.obj({ url: p.str() }, ['url'])] }, async (ps, me, ctx, ext) => {
		const file = await ctx.driveFilesRepository.findOneBy(
			'fileId' in ps
				? { id: ps.fileId }
				: [{ url: ps.url }, { thumbnailUrl: ps.url }, { webpublicUrl: ps.url }],
		);

		if (file == null) {
			throw new ApiError(ext.errors.noSuchFile);
		}

		const owner = file.userId ? await ctx.usersRepository.findOneByOrFail({
			id: file.userId,
		}) : null;

		const iAmModerator = await ctx.roleService.isModerator(me);
		const ownerIsModerator = owner ? await ctx.roleService.isModerator(owner) : false;

		return {
			id: file.id,
			userId: file.userId,
			userHost: file.userHost,
			isLink: file.isLink,
			maybePorn: file.maybePorn,
			maybeSensitive: file.maybeSensitive,
			isSensitive: file.isSensitive,
			folderId: file.folderId,
			src: file.src,
			uri: file.uri,
			webpublicAccessKey: file.webpublicAccessKey,
			thumbnailAccessKey: file.thumbnailAccessKey,
			accessKey: file.accessKey,
			webpublicType: file.webpublicType,
			webpublicUrl: file.webpublicUrl,
			thumbnailUrl: file.thumbnailUrl,
			url: file.url,
			storedInternal: file.storedInternal,
			properties: file.properties,
			blurhash: file.blurhash,
			comment: file.comment,
			size: file.size,
			type: file.type,
			name: file.name,
			md5: file.md5,
			createdAt: ctx.idService.parse(file.id).date.toISOString(),
			requestIp: iAmModerator ? file.requestIp : null,
			requestHeaders: iAmModerator && !ownerIsModerator ? file.requestHeaders : null,
		};
	}),
	'admin/get-index-stats': defineEndpoint({
		requireCredential: true,
		requireAdmin: true,
		kind: 'read:admin:index-stats',
		tags: ['admin'],
		res: s.bareArr(s.bareObj({ tablename: { type: 'string' }, indexname: { type: 'string' } })),
	}, p.obj({}, []), async (_ps, _me, ctx) => {
		const stats = await ctx.db.query('SELECT * FROM pg_indexes;').then(recs => {
			const res = [] as { tablename: string; indexname: string; }[];
			for (const rec of recs) {
				res.push(rec);
			}
			return res;
		});

		return stats;
	}),
	'admin/get-table-stats': defineEndpoint({
		requireCredential: true,
		requireAdmin: true,
		kind: 'read:admin:table-stats',
		tags: ['admin'],
		res: s.rec({
			type: 'object',
			properties: { count: { type: 'number' }, size: { type: 'number' } },
			required: ['count', 'size'],
		}, { example: { migrations: { count: 66, size: 32768 } } }),
	}, p.obj({}, []), async (_ps, _me, ctx) => {
		const sizes = await ctx.db.query(`
			SELECT relname AS "table", reltuples as "count", pg_total_relation_size(C.oid) AS "size"
			FROM pg_class C LEFT JOIN pg_namespace N ON (N.oid = C.relnamespace)
			WHERE nspname NOT IN ('pg_catalog', 'information_schema')
				AND C.relkind <> 'i'
				AND nspname !~ '^pg_toast';`)
			.then(recs => {
				const res = {} as Record<string, { count: number; size: number; }>;
				for (const rec of recs) {
					res[rec.table] = {
						count: parseInt(rec.count, 10),
						size: parseInt(rec.size, 10),
					};
				}
				return res;
			});

		return sizes;
	}),
	'admin/invite/create': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:invite-codes',
		errors: {
			invalidDateTime: err('INVALID_DATE_TIME', 'Invalid date-time format', 'f1380b15-3760-4c6c-a1db-5c3aaf1cbd49'),
		},
		res: s.arr(s.ref('InviteCode')),
	}, p.obj({ count: p.int({ minimum: 1, maximum: 100, default: 1 }), expiresAt: p.strN() }, []), async (ps, me, ctx, ext) => {
		if (ps.expiresAt && isNaN(Date.parse(ps.expiresAt))) {
			throw new ApiError(ext.errors.invalidDateTime);
		}

		const ticketsPromises = [];

		for (let i = 0; i < ps.count; i++) {
			ticketsPromises.push(ctx.registrationTicketsRepository.insertOne({
				id: ctx.idService.gen(),
				createdBy: me,
				createdById: me.id,
				expiresAt: ps.expiresAt ? new Date(ps.expiresAt) : null,
				code: generateInviteCode(),
			}));
		}

		const tickets = await Promise.all(ticketsPromises);

		ctx.moderationLogService.log(me, 'createInvitation', {
			invitations: tickets,
		});

		return await ctx.inviteCodeEntityService.packMany(tickets, me);
	}),
	'admin/invite/list': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'read:admin:invite-codes',
		res: s.arr(s.ref('InviteCode')),
	}, p.obj({
		limit: p.int({ minimum: 1, maximum: 100, default: 30 }),
		offset: p.int({ default: 0 }),
		type: p.en(['unused', 'used', 'expired', 'all'], { default: 'all' }),
		sort: p.en(['+createdAt', '-createdAt', '+usedAt', '-usedAt']),
	}, []), async (ps, me, ctx) => {
		const query = ctx.registrationTicketsRepository.createQueryBuilder('ticket')
			.leftJoinAndSelect('ticket.createdBy', 'createdBy')
			.leftJoinAndSelect('ticket.usedBy', 'usedBy');

		switch (ps.type) {
			case 'unused': query.andWhere('ticket.usedBy IS NULL'); break;
			case 'used': query.andWhere('ticket.usedBy IS NOT NULL'); break;
			case 'expired': query.andWhere('ticket.expiresAt < :now', { now: new Date() }); break;
		}

		switch (ps.sort) {
			case '+createdAt': query.orderBy('ticket.id', 'DESC'); break;
			case '-createdAt': query.orderBy('ticket.id', 'ASC'); break;
			case '+usedAt': query.orderBy('ticket.usedAt', 'DESC', 'NULLS LAST'); break;
			case '-usedAt': query.orderBy('ticket.usedAt', 'ASC', 'NULLS FIRST'); break;
			default: query.orderBy('ticket.id', 'DESC'); break;
		}

		query.limit(ps.limit);
		query.offset(ps.offset);

		const tickets = await query.getMany();

		return await ctx.inviteCodeEntityService.packMany(tickets, me);
	}),
	'admin/server-info': defineEndpoint({
		requireCredential: true,
		requireModerator: true,
		kind: 'read:admin:server-info',
		tags: ['admin', 'meta'],
		res: s.obj({
			machine: s.str(),
			os: s.str({ example: 'linux' }),
			node: s.str(),
			psql: s.str(),
			cpu: s.obj({ model: s.str(), cores: s.num() }),
			mem: s.obj({ total: s.num({ format: 'bytes' }) }),
			fs: s.obj({ total: s.num({ format: 'bytes' }), used: s.num({ format: 'bytes' }) }),
			net: s.obj({ interface: s.str({ example: 'eth0' }) }),
		}),
	}, p.obj({}, []), async (_ps, _me, ctx) => {
		const [{ mem }, { fsSize }, { networkInterfaceDefault }] = await Promise.all([
			import('systeminformation/mem'),
			import('systeminformation/fs-size'),
			import('systeminformation/network-interface-default'),
		]);

		const [memStats, fsStats, netInterface] = await Promise.all([
			mem(),
			fsSize(),
			networkInterfaceDefault(),
		]);

		const redisServerInfo = await ctx.redisClient.info('Server');
		const m = redisServerInfo.match(new RegExp('^redis_version:(.*)', 'm'));
		const redis_version = m?.[1];

		return {
			machine: os.hostname(),
			os: os.platform(),
			node: process.version,
			psql: await ctx.db.query('SHOW server_version').then(x => x[0].server_version),
			redis: redis_version,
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
			net: {
				interface: netInterface,
			},
		};
	}),
	'admin/update-proxy-account': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:account',
		res: s.ref('UserDetailed'),
	}, p.obj({
		description: {
			...descriptionSchema,
			nullable: true,
		},
	}), async (ps, me, ctx) => {
		const proxy = await ctx.systemAccountService.updateCorrespondingUserProfile('proxy', {
			description: ps.description,
		});

		const updated = await ctx.userEntityService.pack(proxy.id, proxy, {
			schema: 'MeDetailed',
		});

		if (ps.description !== undefined) {
			ctx.moderationLogService.log(me, 'updateProxyAccountDescription', {
				before: null,
				after: ps.description,
			});
		}

		return updated;
	}),
};
