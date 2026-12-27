/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { promises as fsp } from 'node:fs';
import { languages } from 'i18n/const';
import { Inject, Injectable, OnApplicationShutdown, Optional } from '@nestjs/common';
import type * as Redis from 'ioredis';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import type { GlobalEvents } from '@/core/GlobalEventService.js';
import { MetaEntityService } from '@/core/entities/MetaEntityService.js';
import { htmlToPlainText } from '@/misc/html-to-plain-text.js';
import { htmlSafeJsonStringify } from '@/misc/json-stringify-html-safe.js';
import { subscribeInternalEvent } from '@/misc/redis-pubsub-bus.js';
import { BasePage } from './views/base.js';
import type { Config } from '@/config.js';
import type { MiMeta } from '@/models/Meta.js';
import type { FastifyReply } from 'fastify';
import type { Manifest, ManifestChunk } from 'vite';
import type { CommonData, ViteFiles } from './views/_.js';

const readText = (p: string) => fsp.readFile(p, 'utf-8').catch(() => null);
const BASE_SHELL_CACHE_TTL_MS = 5 * 60 * 1000;
const BOOT_SHELL_STATE_REDIS_KEY = 'pari:bootShell:current';
const BOOT_SHELL_STATE_REDIS_TTL_SEC = 24 * 60 * 60;
const BOOT_SHELL_STATE_LUA = `
local raw = redis.call('GET', KEYS[1])
local curDigest = nil
local curTs = 0
if raw then
	local ok, decoded = pcall(cjson.decode, raw)
	if ok and type(decoded) == 'table' then
		curDigest = decoded.contentDigest
		curTs = tonumber(decoded.generatedAt) or 0
	end
end
local ttl = tonumber(ARGV[3]) or 86400
if curDigest == ARGV[1] and curTs > 0 then
	redis.call('EXPIRE', KEYS[1], ttl)
	return tostring(curTs)
end
local candidate = tonumber(ARGV[2]) or 0
local nextTs = math.max(curTs + 1, candidate)
local nextRaw = cjson.encode({ contentDigest = ARGV[1], generatedAt = nextTs })
redis.call('SET', KEYS[1], nextRaw, 'EX', ttl)
return tostring(nextTs)
`;

function extractNormalizedEtagToken(raw: string): string | null {
	let token = raw.trim();
	if (token.startsWith('W/') || token.startsWith('w/')) {
		token = token.slice(2).trim();
	}
	if (token.length < 2 || !token.startsWith('"') || !token.endsWith('"')) {
		return null;
	}
	return token.slice(1, -1);
}

export function matchesIfNoneMatch(headerValue: string | string[] | undefined, currentEtag: string): boolean {
	if (!headerValue) return false;
	const target = extractNormalizedEtagToken(currentEtag);
	if (target === null) return false;
	const raw = Array.isArray(headerValue) ? headerValue.join(',') : headerValue;
	const parts = raw.split(',');
	for (let i = 0; i < parts.length; i++) {
		const trimmed = parts[i]!.trim();
		if (trimmed === '*') return true;
		const candidate = extractNormalizedEtagToken(trimmed);
		if (candidate !== null && candidate === target) return true;
	}
	return false;
}

export type CachedBaseShell = {
	html: string;
	etag: string;
	generatedAt: number;
};

