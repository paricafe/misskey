/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { IsNull, LessThanOrEqual } from 'typeorm';
import { DI } from '@/di-symbols.js';
import type { RegistrationTicketsRepository, UsedUsernamesRepository, UserPendingsRepository, UserProfilesRepository, UsersRepository, MiRegistrationTicket, MiMeta } from '@/models/_.js';
import type { Config } from '@/config.js';
import { CaptchaService } from '@/core/CaptchaService.js';
import { IdService } from '@/core/IdService.js';
import { SignupService } from '@/core/SignupService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { EmailService } from '@/core/EmailService.js';
import { MiLocalUser } from '@/models/User.js';
import { bindThis } from '@/decorators.js';
import { L_CHARS, secureRndstr } from '@/misc/secure-rndstr.js';
import { RoleService } from '@/core/RoleService.js';
import { UtilityService } from '@/core/UtilityService.js';
import { SigninService } from './SigninService.js';
import type { FindOptionsWhere } from 'typeorm';
import type { FastifyRequest, FastifyReply } from 'fastify';

const invitationCodeMailTimeoutMs = 1000 * 60 * 30;

export type SignupErrorCode =
	| 'CAPTCHA_FAILED'
	| 'INVALID_USERNAME'
	| 'INVALID_PASSWORD'
	| 'DUPLICATED_USERNAME'
	| 'USED_USERNAME'
	| 'DENIED_USERNAME'
	| 'EMAIL_REQUIRED'
	| 'INVALID_EMAIL'
	| 'EMAIL_SEND_FAILED'
	| 'REASON_REQUIRED'
	| 'REASON_TOO_LONG'
	| 'INVITATION_CODE_REQUIRED'
	| 'INVITATION_CODE_INVALID'
	| 'INVITATION_CODE_USED'
	| 'INVITATION_CODE_EXPIRED'
	| 'INVITATION_CODE_LOCKED'
	| 'INVALID_CODE'
	| 'EXPIRED'
	| 'SIGNUP_FAILED';

function replySignupError(reply: FastifyReply, status: number, code: SignupErrorCode, message?: string) {
	reply.code(status);
	return { error: { code, message: message ?? code } };
}

function mapSignupServiceError(err: unknown): SignupErrorCode {
	const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
	if (raw === 'INVALID_USERNAME') return 'INVALID_USERNAME';
	if (raw === 'INVALID_PASSWORD') return 'INVALID_PASSWORD';
	if (raw === 'DUPLICATED_USERNAME' || raw.includes('already used')) return 'DUPLICATED_USERNAME';
	if (raw === 'USED_USERNAME') return 'USED_USERNAME';
	return 'SIGNUP_FAILED';
}

function escapeHtml(value: string): string {
	return value
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;')
		.replaceAll('\'', '&#39;');
}

@Injectable()
export class SignupApiService {
	constructor(
		@Inject(DI.config)
		private config: Config,

		@Inject(DI.meta)
		private meta: MiMeta,

		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		@Inject(DI.userProfilesRepository)
		private userProfilesRepository: UserProfilesRepository,

		@Inject(DI.userPendingsRepository)
		private userPendingsRepository: UserPendingsRepository,

		@Inject(DI.usedUsernamesRepository)
		private usedUsernamesRepository: UsedUsernamesRepository,

		@Inject(DI.registrationTicketsRepository)
		private registrationTicketsRepository: RegistrationTicketsRepository,

		private userEntityService: UserEntityService,
		private idService: IdService,
		private captchaService: CaptchaService,
		private signupService: SignupService,
		private signinService: SigninService,
		private emailService: EmailService,
		private roleService: RoleService,
		private utilityService: UtilityService,
	) {
	}

