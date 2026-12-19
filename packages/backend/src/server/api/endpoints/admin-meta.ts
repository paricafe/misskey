/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { DEFAULT_POLICIES } from '@/core/RoleService.js';
import { p, s } from '@/misc/schema-dsl.js';
import { defineEndpoint } from '@/server/api/endpoint-base.js';
import type { MiMeta } from '@/models/Meta.js';

function copyProp<D extends object, K extends keyof D>(dst: D, src: Pick<D, K>, k: K): void {
	dst[k] = src[k];
}

function copyDefined<D extends object, K extends keyof D>(dst: D, src: { readonly [P in K]?: D[P] }, k: K): void {
	const v = src[k];
	if (v !== undefined) dst[k] = v;
}

function dedupHosts(hosts: string[], blocked?: string[]): string[] {
	let last = '';
	return hosts.sort().filter((h) => {
		const lv = last;
		last = h;
		return h !== '' && h !== lv && !blocked?.includes(h);
	});
}

const META_DIRECT_KEYS = [
	'maintainerName', 'maintainerEmail', 'name', 'shortName', 'description', 'langs', 'repositoryUrl', 'feedbackUrl',
	'impressumUrl', 'privacyPolicyUrl', 'inquiryUrl', 'disableRegistration', 'emailRequiredForSignup', 'approvalRequiredForSignup',
	'enableHcaptcha', 'hcaptchaSiteKey', 'enableMcaptcha', 'mcaptchaInstanceUrl', 'enableRecaptcha', 'recaptchaSiteKey',
	'enableTurnstile', 'turnstileSiteKey', 'enableTestcaptcha', 'googleAnalyticsMeasurementId', 'themeColor', 'mascotImageUrl',
	'bannerUrl', 'serverErrorImageUrl', 'notFoundImageUrl', 'infoImageUrl', 'iconUrl', 'app192IconUrl', 'app512IconUrl',
	'backgroundImageUrl', 'logoImageUrl', 'defaultLightTheme', 'defaultDarkTheme', 'clientOptions', 'enableEmail',
	'enableServiceWorker', 'cacheRemoteFiles', 'cacheRemoteSensitiveFiles', 'pinnedUsers', 'hiddenTags', 'blockedHosts',
	'silencedHosts', 'mediaSilencedHosts', 'sensitiveWords', 'prohibitedWords', 'prohibitedWordsForNameOfUser',
	'preservedUsernames', 'hcaptchaSecretKey', 'mcaptchaSecretKey', 'recaptchaSecretKey', 'turnstileSecretKey',
	'sensitiveMediaDetection', 'sensitiveMediaDetectionSensitivity', 'setSensitiveFlagAutomatically',
	'enableSensitiveMediaDetectionForVideos', 'sensitiveMediaDetectionApiUrl', 'sensitiveMediaDetectionApiKey',
	'sensitiveMediaDetectionTimeout', 'sensitiveMediaDetectionMaxImagesPerRequest', 'email', 'smtpSecure', 'smtpHost',
	'smtpPort', 'smtpUser', 'smtpPass', 'swPrivateKey', 'useObjectStorage', 'objectStorageBaseUrl', 'objectStorageBucket',
	'objectStoragePrefix', 'objectStorageEndpoint', 'objectStorageRegion', 'objectStoragePort', 'objectStorageAccessKey',
	'objectStorageSecretKey', 'objectStorageUseSSL', 'objectStorageUseProxy', 'objectStorageSetPublicRead',
	'objectStorageS3ForcePathStyle', 'deeplAuthKey', 'deeplIsPro', 'enableIpLogging', 'enableActiveEmailValidation',
	'enableVerifymailApi', 'verifymailAuthKey', 'enableTruemailApi', 'truemailInstance', 'truemailAuthKey',
	'enableChartsForRemoteUser', 'enableChartsForFederatedInstances', 'enableStatsForFederatedInstances',
	'enableServerMachineStats', 'enableIdenticonGeneration', 'activeEventTab', 'bannedEmailDomains', 'manifestJsonOverride',
	'enableFanoutTimeline', 'enableFanoutTimelineDbFallback', 'perLocalUserUserTimelineCacheMax',
	'perRemoteUserUserTimelineCacheMax', 'perUserHomeTimelineCacheMax', 'perUserListTimelineCacheMax',
	'enableReactionsBuffering', 'notesPerOneAd', 'urlPreviewEnabled', 'urlPreviewAllowRedirect', 'urlPreviewTimeout',
	'urlPreviewMaximumContentLength', 'urlPreviewRequireContentLength', 'urlPreviewUserAgent', 'urlPreviewSummaryProxyUrl',
	'urlPreviewSensitiveList', 'federation', 'federationHosts', 'deliverSuspendedSoftware', 'singleUserMode',
	'ugcVisibilityForVisitor', 'proxyRemoteFiles', 'signToActivityPubGet', 'allowExternalApRedirect',
	'enableRemoteNotesCleaning', 'remoteNotesCleaningExpiryDaysForEachNotes',
	'remoteNotesCleaningMaxProcessingDurationInMinutes', 'showRoleBadgesOfRemoteUsers',
	'clientTelemetrySampleRate', 'clientTelemetryRetentionDays',
] as const satisfies ReadonlyArray<keyof MiMeta>;

