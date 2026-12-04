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
import vary from 'vary';
import type { Config } from '@/config.js';
import { DI } from '@/di-symbols.js';
import * as Acct from '@/misc/acct.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { PageEntityService } from '@/core/entities/PageEntityService.js';
import { GalleryPostEntityService } from '@/core/entities/GalleryPostEntityService.js';
import { ClipEntityService } from '@/core/entities/ClipEntityService.js';
import { ChannelEntityService } from '@/core/entities/ChannelEntityService.js';
import type {
	AnnouncementsRepository,
	ChannelsRepository,
	ClipsRepository,
	FlashsRepository,
	GalleryPostsRepository,
	MiMeta,
	NotesRepository,
	PagesRepository,
	ReversiGamesRepository,
	UserProfilesRepository,
	UsersRepository,
} from '@/models/_.js';
import type Logger from '@/logger.js';
import { handleRequestRedirectToOmitSearch } from '@/misc/fastify-hook-handlers.js';
import { htmlSafeJsonStringify } from '@/misc/json-stringify-html-safe.js';
import { bindThis } from '@/decorators.js';
import { FlashEntityService } from '@/core/entities/FlashEntityService.js';
import { ReversiGameEntityService } from '@/core/entities/ReversiGameEntityService.js';
import { AnnouncementEntityService } from '@/core/entities/AnnouncementEntityService.js';
import { FeedService } from './FeedService.js';
import { UrlPreviewService } from './UrlPreviewService.js';
import { ClientLoggerService } from './ClientLoggerService.js';
import { HtmlTemplateService } from './HtmlTemplateService.js';

import { BasePage } from './views/base.js';
import { htmlToPlainText } from '@/misc/html-to-plain-text.js';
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
import { BiosPage } from './views/bios.js';
import { CliPage } from './views/cli.js';
import { FlushPage } from './views/flush.js';
import { ErrorPage } from './views/error.js';

