/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable, Inject } from '@nestjs/common';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { discardResponseBody, HttpRequestService } from '@/core/HttpRequestService.js';
import { LoggerService } from '@/core/LoggerService.js';
import type { MiMeta } from '@/models/_.js';
import type Logger from '@/logger.js';

export type Prediction = { className: string; probability: number };
type BatchItemResult = { success: true; predictions: Prediction[] } | { success: false; error: { code: string; message: string } };
type DetectImagesResponse = { success: true; result: { results: BatchItemResult[] } } | { success: false; error: { code: string; message: string } };

const asRecord = (v: unknown): Record<string, unknown> | null => (typeof v === 'object' && v !== null ? v as Record<string, unknown> : null);
const hasErrorCode = (obj: Record<string, unknown>): boolean => typeof asRecord(obj['error'])?.['code'] === 'string';
const isPrediction = (v: unknown): v is Prediction => {
	const obj = asRecord(v);
	return obj != null && typeof obj['className'] === 'string' && typeof obj['probability'] === 'number';
};
const isBatchItemResult = (v: unknown): v is BatchItemResult => {
	const obj = asRecord(v);
	if (!obj) return false;
	if (obj['success'] === true) return Array.isArray(obj['predictions']) && obj['predictions'].every(isPrediction);
	return obj['success'] === false && hasErrorCode(obj);
};

function isDetectImagesResponse(v: unknown): v is DetectImagesResponse {
	const obj = asRecord(v);
	if (!obj) return false;
	if (obj['success'] === true) {
		const results = asRecord(obj['result'])?.['results'];
		return Array.isArray(results) && results.every(isBatchItemResult);
	}
	return obj['success'] === false && hasErrorCode(obj);
}

const DETECT_IMAGES_PATH = 'v1/detect-images';

@Injectable()
export class SensitiveMediaDetectionService {
	private logger: Logger;

	constructor(
		@Inject(DI.meta) private meta: MiMeta,
		private httpRequestService: HttpRequestService,
		private loggerService: LoggerService,
	) {
		this.logger = this.loggerService.getLogger('sensitive-media-detection');
	}

	@bindThis
	public async detectSensitive(source: Buffer): Promise<Prediction[] | null> {
		return (await this.detectSensitiveMany([source]))[0] ?? null;
	}

	@bindThis
	public async detectSensitiveMany(sources: Buffer[]): Promise<(Prediction[] | null)[]> {
		if (sources.length === 0) return [];
		const baseUrl = this.meta.sensitiveMediaDetectionApiUrl;
		if (baseUrl == null || baseUrl.trim() === '') return sources.map(() => null);

		const apiKey = this.meta.sensitiveMediaDetectionApiKey;
		const timeout = this.meta.sensitiveMediaDetectionTimeout;
		const chunkSize = Math.max(1, this.meta.sensitiveMediaDetectionMaxImagesPerRequest);
		let url: string;
		try {
			url = new URL(DETECT_IMAGES_PATH, baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`).href;
		} catch {
			this.logger.warn(`invalid sensitiveMediaDetectionApiUrl: ${baseUrl}`);
			return sources.map(() => null);
		}

		const results: (Prediction[] | null)[] = [];
		for (let i = 0; i < sources.length; i += chunkSize) {
			results.push(...await this.detectChunk(url, apiKey, timeout, sources.slice(i, i + chunkSize)));
		}
		return results;
	}

	@bindThis
	private async detectChunk(url: string, apiKey: string | null, timeout: number, chunk: Buffer[]): Promise<(Prediction[] | null)[]> {
		try {
			const form = new FormData();
			chunk.forEach((buf, i) => form.append(`image${i}`, new Blob([Uint8Array.from(buf)], { type: 'image/png' }), `${i}.png`));
			const headers: Record<string, string> = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
			const res = await this.httpRequestService.send(url, { method: 'POST', headers, body: form, timeout }, { throwErrorWhenResponseNotOk: false });
			if (!res.ok) {
				discardResponseBody(res);
				this.logger.warn(`sensitive detection request failed: ${res.status} ${res.statusText}`);
				return chunk.map(() => null);
			}
			const body = await res.json();
			if (!isDetectImagesResponse(body)) {
				this.logger.warn(`sensitive detection responded with unexpected shape: ${JSON.stringify(body)}`);
				return chunk.map(() => null);
			}
			if (!body.success) {
				this.logger.warn(`sensitive detection responded with failure: ${body.error.code}`);
				return chunk.map(() => null);
			}
			return chunk.map((_, i) => body.result.results[i]?.success ? body.result.results[i].predictions : null);
		} catch (err) {
			this.logger.warn(`sensitive detection error: ${err instanceof Error ? err.message : String(err)}`);
			return chunk.map(() => null);
		}
	}
}
