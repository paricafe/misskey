/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createTransport } from 'nodemailer';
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
import { EmailTemplate, emailLinkStyle } from './email-template.js';

type EmailUnavailableReason = 'used' | 'format' | 'disposable' | 'mx' | 'smtp' | 'banned' | 'network' | 'blacklist';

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

		const iconUrl = `${this.config.url}/static-assets/mi-white.png`;
		const emailSettingUrl = opts?.showEmailSettingFooter !== false ? `${this.config.url}/settings/email` : undefined;
		const enableAuth = this.meta.smtpUser != null && this.meta.smtpUser !== '';
		const sanitizedHtml = sanitizeHtml(html, {
			allowedAttributes: {
				...sanitizeHtml.defaults.allowedAttributes,
				a: [...sanitizeHtml.defaults.allowedAttributes.a, 'style'],
			},
			transformTags: {
				a: sanitizeHtml.simpleTransform('a', { style: emailLinkStyle }),
			},
		});
		const transporter = createTransport({
			host: this.meta.smtpHost ?? undefined,
			port: this.meta.smtpPort ?? undefined,
			secure: this.meta.smtpSecure,
			ignoreTLS: !enableAuth,
			proxy: this.config.proxySmtp,
			auth: enableAuth ? { user: this.meta.smtpUser!, pass: this.meta.smtpPass ?? undefined } : undefined,
		});

		const htmlContent = EmailTemplate({
			subject,
			logoUrl: this.meta.logoImageUrl ?? this.meta.iconUrl ?? iconUrl,
			sanitizedBodyHtml: sanitizedHtml,
			emailSettingUrl,
			instanceUrl: this.config.url,
			instanceHost: this.config.host,
		});

		try {
			const info = await transporter.sendMail({
				from: this.meta.name ? { name: this.meta.name, address: this.meta.email! } : this.meta.email!,
				to,
				subject,
				text,
				html: htmlContent,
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
		const atIndex = emailAddress.lastIndexOf('@');
		const localPart = emailAddress.slice(0, atIndex);
		const domain = emailAddress.slice(atIndex + 1);
		const endpoint = new URL(`https://verifymail.io/api/${encodeURIComponent(localPart)}@${encodeURIComponent(domain)}`);
		endpoint.searchParams.set('key', verifymailAuthKey);
		const res = await this.httpRequestService.send(endpoint.toString(), {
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
			const endpoint = new URL(truemailInstance);
			endpoint.searchParams.set('email', emailAddress);
			const res = await this.httpRequestService.send(endpoint.toString(), {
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
