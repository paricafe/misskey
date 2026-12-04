/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { resolve } from 'node:path';
import { promises as fsp } from 'node:fs';
import { languages } from 'i18n/const';
import { Injectable, Inject } from '@nestjs/common';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { htmlSafeJsonStringify } from '@/misc/json-stringify-html-safe.js';
import { MetaEntityService } from '@/core/entities/MetaEntityService.js';
import type { FastifyReply } from 'fastify';
import type { Manifest } from 'vite';
import type { Config } from '@/config.js';
import type { MiMeta } from '@/models/Meta.js';
import type { CommonData, ViteFiles } from './views/_.js';

@Injectable()
export class HtmlTemplateService {
	private frontendAssetsLoaded = false;
	private frontendAssetsPromise: Promise<void> | null = null;
	private readonly frontendViteBuilt: string;
	private readonly frontendEmbedViteBuilt: string;
	private readonly pakkiViteBuilt: string;
	private readonly pakkiStandaloneViteBuilt: string;
	public frontendViteFiles: ViteFiles | null = null;
	public frontendBootloaderJs: string | null = null;
	public frontendBootloaderCss: string | null = null;
	public frontendEmbedViteFiles: ViteFiles | null = null;
	public frontendEmbedBootloaderJs: string | null = null;
	public frontendEmbedBootloaderCss: string | null = null;
	public pakkiViteFiles: ViteFiles | null = null;
	public pakkiStandaloneViteFiles: ViteFiles | null = null;

	constructor(
		@Inject(DI.config)
		private config: Config,

		@Inject(DI.meta)
		private meta: MiMeta,

		private metaEntityService: MetaEntityService,
	) {
		this.frontendViteBuilt = resolve(this.config.rootDir, 'built/_frontend_vite_');
		this.frontendEmbedViteBuilt = resolve(this.config.rootDir, 'built/_frontend_embed_vite_');
		this.pakkiViteBuilt = resolve(this.config.rootDir, 'built/_pakki_vite_');
		this.pakkiStandaloneViteBuilt = resolve(this.config.rootDir, 'built/_pakki_standalone_vite_');
	}

	@bindThis
	private collectViteAssetFiles(manifest: Manifest): ViteFiles {
		const entryFile = Object.values(manifest).find((chunk) => chunk.isEntry);
		if (!entryFile) return {
			entryJs: null,
			css: [],
			modulePreloads: [],
		};

		const seenChunkIds = new Set<string>();
		const cssFiles = new Set<string>();
		const modulePreloads = new Set<string>();

		if (entryFile.css) {
			entryFile.css.forEach((css) => cssFiles.add(css));
		}

		if (entryFile.imports != null && Array.isArray(entryFile.imports)) {
			for (const importId of entryFile.imports) {
				const directChunk = manifest[importId];
				if (directChunk?.file) {
					modulePreloads.add(directChunk.file);
				}
			}

			function collectImports(imports: string[]) {
				for (const importId of imports) {
					if (seenChunkIds.has(importId)) continue;
					seenChunkIds.add(importId);

					const importedChunk = manifest[importId];
					if (!importedChunk) continue;

					if (importedChunk.css) {
						importedChunk.css.forEach((css) => cssFiles.add(css));
					}

					if (importedChunk.imports != null && Array.isArray(importedChunk.imports)) {
						collectImports(importedChunk.imports);
					}
				}
			}

			collectImports(entryFile.imports);
		}

		return {
			entryJs: entryFile.file,
			css: Array.from(cssFiles),
			modulePreloads: Array.from(modulePreloads),
		};
	}

