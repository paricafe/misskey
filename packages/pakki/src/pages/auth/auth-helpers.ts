/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
import { toUnicodeHost } from '../../mfm/instance-info.js';
import { Fragment, h } from '../../shell/h.js';
import type { PakkiBridge, PakkiCaptchaConfig, PakkiNoteVisibility, PakkiSnapshot } from '../../core/types.js';
import type { ReactNode } from 'react';

export const BLOCKED_CALLBACK_PROTOCOLS = new Set([
	'javascript:',
	'file:',
	'data:',
	'mailto:',
	'tel:',
	'vbscript:',
]);

export function parseSafeCallbackUrl(rawUrl: string): URL | null {
	try {
		const url = new URL(rawUrl);
		if (BLOCKED_CALLBACK_PROTOCOLS.has(url.protocol)) {
			return null;
		}
		return url;
	} catch {
		return null;
	}
}

export function extractDomainHost(rawUrl: string): string | null {
	const match = rawUrl.match(/^(?:https?:)?(?:\/\/)?(?:[^@\n]+@)?([^:/\n]+)/im);
	return match?.[1] ?? null;
}

export function resolveDisplayUnicodeHost(
	asciiHost: string | undefined,
	bridge: PakkiBridge | null,
): string {
	if (!asciiHost) return '';
	if (bridge?.actions.displayUnicodeHost) {
		return bridge.actions.displayUnicodeHost(asciiHost);
	}
	return toUnicodeHost(asciiHost);
}

export type PakkiCaptchaTokens = {
	hCaptchaResponse: string | null;
	mCaptchaResponse: string | null;
	reCaptchaResponse: string | null;
	turnstileResponse: string | null;
	testcaptchaResponse: string | null;
};

export function createEmptyCaptchaTokens(): PakkiCaptchaTokens {
	return {
		hCaptchaResponse: null,
		mCaptchaResponse: null,
		reCaptchaResponse: null,
		turnstileResponse: null,
		testcaptchaResponse: null,
	};
}

export type PakkiMetaWithCaptcha = Partial<Misskey.entities.MetaDetailed>;

export function resolveAuthCaptchaConfig(
	snapshot: PakkiSnapshot | null,
	meta: PakkiMetaWithCaptcha | null,
): PakkiCaptchaConfig {
	const snap = snapshot?.captcha;
	return {
		enableHcaptcha: meta?.enableHcaptcha ?? snap?.enableHcaptcha ?? false,
		hcaptchaSiteKey: meta?.hcaptchaSiteKey ?? snap?.hcaptchaSiteKey ?? null,
		enableMcaptcha: meta?.enableMcaptcha ?? snap?.enableMcaptcha ?? false,
		mcaptchaSiteKey: meta?.mcaptchaSiteKey ?? snap?.mcaptchaSiteKey ?? null,
		mcaptchaInstanceUrl: meta?.mcaptchaInstanceUrl ?? snap?.mcaptchaInstanceUrl ?? null,
		enableRecaptcha: meta?.enableRecaptcha ?? snap?.enableRecaptcha ?? false,
		recaptchaSiteKey: meta?.recaptchaSiteKey ?? snap?.recaptchaSiteKey ?? null,
		enableTurnstile: meta?.enableTurnstile ?? snap?.enableTurnstile ?? false,
		turnstileSiteKey: meta?.turnstileSiteKey ?? snap?.turnstileSiteKey ?? null,
		enableTestcaptcha: meta?.enableTestcaptcha ?? snap?.enableTestcaptcha ?? false,
	};
}

export function hasAnyEnabledCaptcha(config: PakkiCaptchaConfig): boolean {
	return Boolean(
		config.enableHcaptcha
		|| config.enableMcaptcha
		|| config.enableRecaptcha
		|| config.enableTurnstile
		|| config.enableTestcaptcha,
	);
}

export function hasMissingRequiredCaptcha(
	config: PakkiCaptchaConfig,
	tokens: PakkiCaptchaTokens,
): boolean {
	return Boolean(
		(config.enableHcaptcha && !tokens.hCaptchaResponse)
		|| (config.enableMcaptcha && !tokens.mCaptchaResponse)
		|| (config.enableRecaptcha && !tokens.reCaptchaResponse)
		|| (config.enableTurnstile && !tokens.turnstileResponse)
		|| (config.enableTestcaptcha && !tokens.testcaptchaResponse),
	);
}

