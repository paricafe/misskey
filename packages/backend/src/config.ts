/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { load as loadYaml } from 'js-yaml';
import type { FastifyServerOptions } from 'fastify';
import type * as Sentry from '@sentry/node';
import type * as SentryVue from '@sentry/vue';
import type { RedisOptions as IoRedisRedisOptions } from 'ioredis';
import type { RedisOptions as BullMqRedisOptions } from 'bullmq';
import type { AccessLogConfiguration, LogFormat, LogLevelSetting } from './logging/types.js';

export type FulltextSearchProvider = 'sqlLike' | 'sqlPgroonga' | 'meilisearch';

type RedisFields = { host: string; port: number; family?: number; pass: string; db?: number; prefix?: string };
type RedisSource = Partial<IoRedisRedisOptions & BullMqRedisOptions> & RedisFields;
type RedisResolved = IoRedisRedisOptions & BullMqRedisOptions & RedisFields;
type DbConn = { host: string; port: number; db: string; user: string; pass: string };
type MeilisearchCfg = { host: string; port: string; apiKey: string; ssl?: boolean; index: string; scope?: 'local' | 'global' | string[] };
type SentryBackendCfg = { options: Partial<Sentry.NodeOptions>; enableNodeProfiling: boolean; disabledIntegrations?: string[] };
type SentryFrontendCfg = {
	options: Partial<SentryVue.BrowserOptions> & { dsn: string };
	vueIntegration?: SentryVue.VueIntegrationOptions | null;
	browserTracingIntegration?: Parameters<typeof SentryVue.browserTracingIntegration>[0] | null;
	replayIntegration?: Parameters<typeof SentryVue.replayIntegration>[0] | null;
};
type LoggingCfg = {
	format?: LogFormat; level?: LogLevelSetting; domains?: Record<string, LogLevelSetting> | null;
	access?: AccessLogConfiguration; sql?: { disableQueryTruncation?: boolean; enableQueryParamLogging?: boolean };
};
type PassThroughFields = {
	socket: string | undefined; chmodSocket: string | undefined; disableHsts: boolean | undefined; hstsPreload: boolean | undefined;
	dbReplications: boolean | undefined; dbSlaves: DbConn[] | undefined; fulltextSearch?: { provider?: FulltextSearchProvider };
	meilisearch: MeilisearchCfg | undefined; proxy: string | undefined; proxySmtp: string | undefined;
	proxyBypassHosts: string[] | undefined; allowedPrivateNetworks: string[] | undefined; clusterLimit: number | undefined;
	outgoingAddress: string | undefined; outgoingAddressFamily: 'ipv4' | 'ipv6' | 'dual' | undefined;
	deliverJobConcurrency: number | undefined; inboxJobConcurrency: number | undefined; relationshipJobConcurrency: number | undefined;
	deliverJobPerSec: number | undefined; inboxJobPerSec: number | undefined; relationshipJobPerSec: number | undefined;
	deliverJobMaxAttempts: number | undefined; inboxJobMaxAttempts: number | undefined;
	sentryForBackend: SentryBackendCfg | undefined; sentryForFrontend: SentryFrontendCfg | undefined;
	setupPassword: string | undefined; logging?: LoggingCfg;
	avatarDecorationAllowedHosts: string[] | undefined; import: { downloadTimeout: number; maxFileSize: number } | undefined;
};

type Source = Partial<PassThroughFields> & {
	url?: string; port?: number; trustProxy?: FastifyServerOptions['trustProxy'];
	enableIpRateLimit?: boolean; enableMastodonApi?: boolean; publishTarballInsteadOfProvideRepositoryUrl?: boolean;
	db: { host: string; port: number; db?: string; user?: string; pass?: string; disableCache?: boolean; extra?: Record<string, string> };
	redis: RedisSource; redisForPubsub?: RedisSource; redisForJobQueue?: RedisSource;
	redisForTimelines?: RedisSource; redisForReactions?: RedisSource;
	maxFileSize?: number; threadPoolSize?: number; id: string; mediaProxy?: string; videoThumbnailGenerator?: string;
	perChannelMaxNoteCacheCount?: number; perUserNotificationsMaxCount?: number; deactivateAntennaThreshold?: number; pidFile: string;
};