	@bindThis
	public async signup(
		request: FastifyRequest<{
			Body: {
				username: string;
				password: string;
				host?: string;
				invitationCode?: string;
				emailAddress?: string;
				reason?: string;
				'hcaptcha-response'?: string;
				'g-recaptcha-response'?: string;
				'turnstile-response'?: string;
				'm-captcha-response'?: string;
				'testcaptcha-response'?: string;
			}
		}>,
		reply: FastifyReply,
	) {
		const body = request.body;

		if (process.env.NODE_ENV !== 'test') {
			try {
				if (this.meta.enableHcaptcha && this.meta.hcaptchaSecretKey) {
					await this.captchaService.verifyHcaptcha(this.meta.hcaptchaSecretKey, body['hcaptcha-response']);
				}

				if (this.meta.enableMcaptcha && this.meta.mcaptchaSecretKey && this.meta.mcaptchaSitekey && this.meta.mcaptchaInstanceUrl) {
					await this.captchaService.verifyMcaptcha(this.meta.mcaptchaSecretKey, this.meta.mcaptchaSitekey, this.meta.mcaptchaInstanceUrl, body['m-captcha-response']);
				}

				if (this.meta.enableRecaptcha && this.meta.recaptchaSecretKey) {
					await this.captchaService.verifyRecaptcha(this.meta.recaptchaSecretKey, body['g-recaptcha-response']);
				}

				if (this.meta.enableTurnstile && this.meta.turnstileSecretKey) {
					await this.captchaService.verifyTurnstile(this.meta.turnstileSecretKey, body['turnstile-response']);
				}

				if (this.meta.enableTestcaptcha) {
					await this.captchaService.verifyTestcaptcha(body['testcaptcha-response']);
				}
			} catch {
				return replySignupError(reply, 400, 'CAPTCHA_FAILED');
			}
		}

		const username = body['username'];
		const password = body['password'];
		const host: string | null = process.env.NODE_ENV === 'test' ? (body['host'] ?? null) : null;
		const invitationCode = typeof body['invitationCode'] === 'string'
			? body['invitationCode'].trim()
			: undefined;
		const reason = body['reason'];
		const rawEmailAddress = body['emailAddress'];
		const emailAddress = typeof rawEmailAddress === 'string' && rawEmailAddress.trim() !== ''
			? rawEmailAddress.trim()
			: undefined;

		if (this.meta.emailRequiredForSignup) {
			if (emailAddress == null || typeof emailAddress !== 'string') {
				return replySignupError(reply, 400, 'EMAIL_REQUIRED');
			}

			const res = await this.emailService.validateEmailForAccount(emailAddress);
			if (!res.available) {
				return replySignupError(reply, 400, 'INVALID_EMAIL', res.reason ?? 'INVALID_EMAIL');
			}
		}

		if (reason != null && (typeof reason !== 'string' || reason.length > 1000)) {
			return replySignupError(reply, 400, 'REASON_TOO_LONG');
		}

		if (this.meta.approvalRequiredForSignup && (reason == null || reason.trim() === '')) {
			return replySignupError(reply, 400, 'REASON_REQUIRED');
		}

		let ticket: MiRegistrationTicket | null = null;

		if (process.env.NODE_ENV !== 'test' && this.meta.disableRegistration) {
			if (invitationCode == null || invitationCode === '') {
				return replySignupError(reply, 400, 'INVITATION_CODE_REQUIRED');
			}

			ticket = await this.registrationTicketsRepository.findOneBy({
				code: invitationCode,
			});

			if (ticket == null) {
				return replySignupError(reply, 400, 'INVITATION_CODE_INVALID');
			}

			if (ticket.usedById != null) {
				return replySignupError(reply, 400, 'INVITATION_CODE_USED');
			}

			if (ticket.expiresAt && ticket.expiresAt < new Date()) {
				return replySignupError(reply, 400, 'INVITATION_CODE_EXPIRED');
			}

			if (this.meta.emailRequiredForSignup) {
				if (ticket.usedBy) {
					return replySignupError(reply, 400, 'INVITATION_CODE_USED');
				}

				if (ticket.usedAt && ticket.usedAt.getTime() + invitationCodeMailTimeoutMs > Date.now()) {
					return replySignupError(reply, 400, 'INVITATION_CODE_LOCKED');
				}
			} else if (ticket.usedAt) {
				return replySignupError(reply, 400, 'INVITATION_CODE_USED');
			}
		}

		const serverName = this.meta.name ?? this.config.host;

		if (this.meta.emailRequiredForSignup) {
			if (typeof username !== 'string' || !this.userEntityService.validateLocalUsername(username)) {
				return replySignupError(reply, 400, 'INVALID_USERNAME');
			}

			if (typeof password !== 'string' || !this.userEntityService.validatePassword(password)) {
				return replySignupError(reply, 400, 'INVALID_PASSWORD');
			}

			if (await this.usersRepository.exists({ where: { usernameLower: username.toLowerCase(), host: IsNull() } })) {
				return replySignupError(reply, 400, 'DUPLICATED_USERNAME');
			}

			if (await this.usedUsernamesRepository.exists({ where: { username: username.toLowerCase() } })) {
				return replySignupError(reply, 400, 'USED_USERNAME');
			}

			const isPreserved = this.meta.preservedUsernames.map(x => x.toLowerCase()).includes(username.toLowerCase());
			if (isPreserved) {
				return replySignupError(reply, 400, 'DENIED_USERNAME');
			}

			const hasProhibitedWords = this.utilityService.isKeyWordIncluded(
				username.toLowerCase(),
				this.meta.prohibitedWordsForNameOfUser,
			);
			if (hasProhibitedWords) {
				return replySignupError(reply, 400, 'DENIED_USERNAME');
			}

			const code = secureRndstr(16, { chars: L_CHARS });

			const salt = await bcrypt.genSalt(8);
			const hash = await bcrypt.hash(password, salt);

			if (ticket && !await this.claimRegistrationTicket(ticket)) {
				return replySignupError(reply, 400, 'INVITATION_CODE_LOCKED');
			}

			let pendingUserId: string | null = null;
			try {
				const pendingUser = await this.userPendingsRepository.insertOne({
					id: this.idService.gen(),
					code,
					email: emailAddress!,
					username: username,
					password: hash,
					reason: reason,
				});
				pendingUserId = pendingUser.id;

				const link = `${this.config.url}/signup-complete/${code}`;

				try {
					await this.emailService.sendEmail(
						emailAddress!,
						`[${serverName}] Confirm your registration`,
						`<p>To complete your registration on ${escapeHtml(serverName)}, please click this link within 30 minutes:</p><p><a href="${link}">${link}</a></p>`,
						`To complete your registration on ${serverName}, please click this link within 30 minutes: ${link}`,
						{ showEmailSettingFooter: false },
					);
				} catch {
					await this.userPendingsRepository.delete({ id: pendingUser.id }).catch(() => {});
					if (ticket) await this.releaseRegistrationTicket(ticket);
					return replySignupError(reply, 500, 'EMAIL_SEND_FAILED');
				}

				if (ticket) {
					await this.registrationTicketsRepository.update(ticket.id, {
						pendingUserId: pendingUser.id,
					});
				}
			} catch (err) {
				if (pendingUserId) {
					await this.userPendingsRepository.delete({ id: pendingUserId }).catch(() => {});
				}
				if (ticket) await this.releaseRegistrationTicket(ticket);
				throw err;
			}

			reply.code(204);
			return;
		} else if (this.meta.approvalRequiredForSignup) {
			if (rawEmailAddress != null && typeof rawEmailAddress !== 'string') {
				return replySignupError(reply, 400, 'INVALID_EMAIL');
			}
			if (emailAddress != null) {
				const res = await this.emailService.validateEmailForAccount(emailAddress);
				if (!res.available) {
					return replySignupError(reply, 400, 'INVALID_EMAIL', res.reason ?? 'INVALID_EMAIL');
				}
			}

			if (ticket && !await this.claimRegistrationTicket(ticket)) {
				return replySignupError(reply, 400, 'INVITATION_CODE_USED');
			}

			try {
				const { account } = await this.signupService.signup({
					username, password, host, reason,
				});

				if (emailAddress && this.meta.enableEmail) {
					await this.userProfilesRepository.update({ userId: account.id }, {
						email: emailAddress,
						emailVerified: false,
						emailVerifyCode: null,
					});
				}

				if (ticket) {
					await this.registrationTicketsRepository.update(ticket.id, {
						usedBy: account,
						usedById: account.id,
					});
				}

				if (emailAddress) {
					void Promise.resolve(this.emailService.sendEmail(
						emailAddress,
						`[${serverName}] Approval pending`,
						`Your registration on ${escapeHtml(serverName)} has been received and is pending approval. You will be notified when an administrator reviews it.`,
						`Your registration on ${serverName} has been received and is pending approval. You will be notified when an administrator reviews it.`,
						{ showEmailSettingFooter: false },
					)).catch(() => {});
				}

				const moderators = await this.roleService.getModerators({
					includeAdmins: true,
					includeRoot: true,
					excludeExpire: true,
				});

				const escapedUsername = escapeHtml(account.username);
				const escapedReason = escapeHtml(reason ?? '');
				for (const moderator of moderators) {
					const profile = await this.userProfilesRepository.findOneBy({ userId: moderator.id });

					if (profile?.email) {
						void Promise.resolve(this.emailService.sendEmail(profile.email, 'New user awaiting approval',
							`A new user called ${escapedUsername} is awaiting approval with the following reason: "${escapedReason}"`,
							`A new user called ${account.username} is awaiting approval with the following reason: "${reason}"`)).catch(() => {});
					}
				}

				reply.code(204);
				return;
			} catch (err) {
				if (ticket) await this.releaseRegistrationTicket(ticket);
				return replySignupError(reply, 400, mapSignupServiceError(err));
			}
		} else {
			if (ticket && !await this.claimRegistrationTicket(ticket)) {
				return replySignupError(reply, 400, 'INVITATION_CODE_USED');
			}

			try {
				const { account, secret } = await this.signupService.signup({
					username, password, host,
				});

				if (ticket) {
					await this.registrationTicketsRepository.update(ticket.id, {
						usedBy: account,
						usedById: account.id,
					});
				}

				const res = await this.userEntityService.pack(account, account, {
					schema: 'MeDetailed',
					includeSecrets: true,
				});

				return {
					...res,
					token: secret,
				};
			} catch (err) {
				if (ticket) await this.releaseRegistrationTicket(ticket);
				return replySignupError(reply, 400, mapSignupServiceError(err));
			}
		}
	}