const UPDATE_DIRECT_KEYS = [
	'themeColor', 'mascotImageUrl', 'bannerUrl', 'iconUrl', 'app192IconUrl', 'app512IconUrl', 'serverErrorImageUrl',
	'infoImageUrl', 'notFoundImageUrl', 'backgroundImageUrl', 'logoImageUrl', 'name', 'shortName', 'description',
	'defaultLightTheme', 'defaultDarkTheme', 'cacheRemoteFiles', 'cacheRemoteSensitiveFiles', 'emailRequiredForSignup',
	'approvalRequiredForSignup', 'enableHcaptcha', 'hcaptchaSiteKey', 'hcaptchaSecretKey', 'enableMcaptcha',
	'mcaptchaInstanceUrl', 'mcaptchaSecretKey', 'enableRecaptcha', 'recaptchaSiteKey', 'recaptchaSecretKey',
	'enableTurnstile', 'turnstileSiteKey', 'turnstileSecretKey', 'enableTestcaptcha', 'sensitiveMediaDetection',
	'sensitiveMediaDetectionSensitivity', 'setSensitiveFlagAutomatically', 'enableSensitiveMediaDetectionForVideos',
	'sensitiveMediaDetectionTimeout', 'sensitiveMediaDetectionMaxImagesPerRequest', 'maintainerName', 'maintainerEmail',
	'enableEmail', 'email', 'smtpSecure', 'smtpHost', 'smtpPort', 'smtpUser', 'smtpPass', 'enableServiceWorker',
	'swPublicKey', 'swPrivateKey', 'feedbackUrl', 'impressumUrl', 'privacyPolicyUrl', 'inquiryUrl', 'useObjectStorage',
	'objectStorageBaseUrl', 'objectStorageBucket', 'objectStoragePrefix', 'objectStorageEndpoint', 'objectStorageRegion',
	'objectStoragePort', 'objectStorageAccessKey', 'objectStorageSecretKey', 'objectStorageUseSSL',
	'objectStorageUseProxy', 'objectStorageSetPublicRead', 'objectStorageS3ForcePathStyle', 'deeplIsPro',
	'enableIpLogging', 'enableActiveEmailValidation', 'enableVerifymailApi', 'enableTruemailApi',
	'enableChartsForRemoteUser', 'enableChartsForFederatedInstances', 'enableStatsForFederatedInstances',
	'enableServerMachineStats', 'enableIdenticonGeneration', 'activeEventTab', 'serverRules', 'preservedUsernames', 'manifestJsonOverride',
	'enableFanoutTimeline', 'enableFanoutTimelineDbFallback', 'perLocalUserUserTimelineCacheMax',
	'perRemoteUserUserTimelineCacheMax', 'perUserHomeTimelineCacheMax', 'perUserListTimelineCacheMax',
	'enableReactionsBuffering', 'notesPerOneAd', 'bannedEmailDomains', 'urlPreviewEnabled', 'urlPreviewAllowRedirect',
	'urlPreviewTimeout', 'urlPreviewMaximumContentLength', 'urlPreviewRequireContentLength', 'federation',
	'deliverSuspendedSoftware', 'singleUserMode', 'ugcVisibilityForVisitor', 'proxyRemoteFiles', 'signToActivityPubGet',
	'allowExternalApRedirect', 'enableRemoteNotesCleaning', 'remoteNotesCleaningExpiryDaysForEachNotes',
	'remoteNotesCleaningMaxProcessingDurationInMinutes', 'showRoleBadgesOfRemoteUsers',
	'clientTelemetrySampleRate', 'clientTelemetryRetentionDays',
] as const;

