/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { URL } from 'node:url';
import { Inject, Injectable } from '@nestjs/common';
import tinycolor from 'tinycolor2';
import * as Redis from 'ioredis';
import { getElementsByTagName } from 'domutils';
import type { Document } from 'domhandler';
import type { MiInstance } from '@/models/system-models.js';
import type Logger from '@/logger.js';
import { DI } from '@/di-symbols.js';
import { LoggerService } from '@/core/LoggerService.js';
import { HttpRequestService } from '@/core/HttpRequestService.js';
import { bindThis } from '@/decorators.js';
import { FederatedInstanceService } from '@/core/FederatedInstanceService.js';
import { acquireDistributedLock, DistributedLockNotAcquiredError, type DistributedLock } from '@/misc/distributed-lock.js';
import { findMetaContent, parseUntrustedHtmlStream } from '@/misc/parse-untrusted-html.js';
import { sliceCodePoints } from '@/misc/slice-code-points.js';

export function sanitizeInstanceString(value: unknown, maxCodePoints: number): string | null {
	if (typeof value !== 'string') return null;
	const trimmed = value.trim();
	return trimmed.length > 0 ? sliceCodePoints(trimmed, maxCodePoints) : null;
}

export function sanitizeInstanceUrl(value: unknown, maxCodePoints = 256): string | null {
	if (typeof value !== 'string') return null;
	const trimmed = value.trim();
	if (!/^https?:\/\//i.test(trimmed)) return null;
	return [...trimmed].length <= maxCodePoints ? trimmed : null;
}

type NodeInfo = {
	openRegistrations?: unknown;
	software?: { name?: unknown; version?: unknown };
	metadata?: { name?: unknown; nodeName?: unknown; nodeDescription?: unknown; description?: unknown; maintainer?: { name?: unknown; email?: unknown }; themeColor?: unknown };
};

@Injectable()
export class FetchInstanceMetadataService {
	private logger: Logger;

	constructor(
		private httpRequestService: HttpRequestService,
		private loggerService: LoggerService,
		private federatedInstanceService: FederatedInstanceService,
		@Inject(DI.redis) private redisClient: Redis.Redis,
	) {
		this.logger = this.loggerService.getLogger('metadata', 'cyan');
	}

	@bindThis
	public async tryLock(host: string): Promise<DistributedLock | null> {
		try {
			return await acquireDistributedLock(this.redisClient, `fetch-instance-metadata:${host}`, 30_000, 1, 0);
		} catch (error) {
			if (error instanceof DistributedLockNotAcquiredError) return null;
			throw error;
		}
	}

	@bindThis
	public async fetchInstanceMetadata(instance: MiInstance, force = false): Promise<void> {
		const host = instance.host;
		let lock: DistributedLock | null = null;
		try {
			if (!force) {
				lock = await this.tryLock(host);
				if (lock == null) return;
				const current = await this.federatedInstanceService.fetchOrRegister(host);
				if (current?.infoUpdatedAt && (Date.now() - current.infoUpdatedAt.getTime() < 1000 * 60 * 60 * 24)) return;
			}

			this.logger.info(`Fetching metadata of ${host} ...`);
			const baseUrl = `https://${host}`;
			const [info, dom, manifest] = await Promise.all([
				this.fetchNodeinfo(host).catch(() => null),
				this.fetchDom(baseUrl, host).catch(() => null),
				this.httpRequestService.getJson<Record<string, any>>(`${baseUrl}/manifest.json`).catch(() => null),
			]);
			const [favicon, icon, themeColor, name, description] = await Promise.all([
				this.fetchFaviconUrl(baseUrl, dom).catch(() => null),
				this.fetchIconUrl(baseUrl, dom, manifest).catch(() => null),
				this.getThemeColor(info, dom, manifest).catch(() => null),
				this.getSiteName(info, dom, manifest).catch(() => null),
				this.getDescription(info, dom, manifest).catch(() => null),
			]);
			this.logger.succ(`Successfuly fetched metadata of ${host}`);

			const updates: Record<string, any> = { infoUpdatedAt: new Date() };
			if (info) {
				updates.softwareName = sanitizeInstanceString(info.software?.name, 64)?.toLowerCase() ?? '?';
				updates.softwareVersion = sanitizeInstanceString(info.software?.version, 64);
				updates.openRegistrations = typeof info.openRegistrations === 'boolean' ? info.openRegistrations : null;
				updates.maintainerName = sanitizeInstanceString(info.metadata?.maintainer?.name, 128);
				updates.maintainerEmail = sanitizeInstanceString(info.metadata?.maintainer?.email, 256);
			}
			const safeName = sanitizeInstanceString(name, 256);
			if (safeName) updates.name = safeName;
			const safeDescription = sanitizeInstanceString(description, 4096);
			if (safeDescription) updates.description = safeDescription;
			const safeIcon = sanitizeInstanceUrl(icon, 256);
			const safeFavicon = sanitizeInstanceUrl(favicon, 256);
			if (safeIcon ?? safeFavicon) updates.iconUrl = safeIcon ?? safeFavicon;
			if (safeFavicon) updates.faviconUrl = safeFavicon;
			const safeThemeColor = sanitizeInstanceString(themeColor, 64);
			if (safeThemeColor) updates.themeColor = safeThemeColor;

			await lock?.assertOwned();
			await this.federatedInstanceService.update(instance.id, updates);
			this.logger.succ(`Successfuly updated metadata of ${host}`);
		} catch (e) {
			this.logger.error(`Failed to update metadata of ${host}: ${e}`);
		} finally {
			if (lock != null) await lock().catch(error => this.logger.error(`Failed to release metadata lock for ${host}: ${error}`));
		}
	}

	@bindThis
	private async fetchNodeinfo(host: string): Promise<NodeInfo> {
		this.logger.info(`Fetching nodeinfo of ${host} ...`);
		try {
			const wellknown = await this.httpRequestService.getJson(`https://${host}/.well-known/nodeinfo`)
				.catch(err => { if (err.statusCode === 404) throw new Error('No nodeinfo provided'); throw err.statusCode ?? err.message; }) as Record<string, unknown>;
			if (!Array.isArray(wellknown.links)) throw new Error('No wellknown links');
			const links = wellknown.links as { rel: string; href: string }[];
			const link = ['2.1', '2.0', '1.0'].map(v => links.find(l => l.rel === `http://nodeinfo.diaspora.software/ns/schema/${v}`)).find(Boolean);
			if (link == null) throw new Error('No nodeinfo link provided');
			const info = await this.httpRequestService.getJson(link.href).catch(err => { throw err.statusCode ?? err.message; });
			this.logger.succ(`Successfuly fetched nodeinfo of ${host}`);
			return info as NodeInfo;
		} catch (err) {
			this.logger.error(`Failed to fetch nodeinfo of ${host}: ${err}`);
			throw err;
		}
	}

	@bindThis
	private async fetchDom(baseUrl: string, host: string): Promise<Document> {
		this.logger.info(`Fetching HTML of ${host} ...`);
		const res = await this.httpRequestService.send(baseUrl, {
			method: 'GET',
			headers: { Accept: 'text/html, */*' },
			timeout: 5000,
		});
		if (!res.ok) throw new Error(`HTML fetch failed: ${res.status}`);
		return await parseUntrustedHtmlStream(res.body ?? [], {
			stopAfter: element => element.name === 'head',
		});
	}

	@bindThis
	private async fetchFaviconUrl(baseUrl: string, doc: Document | null): Promise<string | null> {
		const href = doc && getElementsByTagName('link', doc).reverse().find(l => l.attribs.rel === 'icon')?.attribs.href;
		if (href) return new URL(href, baseUrl).href;
		const faviconUrl = `${baseUrl}/favicon.ico`;
		const favicon = await this.httpRequestService.send(faviconUrl, { method: 'HEAD' }, { throwErrorWhenResponseNotOk: false });
		return favicon.ok ? faviconUrl : null;
	}

	@bindThis
	private async fetchIconUrl(baseUrl: string, doc: Document | null, manifest: Record<string, any> | null): Promise<string | null> {
		if (manifest?.icons?.length && manifest.icons[0].src) return new URL(manifest.icons[0].src, baseUrl).href;
		if (doc) {
			const links = getElementsByTagName('link', doc).reverse();
			const href = ['apple-touch-icon-precomposed', 'apple-touch-icon', 'icon']
				.map(rel => links.find(l => l.attribs.rel?.split(/\s+/).includes(rel))?.attribs.href).find(Boolean);
			if (href) return new URL(href, baseUrl).href;
		}
		return null;
	}

	private async getThemeColor(info: NodeInfo | null, doc: Document | null, manifest: Record<string, any> | null): Promise<string | null> {
		const raw = info?.metadata?.themeColor ?? (doc ? findMetaContent(doc, 'name', 'theme-color') : undefined) ?? manifest?.theme_color;
		if (!raw) return null;
		const color = new tinycolor(raw);
		return color.isValid() ? color.toHexString() : null;
	}

	private async getSiteName(info: NodeInfo | null, doc: Document | null, manifest: Record<string, any> | null): Promise<string | null> {
		if (typeof info?.metadata?.nodeName === 'string') return info.metadata.nodeName;
		if (typeof info?.metadata?.name === 'string') return info.metadata.name;
		return (doc ? findMetaContent(doc, 'property', 'og:title') : undefined) ?? (manifest ? (manifest.name ?? manifest.short_name) : null);
	}

	private async getDescription(info: NodeInfo | null, doc: Document | null, manifest: Record<string, any> | null): Promise<string | null> {
		if (typeof info?.metadata?.nodeDescription === 'string') return info.metadata.nodeDescription;
		if (typeof info?.metadata?.description === 'string') return info.metadata.description;
		return (doc ? (findMetaContent(doc, 'name', 'description') ?? findMetaContent(doc, 'property', 'og:description')) : undefined)
			?? (manifest ? (manifest.name ?? manifest.short_name) : null);
	}
}
