/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createTransport } from 'nodemailer';
import juice from 'juice';
import sanitizeHtml from 'sanitize-html';
import { Inject, Injectable } from '@nestjs/common';
import { UtilityService } from '@/core/UtilityService.js';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import type Logger from '@/logger.js';
import type { MiMeta, UserProfilesRepository } from '@/models/_.js';
import { LoggerService } from '@/core/LoggerService.js';
import { bindThis } from '@/decorators.js';
import { HttpRequestService } from '@/core/HttpRequestService.js';
import { escapeHtml } from '@/misc/escape-html.js';

type EmailUnavailableReason = 'used' | 'format' | 'disposable' | 'mx' | 'smtp' | 'banned' | 'network' | 'blacklist';

const EMAIL_STYLE = [
	'html { background: #eee; }',
	'body { padding: 16px; margin: 0; font-family: sans-serif; font-size: 14px; }',
	'a { text-decoration: none; color: #fa9bcc; } a:hover { text-decoration: underline; }',
	'main { max-width: 500px; margin: 0 auto; background: #fff; color: #555; }',
	'main > header { padding: 32px; background: #fa9bcc; }',
	'main > header > img { max-width: 128px; max-height: 28px; vertical-align: bottom; }',
	'main > article { padding: 32px; } main > article > h1 { margin: 0 0 1em 0; }',
	'main > footer { padding: 32px; border-top: solid 1px #eee; }',
	'nav { box-sizing: border-box; max-width: 500px; margin: 16px auto 0 auto; padding: 0 32px; } nav > a { color: #888; }',
].join('\n');

const FORMAT_REASON_MAP: Record<string, 'format' | 'disposable' | 'mx' | 'smtp' | 'network' | 'blacklist' | undefined> = {
	regex: 'format', disposable: 'disposable', mx: 'mx', smtp: 'smtp', network: 'network', blacklist: 'blacklist',
};

@Injectable()
export class EmailService {
	private logger: Logger;

	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.meta) private meta: MiMeta,
		@Inject(DI.userProfilesRepository) private userProfilesRepository: UserProfilesRepository,
		private loggerService: LoggerService,
		private utilityService: UtilityService,
		private httpRequestService: HttpRequestService,
	) {
		this.logger = this.loggerService.getLogger('email');
	}

	@bindThis
	public async sendEmail(to: string, subject: string, html: string, text: string, opts?: { showEmailSettingFooter?: boolean }) {
		if (!this.meta.enableEmail) return;

		const enableAuth = this.meta.smtpUser != null && this.meta.smtpUser !== '';
		const transporter = createTransport({
			host: this.meta.smtpHost ?? undefined,
			port: this.meta.smtpPort ?? undefined,
			secure: this.meta.smtpSecure,
			ignoreTLS: !enableAuth,
			proxy: this.config.proxySmtp,
			auth: enableAuth ? { user: this.meta.smtpUser!, pass: this.meta.smtpPass ?? undefined } : undefined,
		});

		const logo = escapeHtml(this.meta.logoImageUrl ?? this.meta.iconUrl ?? `${this.config.url}/static-assets/mi-white.png`);
		const footer = opts?.showEmailSettingFooter !== false ? `<footer><a href="${escapeHtml(`${this.config.url}/settings/email`)}">Email setting</a></footer>` : '';
		const htmlContent = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(subject)}</title><style>${EMAIL_STYLE}</style></head><body><main><header><img src="${logo}"/></header><article><h1>${escapeHtml(subject)}</h1><div>${sanitizeHtml(html)}</div></article>${footer}</main><nav><a href="${escapeHtml(this.config.url)}">${escapeHtml(this.config.host)}</a></nav></body></html>`;

		try {
			const info = await transporter.sendMail({
				from: this.meta.name ? { name: this.meta.name, address: this.meta.email! } : this.meta.email!,
				to, subject, text, html: juice(htmlContent),
			});
			this.logger.info(`Message sent: ${info.messageId}`);
		} catch (err) {
			this.logger.error(err as Error);
			throw err;
		}
	}

	@bindThis
	public async validateEmailForAccount(emailAddress: string): Promise<{ available: boolean; reason: EmailUnavailableReason | null }> {
		if (!this.utilityService.validateEmailFormat(emailAddress)) return { available: false, reason: 'format' };
		if (await this.userProfilesRepository.countBy({ emailVerified: true, email: emailAddress }) !== 0) return { available: false, reason: 'used' };

		let validated: { valid: boolean; reason?: string | null } = { valid: true, reason: null };
		if (this.meta.enableActiveEmailValidation) {
			if (this.meta.enableVerifymailApi && this.meta.verifymailAuthKey != null) {
				validated = await this.verifyMail(emailAddress, this.meta.verifymailAuthKey);
			} else if (this.meta.enableTruemailApi && this.meta.truemailInstance && this.meta.truemailAuthKey != null) {
				validated = await this.trueMail(this.meta.truemailInstance, emailAddress, this.meta.truemailAuthKey);
			} else {
				const { validate: validateEmail } = await import('deep-email-validator');
				validated = await validateEmail({ email: emailAddress, validateRegex: true, validateMx: true, validateTypo: false, validateDisposable: true, validateSMTP: false });
			}
		}

		if (!validated.valid) {
			return { available: false, reason: validated.reason ? FORMAT_REASON_MAP[validated.reason] ?? null : null };
		}

		const emailDomain = emailAddress.split('@')[1];
		if (this.utilityService.isBlockedHost(this.meta.bannedEmailDomains, emailDomain)) {
			return { available: false, reason: 'banned' };
		}
		return { available: true, reason: null };
	}

	private async verifyMail(emailAddress: string, verifymailAuthKey: string): Promise<{ valid: boolean; reason: 'used' | 'format' | 'disposable' | 'mx' | 'smtp' | null }> {
		const res = await this.httpRequestService.send(`https://verifymail.io/api/${emailAddress}?key=${verifymailAuthKey}`, {
			method: 'GET',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json, */*' },
		});
		const json = await res.json() as Partial<{ deliverable_email: boolean; disposable: boolean; email_address: string; mx: boolean; message: string }>;

		if (Object.keys(json).length === 1 && Reflect.has(json, 'message')) return { valid: false, reason: null };
		if (json.email_address === undefined) return { valid: false, reason: 'format' };
		if (json.deliverable_email !== undefined && !json.deliverable_email) return { valid: false, reason: 'smtp' };
		if (json.disposable) return { valid: false, reason: 'disposable' };
		if (json.mx !== undefined && !json.mx) return { valid: false, reason: 'mx' };
		return { valid: true, reason: null };
	}

	private async trueMail(truemailInstance: string, emailAddress: string, truemailAuthKey: string): Promise<{ valid: boolean; reason: string | null }> {
		try {
			const res = await this.httpRequestService.send(`${truemailInstance}?email=${emailAddress}`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: truemailAuthKey },
				isLocalAddressAllowed: true,
			});
			const json = await res.json() as {
				email?: string;
				success: boolean;
				errors?: { list_match?: string; regex?: string; mx?: string; smtp?: string } | null;
			};
			if (json.email === undefined || json.errors?.regex) return { valid: false, reason: 'format' };
			if (json.errors?.smtp) return { valid: false, reason: 'smtp' };
			if (json.errors?.mx) return { valid: false, reason: 'mx' };
			if (!json.success) return { valid: false, reason: json.errors?.list_match || 'blacklist' };
			return { valid: true, reason: null };
		} catch {
			return { valid: false, reason: 'network' };
		}
	}
}
