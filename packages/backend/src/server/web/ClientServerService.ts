/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { randomUUID } from 'node:crypto';
import { relative, resolve } from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import ms from 'ms';
import sharp from 'sharp';
import { In, IsNull } from 'typeorm';
import fastifyStatic from '@fastify/static';
import { vary } from 'vary';
import type { Config } from '@/config.js';
import { DI } from '@/di-symbols.js';
import * as Acct from '@/misc/acct.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { PageEntityService, GalleryPostEntityService, FlashEntityService, ReversiGameEntityService } from '@/core/entities/creative-content-entities.js';
import { ClipEntityService, ChannelEntityService } from '@/core/entities/social-content-entities.js';
import type {
	AnnouncementsRepository, ChannelsRepository, ClipsRepository, FlashsRepository, GalleryPostsRepository,
	MiMeta, NotesRepository, PagesRepository, ReversiGamesRepository, UserProfilesRepository, UsersRepository,
} from '@/models/_.js';
import { handleRequestRedirectToOmitSearch } from '@/misc/fastify-hook-handlers.js';
import { htmlSafeJsonStringify } from '@/misc/json-stringify-html-safe.js';
import { isSameOriginBrowserRequest } from '@/misc/same-origin-request.js';
import { bindThis } from '@/decorators.js';
import { AnnouncementEntityService } from '@/core/entities/moderation-entities.js';
import { resolveObjectStorageEndpointUrl } from '@/core/S3Service.js';
import { htmlToPlainText } from '@/misc/html-to-plain-text.js';
import { FeedService } from './FeedService.js';
import { UrlPreviewService } from './UrlPreviewService.js';
import { ClientLoggerService } from './ClientLoggerService.js';
import { HtmlTemplateService, matchesIfNoneMatch } from './HtmlTemplateService.js';
import { BasePage } from './views/base.js';
import { UserPage } from './views/user.js';
import { NotePage } from './views/note.js';
import { PagePage } from './views/page.js';
import { ClipPage } from './views/clip.js';
import { FlashPage } from './views/flash.js';
import { GalleryPostPage } from './views/gallery-post.js';
import { ChannelPage } from './views/channel.js';
import { ReversiGamePage } from './views/reversi-game.js';
import { AnnouncementPage } from './views/announcement.js';
import { BaseEmbed } from './views/base-embed.js';
import { InfoCardPage } from './views/info-card.js';
import { InstallPwaPage } from './views/install-pwa.js';
import { isValidPwaHandoffTicket } from '@/core/PwaHandoffService.js';
import { BiosPage } from './views/bios.js';
import { CliPage } from './views/cli.js';
import { FlushPage } from './views/flush.js';
import { ErrorPage } from './views/error.js';
import type { FastifyError, FastifyInstance, FastifyPluginOptions, FastifyReply } from 'fastify';

export function isImmutableStaticFontAsset(relPath: string): boolean {
	return /^fonts\/(?:[^/]+\/chunks\/[0-9a-f]{32,64}|Lexend-VariableFont_wght(?:\.[0-9a-f]{8,64})?)\.woff2$/i.test(relPath);
}