export type Config = PassThroughFields & {
	url: string; port: number; trustProxy: NonNullable<FastifyServerOptions['trustProxy']>;
	enableIpRateLimit: boolean; enableMastodonApi: boolean; publishTarballInsteadOfProvideRepositoryUrl: boolean;
	db: DbConn & { disableCache?: boolean; extra?: Record<string, string> };
	maxFileSize: number; threadPoolSize: number; id: string; pidFile: string;
	version: string; host: string; hostname: string; scheme: string; wsScheme: string;
	apiUrl: string; wsUrl: string; authUrl: string; driveUrl: string; userAgent: string;
	frontendManifestExists: boolean; frontendEmbedManifestExists: boolean; pakkiManifestExists: boolean; rootDir: string;
	mediaProxy: string; externalMediaProxyEnabled: boolean; videoThumbnailGenerator: string | null;
	redis: RedisResolved; redisForPubsub: RedisResolved; redisForJobQueue: RedisResolved;
	redisForTimelines: RedisResolved; redisForReactions: RedisResolved;
	perChannelMaxNoteCacheCount: number; perUserNotificationsMaxCount: number; deactivateAntennaThreshold: number;
};

let rootDir = dirname(fileURLToPath(import.meta.url));
while (!fs.existsSync(resolve(rootDir, 'packages'))) {
	const parentDir = dirname(rootDir);
	if (parentDir === rootDir) throw new Error('Cannot find root directory');
	rootDir = parentDir;
}

const configDir = resolve(rootDir, '.config');
const projectBuiltDir = resolve(rootDir, 'built');
export const path = process.env.MISSKEY_CONFIG_YML ? resolve(configDir, process.env.MISSKEY_CONFIG_YML)
	: resolve(configDir, process.env.NODE_ENV === 'test' ? 'test.yml' : 'default.yml');

const convertRedis = (o: RedisSource, host: string): RedisResolved => ({
	...o, password: o.pass, prefix: o.prefix ?? host, family: o.family ?? 0, keyPrefix: `${o.prefix ?? host}:`, db: o.db ?? 0,
	protocol: o.protocol ?? 2,
});

function validateJobConcurrency(key: string, value: number | undefined) {
	if (value == null) return undefined;
	if (typeof value !== 'number' || !Number.isFinite(value) || value < 1) {
		throw new Error(`${key}=${JSON.stringify(value)} is invalid. It must be a finite number greater than or equal to 1.`);
	}
	return value;
}

const stripTrailingSlash = (s?: string | null) => (s ? (s.endsWith('/') ? s.slice(0, -1) : s) : null);

