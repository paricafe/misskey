/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs';
import * as stream from 'node:stream/promises';
import type { IncomingHttpHeaders } from 'node:http';
import { Inject, Injectable } from '@nestjs/common';
import chalk from 'chalk';
import got, * as Got from 'got';
import { parse } from 'content-disposition';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import { HttpRequestService } from '@/core/HttpRequestService.js';
import { createTemp } from '@/misc/create-temp.js';
import { StatusError } from '@/misc/status-error.js';
import { LoggerService } from '@/core/LoggerService.js';
import type Logger from '@/logger.js';

import { bindThis } from '@/decorators.js';

export const DEFAULT_429_COOLDOWN_MS = 60_000;
export const MIN_429_COOLDOWN_MS = 5_000;
export const MAX_429_COOLDOWN_MS = 15 * 60 * 1000;
export const MAX_HOST_COOLDOWN_ENTRIES = 512;

export function parseRetryAfterMs(headerValue: string | string[] | undefined, nowMs = Date.now()): number {
	const raw = (Array.isArray(headerValue) ? headerValue[0] : headerValue)?.trim();
	if (!raw) return DEFAULT_429_COOLDOWN_MS;
	if (/^\d+(?:\.\d+)?$/.test(raw)) {
		const seconds = Number(raw);
		if (!Number.isFinite(seconds)) return DEFAULT_429_COOLDOWN_MS;
		return Math.min(MAX_429_COOLDOWN_MS, Math.max(MIN_429_COOLDOWN_MS, Math.round(seconds * 1000)));
	}
	const parsedDateMs = Date.parse(raw);
	if (!Number.isFinite(parsedDateMs) || parsedDateMs <= nowMs) {
		return DEFAULT_429_COOLDOWN_MS;
	}
	return Math.min(MAX_429_COOLDOWN_MS, Math.max(MIN_429_COOLDOWN_MS, parsedDateMs - nowMs));
}

@Injectable()
export class DownloadService {
	private logger: Logger;
	private readonly hostCooldownUntil = new Map<string, number>();

	constructor(
		@Inject(DI.config) private config: Config,
		private httpRequestService: HttpRequestService,
		private loggerService: LoggerService,
	) {
		this.logger = this.loggerService.getLogger('download');
	}

	private getAgents(url: URL) {
		return {
			http: this.httpRequestService.getAgentForHttp(url),
			https: this.httpRequestService.getAgentForHttps(url),
		};
	}

	private getActiveHostCooldownUntil(host: string, nowMs = Date.now()): number | null {
		const key = host.trim().toLowerCase();
		const until = this.hostCooldownUntil.get(key);
		if (until === undefined) return null;
		if (until <= nowMs) {
			this.hostCooldownUntil.delete(key);
			return null;
		}
		this.hostCooldownUntil.delete(key);
		this.hostCooldownUntil.set(key, until);
		return until;
	}

	private recordHostCooldown(host: string, durationMs: number, nowMs = Date.now()): void {
		const key = host.trim().toLowerCase();
		if (!key) return;
		const existing = this.hostCooldownUntil.get(key);
		const nextUntil = Math.max(existing ?? 0, nowMs + durationMs);
		if (existing !== undefined) {
			this.hostCooldownUntil.delete(key);
			this.hostCooldownUntil.set(key, nextUntil);
			return;
		}
		if (this.hostCooldownUntil.size >= MAX_HOST_COOLDOWN_ENTRIES) {
			for (const [entryHost, entryUntil] of this.hostCooldownUntil) {
				if (entryUntil <= nowMs) {
					this.hostCooldownUntil.delete(entryHost);
				}
			}
		}
		while (this.hostCooldownUntil.size >= MAX_HOST_COOLDOWN_ENTRIES) {
			const oldest = this.hostCooldownUntil.keys().next().value;
			if (oldest === undefined) break;
			this.hostCooldownUntil.delete(oldest);
		}
		this.hostCooldownUntil.set(key, nextUntil);
	}

