/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Redis from 'ioredis';

export function toHourEpoch(ms: number): number {
	return Math.floor(ms / 3_600_000) * 3_600_000;
}

export function parseRedisHashReply(reply: unknown): Record<string, string> {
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

export async function pruneExpiredRedisHourFields(
	redis: Redis.Redis,
	indexKey: string,
	hourPrefix: string,
	cutoffHour: number,
	parseHour: (field: string) => number,
): Promise<void> {
	const fingerprints = await redis.zrange(indexKey, 0, -1).catch(() => [] as string[]);
	if (fingerprints.length === 0) return;

	const keyPipe = redis.pipeline();
	for (const fp of fingerprints) {
		keyPipe.hkeys(`${hourPrefix}${fp}`);
	}
	const replies = await keyPipe.exec().catch(() => null);
	if (!replies) return;

	const delPipe = redis.pipeline();
	let hasDeletions = false;
	for (let i = 0; i < fingerprints.length; i++) {
		const rawFields = replies[i]?.[1];
		if (!Array.isArray(rawFields)) continue;
		const expired = rawFields
			.map((f) => String(f))
			.filter((f) => {
				const h = parseHour(f);
				return !Number.isFinite(h) || h < cutoffHour;
			});
		if (expired.length > 0) {
			delPipe.hdel(`${hourPrefix}${fingerprints[i]}`, ...expired);
			hasDeletions = true;
		}
	}
	if (hasDeletions) {
		await delPipe.exec().catch(() => undefined);
	}
}