export function buildCaptchaRequestFields(tokens: PakkiCaptchaTokens): {
	'hcaptcha-response': string | null;
	'm-captcha-response': string | null;
	'g-recaptcha-response': string | null;
	'turnstile-response': string | null;
	'testcaptcha-response': string | null;
} {
	return {
		'hcaptcha-response': tokens.hCaptchaResponse,
		'm-captcha-response': tokens.mCaptchaResponse,
		'g-recaptcha-response': tokens.reCaptchaResponse,
		'turnstile-response': tokens.turnstileResponse,
		'testcaptcha-response': tokens.testcaptchaResponse,
	};
}

export function getPasswordStrength(source: string): '' | 'low' | 'medium' | 'high' {
	if (source === '') return '';
	let power = 0.018;
	if (/[a-zA-Z]/.test(source) && /[0-9]/.test(source)) power += 0.020;
	if (/[a-z]/.test(source) && /[A-Z]/.test(source)) power += 0.015;
	if (/[!"#$%&'()*+,-./_@]/.test(source)) power += 0.02;
	const score = Math.max(0, Math.min(1, power * source.length));
	if (score > 0.7) return 'high';
	if (score > 0.3) return 'medium';
	return 'low';
}

export function getPasswordRetypeState(
	password: string,
	retypedPassword: string,
): null | 'match' | 'not-match' {
	if (retypedPassword === '') return null;
	return password === retypedPassword ? 'match' : 'not-match';
}

export type SignupMissingReasonKey =
	| 'invitationCode'
	| 'username'
	| 'email'
	| 'password'
	| 'passwordRetype'
	| 'reason'
	| 'reasonTooLong'
	| 'captcha';

export function getFirstSignupMissingReason(input: {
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
	captchaConfig: PakkiCaptchaConfig;
	captchaTokens: PakkiCaptchaTokens;
}): SignupMissingReasonKey | null {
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
	if (hasMissingRequiredCaptcha(input.captchaConfig, input.captchaTokens)) {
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

const VALID_PERMISSIONS_SET = new Set<string>(Misskey.permissions as readonly string[]);

export function filterValidPermissions(raw: readonly string[]): (typeof Misskey.permissions[number])[] {
	return raw.filter((item): item is typeof Misskey.permissions[number] => VALID_PERMISSIONS_SET.has(item));
}

export function extractApiErrorCode(err: unknown): string | undefined {
	if (!err || typeof err !== 'object') return undefined;
	const candidate = err as { code?: unknown; info?: { code?: unknown } };
	if (typeof candidate.code === 'string') return candidate.code;
	if (typeof candidate.info?.code === 'string') return candidate.info.code;
	return undefined;
}

export function extractApiErrorId(err: unknown): string | null {
	if (!err || typeof err !== 'object') return null;
	const candidate = err as { id?: unknown; info?: { id?: unknown } };
	if (typeof candidate.id === 'string') return candidate.id;
	if (typeof candidate.info?.id === 'string') return candidate.info.id;
	return null;
}

export function extractApiErrorMessage(err: unknown, fallback: string): string {
	if (err instanceof Error && err.message) return err.message;
	if (err && typeof err !== 'object') return String(err);
	if (err && typeof err === 'object') {
		const candidate = err as { message?: unknown; id?: unknown };
		if (typeof candidate.message === 'string' && candidate.message.length > 0) {
			return typeof candidate.id === 'string' ? `${candidate.message}\n${candidate.id}` : candidate.message;
		}
	}
	return fallback;
}

const SAFE_HTML_TAGS = new Set([
	'a',
	'b',
	'br',
	'code',
	'em',
	'i',
	'p',
	's',
	'span',
	'strong',
	'u',
]);

function isSafeLinkHref(rawHref: string): boolean {
	if (rawHref.startsWith('/')) return true;
	try {
		const parsed = new URL(rawHref);
		return parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:';
	} catch {
		return false;
	}
}

function renderDomNodeSafely(node: Node, keyPrefix: string): ReactNode {
	if (node.nodeType === 3) {
		return node.textContent ?? '';
	}
	if (node.nodeType !== 1) {
		return null;
	}
	const el = node as Element;
	const tag = el.tagName.toLowerCase();
	const children = Array.from(el.childNodes).map((child, idx) =>
		renderDomNodeSafely(child, `${keyPrefix}-${idx}`),
	);
	if (!SAFE_HTML_TAGS.has(tag)) {
		return h(Fragment, { key: keyPrefix }, ...children);
	}
	if (tag === 'br') {
		return h('br', { key: keyPrefix });
	}
	if (tag === 'a') {
		const rawHref = el.getAttribute('href') ?? '';
		if (!isSafeLinkHref(rawHref)) {
			return h(Fragment, { key: keyPrefix }, ...children);
		}
		return h('a', {
			key: keyPrefix,
			href: rawHref,
			className: '_link',
			target: '_blank',
			rel: 'noopener noreferrer',
		}, ...children);
	}
	return h(tag, { key: keyPrefix }, ...children);
}

export function renderSafeInlineHtml(rawHtml: string): ReactNode {
	if (!rawHtml) return null;
	if (typeof window === 'undefined' || typeof window.DOMParser !== 'function') {
		return rawHtml;
	}
	try {
		const doc = new window.DOMParser().parseFromString(rawHtml, 'text/html');
		const nodes = Array.from(doc.body.childNodes).map((node, idx) =>
			renderDomNodeSafely(node, `safe-${idx}`),
		);
		return h(Fragment, null, ...nodes);
	} catch {
		return rawHtml;
	}
}

export type ParsedShareQuery = {
	initialText: string;
	visibility?: PakkiNoteVisibility;
	localOnly?: boolean;
	visibleUserIds: string[];
	visibleAccts: ReturnType<typeof Misskey.acct.parse>[];
	replyId: string | null;
	replyUri: string | null;
	renoteId: string | null;
	renoteUri: string | null;
	fileIds: string[];
};

const NOTE_VISIBILITY_SET = new Set<string>(Misskey.noteVisibilities as readonly string[]);

export function composeShareInitialText(params: {
	title: string | null;
	text: string | null;
	url: string | null;
}): string {
	let noteText = '';
	if (params.title) {
		noteText += `[ ${params.title} ]\n`;
		if (params.text?.startsWith(params.title)) {
			noteText += params.text.replace(params.title, '').trimStart();
		} else if (params.text) {
			noteText += `${params.text}\n`;
		}
	} else if (params.text) {
		noteText += `${params.text}\n`;
	}

	if (params.url) {
		try {
			noteText += new URL(params.url).href;
		} catch {
			noteText += params.url;
		}
	}

	return noteText.trim();
}

export function parseShareQueryParams(search: URLSearchParams): ParsedShareQuery {
	const rawVis = search.get('visibility');
	const visibility = rawVis && NOTE_VISIBILITY_SET.has(rawVis)
		? (rawVis as PakkiNoteVisibility)
		: undefined;

	const rawLocalOnly = search.get('localOnly');
	const localOnly = rawLocalOnly === '0' ? false : rawLocalOnly === '1' ? true : undefined;

	const visibleUserIds = visibility === 'specified'
		? (search.get('visibleUserIds')?.split(',').map((s) => s.trim()).filter(Boolean) ?? [])
		: [];
	const visibleAccts = visibility === 'specified'
		? (search.get('visibleAccts')?.split(',').map((s) => s.trim()).filter(Boolean).map(Misskey.acct.parse) ?? [])
		: [];

	return {
		initialText: composeShareInitialText({
			title: search.get('title'),
			text: search.get('text'),
			url: search.get('url'),
		}),
		visibility,
		localOnly,
		visibleUserIds,
		visibleAccts,
		replyId: search.get('replyId'),
		replyUri: search.get('replyUri'),
		renoteId: search.get('renoteId'),
		renoteUri: search.get('renoteUri'),
		fileIds: search.get('fileIds')?.split(',').map((s) => s.trim()).filter(Boolean) ?? [],
	};
}
