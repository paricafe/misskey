/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import Fastify from 'fastify';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ClientServerService } from './ClientServerService.js';
import { HtmlTemplateService } from './HtmlTemplateService.js';
import { BasePage } from './views/base.js';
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

		const embedHtml = String(await BaseEmbed({ ...common }));
		expect(embedHtml).toContain('const CLIENT_PRELOADS = ["scripts/e1.js","scripts/e2.js","scripts/e3.js"];');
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
			expect(normalRes.headers['cache-control']).toBe('public, no-cache');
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

	test('serves content-hashed font chunks across all localized font families as 1-year immutable while keeping unhashed fonts short-lived', async () => {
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
		await fs.writeFile(path.join(rootDir, 'packages/backend/assets/fonts/Lexend-VariableFont_wght.woff2'), 'woff2-unhashed');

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

			const unhashedRes = await fastify.inject({
				method: 'GET',
				url: '/static-assets/fonts/Lexend-VariableFont_wght.woff2',
			});
			expect(unhashedRes.statusCode).toBe(200);
			expect(unhashedRes.headers['cache-control']).toBe('public, max-age=604800');
		} finally {
			await fastify.close();
		}
	});
});
