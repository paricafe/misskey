/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import bcrypt from 'bcryptjs';
import * as OTPAuth from 'otpauth';
import { err, p, s } from '@/misc/schema-dsl.js';
import { generateNativeUserToken } from '@/misc/token.js';
import { MiUser } from '@/models/_.js';
import { defineEndpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import type { MiAccessToken } from '@/models/user-models.js';

export const i2faEndpoints = {
	'i/2fa/done': defineEndpoint({
		requireCredential: true,
		secure: true,
		res: s.bareObj({ backupCodes: { type: 'array', optional: false, items: { type: 'string' } } }),
	}, p.obj({ token: p.str() }, ['token']), async (ps, me, ctx) => {
		const token = ps.token.replace(/\s/g, '');

		const profile = await ctx.userProfilesRepository.findOneByOrFail({ userId: me.id });

		if (profile.twoFactorTempSecret == null) {
			throw new Error('二段階認証の設定が開始されていません');
		}

		if (!await ctx.userAuthService.validateOtp(profile.userId, profile.twoFactorTempSecret, token)) {
			throw new Error('not verified');
		}

		const backupCodes = Array.from({ length: 5 }, () => new OTPAuth.Secret().base32);

		const result = await ctx.userProfilesRepository.update({
			userId: me.id,
			twoFactorTempSecret: profile.twoFactorTempSecret,
		}, {
			twoFactorSecret: profile.twoFactorTempSecret,
			twoFactorTempSecret: null,
			twoFactorBackupSecret: backupCodes,
			twoFactorEnabled: true,
		});

		if (result.affected !== 1) {
			throw new Error('二段階認証の設定が開始されていません');
		}

		ctx.globalEventService.publishMainStream(me.id, 'meUpdated', await ctx.userEntityService.pack(me.id, me, {
			schema: 'MeDetailed',
			includeSecrets: true,
		}));

		return {
			backupCodes: backupCodes,
		};
	}),
	'i/2fa/key-done': defineEndpoint({
		requireCredential: true,
		secure: true,
		errors: {
			incorrectPassword: err('INCORRECT_PASSWORD', 'Incorrect password.', '0d7ec6d2-e652-443e-a7bf-9ee9a0cd77b0'),
			twoFactorNotEnabled: err('TWO_FACTOR_NOT_ENABLED', '2fa not enabled.', '798d6847-b1ed-4f9c-b1f9-163c42655995'),
		},
		res: s.obj({ id: { type: 'string' }, name: { type: 'string' } }),
	}, p.obj({
		password: p.str(),
		token: p.strN(),
		name: p.str({ minLength: 1, maxLength: 30 }),
		credential: { type: 'object' },
	}, ['password', 'name', 'credential']), async (ps, me, ctx, ext) => {
		const token = ps.token;
		const profile = await ctx.userProfilesRepository.findOneByOrFail({ userId: me.id });

		if (profile.twoFactorEnabled) {
			if (token == null) {
				throw new Error('authentication failed');
			}

			try {
				await ctx.userAuthService.twoFactorAuthenticate(profile, token);
			} catch (_) {
				throw new Error('authentication failed');
			}
		}

		const passwordMatched = await bcrypt.compare(ps.password, profile.password ?? '');
		if (!passwordMatched) {
			throw new ApiError(ext.errors.incorrectPassword);
		}

		if (!profile.twoFactorEnabled) {
			throw new ApiError(ext.errors.twoFactorNotEnabled);
		}

		const keyInfo = await ctx.webAuthnService.verifyRegistration(me.id, ps.credential);
		const keyId = keyInfo.credentialID;

		await ctx.userSecurityKeysRepository.insert({
			id: keyId,
			userId: me.id,
			name: ps.name,
			publicKey: Buffer.from(keyInfo.credentialPublicKey).toString('base64url'),
			counter: keyInfo.counter,
			credentialDeviceType: keyInfo.credentialDeviceType,
			credentialBackedUp: keyInfo.credentialBackedUp,
			transports: keyInfo.transports,
		});

		ctx.globalEventService.publishMainStream(me.id, 'meUpdated', await ctx.userEntityService.pack(me.id, me, {
			schema: 'MeDetailed',
			includeSecrets: true,
		}));

		return {
			id: keyId,
			name: ps.name,
		};
	}),
	'i/2fa/password-less': defineEndpoint({
		requireCredential: true,
		secure: true,
		errors: {
			noKey: err('NO_SECURITY_KEY', 'No security key.', 'f9c54d7f-d4c2-4d3c-9a8g-a70daac86512'),
		},
	}, p.obj({ value: p.bool() }, ['value']), async (ps, me, ctx, ext) => {
		if (ps.value === true) {
			const keyCount = await ctx.userSecurityKeysRepository.count({
				where: {
					userId: me.id,
				},
				select: {
					id: true,
					name: true,
					lastUsed: true,
				},
			});

			if (keyCount === 0) {
				await ctx.userProfilesRepository.update(me.id, {
					usePasswordLessLogin: false,
				});

				throw new ApiError(ext.errors.noKey);
			}
		}

		await ctx.userProfilesRepository.update(me.id, {
			usePasswordLessLogin: ps.value,
		});

		ctx.globalEventService.publishMainStream(me.id, 'meUpdated', await ctx.userEntityService.pack(me.id, me, {
			schema: 'MeDetailed',
			includeSecrets: true,
		}));
	}),
	'i/2fa/register-key': defineEndpoint({
		requireCredential: true,
		secure: true,
		errors: {
			userNotFound: err('USER_NOT_FOUND', 'User not found.', '652f899f-66d4-490e-993e-6606c8ec04c3'),
			incorrectPassword: err('INCORRECT_PASSWORD', 'Incorrect password.', '38769596-efe2-4faf-9bec-abbb3f2cd9ba'),
			twoFactorNotEnabled: err('TWO_FACTOR_NOT_ENABLED', '2fa not enabled.', 'bf32b864-449b-47b8-974e-f9a5468546f1'),
		},
		res: { type: 'object' },
	}, p.obj({ password: p.str(), token: p.strN() }, ['password']), async (ps, me, ctx, ext) => {
		const token = ps.token;
		const profile = await ctx.userProfilesRepository.findOne({
			where: {
				userId: me.id,
			},
			relations: { user: true },
		});

		if (profile == null) {
			throw new ApiError(ext.errors.userNotFound);
		}

		if (profile.twoFactorEnabled) {
			if (token == null) {
				throw new Error('authentication failed');
			}

			try {
				await ctx.userAuthService.twoFactorAuthenticate(profile, token);
			} catch (_) {
				throw new Error('authentication failed');
			}
		}

		const passwordMatched = await bcrypt.compare(ps.password, profile.password ?? '');
		if (!passwordMatched) {
			throw new ApiError(ext.errors.incorrectPassword);
		}

		if (!profile.twoFactorEnabled) {
			throw new ApiError(ext.errors.twoFactorNotEnabled);
		}

		return await ctx.webAuthnService.initiateRegistration(
			me.id,
			profile.user?.username ?? me.id,
			profile.user?.name ?? undefined,
		);
	}),
	'i/2fa/register': defineEndpoint({
		requireCredential: true,
		secure: true,
		errors: {
			incorrectPassword: err('INCORRECT_PASSWORD', 'Incorrect password.', '78d6c839-20c9-4c66-b90a-fc0542168b48'),
		},
		res: s.obj({
			url: { type: 'string' },
			secret: { type: 'string' },
			label: { type: 'string' },
			issuer: { type: 'string' },
		}),
	}, p.obj({ password: p.str(), token: p.strN() }, ['password']), async (ps, me, ctx, ext) => {
		const token = ps.token;
		const profile = await ctx.userProfilesRepository.findOneByOrFail({ userId: me.id });

		if (profile.twoFactorEnabled) {
			if (token == null) {
				throw new Error('authentication failed');
			}

			try {
				await ctx.userAuthService.twoFactorAuthenticate(profile, token);
			} catch (_) {
				throw new Error('authentication failed');
			}
		}

		const passwordMatched = await bcrypt.compare(ps.password, profile.password ?? '');
		if (!passwordMatched) {
			throw new ApiError(ext.errors.incorrectPassword);
		}

		const secret = new OTPAuth.Secret();

		await ctx.userProfilesRepository.update(me.id, {
			twoFactorTempSecret: secret.base32,
		});

		const totp = new OTPAuth.TOTP({
			secret,
			digits: 6,
			label: me.username,
			issuer: ctx.config.host,
		});
		const url = totp.toString();

		return {
			url,
			secret: secret.base32,
			label: me.username,
			issuer: ctx.config.host,
		};
	}),
	'i/2fa/remove-key': defineEndpoint({
		requireCredential: true,
		secure: true,
		errors: {
			incorrectPassword: err('INCORRECT_PASSWORD', 'Incorrect password.', '141c598d-a825-44c8-9173-cfb9d92be493'),
		},
	}, p.obj({ password: p.str(), token: p.strN(), credentialId: p.str() }, ['password', 'credentialId']), async (ps, me, ctx, ext) => {
		const token = ps.token;
		const profile = await ctx.userProfilesRepository.findOneByOrFail({ userId: me.id });

		if (profile.twoFactorEnabled) {
			if (token == null) {
				throw new Error('authentication failed');
			}

			try {
				await ctx.userAuthService.twoFactorAuthenticate(profile, token);
			} catch (_) {
				throw new Error('authentication failed');
			}
		}

		const passwordMatched = await bcrypt.compare(ps.password, profile.password ?? '');
		if (!passwordMatched) {
			throw new ApiError(ext.errors.incorrectPassword);
		}

		await ctx.userSecurityKeysRepository.delete({
			userId: me.id,
			id: ps.credentialId,
		});

		const keyCount = await ctx.userSecurityKeysRepository.count({
			where: {
				userId: me.id,
			},
			select: {
				id: true,
				name: true,
				lastUsed: true,
			},
		});

		if (keyCount === 0) {
			await ctx.userProfilesRepository.update(me.id, {
				usePasswordLessLogin: false,
			});
		}

		ctx.globalEventService.publishMainStream(me.id, 'meUpdated', await ctx.userEntityService.pack(me.id, me, {
			schema: 'MeDetailed',
			includeSecrets: true,
		}));

		return {};
	}),
	'i/2fa/unregister': defineEndpoint({
		requireCredential: true,
		secure: true,
		errors: {
			incorrectPassword: err('INCORRECT_PASSWORD', 'Incorrect password.', '7add0395-9901-4098-82f9-4f67af65f775'),
		},
	}, p.obj({ password: p.str(), token: p.strN() }, ['password']), async (ps, me, ctx, ext) => {
		const token = ps.token;
		const profile = await ctx.userProfilesRepository.findOneByOrFail({ userId: me.id });

		if (profile.twoFactorEnabled) {
			if (token == null) {
				throw new Error('authentication failed');
			}

			try {
				await ctx.userAuthService.twoFactorAuthenticate(profile, token);
			} catch (_) {
				throw new Error('authentication failed');
			}
		}

		const passwordMatched = await bcrypt.compare(ps.password, profile.password ?? '');
		if (!passwordMatched) {
			throw new ApiError(ext.errors.incorrectPassword);
		}

		await ctx.userProfilesRepository.update(me.id, {
			twoFactorSecret: null,
			twoFactorTempSecret: null,
			twoFactorBackupSecret: null,
			twoFactorEnabled: false,
			usePasswordLessLogin: false,
		});

		ctx.globalEventService.publishMainStream(me.id, 'meUpdated', await ctx.userEntityService.pack(me.id, me, {
			schema: 'MeDetailed',
			includeSecrets: true,
		}));
	}),
	'i/2fa/update-key': defineEndpoint({
		requireCredential: true,
		secure: true,
		errors: {
			noSuchKey: err('NO_SUCH_KEY', 'No such key.', 'f9c5467f-d492-4d3c-9a8g-a70dacc86512'),
			accessDenied: err('ACCESS_DENIED', 'You do not have edit privilege of this key.', '1fb7cb09-d46a-4fff-b8df-057708cce513'),
		},
	}, p.obj({ name: p.str({ minLength: 1, maxLength: 30 }), credentialId: p.str() }, ['name', 'credentialId']), async (ps, me, ctx, ext) => {
		const key = await ctx.userSecurityKeysRepository.findOneBy({
			id: ps.credentialId,
		});

		if (key == null) {
			throw new ApiError(ext.errors.noSuchKey);
		}

		if (key.userId !== me.id) {
			throw new ApiError(ext.errors.accessDenied);
		}

		await ctx.userSecurityKeysRepository.update(key.id, {
			name: ps.name,
		});

		ctx.globalEventService.publishMainStream(me.id, 'meUpdated', await ctx.userEntityService.pack(me.id, me, {
			schema: 'MeDetailed',
			includeSecrets: true,
		}));

		return {};
	}),
	'i/change-password': defineEndpoint({ requireCredential: true, secure: true }, p.obj({ currentPassword: p.str(), newPassword: p.str({ minLength: 1 }), token: p.strN() }, ['currentPassword', 'newPassword']), async (ps, me, ctx) => {
		const token = ps.token;
		const profile = await ctx.userProfilesRepository.findOneByOrFail({ userId: me.id });

		if (profile.twoFactorEnabled) {
			if (token == null) {
				throw new Error('authentication failed');
			}

			try {
				await ctx.userAuthService.twoFactorAuthenticate(profile, token);
			} catch (_) {
				throw new Error('authentication failed');
			}
		}

		const passwordMatched = await bcrypt.compare(ps.currentPassword, profile.password!);

		if (!passwordMatched) {
			throw new Error('incorrect password');
		}

		const salt = await bcrypt.genSalt(8);
		const hash = await bcrypt.hash(ps.newPassword, salt);

		await ctx.userProfilesRepository.update(me.id, {
			password: hash,
		});
	}),
	'i/delete-account': defineEndpoint({ requireCredential: true, secure: true }, p.obj({ password: p.str(), token: p.strN() }, ['password']), async (ps, me, ctx) => {
		const token = ps.token;
		const profile = await ctx.userProfilesRepository.findOneByOrFail({ userId: me.id });

		if (profile.twoFactorEnabled) {
			if (token == null) {
				throw new Error('authentication failed');
			}

			try {
				await ctx.userAuthService.twoFactorAuthenticate(profile, token);
			} catch (_) {
				throw new Error('authentication failed');
			}
		}

		const userDetailed = await ctx.usersRepository.findOneByOrFail({ id: me.id });
		if (userDetailed.isDeleted) {
			return;
		}

		const passwordMatched = await bcrypt.compare(ps.password, profile.password!);
		if (!passwordMatched) {
			throw new Error('incorrect password');
		}

		await ctx.deleteAccountService.deleteAccount(me);
	}),
	'i/regenerate-token': defineEndpoint({ requireCredential: true, secure: true }, p.obj({ password: p.str() }, ['password']), async (ps, me, ctx) => {
		const profile = await ctx.userProfilesRepository.findOneByOrFail({ userId: me.id });

		const same = await bcrypt.compare(ps.password, profile.password!);

		if (!same) {
			throw new Error('incorrect password');
		}

		const newToken = generateNativeUserToken();
		const oldToken = await ctx.usersRepository.manager.transaction(async em => {
			const usersRepo = em.getRepository(MiUser);
			const freshUser = await usersRepo.findOne({
				where: { id: me.id },
				lock: { mode: 'pessimistic_write' },
			});
			if (freshUser == null || freshUser.token == null) {
				throw new Error('user not found');
			}
			await usersRepo.update(me.id, {
				token: newToken,
			});
			return freshUser.token;
		});

		ctx.cacheService.invalidateUserToken(me.id, oldToken, newToken);
		ctx.globalEventService.publishMainStream(me.id, 'myTokenRegenerated');
		await ctx.globalEventService.publishInternalEvent('userTokenRegenerated', { id: me.id, oldToken, newToken });
	}),
	'i/revoke-token': defineEndpoint({
		description: 'Revoke an access token of the authenticated user. Requires credential. When called with an access token (third-party app), only the token currently in use can be revoked.',
		allowWhenSuspended: true,
		errors: {
			credentialRequired: {
				message: 'Credential required.',
				code: 'CREDENTIAL_REQUIRED',
				id: '6f1f0d3a-3d5b-4b1f-9c3e-2a6d1e5b8c47',
				httpStatusCode: 401,
			},
			permissionDenied: {
				message: 'Permission denied.',
				code: 'PERMISSION_DENIED',
				id: 'fc20d118-5705-4462-b6c5-2b5b43092cf3',
				httpStatusCode: 403,
			},
		},
	}, { anyOf: [p.obj({ tokenId: p.id() }, ['tokenId']), p.obj({ token: p.strN() }, ['token'])] }, async (ps, me, ctx, ext) => {
		if (me == null) {
			throw new ApiError(ext.errors.credentialRequired);
		}

		let target: MiAccessToken | null = null;
		if ('tokenId' in ps) {
			target = await ctx.accessTokensRepository.findOneBy({ id: ps.tokenId, userId: me.id });
		} else {
			if (ps.token == null || ps.token === '') return;
			target = await ctx.accessTokensRepository.findOneBy({ token: ps.token, userId: me.id });
		}

		if (target == null) return;

		if (ext.token != null && ext.token.id !== target.id) {
			throw new ApiError(ext.errors.permissionDenied);
		}

		await ctx.accessTokensRepository.delete({ id: target.id });
		await ctx.globalEventService.publishInternalEvent('accessTokenRevoked', { id: target.id, userId: target.userId });
	}),
	'i/signin-history': defineEndpoint({ requireCredential: true, secure: true, res: s.arr(s.ref('Signin')) }, p.paged({}, []), async (ps, me, ctx) => {
		const query = ctx.queryService.makePaginationQuery(ctx.signinsRepository.createQueryBuilder('signin'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
			.andWhere('signin.userId = :meId', { meId: me.id });

		const history = await query.limit(ps.limit).getMany();

		return await Promise.all(history.map(record => ctx.signinEntityService.pack(record)));
	}),
};