const UPDATE_FILTER_ARRAY_KEYS = [
	'pinnedUsers', 'hiddenTags', 'sensitiveWords', 'prohibitedWords', 'prohibitedWordsForNameOfUser', 'langs', 'urlPreviewSensitiveList',
] as const;

const UPDATE_EMPTY_TO_NULL_KEYS = [
	'sensitiveMediaDetectionApiUrl', 'sensitiveMediaDetectionApiKey', 'deeplAuthKey', 'verifymailAuthKey', 'truemailInstance', 'truemailAuthKey',
] as const;

export const adminMetaEndpoints = {
	'admin/meta': defineEndpoint({
		tags: ['meta'],
		requireCredential: true,
		requireAdmin: true,
		kind: 'read:admin:meta',
		res: s.obj({
			cacheRemoteFiles: s.bool(),
			cacheRemoteSensitiveFiles: s.bool(),
			emailRequiredForSignup: s.bool(),
			approvalRequiredForSignup: s.bool(),
			enableHcaptcha: s.bool(),
			hcaptchaSiteKey: s.strN(),
			enableMcaptcha: s.bool(),
			mcaptchaSiteKey: s.strN(),
			mcaptchaInstanceUrl: s.strN(),
			enableRecaptcha: s.bool(),
			recaptchaSiteKey: s.strN(),
			enableTurnstile: s.bool(),
			turnstileSiteKey: s.strN(),
			enableTestcaptcha: s.bool(),
			googleAnalyticsMeasurementId: s.strN(),
			swPublickey: s.strN(),
			mascotImageUrl: s.strN({ default: '/assets/ai.png' }),
			bannerUrl: s.strN(),
			serverErrorImageUrl: s.strN(),
			infoImageUrl: s.strN(),
			notFoundImageUrl: s.strN(),
			iconUrl: s.strN(),
			app192IconUrl: s.strN(),
			app512IconUrl: s.strN(),
			enableEmail: s.bool(),
			enableServiceWorker: s.bool(),
			translatorAvailable: s.bool(),
			silencedHosts: s.arrO(s.str()),
			mediaSilencedHosts: s.arr(s.str()),
			pinnedUsers: s.arr({ type: 'string' }),
			hiddenTags: s.arr({ type: 'string' }),
			blockedHosts: s.arr({ type: 'string' }),
			sensitiveWords: s.arr({ type: 'string' }),
			prohibitedWords: s.arr({ type: 'string' }),
			prohibitedWordsForNameOfUser: s.arr({ type: 'string' }),
			bannedEmailDomains: s.arrO(s.str()),
			preservedUsernames: s.arr({ type: 'string' }),
			hcaptchaSecretKey: s.strN(),
			mcaptchaSecretKey: s.strN(),
			recaptchaSecretKey: s.strN(),
			turnstileSecretKey: s.strN(),
			sensitiveMediaDetection: s.en(['none', 'all', 'local', 'remote']),
			sensitiveMediaDetectionSensitivity: s.en(['medium', 'low', 'high', 'veryLow', 'veryHigh']),
			setSensitiveFlagAutomatically: s.bool(),
			enableSensitiveMediaDetectionForVideos: s.bool(),
			sensitiveMediaDetectionApiUrl: s.strN(),
			sensitiveMediaDetectionApiKey: s.strN(),
			sensitiveMediaDetectionTimeout: s.num(),
			sensitiveMediaDetectionMaxImagesPerRequest: s.num(),
			proxyAccountId: s.id(),
			email: s.strN(),
			smtpSecure: s.bool(),
			smtpHost: s.strN(),
			smtpPort: s.numN(),
			smtpUser: s.strN(),
			smtpPass: s.strN(),
			swPrivateKey: s.strN(),
			useObjectStorage: s.bool(),
			objectStorageBaseUrl: s.strN(),
			objectStorageBucket: s.strN(),
			objectStoragePrefix: s.strN(),
			objectStorageEndpoint: s.strN(),
			objectStorageRegion: s.strN(),
			objectStoragePort: s.numN(),
			objectStorageAccessKey: s.strN(),
			objectStorageSecretKey: s.strN(),
			objectStorageUseSSL: s.bool(),
			objectStorageUseProxy: s.bool(),
			objectStorageSetPublicRead: s.bool(),
			enableIpLogging: s.bool(),
			enableActiveEmailValidation: s.bool(),
			enableVerifymailApi: s.bool(),
			verifymailAuthKey: s.strN(),
			enableTruemailApi: s.bool(),
			truemailInstance: s.strN(),
			truemailAuthKey: s.strN(),
			enableChartsForRemoteUser: s.bool(),
			enableChartsForFederatedInstances: s.bool(),
			enableStatsForFederatedInstances: s.bool(),
			enableServerMachineStats: s.bool(),
			enableIdenticonGeneration: s.bool(),
			clientTelemetrySampleRate: s.num(),
			clientTelemetryRetentionDays: s.num(),
			activeEventTab: {
				type: 'object' as const,
				optional: false,
				nullable: true,
				properties: {
					id: s.str(),
					enabled: s.bool(),
					icon: s.en(['sparkle', 'cake', 'gift', 'confetti'] as const),
					title: s.str(),
					localOnly: s.bool(),
				},
				required: ['id', 'enabled', 'icon', 'title', 'localOnly'] as const,
			},
			manifestJsonOverride: s.str(),
			policies: { type: 'object', optional: false, nullable: false },
			enableFanoutTimeline: s.bool(),
			enableFanoutTimelineDbFallback: s.bool(),
			perLocalUserUserTimelineCacheMax: s.num(),
			perRemoteUserUserTimelineCacheMax: s.num(),
			perUserHomeTimelineCacheMax: s.num(),
			perUserListTimelineCacheMax: s.num(),
			enableReactionsBuffering: s.bool(),
			notesPerOneAd: s.num(),
			backgroundImageUrl: s.strN(),
			deeplAuthKey: s.strN(),
			deeplIsPro: s.bool(),
			defaultDarkTheme: s.strN(),
			defaultLightTheme: s.strN(),
			clientOptions: { ref: 'MetaClientOptions' },
			description: s.strN(),
			disableRegistration: s.bool(),
			impressumUrl: s.strN(),
			maintainerEmail: s.strN(),
			maintainerName: s.strN(),
			name: s.strN(),
			shortName: s.strN(),
			objectStorageS3ForcePathStyle: s.bool(),
			privacyPolicyUrl: s.strN(),
			inquiryUrl: s.strN(),
			repositoryUrl: s.strN(),
			feedbackUrl: s.strN(),
			summalyProxy: s.strN({ deprecated: true, description: '[Deprecated] Use "urlPreviewSummaryProxyUrl" instead.' }),
			themeColor: s.strN(),
			tosUrl: s.strN(),
			uri: s.str(),
			version: s.str(),
			urlPreviewEnabled: s.bool(),
			urlPreviewAllowRedirect: s.bool(),
			urlPreviewTimeout: s.num(),
			urlPreviewMaximumContentLength: s.num(),
			urlPreviewRequireContentLength: s.bool(),
			urlPreviewUserAgent: s.strN(),
			urlPreviewSummaryProxyUrl: s.strN(),
			urlPreviewSensitiveList: s.arr(s.str()),
			federation: s.en(['all', 'specified', 'none']),
			federationHosts: s.arr(s.str()),
			deliverSuspendedSoftware: s.arr(s.obj({ software: s.str(), versionRange: s.str() })),
			singleUserMode: s.bool(),
			ugcVisibilityForVisitor: s.en(['all', 'local', 'none']),
			proxyRemoteFiles: s.bool(),
			signToActivityPubGet: s.bool(),
			allowExternalApRedirect: s.bool(),
			enableRemoteNotesCleaning: s.bool(),
			remoteNotesCleaningExpiryDaysForEachNotes: s.num(),
			remoteNotesCleaningMaxProcessingDurationInMinutes: s.num(),
			showRoleBadgesOfRemoteUsers: s.bool(),
		}),
	}, p.obj({}, []), async (_ps, _me, ctx) => {
		const instance = await ctx.metaService.fetch(true);
		const proxy = await ctx.systemAccountService.fetch('proxy');
		const out = {} as Pick<MiMeta, typeof META_DIRECT_KEYS[number]>;
		for (const k of META_DIRECT_KEYS) {
			copyProp(out, instance, k);
		}

		return {
			...out,
			version: ctx.config.version,
			uri: ctx.config.url,
			tosUrl: instance.termsOfServiceUrl,
			mcaptchaSiteKey: instance.mcaptchaSitekey,
			swPublickey: instance.swPublicKey,
			translatorAvailable: instance.deeplAuthKey != null,
			proxyAccountId: proxy.id,
			policies: { ...DEFAULT_POLICIES, ...instance.policies },
			summalyProxy: instance.urlPreviewSummaryProxyUrl,
		};
	}),
	'admin/update-meta': defineEndpoint({ tags: ['admin'], requireCredential: true, requireAdmin: true, kind: 'write:admin:meta' }, p.obj({
		disableRegistration: p.boolN(),
		pinnedUsers: p.arrN(p.str()),
		hiddenTags: p.arrN(p.str()),
		blockedHosts: p.arrN(p.str()),
		sensitiveWords: p.arrN(p.str()),
		prohibitedWords: p.arrN(p.str()),
		prohibitedWordsForNameOfUser: p.arrN(p.str()),
		themeColor: p.strN({ pattern: '^#[0-9a-fA-F]{6}$' }),
		mascotImageUrl: p.strN(),
		bannerUrl: p.strN(),
		serverErrorImageUrl: p.strN(),
		infoImageUrl: p.strN(),
		notFoundImageUrl: p.strN(),
		iconUrl: p.strN(),
		app192IconUrl: p.strN(),
		app512IconUrl: p.strN(),
		backgroundImageUrl: p.strN(),
		logoImageUrl: p.strN(),
		name: p.strN(),
		shortName: p.strN(),
		description: p.strN(),
		defaultLightTheme: p.strN(),
		defaultDarkTheme: p.strN(),
		clientOptions: {
			type: 'object',
			nullable: false,
			properties: {
				entrancePageStyle: { type: 'string', nullable: false, enum: ['classic', 'simple'] },
				showTimelineForVisitor: { type: 'boolean', nullable: false },
				showActivitiesForVisitor: { type: 'boolean', nullable: false },
			},
		},
		cacheRemoteFiles: p.bool(),
		cacheRemoteSensitiveFiles: p.bool(),
		emailRequiredForSignup: p.bool(),
		approvalRequiredForSignup: p.bool(),
		enableHcaptcha: p.bool(),
		hcaptchaSiteKey: p.strN(),
		hcaptchaSecretKey: p.strN(),
		enableMcaptcha: p.bool(),
		mcaptchaSiteKey: p.strN(),
		mcaptchaInstanceUrl: p.strN(),
		mcaptchaSecretKey: p.strN(),
		enableRecaptcha: p.bool(),
		recaptchaSiteKey: p.strN(),
		recaptchaSecretKey: p.strN(),
		enableTurnstile: p.bool(),
		turnstileSiteKey: p.strN(),
		turnstileSecretKey: p.strN(),
		enableTestcaptcha: p.bool(),
		googleAnalyticsMeasurementId: p.strN(),
		sensitiveMediaDetection: p.en(['none', 'all', 'local', 'remote']),
		sensitiveMediaDetectionSensitivity: p.en(['medium', 'low', 'high', 'veryLow', 'veryHigh']),
		setSensitiveFlagAutomatically: p.bool(),
		enableSensitiveMediaDetectionForVideos: p.bool(),
		sensitiveMediaDetectionApiUrl: p.strN(),
		sensitiveMediaDetectionApiKey: p.strN(),
		sensitiveMediaDetectionTimeout: p.int({ minimum: 1 }),
		sensitiveMediaDetectionMaxImagesPerRequest: p.int({ minimum: 1 }),
		maintainerName: p.strN(),
		maintainerEmail: p.strN(),
		langs: p.arr(p.str()),
		deeplAuthKey: p.strN(),
		deeplIsPro: p.bool(),
		enableEmail: p.bool(),
		email: p.strN(),
		smtpSecure: p.bool(),
		smtpHost: p.strN(),
		smtpPort: p.intN(),
		smtpUser: p.strN(),
		smtpPass: p.strN(),
		enableServiceWorker: p.bool(),
		swPublicKey: p.strN(),
		swPrivateKey: p.strN(),
		tosUrl: p.strN(),
		repositoryUrl: p.strN(),
		feedbackUrl: p.strN(),
		impressumUrl: p.strN(),
		privacyPolicyUrl: p.strN(),
		inquiryUrl: p.strN(),
		useObjectStorage: p.bool(),
		objectStorageBaseUrl: p.strN(),
		objectStorageBucket: p.strN(),
		objectStoragePrefix: p.strN({ pattern: /^[a-zA-Z0-9-._]*$/.source }),
		objectStorageEndpoint: p.strN(),
		objectStorageRegion: p.strN(),
		objectStoragePort: p.intN(),
		objectStorageAccessKey: p.strN(),
		objectStorageSecretKey: p.strN(),
		objectStorageUseSSL: p.bool(),
		objectStorageUseProxy: p.bool(),
		objectStorageSetPublicRead: p.bool(),
		objectStorageS3ForcePathStyle: p.bool(),
		enableIpLogging: p.bool(),
		enableActiveEmailValidation: p.bool(),
		enableVerifymailApi: p.bool(),
		verifymailAuthKey: p.strN(),
		enableTruemailApi: p.bool(),
		truemailInstance: p.strN(),
		truemailAuthKey: p.strN(),
		enableChartsForRemoteUser: p.bool(),
		enableChartsForFederatedInstances: p.bool(),
		enableStatsForFederatedInstances: p.bool(),
		enableServerMachineStats: p.bool(),
		enableIdenticonGeneration: p.bool(),
		clientTelemetrySampleRate: p.num({ minimum: 0, maximum: 1 }),
		clientTelemetryRetentionDays: p.int({ minimum: 1, maximum: 90 }),
		activeEventTab: {
			type: 'object' as const,
			nullable: true,
			properties: {
				id: p.str({ minLength: 1, maxLength: 64 }),
				enabled: p.bool(),
				icon: p.en(['sparkle', 'cake', 'gift', 'confetti'] as const),
				title: p.str({ minLength: 1, maxLength: 120 }),
				localOnly: p.bool(),
			},
			required: ['id', 'enabled', 'icon', 'title', 'localOnly'] as const,
		},
		serverRules: p.arr(p.str()),
		bannedEmailDomains: p.arr(p.str()),
		preservedUsernames: p.arr(p.str()),
		manifestJsonOverride: p.str(),
		enableFanoutTimeline: p.bool(),
		enableFanoutTimelineDbFallback: p.bool(),
		perLocalUserUserTimelineCacheMax: p.int(),
		perRemoteUserUserTimelineCacheMax: p.int(),
		perUserHomeTimelineCacheMax: p.int(),
		perUserListTimelineCacheMax: p.int(),
		enableReactionsBuffering: p.bool(),
		notesPerOneAd: p.int(),
		silencedHosts: p.arrN(p.str()),
		mediaSilencedHosts: p.arrN(p.str()),
		summalyProxy: p.strN({ description: '[Deprecated] Use "urlPreviewSummaryProxyUrl" instead.' }),
		urlPreviewEnabled: p.bool(),
		urlPreviewAllowRedirect: p.bool(),
		urlPreviewTimeout: p.int(),
		urlPreviewMaximumContentLength: p.int(),
		urlPreviewRequireContentLength: p.bool(),
		urlPreviewUserAgent: p.strN(),
		urlPreviewSummaryProxyUrl: p.strN(),
		urlPreviewSensitiveList: p.arrN(p.str()),
		federation: p.en(['all', 'none', 'specified']),
		federationHosts: p.arr(p.str()),
		deliverSuspendedSoftware: p.arr(p.obj({ software: p.str(), versionRange: p.str() }, ['software', 'versionRange'])),
		singleUserMode: p.bool(),
		ugcVisibilityForVisitor: p.en(['all', 'local', 'none']),
		proxyRemoteFiles: p.bool(),
		signToActivityPubGet: p.bool(),
		allowExternalApRedirect: p.bool(),
		enableRemoteNotesCleaning: p.bool(),
		remoteNotesCleaningExpiryDaysForEachNotes: p.num(),
		remoteNotesCleaningMaxProcessingDurationInMinutes: p.num(),
		showRoleBadgesOfRemoteUsers: p.bool(),
	}, []), async (ps, me, ctx) => {
		const set = {} as Partial<MiMeta>;

		if (typeof ps.disableRegistration === 'boolean') set.disableRegistration = ps.disableRegistration;
		for (const k of UPDATE_DIRECT_KEYS) {
			copyDefined(set, ps, k);
		}
		for (const k of UPDATE_FILTER_ARRAY_KEYS) {
			const val = ps[k];
			if (Array.isArray(val)) set[k] = val.filter(Boolean);
		}
		for (const k of UPDATE_EMPTY_TO_NULL_KEYS) {
			const val = ps[k];
			if (val !== undefined) set[k] = val === '' ? null : val;
		}
		if (Array.isArray(ps.blockedHosts)) set.blockedHosts = ps.blockedHosts.filter(Boolean).map(x => x.toLowerCase());
		if (Array.isArray(ps.federationHosts)) set.federationHosts = ps.federationHosts.filter(Boolean).map(x => x.toLowerCase());
		if (Array.isArray(ps.silencedHosts)) set.silencedHosts = dedupHosts(ps.silencedHosts, set.blockedHosts);
		if (Array.isArray(ps.mediaSilencedHosts)) set.mediaSilencedHosts = dedupHosts(ps.mediaSilencedHosts, set.blockedHosts);
		if (ps.clientOptions !== undefined) set.clientOptions = { ...ctx.serverSettings.clientOptions, ...ps.clientOptions };
		if (ps.mcaptchaSiteKey !== undefined) set.mcaptchaSitekey = ps.mcaptchaSiteKey;
		if (ps.googleAnalyticsMeasurementId !== undefined) set.googleAnalyticsMeasurementId = ps.googleAnalyticsMeasurementId || null;
		if (ps.tosUrl !== undefined) set.termsOfServiceUrl = ps.tosUrl;
		if (ps.repositoryUrl !== undefined) set.repositoryUrl = ps.repositoryUrl && URL.canParse(ps.repositoryUrl) ? ps.repositoryUrl : null;
		if (ps.urlPreviewUserAgent !== undefined) {
			set.urlPreviewUserAgent = (ps.urlPreviewUserAgent ?? '').trim() === '' ? null : ps.urlPreviewUserAgent;
		}
		if (ps.summalyProxy !== undefined || ps.urlPreviewSummaryProxyUrl !== undefined) {
			const value = ((ps.urlPreviewSummaryProxyUrl ?? ps.summalyProxy) ?? '').trim();
			set.urlPreviewSummaryProxyUrl = value === '' ? null : value;
		}

		const before = await ctx.metaService.fetch(true);
		await ctx.metaService.update(set);
		const after = await ctx.metaService.fetch(true);

		ctx.moderationLogService.log(me, 'updateServerSettings', { before, after });
	}),
	'admin/client-usage-stats': defineEndpoint({
		tags: ['admin', 'meta'],
		requireCredential: true,
		requireModerator: true,
		kind: 'read:admin:meta',
		res: s.obj({
			online: s.obj({
				ui: s.obj({
					total: s.int(),
					pakki: s.int(),
					classic: s.int(),
					both: s.int(),
				}),
				platform: s.obj({
					total: s.int(),
					web: s.int(),
					pwa: s.int(),
					app: s.int(),
					multi: s.int(),
					pakkiPwa: s.int(),
				}),
			}),
			dau: s.obj({
				ui: s.obj({
					total: s.int(),
					pakki: s.int(),
					classic: s.int(),
					both: s.int(),
				}),
				platform: s.obj({
					total: s.int(),
					web: s.int(),
					pwa: s.int(),
					app: s.int(),
					multi: s.int(),
					pakkiPwa: s.int(),
				}),
			}),
			wau: s.obj({
				ui: s.obj({
					total: s.int(),
					pakki: s.int(),
					classic: s.int(),
					both: s.int(),
				}),
				platform: s.obj({
					total: s.int(),
					web: s.int(),
					pwa: s.int(),
					app: s.int(),
					multi: s.int(),
					pakkiPwa: s.int(),
				}),
			}),
		}),
	}, p.obj({}, []), async (_ps, _me, ctx) => {
		return await ctx.clientUsageStatsService.getStats();
	}),
};