@Injectable()
export class HtmlTemplateService implements OnApplicationShutdown {
	private frontendAssetsLoaded = false;
	private frontendAssetsPromise: Promise<void> | null = null;
	private baseShellCache: (CachedBaseShell & { fingerprint: string; contentDigest: string; checkedAt: number }) | null = null;
	private lastShellIdentity: { contentDigest: string; generatedAt: number } | null = null;
	private baseShellGeneration = 0;
	private inFlightBaseShell: { generation: number; fingerprint: string; promise: Promise<CachedBaseShell> } | null = null;
	private unsubscribeInternal: (() => void) | undefined;
	private readonly frontendViteBuilt: string;
	private readonly frontendEmbedViteBuilt: string;
	private readonly pakkiViteBuilt: string;
	public frontendViteFiles: ViteFiles | null = null;
	public frontendBootloaderJs: string | null = null;
	public frontendBootloaderThemeJs: string | null = null;
	public frontendBootloaderCss: string | null = null;
	public frontendEmbedViteFiles: ViteFiles | null = null;
	public frontendEmbedBootloaderJs: string | null = null;
	public frontendEmbedBootloaderCss: string | null = null;
	public pakkiViteFiles: ViteFiles | null = null;

	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.meta) private meta: MiMeta,
		private metaEntityService: MetaEntityService,
		@Optional() @Inject(DI.redisForSub) private redisForSub?: Redis.Redis,
		@Optional() @Inject(DI.redis) private redis?: Redis.Redis,
	) {
		this.frontendViteBuilt = resolve(this.config.rootDir, 'built/_frontend_vite_');
		this.frontendEmbedViteBuilt = resolve(this.config.rootDir, 'built/_frontend_embed_vite_');
		this.pakkiViteBuilt = resolve(this.config.rootDir, 'built/_pakki_vite_');
		if (this.redisForSub) {
			this.unsubscribeInternal = subscribeInternalEvent(this.redisForSub, this.onInternalEvent);
		}
	}

	@bindThis
	private onInternalEvent(event: GlobalEvents['internal']['payload']): void {
		if (event.type === 'metaUpdated' || event.type === 'adUpdated') {
			this.invalidateBaseShellCache();
		}
	}

	@bindThis
	public invalidateBaseShellCache(): void {
		this.baseShellGeneration += 1;
		this.baseShellCache = null;
		this.inFlightBaseShell = null;
	}

	private computeBaseShellFingerprint(): string {
		const m = this.meta;
		return JSON.stringify([
			this.config.version,
			this.config.url,
			m.name,
			m.shortName,
			m.description,
			m.maintainerName,
			m.maintainerEmail,
			m.langs,
			m.bannerUrl,
			m.iconUrl,
			m.app512IconUrl,
			m.themeColor,
			m.mascotImageUrl,
			m.backgroundImageUrl,
			m.logoImageUrl,
			m.serverErrorImageUrl,
			m.infoImageUrl,
			m.notFoundImageUrl,
			m.termsOfServiceUrl,
			m.repositoryUrl,
			m.feedbackUrl,
			m.impressumUrl,
			m.privacyPolicyUrl,
			m.inquiryUrl,
			m.disableRegistration,
			m.emailRequiredForSignup,
			m.approvalRequiredForSignup,
			m.enableHcaptcha,
			m.hcaptchaSiteKey,
			m.enableMcaptcha,
			m.mcaptchaSitekey,
			m.mcaptchaInstanceUrl,
			m.enableRecaptcha,
			m.recaptchaSiteKey,
			m.enableTurnstile,
			m.turnstileSiteKey,
			m.enableTestcaptcha,
			m.googleAnalyticsMeasurementId,
			m.defaultLightTheme,
			m.defaultDarkTheme,
			m.federation,
			m.swPublicKey,
			m.enableServiceWorker,
			m.enableEmail,
			m.notesPerOneAd,
			m.urlPreviewEnabled,
			m.cacheRemoteFiles,
			m.cacheRemoteSensitiveFiles,
			m.rootUserId,
			m.deeplAuthKey != null,
			m.clientTelemetrySampleRate,
			m.activeEventTab,
			m.clientOptions,
			m.policies,
			m.serverRules,
			this.config.mediaProxy,
			this.config.maxFileSize,
			this.config.sentryForFrontend ?? null,
			this.config.publishTarballInsteadOfProvideRepositoryUrl,
		]);
	}

	@bindThis
	private collectViteAssetFiles(manifest: Manifest): ViteFiles {
		const entryFile = Object.values(manifest).find(chunk => chunk.isEntry && chunk.name === 'entry')
			?? Object.values(manifest).find(chunk => chunk.isEntry && chunk.name !== 'i18n');
		if (!entryFile) return { entryJs: null, css: [], modulePreloads: [] };

		const cssFiles = new Set<string>(entryFile.css ?? []);
		const modulePreloads = new Set<string>();

		const collectImports = (chunk: ManifestChunk) => {
			for (const importId of chunk.imports ?? []) {
				const imported = manifest[importId];
				if (!imported || imported === entryFile || modulePreloads.has(imported.file)) continue;
				if (imported.name === 'i18n') continue;

				if (imported.file) modulePreloads.add(imported.file);
				for (const css of imported.css ?? []) cssFiles.add(css);
				collectImports(imported);
			}
		};

		collectImports(entryFile);

		const mainBootChunk = manifest['src/boot/main-boot.ts'];
		if (mainBootChunk && mainBootChunk !== entryFile && !modulePreloads.has(mainBootChunk.file)) {
			if (mainBootChunk.file) modulePreloads.add(mainBootChunk.file);
			for (const css of mainBootChunk.css ?? []) cssFiles.add(css);
			collectImports(mainBootChunk);
		}

		return {
			entryJs: entryFile.file,
			css: [...cssFiles],
			modulePreloads: [...modulePreloads],
		};
	}

	private async loadManifestFiles(enabled: unknown, dir: string): Promise<ViteFiles | null> {
		if (!enabled) return null;
		const content = await readText(resolve(dir, 'manifest.json'));
		if (content == null) return null;
		try {
			return this.collectViteAssetFiles(JSON.parse(content) as Manifest);
		} catch {
			return null;
		}
	}

	@bindThis
	private async prepareFrontendAssets() {
		if (this.frontendAssetsLoaded) return;
		if (this.frontendAssetsPromise != null) return this.frontendAssetsPromise;

		const loading = (async () => {
			const pakkiEnabled = Boolean(this.config.pakkiManifestExists);
			const [bootJs, bootThemeJs, bootCss, embedBootJs, embedBootCss, feFiles, embedFiles, pakkiFiles] = await Promise.all([
				readText(resolve(this.frontendViteBuilt, 'loader/boot.js')),
				readText(resolve(this.frontendViteBuilt, 'loader/theme.js')),
				readText(resolve(this.frontendViteBuilt, 'loader/style.css')),
				readText(resolve(this.frontendEmbedViteBuilt, 'loader/boot.js')),
				readText(resolve(this.frontendEmbedViteBuilt, 'loader/style.css')),
				this.loadManifestFiles(this.config.frontendManifestExists, this.frontendViteBuilt),
				this.loadManifestFiles(this.config.frontendEmbedManifestExists, this.frontendEmbedViteBuilt),
				this.loadManifestFiles(pakkiEnabled, this.pakkiViteBuilt),
			]);
			if (feFiles) this.frontendViteFiles = feFiles;
			if (bootJs != null) this.frontendBootloaderJs = bootJs;
			if (bootThemeJs != null) this.frontendBootloaderThemeJs = bootThemeJs;
			if (bootCss != null) this.frontendBootloaderCss = bootCss;
			if (embedFiles) this.frontendEmbedViteFiles = embedFiles;
			if (embedBootJs != null) this.frontendEmbedBootloaderJs = embedBootJs;
			if (embedBootCss != null) this.frontendEmbedBootloaderCss = embedBootCss;
			if (pakkiFiles) this.pakkiViteFiles = pakkiFiles;

			const feReady = !this.config.frontendManifestExists || (this.frontendViteFiles != null && this.frontendBootloaderJs != null && this.frontendBootloaderCss != null);
			const embedReady = !this.config.frontendEmbedManifestExists || (this.frontendEmbedViteFiles != null && this.frontendEmbedBootloaderJs != null && this.frontendEmbedBootloaderCss != null);
			if (feReady && embedReady && (!pakkiEnabled || this.pakkiViteFiles != null)) this.frontendAssetsLoaded = true;
		})();

		this.frontendAssetsPromise = loading;
		try {
			await loading;
		} finally {
			if (this.frontendAssetsPromise === loading) this.frontendAssetsPromise = null;
		}
	}

	@bindThis
	public async getCommonData(): Promise<CommonData> {
		await this.prepareFrontendAssets();
		return {
			version: this.config.version,
			config: this.config,
			langs: [...languages],
			instanceName: this.meta.name ?? 'Misskey',
			icon: this.meta.iconUrl,
			appleTouchIcon: this.meta.app512IconUrl,
			themeColor: this.meta.themeColor,
			serverErrorImageUrl: this.meta.serverErrorImageUrl ?? 'https://xn--931a.moe/assets/error.jpg',
			infoImageUrl: this.meta.infoImageUrl ?? 'https://xn--931a.moe/assets/info.jpg',
			notFoundImageUrl: this.meta.notFoundImageUrl ?? 'https://xn--931a.moe/assets/not-found.jpg',
			instanceUrl: this.config.url,
			metaJson: htmlSafeJsonStringify(await this.metaEntityService.packDetailed(this.meta)),
			now: Date.now(),
			federationEnabled: this.meta.federation !== 'none',
			frontendViteFiles: this.frontendViteFiles,
			frontendBootloaderJs: this.frontendBootloaderJs,
			frontendBootloaderThemeJs: this.frontendBootloaderThemeJs,
			frontendBootloaderCss: this.frontendBootloaderCss,
			frontendEmbedViteFiles: this.frontendEmbedViteFiles,
			frontendEmbedBootloaderJs: this.frontendEmbedBootloaderJs,
			frontendEmbedBootloaderCss: this.frontendEmbedBootloaderCss,
			pakkiViteFiles: this.pakkiViteFiles,
		};
	}

	private async resolveStableShellGeneratedAt(contentDigest: string, fallbackNow: number): Promise<number> {
		const localMatchedTs = this.lastShellIdentity?.contentDigest === contentDigest
			? this.lastShellIdentity.generatedAt
			: null;
		const candidateNow = localMatchedTs ?? Math.max((this.lastShellIdentity?.generatedAt ?? 0) + 1, fallbackNow);
		if (this.redis) {
			try {
				if (typeof this.redis.eval === 'function') {
					const rawRes = await this.redis.eval(
						BOOT_SHELL_STATE_LUA,
						1,
						BOOT_SHELL_STATE_REDIS_KEY,
						contentDigest,
						String(candidateNow),
						String(BOOT_SHELL_STATE_REDIS_TTL_SEC),
					);
					const evalTs = typeof rawRes === 'string' || typeof rawRes === 'number'
						? Number.parseInt(String(rawRes), 10)
						: 0;
					if (Number.isFinite(evalTs) && evalTs > 0) {
						this.lastShellIdentity = { contentDigest, generatedAt: evalTs };
						return evalTs;
					}
				} else {
					const existingRaw = await this.redis.get(BOOT_SHELL_STATE_REDIS_KEY);
					let curDigest: string | null = null;
					let curTs = 0;
					if (existingRaw) {
						try {
							const parsed = JSON.parse(existingRaw) as { contentDigest?: unknown; generatedAt?: unknown };
							if (typeof parsed.contentDigest === 'string') curDigest = parsed.contentDigest;
							if (typeof parsed.generatedAt === 'number' && Number.isFinite(parsed.generatedAt)) curTs = parsed.generatedAt;
						} catch {
						}
					}
					if (curDigest === contentDigest && curTs > 0) {
						await this.redis.set(
							BOOT_SHELL_STATE_REDIS_KEY,
							JSON.stringify({ contentDigest, generatedAt: curTs }),
							'EX',
							BOOT_SHELL_STATE_REDIS_TTL_SEC,
						);
						this.lastShellIdentity = { contentDigest, generatedAt: curTs };
						return curTs;
					}
					const nextTs = Math.max(curTs + 1, candidateNow);
					await this.redis.set(
						BOOT_SHELL_STATE_REDIS_KEY,
						JSON.stringify({ contentDigest, generatedAt: nextTs }),
						'EX',
						BOOT_SHELL_STATE_REDIS_TTL_SEC,
					);
					this.lastShellIdentity = { contentDigest, generatedAt: nextTs };
					return nextTs;
				}
			} catch {
			}
		}
		if (localMatchedTs != null) {
			return localMatchedTs;
		}
		this.lastShellIdentity = { contentDigest, generatedAt: candidateNow };
		return candidateNow;
	}

	@bindThis
	public async getCachedBaseShell(): Promise<CachedBaseShell> {
		const fingerprint = this.computeBaseShellFingerprint();
		const cached = this.baseShellCache;
		if (cached && cached.fingerprint === fingerprint && Date.now() - cached.checkedAt < BASE_SHELL_CACHE_TTL_MS) {
			return cached;
		}
		const generation = this.baseShellGeneration;
		if (this.inFlightBaseShell && this.inFlightBaseShell.generation === generation && this.inFlightBaseShell.fingerprint === fingerprint) {
			return this.inFlightBaseShell.promise;
		}
		const promise = (async (): Promise<CachedBaseShell> => {
			const common = await this.getCommonData();
			const baseProps = {
				img: this.meta.bannerUrl ?? undefined,
				title: this.meta.name ?? 'Misskey',
				desc: this.meta.description == null ? undefined : htmlToPlainText(this.meta.description),
				...common,
			};
			const canonicalHtml = String(await BasePage({ ...baseProps, now: 0 }));
			const contentDigest = createHash('sha256').update(canonicalHtml).digest('base64url').slice(0, 24);
			const generatedAt = await this.resolveStableShellGeneratedAt(contentDigest, common.now);
			if (cached && cached.contentDigest === contentDigest && cached.generatedAt === generatedAt) {
				const refreshed = { ...cached, fingerprint, checkedAt: Date.now() };
				if (this.frontendAssetsLoaded && this.baseShellGeneration === generation) {
					this.baseShellCache = refreshed;
				}
				return refreshed;
			}
			const html = String(await BasePage({ ...baseProps, now: generatedAt }));
			const digest = createHash('sha256').update(html).digest('base64url').slice(0, 24);
			const entry: CachedBaseShell & { fingerprint: string; contentDigest: string; checkedAt: number } = {
				html,
				etag: `"${digest}"`,
				generatedAt,
				fingerprint,
				contentDigest,
				checkedAt: Date.now(),
			};
			if (this.frontendAssetsLoaded && this.baseShellGeneration === generation) {
				this.baseShellCache = entry;
			}
			return entry;
		})();
		this.inFlightBaseShell = { generation, fingerprint, promise };
		try {
			return await promise;
		} finally {
			if (this.inFlightBaseShell?.promise === promise) {
				this.inFlightBaseShell = null;
			}
		}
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

	public static async replyHtml(reply: FastifyReply, html: string | Promise<string>) {
		return reply.header('Content-Type', 'text/html; charset=utf-8').send(await html);
	}
}