	@bindThis
	private async claimRegistrationTicket(ticket: MiRegistrationTicket): Promise<boolean> {
		const where: FindOptionsWhere<MiRegistrationTicket>[] = [
			{ id: ticket.id, usedById: IsNull(), usedAt: IsNull() },
		];

		if (this.meta.emailRequiredForSignup) {
			where.push({
				id: ticket.id,
				usedById: IsNull(),
				usedAt: LessThanOrEqual(new Date(Date.now() - invitationCodeMailTimeoutMs)),
				pendingUserId: IsNull(),
			});
		}

		const result = await this.registrationTicketsRepository.update(where, {
			usedAt: new Date(),
		});

		if ((result.affected ?? 0) > 0) return true;

		if (this.meta.emailRequiredForSignup) {
			const stale = await this.registrationTicketsRepository.findOneBy({
				id: ticket.id,
				usedById: IsNull(),
			});
			if (stale?.pendingUserId != null) {
				const pending = await this.userPendingsRepository.findOneBy({ id: stale.pendingUserId });
				const pendingExpired = pending == null
					|| this.idService.parse(pending.id).date.getTime() + invitationCodeMailTimeoutMs < Date.now();
				if (pendingExpired) {
					const detached = await this.registrationTicketsRepository.update({
						id: stale.id,
						pendingUserId: stale.pendingUserId,
						usedById: IsNull(),
					}, { pendingUserId: null });
					if ((detached.affected ?? 0) === 0) return false;
					if (pending != null) await this.userPendingsRepository.delete({ id: pending.id });
					return this.claimRegistrationTicket(ticket);
				}
			}
		}

		return false;
	}

