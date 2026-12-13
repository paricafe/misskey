/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { discardResponseBody, HttpRequestService } from '@/core/HttpRequestService.js';
import { bindThis } from '@/decorators.js';
import { MetaService } from '@/core/MetaService.js';
import { MiMeta } from '@/models/Meta.js';
import Logger from '@/logger.js';
import { LoggerService } from './LoggerService.js';

export const supportedCaptchaProviders = ['none', 'hcaptcha', 'mcaptcha', 'recaptcha', 'turnstile', 'testcaptcha'] as const;
export type CaptchaProvider = typeof supportedCaptchaProviders[number];

export const captchaErrorCodes = {
	invalidProvider: Symbol('invalidProvider'),
	invalidParameters: Symbol('invalidParameters'),
	noResponseProvided: Symbol('noResponseProvided'),
	requestFailed: Symbol('requestFailed'),
	verificationFailed: Symbol('verificationFailed'),
	unknown: Symbol('unknown'),
} as const;
export type CaptchaErrorCode = typeof captchaErrorCodes[keyof typeof captchaErrorCodes];

export type CaptchaSetting = {
	provider: CaptchaProvider;
	hcaptcha: { siteKey: string | null; secretKey: string | null };
	mcaptcha: { siteKey: string | null; secretKey: string | null; instanceUrl: string | null };
	recaptcha: { siteKey: string | null; secretKey: string | null };
	turnstile: { siteKey: string | null; secretKey: string | null };
};

export class CaptchaError extends Error {
	public readonly code: CaptchaErrorCode;
	public readonly cause?: unknown;

	constructor(code: CaptchaErrorCode, message: string, cause?: unknown) {
		super(message);
		this.code = code;
		this.cause = cause;
		this.name = 'CaptchaError';
	}
}

export type CaptchaSaveSuccess = { success: true };
export type CaptchaSaveFailure = { success: false; error: CaptchaError };
export type CaptchaSaveResult = CaptchaSaveSuccess | CaptchaSaveFailure;

type CaptchaResponse = { success: boolean; 'error-codes'?: string[] };

const PROVIDER_META_FLAGS: readonly [keyof MiMeta, CaptchaProvider][] = [
	['enableHcaptcha', 'hcaptcha'],
	['enableMcaptcha', 'mcaptcha'],
	['enableRecaptcha', 'recaptcha'],
	['enableTurnstile', 'turnstile'],
	['enableTestcaptcha', 'testcaptcha'],
];

@Injectable()
export class CaptchaService {
	private readonly logger: Logger;

	constructor(
		private httpRequestService: HttpRequestService,
		private metaService: MetaService,
		loggerService: LoggerService,
	) {
		this.logger = loggerService.getLogger('captcha');
	}

	private async verifyStandard(provider: 'recaptcha' | 'hcaptcha' | 'turnstile', url: string, secret: string, response: string | null | undefined): Promise<void> {
		if (response == null) {
			throw new CaptchaError(captchaErrorCodes.noResponseProvided, `${provider}-failed: no response provided`);
		}
		const result = await this.httpRequestService.send(url, {
			method: 'POST',
			body: new URLSearchParams({ secret, response }).toString(),
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
		}, { throwErrorWhenResponseNotOk: false }).then(async res => {
			if (!res.ok) {
				discardResponseBody(res);
				throw new Error(`${res.status}`);
			}
			return await res.json() as CaptchaResponse;
		}).catch(err => {
			throw new CaptchaError(captchaErrorCodes.requestFailed, `${provider}-request-failed: ${err}`);
		});
		if (result.success !== true) {
			throw new CaptchaError(captchaErrorCodes.verificationFailed, `${provider}-failed: ${result['error-codes']?.join(', ') ?? ''}`);
		}
	}

	@bindThis public verifyRecaptcha(secret: string, response: string | null | undefined): Promise<void> {
		return this.verifyStandard('recaptcha', 'https://www.recaptcha.net/recaptcha/api/siteverify', secret, response);
	}

	@bindThis public verifyHcaptcha(secret: string, response: string | null | undefined): Promise<void> {
		return this.verifyStandard('hcaptcha', 'https://hcaptcha.com/siteverify', secret, response);
	}

	@bindThis public verifyTurnstile(secret: string, response: string | null | undefined): Promise<void> {
		return this.verifyStandard('turnstile', 'https://challenges.cloudflare.com/turnstile/v0/siteverify', secret, response);
	}

	@bindThis
	public async verifyMcaptcha(secret: string, siteKey: string, instanceHost: string, response: string | null | undefined): Promise<void> {
		if (response == null) {
			throw new CaptchaError(captchaErrorCodes.noResponseProvided, 'mcaptcha-failed: no response provided');
		}
		const result = await this.httpRequestService.send(new URL('/api/v1/pow/siteverify', instanceHost).toString(), {
			method: 'POST',
			body: JSON.stringify({ key: siteKey, secret, token: response }),
			headers: { 'Content-Type': 'application/json' },
		}, { throwErrorWhenResponseNotOk: false });
		if (result.status !== 200) {
			discardResponseBody(result);
			throw new CaptchaError(captchaErrorCodes.requestFailed, 'mcaptcha-failed: mcaptcha didn\'t return 200 OK');
		}
		const resp = (await result.json()) as { valid: boolean };
		if (!resp.valid) {
			throw new CaptchaError(captchaErrorCodes.verificationFailed, 'mcaptcha-request-failed');
		}
	}

