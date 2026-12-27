/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import {
	getFirstSignupMissingReason,
	getPasswordRetypeState,
	resolveSignupErrorText,
	type SignupValidationInput,
} from '@/utility/signup-helpers.js';

function createValidInput(overrides: Partial<SignupValidationInput> = {}): SignupValidationInput {
	return {
		disableRegistration: false,
		invitationCode: '',
		usernameState: 'ok',
		showEmailInput: false,
		emailRequiredForSignup: false,
		email: '',
		password: 'password123',
		retypedPassword: 'password123',
		approvalRequiredForSignup: false,
		reason: '',
		enableHcaptcha: false,
		hCaptchaResponse: null,
		enableMcaptcha: false,
		mCaptchaResponse: null,
		enableRecaptcha: false,
		reCaptchaResponse: null,
		enableTurnstile: false,
		turnstileResponse: null,
		enableTestcaptcha: false,
		testcaptchaResponse: null,
		...overrides,
	};
}

describe('signup-helpers', () => {
	test('recomputes password retype state when primary password changes', () => {
		expect(getPasswordRetypeState('secret1', '')).toBeNull();
		expect(getPasswordRetypeState('secret1', 'secret1')).toBe('match');
		expect(getPasswordRetypeState('secret2', 'secret1')).toBe('not-match');
	});

	test('treats empty optional email in approval mode as valid and rejects invalid format or missing required email', () => {
		expect(getFirstSignupMissingReason(createValidInput({
			showEmailInput: true,
			emailRequiredForSignup: false,
			email: '   ',
		}))).toBeNull();

		expect(getFirstSignupMissingReason(createValidInput({
			showEmailInput: true,
			emailRequiredForSignup: true,
			email: '   ',
		}))).toBe('email');

		expect(getFirstSignupMissingReason(createValidInput({
			showEmailInput: true,
			emailRequiredForSignup: false,
			email: 'invalid-email',
		}))).toBe('email');

		expect(getFirstSignupMissingReason(createValidInput({
			showEmailInput: true,
			emailRequiredForSignup: false,
			email: 'alice@example.com',
		}))).toBeNull();
	});

	test('requires trimmed invitation code and reason within 1000 chars', () => {
		expect(getFirstSignupMissingReason(createValidInput({
			disableRegistration: true,
			invitationCode: '   ',
		}))).toBe('invitationCode');

		expect(getFirstSignupMissingReason(createValidInput({
			approvalRequiredForSignup: true,
			reason: 'a'.repeat(1001),
		}))).toBe('reasonTooLong');
	});

	test('maps structured signup error codes to localized messages', () => {
		const errors = {
			captchaFailed: 'captcha failed',
			invitationCodeInvalid: 'code invalid',
			invitationCodeUsed: 'code used',
			invitationCodeExpired: 'code expired',
			invitationCodeLocked: 'code locked',
			usernameUnavailable: 'username unavailable',
			emailUnavailable: 'email unavailable',
			emailSendFailed: 'email send failed',
			reasonTooLong: 'reason too long',
			linkExpired: 'link expired',
			linkInvalid: 'link invalid',
		};

		expect(resolveSignupErrorText('INVITATION_CODE_LOCKED', errors, 'fallback')).toBe('code locked');
		expect(resolveSignupErrorText('DENIED_USERNAME', errors, 'fallback')).toBe('username unavailable');
		expect(resolveSignupErrorText('EMAIL_SEND_FAILED', errors, 'fallback')).toBe('email send failed');
		expect(resolveSignupErrorText('EXPIRED', errors, 'fallback')).toBe('link expired');
		expect(resolveSignupErrorText(undefined, errors, 'fallback')).toBe('fallback');
	});
});