export function loadConfig(): Config {
	const meta = JSON.parse(fs.readFileSync(resolve(projectBuiltDir, 'meta.json'), 'utf-8'));
	const config = loadYaml(fs.readFileSync(path, 'utf-8')) as Source;
	const rawUrl = config.url ?? process.env.MISSKEY_URL ?? '';
	let url: URL;
	try { url = new URL(rawUrl); } catch { throw new Error(`url="${rawUrl}" is not a valid URL.`); }

	const { host, hostname, origin } = url;
	const scheme = url.protocol.replace(/:$/, '');
	const wsScheme = scheme.replace('http', 'ws');
	const externalMediaProxy = stripTrailingSlash(config.mediaProxy);
	const internalMediaProxy = `${scheme}://${host}/proxy`;
	const redis = convertRedis(config.redis, host);
	const r = (src?: RedisSource) => (src ? convertRedis(src, host) : redis);

	return {
		version: meta.version,
		publishTarballInsteadOfProvideRepositoryUrl: !!config.publishTarballInsteadOfProvideRepositoryUrl,
		setupPassword: config.setupPassword, url: origin,
		port: config.port ?? parseInt(process.env.PORT ?? '', 10),
		socket: config.socket,
		trustProxy: config.trustProxy ?? ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '127.0.0.1/32', '::1/128', 'fc00::/7'],
		chmodSocket: config.chmodSocket, disableHsts: config.disableHsts, hstsPreload: config.hstsPreload ?? false,
		enableIpRateLimit: config.enableIpRateLimit ?? true, enableMastodonApi: config.enableMastodonApi ?? true,
		host, hostname, scheme, wsScheme,
		wsUrl: `${wsScheme}://${host}`, apiUrl: `${scheme}://${host}/api`, authUrl: `${scheme}://${host}/auth`, driveUrl: `${scheme}://${host}/files`,
		db: { ...config.db, db: config.db.db ?? process.env.DATABASE_DB ?? '', user: config.db.user ?? process.env.DATABASE_USER ?? '', pass: config.db.pass ?? process.env.DATABASE_PASSWORD ?? '' },
		dbReplications: config.dbReplications, dbSlaves: config.dbSlaves,
		fulltextSearch: config.fulltextSearch, meilisearch: config.meilisearch,
		redis, redisForPubsub: r(config.redisForPubsub), redisForJobQueue: r(config.redisForJobQueue),
		redisForTimelines: r(config.redisForTimelines), redisForReactions: r(config.redisForReactions),
		sentryForBackend: config.sentryForBackend, sentryForFrontend: config.sentryForFrontend,
		id: config.id, proxy: config.proxy, proxySmtp: config.proxySmtp, proxyBypassHosts: config.proxyBypassHosts,
		allowedPrivateNetworks: config.allowedPrivateNetworks, maxFileSize: config.maxFileSize ?? 262144000,
		clusterLimit: config.clusterLimit, threadPoolSize: config.threadPoolSize ?? 1,
		outgoingAddress: config.outgoingAddress, outgoingAddressFamily: config.outgoingAddressFamily,
		deliverJobConcurrency: validateJobConcurrency('deliverJobConcurrency', config.deliverJobConcurrency),
		inboxJobConcurrency: validateJobConcurrency('inboxJobConcurrency', config.inboxJobConcurrency),
		relationshipJobConcurrency: validateJobConcurrency('relationshipJobConcurrency', config.relationshipJobConcurrency),
		deliverJobPerSec: config.deliverJobPerSec, inboxJobPerSec: config.inboxJobPerSec, relationshipJobPerSec: config.relationshipJobPerSec,
		deliverJobMaxAttempts: config.deliverJobMaxAttempts, inboxJobMaxAttempts: config.inboxJobMaxAttempts,
		mediaProxy: externalMediaProxy ?? internalMediaProxy,
		externalMediaProxyEnabled: externalMediaProxy !== null && externalMediaProxy !== internalMediaProxy,
		videoThumbnailGenerator: stripTrailingSlash(config.videoThumbnailGenerator),
		userAgent: `Misskey/${meta.version} (${config.url})`,
		frontendManifestExists: fs.existsSync(resolve(projectBuiltDir, '_frontend_vite_/manifest.json')),
		frontendEmbedManifestExists: fs.existsSync(resolve(projectBuiltDir, '_frontend_embed_vite_/manifest.json')),
		pakkiManifestExists: fs.existsSync(resolve(projectBuiltDir, '_pakki_vite_/manifest.json')),
		rootDir,
		perChannelMaxNoteCacheCount: config.perChannelMaxNoteCacheCount ?? 1000,
		perUserNotificationsMaxCount: config.perUserNotificationsMaxCount ?? 500,
		deactivateAntennaThreshold: config.deactivateAntennaThreshold ?? 1000 * 60 * 60 * 24 * 7,
		pidFile: config.pidFile, avatarDecorationAllowedHosts: config.avatarDecorationAllowedHosts,
		import: config.import, logging: config.logging,
	};
}
