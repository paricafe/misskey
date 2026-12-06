/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as crypto from 'node:crypto';
import { createHash, randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import ms from 'ms';
import { IsNull, MoreThan } from 'typeorm';
import { generateInviteCode } from '@/misc/generate-invite-code.js';
import { unique } from '@/misc/prelude/array.js';
import { resetDb } from '@/misc/reset-db.js';
import { err, p, s } from '@/misc/schema-dsl.js';
import { L_CHARS, secureRndstr } from '@/misc/secure-rndstr.js';
import { localUsernameSchema } from '@/models/User.js';
import { defineEndpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';

export const publicAuthEndpoints = {
	'app/create': defineEndpoint({ tags: ['app'], requireCredential: false, res: s.ref('App') }, p.obj({
		name: p.str(),
		description: p.str(),
		permission: p.arr(p.str(), { uniqueItems: true }),
		callbackUrl: p.strN(),
	}, ['name', 'description', 'permission']), async (ps, me, ctx) => {
		const secret = secureRndstr(32);

		const permission = unique(ps.permission.map(v => v.replace(/^(.+)(\/|-)(read|write)$/, '$3:$1')));

		const app = await ctx.appsRepository.insertOne({
			id: ctx.idService.gen(),
			userId: me ? me.id : null,
			name: ps.name,
			description: ps.description,
			permission,
			callbackUrl: ps.callbackUrl,
			secret: secret,
		});

		return await ctx.appEntityService.pack(app, null, {
			detail: true,
			includeSecret: true,
		});
	}),
	'app/show': defineEndpoint({
		tags: ['app'],
		errors: { noSuchApp: err('NO_SUCH_APP', 'No such app.', 'dce83913-2dc6-4093-8a7b-71dbb11718a3') },
		res: s.ref('App'),
	}, p.obj({ appId: p.id() }, ['appId']), async (ps, user, ctx, ext) => {
		const isSecure = user != null && ext.token == null;

		const ap = await ctx.appsRepository.findOneBy({ id: ps.appId });

		if (ap == null) {
			throw new ApiError(ext.errors.noSuchApp);
		}

		return await ctx.appEntityService.pack(ap, user, {
			detail: true,
			includeSecret: isSecure && (ap.userId === user!.id),
		});
	}),
	'auth/accept': defineEndpoint({
		tags: ['auth'],
		requireCredential: true,
		secure: true,
		errors: {
			noSuchSession: err('NO_SUCH_SESSION', 'No such session.', '9c72d8de-391a-43c1-9d06-08d29efde8df'),
		},
	}, p.obj({ token: p.str() }, ['token']), async (ps, me, ctx, ext) => {
		const session = await ctx.authSessionsRepository
			.findOneBy({ token: ps.token });

		if (session == null) {
			throw new ApiError(ext.errors.noSuchSession);
		}

		const accessToken = secureRndstr(32);

		const exist = await ctx.accessTokensRepository.exists({
			where: {
				appId: session.appId,
				userId: me.id,
			},
		});

		if (!exist) {
			const app = await ctx.appsRepository.findOneByOrFail({ id: session.appId });

			const sha256 = crypto.createHash('sha256');
			sha256.update(accessToken + app.secret);
			const hash = sha256.digest('hex');

			const now = new Date();

			await ctx.accessTokensRepository.insert({
				id: ctx.idService.gen(now.getTime()),
				lastUsedAt: now,
				appId: session.appId,
				userId: me.id,
				token: accessToken,
				hash: hash,
			});
		}

		await ctx.authSessionsRepository.update(session.id, {
			userId: me.id,
		});
	}),
	'auth/session/generate': defineEndpoint({
		tags: ['auth'],
		requireCredential: false,
		res: s.obj({ token: s.str(), url: s.url() }),
		errors: { noSuchApp: err('NO_SUCH_APP', 'No such app.', '92f93e63-428e-4f2f-a5a4-39e1407fe998') },
	}, p.obj({ appSecret: p.str() }, ['appSecret']), async (ps, _me, ctx, ext) => {
		const app = await ctx.appsRepository.findOneBy({
			secret: ps.appSecret,
		});

		if (app == null) {
			throw new ApiError(ext.errors.noSuchApp);
		}

		const token = randomUUID();

		const doc = await ctx.authSessionsRepository.insertOne({
			id: ctx.idService.gen(),
			appId: app.id,
			token: token,
		});

		return {
			token: doc.token,
			url: `${ctx.config.authUrl}/${doc.token}`,
		};
	}),
	'auth/session/show': defineEndpoint({
		tags: ['auth'],
		requireCredential: false,
		errors: {
			noSuchSession: err('NO_SUCH_SESSION', 'No such session.', 'bd72c97d-eba7-4adb-a467-f171b8847250'),
		},
		res: s.obj({ id: s.id(), app: s.ref('App'), token: s.str() }),
	}, p.obj({ token: p.str() }, ['token']), async (ps, me, ctx, ext) => {
		const session = await ctx.authSessionsRepository.findOneBy({
			token: ps.token,
		});

		if (session == null) {
			throw new ApiError(ext.errors.noSuchSession);
		}

		return await ctx.authSessionEntityService.pack(session, me);
	}),
	'auth/session/userkey': defineEndpoint({
		tags: ['auth'],
		requireCredential: false,
		res: s.obj({ accessToken: s.str(), user: s.ref('UserDetailedNotMe') }),
		errors: {
			noSuchApp: err('NO_SUCH_APP', 'No such app.', 'fcab192a-2c5a-43b7-8ad8-9b7054d8d40d'),
			noSuchSession: err('NO_SUCH_SESSION', 'No such session.', '5b5a1503-8bc8-4bd0-8054-dc189e8cdcb3'),
			pendingSession: err('PENDING_SESSION', 'This session is not completed yet.', '8c8a4145-02cc-4cca-8e66-29ba60445a8e'),
		},
	}, p.obj({ appSecret: p.str(), token: p.str() }, ['appSecret', 'token']), async (ps, _me, ctx, ext) => {
		const app = await ctx.appsRepository.findOneBy({
			secret: ps.appSecret,
		});

		if (app == null) {
			throw new ApiError(ext.errors.noSuchApp);
		}

		const session = await ctx.authSessionsRepository.findOneBy({
			token: ps.token,
			appId: app.id,
		});

		if (session == null) {
			throw new ApiError(ext.errors.noSuchSession);
		}

		if (session.userId == null) {
			throw new ApiError(ext.errors.pendingSession);
		}

		const accessToken = await ctx.accessTokensRepository.findOneByOrFail({
			appId: app.id,
			userId: session.userId,
		});

		ctx.authSessionsRepository.delete(session.id);

		return {
			accessToken: accessToken.token,
			user: await ctx.userEntityService.pack(session.userId, null, {
				schema: 'UserDetailedNotMe',
			}),
		};
	}),
	'email-address/available': defineEndpoint({
		tags: ['users'],
		requireCredential: false,
		res: s.obj({ available: s.bool(), reason: s.strN() }),
	}, p.obj({ emailAddress: p.str() }, ['emailAddress']), async (ps, _me, ctx) => {
		return await ctx.emailService.validateEmailForAccount(ps.emailAddress);
	}),
	'invite/create': defineEndpoint({
		tags: ['meta'],
		requireCredential: true,
		requiredRolePolicy: 'canInvite',
		kind: 'write:invite-codes',
		errors: {
			exceededCreateLimit: err('EXCEEDED_LIMIT_OF_CREATE_INVITE_CODE', 'You have exceeded the limit for creating an invitation code.', '8b165dd3-6f37-4557-8db1-73175d63c641'),
		},
		res: s.ref('InviteCode'),
	}, p.obj({}, []), async (_ps, me, ctx, ext) => {
		const policies = await ctx.roleService.getUserPolicies(me.id);

		if (policies.inviteLimit) {
			const count = await ctx.registrationTicketsRepository.countBy({
				id: MoreThan(ctx.idService.gen(Date.now() - (policies.inviteLimitCycle * 1000 * 60))),
				createdById: me.id,
			});

			if (count >= policies.inviteLimit) {
				throw new ApiError(ext.errors.exceededCreateLimit);
			}
		}

		const ticket = await ctx.registrationTicketsRepository.insertOne({
			id: ctx.idService.gen(),
			createdBy: me,
			createdById: me.id,
			expiresAt: policies.inviteExpirationTime ? new Date(Date.now() + (policies.inviteExpirationTime * 1000 * 60)) : null,
			code: generateInviteCode(),
		});

		return await ctx.inviteCodeEntityService.pack(ticket, me);
	}),
	'invite/delete': defineEndpoint({
		tags: ['meta'],
		requireCredential: true,
		requiredRolePolicy: 'canInvite',
		kind: 'write:invite-codes',
		errors: {
			noSuchCode: err('NO_SUCH_INVITE_CODE', 'No such invite code.', 'cd4f9ae4-7854-4e3e-8df9-c296f051e634'),
			cantDelete: err('CAN_NOT_DELETE_INVITE_CODE', 'You can\'t delete this invite code.', 'ff17af39-000c-4d4e-abdf-848fa30fc1ce'),
			accessDenied: err('ACCESS_DENIED', 'Access denied.', '5eb8d909-2540-4970-90b8-dd6f86088121'),
		},
	}, p.obj({ inviteId: p.id() }, ['inviteId']), async (ps, me, ctx, ext) => {
		const ticket = await ctx.registrationTicketsRepository.findOneBy({ id: ps.inviteId });
		const isModerator = await ctx.roleService.isModerator(me);

		if (ticket == null) {
			throw new ApiError(ext.errors.noSuchCode);
		}

		if (ticket.createdById !== me.id && !isModerator) {
			throw new ApiError(ext.errors.accessDenied);
		}

		if (ticket.usedAt && !isModerator) {
			throw new ApiError(ext.errors.cantDelete);
		}

		await ctx.registrationTicketsRepository.delete(ticket.id);
	}),
	'invite/limit': defineEndpoint({
		tags: ['meta'],
		requireCredential: true,
		requiredRolePolicy: 'canInvite',
		kind: 'read:invite-codes',
		res: s.obj({ remaining: s.intN() }),
	}, p.obj({}, []), async (_ps, me, ctx) => {
		const policies = await ctx.roleService.getUserPolicies(me.id);

		const count = policies.inviteLimit ? await ctx.registrationTicketsRepository.countBy({
			id: MoreThan(ctx.idService.gen(Date.now() - (policies.inviteLimitCycle * 60 * 1000))),
			createdById: me.id,
		}) : null;

		return {
			remaining: count !== null ? Math.max(0, policies.inviteLimit - count) : null,
		};
	}),
	'invite/list': defineEndpoint({
		tags: ['meta'],
		requireCredential: true,
		requiredRolePolicy: 'canInvite',
		kind: 'read:invite-codes',
		res: s.arr(s.ref('InviteCode')),
	}, p.paged({}, [], 30), async (ps, me, ctx) => {
		const query = ctx.queryService.makePaginationQuery(ctx.registrationTicketsRepository.createQueryBuilder('ticket'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere('ticket.createdById = :meId', { meId: me.id })
			.leftJoinAndSelect('ticket.createdBy', 'createdBy')
			.leftJoinAndSelect('ticket.usedBy', 'usedBy');

		const tickets = await query
			.limit(ps.limit)
			.getMany();

		return await ctx.inviteCodeEntityService.packMany(tickets, me);
	}),
	'miauth/gen-token': defineEndpoint({ tags: ['auth'], requireCredential: true, secure: true, res: s.obj({ token: s.str() }) }, p.obj({
		session: p.strN(),
		name: p.strN(),
		description: p.strN(),
		iconUrl: p.strN(),
		permission: p.arr(p.str(), { uniqueItems: true }),
	}, ['session', 'permission']), async (ps, me, ctx) => {
		const accessToken = secureRndstr(32);

		const now = new Date();

		await ctx.accessTokensRepository.insert({
			id: ctx.idService.gen(now.getTime()),
			lastUsedAt: now,
			session: ps.session,
			userId: me.id,
			token: accessToken,
			hash: accessToken,
			name: ps.name,
			description: ps.description,
			iconUrl: ps.iconUrl,
			permission: ps.permission,
		});

		ctx.notificationService.createNotification(me.id, 'createToken', {});

		return {
			token: accessToken,
		};
	}),
	'my/apps': defineEndpoint({
		tags: ['account', 'app'],
		requireCredential: true,
		kind: 'read:account',
		res: s.arr(s.ref('App')),
	}, p.obj({ limit: p.int({ minimum: 1, maximum: 100, default: 10 }), offset: p.int({ default: 0 }) }, []), async (ps, me, ctx) => {
		const query = {
			userId: me.id,
		};

		const apps = await ctx.appsRepository.find({
			where: query,
			take: ps.limit,
			skip: ps.offset,
		});

		return await Promise.all(apps.map(app => ctx.appEntityService.pack(app, me, {
			detail: true,
		})));
	}),
	'notifications/create': defineEndpoint({
		tags: ['notifications'],
		requireCredential: true,
		kind: 'write:notifications',
		limit: {
			duration: 1000 * 60,
			max: 10,
		},
		errors: {},
	}, p.obj({ body: p.str(), header: p.strN(), icon: p.strN() }, ['body']), async (ps, user, ctx, ext) => {
		ctx.notificationService.createNotification(user.id, 'app', {
			appAccessTokenId: ext.token ? ext.token.id : null,
			customBody: ps.body,
			customHeader: ps.header ?? ext.token?.name ?? null,
			customIcon: ps.icon ?? ext.token?.iconUrl ?? null,
		});
	}),
	'notifications/flush': defineEndpoint({ tags: ['notifications', 'account'], requireCredential: true, kind: 'write:notifications' }, p.obj({}, []), async (_ps, me, ctx) => {
		ctx.notificationService.flushAllNotifications(me.id);
	}),
	'notifications/mark-all-as-read': defineEndpoint({ tags: ['notifications', 'account'], requireCredential: true, kind: 'write:notifications' }, p.obj({}, []), async (_ps, me, ctx) => {
		ctx.notificationService.readAllNotification(me.id, true);
	}),
	'notifications/test-notification': defineEndpoint({
		tags: ['notifications'],
		requireCredential: true,
		kind: 'write:notifications',
		limit: {
			duration: 1000 * 60,
			max: 10,
		},
	}, p.obj({}, []), async (_ps, user, ctx) => {
		ctx.notificationService.createNotification(user.id, 'test', {});
	}),
	'page-push': defineEndpoint({
		requireCredential: true,
		secure: true,
		errors: { noSuchPage: err('NO_SUCH_PAGE', 'No such page.', '4a13ad31-6729-46b4-b9af-e86b265c2e74') },
	}, p.obj({ pageId: p.id(), event: p.str(), var: {} }, ['pageId', 'event']), async (ps, me, ctx, ext) => {
		const page = await ctx.pagesRepository.findOneBy({ id: ps.pageId });
		if (page == null) {
			throw new ApiError(ext.errors.noSuchPage);
		}

		ctx.globalEventService.publishMainStream(page.userId, 'pageEvent', {
			pageId: ps.pageId,
			event: ps.event,
			var: ps.var,
			userId: me.id,
			user: await ctx.userEntityService.pack(me.id, { id: page.userId }, {
				schema: 'UserDetailed',
			}),
		});
	}),
	'request-reset-password': defineEndpoint({
		tags: ['reset password'],
		requireCredential: false,
		description: 'Request a users password to be reset.',
		limit: {
			duration: ms('1hour'),
			max: 3,
		},
		errors: {},
	}, p.obj({ username: p.str(), email: p.str() }, ['username', 'email']), async (ps, _me, ctx) => {
		const user = await ctx.usersRepository.findOneBy({
			usernameLower: ps.username.toLowerCase(),
			host: IsNull(),
		});

		if (user == null) {
			return;
		}

		const profile = await ctx.userProfilesRepository.findOneByOrFail({ userId: user.id });

		if (profile.email !== ps.email) {
			return;
		}

		if (!profile.emailVerified) {
			return;
		}

		const token = secureRndstr(64, { chars: L_CHARS });

		await ctx.passwordResetRequestsRepository.insert({
			id: ctx.idService.gen(),
			userId: profile.userId,
			token,
		});

		const link = `${ctx.config.url}/reset-password/${token}`;

		ctx.emailService.sendEmail(ps.email, 'Password reset requested',
			`To reset password, please click this link:<br><a href="${link}">${link}</a>`,
			`To reset password, please click this link: ${link}`);
	}),
	'reset-db': defineEndpoint({
		tags: ['non-productive'],
		requireCredential: false,
		description: 'Only available when running with <code>NODE_ENV=testing</code>. Reset the database and flush Redis.',
		errors: {},
	}, p.obj({}, []), async (_ps, _me, ctx) => {
		if (process.env.NODE_ENV !== 'test') throw new Error('NODE_ENV is not a test');

		const logger = ctx.loggerService.getLogger('reset-db');
		logger.info('---- Resetting database...');

		await ctx.redisClient.flushdb();
		await resetDb(ctx.db);

		const meta = await ctx.metaService.fetch(true);
		ctx.globalEventService.publishInternalEvent('metaUpdated', { after: meta });

		logger.info('---- Database reset complete.');

		await new Promise(resolve => setTimeout(resolve, 1000));
	}),
	'reset-password': defineEndpoint({
		tags: ['reset password'],
		requireCredential: false,
		description: 'Complete the password reset that was previously requested.',
		errors: {},
	}, p.obj({ token: p.str(), password: p.str() }, ['token', 'password']), async (ps, _me, ctx) => {
		const req = await ctx.passwordResetRequestsRepository.findOneByOrFail({
			token: ps.token,
		});

		if (Date.now() - ctx.idService.parse(req.id).date.getTime() > 1000 * 60 * 30) {
			throw new Error();
		}

		const salt = await bcrypt.genSalt(8);
		const hash = await bcrypt.hash(ps.password, salt);

		await ctx.userProfilesRepository.update(req.userId, {
			password: hash,
		});

		ctx.passwordResetRequestsRepository.delete(req.id);
	}),
	'sw/register': defineEndpoint({
		tags: ['account'],
		requireCredential: true,
		secure: true,
		description: 'Register to receive push notifications.',
		res: s.obj({
			state: s.enO(['already-subscribed', 'subscribed']),
			key: s.strN(),
			userId: s.str(),
			endpoint: s.str(),
			sendReadMessage: s.bool(),
		}),
		errors: {
			invalidEndpoint: err('INVALID_ENDPOINT', 'Invalid push endpoint.', '4432adbe-17c0-4f9f-b43c-9ceb2f8910fe'),
		},
	}, p.obj({
		endpoint: p.str(),
		auth: p.str(),
		publickey: p.str(),
		sendReadMessage: p.bool({ default: false }),
	}, ['endpoint', 'auth', 'publickey']), async (ps, me, ctx, ext) => {
		if (!ctx.pushNotificationService.isValidEndpoint(ps.endpoint)) {
			throw new ApiError(ext.errors.invalidEndpoint);
		}

		const exist = await ctx.swSubscriptionsRepository.findOneBy({
			userId: me.id,
			endpoint: ps.endpoint,
			auth: ps.auth,
			publickey: ps.publickey,
		});

		if (exist != null) {
			return {
				state: 'already-subscribed' as const,
				key: ctx.serverSettings.swPublicKey,
				userId: me.id,
				endpoint: exist.endpoint,
				sendReadMessage: exist.sendReadMessage,
			};
		}

		await ctx.swSubscriptionsRepository.insert({
			id: ctx.idService.gen(),
			userId: me.id,
			endpoint: ps.endpoint,
			auth: ps.auth,
			publickey: ps.publickey,
			sendReadMessage: ps.sendReadMessage,
		});

		ctx.pushNotificationService.refreshCache(me.id);

		return {
			state: 'subscribed' as const,
			key: ctx.serverSettings.swPublicKey,
			userId: me.id,
			endpoint: ps.endpoint,
			sendReadMessage: ps.sendReadMessage,
		};
	}),
	'sw/show-registration': defineEndpoint({
		tags: ['account'],
		requireCredential: true,
		secure: true,
		description: 'Check push notification registration exists.',
		res: s.objN({ userId: s.str(), endpoint: s.str(), sendReadMessage: s.bool() }),
	}, p.obj({ endpoint: p.str() }, ['endpoint']), async (ps, me, ctx) => {
		const exist = await ctx.swSubscriptionsRepository.findOneBy({
			userId: me.id,
			endpoint: ps.endpoint,
		});

		if (exist != null) {
			return {
				userId: exist.userId,
				endpoint: exist.endpoint,
				sendReadMessage: exist.sendReadMessage,
			};
		}

		return null;
	}),
	'sw/unregister': defineEndpoint({
		tags: ['account'],
		requireCredential: false,
		limit: {
			duration: ms('1hour'),
			max: 30,
		},
		description: 'Unregister from receiving push notifications.',
	}, p.obj({ endpoint: p.str(), auth: p.str(), publickey: p.str() }, ['endpoint', 'auth', 'publickey']), async (ps, me, ctx) => {
		const subscriptions = await ctx.swSubscriptionsRepository.findBy({
			...(me ? { userId: me.id } : {}),
			endpoint: ps.endpoint,
			auth: ps.auth,
			publickey: ps.publickey,
		});

		if (subscriptions.length === 0) return;

		await ctx.swSubscriptionsRepository.delete(subscriptions.map(s => s.id));

		for (const userId of new Set(subscriptions.map(s => s.userId))) {
			ctx.pushNotificationService.refreshCache(userId);
		}
	}),
	'sw/update-registration': defineEndpoint({
		tags: ['account'],
		requireCredential: true,
		secure: true,
		description: 'Update push notification registration.',
		res: s.obj({ userId: s.str(), endpoint: s.str(), sendReadMessage: s.bool() }),
		errors: {
			noSuchRegistration: err('NO_SUCH_REGISTRATION', 'No such registration.', ' b09d8066-8064-5613-efb6-0e963b21d012'),
		},
	}, p.obj({ endpoint: p.str(), sendReadMessage: p.bool() }, ['endpoint']), async (ps, me, ctx, ext) => {
		const swSubscription = await ctx.swSubscriptionsRepository.findOneBy({
			userId: me.id,
			endpoint: ps.endpoint,
		});

		if (swSubscription === null) {
			throw new ApiError(ext.errors.noSuchRegistration);
		}

		if (ps.sendReadMessage !== undefined) {
			swSubscription.sendReadMessage = ps.sendReadMessage;
		}

		await ctx.swSubscriptionsRepository.update(swSubscription.id, {
			sendReadMessage: swSubscription.sendReadMessage,
		});

		ctx.pushNotificationService.refreshCache(me.id);

		return {
			userId: swSubscription.userId,
			endpoint: swSubscription.endpoint,
			sendReadMessage: swSubscription.sendReadMessage,
		};
	}),
	'username/available': defineEndpoint({ tags: ['users'], requireCredential: false, res: s.obj({ available: s.bool() }) }, p.obj({ username: localUsernameSchema }, ['username']), async (ps, _me, ctx) => {
		const exist = await ctx.usersRepository.countBy({
			host: IsNull(),
			usernameLower: ps.username.toLowerCase(),
		});

		const exist2 = await ctx.usedUsernamesRepository.countBy({ username: ps.username.toLowerCase() });

		const isPreserved = ctx.serverSettings.preservedUsernames.map(x => x.toLowerCase()).includes(ps.username.toLowerCase());

		const hasProhibitedWords = ctx.utilityService.isKeyWordIncluded(
			ps.username.toLowerCase(),
			ctx.serverSettings.prohibitedWordsForNameOfUser,
		);

		return {
			available: exist === 0 && exist2 === 0 && !isPreserved && !hasProhibitedWords,
		};
	}),
	'verify-email': defineEndpoint({
		requireCredential: false,
		tags: ['account'],
		errors: { noSuchCode: err('NO_SUCH_CODE', 'No such code.', '97c1f576-e4b8-4b8a-a6dc-9cb65e7f6f85') },
	}, p.obj({ code: p.str() }, ['code']), async (ps, _me, ctx, ext) => {
		const profile = await ctx.userProfilesRepository.findOneBy({
			emailVerifyCode: ps.code,
		});

		if (profile == null) {
			throw new ApiError(ext.errors.noSuchCode);
		}

		await ctx.userProfilesRepository.update({ userId: profile.userId }, {
			emailVerified: true,
			emailVerifyCode: null,
		});

		ctx.globalEventService.publishMainStream(profile.userId, 'meUpdated', await ctx.userEntityService.pack(profile.userId, { id: profile.userId }, {
			schema: 'MeDetailed',
			includeSecrets: true,
		}));
	}),
};
