/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Column, Entity, PrimaryColumn } from 'typeorm';
import { bool, colIdN, en, fkMany, int, intN, jsonb, jsonbN, vc, vcArr, vcN } from './util/columns.js';
import { MiUser } from './User.js';

const PRESERVED_USERNAMES = [
	'admin', 'administrator', 'root', 'system', 'maintainer', 'host', 'mod', 'moderator', 'owner', 'superuser', 'staff',
	'auth', 'i', 'me', 'everyone', 'all', 'mention', 'mentions', 'example', 'user', 'users', 'account', 'accounts',
	'official', 'help', 'helps', 'support', 'supports', 'info', 'information', 'informations', 'announce', 'announces',
	'announcement', 'announcements', 'notice', 'notification', 'notifications', 'dev', 'developer', 'developers', 'tech', 'misskey',
];

export type ActiveEventTabMeta = {
	id: string;
	enabled: boolean;
	icon: 'sparkle' | 'cake' | 'gift' | 'confetti';
	title: string;
	localOnly: boolean;
};

@Entity('meta')
export class MiMeta {
	@PrimaryColumn({ type: 'varchar', length: 32 }) public id: string;
	@colIdN() public rootUserId: MiUser['id'] | null;
	@fkMany(() => MiUser, { onDelete: 'SET NULL', nullable: true }, false) public rootUser: MiUser | null;
	@vcN(1024) public name: string | null;
	@vcN(64) public shortName: string | null;
	@vcN(1024) public description: string | null;
	@vcN(1024) public maintainerName: string | null;
	@vcN(1024) public maintainerEmail: string | null;
	@bool(true) public disableRegistration: boolean;
	@vcArr(1024) public langs: string[];
	@vcArr(1024) public pinnedUsers: string[];
	@vcArr(1024) public hiddenTags: string[];
	@vcArr(1024) public blockedHosts: string[];
	@vcArr(1024) public sensitiveWords: string[];
	@vcArr(1024) public prohibitedWords: string[];
	@vcArr(1024) public prohibitedWordsForNameOfUser: string[];
	@vcArr(1024) public silencedHosts: string[];
	@vcArr(1024) public mediaSilencedHosts: string[];
	@vcN(1024) public themeColor: string | null;
	@vcN(1024) public mascotImageUrl: string | null;
	@vcN(1024) public bannerUrl: string | null;
	@vcN(1024) public backgroundImageUrl: string | null;
	@vcN(1024) public logoImageUrl: string | null;
	@vcN(1024) public iconUrl: string | null;
	@vcN(1024) public app192IconUrl: string | null;
	@vcN(1024) public app512IconUrl: string | null;
	@vcN(1024) public serverErrorImageUrl: string | null;
	@vcN(1024) public notFoundImageUrl: string | null;
	@vcN(1024) public infoImageUrl: string | null;
	@bool(false) public cacheRemoteFiles: boolean;
	@bool(true) public cacheRemoteSensitiveFiles: boolean;
	@bool(false) public emailRequiredForSignup: boolean;
	@bool(false) public approvalRequiredForSignup: boolean;
	@bool(false) public enableHcaptcha: boolean;
	@vcN(1024) public hcaptchaSiteKey: string | null;
	@vcN(1024) public hcaptchaSecretKey: string | null;
	@bool(false) public enableMcaptcha: boolean;
	@vcN(1024) public mcaptchaSitekey: string | null;
	@vcN(1024) public mcaptchaSecretKey: string | null;
	@vcN(1024) public mcaptchaInstanceUrl: string | null;
	@bool(false) public enableRecaptcha: boolean;
	@vcN(1024) public recaptchaSiteKey: string | null;
	@vcN(1024) public recaptchaSecretKey: string | null;
	@bool(false) public enableTurnstile: boolean;
	@vcN(1024) public turnstileSiteKey: string | null;
	@vcN(1024) public turnstileSecretKey: string | null;
	@bool(false) public enableTestcaptcha: boolean;
	@en(['none', 'all', 'local', 'remote'], { default: 'none' }) public sensitiveMediaDetection: 'none' | 'all' | 'local' | 'remote';
	@en(['medium', 'low', 'high', 'veryLow', 'veryHigh'], { default: 'medium' }) public sensitiveMediaDetectionSensitivity: 'medium' | 'low' | 'high' | 'veryLow' | 'veryHigh';
	@bool(false) public setSensitiveFlagAutomatically: boolean;
	@bool(false) public enableSensitiveMediaDetectionForVideos: boolean;
	@vcN(1024) public sensitiveMediaDetectionApiUrl: string | null;
	@vcN(1024) public sensitiveMediaDetectionApiKey: string | null;
	@int(60000) public sensitiveMediaDetectionTimeout: number;
	@int(4) public sensitiveMediaDetectionMaxImagesPerRequest: number;
	@bool(false) public enableEmail: boolean;
	@vcN(1024) public email: string | null;
	@bool(false) public smtpSecure: boolean;
	@vcN(1024) public smtpHost: string | null;
	@intN() public smtpPort: number | null;
	@vcN(1024) public smtpUser: string | null;
	@vcN(1024) public smtpPass: string | null;
	@bool(false) public enableServiceWorker: boolean;
	@vcN(1024) public swPublicKey: string | null;
	@vcN(1024) public swPrivateKey: string | null;
	@vcN(1024) public deeplAuthKey: string | null;
	@bool(false) public deeplIsPro: boolean;
	@vcN(1024) public termsOfServiceUrl: string | null;
	@vcN(1024, { default: 'https://github.com/misskey-dev/misskey' }) public repositoryUrl: string | null;
	@vcN(1024, { default: 'https://github.com/misskey-dev/misskey/issues/new' }) public feedbackUrl: string | null;
	@vcN(1024) public impressumUrl: string | null;
	@vcN(1024) public privacyPolicyUrl: string | null;
	@vcN(1024) public inquiryUrl: string | null;
	@vcN(8192) public defaultLightTheme: string | null;
	@vcN(8192) public defaultDarkTheme: string | null;
	@bool(false) public useObjectStorage: boolean;
	@vcN(1024) public objectStorageBucket: string | null;
	@vcN(1024) public objectStoragePrefix: string | null;
	@vcN(1024) public objectStorageBaseUrl: string | null;
	@vcN(1024) public objectStorageEndpoint: string | null;
	@vcN(1024) public objectStorageRegion: string | null;
	@vcN(1024) public objectStorageAccessKey: string | null;
	@vcN(1024) public objectStorageSecretKey: string | null;
	@intN() public objectStoragePort: number | null;
	@bool(true) public objectStorageUseSSL: boolean;
	@bool(true) public objectStorageUseProxy: boolean;
	@bool(false) public objectStorageSetPublicRead: boolean;
	@bool(true) public objectStorageS3ForcePathStyle: boolean;
	@bool(false) public enableIpLogging: boolean;
	@bool(true) public enableActiveEmailValidation: boolean;
	@bool(false) public enableVerifymailApi: boolean;
	@vcN(1024) public verifymailAuthKey: string | null;
	@bool(false) public enableTruemailApi: boolean;
	@vcN(1024) public truemailInstance: string | null;
	@vcN(1024) public truemailAuthKey: string | null;
	@bool(true) public enableChartsForRemoteUser: boolean;
	@bool(true) public enableChartsForFederatedInstances: boolean;
	@bool(true) public enableStatsForFederatedInstances: boolean;
	@bool(false) public enableServerMachineStats: boolean;
	@bool(true) public enableIdenticonGeneration: boolean;
	@jsonbN() public activeEventTab: ActiveEventTabMeta | null;
	@jsonb({}) public policies: Record<string, any>;
	@vcArr(280) public serverRules: string[];
	@vc(8192, { default: '{}' }) public manifestJsonOverride: string;
	@vcArr(1024) public bannedEmailDomains: string[];
	@vc(1024, { array: true, default: PRESERVED_USERNAMES }) public preservedUsernames: string[];
	@bool(true) public enableFanoutTimeline: boolean;
	@bool(true) public enableFanoutTimelineDbFallback: boolean;
	@int(300) public perLocalUserUserTimelineCacheMax: number;
	@int(100) public perRemoteUserUserTimelineCacheMax: number;
	@int(300) public perUserHomeTimelineCacheMax: number;
	@int(300) public perUserListTimelineCacheMax: number;
	@bool(false) public enableReactionsBuffering: boolean;
	@int(0) public notesPerOneAd: number;
	@bool(true) public urlPreviewEnabled: boolean;
	@bool(true) public urlPreviewAllowRedirect: boolean;
	@int(10000) public urlPreviewTimeout: number;
	@Column('bigint', { default: 1024 * 1024 * 10 }) public urlPreviewMaximumContentLength: number;
	@bool(false) public urlPreviewRequireContentLength: boolean;
	@vcN(1024) public urlPreviewSummaryProxyUrl: string | null;
	@vcN(1024, { default: null }) public urlPreviewUserAgent: string | null;
	@vcArr(3072) public urlPreviewSensitiveList: string[];
	@vc(128, { default: 'none' }) public federation: 'all' | 'specified' | 'none';
	@vcArr(1024) public federationHosts: string[];
	@vc(128, { default: 'local' }) public ugcVisibilityForVisitor: 'all' | 'local' | 'none';
	@vcN(64) public googleAnalyticsMeasurementId: string | null;
	@jsonb([]) public deliverSuspendedSoftware: SoftwareSuspension[];
	@bool(false) public singleUserMode: boolean;
	@bool(true) public proxyRemoteFiles: boolean;
	@bool(true) public signToActivityPubGet: boolean;
	@bool(true) public allowExternalApRedirect: boolean;
	@bool(false) public enableRemoteNotesCleaning: boolean;
	@int(60) public remoteNotesCleaningMaxProcessingDurationInMinutes: number;
	@int(90) public remoteNotesCleaningExpiryDaysForEachNotes: number;
	@Column('double precision', { default: 1.0 }) public clientTelemetrySampleRate: number;
	@int(30) public clientTelemetryRetentionDays: number;
	@bool(false) public showRoleBadgesOfRemoteUsers: boolean;
	@jsonb({}) public clientOptions: {
		entrancePageStyle: 'classic' | 'simple';
		showTimelineForVisitor: boolean;
		showActivitiesForVisitor: boolean;
	};
}

export type SoftwareSuspension = { software: string; versionRange: string };
