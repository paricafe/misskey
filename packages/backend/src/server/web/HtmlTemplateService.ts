/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { resolve } from 'node:path';
import { promises as fsp } from 'node:fs';
import { languages } from 'i18n/const';
import { Inject, Injectable } from '@nestjs/common';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { htmlSafeJsonStringify } from '@/misc/json-stringify-html-safe.js';
import { MetaEntityService } from '@/core/entities/MetaEntityService.js';
import type { FastifyReply } from 'fastify';
import type { Manifest } from 'vite';
import type { Config } from '@/config.js';
import type { MiMeta } from '@/models/Meta.js';
import type { CommonData, ViteFiles } from './views/_.js';

const readText = (p: string) => fsp.readFile(p, 'utf-8').catch(() => null);

@Injectable()
export class HtmlTemplateService {
	private frontendAssetsLoaded = false;
	private frontendAssetsPromise: Promise<void> | null = null;
	private readonly frontendViteBuilt: string;
	private readonly frontendEmbedViteBuilt: string;
	private readonly pakkiViteBuilt: string;
	public frontendViteFiles: ViteFiles | null = null;
	public frontendBootloaderJs: string | null = null;
	public frontendBootloaderCss: string | null = null;
	public frontendEmbedViteFiles: ViteFiles | null = null;
	public frontendEmbedBootloaderJs: string | null = null;
	public frontendEmbedBootloaderCss: string | null = null;
	public pakkiViteFiles: ViteFiles | null = null;

	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.meta) private meta: MiMeta,
		private metaEntityService: MetaEntityService,
	) {
		this.frontendViteBuilt = resolve(this.config.rootDir, 'built/_frontend_vite_');
		this.frontendEmbedViteBuilt = resolve(this.config.rootDir, 'built/_frontend_embed_vite_');
		this.pakkiViteBuilt = resolve(this.config.rootDir, 'built/_pakki_vite_');
	}

	@bindThis
	private collectViteAssetFiles(manifest: Manifest): ViteFiles {
		const entry = Object.values(manifest).find(c => c.isEntry);
		if (!entry) return { entryJs: null, css: [], modulePreloads: [] };

		const seen = new Set<string>();
		const cssFiles = new Set<string>(entry.css ?? []);
		const modulePreloads = new Set<string>();

		const walk = (imports?: string[]) => {
			if (!Array.isArray(imports)) return;
			for (const id of imports) {
				if (seen.has(id)) continue;
				seen.add(id);
				const chunk = manifest[id];
				if (!chunk) continue;
				chunk.css?.forEach(c => cssFiles.add(c));
				walk(chunk.imports);
			}
		};
		for (const id of entry.imports ?? []) {
			const file = manifest[id]?.file;
			if (file) modulePreloads.add(file);
		}
		walk(entry.imports);

		const mainBootChunk = manifest['src/boot/main-boot.ts'];
		if (mainBootChunk) {
			if (mainBootChunk.file) modulePreloads.add(mainBootChunk.file);
			mainBootChunk.css?.forEach(c => cssFiles.add(c));
			if (Array.isArray(mainBootChunk.imports)) {
				for (const id of mainBootChunk.imports) {
					const file = manifest[id]?.file;
					if (file) modulePreloads.add(file);
				}
				walk(mainBootChunk.imports);
			}
		}

		return { entryJs: entry.file, css: [...cssFiles], modulePreloads: [...modulePreloads] };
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
			const [bootJs, bootCss, embedBootJs, embedBootCss, feFiles, embedFiles, pakkiFiles] = await Promise.all([
				readText(resolve(this.frontendViteBuilt, 'loader/boot.js')),
				readText(resolve(this.frontendViteBuilt, 'loader/style.css')),
				readText(resolve(this.frontendEmbedViteBuilt, 'loader/boot.js')),
				readText(resolve(this.frontendEmbedViteBuilt, 'loader/style.css')),
				this.loadManifestFiles(this.config.frontendManifestExists, this.frontendViteBuilt),
				this.loadManifestFiles(this.config.frontendEmbedManifestExists, this.frontendEmbedViteBuilt),
				this.loadManifestFiles(pakkiEnabled, this.pakkiViteBuilt),
			]);
			if (feFiles) this.frontendViteFiles = feFiles;
			if (bootJs != null) this.frontendBootloaderJs = bootJs;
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
			frontendBootloaderCss: this.frontendBootloaderCss,
			frontendEmbedViteFiles: this.frontendEmbedViteFiles,
			frontendEmbedBootloaderJs: this.frontendEmbedBootloaderJs,
			frontendEmbedBootloaderCss: this.frontendEmbedBootloaderCss,
			pakkiViteFiles: this.pakkiViteFiles,
		};
	}

	public static async replyHtml(reply: FastifyReply, html: string | Promise<string>) {
		return reply.header('Content-Type', 'text/html; charset=utf-8').send(await html);
	}
}
