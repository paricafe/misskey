/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { s } from '@/misc/schema-dsl.js';

export const packedMetaLiteSchema = s.obj({
	maintainerName: s.strN(),
	maintainerEmail: s.strN(),
	version: s.str(),
	providesTarball: s.bool(),
	name: s.strN(),
	shortName: s.strN(),
	uri: s.url({ example: 'https://misskey.example.com' }),
	description: s.strN(),
	langs: s.arr(s.str()),
	tosUrl: s.strN(),
	repositoryUrl: s.strN({ default: 'https://github.com/misskey-dev/misskey' }),
	feedbackUrl: s.strN({ default: 'https://github.com/misskey-dev/misskey/issues/new' }),
	defaultDarkTheme: s.strN(),
	defaultLightTheme: s.strN(),
	clientOptions: { ref: 'MetaClientOptions' },
	disableRegistration: s.bool(),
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
	mascotImageUrl: s.str({ default: '/assets/ai.png' }),
	bannerUrl: s.strN(),
	serverErrorImageUrl: s.strN(),
	infoImageUrl: s.strN(),
	notFoundImageUrl: s.strN(),
	iconUrl: s.strN(),
	maxNoteTextLength: s.num(),
	ads: s.arr(s.obj({
			id: s.id({ example: 'xxxxxxxxxx' }),
			url: s.url(),
			place: s.str(),
			ratio: s.num(),
			imageUrl: s.url(),
			dayOfWeek: s.int(),
			isSensitive: s.boolO(),
		})),
	notesPerOneAd: s.num({ default: 0 }),
	enableEmail: s.bool(),
	enableServiceWorker: s.bool(),
	translatorAvailable: s.bool(),
	sentryForFrontend: s.objN({
		options: s.obj({ dsn: s.str() }, { additionalProperties: true }),
		vueIntegration: { type: 'object', optional: true, nullable: true, additionalProperties: true },
		browserTracingIntegration: { type: 'object', optional: true, nullable: true, additionalProperties: true },
		replayIntegration: { type: 'object', optional: true, nullable: true, additionalProperties: true },
	}),
	mediaProxy: s.str(),
	enableUrlPreview: s.bool(),
	backgroundImageUrl: s.strN(),
	impressumUrl: s.strN(),
	logoImageUrl: s.strN(),
	privacyPolicyUrl: s.strN(),
	inquiryUrl: s.strN(),
	serverRules: s.arr({ type: 'string' }),
	themeColor: s.strN(),
	policies: s.ref("RolePolicies"),
	noteSearchableScope: s.en(['local', 'global'], { default: 'local' }),
	maxFileSize: s.num(),
	federation: s.en(['all', 'specified', 'none']),
});

export const packedMetaDetailedOnlySchema = s.obj({
	features: s.objO({
		registration: s.bool(),
		emailRequiredForSignup: s.bool(),
		localTimeline: s.bool(),
		globalTimeline: s.bool(),
		hcaptcha: s.bool(),
		turnstile: s.bool(),
		recaptcha: s.bool(),
		objectStorage: s.bool(),
		serviceWorker: s.bool(),
		miauth: s.boolO({ default: true }),
	}),
	proxyAccountName: s.strN(),
	requireSetup: s.bool({ example: false }),
	cacheRemoteFiles: s.bool(),
	cacheRemoteSensitiveFiles: s.bool(),
});

export const packedMetaDetailedSchema = {
	type: 'object',
	allOf: [{ type: 'object', ref: 'MetaLite' }, { type: 'object', ref: 'MetaDetailedOnly' }],
} as const;

export const packedMetaClientOptionsSchema = s.obj({
	entrancePageStyle: s.en(['classic', 'simple']),
	showTimelineForVisitor: s.bool(),
	showActivitiesForVisitor: s.bool(),
});
