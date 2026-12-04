/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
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
		const pakkiStandaloneDir = path.join(rootDir, 'built/_pakki_standalone_vite_');
		await fs.mkdir(path.join(feDir, 'loader'), { recursive: true });
		await fs.mkdir(path.join(embedDir, 'loader'), { recursive: true });
		await fs.mkdir(pakkiDir, { recursive: true });
		await fs.mkdir(pakkiStandaloneDir, { recursive: true });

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
				imports: ['_b.js'],
			},
			'_b.js': {
				file: 'scripts/b.js',
				css: ['assets/b.css'],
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

		await fs.writeFile(path.join(pakkiStandaloneDir, 'manifest.json'), JSON.stringify({
			'src/boot.tsx': {
				file: 'scripts/pakki-standalone-entry.js',
				isEntry: true,
				css: ['assets/pakki-standalone.css'],
				imports: ['_ps1.js'],
			},
			'_ps1.js': {
				file: 'scripts/pakki-standalone-chunk.js',
			},
		}));

		return { rootDir, feDir, embedDir, pakkiDir, pakkiStandaloneDir };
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
				modulePreloads: ['scripts/a.js', 'scripts/b.js'],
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
		expect(baseHtml).toContain('const CLIENT_PRELOADS = ["scripts/a.js","scripts/b.js"];');
		expect(baseHtml).not.toContain('rel="prefetch"');

		const embedHtml = String(await BaseEmbed({ ...common }));
		expect(embedHtml).toContain('const CLIENT_PRELOADS = ["scripts/e1.js","scripts/e2.js","scripts/e3.js"];');
	});

	test('loads pakkiViteFiles and pakkiStandaloneViteFiles and injects both manifest bindings', async () => {
		const { rootDir } = await createFixture();
		const service = new HtmlTemplateService(
			{
				rootDir,
				version: '2026.11.1',
				url: 'https://example.com',
				frontendManifestExists: true,
				frontendEmbedManifestExists: true,
				pakkiManifestExists: true,
				pakkiStandaloneManifestExists: true,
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
		expect(common.pakkiStandaloneViteFiles).toEqual({
			entryJs: 'scripts/pakki-standalone-entry.js',
			css: ['assets/pakki-standalone.css'],
			modulePreloads: ['scripts/pakki-standalone-chunk.js'],
		});

		const baseHtml = String(await BasePage({ ...common }));
		expect(baseHtml).toContain('const PAKKI_ENTRY = "scripts/pakki-entry.js";');
		expect(baseHtml).toContain('const PAKKI_PRELOADS = ["scripts/pakki-chunk.js"];');
		expect(baseHtml).toContain('const PAKKI_CSS = ["assets/pakki.css"];');
		expect(baseHtml).toContain('const PAKKI_STANDALONE_ENTRY = "scripts/pakki-standalone-entry.js";');
		expect(baseHtml).toContain('const PAKKI_STANDALONE_PRELOADS = ["scripts/pakki-standalone-chunk.js"];');
		expect(baseHtml).toContain('const PAKKI_STANDALONE_CSS = ["assets/pakki-standalone.css"];');
	});
});
