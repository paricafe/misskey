/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, OnApplicationShutdown } from '@nestjs/common';
import JSON5 from 'json5';
import type * as Redis from 'ioredis';
import type { Config } from '@/config.js';
import { MAX_NOTE_TEXT_LENGTH } from '@/const.js';
import { DEFAULT_POLICIES } from '@/core/RoleService.js';
import { SystemAccountService } from '@/core/SystemAccountService.js';
import type { GlobalEvents } from '@/core/GlobalEventService.js';
import { bindThis } from '@/decorators.js';
import { DI } from '@/di-symbols.js';
import { MemorySingleCache } from '@/misc/cache.js';
import type { Packed } from '@/misc/json-schema.js';
import { subscribeInternalEvent } from '@/misc/redis-pubsub-bus.js';
import type { AdsRepository } from '@/models/_.js';
import type { MiAd } from '@/models/moderation-models.js';
import type { MiMeta } from '@/models/Meta.js';

@Injectable()
export class MetaEntityService implements OnApplicationShutdown {
	private readonly nonExpiredAdsCache = new MemorySingleCache<MiAd[]>(1000 * 60 * 5);
	private unsubscribeInternal: (() => void) | undefined;
	private themeCache: Record<'light' | 'dark', { raw: string | null | undefined; parsed: string | null }> = {
		light: { raw: undefined, parsed: null },
		dark: { raw: undefined, parsed: null },
	};

	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.meta) private meta: MiMeta,
		@Inject(DI.adsRepository) private adsRepository: AdsRepository,
		@Inject(DI.redisForSub) private redisForSub: Redis.Redis,
		private systemAccountService: SystemAccountService,
	) {
		this.unsubscribeInternal = subscribeInternalEvent(this.redisForSub, this.onInternalEvent);
	}

	@bindThis
	private onInternalEvent(event: GlobalEvents['internal']['payload']): void {
		if (event.type === 'adUpdated') this.nonExpiredAdsCache.delete();
	}

	private parseTheme(raw: string | null | undefined, slot: 'light' | 'dark'): string | null {
		if (raw === this.themeCache[slot].raw) return this.themeCache[slot].parsed;
		let parsed: string | null = null;
		if (raw) {
			try {
				parsed = JSON.stringify(JSON5.parse(raw));
			} catch {}
		}
		this.themeCache[slot] = { raw, parsed };
		return parsed;
	}

	@bindThis
	public async pack(meta?: MiMeta): Promise<Packed<'MetaLite'>> {
		const instance = meta ?? this.meta;
		const now = new Date();
		const nowMs = now.getTime();
		const dayBit = 1 << now.getDay();
		const nonExpiredAds = await this.nonExpiredAdsCache.fetch(() =>
			this.adsRepository.createQueryBuilder('ads').where('ads.expiresAt > :now', { now: new Date() }).getMany(),
		);
		const ads = nonExpiredAds.filter(ad =>
			ad.expiresAt.getTime() > nowMs && ad.startsAt.getTime() <= nowMs && (ad.dayOfWeek === 0 || (ad.dayOfWeek & dayBit) > 0),
		);

		return {
			maintainerName: instance.maintainerName,
			maintainerEmail: instance.maintainerEmail,
			version: this.config.version,
			providesTarball: this.config.publishTarballInsteadOfProvideRepositoryUrl,
			name: instance.name,
			shortName: instance.shortName,
			uri: this.config.url,
			description: instance.description,
			langs: instance.langs,
			tosUrl: instance.termsOfServiceUrl,
			repositoryUrl: instance.repositoryUrl,
			feedbackUrl: instance.feedbackUrl,
			impressumUrl: instance.impressumUrl,
			privacyPolicyUrl: instance.privacyPolicyUrl,
			inquiryUrl: instance.inquiryUrl,
			disableRegistration: instance.disableRegistration,
			emailRequiredForSignup: instance.emailRequiredForSignup,
			approvalRequiredForSignup: instance.approvalRequiredForSignup,
			enableHcaptcha: instance.enableHcaptcha,
			hcaptchaSiteKey: instance.hcaptchaSiteKey,
			enableMcaptcha: instance.enableMcaptcha,
			mcaptchaSiteKey: instance.mcaptchaSitekey,
			mcaptchaInstanceUrl: instance.mcaptchaInstanceUrl,
			enableRecaptcha: instance.enableRecaptcha,
			recaptchaSiteKey: instance.recaptchaSiteKey,
			enableTurnstile: instance.enableTurnstile,
			turnstileSiteKey: instance.turnstileSiteKey,
			enableTestcaptcha: instance.enableTestcaptcha,
			googleAnalyticsMeasurementId: instance.googleAnalyticsMeasurementId,
			swPublickey: instance.swPublicKey,
			themeColor: instance.themeColor,
			mascotImageUrl: instance.mascotImageUrl ?? '/assets/ai.png',
			bannerUrl: instance.bannerUrl,
			infoImageUrl: instance.infoImageUrl,
			serverErrorImageUrl: instance.serverErrorImageUrl,
			notFoundImageUrl: instance.notFoundImageUrl,
			iconUrl: instance.iconUrl,
			backgroundImageUrl: instance.backgroundImageUrl,
			logoImageUrl: instance.logoImageUrl,
			maxNoteTextLength: MAX_NOTE_TEXT_LENGTH,
			defaultLightTheme: this.parseTheme(instance.defaultLightTheme, 'light'),
			defaultDarkTheme: this.parseTheme(instance.defaultDarkTheme, 'dark'),
			clientOptions: instance.clientOptions,
			ads: ads.map(ad => ({
				id: ad.id,
				url: ad.url,
				place: ad.place,
				ratio: ad.ratio,
				imageUrl: ad.imageUrl,
				dayOfWeek: ad.dayOfWeek,
				isSensitive: ad.isSensitive ? true : undefined,
			})),
			notesPerOneAd: instance.notesPerOneAd,
			enableEmail: instance.enableEmail,
			enableServiceWorker: instance.enableServiceWorker,
			translatorAvailable: instance.deeplAuthKey != null,
			serverRules: instance.serverRules,
			policies: { ...DEFAULT_POLICIES, ...instance.policies },
			sentryForFrontend: this.config.sentryForFrontend ?? null,
			mediaProxy: this.config.mediaProxy,
			enableUrlPreview: instance.urlPreviewEnabled,
			noteSearchableScope: (this.config.fulltextSearch?.provider === 'meilisearch' && this.config.meilisearch?.scope === 'local') ? 'local' : 'global',
			maxFileSize: this.config.maxFileSize,
			federation: this.meta.federation,
			clientTelemetrySampleRate: instance.clientTelemetrySampleRate ?? 1.0,
			activeEventTab: instance.activeEventTab ?? null,
		};
	}

	@bindThis
	public async packDetailed(meta?: MiMeta): Promise<Packed<'MetaDetailed'>> {
		const instance = meta ?? this.meta;
		const [packed, proxyAccount] = await Promise.all([this.pack(instance), this.systemAccountService.fetch('proxy')]);
		return {
			...packed,
			cacheRemoteFiles: instance.cacheRemoteFiles,
			cacheRemoteSensitiveFiles: instance.cacheRemoteSensitiveFiles,
			requireSetup: this.meta.rootUserId == null,
			proxyAccountName: proxyAccount.username,
			features: {
				localTimeline: instance.policies.ltlAvailable,
				globalTimeline: instance.policies.gtlAvailable,
				registration: !instance.disableRegistration,
				emailRequiredForSignup: instance.emailRequiredForSignup,
				hcaptcha: instance.enableHcaptcha,
				recaptcha: instance.enableRecaptcha,
				turnstile: instance.enableTurnstile,
				objectStorage: instance.useObjectStorage,
				serviceWorker: instance.enableServiceWorker,
				miauth: true,
			},
		};
	}

	@bindThis
	public dispose(): void {
		this.unsubscribeInternal?.();
		this.unsubscribeInternal = undefined;
	}

	@bindThis
	public onApplicationShutdown(): void {
		this.dispose();
	}
}
