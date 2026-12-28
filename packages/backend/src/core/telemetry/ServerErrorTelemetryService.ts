/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as crypto from 'node:crypto';
import { Inject, Injectable, Optional, type OnApplicationShutdown } from '@nestjs/common';
import type * as Redis from 'ioredis';
import type { Config } from '@/config.js';
import { bindThis } from '@/decorators.js';
import { DI } from '@/di-symbols.js';
import { RuntimeDiagnosticsService } from './RuntimeDiagnosticsService.js';
import { addLogRecordListener } from '@/logging/logging-runtime.js';
import type { LogRecord } from '@/logging/types.js';
import type { TelemetryRangeKey } from './client-telemetry-aggregator.js';

const REDIS_PREFIX = 'pari:rum:srvErr';
const INDEX_KEY = `${REDIS_PREFIX}:index`;
const META_PREFIX = `${REDIS_PREFIX}:meta:`;
const HOUR_PREFIX = `${REDIS_PREFIX}:h:`;

export const SERVER_ERROR_MAX_FINGERPRINTS = 200;
export const SERVER_ERROR_RETENTION_DAYS = 7;
const RETENTION_MS = SERVER_ERROR_RETENTION_DAYS * 24 * 60 * 60 * 1000;
const REDIS_TTL_SEC = (SERVER_ERROR_RETENTION_DAYS + 1) * 24 * 60 * 60;
const FLUSH_INTERVAL_MS = 5_000;
const PRUNE_INTERVAL_MS = 6 * 60 * 60 * 1000;
const MAX_EVENTS_PER_SEC = 50;
const MAX_SAMPLE_MESSAGE_LEN = 300;
const MAX_TEMPLATE_LEN = 180;
const MAX_STACK_FRAMES = 5;
const MAX_STACK_LEN = 1200;

const EXCLUDED_LOGGER_PREFIXES = ['clientTelemetry', 'serverErrors'];

function toHourEpoch(ms: number): number {
	return Math.floor(ms / 3_600_000) * 3_600_000;
}

