/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import * as Redis from 'ioredis';
import { DI } from '@/di-symbols.js';
import type Logger from '@/logger.js';
import type { MiUser } from '@/models/User.js';
import { bindThis } from '@/decorators.js';
import { ApiLoggerService } from './ApiLoggerService.js';
import { ApiError } from './error.js';

const IDEMPOTENCY_KEY_RE = /^[\x21-\x7e]{1,64}$/;
const IN_FLIGHT_TTL_MS = 30_000;
const COMPACT_DONE_TTL_MS = 24 * 60 * 60 * 1000;
const LARGE_DONE_TTL_MS = 15 * 60 * 1000;
const COMPACT_PAYLOAD_MAX_BYTES = 4 * 1024;
const CACHEABLE_PAYLOAD_MAX_BYTES = 64 * 1024;
const DEFAULT_WAIT_TIMEOUT_MS = 1_200;
const DEFAULT_POLL_INTERVAL_MS = 120;

const COMPLETE_IF_EXACT_VALUE_LUA = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
	return redis.call("SET", KEYS[1], ARGV[2], "PX", tonumber(ARGV[3]))
end
return nil
`;

const RELEASE_IF_EXACT_VALUE_LUA = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
	return redis.call("DEL", KEYS[1])
end
return 0
`;

type StoredIdempotencyRecord =
	| {
		s: 'flight';
		d: string;
		o: string;
	}
	| {
		s: 'done';
		d: string;
		hasBody: boolean;
		v?: unknown;
	};

export type IdempotencyLookupResult =
	| { kind: 'miss' }
	| { kind: 'replay'; value: unknown }
	| { kind: 'claimed'; flightRaw: string };

function canonicalizeValue(value: unknown): unknown {
	if (value === null || typeof value !== 'object') {
		return value;
	}
	if (Array.isArray(value)) {
		return value.map((item) => (item === undefined ? null : canonicalizeValue(item)));
	}
	const obj = value as Record<string, unknown>;
	const sorted: Record<string, unknown> = {};
	for (const key of Object.keys(obj).sort()) {
		const v = obj[key];
		if (v !== undefined) {
			sorted[key] = canonicalizeValue(v);
		}
	}
	return sorted;
}

export function computeIdempotencyDigest(
	endpointName: string,
	data: Record<string, unknown> | undefined,
): string {
	const sanitized: Record<string, unknown> = {};
	if (data && typeof data === 'object') {
		for (const k of Object.keys(data).sort()) {
			if (k === 'i') continue;
			const v = data[k];
			if (v === undefined) continue;
			sanitized[k] = canonicalizeValue(v);
		}
	}
	const canonicalBody = JSON.stringify(sanitized);
	return createHash('sha256')
		.update(endpointName)
		.update('\0')
		.update(canonicalBody)
		.digest('base64url');
}

export function parseIdempotencyKeyHeader(rawHeader: string | string[] | undefined): string | null {
	if (rawHeader === undefined) return null;
	if (Array.isArray(rawHeader) || typeof rawHeader !== 'string' || !IDEMPOTENCY_KEY_RE.test(rawHeader)) {
		throw new ApiError({
			message: 'Invalid Idempotency-Key header.',
			code: 'INVALID_IDEMPOTENCY_KEY',
			id: 'f4a9c281-7d3e-4b19-9a62-1c8e504b72d1',
			kind: 'client',
			httpStatusCode: 422,
		});
	}
	return rawHeader;
}

function throwConflictError(): never {
	throw new ApiError({
		message: 'Idempotency-Key was already used with different request parameters.',
		code: 'IDEMPOTENCY_KEY_CONFLICT',
		id: '9c61e4b0-2a18-4f7c-8e34-6b29d0a15f38',
		kind: 'client',
		httpStatusCode: 422,
	});
}

function throwInProgressError(): never {
	throw new ApiError({
		message: 'A request with the same Idempotency-Key is currently being processed.',
		code: 'IDEMPOTENCY_IN_PROGRESS',
		id: '3e84b712-5c91-4d0a-b6f2-71a49e08c3d5',
		kind: 'client',
		httpStatusCode: 409,
	});
}

@Injectable()
export class ApiIdempotencyService {
	private logger: Logger;
	private waitTimeoutMs = DEFAULT_WAIT_TIMEOUT_MS;
	private pollIntervalMs = DEFAULT_POLL_INTERVAL_MS;

	constructor(
		@Inject(DI.redis) private redisClient: Redis.Redis,
		apiLoggerService: ApiLoggerService,
	) {
		this.logger = apiLoggerService.logger;
	}