import type { FastifyError, FastifyInstance, FastifyPluginOptions, FastifyReply } from 'fastify';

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
	private readonly pakkiStandaloneViteOut: string;
	private readonly tarball: string;
	private readonly twemojiBadgeCache = new Map<string, Buffer>();
	private readonly twemojiBadgePending = new Map<string, Promise<Buffer>>();
	private twemojiBadgeCacheBytes = 0;
	private static readonly TWEMOJI_BADGE_CACHE_MAX_BYTES = 4 * 1024 * 1024;

	constructor(
		@Inject(DI.config)
		private config: Config,

		@Inject(DI.meta)
		private meta: MiMeta,

		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		@Inject(DI.userProfilesRepository)
		private userProfilesRepository: UserProfilesRepository,

		@Inject(DI.notesRepository)
		private notesRepository: NotesRepository,

		@Inject(DI.galleryPostsRepository)
		private galleryPostsRepository: GalleryPostsRepository,

		@Inject(DI.channelsRepository)
		private channelsRepository: ChannelsRepository,

		@Inject(DI.clipsRepository)
		private clipsRepository: ClipsRepository,

		@Inject(DI.pagesRepository)
		private pagesRepository: PagesRepository,

		@Inject(DI.flashsRepository)
		private flashsRepository: FlashsRepository,

		@Inject(DI.reversiGamesRepository)
		private reversiGamesRepository: ReversiGamesRepository,

		@Inject(DI.announcementsRepository)
		private announcementsRepository: AnnouncementsRepository,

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
		this.pakkiStandaloneViteOut = resolve(this.config.rootDir, 'built/_pakki_standalone_vite_');
		this.tarball = resolve(this.config.rootDir, 'built/tarball');
	}

	@bindThis
	private async manifestHandler(reply: FastifyReply) {
		let manifest = {
			// eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
			'short_name': this.meta.shortName || this.meta.name || this.config.host,
			// eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
			'name': this.meta.name || this.config.host,
			'start_url': '/',
			'display': 'standalone',
			'background_color': '#313a42',
			// eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
			'theme_color': this.meta.themeColor || '#86b300',
			'icons': [{
				// eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
				'src': this.meta.app192IconUrl || '/static-assets/icons/192.png',
				'sizes': '192x192',
				'type': 'image/png',
				'purpose': 'maskable',
			}, {
				// eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
				'src': this.meta.app512IconUrl || '/static-assets/icons/512.png',
				'sizes': '512x512',
				'type': 'image/png',
				'purpose': 'maskable',
			}, {
				'src': '/static-assets/splash.png',
				'sizes': '300x300',
				'type': 'image/png',
				'purpose': 'any',
			}],
			'share_target': {
				'action': '/share/',
				'method': 'GET',
				'enctype': 'application/x-www-form-urlencoded',
				'params': {
					'title': 'title',
					'text': 'text',
					'url': 'url',
				},
			},
			'shortcuts': [{
				'name': 'Safemode',
				'url': '/?safemode=true',
			}],
		};

		manifest = {
			...manifest,
			...JSON.parse(this.meta.manifestJsonOverride === '' ? '{}' : this.meta.manifestJsonOverride),
		};

		reply.header('Cache-Control', 'max-age=300');
		return (manifest);
	}

	@bindThis
	public createServer(fastify: FastifyInstance, options: FastifyPluginOptions, done: (err?: Error) => void) {
		const configUrl = new URL(this.config.url);

		fastify.addHook('onRequest', (request, reply, done) => {
			reply.header('X-Frame-Options', 'DENY');
			done();
		});

		const createViteSetHeaders = (rootDir: string) => (
			reply: FastifyReply,
			filePath: string,
		) => {
			const relPath = relative(rootDir, filePath).replaceAll('\\', '/');
			const isUnhashed = relPath === 'manifest.json' || relPath.startsWith('loader/');
			reply.header(
				'Cache-Control',
				isUnhashed ? 'public, no-cache' : 'public, max-age=31536000, immutable',
			);
		};

		if (this.config.frontendEmbedManifestExists) {
			this.clientLoggerService.logger.info(`[ClientServerService] Using built frontend vite assets. ${this.frontendViteOut}`);

			fastify.register((fastify, options, done) => {
				fastify.register(fastifyStatic, {
					root: this.frontendViteOut,
					prefix: '/vite/',
					cacheControl: false,
					setHeaders: createViteSetHeaders(this.frontendViteOut),
					decorateReply: false,
				});
				fastify.register(fastifyStatic, {
					root: this.frontendEmbedViteOut,
					prefix: '/embed_vite/',
					cacheControl: false,
					setHeaders: createViteSetHeaders(this.frontendEmbedViteOut),
					decorateReply: false,
				});
				fastify.addHook('onRequest', handleRequestRedirectToOmitSearch);
				done();
			});
		} else {
			this.clientLoggerService.logger.info('[ClientServerService] Proxying to Vite dev server.');
			const fastifyProxy = import('@fastify/http-proxy');

			const urlOriginWithoutPort = configUrl.origin.replace(/:\d+$/, '');

			const port = (process.env.VITE_PORT ?? '5173');
			fastify.register(fastifyProxy, {
				upstream: urlOriginWithoutPort + ':' + port,
				prefix: '/vite',
				rewritePrefix: '/vite',
			});

			const embedPort = (process.env.EMBED_VITE_PORT ?? '5174');
			fastify.register(fastifyProxy, {
				upstream: urlOriginWithoutPort + ':' + embedPort,
				prefix: '/embed_vite',
				rewritePrefix: '/embed_vite',
			});
		}

		if (this.config.pakkiManifestExists) {
			this.clientLoggerService.logger.info(`[ClientServerService] Using built pakki vite assets. ${this.pakkiViteOut}`);
			fastify.register((fastify, options, done) => {
				fastify.register(fastifyStatic, {
					root: this.pakkiViteOut,
					prefix: '/pakki_vite/',
					cacheControl: false,
					setHeaders: createViteSetHeaders(this.pakkiViteOut),
					decorateReply: false,
				});
				fastify.addHook('onRequest', handleRequestRedirectToOmitSearch);
				done();
			});
		} else {
			this.clientLoggerService.logger.info('[ClientServerService] Proxying to Pakki Vite dev server.');
			const fastifyProxy = import('@fastify/http-proxy');
			const urlOriginWithoutPort = configUrl.origin.replace(/:\d+$/, '');
			const pakkiPort = (process.env.PAKKI_VITE_PORT ?? '5175');
			fastify.register(fastifyProxy, {
				upstream: urlOriginWithoutPort + ':' + pakkiPort,
				prefix: '/pakki_vite',
				rewritePrefix: '/pakki_vite',
			});
		}

		if (this.config.pakkiStandaloneManifestExists) {
			this.clientLoggerService.logger.info(`[ClientServerService] Using built pakki standalone vite assets. ${this.pakkiStandaloneViteOut}`);
			fastify.register((fastify, options, done) => {
				fastify.register(fastifyStatic, {
					root: this.pakkiStandaloneViteOut,
					prefix: '/pakki_standalone_vite/',
					cacheControl: false,
					setHeaders: createViteSetHeaders(this.pakkiStandaloneViteOut),
					decorateReply: false,
				});
				fastify.addHook('onRequest', handleRequestRedirectToOmitSearch);
				done();
			});
		} else {
			this.clientLoggerService.logger.info('[ClientServerService] Proxying to Pakki Standalone Vite dev server.');
			const fastifyProxy = import('@fastify/http-proxy');
			const urlOriginWithoutPort = configUrl.origin.replace(/:\d+$/, '');
			const pakkiStandalonePort = (process.env.PAKKI_STANDALONE_VITE_PORT ?? '5176');
			fastify.register(fastifyProxy, {
				upstream: urlOriginWithoutPort + ':' + pakkiStandalonePort,
				prefix: '/pakki_standalone_vite',
				rewritePrefix: '/pakki_standalone_vite',
			});
		}

		fastify.register(fastifyStatic, {
			root: this.staticAssets,
			prefix: '/static-assets/',
			maxAge: ms('7 days'),
			decorateReply: false,
		});

		fastify.register(fastifyStatic, {
			root: this.clientAssets,
			prefix: '/client-assets/',
			maxAge: ms('7 days'),
			decorateReply: false,
		});

		fastify.register(fastifyStatic, {
			root: this.assets,
			prefix: '/assets/',
			maxAge: ms('7 days'),
			decorateReply: false,
		});

		fastify.register((fastify, options, done) => {
			fastify.register(fastifyStatic, {
				root: this.tarball,
				prefix: '/tarball/',
				maxAge: ms('30 days'),
				immutable: true,
				decorateReply: false,
			});
			fastify.addHook('onRequest', handleRequestRedirectToOmitSearch);
			done();
		});

		fastify.get('/favicon.ico', async (request, reply) => {
			return reply.sendFile('/favicon.ico', this.staticAssets, {
				maxAge: ms('1 day'),
			});
		});

		fastify.get('/apple-touch-icon.png', async (request, reply) => {
			return reply.sendFile('/apple-touch-icon.png', this.staticAssets, {
				maxAge: ms('1 day'),
			});
		});

		fastify.get<{ Params: { path: string } }>('/fluent-emoji/:path(.*)', async (request, reply) => {
			const path = request.params.path;

			if (!path.match(/^[0-9a-f-]+\.png$/)) {
				reply.code(404);
				return;
			}

			reply.header('Content-Security-Policy', 'default-src \'none\'; style-src \'unsafe-inline\'');

			return reply.sendFile(path, this.fluentEmojiDir, {
				maxAge: ms('30 days'),
			});
		});

		fastify.get<{ Params: { path: string } }>('/twemoji/:path(.*)', async (request, reply) => {
			const path = request.params.path;

			if (!path.match(/^[0-9a-f-]+\.svg$/)) {
				reply.code(404);
				return;
			}

			reply.header('Content-Security-Policy', 'default-src \'none\'; style-src \'unsafe-inline\'');

			return reply.sendFile(path, this.twemojiDir, {
				maxAge: ms('30 days'),
			});
		});

		fastify.get<{ Params: { path: string } }>('/twemoji-badge/:path(.*)', async (request, reply) => {
			const path = request.params.path;

			if (!path.match(/^[0-9a-f-]+\.png$/)) {
				reply.code(404);
				return;
			}

			let buffer = this.twemojiBadgeCache.get(path);
			if (buffer != null) {
				this.twemojiBadgeCache.delete(path);
				this.twemojiBadgeCache.set(path, buffer);
			} else {
				let pending = this.twemojiBadgePending.get(path);
				if (pending == null) {
					pending = (async () => {
						const mask = await sharp(
							`${this.twemojiDir}/${path.replace('.png', '')}.svg`,
							{ density: 1000 },
						)
							.resize(488, 488)
							.greyscale()
							.normalise()
							.linear(1.75, -(128 * 1.75) + 128)
							.flatten({ background: '#000' })
							.extend({
								top: 12,
								bottom: 12,
								left: 12,
								right: 12,
								background: '#000',
							})
							.toColorspace('b-w')
							.png()
							.toBuffer();

						const rendered = await sharp({
							create: { width: 512, height: 512, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
						})
							.pipelineColorspace('b-w')
							.boolean(mask, 'eor')
							.resize(96, 96)
							.png()
							.toBuffer();

						if (rendered.byteLength <= ClientServerService.TWEMOJI_BADGE_CACHE_MAX_BYTES) {
							const existing = this.twemojiBadgeCache.get(path);
							if (existing != null) {
								this.twemojiBadgeCacheBytes -= existing.byteLength;
								this.twemojiBadgeCache.delete(path);
							}
							while (this.twemojiBadgeCacheBytes + rendered.byteLength > ClientServerService.TWEMOJI_BADGE_CACHE_MAX_BYTES) {
								const oldestKey = this.twemojiBadgeCache.keys().next().value;
								if (oldestKey == null) break;
								const oldestVal = this.twemojiBadgeCache.get(oldestKey)!;
								this.twemojiBadgeCache.delete(oldestKey);
								this.twemojiBadgeCacheBytes -= oldestVal.byteLength;
							}
							this.twemojiBadgeCache.set(path, rendered);
							this.twemojiBadgeCacheBytes += rendered.byteLength;
						}

						return rendered;
					})();
					this.twemojiBadgePending.set(path, pending);
					pending.finally(() => {
						if (this.twemojiBadgePending.get(path) === pending) {
							this.twemojiBadgePending.delete(path);
						}
					}).catch(() => {});
				}
				buffer = await pending;
			}

			reply.header('Content-Security-Policy', 'default-src \'none\'; style-src \'unsafe-inline\'');
			reply.header('Cache-Control', 'max-age=2592000');
			reply.header('Content-Type', 'image/png');
			return buffer;
		});

		fastify.get('/sw.js', async (request, reply) => {
			reply.header('Cache-Control', 'no-cache');
			return await reply.sendFile('/sw.js', this.swAssets, {
				cacheControl: false,
			});
		});

		fastify.get('/manifest.json', async (request, reply) => await this.manifestHandler(reply));

		fastify.get('/embed.js', async (request, reply) => {
			return await reply.sendFile('/embed.js', this.staticAssets, {
				maxAge: ms('1 day'),
			});
		});

		fastify.get('/robots.txt', async (request, reply) => {
			const disallowedPaths = [
				'/settings',
				'/admin',
				'/custom-emojis-manager',
				'/avatar-decorations',
				'/share',
				'/my',
				'/api',
				'/inbox',
				'/oauth',
				'/proxy',
				'/url',
			];

			if (this.meta.ugcVisibilityForVisitor === 'none') {
				disallowedPaths.push(
					'/@',
					'/notes',
				);
			}

			let content = `User-agent: *\n`;
			content += disallowedPaths.map((path) => `Disallow: ${path}`).join('\n') + '\n';
			content += 'Allow: /\n';
			content += '\n# todo: sitemap\n';

			reply.header('Content-Type', 'text/plain; charset=utf-8');
			return await reply.send(content);
		});

		fastify.get('/opensearch.xml', async (request, reply) => {
			const name = this.meta.name ?? 'Misskey';
			let content = '';
			content += '<OpenSearchDescription xmlns="http://a9.com/-/spec/opensearch/1.1/" xmlns:moz="http://www.mozilla.org/2006/browser/search/">';
			content += `<ShortName>${name}</ShortName>`;
			content += `<Description>${name} Search</Description>`;
			content += '<InputEncoding>UTF-8</InputEncoding>';
			content += `<Image width="16" height="16" type="image/x-icon">${this.config.url}/favicon.ico</Image>`;
			content += `<Url type="text/html" template="${this.config.url}/search?q={searchTerms}"/>`;
			content += '</OpenSearchDescription>';

			reply.header('Content-Type', 'application/opensearchdescription+xml');
			return await reply.send(content);
		});

		const renderBase = async (reply: FastifyReply, data: Partial<Parameters<typeof BasePage>[0]> = {}) => {
			reply.header('Cache-Control', 'public, no-cache');
			return await HtmlTemplateService.replyHtml(reply, BasePage({
				img: this.meta.bannerUrl ?? undefined,
				title: this.meta.name ?? 'Misskey',
				desc: this.meta.description == null ? undefined : htmlToPlainText(this.meta.description),
				...(await this.htmlTemplateService.getCommonData()),
				...data,
			}));
		};

		fastify.get<{ Querystring: { url: string; lang: string; } }>('/url', (request, reply) => this.urlPreviewService.handle(request, reply));

		const getFeed = async (acct: string) => {
			const { username, host } = Acct.parse(acct);
			const user = await this.usersRepository.findOneBy({
				usernameLower: username.toLowerCase(),
				host: host ?? IsNull(),
				isSuspended: false,
				requireSigninToViewContents: false,
			});

			if (user == null) return null;

			if (this.meta.ugcVisibilityForVisitor === 'none' || (this.meta.ugcVisibilityForVisitor === 'local' && user.host != null)) {
				return null;
			}

			return await this.feedService.packFeed(user);
		};

		fastify.get<{ Params: { user?: string; } }>('/@:user.atom', async (request, reply) => {
			if (request.params.user == null) return await renderBase(reply);

			const feed = await getFeed(request.params.user);

			if (feed) {
				reply.header('Content-Type', 'application/atom+xml; charset=utf-8');
				return feed.atom1();
			} else {
				reply.code(404);
				return;
			}
		});

		fastify.get<{ Params: { user?: string; } }>('/@:user.rss', async (request, reply) => {
			if (request.params.user == null) return await renderBase(reply);

			const feed = await getFeed(request.params.user);

			if (feed) {
				reply.header('Content-Type', 'application/rss+xml; charset=utf-8');
				return feed.rss2();
			} else {
				reply.code(404);
				return;
			}
		});

		fastify.get<{ Params: { user?: string; } }>('/@:user.json', async (request, reply) => {
			if (request.params.user == null) return await renderBase(reply);

			const feed = await getFeed(request.params.user);

			if (feed) {
				reply.header('Content-Type', 'application/json; charset=utf-8');
				return feed.json1();
			} else {
				reply.code(404);
				return;
			}
		});

		fastify.get<{ Params: { user: string; sub?: string; } }>('/@:user/:sub?', async (request, reply) => {
			const { username, host } = Acct.parse(request.params.user);
			const user = await this.usersRepository.findOneBy({
				usernameLower: username.toLowerCase(),
				host: host ?? IsNull(),
				isSuspended: false,
			});

			vary(reply.raw, 'Accept');

			if (
				user != null && (
					this.meta.ugcVisibilityForVisitor === 'all' ||
						(this.meta.ugcVisibilityForVisitor === 'local' && user.host == null)
				)
			) {
				const profile = await this.userProfilesRepository.findOneByOrFail({ userId: user.id });

				reply.header('Cache-Control', 'public, no-cache');
				if (profile.preventAiLearning) {
					reply.header('X-Robots-Tag', 'noimageai');
					reply.header('X-Robots-Tag', 'noai');
				}

				const _user = await this.userEntityService.pack(user, null, {
					schema: 'UserDetailed',
					userProfile: profile,
				});

				return await HtmlTemplateService.replyHtml(reply, UserPage({
					user: _user,
					profile,
					sub: request.params.sub,
					...(await this.htmlTemplateService.getCommonData()),
					clientCtxJson: htmlSafeJsonStringify({
						user: _user,
					}),
				}));
			} else {
				return await renderBase(reply);
			}
		});

		fastify.get<{ Params: { user: string; } }>('/users/:user', async (request, reply) => {
			const user = await this.usersRepository.findOneBy({
				id: request.params.user,
				host: IsNull(),
				isSuspended: false,
			});

			if (user == null) {
				reply.code(404);
				return;
			}

			vary(reply.raw, 'Accept');

			reply.redirect(`/@${user.username}${ user.host == null ? '' : '@' + user.host}`);
		});

		fastify.get<{ Params: { note: string; } }>('/notes/:note', async (request, reply) => {
			vary(reply.raw, 'Accept');

			const note = await this.notesRepository.findOne({
				where: {
					id: request.params.note,
					visibility: In(['public', 'home']),
				},
				relations: {
					user: true,
					reply: true,
					renote: true,
				},
			});

			if (
				note &&
				!note.user!.requireSigninToViewContents &&
				(this.meta.ugcVisibilityForVisitor === 'all' ||
					(this.meta.ugcVisibilityForVisitor === 'local' && note.userHost == null)
				)
			) {
				const _note = await this.noteEntityService.pack(note);
				const profile = await this.userProfilesRepository.findOneByOrFail({ userId: note.userId });
				reply.header('Cache-Control', 'public, no-cache');
				if (profile.preventAiLearning) {
					reply.header('X-Robots-Tag', 'noimageai');
					reply.header('X-Robots-Tag', 'noai');
				}
				return await HtmlTemplateService.replyHtml(reply, NotePage({
					note: _note,
					profile,
					...(await this.htmlTemplateService.getCommonData()),
					clientCtxJson: htmlSafeJsonStringify({
						note: _note,
					}),
				}));
			} else {
				return await renderBase(reply);
			}
		});

		fastify.get<{ Params: { user: string; page: string; } }>('/@:user/pages/:page', async (request, reply) => {
			const { username, host } = Acct.parse(request.params.user);
			const user = await this.usersRepository.findOneBy({
				usernameLower: username.toLowerCase(),
				host: host ?? IsNull(),
			});

			if (user == null) return;

			const page = await this.pagesRepository.findOneBy({
				name: request.params.page,
				userId: user.id,
			});

			if (page) {
				const _page = await this.pageEntityService.pack(page);
				const profile = await this.userProfilesRepository.findOneByOrFail({ userId: page.userId });
				if (['public'].includes(page.visibility)) {
					reply.header('Cache-Control', 'public, no-cache');
				} else {
					reply.header('Cache-Control', 'private, max-age=0, must-revalidate');
				}
				if (profile.preventAiLearning) {
					reply.header('X-Robots-Tag', 'noimageai');
					reply.header('X-Robots-Tag', 'noai');
				}
				return await HtmlTemplateService.replyHtml(reply, PagePage({
					page: _page,
					profile,
					...(await this.htmlTemplateService.getCommonData()),
				}));
			} else {
				return await renderBase(reply);
			}
		});

		fastify.get<{ Params: { id: string; } }>('/play/:id', async (request, reply) => {
			const flash = await this.flashsRepository.findOneBy({
				id: request.params.id,
			});

			if (flash) {
				const _flash = await this.flashEntityService.pack(flash);
				const profile = await this.userProfilesRepository.findOneByOrFail({ userId: flash.userId });
				reply.header('Cache-Control', 'public, no-cache');
				if (profile.preventAiLearning) {
					reply.header('X-Robots-Tag', 'noimageai');
					reply.header('X-Robots-Tag', 'noai');
				}
				return await HtmlTemplateService.replyHtml(reply, FlashPage({
					flash: _flash,
					profile,
					...(await this.htmlTemplateService.getCommonData()),
				}));
			} else {
				return await renderBase(reply);
			}
		});

		fastify.get<{ Params: { clip: string; } }>('/clips/:clip', async (request, reply) => {
			const clip = await this.clipsRepository.findOneBy({
				id: request.params.clip,
			});

			if (clip && clip.isPublic) {
				const _clip = await this.clipEntityService.pack(clip);
				const profile = await this.userProfilesRepository.findOneByOrFail({ userId: clip.userId });
				reply.header('Cache-Control', 'public, no-cache');
				if (profile.preventAiLearning) {
					reply.header('X-Robots-Tag', 'noimageai');
					reply.header('X-Robots-Tag', 'noai');
				}
				return await HtmlTemplateService.replyHtml(reply, ClipPage({
					clip: _clip,
					profile,
					...(await this.htmlTemplateService.getCommonData()),
					clientCtxJson: htmlSafeJsonStringify({
						clip: _clip,
					}),
				}));
			} else {
				return await renderBase(reply);
			}
		});

		fastify.get<{ Params: { post: string; } }>('/gallery/:post', async (request, reply) => {
			const post = await this.galleryPostsRepository.findOneBy({ id: request.params.post });

			if (post) {
				const _post = await this.galleryPostEntityService.pack(post);
				const profile = await this.userProfilesRepository.findOneByOrFail({ userId: post.userId });
				reply.header('Cache-Control', 'public, no-cache');
				if (profile.preventAiLearning) {
					reply.header('X-Robots-Tag', 'noimageai');
					reply.header('X-Robots-Tag', 'noai');
				}
				return await HtmlTemplateService.replyHtml(reply, GalleryPostPage({
					galleryPost: _post,
					profile,
					...(await this.htmlTemplateService.getCommonData()),
				}));
			} else {
				return await renderBase(reply);
			}
		});

		fastify.get<{ Params: { channel: string; } }>('/channels/:channel', async (request, reply) => {
			const channel = await this.channelsRepository.findOneBy({
				id: request.params.channel,
			});

			if (channel) {
				const _channel = await this.channelEntityService.pack(channel);
				reply.header('Cache-Control', 'public, no-cache');
				return await HtmlTemplateService.replyHtml(reply, ChannelPage({
					channel: _channel,
					...(await this.htmlTemplateService.getCommonData()),
				}));
			} else {
				return await renderBase(reply);
			}
		});

		fastify.get<{ Params: { game: string; } }>('/reversi/g/:game', async (request, reply) => {
			const game = await this.reversiGamesRepository.findOneBy({
				id: request.params.game,
			});

			if (game) {
				const _game = await this.reversiGameEntityService.packDetail(game);
				reply.header('Cache-Control', 'public, no-cache');
				return await HtmlTemplateService.replyHtml(reply, ReversiGamePage({
					reversiGame: _game,
					...(await this.htmlTemplateService.getCommonData()),
				}));
			} else {
				return await renderBase(reply);
			}
		});

		fastify.get<{ Params: { announcementId: string; } }>('/announcements/:announcementId', async (request, reply) => {
			const announcement = await this.announcementsRepository.findOneBy({
				id: request.params.announcementId,
				userId: IsNull(),
			});

			if (announcement) {
				const _announcement = await this.announcementEntityService.pack(announcement);
				reply.header('Cache-Control', 'public, no-cache');
				return await HtmlTemplateService.replyHtml(reply, AnnouncementPage({
					announcement: _announcement,
					...(await this.htmlTemplateService.getCommonData()),
				}));
			} else {
				return await renderBase(reply);
			}
		});

		fastify.get<{ Params: { clip: string; } }>('/tags/:tag', async (request, reply) => {
			return await renderBase(reply, { noindex: true });
		});

		fastify.get<{ Params: { clip: string; } }>('/user-tags/:tag', async (request, reply) => {
			return await renderBase(reply, { noindex: true });
		});

		fastify.get<{ Params: { user: string; } }>('/embed/user-timeline/:user', async (request, reply) => {
			reply.removeHeader('X-Frame-Options');

			const user = await this.usersRepository.findOneBy({
				id: request.params.user,
			});

			if (user == null) return;
			if (user.host != null) return;

			const _user = await this.userEntityService.pack(user);

			reply.header('Cache-Control', 'public, no-cache');
			return await HtmlTemplateService.replyHtml(reply, BaseEmbed({
				title: this.meta.name ?? 'Misskey',
				...(await this.htmlTemplateService.getCommonData()),
				embedCtxJson: htmlSafeJsonStringify({
					user: _user,
				}),
			}));
		});

		fastify.get<{ Params: { note: string; } }>('/embed/notes/:note', async (request, reply) => {
			reply.removeHeader('X-Frame-Options');

			const note = await this.notesRepository.findOne({
				where: {
					id: request.params.note,
				},
				relations: {
					user: true,
					reply: true,
					renote: true,
				},
			});

			if (note == null) return;
			if (['specified', 'followers'].includes(note.visibility)) return;
			if (note.userHost != null) return;

			const _note = await this.noteEntityService.pack(note, null, { detail: true });

			reply.header('Cache-Control', 'public, no-cache');
			return await HtmlTemplateService.replyHtml(reply, BaseEmbed({
				title: this.meta.name ?? 'Misskey',
				...(await this.htmlTemplateService.getCommonData()),
				embedCtxJson: htmlSafeJsonStringify({
					note: _note,
				}),
			}));
		});

		fastify.get<{ Params: { clip: string; } }>('/embed/clips/:clip', async (request, reply) => {
			reply.removeHeader('X-Frame-Options');

			const clip = await this.clipsRepository.findOneBy({
				id: request.params.clip,
				isPublic: true,
			});

			if (clip == null) return;

			const _clip = await this.clipEntityService.pack(clip);

			reply.header('Cache-Control', 'public, no-cache');
			return await HtmlTemplateService.replyHtml(reply, BaseEmbed({
				title: this.meta.name ?? 'Misskey',
				...(await this.htmlTemplateService.getCommonData()),
				embedCtxJson: htmlSafeJsonStringify({
					clip: _clip,
				}),
			}));
		});

		fastify.get('/embed/*', async (request, reply) => {
			reply.removeHeader('X-Frame-Options');

			reply.header('Cache-Control', 'public, no-cache');
			return await HtmlTemplateService.replyHtml(reply, BaseEmbed({
				title: this.meta.name ?? 'Misskey',
				...(await this.htmlTemplateService.getCommonData()),
			}));
		});

		fastify.get('/_info_card_', async (request, reply) => {
			reply.removeHeader('X-Frame-Options');

			return await HtmlTemplateService.replyHtml(reply, InfoCardPage({
				version: this.config.version,
				config: this.config,
				meta: this.meta,
			}));
		});

		fastify.get('/bios', async (request, reply) => {
			return await HtmlTemplateService.replyHtml(reply, BiosPage({
				version: this.config.version,
			}));
		});

		fastify.get('/cli', async (request, reply) => {
			return await HtmlTemplateService.replyHtml(reply, CliPage({
				version: this.config.version,
			}));
		});

		fastify.get('/flush', async (request, reply) => {
			let sendHeader = true;

			if (request.headers['origin']) {
				try {
					const originURL = new URL(request.headers['origin']);
					if (originURL.protocol !== 'https:') { // Clear-Site-Data only supports https
						sendHeader = false;
					}
					if (originURL.host !== configUrl.host) {
						sendHeader = false;
					}
				} catch {
					// `Origin: null` など
					sendHeader = false;
				}
			}

			// このページがサブリソースとして（fetchなど経由で）読み込まれた場合には送出しない
			const secFetchDest = request.headers['sec-fetch-dest'];
			if (secFetchDest != null && secFetchDest !== 'document') {
				sendHeader = false;
			}
			const secFetchMode = request.headers['sec-fetch-mode'];
			if (secFetchMode != null && secFetchMode !== 'navigate') {
				sendHeader = false;
			}

			if (sendHeader) {
				reply.header('Clear-Site-Data', '"*"');
			}
			reply.header('Set-Cookie', 'http-flush-failed=1; Path=/flush; Max-Age=60');
			return await HtmlTemplateService.replyHtml(reply, FlushPage());
		});

		fastify.get('/streaming', async (request, reply) => {
			reply.code(503);
			reply.header('Cache-Control', 'private, max-age=0');
		});

		fastify.get('*', async (request, reply) => {
			return await renderBase(reply);
		});

		fastify.setErrorHandler<FastifyError>(async (error, request, reply) => {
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
			return await HtmlTemplateService.replyHtml(reply, ErrorPage({
				code: error.code,
				id: errId,
			}));
		});

		done();
	}
}