@Injectable()
export class ClientServerService {
	private readonly staticAssets: string;
	private readonly clientAssets: string;
	private readonly assets: string;
	private readonly swAssets: string;
	private readonly fluentEmojiDir: string;
	private readonly twemojiDir: string;
	private readonly frontendViteOut: string;
	private readonly frontendEmbedViteOut: string;
	private readonly pakkiViteOut: string;
	private readonly tarball: string;
	private readonly twemojiBadgeCache = new Map<string, Buffer>();
	private readonly twemojiBadgePending = new Map<string, Promise<Buffer>>();
	private twemojiBadgeCacheBytes = 0;
	private static readonly TWEMOJI_BADGE_CACHE_MAX_BYTES = 4 * 1024 * 1024;

	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.meta) private meta: MiMeta,
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.userProfilesRepository) private userProfilesRepository: UserProfilesRepository,
		@Inject(DI.notesRepository) private notesRepository: NotesRepository,
		@Inject(DI.galleryPostsRepository) private galleryPostsRepository: GalleryPostsRepository,
		@Inject(DI.channelsRepository) private channelsRepository: ChannelsRepository,
		@Inject(DI.clipsRepository) private clipsRepository: ClipsRepository,
		@Inject(DI.pagesRepository) private pagesRepository: PagesRepository,
		@Inject(DI.flashsRepository) private flashsRepository: FlashsRepository,
		@Inject(DI.reversiGamesRepository) private reversiGamesRepository: ReversiGamesRepository,
		@Inject(DI.announcementsRepository) private announcementsRepository: AnnouncementsRepository,
		private flashEntityService: FlashEntityService,
		private userEntityService: UserEntityService,
		private noteEntityService: NoteEntityService,
		private pageEntityService: PageEntityService,
		private galleryPostEntityService: GalleryPostEntityService,
		private clipEntityService: ClipEntityService,
		private channelEntityService: ChannelEntityService,
		private reversiGameEntityService: ReversiGameEntityService,
		private announcementEntityService: AnnouncementEntityService,
		private urlPreviewService: UrlPreviewService,
		private feedService: FeedService,
		private htmlTemplateService: HtmlTemplateService,
		private clientLoggerService: ClientLoggerService,
	) {
		const backendRootdir = resolve(this.config.rootDir, 'packages/backend');
		const frontendRootdir = resolve(this.config.rootDir, 'packages/frontend');
		this.staticAssets = resolve(backendRootdir, 'assets');
		this.clientAssets = resolve(frontendRootdir, 'assets');
		this.assets = resolve(this.config.rootDir, 'built/_frontend_dist_');
		this.swAssets = resolve(this.config.rootDir, 'built/_sw_dist_');
		this.fluentEmojiDir = resolve(backendRootdir, 'node_modules/@misskey-dev/emoji-assets/built/fluent-emoji');
		this.twemojiDir = resolve(backendRootdir, 'node_modules/@misskey-dev/emoji-assets/built/twemoji');
		this.frontendViteOut = resolve(this.config.rootDir, 'built/_frontend_vite_');
		this.frontendEmbedViteOut = resolve(this.config.rootDir, 'built/_frontend_embed_vite_');
		this.pakkiViteOut = resolve(this.config.rootDir, 'built/_pakki_vite_');
		this.tarball = resolve(this.config.rootDir, 'built/tarball');
	}

	@bindThis
	private async manifestHandler(reply: FastifyReply, rawHandoff?: unknown) {
		const handoffTicket = isValidPwaHandoffTicket(rawHandoff) ? rawHandoff : null;
		const manifest = {
			// eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
			short_name: this.meta.shortName || this.meta.name || this.config.host,
			// eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
			name: this.meta.name || this.config.host,
			start_url: '/',
			display: 'standalone',
			background_color: '#313a42',
			// eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
			theme_color: this.meta.themeColor || '#86b300',
			icons: [
				// eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
				{ src: this.meta.app192IconUrl || '/static-assets/icons/192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
				// eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
				{ src: this.meta.app192IconUrl || '/static-assets/icons/192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
				// eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
				{ src: this.meta.app512IconUrl || '/static-assets/icons/512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
				// eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
				{ src: this.meta.app512IconUrl || '/static-assets/icons/512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
				{ src: '/static-assets/splash.png', sizes: '300x300', type: 'image/png', purpose: 'any' },
			],
			share_target: {
				action: '/share/',
				method: 'GET',
				enctype: 'application/x-www-form-urlencoded',
				params: { title: 'title', text: 'text', url: 'url' },
			},
			shortcuts: [{ name: 'Safemode', url: '/?safemode=true' }],
			...JSON.parse(this.meta.manifestJsonOverride === '' ? '{}' : this.meta.manifestJsonOverride),
		};
		if (handoffTicket) {
			manifest.start_url = `/?pwa_handoff=${encodeURIComponent(handoffTicket)}`;
			reply.header('Cache-Control', 'no-store, private');
			reply.header('Referrer-Policy', 'no-referrer');
		} else {
			reply.header('Cache-Control', 'max-age=300');
		}
		return manifest;
	}

	private async renderTwemojiBadge(path: string): Promise<Buffer> {
		let buffer = this.twemojiBadgeCache.get(path);
		if (buffer != null) {
			this.twemojiBadgeCache.delete(path);
			this.twemojiBadgeCache.set(path, buffer);
			return buffer;
		}
		let pending = this.twemojiBadgePending.get(path);
		if (pending == null) {
			pending = (async () => {
				const mask = await sharp(`${this.twemojiDir}/${path.replace('.png', '')}.svg`, { density: 1000 })
					.resize(488, 488).greyscale().normalise().linear(1.75, -(128 * 1.75) + 128)
					.flatten({ background: '#000' }).extend({ top: 12, bottom: 12, left: 12, right: 12, background: '#000' })
					.toColorspace('b-w').png().toBuffer();
				const rendered = await sharp({ create: { width: 512, height: 512, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
					.pipelineColorspace('b-w').boolean(mask, 'eor').resize(96, 96).png().toBuffer();

				if (rendered.byteLength <= ClientServerService.TWEMOJI_BADGE_CACHE_MAX_BYTES) {
					const existing = this.twemojiBadgeCache.get(path);
					if (existing != null) {
						this.twemojiBadgeCacheBytes -= existing.byteLength;
						this.twemojiBadgeCache.delete(path);
					}
					while (this.twemojiBadgeCacheBytes + rendered.byteLength > ClientServerService.TWEMOJI_BADGE_CACHE_MAX_BYTES) {
						const oldestKey = this.twemojiBadgeCache.keys().next().value;
						if (oldestKey == null) break;
						this.twemojiBadgeCacheBytes -= this.twemojiBadgeCache.get(oldestKey)!.byteLength;
						this.twemojiBadgeCache.delete(oldestKey);
					}
					this.twemojiBadgeCache.set(path, rendered);
					this.twemojiBadgeCacheBytes += rendered.byteLength;
				}
				return rendered;
			})();
			this.twemojiBadgePending.set(path, pending);
			pending.finally(() => {
				if (this.twemojiBadgePending.get(path) === pending) this.twemojiBadgePending.delete(path);
			}).catch(() => {});
		}
		buffer = await pending;
		return buffer;
	}

	@bindThis
	public createServer(fastify: FastifyInstance, _options: FastifyPluginOptions, done: (err?: Error) => void) {
		const configUrl = new URL(this.config.url);
		const urlOriginWithoutPort = configUrl.origin.replace(/:\d+$/, '');

		fastify.addHook('onRequest', (_req, reply, done) => {
			reply.header('X-Frame-Options', 'DENY');
			done();
		});

		const preCompressed = process.env.NODE_ENV === 'production';
		const assetPath = (root: string, file: string) => relative(root, file).replaceAll('\\', '/').replace(/\.(?:br|gz|zst)$/, '');
		const createViteSetHeaders = (rootDir: string) => (reply: FastifyReply, filePath: string) => {
			const relPath = assetPath(rootDir, filePath);
			const isUnhashed = relPath === 'manifest.json' || relPath.startsWith('loader/');
			reply.header('Cache-Control', isUnhashed ? 'public, no-cache' : 'public, max-age=31536000, immutable');
		};

		const registerViteStatic = (mounts: ReadonlyArray<readonly [string, string]>) => {
			fastify.register((f, _opts, done) => {
				for (const [root, prefix] of mounts) {
					f.register(fastifyStatic, { root, prefix, preCompressed, index: false, cacheControl: false, setHeaders: createViteSetHeaders(root), decorateReply: false });
				}
				f.addHook('onRequest', handleRequestRedirectToOmitSearch);
				done();
			});
		};
		const registerViteProxy = (prefix: string, envKey: string, fallbackPort: string) => {
			fastify.register(import('@fastify/http-proxy'), {
				upstream: `${urlOriginWithoutPort}:${process.env[envKey] ?? fallbackPort}`,
				prefix,
				rewritePrefix: prefix,
			});
		};

		if (this.config.frontendEmbedManifestExists) {
			this.clientLoggerService.logger.info(`[ClientServerService] Using built frontend vite assets. ${this.frontendViteOut}`);
			registerViteStatic([[this.frontendViteOut, '/vite/'], [this.frontendEmbedViteOut, '/embed_vite/']]);
		} else {
			this.clientLoggerService.logger.info('[ClientServerService] Proxying to Vite dev server.');
			registerViteProxy('/vite', 'VITE_PORT', '5173');
			registerViteProxy('/embed_vite', 'EMBED_VITE_PORT', '5174');
		}

		if (this.config.pakkiManifestExists) {
			this.clientLoggerService.logger.info(`[ClientServerService] Using built pakki vite assets. ${this.pakkiViteOut}`);
			registerViteStatic([[this.pakkiViteOut, '/pakki_vite/']]);
		} else {
			this.clientLoggerService.logger.info('[ClientServerService] Proxying to Pakki Vite dev server.');
			registerViteProxy('/pakki_vite', 'PAKKI_VITE_PORT', '5175');
		}

		const versionedLocaleSuffix = `.${this.config.version}.json`;
		for (const [prefix, root] of [['/static-assets/', this.staticAssets], ['/client-assets/', this.clientAssets], ['/assets/', this.assets]] as const) {
			fastify.register(fastifyStatic, {
				root,
				prefix,
				preCompressed: preCompressed && prefix === '/assets/',
				index: prefix === '/assets/' ? false : undefined,
				cacheControl: false,
				setHeaders: (reply, filePath) => {
					const relPath = assetPath(root, filePath);
					const isImmutableAsset = (prefix === '/static-assets/' && isImmutableStaticFontAsset(relPath))
						|| (prefix === '/assets/' && relPath.startsWith('locales/') && relPath.endsWith(versionedLocaleSuffix));
					reply.header('Cache-Control', isImmutableAsset ? 'public, max-age=31536000, immutable' : 'public, max-age=604800');
				},
				decorateReply: false,
			});
		}
		fastify.register((f, _o, done) => {
			f.register(fastifyStatic, { root: this.tarball, prefix: '/tarball/', maxAge: ms('30 days'), immutable: true, decorateReply: false });
			f.addHook('onRequest', handleRequestRedirectToOmitSearch);
			done();
		});

		for (const file of ['/favicon.ico', '/apple-touch-icon.png', '/embed.js'] as const) {
			fastify.get(file, (_req, reply) => reply.sendFile(file, this.staticAssets, { maxAge: ms('1 day') }));
		}
		for (const [route, pattern, root] of [
			['/fluent-emoji/:path(.*)', /^[0-9a-f-]+\.png$/, this.fluentEmojiDir],
			['/twemoji/:path(.*)', /^[0-9a-f-]+\.svg$/, this.twemojiDir],
		] as const) {
			fastify.get<{ Params: { path: string } }>(route, async (request, reply) => {
				if (!request.params.path.match(pattern)) { reply.code(404); return; }
				reply.header('Content-Security-Policy', 'default-src \'none\'; style-src \'unsafe-inline\'');
				return reply.sendFile(request.params.path, root, { maxAge: ms('30 days'), immutable: true });
			});
		}

		fastify.get<{ Params: { path: string } }>('/twemoji-badge/:path(.*)', async (request, reply) => {
			const path = request.params.path;
			if (!path.match(/^[0-9a-f-]+\.png$/)) { reply.code(404); return; }
			const buffer = await this.renderTwemojiBadge(path);
			reply.header('Content-Security-Policy', 'default-src \'none\'; style-src \'unsafe-inline\'');
			reply.header('Cache-Control', 'public, max-age=2592000');
			reply.header('Content-Type', 'image/png');
			return buffer;
		});

		fastify.register(async f => {
			await f.register(fastifyStatic, { root: this.swAssets, serve: false, preCompressed, index: false, cacheControl: false });
			f.get('/sw.js', (_req, reply) => reply.header('Cache-Control', 'no-cache').sendFile('/sw.js'));
		});
		fastify.get<{ Querystring: { pwa_handoff?: string } }>('/manifest.json', async (req, reply) => await this.manifestHandler(reply, req.query?.pwa_handoff));

		fastify.get<{ Querystring: { pwa_handoff?: string; theme?: string; lang?: string } }>('/install-pwa', (req, reply) => {
			const ticket = isValidPwaHandoffTicket(req.query?.pwa_handoff) ? req.query.pwa_handoff : null;
			const theme = req.query?.theme === 'dark' || req.query?.theme === 'light' ? req.query.theme : null;
			const lang = typeof req.query?.lang === 'string' && req.query.lang.length <= 16 ? req.query.lang : (req.headers['accept-language']?.split(',')[0] ?? null);
			reply.header('Cache-Control', 'no-store, private');
			reply.header('Referrer-Policy', 'no-referrer');
			reply.header('X-Robots-Tag', 'noindex, nofollow');
			return HtmlTemplateService.replyHtml(reply, InstallPwaPage({
				// eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
				instanceName: this.meta.name || this.config.host,
				// eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
				icon: this.meta.iconUrl || '/favicon.ico',
				// eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
				appleTouchIcon: this.meta.app192IconUrl || '/apple-touch-icon.png',
				// eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
				themeColor: this.meta.themeColor || '#86b300',
				ticket,
				theme,
				lang,
			}));
		});

		fastify.get('/robots.txt', async (_req, reply) => {
			const disallowed = [
				'/settings', '/admin', '/custom-emojis-manager', '/avatar-decorations',
				'/share', '/my', '/api', '/inbox', '/oauth', '/proxy', '/url', '/install-pwa',
				...(this.meta.ugcVisibilityForVisitor === 'none' ? ['/@', '/notes'] : []),
			];
			reply.header('Content-Type', 'text/plain; charset=utf-8');
			return await reply.send(`User-agent: *\n${disallowed.map(p => `Disallow: ${p}`).join('\n')}\nAllow: /\n\n# todo: sitemap\n`);
		});

		fastify.get('/opensearch.xml', async (_req, reply) => {
			const name = this.meta.name ?? 'Misskey';
			reply.header('Content-Type', 'application/opensearchdescription+xml');
			return await reply.send(
				'<OpenSearchDescription xmlns="http://a9.com/-/spec/opensearch/1.1/" xmlns:moz="http://www.mozilla.org/2006/browser/search/">'
				+ `<ShortName>${name}</ShortName><Description>${name} Search</Description><InputEncoding>UTF-8</InputEncoding>`
				+ `<Image width="16" height="16" type="image/x-icon">${this.config.url}/favicon.ico</Image>`
				+ `<Url type="text/html" template="${this.config.url}/search?q={searchTerms}"/></OpenSearchDescription>`,
			);
		});

		const hasPwaHandoffParam = (request: FastifyReply['request'] | undefined): boolean =>
			request?.query != null && typeof request.query === 'object' && Object.hasOwn(request.query, 'pwa_handoff');

		const EDGE_CACHED_SHELL_CACHE_CONTROL = 'public, max-age=0, s-maxage=60, must-revalidate';

		const buildRootEarlyHintsLinkHeader = (request: FastifyReply['request'] | undefined): string | null => {
			const rawUrl = request?.url ?? '';
			if ((rawUrl !== '/' && !rawUrl.startsWith('/?')) || hasPwaHandoffParam(request)) return null;
			const links: string[] = [];
			const preconnectOrigins = new Set<string>();
			if (typeof this.config.mediaProxy === 'string' && this.config.mediaProxy.length > 0) {
				try {
					const proxyUrl = new URL(this.config.mediaProxy);
					if ((proxyUrl.protocol === 'https:' || proxyUrl.protocol === 'http:') && proxyUrl.origin !== configUrl.origin) {
						preconnectOrigins.add(proxyUrl.origin);
					}
				} catch {
				}
			}
			if (this.meta.useObjectStorage === true) {
				try {
					const rawStorageUrl = typeof this.meta.objectStorageBaseUrl === 'string' && this.meta.objectStorageBaseUrl.trim().length > 0
						? this.meta.objectStorageBaseUrl.trim()
						: (this.meta.objectStorageEndpoint
							? resolveObjectStorageEndpointUrl(this.meta).origin
							: null);
					if (rawStorageUrl) {
						const storageUrl = new URL(rawStorageUrl);
						if ((storageUrl.protocol === 'https:' || storageUrl.protocol === 'http:') && storageUrl.origin !== configUrl.origin) {
							preconnectOrigins.add(storageUrl.origin);
						}
					}
				} catch {
				}
			}
			for (const origin of preconnectOrigins) {
				links.push(`<${origin}>; rel=preconnect`);
			}
			const rawIcon = typeof this.meta.iconUrl === 'string' ? this.meta.iconUrl.trim() : '';
			if (!rawIcon) {
				links.push('</static-assets/splash.png>; rel=preload; as=image');
			} else if (!/[\r\n<>]/.test(rawIcon)) {
				try {
					if (rawIcon.startsWith('/') && !rawIcon.startsWith('//')) {
						const iconUrl = new URL(rawIcon, configUrl.origin);
						links.push(`<${iconUrl.pathname}${iconUrl.search}>; rel=preload; as=image`);
					} else {
						const iconUrl = new URL(rawIcon);
						if (
							(iconUrl.protocol === 'https:' || iconUrl.protocol === 'http:')
							&& iconUrl.origin === configUrl.origin
							&& (!request?.host || iconUrl.host.toLowerCase() === request.host.toLowerCase())
						) {
							links.push(`<${iconUrl.pathname}${iconUrl.search}>; rel=preload; as=image`);
						}
					}
				} catch {
				}
			}
			if (rawUrl.startsWith('/?')) {
				const sp = new URLSearchParams(rawUrl.slice(1));
				const pUi = sp.get('ui');
				const pPakki = sp.get('pakki');
				const isSafe = sp.get('safemode') === 'true';
				const expLegacy = pUi === 'default' || pUi === 'deck' || pUi === 'universal' || sp.has('zen');
				const isExplicitPakkiQuery = !isSafe && !expLegacy && (pUi === 'pakki' || pUi === 'pakki-standalone' || pPakki === 'standalone');
				const pakkiFiles = this.htmlTemplateService.pakkiViteFiles;
				if (isExplicitPakkiQuery && pakkiFiles) {
					for (const cssHref of pakkiFiles.css) {
						if (typeof cssHref === 'string' && cssHref.length > 0 && !/[\r\n<>]/.test(cssHref)) {
							links.push(`</pakki_vite/${cssHref}>; rel=preload; as=style`);
						}
					}
					if (typeof pakkiFiles.entryJs === 'string' && pakkiFiles.entryJs.length > 0 && !/[\r\n<>]/.test(pakkiFiles.entryJs)) {
						links.push(`</pakki_vite/${pakkiFiles.entryJs}>; rel=modulepreload`);
					}
				}
			}
			return links.length > 0 ? links.join(', ') : null;
		};

		const renderPage = async (
			reply: FastifyReply,
			render: (common: Awaited<ReturnType<HtmlTemplateService['getCommonData']>>) => string | Promise<string>,
			opts?: { cacheControl?: string; preventAiLearning?: boolean },
		) => {
			const isPwaHandoff = hasPwaHandoffParam(reply.request);
			reply.header('Cache-Control', isPwaHandoff ? 'no-store, private' : (opts?.cacheControl ?? 'public, no-cache'));
			if (isPwaHandoff) {
				reply.header('Referrer-Policy', 'no-referrer');
				reply.header('X-Robots-Tag', 'noindex, nofollow');
			}
			if (opts?.preventAiLearning) {
				reply.header('X-Robots-Tag', 'noimageai');
				reply.header('X-Robots-Tag', 'noai');
			}
			const common = await this.htmlTemplateService.getCommonData();
			return await HtmlTemplateService.replyHtml(
				reply,
				render(isPwaHandoff ? { ...common, referrerPolicy: 'no-referrer' } : common),
			);
		};

		const renderBase = async (reply: FastifyReply, data: Partial<Parameters<typeof BasePage>[0]> = {}) => {
			if (!hasPwaHandoffParam(reply.request) && Object.keys(data).length === 0) {
				const shell = await this.htmlTemplateService.getCachedBaseShell();
				if (shell != null) {
					const isExactCleanRoot = reply.request?.url === '/';
					reply.header('Cache-Control', isExactCleanRoot ? EDGE_CACHED_SHELL_CACHE_CONTROL : 'public, no-cache');
					const linkHeader = buildRootEarlyHintsLinkHeader(reply.request);
					if (linkHeader) reply.header('Link', linkHeader);
					reply.header('ETag', shell.etag);
					if (matchesIfNoneMatch(reply.request?.headers['if-none-match'], shell.etag)) {
						return await reply.code(304).send();
					}
					return await HtmlTemplateService.replyHtml(reply, shell.html);
				}
			}
			return await renderPage(reply, common => BasePage({
				img: this.meta.bannerUrl ?? undefined,
				title: this.meta.name ?? 'Misskey',
				desc: this.meta.description == null ? undefined : htmlToPlainText(this.meta.description),
				...common,
				...data,
			}));
		};

		const renderProfiled = async (
			reply: FastifyReply,
			userId: string,
			render: (common: Awaited<ReturnType<HtmlTemplateService['getCommonData']>>, profile: Awaited<ReturnType<UserProfilesRepository['findOneByOrFail']>>) => string | Promise<string>,
			cacheControl = 'public, no-cache',
		) => {
			const profile = await this.userProfilesRepository.findOneByOrFail({ userId });
			return await renderPage(reply, common => render(common, profile), { cacheControl, preventAiLearning: profile.preventAiLearning });
		};

		const renderEmbed = (reply: FastifyReply, embedCtx?: Record<string, unknown>) =>
			renderPage(reply, common => BaseEmbed({
				title: this.meta.name ?? 'Misskey',
				...common,
				...(embedCtx ? { embedCtxJson: htmlSafeJsonStringify(embedCtx) } : {}),
			}));

		fastify.get<{ Querystring: { url: string; lang: string } }>('/url', (request, reply) => this.urlPreviewService.handle(request, reply));

		const getFeed = async (acct: string) => {
			const { username, host } = Acct.parse(acct);
			const user = await this.usersRepository.findOneBy({
				usernameLower: username.toLowerCase(),
				host: host ?? IsNull(),
				isSuspended: false,
				requireSigninToViewContents: false,
			});
			if (user == null || this.meta.ugcVisibilityForVisitor === 'none' || (this.meta.ugcVisibilityForVisitor === 'local' && user.host != null)) {
				return null;
			}
			return await this.feedService.packFeed(user);
		};

		for (const [ext, contentType, method] of [
			['atom', 'application/atom+xml; charset=utf-8', 'atom1'],
			['rss', 'application/rss+xml; charset=utf-8', 'rss2'],
			['json', 'application/json; charset=utf-8', 'json1'],
		] as const) {
			fastify.get<{ Params: { user?: string } }>(`/@:user.${ext}`, async (request, reply) => {
				if (request.params.user == null) return await renderBase(reply);
				const feed = await getFeed(request.params.user);
				if (!feed) { reply.code(404); return; }
				reply.header('Content-Type', contentType);
				return feed[method]();
			});
		}

		fastify.get<{ Params: { user: string; sub?: string } }>('/@:user/:sub?', async (request, reply) => {
			const { username, host } = Acct.parse(request.params.user);
			const normalizedHost = host && host.toLowerCase() === this.config.host.toLowerCase() ? null : host;
			const handleLower = username.toLowerCase();
			const user = await this.usersRepository.findOneBy({ usernameLower: handleLower, host: normalizedHost ?? IsNull(), isSuspended: false });
			vary(reply.raw, 'Accept');
			if (user != null && (this.meta.ugcVisibilityForVisitor === 'all' || (this.meta.ugcVisibilityForVisitor === 'local' && user.host == null))) {
				return await renderProfiled(reply, user.id, async (common, profile) => {
					const _user = await this.userEntityService.pack(user, null, { schema: 'UserDetailed', userProfile: profile });
					return UserPage({ user: _user, profile, sub: request.params.sub, ...common, clientCtxJson: htmlSafeJsonStringify({ user: _user }) });
				});
			}
			if (user == null && normalizedHost == null && handleLower.startsWith('ch_')) {
				const channel = await this.channelsRepository.findOneBy({ handleLower, federationEnabled: true });
				if (channel != null) {
					reply.redirect(`/channels/${channel.id}`);
					return;
				}
			}
			return await renderBase(reply);
		});

		fastify.get<{ Params: { user: string } }>('/users/:user', async (request, reply) => {
			const user = await this.usersRepository.findOneBy({ id: request.params.user, host: IsNull(), isSuspended: false });
			if (user == null) { reply.code(404); return; }
			vary(reply.raw, 'Accept');
			reply.redirect(`/@${user.username}${user.host == null ? '' : '@' + user.host}`);
		});

		fastify.get<{ Params: { note: string } }>('/notes/:note', async (request, reply) => {
			vary(reply.raw, 'Accept');
			const note = await this.notesRepository.findOne({
				where: { id: request.params.note, visibility: In(['public', 'home']) },
				relations: { user: true, reply: true, renote: true },
			});
			if (note && !note.user!.requireSigninToViewContents && (this.meta.ugcVisibilityForVisitor === 'all' || (this.meta.ugcVisibilityForVisitor === 'local' && note.userHost == null))) {
				const _note = await this.noteEntityService.pack(note);
				return await renderProfiled(reply, note.userId, (common, profile) =>
					NotePage({ note: _note, profile, ...common, clientCtxJson: htmlSafeJsonStringify({ note: _note }) }));
			}
			return await renderBase(reply);
		});

		fastify.get<{ Params: { user: string; page: string } }>('/@:user/pages/:page', async (request, reply) => {
			const { username, host } = Acct.parse(request.params.user);
			const user = await this.usersRepository.findOneBy({ usernameLower: username.toLowerCase(), host: host ?? IsNull() });
			if (user == null) return;
			const page = await this.pagesRepository.findOneBy({ name: request.params.page, userId: user.id });
			if (!page) return await renderBase(reply);
			const _page = await this.pageEntityService.pack(page);
			return await renderProfiled(
				reply, page.userId,
				(common, profile) => PagePage({ page: _page, profile, ...common }),
				['public'].includes(page.visibility) ? 'public, no-cache' : 'private, max-age=0, must-revalidate',
			);
		});

		fastify.get<{ Params: { id: string } }>('/play/:id', async (request, reply) => {
			const flash = await this.flashsRepository.findOneBy({ id: request.params.id });
			if (!flash) return await renderBase(reply);
			const _flash = await this.flashEntityService.pack(flash);
			return await renderProfiled(reply, flash.userId, (common, profile) => FlashPage({ flash: _flash, profile, ...common }));
		});

		fastify.get<{ Params: { clip: string } }>('/clips/:clip', async (request, reply) => {
			const clip = await this.clipsRepository.findOneBy({ id: request.params.clip });
			if (!clip?.isPublic) return await renderBase(reply);
			const _clip = await this.clipEntityService.pack(clip);
			return await renderProfiled(reply, clip.userId, (common, profile) =>
				ClipPage({ clip: _clip, profile, ...common, clientCtxJson: htmlSafeJsonStringify({ clip: _clip }) }));
		});

		fastify.get<{ Params: { post: string } }>('/gallery/:post', async (request, reply) => {
			const post = await this.galleryPostsRepository.findOneBy({ id: request.params.post });
			if (!post) return await renderBase(reply);
			const _post = await this.galleryPostEntityService.pack(post);
			return await renderProfiled(reply, post.userId, (common, profile) => GalleryPostPage({ galleryPost: _post, profile, ...common }));
		});

		fastify.get<{ Params: { channel: string } }>('/channels/:channel', async (request, reply) => {
			const channel = await this.channelsRepository.findOneBy({ id: request.params.channel });
			if (!channel) return await renderBase(reply);
			const _channel = await this.channelEntityService.pack(channel);
			return await renderPage(reply, common => ChannelPage({ channel: _channel, ...common }));
		});

		fastify.get<{ Params: { game: string } }>('/reversi/g/:game', async (request, reply) => {
			const game = await this.reversiGamesRepository.findOneBy({ id: request.params.game });
			if (!game) return await renderBase(reply);
			const _game = await this.reversiGameEntityService.packDetail(game);
			return await renderPage(reply, common => ReversiGamePage({ reversiGame: _game, ...common }));
		});

		fastify.get<{ Params: { announcementId: string } }>('/announcements/:announcementId', async (request, reply) => {
			const announcement = await this.announcementsRepository.findOneBy({ id: request.params.announcementId, userId: IsNull() });
			if (!announcement) return await renderBase(reply);
			const _announcement = await this.announcementEntityService.pack(announcement);
			return await renderPage(reply, common => AnnouncementPage({ announcement: _announcement, ...common }));
		});

		fastify.get<{ Params: { clip: string } }>('/tags/:tag', (_req, reply) => renderBase(reply, { noindex: true }));
		fastify.get<{ Params: { clip: string } }>('/user-tags/:tag', (_req, reply) => renderBase(reply, { noindex: true }));

		fastify.get<{ Params: { user: string } }>('/embed/user-timeline/:user', async (request, reply) => {
			reply.removeHeader('X-Frame-Options');
			const user = await this.usersRepository.findOneBy({ id: request.params.user });
			if (user == null || user.host != null) return;
			return await renderEmbed(reply, { user: await this.userEntityService.pack(user) });
		});

		fastify.get<{ Params: { note: string } }>('/embed/notes/:note', async (request, reply) => {
			reply.removeHeader('X-Frame-Options');
			const note = await this.notesRepository.findOne({
				where: { id: request.params.note },
				relations: { user: true, reply: true, renote: true },
			});
			if (note == null || ['specified', 'followers'].includes(note.visibility) || note.userHost != null) return;
			return await renderEmbed(reply, { note: await this.noteEntityService.pack(note, null, { detail: true }) });
		});

		fastify.get<{ Params: { clip: string } }>('/embed/clips/:clip', async (request, reply) => {
			reply.removeHeader('X-Frame-Options');
			const clip = await this.clipsRepository.findOneBy({ id: request.params.clip, isPublic: true });
			if (clip == null) return;
			return await renderEmbed(reply, { clip: await this.clipEntityService.pack(clip) });
		});

		fastify.get('/embed/*', (_req, reply) => {
			reply.removeHeader('X-Frame-Options');
			return renderEmbed(reply);
		});

		fastify.get('/_boot_shell_', async (request, reply) => {
			const isExactBootShell = request.url === '/_boot_shell_';
			reply.header('Cache-Control', isExactBootShell ? EDGE_CACHED_SHELL_CACHE_CONTROL : 'private, no-cache, must-revalidate');
			reply.header('X-Robots-Tag', 'noindex');
			const shell = await this.htmlTemplateService.getCachedBaseShell();
			reply.header('ETag', shell.etag);
			if (matchesIfNoneMatch(request.headers['if-none-match'], shell.etag)) {
				return await reply.code(304).send();
			}
			return await HtmlTemplateService.replyHtml(reply, shell.html);
		});

		fastify.get('/_sw_boot_prefetch_', (_req, reply) => {
			reply.header('Cache-Control', 'no-store');
			return reply.code(204).send();
		});

		fastify.get('/_info_card_', (_req, reply) => {
			reply.removeHeader('X-Frame-Options');
			return HtmlTemplateService.replyHtml(reply, InfoCardPage({ version: this.config.version, config: this.config, meta: this.meta }));
		});
		fastify.get('/bios', (_req, reply) => HtmlTemplateService.replyHtml(reply, BiosPage({ version: this.config.version })));
		fastify.get('/cli', (_req, reply) => HtmlTemplateService.replyHtml(reply, CliPage({ version: this.config.version })));

		fastify.get('/flush', async (request, reply) => {
			let sendHeader = isSameOriginBrowserRequest({
				configUrl: this.config.url,
				secFetchSite: request.headers['sec-fetch-site'],
				allowDirectNavigationNone: true,
				requireHttpsWhenConfigHttps: true,
				origin: request.headers['origin'],
				referer: request.headers['referer'],
				host: request.host,
				protocol: request.protocol,
			});
			const secFetchDest = request.headers['sec-fetch-dest'];
			const secFetchMode = request.headers['sec-fetch-mode'];
			if ((secFetchDest != null && secFetchDest !== 'document') || (secFetchMode != null && secFetchMode !== 'navigate')) {
				sendHeader = false;
			}
			if (sendHeader) reply.header('Clear-Site-Data', '"*"');
			reply.header('Set-Cookie', 'http-flush-failed=1; Path=/flush; Max-Age=60');
			return await HtmlTemplateService.replyHtml(reply, FlushPage());
		});

		fastify.get('/streaming', async (_req, reply) => {
			reply.code(503);
			reply.header('Cache-Control', 'private, max-age=0');
		});

		fastify.get('*', (_req, reply) => renderBase(reply));

		fastify.setErrorHandler<FastifyError & { status?: unknown }>(async (error, request, reply) => {
			const rawStatus = typeof error.statusCode === 'number'
				? error.statusCode
				: (typeof error.status === 'number' ? error.status : undefined);
			if (rawStatus !== undefined && Number.isInteger(rawStatus) && rawStatus >= 400 && rawStatus < 500) {
				this.clientLoggerService.logger.debug?.(`Client error ${rawStatus} in ${request.routeOptions.url}: ${error.message}`);
				reply.code(rawStatus);
				reply.header('Cache-Control', 'private, no-cache');
				reply.header('Content-Type', 'text/plain; charset=utf-8');
				return await reply.send(error.message || `HTTP ${rawStatus}`);
			}
			const errId = randomUUID();
			this.clientLoggerService.logger.error(`Internal error occurred in ${request.routeOptions.url}: ${error.message}`, {
				path: request.routeOptions.url,
				params: request.params,
				query: request.query,
				code: error.name,
				stack: error.stack,
				id: errId,
			});
			reply.code(500);
			reply.header('Cache-Control', 'max-age=10, must-revalidate');
			return await HtmlTemplateService.replyHtml(reply, ErrorPage({ code: error.code, id: errId }));
		});

		done();
	}
}
