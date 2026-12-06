/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import bcrypt from 'bcryptjs';
import { IsNull } from 'typeorm';
import { Packed } from '@/misc/json-schema.js';
import { err, p, s } from '@/misc/schema-dsl.js';
import { secureRndstr } from '@/misc/secure-rndstr.js';
import { sqlLikeEscape } from '@/misc/sql-like-escape.js';
import { notificationRecieveConfig } from '@/models/json-schema/user.js';
import { localUsernameSchema, passwordSchema } from '@/models/User.js';
import { MiUserProfile } from '@/models/UserProfile.js';
import { MiUserSecurityKey } from '@/models/UserSecurityKey.js';
import { defineEndpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import type { UserProfilesRepository } from '@/models/_.js';

export const adminUsersEndpoints = {
	'admin/accounts/create': defineEndpoint({
		tags: ['admin'],
		errors: {
			accessDenied: err('ACCESS_DENIED', 'Access denied.', '1fb7cb09-d46a-4fff-b8df-057708cce513'),
			wrongInitialPassword: err('INCORRECT_INITIAL_PASSWORD', 'Initial password is incorrect.', '97147c55-1ae1-4f6f-91d6-e1c3e0e76d62'),
		},
		res: {
			type: 'object',
			optional: false,
			nullable: false,
			allOf: [{ type: 'object', ref: 'MeDetailed' }, s.obj({ token: s.str() })],
		},
	}, p.obj({ username: localUsernameSchema, password: passwordSchema, setupPassword: p.strN() }, ['username', 'password']), async (ps, _me, ctx, ext) => {
		const me = _me ? await ctx.usersRepository.findOneByOrFail({ id: _me.id }) : null;

		if (ctx.serverSettings.rootUserId == null && me == null && ext.token == null) {
			if (ctx.config.setupPassword != null) {
				if (ps.setupPassword !== ctx.config.setupPassword) {
					throw new ApiError(ext.errors.wrongInitialPassword);
				}
			} else if (ps.setupPassword != null && ps.setupPassword.trim() !== '') {
				throw new ApiError(ext.errors.wrongInitialPassword);
			}
		} else if (ext.token !== null || !(await ctx.roleService.isAdministrator(me))) {
			throw new ApiError(ext.errors.accessDenied);
		}

		const { account, secret } = await ctx.signupService.signup({
			username: ps.username,
			password: ps.password,
			ignorePreservedUsernames: true,
			approved: true,
		});

		const res = await ctx.userEntityService.pack(account, account, {
			schema: 'MeDetailed',
			includeSecrets: true,
		}) as Packed<'MeDetailed'> & { token: string };

		res.token = secret;

		return res;
	}),
	'admin/accounts/delete': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireAdmin: true,
		kind: 'write:admin:account',
	}, p.obj({ userId: p.id() }, ['userId']), async (ps, me, ctx) => {
		const user = await ctx.usersRepository.findOneBy({ id: ps.userId });

		if (user == null) {
			throw new Error('user not found');
		}

		await ctx.deleteAccountService.deleteAccount(user, me);
	}),
	'admin/accounts/find-by-email': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireAdmin: true,
		kind: 'read:admin:account',
		errors: {
			userNotFound: err('USER_NOT_FOUND', 'No such user who has the email address.', 'cb865949-8af5-4062-a88c-ef55e8786d1d'),
		},
		res: s.ref('UserDetailedNotMe'),
	}, p.obj({ email: p.str() }, ['email']), async (ps, _me, ctx, ext) => {
		const profile = await ctx.userProfilesRepository.findOne({
			where: { email: ps.email },
			relations: { user: true },
		});

		if (profile == null) {
			throw new ApiError(ext.errors.userNotFound);
		}

		const res = await ctx.userEntityService.pack(profile.user!, null, {
			schema: 'UserDetailedNotMe',
		});

		return res;
	}),
	'admin/approve-user': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:approve-user',
		errors: { noSuchUser: err('NO_SUCH_USER', 'No such user.', '19864b34-80e8-4a3b-9564-230624044dd4') },
	}, p.obj({ userId: p.id() }, ['userId']), async (ps, me, ctx, ext) => {
		const user = await ctx.usersRepository.findOneBy({ id: ps.userId });

		if (user == null || user.isDeleted || user.host != null || user.isSuspended) {
			throw new ApiError(ext.errors.noSuchUser);
		}

		const result = await ctx.usersRepository.update({
			id: user.id,
			host: IsNull(),
			isDeleted: false,
			isSuspended: false,
			approved: false,
		}, {
			approved: true,
		});

		if (result?.affected === 0) {
			const latest = await ctx.usersRepository.findOneBy({ id: user.id });
			if (latest?.approved && !latest.isDeleted) {
				return;
			}
			throw new ApiError(ext.errors.noSuchUser);
		}

		const profile = await ctx.userProfilesRepository.findOneBy({ userId: ps.userId });

		if (profile?.email) {
			const loginUrl = ctx.config?.url;
			const htmlBody = loginUrl
				? `Your account has been approved. You can now sign in at <a href="${loginUrl}">${loginUrl}</a>.`
				: 'Your account has been approved. You can now sign in and enjoy socializing.';
			const textBody = loginUrl
				? `Your account has been approved. You can now sign in at ${loginUrl}.`
				: 'Your account has been approved. You can now sign in and enjoy socializing.';
			void Promise.resolve(ctx.emailService.sendEmail(
				profile.email,
				'Account Approved',
				htmlBody,
				textBody,
				{ showEmailSettingFooter: false },
			)).catch(() => {});
		}

		void Promise.resolve(ctx.moderationLogService.log(me, 'approve', {
			userId: user.id,
			userUsername: user.username,
			userHost: user.host,
		})).catch(() => {});
	}),
	'admin/decline-user': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:decline-user',
		errors: {
			noSuchUser: err('NO_SUCH_USER', 'No such user.', 'fa87acf5-be30-4ef8-a0e4-57e90f7a9172'),
			alreadyApproved: err('ALREADY_APPROVED', 'The user is already approved.', '631d94cf-c229-4c66-9bd3-241389083fab'),
			notLocal: err('NOT_LOCAL_USER', 'The user is not local.', '82f7233d-cf7d-4c24-95d1-35728cfbfbf5'),
		},
	}, p.obj({ userId: p.id() }, ['userId']), async (ps, me, ctx, ext) => {
		const user = await ctx.usersRepository.findOneBy({ id: ps.userId });

		if (user == null || user.isDeleted) {
			throw new ApiError(ext.errors.noSuchUser);
		}

		if (user.approved) {
			throw new ApiError(ext.errors.alreadyApproved);
		}

		if (user.host) {
			throw new ApiError(ext.errors.notLocal);
		}

		const claimed = await ctx.usersRepository.update({
			id: user.id,
			host: IsNull(),
			isDeleted: false,
			isSuspended: false,
			approved: false,
		}, {
			isSuspended: true,
		});

		if (claimed?.affected === 0) {
			const latest = await ctx.usersRepository.findOneBy({ id: user.id });
			if (latest?.approved) {
				throw new ApiError(ext.errors.alreadyApproved);
			}
			throw new ApiError(ext.errors.noSuchUser);
		}

		let profile: Awaited<ReturnType<UserProfilesRepository['findOneBy']>>;
		try {
			profile = await ctx.userProfilesRepository.findOneBy({ userId: ps.userId });

			await ctx.usedUsernamesRepository.delete({ username: user.username.toLowerCase() });

			await ctx.deleteAccountService.deleteAccount(user);
		} catch (err) {
			const deleteJobEnqueued = err != null && typeof err === 'object' && 'deleteJobEnqueued' in err && err.deleteJobEnqueued === true;
			if (!deleteJobEnqueued) {
				await ctx.usersRepository.update({ id: user.id, isDeleted: false, approved: false }, { isSuspended: false }).catch(() => {});
			}
			throw err;
		}

		if (profile?.email) {
			void Promise.resolve(ctx.emailService.sendEmail(
				profile.email,
				'Account registration declined',
				'Your account registration request was not approved.',
				'Your account registration request was not approved.',
				{ showEmailSettingFooter: false },
			)).catch(() => {});
		}

		void Promise.resolve(ctx.moderationLogService.log(me, 'decline', {
			userId: user.id,
			userUsername: user.username,
			userHost: user.host,
		})).catch(() => {});
	}),
	'admin/delete-account': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireAdmin: true,
		kind: 'write:admin:delete-account',
	}, p.obj({ userId: p.id() }, ['userId']), async (ps, me, ctx) => {
		const user = await ctx.usersRepository.findOneByOrFail({ id: ps.userId });
		if (user.isDeleted) {
			return;
		}

		await ctx.deleteAccountService.deleteAccount(user, me);
	}),
	'admin/delete-all-files-of-a-user': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireAdmin: true,
		kind: 'write:admin:delete-all-files-of-a-user',
	}, p.obj({ userId: p.id() }, ['userId']), async (ps, _me, ctx) => {
		const files = await ctx.driveFilesRepository.findBy({
			userId: ps.userId,
		});

		for (const file of files) {
			ctx.driveService.deleteFile(file);
		}
	}),
	'admin/get-user-ips': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireAdmin: true,
		kind: 'read:admin:user-ips',
		res: s.arr(s.obj({ ip: { type: 'string' }, createdAt: s.date() })),
	}, p.obj({ userId: p.id() }, ['userId']), async (ps, _me, ctx) => {
		const ips = await ctx.userIpsRepository.find({
			where: { userId: ps.userId },
			order: { id: 'DESC' },
			take: 30,
		});

		return ips.map(x => ({
			ip: x.ip,
			createdAt: x.createdAt.toISOString(),
		}));
	}),
	'admin/reset-password': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:reset-password',
		errors: {
			noSuchUser: err('NO_SUCH_USER', 'No such user.', 'ccafc7fe-5074-4edd-9dc0-8ef9ef6a701d'),
			accessDenied: err('ACCESS_DENIED', 'Access denied.', 'cda8f8ce-89a6-4f92-8055-33bbe0c1464d'),
		},
		res: s.obj({ password: s.str({ minLength: 8, maxLength: 8 }) }),
	}, p.obj({ userId: p.id() }, ['userId']), async (ps, me, ctx, ext) => {
		const user = await ctx.usersRepository.findOneBy({ id: ps.userId });

		if (user == null) {
			throw new ApiError(ext.errors.noSuchUser);
		}

		if (await ctx.roleService.isAdministrator(user) && me.id !== user.id) {
			throw new ApiError(ext.errors.accessDenied);
		}

		const passwd = secureRndstr(8);

		const hash = bcrypt.hashSync(passwd);

		await ctx.userProfilesRepository.update({
			userId: user.id,
		}, {
			password: hash,
		});

		ctx.moderationLogService.log(me, 'resetPassword', {
			userId: user.id,
			userUsername: user.username,
			userHost: user.host,
		});

		return {
			password: passwd,
		};
	}),
	'admin/send-email': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:send-email',
	}, p.obj({ to: p.str(), subject: p.str(), text: p.str() }, ['to', 'subject', 'text']), async (ps, _me, ctx) => {
		await ctx.emailService.sendEmail(ps.to, ps.subject, ps.text, ps.text);
	}),
	'admin/show-moderation-logs': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireAdmin: true,
		kind: 'read:admin:show-moderation-log',
		res: s.arr(s.obj({
			id: s.id(),
			createdAt: s.date(),
			type: s.str(),
			info: { type: 'object', optional: false, nullable: false },
			userId: s.id(),
			user: s.ref('UserDetailedNotMe'),
		})),
	}, p.paged({
		type: p.strN(),
		userId: p.idN(),
		search: p.strN(),
	}, []), async (ps, _me, ctx) => {
		const query = ctx.queryService.makePaginationQuery(ctx.moderationLogsRepository.createQueryBuilder('log'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate);

		if (ps.type != null) {
			query.andWhere('log.type = :type', { type: ps.type });
		}

		if (ps.userId != null) {
			query.andWhere('log.userId = :userId', { userId: ps.userId });
		}

		if (ps.search != null) {
			const escapedSearch = sqlLikeEscape(ps.search);
			query.andWhere('log.info::text ILIKE :search', { search: `%${escapedSearch}%` });
		}

		const logs = await query.limit(ps.limit).getMany();

		return await ctx.moderationLogEntityService.packMany(logs);
	}),
	'admin/show-user': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'read:admin:show-user',
		res: s.obj({
			email: s.strN(),
			emailVerified: s.bool(),
			approved: s.bool(),
			followedMessage: s.strN(),
			signupReason: s.strN(),
			autoAcceptFollowed: s.bool(),
			noCrawle: s.bool(),
			preventAiLearning: s.bool(),
			alwaysMarkNsfw: s.bool(),
			autoSensitive: s.bool(),
			carefulBot: s.bool(),
			injectFeaturedNote: s.bool(),
			receiveAnnouncementEmail: s.bool(),
			mutedWords: s.arr({ anyOf: [{ type: 'string' }, s.bareArr({ type: 'string' })] }),
			mutedInstances: s.arr({ type: 'string' }),
			notificationRecieveConfig: s.obj({
				note: {
					optional: true,
					...notificationRecieveConfig,
				},
				follow: {
					optional: true,
					...notificationRecieveConfig,
				},
				mention: {
					optional: true,
					...notificationRecieveConfig,
				},
				reply: {
					optional: true,
					...notificationRecieveConfig,
				},
				renote: {
					optional: true,
					...notificationRecieveConfig,
				},
				quote: {
					optional: true,
					...notificationRecieveConfig,
				},
				reaction: {
					optional: true,
					...notificationRecieveConfig,
				},
				pollEnded: {
					optional: true,
					...notificationRecieveConfig,
				},
				scheduledNotePosted: {
					optional: true,
					...notificationRecieveConfig,
				},
				scheduledNotePostFailed: {
					optional: true,
					...notificationRecieveConfig,
				},
				receiveFollowRequest: {
					optional: true,
					...notificationRecieveConfig,
				},
				followRequestAccepted: {
					optional: true,
					...notificationRecieveConfig,
				},
				roleAssigned: {
					optional: true,
					...notificationRecieveConfig,
				},
				chatRoomInvitationReceived: {
					optional: true,
					...notificationRecieveConfig,
				},
				achievementEarned: {
					optional: true,
					...notificationRecieveConfig,
				},
				app: {
					optional: true,
					...notificationRecieveConfig,
				},
				test: {
					optional: true,
					...notificationRecieveConfig,
				},
			}),
			isModerator: s.bool(),
			isSilenced: s.bool(),
			isSuspended: s.bool(),
			isHibernated: s.bool(),
			lastActiveDate: s.strN(),
			moderationNote: s.str(),
			signins: s.arr({ ref: 'Signin' }),
			policies: s.ref('RolePolicies'),
			roles: s.arr({ type: 'object', ref: 'Role' }),
			roleAssigns: s.arr(s.bareObj({ createdAt: s.str(), expiresAt: s.strN(), roleId: s.str() })),
		}),
	}, p.obj({ userId: p.id() }, ['userId']), async (ps, me, ctx) => {
		const [user, profile] = await Promise.all([
			ctx.usersRepository.findOneBy({ id: ps.userId }),
			ctx.userProfilesRepository.findOneBy({ userId: ps.userId }),
		]);

		if (user == null || profile == null) {
			throw new Error('user not found');
		}

		const isModerator = await ctx.roleService.isModerator(user);
		const isSilenced = !(await ctx.roleService.getUserPolicies(user.id)).canPublicNote;

		const _me = await ctx.usersRepository.findOneByOrFail({ id: me.id });
		if (!await ctx.roleService.isAdministrator(_me) && await ctx.roleService.isAdministrator(user)) {
			throw new Error('cannot show info of admin');
		}

		const signins = await ctx.signinsRepository.findBy({ userId: user.id });

		const roleAssigns = await ctx.roleService.getUserAssigns(user.id);
		const roles = await ctx.roleService.getUserRoles(user.id);

		return {
			email: profile.email,
			emailVerified: profile.emailVerified,
			approved: user.approved,
			signupReason: user.signupReason,
			followedMessage: profile.followedMessage,
			autoAcceptFollowed: profile.autoAcceptFollowed,
			noCrawle: profile.noCrawle,
			preventAiLearning: profile.preventAiLearning,
			alwaysMarkNsfw: profile.alwaysMarkNsfw,
			autoSensitive: profile.autoSensitive,
			carefulBot: profile.carefulBot,
			injectFeaturedNote: profile.injectFeaturedNote,
			receiveAnnouncementEmail: profile.receiveAnnouncementEmail,
			mutedWords: profile.mutedWords,
			mutedInstances: profile.mutedInstances,
			notificationRecieveConfig: profile.notificationRecieveConfig,
			isModerator: isModerator,
			isSilenced: isSilenced,
			isSuspended: user.isSuspended,
			isHibernated: user.isHibernated,
			lastActiveDate: user.lastActiveDate ? user.lastActiveDate.toISOString() : null,
			moderationNote: profile.moderationNote ?? '',
			signins,
			policies: await ctx.roleService.getUserPolicies(user.id),
			roles: await ctx.roleEntityService.packMany(roles, me),
			roleAssigns: roleAssigns.map(a => ({
				createdAt: ctx.idService.parse(a.id).date.toISOString(),
				expiresAt: a.expiresAt ? a.expiresAt.toISOString() : null,
				roleId: a.roleId,
			})),
		};
	}),
	'admin/show-users': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'read:admin:show-user',
		res: s.arr(s.ref('UserDetailed')),
	}, p.obj({
		limit: p.int({ minimum: 1, maximum: 100, default: 10 }),
		offset: p.int({ default: 0 }),
		sort: p.en([
			'+follower',
			'-follower',
			'+createdAt',
			'-createdAt',
			'+updatedAt',
			'-updatedAt',
			'+lastActiveDate',
			'-lastActiveDate',
		]),
		state: p.en([
			'all',
			'alive',
			'available',
			'admin',
			'moderator',
			'adminOrModerator',
			'suspended',
			'approved',
		], { default: 'all' }),
		origin: p.en(['combined', 'local', 'remote'], { default: 'combined' }),
		username: p.strN({ default: null }),
		hostname: p.strN({ default: null, description: 'The local host is represented with `null`.' }),
	}, []), async (ps, me, ctx) => {
		const query = ctx.usersRepository.createQueryBuilder('user');

		switch (ps.state) {
			case 'available': query.where('user.isSuspended = FALSE'); break;
			case 'alive': query.where('user.updatedAt > :date', { date: new Date(Date.now() - 1000 * 60 * 60 * 24 * 5) }); break;
			case 'suspended': query.where('user.isSuspended = TRUE'); break;
			case 'approved': query.where('user.approved = FALSE'); break;
			case 'admin': {
				const adminIds = await ctx.roleService.getAdministratorIds();
				if (adminIds.length === 0) return [];
				query.where('user.id IN (:...adminIds)', { adminIds: adminIds });
				break;
			}
			case 'moderator': {
				const moderatorIds = await ctx.roleService.getModeratorIds({ includeAdmins: false });
				if (moderatorIds.length === 0) return [];
				query.where('user.id IN (:...moderatorIds)', { moderatorIds: moderatorIds });
				break;
			}
			case 'adminOrModerator': {
				const adminOrModeratorIds = await ctx.roleService.getModeratorIds({ includeAdmins: true });
				if (adminOrModeratorIds.length === 0) return [];
				query.where('user.id IN (:...adminOrModeratorIds)', { adminOrModeratorIds: adminOrModeratorIds });
				break;
			}
		}

		switch (ps.origin) {
			case 'local': query.andWhere('user.host IS NULL'); break;
			case 'remote': query.andWhere('user.host IS NOT NULL'); break;
		}

		if (ps.username) {
			query.andWhere('user.usernameLower like :username', { username: sqlLikeEscape(ps.username.toLowerCase()) + '%' });
		}

		if (ps.hostname) {
			query.andWhere('user.host = :hostname', { hostname: ps.hostname.toLowerCase() });
		}

		switch (ps.sort) {
			case '+follower': query.orderBy('user.followersCount', 'DESC'); break;
			case '-follower': query.orderBy('user.followersCount', 'ASC'); break;
			case '+createdAt': query.orderBy('user.id', 'DESC'); break;
			case '-createdAt': query.orderBy('user.id', 'ASC'); break;
			case '+updatedAt': query.orderBy('user.updatedAt', 'DESC', 'NULLS LAST'); break;
			case '-updatedAt': query.orderBy('user.updatedAt', 'ASC', 'NULLS FIRST'); break;
			case '+lastActiveDate': query.orderBy('user.lastActiveDate', 'DESC', 'NULLS LAST'); break;
			case '-lastActiveDate': query.orderBy('user.lastActiveDate', 'ASC', 'NULLS FIRST'); break;
			default: query.orderBy('user.id', 'ASC'); break;
		}

		query.limit(ps.limit);
		query.offset(ps.offset);

		const users = await query.getMany();

		return await ctx.userEntityService.packMany(users, me, { schema: 'UserDetailed' });
	}),
	'admin/suspend-user': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:suspend-user',
	}, p.obj({ userId: p.id() }, ['userId']), async (ps, me, ctx) => {
		const user = await ctx.usersRepository.findOneBy({ id: ps.userId });

		if (user == null) {
			throw new Error('user not found');
		}

		if (await ctx.roleService.isModerator(user)) {
			throw new Error('cannot suspend moderator account');
		}

		await ctx.userSuspendService.suspend(user, me);
	}),
	'admin/unset-mfa': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:unset-mfa',
		errors: {
			noSuchUser: err('NO_SUCH_USER', 'No such user.', 'ccafc7fe-5074-4edd-9dc0-8ef9ef6a701d'),
			accessDenied: err('ACCESS_DENIED', 'Access denied.', 'cda8f8ce-89a6-4f92-8055-33bbe0c1464d'),
		},
	}, p.obj({ userId: p.id() }, ['userId']), async (ps, me, ctx, ext) => {
		const user = await ctx.usersRepository.findOneBy({ id: ps.userId });

		if (user == null) {
			throw new ApiError(ext.errors.noSuchUser);
		}

		if (await ctx.roleService.isAdministrator(user) && me.id !== user.id) {
			throw new ApiError(ext.errors.accessDenied);
		}

		await ctx.db.transaction(async (transactionalEntityManager) => {
			await transactionalEntityManager.delete(MiUserSecurityKey, { userId: user.id });

			await transactionalEntityManager.update(MiUserProfile, { userId: user.id }, {
				twoFactorSecret: null,
				twoFactorBackupSecret: null,
				twoFactorEnabled: false,
				usePasswordLessLogin: false,
			});
		}).then(() => {
			ctx.moderationLogService.log(me, 'unsetMfa', {
				userId: user.id,
				userUsername: user.username,
				userHost: user.host,
			});
		});
	}),
	'admin/unset-user-avatar': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:unset-user-avatar',
	}, p.obj({ userId: p.id() }, ['userId']), async (ps, me, ctx) => {
		const user = await ctx.usersRepository.findOneBy({ id: ps.userId });

		if (user == null) {
			throw new Error('user not found');
		}

		if (user.avatarId == null) return;

		await ctx.usersRepository.update(user.id, {
			avatar: null,
			avatarId: null,
			avatarUrl: null,
			avatarBlurhash: null,
		});

		ctx.moderationLogService.log(me, 'unsetUserAvatar', {
			userId: user.id,
			userUsername: user.username,
			userHost: user.host,
			fileId: user.avatarId,
		});

		if (ctx.userEntityService.isLocalUser(user)) {
			ctx.globalEventService.publishInternalEvent('localUserUpdated', { id: user.id });

			ctx.globalEventService.publishMainStream(user.id, 'meUpdated', await ctx.userEntityService.pack(user.id, user, {
				schema: 'MeDetailed',
			}));

			// フォロワーにUpdateを配信
			ctx.accountUpdateService.publishToFollowers(user.id);
		} else {
			ctx.globalEventService.publishInternalEvent('remoteUserUpdated', { id: user.id });
		}
	}),
	'admin/unset-user-banner': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:unset-user-banner',
	}, p.obj({ userId: p.id() }, ['userId']), async (ps, me, ctx) => {
		const user = await ctx.usersRepository.findOneBy({ id: ps.userId });

		if (user == null) {
			throw new Error('user not found');
		}

		if (user.bannerId == null) return;

		await ctx.usersRepository.update(user.id, {
			banner: null,
			bannerId: null,
			bannerUrl: null,
			bannerBlurhash: null,
		});

		ctx.moderationLogService.log(me, 'unsetUserBanner', {
			userId: user.id,
			userUsername: user.username,
			userHost: user.host,
			fileId: user.bannerId,
		});

		if (ctx.userEntityService.isLocalUser(user)) {
			ctx.globalEventService.publishInternalEvent('localUserUpdated', { id: user.id });

			ctx.globalEventService.publishMainStream(user.id, 'meUpdated', await ctx.userEntityService.pack(user.id, user, {
				schema: 'MeDetailed',
			}));

			// フォロワーにUpdateを配信
			ctx.accountUpdateService.publishToFollowers(user.id);
		} else {
			ctx.globalEventService.publishInternalEvent('remoteUserUpdated', { id: user.id });
		}
	}),
	'admin/unsuspend-user': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:unsuspend-user',
	}, p.obj({ userId: p.id() }, ['userId']), async (ps, me, ctx) => {
		const user = await ctx.usersRepository.findOneBy({ id: ps.userId });

		if (user == null) {
			throw new Error('user not found');
		}

		await ctx.userSuspendService.unsuspend(user, me);
	}),
	'admin/update-user-note': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:user-note',
	}, p.obj({ userId: p.id(), text: p.str() }, ['userId', 'text']), async (ps, me, ctx) => {
		const user = await ctx.usersRepository.findOneBy({ id: ps.userId });

		if (user == null) {
			throw new Error('user not found');
		}

		const currentProfile = await ctx.userProfilesRepository.findOneByOrFail({ userId: user.id });

		await ctx.userProfilesRepository.update({ userId: user.id }, {
			moderationNote: ps.text,
		});

		ctx.moderationLogService.log(me, 'updateUserNote', {
			userId: user.id,
			userUsername: user.username,
			userHost: user.host,
			before: currentProfile.moderationNote,
			after: ps.text,
		});
	}),
};