	@bindThis
	public async downloadUrl(url: string, path: string, options: {
		timeout?: number;
		operationTimeout?: number;
		maxSize?: number;
		onResponseHeaders?: (headers: IncomingHttpHeaders) => void;
	} = {}): Promise<{ filename: string }> {
		const urlObj = new URL(url);
		const initialHost = urlObj.host.toLowerCase();
		if (this.getActiveHostCooldownUntil(initialHost) !== null) {
			throw new StatusError('429 Too Many Requests (host cooldown)', 429, 'Too Many Requests');
		}
		this.logger.info(`Downloading ${chalk.cyan(url)} to ${chalk.cyanBright(path)} ...`);
		const timeout = options.timeout ?? 30 * 1000;
		const operationTimeout = options.operationTimeout ?? 60 * 1000;
		const maxSize = options.maxSize ?? this.config.maxFileSize ?? 262144000;
		let filename = urlObj.pathname.split('/').pop() ?? 'untitled';

		const req = got.stream(url, {
			headers: { 'User-Agent': this.config.userAgent },
			timeout: { lookup: timeout, connect: timeout, secureConnect: timeout, socket: timeout, response: timeout, send: timeout, request: operationTimeout },
			agent: this.getAgents(urlObj),
			hooks: {
				beforeRedirect: [(opts) => {
					if (opts.url != null) {
						if (this.getActiveHostCooldownUntil(opts.url.host.toLowerCase()) !== null) {
							throw new StatusError('429 Too Many Requests (host cooldown)', 429, 'Too Many Requests');
						}
						opts.agent = this.getAgents(opts.url);
					}
				}],
			},
			http2: false,
			retry: { limit: 0 },
			enableUnixSockets: false,
		}).on('response', (res: Got.Response) => {
			options.onResponseHeaders?.(res.headers);
			const contentLength = res.headers['content-length'];
			if (contentLength != null && Number(contentLength) > maxSize) {
				this.logger.warn(`maxSize exceeded (${Number(contentLength)} > ${maxSize}) on response`);
				req.destroy();
			}
			const contentDisposition = res.headers['content-disposition'];
			if (contentDisposition != null) {
				try {
					const parsed = parse(contentDisposition);
					if (parsed.parameters.filename) filename = parsed.parameters.filename;
				} catch (e) {
					this.logger.warn(`Failed to parse content-disposition: ${contentDisposition}`, { stack: e });
				}
			}
		}).on('downloadProgress', (progress: Got.Progress) => {
			if (progress.transferred > maxSize) {
				this.logger.warn(`maxSize exceeded (${progress.transferred} > ${maxSize}) on downloadProgress`);
				req.destroy();
			}
		});

		try {
			await stream.pipeline(req, fs.createWriteStream(path));
		} catch (e) {
			if (e instanceof Got.HTTPError) {
				if (e.response.statusCode === 429) {
					const cooldownMs = parseRetryAfterMs(e.response.headers['retry-after']);
					this.recordHostCooldown(initialHost, cooldownMs);
					try {
						const finalHost = new URL(e.response.url).host.toLowerCase();
						if (finalHost && finalHost !== initialHost) {
							this.recordHostCooldown(finalHost, cooldownMs);
						}
					} catch {
					}
				}
				throw new StatusError(`${e.response.statusCode} ${e.response.statusMessage}`, e.response.statusCode, e.response.statusMessage);
			}
			throw e;
		}

		this.logger.succ(`Download finished: ${chalk.cyan(url)}`);
		return { filename };
	}

	@bindThis
	public async downloadTextFile(url: string): Promise<string> {
		const [path, cleanup] = await createTemp();
		this.logger.info(`text file: Temp file is ${path}`);
		try {
			await this.downloadUrl(url, path);
			return await fs.promises.readFile(path, 'utf8');
		} finally {
			cleanup();
		}
	}
}
