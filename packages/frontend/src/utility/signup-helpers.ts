/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type SignupValidationInput = {
	disableRegistration: boolean;
	invitationCode: string;
	usernameState: string | null;
	showEmailInput: boolean;
	emailRequiredForSignup: boolean;
	email: string;
	password: string;
	retypedPassword: string;
	approvalRequiredForSignup: boolean;
	reason: string;
	enableHcaptcha: boolean;
	hCaptchaResponse: string | null;
	enableMcaptcha: boolean;
	mCaptchaResponse: string | null;
	enableRecaptcha: boolean;
	reCaptchaResponse: string | null;
	enableTurnstile: boolean;
	turnstileResponse: string | null;
	enableTestcaptcha: boolean;
	testcaptchaResponse: string | null;
};

export type SignupMissingReasonKey =
	| 'invitationCode'
	| 'username'
	| 'email'
	| 'password'
	| 'passwordRetype'
	| 'reason'
	| 'reasonTooLong'
	| 'captcha';

export function getPasswordRetypeState(password: string, retypedPassword: string): null | 'match' | 'not-match' {
	if (retypedPassword === '') return null;
	return password === retypedPassword ? 'match' : 'not-match';
}

export function getFirstSignupMissingReason(input: SignupValidationInput): SignupMissingReasonKey | null {
	if (input.disableRegistration && input.invitationCode.trim() === '') {
		return 'invitationCode';
	}
	if (input.usernameState !== 'ok') {
		return 'username';
	}
	const trimmedEmail = input.email.trim();
	if (input.showEmailInput) {
		if (input.emailRequiredForSignup && trimmedEmail === '') {
			return 'email';
		}
		if (trimmedEmail !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
			return 'email';
		}
	}
	if (input.password === '') {
		return 'password';
	}
	if (input.password !== input.retypedPassword) {
		return 'passwordRetype';
	}
	if (input.approvalRequiredForSignup) {
		if (input.reason.trim() === '') return 'reason';
		if (input.reason.length > 1000) return 'reasonTooLong';
	}
	const missingCaptcha =
		(input.enableHcaptcha && !input.hCaptchaResponse) ||
		(input.enableMcaptcha && !input.mCaptchaResponse) ||
		(input.enableRecaptcha && !input.reCaptchaResponse) ||
		(input.enableTurnstile && !input.turnstileResponse) ||
		(input.enableTestcaptcha && !input.testcaptchaResponse);
	if (missingCaptcha) {
		return 'captcha';
	}
	return null;
}

export type SignupErrorsLocale = {
	captchaFailed: string;
	invitationCodeInvalid: string;
	invitationCodeUsed: string;
	invitationCodeExpired: string;
	invitationCodeLocked: string;
	usernameUnavailable: string;
	emailUnavailable: string;
	emailSendFailed: string;
	reasonTooLong: string;
	linkExpired: string;
	linkInvalid: string;
};

export function resolveSignupErrorText(
	code: string | undefined,
	signupErrors: SignupErrorsLocale,
	fallback: string,
): string {
	switch (code) {
		case 'CAPTCHA_FAILED':
			return signupErrors.captchaFailed;
		case 'INVITATION_CODE_REQUIRED':
		case 'INVITATION_CODE_INVALID':
			return signupErrors.invitationCodeInvalid;
		case 'INVITATION_CODE_USED':
			return signupErrors.invitationCodeUsed;
		case 'INVITATION_CODE_EXPIRED':
			return signupErrors.invitationCodeExpired;
		case 'INVITATION_CODE_LOCKED':
			return signupErrors.invitationCodeLocked;
		case 'INVALID_USERNAME':
		case 'DUPLICATED_USERNAME':
		case 'USED_USERNAME':
		case 'DENIED_USERNAME':
			return signupErrors.usernameUnavailable;
		case 'EMAIL_REQUIRED':
		case 'INVALID_EMAIL':
			return signupErrors.emailUnavailable;
		case 'EMAIL_SEND_FAILED':
			return signupErrors.emailSendFailed;
		case 'REASON_TOO_LONG':
			return signupErrors.reasonTooLong;
		case 'EXPIRED':
			return signupErrors.linkExpired;
		case 'INVALID_CODE':
			return signupErrors.linkInvalid;
		default:
			return fallback;
	}
}
