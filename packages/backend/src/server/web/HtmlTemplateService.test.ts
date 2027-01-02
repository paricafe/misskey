/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { brotliCompressSync, gzipSync, zstdCompressSync } from 'node:zlib';
import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ClientServerService, isImmutableStaticFontAsset } from './ClientServerService.js';
import { HtmlTemplateService, matchesIfNoneMatch } from './HtmlTemplateService.js';
import { BasePage, BOOT_SHELL_STREAM_BOUNDARY } from './views/base.js';
import { BaseEmbed } from './views/base-embed.js';

describe('HtmlTemplateService', () => {
	const tempDirs: string[] = [];

	afterEach(async () => {
		await Promise.all(tempDirs.splice(0).map(dir => fs.rm(dir, { recursive: true, force: true })));
	});

	async function createFixture() {
		const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'misskey-html-template-'));
		tempDirs.push(rootDir);

		const feDir = path.join(rootDir, 'built/_frontend_vite_');
		const embedDir = path.join(rootDir, 'built/_frontend_embed_vite_');
		const pakkiDir = path.join(rootDir, 'built/_pakki_vite_');
		await fs.mkdir(path.join(feDir, 'loader'), { recursive: true });
		await fs.mkdir(path.join(embedDir, 'loader'), { recursive: true });
		await fs.mkdir(pakkiDir, { recursive: true });

		await fs.writeFile(path.join(feDir, 'loader/boot.js'), 'console.log("fe");');
		await fs.writeFile(path.join(feDir, 'loader/style.css'), 'body{}');
		await fs.writeFile(path.join(embedDir, 'loader/boot.js'), 'console.log("embed");');
		await fs.writeFile(path.join(embedDir, 'loader/style.css'), 'html{}');

		await fs.writeFile(path.join(feDir, 'manifest.json'), JSON.stringify({
			'src/_boot_.ts': {
				file: 'scripts/entry.js',
				isEntry: true,
				css: ['assets/entry.css'],
				imports: ['_a.js', '_b.js'],
			},
			'_a.js': {
				file: 'scripts/a.js',
				css: ['assets/a.css'],
				imports: ['_b.js', '_transitive.js'],
			},
			'_b.js': {
				file: 'scripts/b.js',
				css: ['assets/b.css'],
			},
			'_transitive.js': {
				file: 'scripts/i18n-transitive.js',
			},
		}));

		await fs.writeFile(path.join(embedDir, 'manifest.json'), JSON.stringify({
			'src/boot.ts': {
				file: 'scripts/embed-entry.js',
				isEntry: true,
				css: ['assets/embed.css'],
				imports: ['_e1.js', '_e2.js', '_e3.js'],
			},
			'_e1.js': {
				file: 'scripts/e1.js',
				imports: ['_e2.js'],
			},
			'_e2.js': {
				file: 'scripts/e2.js',
			},
			'_e3.js': {
				file: 'scripts/e3.js',
			},
		}));

		await fs.writeFile(path.join(pakkiDir, 'manifest.json'), JSON.stringify({
			'src/boot.tsx': {
				file: 'scripts/pakki-entry.js',
				isEntry: true,
				css: ['assets/pakki.css'],
				imports: ['_p1.js'],
			},
			'_p1.js': {
				file: 'scripts/pakki-chunk.js',
			},
		}));

		return { rootDir, feDir, embedDir, pakkiDir };
	}

	test('concurrent cold-start getCommonData calls wait for manifest loading and preserve all direct modulePreloads', async () => {
		const { rootDir } = await createFixture();
		const service = new HtmlTemplateService(
			{
				rootDir,
				version: '2026.11.1',
				url: 'https://example.com',
				frontendManifestExists: true,
				frontendEmbedManifestExists: true,
			} as never,
			{ name: 'Test', federation: 'all' } as never,
			{ packDetailed: vi.fn().mockResolvedValue({ version: '2026.11.1' }) } as never,
		);

		const [first, second, third] = await Promise.all([
			service.getCommonData(),
			service.getCommonData(),
			service.getCommonData(),
		]);

		for (const data of [first, second, third]) {
			expect(data.frontendViteFiles).toEqual({
				entryJs: 'scripts/entry.js',
				css: ['assets/entry.css', 'assets/a.css', 'assets/b.css'],
				modulePreloads: ['scripts/a.js', 'scripts/b.js', 'scripts/i18n-transitive.js'],
			});
			expect(data.frontendEmbedViteFiles).toEqual({
				entryJs: 'scripts/embed-entry.js',
				css: ['assets/embed.css'],
				modulePreloads: ['scripts/e1.js', 'scripts/e2.js', 'scripts/e3.js'],
			});
			expect(data.frontendBootloaderJs).toBe('console.log("fe");');
		}
	});

	test('retries loading assets if an earlier production manifest read failed', async () => {
		const { rootDir, feDir } = await createFixture();
		const manifestPath = path.join(feDir, 'manifest.json');
		const originalManifest = await fs.readFile(manifestPath, 'utf-8');
		await fs.unlink(manifestPath);

		const service = new HtmlTemplateService(
			{
				rootDir,
				version: '2026.11.1',
				url: 'https://example.com',
				frontendManifestExists: true,
				frontendEmbedManifestExists: true,
			} as never,
			{ name: 'Test', federation: 'all' } as never,
			{ packDetailed: vi.fn().mockResolvedValue({ version: '2026.11.1' }) } as never,
		);

		const first = await service.getCommonData();
		expect(first.frontendViteFiles).toBeNull();

		await fs.writeFile(manifestPath, originalManifest);

		const second = await service.getCommonData();
		expect(second.frontendViteFiles?.entryJs).toBe('scripts/entry.js');
	});

	test('BasePage and BaseEmbed inject CLIENT_PRELOADS and BasePage omits global error-image prefetch tags', async () => {
		const { rootDir } = await createFixture();
		const service = new HtmlTemplateService(
			{
				rootDir,
				version: '2026.11.1',
				url: 'https://example.com',
				frontendManifestExists: true,
				frontendEmbedManifestExists: true,
			} as never,
			{ name: 'Test', federation: 'all' } as never,
			{ packDetailed: vi.fn().mockResolvedValue({ version: '2026.11.1' }) } as never,
		);
		const common = await service.getCommonData();

		const baseHtml = String(await BasePage({ ...common }));
		expect(baseHtml).toContain('const CLIENT_PRELOADS = ["scripts/a.js","scripts/b.js","scripts/i18n-transitive.js"];');
		expect(baseHtml).toContain('const CLIENT_CSS = ["assets/entry.css","assets/a.css","assets/b.css"];');
		expect(baseHtml).not.toContain('rel="prefetch"');
		expect(baseHtml).not.toContain('/vite/');
		expect(baseHtml).not.toContain(BOOT_SHELL_STREAM_BOUNDARY);

		const embedHtml = String(await BaseEmbed({ ...common }));
		expect(embedHtml).toContain('const CLIENT_PRELOADS = ["scripts/e1.js","scripts/e2.js","scripts/e3.js"];');
	});

	test('BasePage splits version-agnostic splash prefix from versioned boot payload when loader/theme.js is present', async () => {
		const { rootDir, feDir } = await createFixture();
		await fs.writeFile(path.join(feDir, 'loader/theme.js'), 'window.__THEME_INIT__=true;');
		const service = new HtmlTemplateService(
			{
				rootDir,
				version: '2026.12.0',
				url: 'https://example.com',
				frontendManifestExists: true,
				frontendEmbedManifestExists: true,
			} as never,
			{ name: 'Test', federation: 'all' } as never,
			{ packDetailed: vi.fn().mockResolvedValue({ version: '2026.12.0' }) } as never,
		);
		const common = await service.getCommonData();
		expect(common.frontendBootloaderThemeJs).toBe('window.__THEME_INIT__=true;');

		const html = String(await BasePage({ ...common }));
		const boundaryIdx = html.indexOf(BOOT_SHELL_STREAM_BOUNDARY);
		expect(boundaryIdx).toBeGreaterThan(0);

		const prefix = html.slice(0, boundaryIdx);
		const suffix = html.slice(boundaryIdx + BOOT_SHELL_STREAM_BOUNDARY.length);

		expect(prefix).toContain('<style>body{}</style>');
		expect(prefix).toContain('window.__THEME_INIT__=true;');
		expect(prefix).toContain('id="splash"');
		expect(prefix).not.toContain('const VERSION =');
		expect(prefix).not.toContain('const CLIENT_ENTRY =');
		expect(prefix).not.toContain('const PAKKI_ENTRY =');
		expect(prefix).not.toContain('id="misskey_meta"');
		expect(prefix).not.toContain('console.log("fe");');

		expect(suffix).toContain("const VERSION = '2026.12.0';");
		expect(suffix).toContain('const CLIENT_ENTRY = "scripts/entry.js";');
		expect(suffix).toContain('const PAKKI_ENTRY = null;');
		expect(suffix).toContain('id="misskey_meta"');
		expect(suffix).toContain('console.log("fe");');
	});

	test('loads pakkiViteFiles and injects PAKKI_ENTRY, PAKKI_PRELOADS, and PAKKI_CSS when pakkiManifestExists is true', async () => {
		const { rootDir } = await createFixture();
		const service = new HtmlTemplateService(
			{
				rootDir,
				version: '2026.11.1',
				url: 'https://example.com',
				frontendManifestExists: true,
				frontendEmbedManifestExists: true,
				pakkiManifestExists: true,
			} as never,
			{ name: 'Test', federation: 'all' } as never,
			{ packDetailed: vi.fn().mockResolvedValue({ version: '2026.11.1' }) } as never,
		);
		const common = await service.getCommonData();

		expect(common.pakkiViteFiles).toEqual({
			entryJs: 'scripts/pakki-entry.js',
			css: ['assets/pakki.css'],
			modulePreloads: ['scripts/pakki-chunk.js'],
		});

		const baseHtml = String(await BasePage({ ...common }));
		expect(baseHtml).toContain('const PAKKI_ENTRY = "scripts/pakki-entry.js";');
		expect(baseHtml).toContain('const PAKKI_PRELOADS = ["scripts/pakki-chunk.js"];');
		expect(baseHtml).toContain('const PAKKI_CSS = ["assets/pakki.css"];');
	});

	test('emits standard referrer meta tag and isolates pwa_handoff root navigations with no-referrer and no-store', async () => {
		const { rootDir } = await createFixture();
		await Promise.all([
			fs.mkdir(path.join(rootDir, 'packages/backend/assets'), { recursive: true }),
			fs.mkdir(path.join(rootDir, 'packages/frontend/assets'), { recursive: true }),
			fs.mkdir(path.join(rootDir, 'built/_frontend_dist_'), { recursive: true }),
			fs.mkdir(path.join(rootDir, 'built/_sw_dist_'), { recursive: true }),
			fs.mkdir(path.join(rootDir, 'built/tarball'), { recursive: true }),
		]);

		const config = {
			rootDir,
			version: '2026.12.0',
			url: 'https://example.com',
			host: 'example.com',
			frontendManifestExists: true,
			frontendEmbedManifestExists: true,
			pakkiManifestExists: true,
		};
		const meta = {
			name: 'Test',
			federation: 'all',
			manifestJsonOverride: '',
			ugcVisibilityForVisitor: 'all',
		};
		const templateService = new HtmlTemplateService(
			config as never,
			meta as never,
			{ packDetailed: vi.fn().mockResolvedValue({ version: '2026.12.0' }) } as never,
		);
		const common = await templateService.getCommonData();

		const embedHtml = String(await BaseEmbed({ ...common }));
		expect(embedHtml).toContain('<meta name="referrer" content="origin"/>');
		expect(embedHtml).not.toContain('name="referer"');

		const clientServer = new ClientServerService(
			config as never,
			meta as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			templateService,
			{ logger: { info: vi.fn(), error: vi.fn() } } as never,
		);

		const fastify = Fastify();
		await fastify.register(clientServer.createServer);
		try {
			const normalRes = await fastify.inject({ method: 'GET', url: '/' });
			expect(normalRes.statusCode).toBe(200);
			expect(normalRes.headers['cache-control']).toBe('public, max-age=0, s-maxage=60, must-revalidate');
			expect(normalRes.headers['referrer-policy']).toBeUndefined();
			expect(normalRes.body).toContain('<meta name="referrer" content="origin"/>');
			expect(normalRes.body).not.toContain('name="referer"');

			const ticket = 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';
			const handoffRes = await fastify.inject({ method: 'GET', url: `/?pwa_handoff=${ticket}` });
			expect(handoffRes.statusCode).toBe(200);
			expect(handoffRes.headers['cache-control']).toBe('no-store, private');
			expect(handoffRes.headers['referrer-policy']).toBe('no-referrer');
			expect(handoffRes.body).toContain('<meta name="referrer" content="no-referrer"/>');
			expect(handoffRes.body).not.toContain('content="origin"');
		} finally {
			await fastify.close();
		}
	});

	async function createStaticServer(rootDir: string) {
		const config = {
			rootDir,
			version: '2026.12.0',
			url: 'https://example.com',
			host: 'example.com',
			frontendManifestExists: true,
			frontendEmbedManifestExists: true,
			pakkiManifestExists: true,
		};
		const meta = {
			name: 'Test',
			federation: 'all',
			manifestJsonOverride: '',
			ugcVisibilityForVisitor: 'all',
		};
		const templateService = new HtmlTemplateService(
			config as never,
			meta as never,
			{ packDetailed: vi.fn().mockResolvedValue({ version: '2026.12.0' }) } as never,
		);
		const clientServer = new ClientServerService(
			config as never,
			meta as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			templateService,
			{ logger: { info: vi.fn(), error: vi.fn() } } as never,
		);

		const fastify = Fastify();
		await fastify.register(clientServer.createServer);
		return fastify;
	}

	test('serves small Vite assets in one pass when no compressed variants exist', async () => {
		const { feDir } = await createFixture();
		const allowedPath = vi.fn(() => true);
		const fastify = Fastify();
		await fastify.register(fastifyStatic, { root: feDir, prefix: '/vite/', preCompressed: true, index: false, allowedPath });
		try {
			const response = await fastify.inject({
				url: '/vite/loader/boot.js',
				headers: { 'accept-encoding': 'gzip, deflate, br, zstd' },
			});
			expect(response.body).toBe('console.log("fe");');
			expect(allowedPath).toHaveBeenCalledTimes(1);
		} finally {
			await fastify.close();
		}
	});

	test('negotiates precompressed assets without changing MIME, validation or cache lifetimes', async () => {
		const { rootDir, feDir, embedDir, pakkiDir } = await createFixture();
		const files = [
			[feDir, '/vite/', 'manifest.json', 'application/json', 'public, no-cache'],
			[feDir, '/vite/', 'loader/style.css', 'text/css', 'public, no-cache'],
			[embedDir, '/embed_vite/', 'bundle.js', 'javascript', 'public, max-age=31536000, immutable'],
			[pakkiDir, '/pakki_vite/', 'bundle.js', 'javascript', 'public, max-age=31536000, immutable'],
			[path.join(rootDir, 'built/_frontend_dist_'), '/assets/', 'locales/ja-JP.sw.2026.12.0.json', 'application/json', 'public, max-age=31536000, immutable'],
			[path.join(rootDir, 'built/_sw_dist_'), '/', 'sw.js', 'javascript', 'no-cache'],
		];
		const body = Buffer.from('misskey'.repeat(500));
		const br = brotliCompressSync(body);
		const gz = gzipSync(body);
		const zstd = zstdCompressSync(body);
		for (const [dir, , file] of files) {
			const target = path.join(dir, file);
			await fs.mkdir(path.dirname(target), { recursive: true });
			await fs.writeFile(target, body);
			await fs.writeFile(target + '.br', br);
			await fs.writeFile(target + '.gz', gz);
			await fs.writeFile(target + '.zst', zstd);
		}
		vi.stubEnv('NODE_ENV', 'production');
		try {
			const fastify = await createStaticServer(rootDir);
			try {
				for (const [, prefix, file, mime, policy] of files) {
					const url = prefix + file;
					const headers = { 'accept-encoding': 'gzip, deflate, br, zstd' };
					const encoded = await fastify.inject({ url, headers });
					expect(encoded.statusCode).toBe(200);
					expect(encoded.headers['content-encoding']).toBe('br');
					expect(encoded.headers['content-type']).toContain(mime);
					expect(encoded.headers['cache-control']).toBe(policy);
					expect(encoded.headers.vary).toMatch(/accept-encoding/i);
					expect(encoded.rawPayload.equals(br)).toBe(true);
					const checked = await fastify.inject({ url, headers: { ...headers, 'if-none-match': encoded.headers.etag } });
					expect(checked.statusCode).toBe(304);
					const zstdHeaders = { 'accept-encoding': 'br;q=0.7, zstd, gzip;q=0.5' };
					const compressed = await fastify.inject({ url, headers: zstdHeaders });
					expect(compressed.statusCode).toBe(200);
					expect(compressed.headers['content-encoding']).toBe('zstd');
					expect(compressed.headers['content-type']).toContain(mime);
					expect(compressed.headers['cache-control']).toBe(policy);
					expect(compressed.headers.vary).toMatch(/accept-encoding/i);
					expect(compressed.rawPayload.equals(zstd)).toBe(true);
					const validated = await fastify.inject({ url, headers: { ...zstdHeaders, 'if-none-match': compressed.headers.etag } });
					expect(validated.statusCode).toBe(304);
					const gzip = await fastify.inject({ url, headers: { 'accept-encoding': 'br;q=0, zstd;q=0, gzip' } });
					expect(gzip.headers['content-encoding']).toBe('gzip');
					expect(gzip.rawPayload.equals(gz)).toBe(true);
					const plain = await fastify.inject({ url, headers: { 'accept-encoding': 'identity, zstd;q=0.3' } });
					expect(plain.headers['content-encoding']).toBeUndefined();
					expect(plain.rawPayload.equals(body)).toBe(true);
				}
				const url = '/pakki_vite/bundle.js';
				const headers = { 'accept-encoding': 'gzip, zstd' };
				const head = await fastify.inject({ url, method: 'HEAD', headers });
				expect(head.headers['content-encoding']).toBe('zstd');
				expect(head.headers['content-length']).toBe(String(zstd.length));
				expect(head.body).toBe('');
				await fs.unlink(path.join(pakkiDir, 'bundle.js.zst'));
				const fallback = await fastify.inject({ url, headers });
				expect(fallback.headers['content-encoding']).toBe('gzip');
				expect(fallback.rawPayload.equals(gz)).toBe(true);
				const small = await fastify.inject({ url: '/vite/loader/boot.js', headers: { 'accept-encoding': 'br, zstd, gzip' } });
				expect(small.body).toBe('console.log("fe");');
				expect(small.headers['content-encoding']).toBeUndefined();
			} finally {
				await fastify.close();
			}
		} finally {
			vi.unstubAllEnvs();
		}
	});

	test('serves content-hashed font chunks and Lexend variable font as 1-year immutable while keeping other unhashed fonts short-lived', async () => {
		const { rootDir } = await createFixture();
		const chunkHash64 = 'a'.repeat(64);
		const chunkHash32 = 'b'.repeat(32);
		const wenkaiChunkDir = path.join(rootDir, 'packages/backend/assets/fonts/LXGWWenKai/chunks');
		const jhlstChunkDir = path.join(rootDir, 'packages/backend/assets/fonts/KingHwaOldSong/chunks');
		await fs.mkdir(wenkaiChunkDir, { recursive: true });
		await fs.mkdir(jhlstChunkDir, { recursive: true });
		await fs.mkdir(path.join(rootDir, 'packages/frontend/assets'), { recursive: true });
		await fs.mkdir(path.join(rootDir, 'built/_frontend_dist_'), { recursive: true });
		await fs.mkdir(path.join(rootDir, 'built/tarball'), { recursive: true });

		await fs.writeFile(path.join(wenkaiChunkDir, `${chunkHash64}.woff2`), 'woff2-64');
		await fs.writeFile(path.join(jhlstChunkDir, `${chunkHash32}.woff2`), 'woff2-32');
		await fs.writeFile(path.join(rootDir, 'packages/backend/assets/fonts/Lexend-VariableFont_wght.woff2'), 'woff2-lexend');
		await fs.writeFile(path.join(rootDir, 'packages/backend/assets/fonts/CustomUnhashed.woff2'), 'woff2-unhashed');

		expect(isImmutableStaticFontAsset(`fonts/LXGWWenKai/chunks/${chunkHash64}.woff2`)).toBe(true);
		expect(isImmutableStaticFontAsset('fonts/Lexend-VariableFont_wght.woff2')).toBe(true);
		expect(isImmutableStaticFontAsset('fonts/Lexend-VariableFont_wght.deadbeef.woff2')).toBe(true);
		expect(isImmutableStaticFontAsset('fonts/CustomUnhashed.woff2')).toBe(false);
		expect(isImmutableStaticFontAsset('fonts/Lexend-VariableFont_wght.css')).toBe(false);

		const fastify = await createStaticServer(rootDir);
		try {
			const wenkaiRes = await fastify.inject({
				method: 'GET',
				url: `/static-assets/fonts/LXGWWenKai/chunks/${chunkHash64}.woff2`,
			});
			expect(wenkaiRes.statusCode).toBe(200);
			expect(wenkaiRes.headers['cache-control']).toBe('public, max-age=31536000, immutable');

			const jhlstRes = await fastify.inject({
				method: 'GET',
				url: `/static-assets/fonts/KingHwaOldSong/chunks/${chunkHash32}.woff2`,
			});
			expect(jhlstRes.statusCode).toBe(200);
			expect(jhlstRes.headers['cache-control']).toBe('public, max-age=31536000, immutable');

			const lexendRes = await fastify.inject({
				method: 'GET',
				url: '/static-assets/fonts/Lexend-VariableFont_wght.woff2',
			});
			expect(lexendRes.statusCode).toBe(200);
			expect(lexendRes.headers['cache-control']).toBe('public, max-age=31536000, immutable');

			const lexendVersionedRes = await fastify.inject({
				method: 'GET',
				url: '/static-assets/fonts/Lexend-VariableFont_wght.woff2?v=1',
			});
			expect(lexendVersionedRes.statusCode).toBe(200);
			expect(lexendVersionedRes.headers['cache-control']).toBe('public, max-age=31536000, immutable');

			const unhashedRes = await fastify.inject({
				method: 'GET',
				url: '/static-assets/fonts/CustomUnhashed.woff2',
			});
			expect(unhashedRes.statusCode).toBe(200);
			expect(unhashedRes.headers['cache-control']).toBe('public, max-age=604800');
		} finally {
			await fastify.close();
		}
	});

	test('serves cached /_boot_shell_ and / with strong/weak ETag 304 and invalidates on meta or internal events', async () => {
		const { rootDir } = await createFixture();
		await Promise.all([
			fs.mkdir(path.join(rootDir, 'packages/backend/assets'), { recursive: true }),
			fs.mkdir(path.join(rootDir, 'packages/frontend/assets'), { recursive: true }),
			fs.mkdir(path.join(rootDir, 'built/_frontend_dist_'), { recursive: true }),
			fs.mkdir(path.join(rootDir, 'built/_sw_dist_'), { recursive: true }),
			fs.mkdir(path.join(rootDir, 'built/tarball'), { recursive: true }),
		]);

		const config = {
			rootDir,
			version: '2026.12.0',
			url: 'https://example.com',
			host: 'example.com',
			frontendManifestExists: true,
			frontendEmbedManifestExists: true,
			pakkiManifestExists: true,
		};
		const meta: Record<string, unknown> = {
			name: 'Test Alpha',
			federation: 'all',
			manifestJsonOverride: '',
			ugcVisibilityForVisitor: 'all',
		};
		let adRev = 0;
		const packDetailed = vi.fn().mockImplementation(async () => ({
			version: '2026.12.0',
			name: meta.name,
			ads: adRev === 0 ? [] : [{ id: `ad-${adRev}` }],
		}));
		const listeners = new Map<string, (channel: string, raw: string) => void>();
		const fakeRedisForSub = {
			on: (event: string, cb: (channel: string, raw: string) => void) => {
				listeners.set(event, cb);
			},
			off: (event: string) => {
				listeners.delete(event);
			},
			subscribe: vi.fn(),
			unsubscribe: vi.fn(),
		};

		const templateService = new HtmlTemplateService(
			config as never,
			meta as never,
			{ packDetailed } as never,
			fakeRedisForSub as never,
		);
		const clientServer = new ClientServerService(
			config as never,
			meta as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			templateService,
			{ logger: { info: vi.fn(), error: vi.fn() } } as never,
		);

		const fastify = Fastify();
		await fastify.register(clientServer.createServer);
		try {
			expect(matchesIfNoneMatch('"abc"', '"abc"')).toBe(true);
			expect(matchesIfNoneMatch('W/"abc"', '"abc"')).toBe(true);
			expect(matchesIfNoneMatch('"other", W/"abc"', '"abc"')).toBe(true);
			expect(matchesIfNoneMatch('*', '"abc"')).toBe(true);
			expect(matchesIfNoneMatch('"xyz"', '"abc"')).toBe(false);
			expect(matchesIfNoneMatch(undefined, '"abc"')).toBe(false);

			const firstShell = await fastify.inject({ method: 'GET', url: '/_boot_shell_' });
			expect(firstShell.statusCode).toBe(200);
			expect(firstShell.headers['cache-control']).toBe('public, max-age=0, s-maxage=60, must-revalidate');
			expect(firstShell.headers['x-robots-tag']).toBe('noindex');
			const etag = firstShell.headers['etag'];
			expect(typeof etag).toBe('string');
			expect(packDetailed).toHaveBeenCalledTimes(1);

			const secondShellStrong = await fastify.inject({
				method: 'GET',
				url: '/_boot_shell_',
				headers: { 'if-none-match': etag },
			});
			expect(secondShellStrong.statusCode).toBe(304);
			expect(secondShellStrong.body).toBe('');
			expect(secondShellStrong.headers['etag']).toBe(etag);
			expect(packDetailed).toHaveBeenCalledTimes(1);

			const secondShellWeak = await fastify.inject({
				method: 'GET',
				url: '/_boot_shell_',
				headers: { 'if-none-match': `W/${etag}` },
			});
			expect(secondShellWeak.statusCode).toBe(304);
			expect(secondShellWeak.body).toBe('');
			expect(packDetailed).toHaveBeenCalledTimes(1);

			const root304 = await fastify.inject({
				method: 'GET',
				url: '/',
				headers: { 'if-none-match': `W/${etag}` },
			});
			expect(root304.statusCode).toBe(304);
			expect(root304.headers['cache-control']).toBe('public, max-age=0, s-maxage=60, must-revalidate');
			expect(packDetailed).toHaveBeenCalledTimes(1);

			const ticket = 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';
			const handoffRes = await fastify.inject({
				method: 'GET',
				url: `/?pwa_handoff=${ticket}`,
				headers: { 'if-none-match': etag },
			});
			expect(handoffRes.statusCode).toBe(200);
			expect(handoffRes.headers['cache-control']).toBe('no-store, private');
			expect(packDetailed).toHaveBeenCalledTimes(2);

			meta.name = 'Test Beta';
			const updatedShell = await fastify.inject({
				method: 'GET',
				url: '/_boot_shell_',
				headers: { 'if-none-match': etag },
			});
			expect(updatedShell.statusCode).toBe(200);
			expect(updatedShell.body).toContain('Test Beta');
			const updatedEtag = updatedShell.headers['etag'];
			expect(updatedEtag).not.toBe(etag);
			expect(packDetailed).toHaveBeenCalledTimes(3);

			adRev = 1;
			templateService.invalidateBaseShellCache();
			const afterAdInvalidation = await fastify.inject({
				method: 'GET',
				url: '/_boot_shell_',
				headers: { 'if-none-match': updatedEtag },
			});
			expect(afterAdInvalidation.statusCode).toBe(200);
			expect(afterAdInvalidation.body).toContain('ad-1');
			expect(packDetailed).toHaveBeenCalledTimes(4);

			adRev = 2;
			const onMessage = listeners.get('message');
			expect(onMessage).toBeTypeOf('function');
			onMessage?.('misskey', JSON.stringify({ channel: 'internal', message: { type: 'adUpdated', body: {} } }));
			const afterRedisAd = await fastify.inject({
				method: 'GET',
				url: '/_boot_shell_',
				headers: { 'if-none-match': afterAdInvalidation.headers['etag'] },
			});
			expect(afterRedisAd.statusCode).toBe(200);
			expect(afterRedisAd.body).toContain('ad-2');
			expect(packDetailed).toHaveBeenCalledTimes(5);

			const detachedPrefetch = await fastify.inject({
				method: 'GET',
				url: '/_sw_boot_prefetch_?key=classic%3Au1%3Anotes%2Ftimeline%3A%5B%5D',
			});
			expect(detachedPrefetch.statusCode).toBe(204);
			expect(detachedPrefetch.headers['cache-control']).toBe('no-store');
		} finally {
			templateService.dispose();
			await fastify.close();
		}
	});

	test('keeps strong ETag byte-identical across cluster workers and TTL rechecks, advances monotonically on A->B->A reverts, and reconverges after Redis recovery', async () => {
		vi.useFakeTimers();
		try {
			vi.setSystemTime(new Date('2026-12-27T00:00:00.000Z'));
			const { rootDir } = await createFixture();
			const config = {
				rootDir,
				version: '2026.12.0',
				url: 'https://example.com',
				host: 'example.com',
				frontendManifestExists: true,
				frontendEmbedManifestExists: true,
				pakkiManifestExists: true,
			};
			const meta = {
				name: 'Cluster Stable',
				federation: 'all',
			};
			const redisStore = new Map<string, string>();
			let redisOutage = false;
			const fakeRedis = {
				set: vi.fn(async (key: string, val: string) => {
					if (redisOutage) throw new Error('redis down');
					redisStore.set(key, val);
					return 'OK';
				}),
				get: vi.fn(async (key: string) => {
					if (redisOutage) throw new Error('redis down');
					return redisStore.get(key) ?? null;
				}),
				eval: vi.fn(async (_script: string, _numKeys: number, key: string, contentDigest: string, candidateNowStr: string) => {
					if (redisOutage) throw new Error('redis down');
					const candidateNow = Number.parseInt(candidateNowStr, 10) || 0;
					const raw = redisStore.get(key);
					let curDigest: string | null = null;
					let curTs = 0;
					if (raw) {
						try {
							const parsed = JSON.parse(raw) as { contentDigest?: string; generatedAt?: number };
							if (typeof parsed.contentDigest === 'string') curDigest = parsed.contentDigest;
							if (typeof parsed.generatedAt === 'number' && Number.isFinite(parsed.generatedAt)) curTs = parsed.generatedAt;
						} catch {
						}
					}
					if (curDigest === contentDigest && curTs > 0) {
						redisStore.set(key, JSON.stringify({ contentDigest, generatedAt: curTs }));
						return curTs;
					}
					const nextTs = curTs + 1 > candidateNow ? curTs + 1 : candidateNow;
					redisStore.set(key, JSON.stringify({ contentDigest, generatedAt: nextTs }));
					return nextTs;
				}),
			};

			const workerA = new HtmlTemplateService(
				config as never,
				meta as never,
				{ packDetailed: vi.fn().mockImplementation(async () => ({ version: '2026.12.0', name: meta.name })) } as never,
				undefined,
				fakeRedis as never,
			);
			const workerB = new HtmlTemplateService(
				config as never,
				meta as never,
				{ packDetailed: vi.fn().mockImplementation(async () => ({ version: '2026.12.0', name: meta.name })) } as never,
				undefined,
				fakeRedis as never,
			);

			const shellA1 = await workerA.getCachedBaseShell();
			vi.advanceTimersByTime(50);
			const shellB1 = await workerB.getCachedBaseShell();
			expect(shellB1.etag).toBe(shellA1.etag);
			expect(shellB1.generatedAt).toBe(shellA1.generatedAt);
			expect(shellB1.html).toBe(shellA1.html);

			meta.name = 'Cluster Promo';
			workerA.invalidateBaseShellCache();
			workerB.invalidateBaseShellCache();
			const shellPromo = await workerA.getCachedBaseShell();
			expect(shellPromo.generatedAt).toBeGreaterThan(shellA1.generatedAt);
			expect(shellPromo.etag).not.toBe(shellA1.etag);

			meta.name = 'Cluster Stable';
			workerA.invalidateBaseShellCache();
			workerB.invalidateBaseShellCache();
			const shellReverted = await workerB.getCachedBaseShell();
			expect(shellReverted.generatedAt).toBeGreaterThan(shellPromo.generatedAt);
			expect(shellReverted.etag).not.toBe(shellPromo.etag);

			redisStore.clear();
			redisOutage = true;
			vi.advanceTimersByTime(6 * 60 * 1000);
			const shellAOutage = await workerA.getCachedBaseShell();
			redisOutage = false;
			vi.advanceTimersByTime(100);
			const shellBAfterExpiry = await workerB.getCachedBaseShell();
			expect(shellBAfterExpiry.generatedAt).not.toBe(shellAOutage.generatedAt);

			vi.advanceTimersByTime(6 * 60 * 1000);
			const shellAReconverged = await workerA.getCachedBaseShell();
			expect(shellAReconverged.generatedAt).toBe(shellBAfterExpiry.generatedAt);
			expect(shellAReconverged.etag).toBe(shellBAfterExpiry.etag);
			expect(shellAReconverged.html).toBe(shellBAfterExpiry.html);
		} finally {
			vi.useRealTimers();
		}
	});

	test('enforces safe edge caching boundaries, emits Early Hints Link headers, and checks /flush same-origin with mirrors', async () => {
		const { rootDir } = await createFixture();
		await Promise.all([
			fs.mkdir(path.join(rootDir, 'packages/backend/assets'), { recursive: true }),
			fs.mkdir(path.join(rootDir, 'packages/frontend/assets'), { recursive: true }),
			fs.mkdir(path.join(rootDir, 'built/_frontend_dist_'), { recursive: true }),
			fs.mkdir(path.join(rootDir, 'built/_sw_dist_'), { recursive: true }),
			fs.mkdir(path.join(rootDir, 'built/tarball'), { recursive: true }),
		]);

		const config = {
			rootDir,
			version: '2026.12.0',
			url: 'https://pari.cafe',
			host: 'pari.cafe',
			mediaProxy: 'https://resp.pari.network',
			frontendManifestExists: true,
			frontendEmbedManifestExists: true,
			pakkiManifestExists: true,
		};
		const meta: Record<string, unknown> = {
			name: 'Edge Hints',
			federation: 'all',
			manifestJsonOverride: '',
			ugcVisibilityForVisitor: 'all',
			useObjectStorage: true,
			objectStorageBaseUrl: 'https://eu-federal-media.pari.network',
			iconUrl: null,
		};
		const templateService = new HtmlTemplateService(
			config as never,
			meta as never,
			{ packDetailed: vi.fn().mockResolvedValue({ version: '2026.12.0' }) } as never,
		);
		const clientServer = new ClientServerService(
			config as never,
			meta as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			templateService,
			{ logger: { info: vi.fn(), error: vi.fn() } } as never,
		);
		const fastify = Fastify({ trustProxy: true });
		await fastify.register(clientServer.createServer);
		try {
			const cleanRoot = await fastify.inject({ method: 'GET', url: '/' });
			expect(cleanRoot.statusCode).toBe(200);
			expect(cleanRoot.headers['cache-control']).toBe('public, max-age=0, s-maxage=60, must-revalidate');
			expect(cleanRoot.headers['link']).toBe(
				'<https://resp.pari.network>; rel=preconnect, <https://eu-federal-media.pari.network>; rel=preconnect, </static-assets/splash.png>; rel=preload; as=image',
			);
			expect(String(cleanRoot.headers['link'])).not.toContain('/vite/');
			expect(String(cleanRoot.headers['link'])).not.toContain('/pakki_vite/');

			meta.objectStorageBaseUrl = 'https://resp.pari.network';
			meta.iconUrl = 'https://pari.cafe/custom-icon.png';
			const sameOriginIconRoot = await fastify.inject({
				method: 'GET',
				url: '/',
				headers: { host: 'pari.cafe' },
			});
			expect(sameOriginIconRoot.headers['link']).toBe(
				'<https://resp.pari.network>; rel=preconnect, </custom-icon.png>; rel=preload; as=image',
			);

			meta.iconUrl = 'https://cdn.other.example/custom-icon.png';
			const crossOriginIconRoot = await fastify.inject({ method: 'GET', url: '/' });
			expect(crossOriginIconRoot.headers['link']).toBe('<https://resp.pari.network>; rel=preconnect');

			meta.iconUrl = null;
			meta.objectStorageBaseUrl = '';
			meta.objectStorageEndpoint = 'http://[bad';
			const malformedEndpointRoot = await fastify.inject({ method: 'GET', url: '/' });
			expect(malformedEndpointRoot.statusCode).toBe(200);
			expect(malformedEndpointRoot.headers['link']).toBe(
				'<https://resp.pari.network>; rel=preconnect, </static-assets/splash.png>; rel=preload; as=image',
			);
			meta.objectStorageEndpoint = null;

			const pakkiQuery = await fastify.inject({ method: 'GET', url: '/?ui=pakki' });
			expect(String(pakkiQuery.headers['cache-control'])).not.toContain('s-maxage');
			expect(String(pakkiQuery.headers['link'])).toContain('</pakki_vite/assets/pakki.css>; rel=preload; as=style');
			expect(String(pakkiQuery.headers['link'])).toContain('</pakki_vite/scripts/pakki-entry.js>; rel=modulepreload');

			const pakkiStandalone = await fastify.inject({ method: 'GET', url: '/?pakki=standalone' });
			expect(String(pakkiStandalone.headers['cache-control'])).not.toContain('s-maxage');
			expect(String(pakkiStandalone.headers['link'])).toContain('</pakki_vite/scripts/pakki-entry.js>; rel=modulepreload');

			for (const url of ['/?pwa_handoff=abc123', '/?__mk_sw_bypass=1', '/timeline', '/notes/123']) {
				const res = await fastify.inject({ method: 'GET', url });
				expect(String(res.headers['cache-control'] ?? '')).not.toContain('s-maxage');
			}

			const bootShellQuery = await fastify.inject({ method: 'GET', url: '/_boot_shell_?v=1' });
			expect(bootShellQuery.headers['cache-control']).toBe('private, no-cache, must-revalidate');

			const flushMirror = await fastify.inject({
				method: 'GET',
				url: '/flush',
				headers: {
					'x-forwarded-proto': 'https',
					'x-forwarded-host': 'pari.icu',
					'sec-fetch-site': 'same-origin',
					'sec-fetch-dest': 'document',
					'sec-fetch-mode': 'navigate',
					origin: 'https://pari.icu',
				},
			});
			expect(flushMirror.headers['clear-site-data']).toBe('"*"');

			const flushDirect = await fastify.inject({
				method: 'GET',
				url: '/flush',
				headers: {
					'x-forwarded-proto': 'https',
					host: 'pari.icu',
					'sec-fetch-site': 'none',
					'sec-fetch-dest': 'document',
					'sec-fetch-mode': 'navigate',
				},
			});
			expect(flushDirect.headers['clear-site-data']).toBe('"*"');

			const flushCrossSite = await fastify.inject({
				method: 'GET',
				url: '/flush',
				headers: {
					'x-forwarded-proto': 'https',
					host: 'pari.icu',
					'sec-fetch-site': 'cross-site',
					'sec-fetch-dest': 'document',
					'sec-fetch-mode': 'navigate',
					origin: 'https://evil.example',
				},
			});
			expect(flushCrossSite.headers['clear-site-data']).toBeUndefined();

			const flushCrossReferer = await fastify.inject({
				method: 'GET',
				url: '/flush',
				headers: {
					'x-forwarded-proto': 'https',
					host: 'pari.icu',
					'sec-fetch-dest': 'document',
					'sec-fetch-mode': 'navigate',
					referer: 'https://evil.example/page',
				},
			});
			expect(flushCrossReferer.headers['clear-site-data']).toBeUndefined();
		} finally {
			templateService.dispose();
			await fastify.close();
		}
	});

	test('preserves 4xx status codes with debug logging while keeping 5xx ErrorPage and error logging', async () => {
		const { rootDir } = await createFixture();
		await Promise.all([
			fs.mkdir(path.join(rootDir, 'packages/backend/assets'), { recursive: true }),
			fs.mkdir(path.join(rootDir, 'packages/frontend/assets'), { recursive: true }),
			fs.mkdir(path.join(rootDir, 'built/_frontend_dist_'), { recursive: true }),
			fs.mkdir(path.join(rootDir, 'built/_sw_dist_'), { recursive: true }),
			fs.mkdir(path.join(rootDir, 'built/tarball'), { recursive: true }),
		]);

		const config = {
			rootDir,
			version: '2026.12.0',
			url: 'https://example.com',
			host: 'example.com',
			frontendManifestExists: true,
			frontendEmbedManifestExists: true,
			pakkiManifestExists: true,
		};
		const meta = {
			name: 'Test',
			federation: 'all',
			manifestJsonOverride: '',
			ugcVisibilityForVisitor: 'all',
		};
		const templateService = new HtmlTemplateService(
			config as never,
			meta as never,
			{ packDetailed: vi.fn().mockResolvedValue({ version: '2026.12.0' }) } as never,
		);
		const logger = {
			info: vi.fn(),
			debug: vi.fn(),
			error: vi.fn(),
		};
		const clientServer = new ClientServerService(
			config as never,
			meta as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			templateService,
			{ logger } as never,
		);

		const fastify = Fastify();
		await fastify.register(clientServer.createServer);
		try {
			const assetsDir = await fastify.inject({ method: 'GET', url: '/assets/' });
			expect(assetsDir.statusCode).toBe(403);
			expect(assetsDir.headers['content-type']).toContain('text/plain');
			expect(assetsDir.headers['cache-control']).toBe('private, no-cache');

			const pakkiDirRes = await fastify.inject({ method: 'GET', url: '/pakki_vite/' });
			expect(pakkiDirRes.statusCode).toBe(403);
			expect(pakkiDirRes.headers['content-type']).toContain('text/plain');

			const badUri = await fastify.inject({ method: 'GET', url: '/assets/%E0%A4%A' });
			expect(badUri.statusCode).toBe(400);

			const shellSpy = vi.spyOn(templateService, 'getCachedBaseShell');
			shellSpy.mockRejectedValueOnce(Object.assign(new Error('Bad Request'), { statusCode: 400 }));
			const badReqRes = await fastify.inject({ method: 'GET', url: '/' });
			expect(badReqRes.statusCode).toBe(400);
			expect(badReqRes.headers['content-type']).toContain('text/plain');
			expect(badReqRes.body).toBe('Bad Request');

			shellSpy.mockRejectedValueOnce(Object.assign(new Error('Not Found'), { statusCode: 404 }));
			const notFoundRes = await fastify.inject({ method: 'GET', url: '/' });
			expect(notFoundRes.statusCode).toBe(404);
			expect(notFoundRes.headers['content-type']).toContain('text/plain');
			expect(notFoundRes.body).toBe('Not Found');

			expect(logger.error).not.toHaveBeenCalled();
			expect(logger.debug).toHaveBeenCalled();

			shellSpy.mockRejectedValueOnce(new Error('boom'));
			const serverErrRes = await fastify.inject({ method: 'GET', url: '/' });
			expect(serverErrRes.statusCode).toBe(500);
			expect(serverErrRes.headers['content-type']).toContain('text/html');
			expect(serverErrRes.headers['cache-control']).toBe('max-age=10, must-revalidate');
			expect(logger.error).toHaveBeenCalledTimes(1);
		} finally {
			templateService.dispose();
			await fastify.close();
		}
	});
});