	@bindThis
	private async prepareFrontendAssets() {
		if (this.frontendAssetsLoaded) return;
		if (this.frontendAssetsPromise != null) {
			return this.frontendAssetsPromise;
		}

		const loading = (async () => {
			const pakkiManifestExists = Boolean(this.config.pakkiManifestExists);
			const pakkiStandaloneManifestExists = Boolean(this.config.pakkiStandaloneManifestExists);
			const [
				bootJs,
				bootCss,
				embedBootJs,
				embedBootCss,
				feManifestContent,
				embedManifestContent,
				pakkiManifestContent,
				pakkiStandaloneManifestContent,
			] = await Promise.all([
				fsp.readFile(resolve(this.frontendViteBuilt, 'loader/boot.js'), 'utf-8').catch(() => null),
				fsp.readFile(resolve(this.frontendViteBuilt, 'loader/style.css'), 'utf-8').catch(() => null),
				fsp.readFile(resolve(this.frontendEmbedViteBuilt, 'loader/boot.js'), 'utf-8').catch(() => null),
				fsp.readFile(resolve(this.frontendEmbedViteBuilt, 'loader/style.css'), 'utf-8').catch(() => null),
				this.config.frontendManifestExists
					? fsp.readFile(resolve(this.frontendViteBuilt, 'manifest.json'), 'utf-8').catch(() => null)
					: Promise.resolve(null),
				this.config.frontendEmbedManifestExists
					? fsp.readFile(resolve(this.frontendEmbedViteBuilt, 'manifest.json'), 'utf-8').catch(() => null)
					: Promise.resolve(null),
				pakkiManifestExists
					? fsp.readFile(resolve(this.pakkiViteBuilt, 'manifest.json'), 'utf-8').catch(() => null)
					: Promise.resolve(null),
				pakkiStandaloneManifestExists
					? fsp.readFile(resolve(this.pakkiStandaloneViteBuilt, 'manifest.json'), 'utf-8').catch(() => null)
					: Promise.resolve(null),
			]);

			let feViteManifest: Manifest | null = null;
			let embedFeViteManifest: Manifest | null = null;
			let pakkiViteManifest: Manifest | null = null;
			let pakkiStandaloneViteManifest: Manifest | null = null;

			if (feManifestContent != null) {
				try {
					feViteManifest = JSON.parse(feManifestContent);
				} catch {
					feViteManifest = null;
				}
			}

			if (embedManifestContent != null) {
				try {
					embedFeViteManifest = JSON.parse(embedManifestContent);
				} catch {
					embedFeViteManifest = null;
				}
			}

			if (pakkiManifestContent != null) {
				try {
					pakkiViteManifest = JSON.parse(pakkiManifestContent);
				} catch {
					pakkiViteManifest = null;
				}
			}

			if (pakkiStandaloneManifestContent != null) {
				try {
					pakkiStandaloneViteManifest = JSON.parse(pakkiStandaloneManifestContent);
				} catch {
					pakkiStandaloneViteManifest = null;
				}
			}

			if (feViteManifest != null) {
				this.frontendViteFiles = this.collectViteAssetFiles(feViteManifest);
			}

			if (bootJs != null) {
				this.frontendBootloaderJs = bootJs;
			}

			if (bootCss != null) {
				this.frontendBootloaderCss = bootCss;
			}

			if (embedFeViteManifest != null) {
				this.frontendEmbedViteFiles = this.collectViteAssetFiles(embedFeViteManifest);
			}

			if (embedBootJs != null) {
				this.frontendEmbedBootloaderJs = embedBootJs;
			}

			if (embedBootCss != null) {
				this.frontendEmbedBootloaderCss = embedBootCss;
			}

			if (pakkiViteManifest != null) {
				this.pakkiViteFiles = this.collectViteAssetFiles(pakkiViteManifest);
			}

			if (pakkiStandaloneViteManifest != null) {
				this.pakkiStandaloneViteFiles = this.collectViteAssetFiles(pakkiStandaloneViteManifest);
			}

			const feReady = !this.config.frontendManifestExists || (
				this.frontendViteFiles != null &&
				this.frontendBootloaderJs != null &&
				this.frontendBootloaderCss != null
			);
			const embedReady = !this.config.frontendEmbedManifestExists || (
				this.frontendEmbedViteFiles != null &&
				this.frontendEmbedBootloaderJs != null &&
				this.frontendEmbedBootloaderCss != null
			);
			const pakkiReady = !pakkiManifestExists || this.pakkiViteFiles != null;
			const pakkiStandaloneReady = !pakkiStandaloneManifestExists || this.pakkiStandaloneViteFiles != null;

			if (feReady && embedReady && pakkiReady && pakkiStandaloneReady) {
				this.frontendAssetsLoaded = true;
			}
		})();

		this.frontendAssetsPromise = loading;
		try {
			await loading;
		} finally {
			if (this.frontendAssetsPromise === loading) {
				this.frontendAssetsPromise = null;
			}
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
			pakkiStandaloneViteFiles: this.pakkiStandaloneViteFiles,
		};
	}

	public static async replyHtml(reply: FastifyReply, html: string | Promise<string>) {
		reply.header('Content-Type', 'text/html; charset=utf-8');
		const _html = await html;
		return reply.send(_html);
	}
}