export function redactSensitiveText(raw: string, maxLen = MAX_SAMPLE_MESSAGE_LEN): string {
	let s = raw
		.replace(/(https?:\/\/[^\s"'<>?]+|\/[^\s"'<>?]*)\?[^\s"'<>)]+/gi, '$1?<redacted>')
		.replace(/([a-z][a-z0-9+.-]*:\/\/)([^/\s@"'<>]*:[^/\s@"'<>]*)@/gi, '$1<redacted>@')
		.replace(/\b(Bearer|Basic|Digest|Token)\s+[A-Za-z0-9._~+/=-]{4,}/gi, '$1 <redacted>')
		.replace(/["']?\b(authorization)\b["']?\s*[:=]\s*(?:"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|(?:(?:Bearer|Basic|Digest|Token)\s+)?[^\s,;'"}\]]+)/gi, '$1=<redacted>')
		.replace(/["']?\b(cookie|set-cookie)\b["']?\s*[:=]\s*(?:"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|[^\s;\r\n"'}\]]+(?:;\s*[^=\s;\r\n"'}\]]+=[^\s;\r\n"'}\]]+)*)/gi, '$1=<redacted>')
		.replace(/["']?\b(token|password|passwd|secret|api[_-]?key|access[_-]?token|private[_-]?key|credentials?)\b["']?\s*[:=]\s*(?:"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|[^\s"',;}{]+)/gi, '$1=<redacted>')
		.replace(/"i"\s*:\s*"(?:\\.|[^"\\])*(?:"|$)/g, '"i":"<redacted>"')
		.replace(/\/(?:Users|home|var|srv|opt|misskey)\/[^\s):]+?\/packages\//g, 'packages/')
		.replace(/\s+/g, ' ')
		.trim();
	if (s.length > maxLen) {
		s = `${s.slice(0, maxLen - 1)}…`;
	}
	return s;
}

export function normalizeErrorTemplate(raw: string): string {
	const redacted = redactSensitiveText(raw, 400);
	const normalized = redacted
		.replace(/https?:\/\/[^\s"'<>)]+/gi, '<url>')
		.replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<uuid>')
		.replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b/g, '<ip>')
		.replace(/\b[0-9a-f]{16,}\b/gi, '<hex>')
		.replace(/\b[0-9a-z]{10}\b/g, (m) => (/[a-z]/.test(m) && /\d/.test(m) ? '<id>' : m))
		.replace(/\b\d+(?:\.\d+)?(?:ms|us|ns|s|min|m|h|d|kb|mb|gb|tb|b)\b/gi, '<num>')
		.replace(/\b\d+\b/g, '<num>')
		.replace(/\s+/g, ' ')
		.trim();
	return normalized.length > MAX_TEMPLATE_LEN ? `${normalized.slice(0, MAX_TEMPLATE_LEN - 1)}…` : normalized;
}

export function extractCompactStack(rawStack?: string): { topFrame: string; compact: string } {
	if (!rawStack || typeof rawStack !== 'string') {
		return { topFrame: '', compact: '' };
	}
	const frameLines = rawStack
		.split('\n')
		.map((l) => l.trim())
		.filter((l) => l.startsWith('at '))
		.map((l) => redactSensitiveText(l, 220));

	if (frameLines.length === 0) {
		return { topFrame: '', compact: '' };
	}

	const appFrame = frameLines.find((l) => !l.includes('node_modules') && !l.includes('node:internal') && !l.includes('(node:'));
	const topFrameRaw = appFrame ?? frameLines[0];
	const topFrame = topFrameRaw.replace(/:\d+:\d+\)?$/, '').slice(0, 140);

	const selected = frameLines.slice(0, MAX_STACK_FRAMES);
	if (appFrame && !selected.includes(appFrame)) {
		selected[selected.length - 1] = appFrame;
	}
	let compact = selected.join('\n');
	if (compact.length > MAX_STACK_LEN) {
		compact = `${compact.slice(0, MAX_STACK_LEN - 1)}…`;
	}
	return { topFrame, compact };
}

export function buildServerErrorFingerprint(input: {
	loggerName: string;
	errorType: string;
	message: string;
	stack?: string;
}): {
	fingerprint: string;
	template: string;
	sampleMessage: string;
	topFrame: string;
	stack: string;
} {
	const logger = (input.loggerName || 'root').trim().slice(0, 64) || 'root';
	const errorType = (input.errorType || 'Error').trim().slice(0, 64) || 'Error';
	const sampleMessage = redactSensitiveText(input.message || errorType, MAX_SAMPLE_MESSAGE_LEN);
	const template = normalizeErrorTemplate(input.message || errorType);
	const { topFrame, compact } = extractCompactStack(input.stack);
	const fingerprint = crypto
		.createHash('sha1')
		.update(`${logger}|${errorType}|${template}|${topFrame}`)
		.digest('hex')
		.slice(0, 12);

	return {
		fingerprint,
		template,
		sampleMessage,
		topFrame,
		stack: compact,
	};
}

export interface ServerErrorItem {
	fingerprint: string;
	level: 'error' | 'fatal';
	logger: string;
	errorType: string;
	template: string;
	sampleMessage: string;
	stack: string;
	count: number;
	firstSeen: string;
	lastSeen: string;
	lastVersion: string;
}

export interface ServerErrorSummary {
	partial?: boolean;
	totalCount: number;
	fatalCount: number;
	uniqueFingerprints: number;
	retentionDays: number;
	byLogger: Array<{ logger: string; count: number; unique: number }>;
	items: ServerErrorItem[];
}

interface PendingErrorEntry {
	fingerprint: string;
	level: 'error' | 'fatal';
	logger: string;
	errorType: string;
	template: string;
	sampleMessage: string;
	stack: string;
	firstSeen: number;
	lastSeen: number;
	lastVersion: string;
	hourCounts: Map<number, number>;
}

function parseRedisHashReply(reply: unknown): Record<string, string> {
	const out: Record<string, string> = {};
	if (Array.isArray(reply)) {
		for (let i = 0; i + 1 < reply.length; i += 2) {
			out[String(reply[i])] = String(reply[i + 1]);
		}
	} else if (reply && typeof reply === 'object') {
		for (const [k, v] of Object.entries(reply as Record<string, unknown>)) {
			out[k] = String(v);
		}
	}
	return out;
}

@Injectable()
export class ServerErrorTelemetryService implements OnApplicationShutdown {
	private detachListener: (() => void) | null = null;
	private flushTimer: NodeJS.Timeout | null = null;
	private flushPromise: Promise<number> | null = null;
	private clearGeneration = 0;
	private lastPruneMs = 0;
	private rateSec = 0;
	private rateCount = 0;
	private readonly pending = new Map<string, PendingErrorEntry>();

	constructor(
		@Inject(DI.config) private readonly config: Config,
		@Inject(DI.redis) private readonly redis: Redis.Redis,
		@Optional() private readonly runtimeDiagnostics?: RuntimeDiagnosticsService,
	) {}

	@bindThis
	public start(): void {
		if (this.detachListener) return;
		this.detachListener = addLogRecordListener(this.handleLogRecord);
		this.flushTimer = setInterval(() => {
			void this.flushPendingToRedis().catch(() => undefined);
		}, FLUSH_INTERVAL_MS);
		this.flushTimer.unref?.();
	}

	@bindThis
	public handleLogRecord(record: LogRecord): void {
		if (record.level !== 'error' && record.level !== 'fatal') return;
		const loggerName = record.loggerName || 'root';
		if (EXCLUDED_LOGGER_PREFIXES.some((p) => loggerName === p || loggerName.startsWith(`${p}.`))) {
			return;
		}

		const nowMs = Date.parse(record.timestamp) || Date.now();
		const sec = Math.floor(nowMs / 1000);
		if (sec !== this.rateSec) {
			this.rateSec = sec;
			this.rateCount = 0;
		}
		this.rateCount += 1;
		if (this.rateCount > MAX_EVENTS_PER_SEC) {
			this.runtimeDiagnostics?.count('server_errors.rate_limited');
			return;
		}

		const errorType = record.error?.type || (record.level === 'fatal' ? 'FatalError' : 'LogError');
		const rawMessage = record.error?.message && !record.message.includes(record.error.message)
			? `${record.message}: ${record.error.message}`
			: (record.message || record.error?.message || errorType);
		const fp = buildServerErrorFingerprint({
			loggerName,
			errorType,
			message: rawMessage,
			stack: record.error?.stack,
		});

		const hourEpoch = toHourEpoch(nowMs);
		const version = this.config.version || 'unknown';
		const existing = this.pending.get(fp.fingerprint);
		if (existing) {
			if (record.level === 'fatal') existing.level = 'fatal';
			existing.lastSeen = Math.max(existing.lastSeen, nowMs);
			existing.firstSeen = Math.min(existing.firstSeen, nowMs);
			existing.sampleMessage = fp.sampleMessage;
			if (fp.stack) existing.stack = fp.stack;
			existing.lastVersion = version;
			existing.hourCounts.set(hourEpoch, (existing.hourCounts.get(hourEpoch) ?? 0) + 1);
			return;
		}

		if (this.pending.size >= SERVER_ERROR_MAX_FINGERPRINTS) {
			const oldestKey = this.pending.keys().next().value;
			if (oldestKey) {
				this.pending.delete(oldestKey);
				this.runtimeDiagnostics?.count('server_errors.evicted');
			}
		}
		this.pending.set(fp.fingerprint, {
			fingerprint: fp.fingerprint,
			level: record.level,
			logger: loggerName.slice(0, 64),
			errorType: errorType.slice(0, 64),
			template: fp.template,
			sampleMessage: fp.sampleMessage,
			stack: fp.stack,
			firstSeen: nowMs,
			lastSeen: nowMs,
			lastVersion: version,
			hourCounts: new Map([[hourEpoch, 1]]),
		});
	}

	@bindThis
	public async flushPendingToRedis(nowMs = Date.now()): Promise<number> {
		if (this.flushPromise || this.pending.size === 0) return 0;
		const gen = this.clearGeneration;
		const batch = [...this.pending.values()];
		this.pending.clear();

		const task = (async () => {
			try {
				const pipe = this.redis.pipeline();
				for (const entry of batch) {
					const metaKey = `${META_PREFIX}${entry.fingerprint}`;
					const hourKey = `${HOUR_PREFIX}${entry.fingerprint}`;
					let sum = 0;
					for (const [hourEpoch, cnt] of entry.hourCounts) {
						sum += cnt;
						pipe.hincrby(hourKey, String(hourEpoch), cnt);
					}
					pipe.zadd(INDEX_KEY, 'GT', entry.lastSeen, entry.fingerprint);
					pipe.hsetnx(metaKey, 'firstSeen', String(entry.firstSeen));
					pipe.hset(metaKey, {
						level: entry.level,
						...(entry.level === 'fatal' ? { hasFatal: '1' } : {}),
						logger: entry.logger,
						errorType: entry.errorType,
						template: entry.template,
						sampleMessage: entry.sampleMessage,
						stack: entry.stack,
						lastSeen: String(entry.lastSeen),
						lastVersion: entry.lastVersion,
					});
					pipe.hincrby(metaKey, 'totalCount', sum);
					pipe.expire(metaKey, REDIS_TTL_SEC);
					pipe.expire(hourKey, REDIS_TTL_SEC);
				}
				pipe.expire(INDEX_KEY, REDIS_TTL_SEC);
				pipe.zremrangebyscore(INDEX_KEY, '-inf', nowMs - RETENTION_MS);
				const result = await pipe.exec();
				if (!result || result.some(([err]) => err)) throw new Error('Server error telemetry write failed');

				if (this.clearGeneration !== gen) {
					return 0;
				}

				// Enforce hard Top-200 fingerprint ceiling by evicting oldest entries
				const evicted = await this.redis.zrange(INDEX_KEY, 0, -(SERVER_ERROR_MAX_FINGERPRINTS + 1)).catch(() => [] as string[]);
				if (evicted.length > 0 && this.clearGeneration === gen) {
					const cleanPipe = this.redis.pipeline();
					cleanPipe.zrem(INDEX_KEY, ...evicted);
					for (const fp of evicted) {
						cleanPipe.del(`${META_PREFIX}${fp}`);
						cleanPipe.del(`${HOUR_PREFIX}${fp}`);
					}
					await cleanPipe.exec().catch(() => undefined);
				}

				// Periodically prune expired hour fields from long-lived hot fingerprints
				if (this.clearGeneration === gen && nowMs - this.lastPruneMs >= PRUNE_INTERVAL_MS) {
					this.lastPruneMs = nowMs;
					await this.pruneExpiredHourFields(nowMs);
				}

				return batch.length;
			} catch {
				this.runtimeDiagnostics?.count('server_errors.storage_failure', batch.length);
				return 0;
			} finally {
				this.flushPromise = null;
			}
		})();

		this.flushPromise = task;
		return await task;
	}

	private async pruneExpiredHourFields(nowMs: number): Promise<void> {
		const cutoffHour = toHourEpoch(nowMs - RETENTION_MS);
		const fingerprints = await this.redis.zrange(INDEX_KEY, 0, -1).catch(() => [] as string[]);
		if (fingerprints.length === 0) return;

		const keyPipe = this.redis.pipeline();
		for (const fp of fingerprints) {
			keyPipe.hkeys(`${HOUR_PREFIX}${fp}`);
		}
		const replies = await keyPipe.exec().catch(() => null);
		if (!replies) return;

		const delPipe = this.redis.pipeline();
		let hasDeletions = false;
		for (let i = 0; i < fingerprints.length; i++) {
			const rawFields = replies[i]?.[1];
			if (!Array.isArray(rawFields)) continue;
			const expired = rawFields
				.map((f) => String(f))
				.filter((f) => {
					const h = Number(f);
					return !Number.isFinite(h) || h < cutoffHour;
				});
			if (expired.length > 0) {
				delPipe.hdel(`${HOUR_PREFIX}${fingerprints[i]}`, ...expired);
				hasDeletions = true;
			}
		}
		if (hasDeletions) {
			await delPipe.exec().catch(() => undefined);
		}
	}

	@bindThis
	public async getSummary(range: TelemetryRangeKey = '7d', nowMs = Date.now()): Promise<ServerErrorSummary> {
		const windowMs = range === '24h'
			? 24 * 60 * 60 * 1000
			: Math.min(RETENTION_MS, (range === '30d' ? 30 : 7) * 24 * 60 * 60 * 1000);
		const cutoffMs = nowMs - windowMs;
		const cutoffHour = toHourEpoch(cutoffMs);

		const merged = new Map<string, {
			fingerprint: string;
			level: 'error' | 'fatal';
			logger: string;
			errorType: string;
			template: string;
			sampleMessage: string;
			stack: string;
			count: number;
			firstSeen: number;
			lastSeen: number;
			lastVersion: string;
		}>();

		let partial = false;
		const rawIndexWithScores = await this.redis
			.zrevrangebyscore(INDEX_KEY, '+inf', cutoffMs, 'WITHSCORES', 'LIMIT', 0, SERVER_ERROR_MAX_FINGERPRINTS)
			.catch(() => { partial = true; return [] as string[]; });

		const indexedEntries: Array<{ fp: string; score: number }> = [];
		for (let i = 0; i + 1 < rawIndexWithScores.length; i += 2) {
			indexedEntries.push({
				fp: rawIndexWithScores[i],
				score: Number(rawIndexWithScores[i + 1]) || 0,
			});
		}

		if (indexedEntries.length > 0) {
			const pipe = this.redis.pipeline();
			for (const { fp } of indexedEntries) {
				pipe.hgetall(`${META_PREFIX}${fp}`);
				pipe.hgetall(`${HOUR_PREFIX}${fp}`);
			}
			const replies = await pipe.exec().catch(() => null);
			if (!replies || replies.some(([err]) => err)) partial = true;
			if (replies) {
				for (let i = 0; i < indexedEntries.length; i++) {
					const { fp, score } = indexedEntries[i];
					const meta = parseRedisHashReply(replies[i * 2]?.[1]);
					const hours = parseRedisHashReply(replies[i * 2 + 1]?.[1]);
					if (!meta.logger && !meta.template) continue;

					let windowCount = 0;
					for (const [hStr, cStr] of Object.entries(hours)) {
						const h = Number(hStr);
						const c = Number(cStr);
						if (Number.isFinite(h) && h >= cutoffHour && Number.isFinite(c) && c > 0) {
							windowCount += Math.trunc(c);
						}
					}
					if (windowCount <= 0) continue;

					const firstSeen = Number(meta.firstSeen) || score || nowMs;
					const lastSeen = Math.max(Number(meta.lastSeen) || 0, score) || nowMs;
					merged.set(fp, {
						fingerprint: fp,
						level: meta.hasFatal === '1' || meta.level === 'fatal' ? 'fatal' : 'error',
						logger: meta.logger || 'root',
						errorType: meta.errorType || 'Error',
						template: meta.template || '',
						sampleMessage: meta.sampleMessage || '',
						stack: meta.stack || '',
						count: windowCount,
						firstSeen,
						lastSeen,
						lastVersion: meta.lastVersion || 'unknown',
					});
				}
			}
		}

		// Overlay unflushed in-memory deltas for immediate visibility
		for (const entry of this.pending.values()) {
			let pendingCount = 0;
			for (const [h, c] of entry.hourCounts) {
				if (h >= cutoffHour) pendingCount += c;
			}
			if (pendingCount <= 0) continue;
			const cur = merged.get(entry.fingerprint);
			if (cur) {
				cur.count += pendingCount;
				if (entry.level === 'fatal') cur.level = 'fatal';
				cur.firstSeen = Math.min(cur.firstSeen, entry.firstSeen);
				if (entry.lastSeen >= cur.lastSeen) {
					cur.lastSeen = entry.lastSeen;
					cur.sampleMessage = entry.sampleMessage;
					if (entry.stack) cur.stack = entry.stack;
					cur.lastVersion = entry.lastVersion;
				}
			} else {
				merged.set(entry.fingerprint, {
					fingerprint: entry.fingerprint,
					level: entry.level,
					logger: entry.logger,
					errorType: entry.errorType,
					template: entry.template,
					sampleMessage: entry.sampleMessage,
					stack: entry.stack,
					count: pendingCount,
					firstSeen: entry.firstSeen,
					lastSeen: entry.lastSeen,
					lastVersion: entry.lastVersion,
				});
			}
		}

		const sorted = [...merged.values()].sort((a, b) => b.count - a.count || b.lastSeen - a.lastSeen);
		let totalCount = 0;
		let fatalCount = 0;
		const loggerMap = new Map<string, { count: number; unique: number }>();

		const items: ServerErrorItem[] = sorted.map((it) => {
			totalCount += it.count;
			if (it.level === 'fatal') fatalCount += it.count;
			const lg = loggerMap.get(it.logger) ?? { count: 0, unique: 0 };
			lg.count += it.count;
			lg.unique += 1;
			loggerMap.set(it.logger, lg);
			return {
				fingerprint: it.fingerprint,
				level: it.level,
				logger: it.logger,
				errorType: it.errorType,
				template: it.template,
				sampleMessage: it.sampleMessage,
				stack: it.stack,
				count: it.count,
				firstSeen: new Date(it.firstSeen).toISOString(),
				lastSeen: new Date(it.lastSeen).toISOString(),
				lastVersion: it.lastVersion,
			};
		});

		const byLogger = [...loggerMap.entries()]
			.map(([logger, v]) => ({ logger, count: v.count, unique: v.unique }))
			.sort((a, b) => b.count - a.count);

		return {
			...(partial ? { partial } : {}),
			totalCount,
			fatalCount,
			uniqueFingerprints: items.length,
			retentionDays: SERVER_ERROR_RETENTION_DAYS,
			byLogger,
			items,
		};
	}

	@bindThis
	public async clearAll(): Promise<number> {
		this.clearGeneration += 1;
		const pendingCleared = this.pending.size;
		this.pending.clear();
		if (this.flushPromise) {
			await this.flushPromise.catch(() => undefined);
		}
		const existing = await this.redis.zrange(INDEX_KEY, 0, -1);
		const pipe = this.redis.pipeline();
		pipe.del(INDEX_KEY);
		for (const fp of existing) {
			pipe.del(`${META_PREFIX}${fp}`);
			pipe.del(`${HOUR_PREFIX}${fp}`);
		}
		const results = await pipe.exec();
		if (results) {
			for (const [err] of results) {
				if (err) throw err;
			}
		}
		return Math.max(existing.length, pendingCleared);
	}

	@bindThis
	public async dispose(): Promise<void> {
		if (this.detachListener) {
			this.detachListener();
			this.detachListener = null;
		}
		if (this.flushTimer) {
			clearInterval(this.flushTimer);
			this.flushTimer = null;
		}
		if (process.env.NODE_ENV !== 'test') {
			await this.flushPendingToRedis().catch(() => undefined);
		}
	}

	@bindThis
	public async onApplicationShutdown(_signal?: string): Promise<void> {
		await this.dispose();
	}
}
