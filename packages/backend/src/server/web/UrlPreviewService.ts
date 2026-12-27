/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, OnApplicationShutdown } from '@nestjs/common';
import type { SummalyInstance, SummalyResult } from '@misskey-dev/summaly';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import { HttpRequestService } from '@/core/HttpRequestService.js';
import type Logger from '@/logger.js';
import { deepClone } from '@/misc/clone.js';
import { query } from '@/misc/prelude/url.js';
import { MemoryKVCache } from '@/misc/cache.js';
import { LoggerService } from '@/core/LoggerService.js';
import { UtilityService } from '@/core/UtilityService.js';
import { bindThis } from '@/decorators.js';
import { ApiError } from '@/server/api/error.js';
import { MiMeta } from '@/models/Meta.js';
import type { FastifyReply, FastifyRequest } from 'fastify';

@Injectable()
export class UrlPreviewService implements OnApplicationShutdown {
	private logger: Logger;
	private summaryCache = new MemoryKVCache<SummalyResult>(3_600_000, 100);
	private readonly summalyDefaultUserAgent: string;
	private summalyInstance: Promise<SummalyInstance> | null = null;

	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.meta) private meta: MiMeta,
		private httpRequestService: HttpRequestService,
		private utilityService: UtilityService,
		private loggerService: LoggerService,
	) {
		this.logger = this.loggerService.getLogger('url-preview');
		this.summalyDefaultUserAgent = `SummalyBot/${_SUMMALY_VERSION_} (${this.config.url}; +https://github.com/misskey-dev/summaly/blob/master/README.md)`;
	}

	private wrap = (url?: string | null) =>
		url != null ? `${this.config.mediaProxy}/preview.webp?${query({ url, preview: '1', fallback: '1' })}` : null;

	@bindThis
	public async handle(request: FastifyRequest<{ Querystring: { url: string; lang?: string } }>, reply: FastifyReply): Promise<object | undefined> {
		const { url, lang } = request.query;
		if (typeof url !== 'string' || !URL.canParse(url) || Array.isArray(lang)) { reply.code(400); return; }

		if (!this.meta.urlPreviewEnabled) {
			reply.code(403);
			return { error: new ApiError({ message: 'URL preview is disabled', code: 'URL_PREVIEW_DISABLED', id: '58b36e13-d2f5-0323-b0c6-76aa9dabefb8' }) };
		}

		this.logger.info(`${this.meta.urlPreviewSummaryProxyUrl ? '(Proxy) ' : ''}Getting preview of ${url}@${lang} ...`);
		try {
			const summary = deepClone(await this.summaryCache.fetchMaybe(`${url}@${lang ?? '_DEFAULT_'}`, async () => {
				const result = await (this.meta.urlPreviewSummaryProxyUrl ? this.fetchSummaryFromProxy(url, lang) : this.fetchSummary(url, lang));
				const isHttp = (u: string) => u.startsWith('http://') || u.startsWith('https://');
				return !isHttp(result.url) || (result.player.url && !isHttp(result.player.url)) ? undefined : result;
			}));
			if (summary == null) throw new Error('Invalid summary');

			this.logger.succ(`Got preview of ${url}: ${summary.title}`);
			summary.icon = this.wrap(summary.icon);
			summary.thumbnail = this.wrap(summary.thumbnail);
			if (summary.sensitive !== true) summary.sensitive = this.utilityService.isKeyWordIncluded(summary.url, this.meta.urlPreviewSensitiveList);
			reply.header('Cache-Control', 'max-age=86400, immutable');
			return summary;
		} catch (err) {
			this.logger.warn(`Failed to get preview of ${url}: ${err}`);
			reply.code(422).header('Cache-Control', 'max-age=86400, immutable');
			return { error: new ApiError({ message: 'Failed to get preview', code: 'URL_PREVIEW_FAILED', id: '09d01cb5-53b9-4856-82e5-38a50c290a3b' }) };
		}
	}

	private summalyOptions(lang?: string) {
		return {
			followRedirects: this.meta.urlPreviewAllowRedirect,
			lang: lang ?? 'ja-JP',
			userAgent: this.meta.urlPreviewUserAgent ?? this.summalyDefaultUserAgent,
			operationTimeout: this.meta.urlPreviewTimeout,
			contentLengthLimit: this.meta.urlPreviewMaximumContentLength,
			contentLengthRequired: this.meta.urlPreviewRequireContentLength,
		};
	}

	@bindThis
	private getSummaly(): Promise<SummalyInstance> {
		this.summalyInstance ??= (async () => {
			const [{ createSummaly }, { InProcessCoordinator }] = await Promise.all([
				import('@misskey-dev/summaly'),
				import('@misskey-dev/summaly/cache'),
			]);

			return createSummaly({
				agent: {
					http: this.httpRequestService.httpAgent,
					https: this.httpRequestService.httpsAgent,
				},
				coordinator: new InProcessCoordinator(),
			});
		})().catch(err => {
			this.summalyInstance = null;
			throw err;
		});

		return this.summalyInstance;
	}

	@bindThis
	private async fetchSummary(url: string, lang?: string): Promise<SummalyResult> {
		const summaly = await this.getSummaly();
		return summaly(url, this.summalyOptions(lang));
	}

	@bindThis
	private fetchSummaryFromProxy(url: string, lang?: string): Promise<SummalyResult> {
		return this.httpRequestService.getJson<SummalyResult>(`${this.meta.urlPreviewSummaryProxyUrl!}?${query({ url, ...this.summalyOptions(lang) })}`, 'application/json, */*', undefined, true);
	}

	@bindThis public dispose(): void { this.summaryCache.dispose(); }

	@bindThis
	public async onApplicationShutdown(): Promise<void> {
		this.dispose();
		await this.summalyInstance?.then(summaly => summaly.close(), () => {});
	}
}