	@bindThis
	public async verifyTestcaptcha(response: string | null | undefined): Promise<void> {
		if (response == null) {
			throw new CaptchaError(captchaErrorCodes.noResponseProvided, 'testcaptcha-failed: no response provided');
		}
		if (response !== 'testcaptcha-passed') {
			throw new CaptchaError(captchaErrorCodes.verificationFailed, 'testcaptcha-failed');
		}
	}

	@bindThis
	public async get(): Promise<CaptchaSetting> {
		const meta = await this.metaService.fetch(true);
		const provider = PROVIDER_META_FLAGS.find(([key]) => Boolean(meta[key]))?.[1] ?? 'none';
		return {
			provider,
			hcaptcha: { siteKey: meta.hcaptchaSiteKey, secretKey: meta.hcaptchaSecretKey },
			mcaptcha: { siteKey: meta.mcaptchaSitekey, secretKey: meta.mcaptchaSecretKey, instanceUrl: meta.mcaptchaInstanceUrl },
			recaptcha: { siteKey: meta.recaptchaSiteKey, secretKey: meta.recaptchaSecretKey },
			turnstile: { siteKey: meta.turnstileSiteKey, secretKey: meta.turnstileSecretKey },
		};
	}

	@bindThis
	public async save(
		provider: CaptchaProvider,
		params?: { sitekey?: string | null; secret?: string | null; instanceUrl?: string | null; captchaResult?: string | null },
	): Promise<CaptchaSaveResult> {
		if (!supportedCaptchaProviders.includes(provider)) {
			return { success: false, error: new CaptchaError(captchaErrorCodes.invalidProvider, `Invalid captcha provider: ${provider}`) };
		}
		const verify = async () => {
			if (provider === 'none') return;
			if (provider === 'testcaptcha') {
				if (!params?.captchaResult) throw new CaptchaError(captchaErrorCodes.invalidParameters, 'testcaptcha-failed: captureResult are required');
				await this.verifyTestcaptcha(params.captchaResult);
			} else if (provider === 'mcaptcha') {
				if (!params?.secret || !params.sitekey || !params.instanceUrl || !params.captchaResult) {
					throw new CaptchaError(captchaErrorCodes.invalidParameters, 'mcaptcha-failed: secret, sitekey, instanceUrl and captureResult are required');
				}
				await this.verifyMcaptcha(params.secret, params.sitekey, params.instanceUrl, params.captchaResult);
			} else {
				if (!params?.secret || !params.captchaResult) {
					throw new CaptchaError(captchaErrorCodes.invalidParameters, `${provider}-failed: secret and captureResult are required`);
				}
				await this.verifyStandard(provider, provider === 'hcaptcha' ? 'https://hcaptcha.com/siteverify' : provider === 'recaptcha' ? 'https://www.recaptcha.net/recaptcha/api/siteverify' : 'https://challenges.cloudflare.com/turnstile/v0/siteverify', params.secret, params.captchaResult);
			}
		};

		try {
			await verify();
			await this.updateMeta(provider, params);
			return { success: true };
		} catch (err) {
			if (err instanceof Error) this.logger.info(err);
			else this.logger.info(String(err));
			return { success: false, error: err instanceof CaptchaError ? err : new CaptchaError(captchaErrorCodes.unknown, `unknown error: ${err}`) };
		}
	}

	@bindThis
	private async updateMeta(
		provider: CaptchaProvider,
		params?: { sitekey?: string | null; secret?: string | null; instanceUrl?: string | null },
	) {
		const metaPartial: Partial<Pick<
			MiMeta,
			'enableHcaptcha' | 'hcaptchaSiteKey' | 'hcaptchaSecretKey' |
			'enableMcaptcha' | 'mcaptchaSitekey' | 'mcaptchaSecretKey' | 'mcaptchaInstanceUrl' |
			'enableRecaptcha' | 'recaptchaSiteKey' | 'recaptchaSecretKey' |
			'enableTurnstile' | 'turnstileSiteKey' | 'turnstileSecretKey' |
			'enableTestcaptcha'
		>> = {
			enableHcaptcha: provider === 'hcaptcha',
			enableMcaptcha: provider === 'mcaptcha',
			enableRecaptcha: provider === 'recaptcha',
			enableTurnstile: provider === 'turnstile',
			enableTestcaptcha: provider === 'testcaptcha',
		};
		const setIfDefined = <K extends keyof typeof metaPartial>(k: K, v: typeof metaPartial[K]) => {
			if (v !== undefined) metaPartial[k] = v;
		};
		if (provider === 'hcaptcha') {
			setIfDefined('hcaptchaSiteKey', params?.sitekey);
			setIfDefined('hcaptchaSecretKey', params?.secret);
		} else if (provider === 'mcaptcha') {
			setIfDefined('mcaptchaSitekey', params?.sitekey);
			setIfDefined('mcaptchaSecretKey', params?.secret);
			setIfDefined('mcaptchaInstanceUrl', params?.instanceUrl);
		} else if (provider === 'recaptcha') {
			setIfDefined('recaptchaSiteKey', params?.sitekey);
			setIfDefined('recaptchaSecretKey', params?.secret);
		} else if (provider === 'turnstile') {
			setIfDefined('turnstileSiteKey', params?.sitekey);
			setIfDefined('turnstileSecretKey', params?.secret);
		}
		await this.metaService.update(metaPartial);
	}
}