	@bindThis
	private async releaseRegistrationTicket(ticket: MiRegistrationTicket): Promise<void> {
		await this.registrationTicketsRepository.update({
			id: ticket.id,
			usedById: IsNull(),
		}, {
			usedAt: null,
			pendingUserId: null,
		});
	}

	@bindThis
	public async signupPending(request: FastifyRequest<{ Body: { code: string; } }>, reply: FastifyReply) {
		const body = request.body;

		const code = body['code'];

		if (typeof code !== 'string' || code.trim() === '') {
			return replySignupError(reply, 400, 'INVALID_CODE');
		}

		try {
			const pendingUser = await this.userPendingsRepository.findOneBy({ code });
			if (pendingUser == null) {
				return replySignupError(reply, 400, 'INVALID_CODE');
			}

			if (this.idService.parse(pendingUser.id).date.getTime() + invitationCodeMailTimeoutMs < Date.now()) {
				await this.userPendingsRepository.delete({ id: pendingUser.id }).catch(() => {});
				return replySignupError(reply, 400, 'EXPIRED');
			}

			const { account } = await this.signupService.signup({
				username: pendingUser.username,
				passwordHash: pendingUser.password,
				reason: pendingUser.reason,
			});

			await this.userPendingsRepository.delete({
				id: pendingUser.id,
			});

			const profile = await this.userProfilesRepository.findOneByOrFail({ userId: account.id });

			await this.userProfilesRepository.update({ userId: profile.userId }, {
				email: pendingUser.email,
				emailVerified: true,
				emailVerifyCode: null,
			});

			const ticket = await this.registrationTicketsRepository.findOneBy({ pendingUserId: pendingUser.id });
			if (ticket) {
				await this.registrationTicketsRepository.update(ticket.id, {
					usedBy: account,
					usedById: account.id,
					pendingUserId: null,
				});
			}

			if (this.meta.approvalRequiredForSignup) {
				const serverName = this.meta.name ?? this.config.host;
				if (pendingUser.email) {
					void Promise.resolve(this.emailService.sendEmail(
						pendingUser.email,
						`[${serverName}] Approval pending`,
						`Your registration on ${escapeHtml(serverName)} has been received and is pending approval. You will be notified when an administrator reviews it.`,
						`Your registration on ${serverName} has been received and is pending approval. You will be notified when an administrator reviews it.`,
						{ showEmailSettingFooter: false },
					)).catch(() => {});
				}

				const moderators = await this.roleService.getModerators({
					includeAdmins: true,
					includeRoot: true,
					excludeExpire: true,
				});

				const escapedUsername = escapeHtml(pendingUser.username);
				const escapedReason = escapeHtml(pendingUser.reason ?? '');
				for (const moderator of moderators) {
					const profile = await this.userProfilesRepository.findOneBy({ userId: moderator.id });

					if (profile?.email) {
						void Promise.resolve(this.emailService.sendEmail(profile.email, 'New user awaiting approval',
							`A new user called ${escapedUsername} is awaiting approval with the following reason: "${escapedReason}"`,
							`A new user called ${pendingUser.username} is awaiting approval with the following reason: "${pendingUser.reason}"`)).catch(() => {});
					}
				}

				return { pendingApproval: true };
			}

			return this.signinService.signin(request, reply, account as MiLocalUser, { skipLoginAlert: true });
		} catch (err) {
			return replySignupError(reply, 400, mapSignupServiceError(err));
		}
	}
}