	public configureTimingsForTest(options: { waitTimeoutMs?: number; pollIntervalMs?: number }): this {
		if (options.waitTimeoutMs !== undefined) {
			this.waitTimeoutMs = options.waitTimeoutMs;
		}
		if (options.pollIntervalMs !== undefined) {
			this.pollIntervalMs = options.pollIntervalMs;
		}
		return this;
	}

	private makeRedisKey(userId: MiUser['id'], key: string): string {
		return `idemp:${userId}:${key}`;
	}

	private parseStored(raw: string | null): StoredIdempotencyRecord | null {
		if (!raw) return null;
		try {
			const parsed = JSON.parse(raw) as StoredIdempotencyRecord;
			if (parsed && typeof parsed === 'object' && (parsed.s === 'flight' || parsed.s === 'done') && typeof parsed.d === 'string') {
				return parsed;
			}
		} catch {
		}
		return null;
	}

	private sleep(ms: number): Promise<void> {
		return new Promise((resolve) => setTimeout(resolve, ms));
	}

	@bindThis
	public async findReplayOrWait(
		userId: MiUser['id'],
		key: string,
		digest: string,
	): Promise<{ hit: true; value: unknown } | { hit: false }> {
		const redisKey = this.makeRedisKey(userId, key);
		const initial = this.parseStored(await this.redisClient.get(redisKey));
		if (!initial) {
			return { hit: false };
		}
		if (initial.d !== digest) {
			throwConflictError();
		}
		if (initial.s === 'done') {
			return { hit: true, value: initial.hasBody ? initial.v : undefined };
		}

		const deadline = Date.now() + this.waitTimeoutMs;
		while (Date.now() < deadline) {
			await this.sleep(this.pollIntervalMs);
			const next = this.parseStored(await this.redisClient.get(redisKey));
			if (!next) {
				return { hit: false };
			}
			if (next.d !== digest) {
				throwConflictError();
			}
			if (next.s === 'done') {
				return { hit: true, value: next.hasBody ? next.v : undefined };
			}
		}

		throwInProgressError();
	}

	@bindThis
	public async claimOrReplay(
		userId: MiUser['id'],
		key: string,
		digest: string,
	): Promise<{ kind: 'claimed'; flightRaw: string } | { kind: 'replay'; value: unknown }> {
		const redisKey = this.makeRedisKey(userId, key);
		for (let attempt = 0; attempt < 2; attempt++) {
			const flightRecord: StoredIdempotencyRecord = {
				s: 'flight',
				d: digest,
				o: randomUUID(),
			};
			const flightRaw = JSON.stringify(flightRecord);
			const setResult = await this.redisClient.set(redisKey, flightRaw, 'PX', IN_FLIGHT_TTL_MS, 'NX');
			if (setResult === 'OK') {
				return { kind: 'claimed', flightRaw };
			}
			const existing = await this.findReplayOrWait(userId, key, digest);
			if (existing.hit) {
				return { kind: 'replay', value: existing.value };
			}
		}
		throwInProgressError();
	}

	@bindThis
	public async complete(
		userId: MiUser['id'],
		key: string,
		flightRaw: string,
		digest: string,
		result: unknown,
	): Promise<void> {
		const redisKey = this.makeRedisKey(userId, key);
		try {
			const hasBody = result != null;
			const doneRecord: StoredIdempotencyRecord = hasBody
				? { s: 'done', d: digest, hasBody: true, v: result }
				: { s: 'done', d: digest, hasBody: false };
			const serialized = JSON.stringify(doneRecord);
			const byteLength = Buffer.byteLength(serialized, 'utf8');
			if (byteLength > CACHEABLE_PAYLOAD_MAX_BYTES) {
				await this.release(userId, key, flightRaw);
				return;
			}
			const ttlMs = byteLength <= COMPACT_PAYLOAD_MAX_BYTES ? COMPACT_DONE_TTL_MS : LARGE_DONE_TTL_MS;
			await this.redisClient.eval(COMPLETE_IF_EXACT_VALUE_LUA, 1, redisKey, flightRaw, serialized, String(ttlMs));
		} catch (err) {
			this.logger.warn(`Failed to persist idempotency completion for ${redisKey}: ${err instanceof Error ? err.message : String(err)}`);
		}
	}

	@bindThis
	public async release(
		userId: MiUser['id'],
		key: string,
		flightRaw: string,
	): Promise<void> {
		const redisKey = this.makeRedisKey(userId, key);
		try {
			await this.redisClient.eval(RELEASE_IF_EXACT_VALUE_LUA, 1, redisKey, flightRaw);
		} catch (err) {
			this.logger.warn(`Failed to release idempotency lock for ${redisKey}: ${err instanceof Error ? err.message : String(err)}`);
		}
	}
}
