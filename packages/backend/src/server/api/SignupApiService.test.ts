/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { MiMeta, MiRegistrationTicket, MiUserPending } from '@/models/_.js';
import { SignupApiService } from './SignupApiService.js';

function createReply() {
	const reply = {
		statusCode: 200,
		code: vi.fn((status: number) => {
			reply.statusCode = status;
			return reply;
		}),
	};
	return reply as unknown as FastifyReply & { statusCode: number; code: ReturnType<typeof vi.fn> };
}

function createService(overrides: {
	meta?: Partial<MiMeta>;
	ticket?: MiRegistrationTicket | null;
	ticketClaimAffected?: number;
	pendingUser?: MiUserPending | null;
	pendingInsertId?: string;
	sendEmailError?: Error | null;
	validateEmailResult?: { available: boolean; reason: null | 'used' | 'format' };
	signupServiceResult?: { account: { id: string; username: string }; secret?: string };
	signupServiceError?: Error | null;
	pendingAgeMs?: number;
} = {}) {
	const meta: Partial<MiMeta> = {
		name: 'Pari Cafe',
		enableEmail: true,
		emailRequiredForSignup: false,
		approvalRequiredForSignup: false,
		disableRegistration: false,
		preservedUsernames: ['admin'],
		prohibitedWordsForNameOfUser: ['badword'],
		...overrides.meta,
	};

	const usersRepository = {
		exists: vi.fn().mockResolvedValue(false),
	};
	const userProfilesRepository = {
		findOneBy: vi.fn().mockResolvedValue(null),
		findOneByOrFail: vi.fn().mockResolvedValue({ userId: 'user-1' }),
		update: vi.fn().mockResolvedValue({ affected: 1 }),
	};
	const userPendingsRepository = {
		insertOne: vi.fn().mockResolvedValue({ id: overrides.pendingInsertId ?? 'pending-1' }),
		findOneBy: vi.fn().mockResolvedValue(overrides.pendingUser ?? null),
		delete: vi.fn().mockResolvedValue({ affected: 1 }),
	};
	const usedUsernamesRepository = {
		exists: vi.fn().mockResolvedValue(false),
	};
	const registrationTicketsRepository = {
		findOneBy: vi.fn().mockResolvedValue(overrides.ticket ?? null),
		update: vi.fn().mockResolvedValue({ affected: overrides.ticketClaimAffected ?? 1 }),
	};
	const userEntityService = {
		validateLocalUsername: vi.fn((u: string) => /^\w{1,20}$/.test(u)),
		validatePassword: vi.fn((p: string) => p.length >= 1),
		pack: vi.fn().mockResolvedValue({ id: 'user-1', username: 'alice' }),
	};
	const idService = {
		gen: vi.fn().mockReturnValue(overrides.pendingInsertId ?? 'pending-1'),
		parse: vi.fn().mockReturnValue({
			date: new Date(Date.now() - (overrides.pendingAgeMs ?? 0)),
		}),
	};
	const captchaService = {
		verifyHcaptcha: vi.fn(),
		verifyMcaptcha: vi.fn(),
		verifyRecaptcha: vi.fn(),
		verifyTurnstile: vi.fn(),
		verifyTestcaptcha: vi.fn(),
	};
	const signupService = {
		signup: overrides.signupServiceError
			? vi.fn().mockRejectedValue(overrides.signupServiceError)
			: vi.fn().mockResolvedValue(overrides.signupServiceResult ?? {
				account: { id: 'user-1', username: 'alice' },
				secret: 'token-1',
			}),
	};
	const signinService = {
		signin: vi.fn().mockReturnValue({ finished: true, id: 'user-1', i: 'token-1' }),
	};
	const emailService = {
		validateEmailForAccount: vi.fn().mockResolvedValue(overrides.validateEmailResult ?? { available: true, reason: null }),
		sendEmail: overrides.sendEmailError
			? vi.fn().mockRejectedValue(overrides.sendEmailError)
			: vi.fn().mockResolvedValue(undefined),
	};
	const roleService = {
		getModerators: vi.fn().mockResolvedValue([]),
	};
	const utilityService = {
		isKeyWordIncluded: vi.fn((target: string, words: string[]) =>
			words.some(w => target.includes(w.toLowerCase())),
		),
	};

	const service = new SignupApiService(
		{ url: 'https://example.com', host: 'example.com' } as never,
		meta as MiMeta,
		usersRepository as never,
		userProfilesRepository as never,
		userPendingsRepository as never,
		usedUsernamesRepository as never,
		registrationTicketsRepository as never,
		userEntityService as never,
		idService as never,
		captchaService as never,
		signupService as never,
		signinService as never,
		emailService as never,
		roleService as never,
		utilityService as never,
	);

	return {
		service,
		userProfilesRepository,
		userPendingsRepository,
		registrationTicketsRepository,
		signupService,
		signinService,
		emailService,
	};
}

describe('SignupApiService', () => {
	test('rejects prohibited usernames before sending verification email', async () => {
		const { service, emailService, userPendingsRepository } = createService({
			meta: { emailRequiredForSignup: true },
		});
		const reply = createReply();

		const res = await service.signup({
			body: {
				username: 'my_badword_name',
				password: 'password123',
				emailAddress: 'alice@example.com',
			},
		} as FastifyRequest<any>, reply);

		expect(reply.statusCode).toBe(400);
		expect(res).toEqual({ error: { code: 'DENIED_USERNAME', message: 'DENIED_USERNAME' } });
		expect(userPendingsRepository.insertOne).not.toHaveBeenCalled();
		expect(emailService.sendEmail).not.toHaveBeenCalled();
	});

	test('rolls back pending user and releases ticket when verification email fails', async () => {
		const prevEnv = process.env.NODE_ENV;
		process.env.NODE_ENV = 'production';
		try {
			const ticket = {
				id: 'ticket-1',
				code: 'INVITE123',
				usedById: null,
				usedAt: null,
				expiresAt: null,
			} as unknown as MiRegistrationTicket;

			const { service, userPendingsRepository, registrationTicketsRepository } = createService({
				meta: { emailRequiredForSignup: true, disableRegistration: true },
				ticket,
				sendEmailError: new Error('SMTP down'),
			});
			const reply = createReply();

			const res = await service.signup({
				body: {
					username: 'alice',
					password: 'password123',
					emailAddress: 'alice@example.com',
					invitationCode: '  INVITE123  ',
				},
			} as FastifyRequest<any>, reply);

			expect(registrationTicketsRepository.findOneBy).toHaveBeenCalledWith({ code: 'INVITE123' });
			expect(reply.statusCode).toBe(500);
			expect(res).toEqual({ error: { code: 'EMAIL_SEND_FAILED', message: 'EMAIL_SEND_FAILED' } });
			expect(userPendingsRepository.delete).toHaveBeenCalledWith({ id: 'pending-1' });
			expect(registrationTicketsRepository.update).toHaveBeenLastCalledWith(
				{ id: 'ticket-1', usedById: expect.anything() },
				{ usedAt: null, pendingUserId: null },
			);
		} finally {
			process.env.NODE_ENV = prevEnv;
		}
	});

	test('returns structured invitation code error codes', async () => {
		const prevEnv = process.env.NODE_ENV;
		process.env.NODE_ENV = 'production';
		try {
			const { service } = createService({
				meta: { disableRegistration: true },
				ticket: null,
			});
			const reply = createReply();

			const res = await service.signup({
				body: {
					username: 'alice',
					password: 'password123',
					invitationCode: 'WRONG',
				},
			} as FastifyRequest<any>, reply);

			expect(reply.statusCode).toBe(400);
			expect(res).toEqual({ error: { code: 'INVITATION_CODE_INVALID', message: 'INVITATION_CODE_INVALID' } });
		} finally {
			process.env.NODE_ENV = prevEnv;
		}
	});

	test('persists optional unverified email when approvalRequiredForSignup is enabled', async () => {
		const { service, userProfilesRepository, emailService } = createService({
			meta: { approvalRequiredForSignup: true, emailRequiredForSignup: false, enableEmail: true },
		});
		const reply = createReply();

		await service.signup({
			body: {
				username: 'alice',
				password: 'password123',
				reason: 'Want to join',
				emailAddress: 'alice@example.com',
			},
		} as FastifyRequest<any>, reply);

		expect(reply.statusCode).toBe(204);
		expect(userProfilesRepository.update).toHaveBeenCalledWith(
			{ userId: 'user-1' },
			{ email: 'alice@example.com', emailVerified: false, emailVerifyCode: null },
		);
		expect(emailService.sendEmail).toHaveBeenCalledWith(
			'alice@example.com',
			'[Pari Cafe] Approval pending',
			expect.any(String),
			expect.any(String),
			{ showEmailSettingFooter: false },
		);
	});

	test('signupPending returns EXPIRED and deletes stale pendingUser', async () => {
		const pendingUser = {
			id: 'pending-expired',
			code: 'expired-code',
			email: 'alice@example.com',
			username: 'alice',
			password: 'hash',
			reason: null,
		} as unknown as MiUserPending;

		const { service, userPendingsRepository } = createService({
			pendingUser,
			pendingAgeMs: 1000 * 60 * 31,
		});
		const reply = createReply();

		const res = await service.signupPending({
			body: { code: 'expired-code' },
		} as FastifyRequest<any>, reply);

		expect(reply.statusCode).toBe(400);
		expect(res).toEqual({ error: { code: 'EXPIRED', message: 'EXPIRED' } });
		expect(userPendingsRepository.delete).toHaveBeenCalledWith({ id: 'pending-expired' });
	});

	test('signupPending signs in with skipLoginAlert on success', async () => {
		const pendingUser = {
			id: 'pending-1',
			code: 'valid-code',
			email: 'alice@example.com',
			username: 'alice',
			password: 'hash',
			reason: null,
		} as unknown as MiUserPending;

		const { service, signinService } = createService({
			pendingUser,
			pendingAgeMs: 1000,
		});
		const reply = createReply();

		await service.signupPending({
			body: { code: 'valid-code' },
		} as FastifyRequest<any>, reply);

		expect(signinService.signin).toHaveBeenCalledWith(
			expect.anything(),
			reply,
			expect.objectContaining({ id: 'user-1' }),
			{ skipLoginAlert: true },
		);
	});
});
