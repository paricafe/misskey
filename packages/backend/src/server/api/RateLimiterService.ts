/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import Limiter from 'ratelimiter';
import * as Redis from 'ioredis';
import { DI } from '@/di-symbols.js';
import type Logger from '@/logger.js';
import { LoggerService } from '@/core/LoggerService.js';
import { bindThis } from '@/decorators.js';
import type { IEndpointMeta } from './endpoints.js';

type RateLimitInfo = { code: 'BRIEF_REQUEST_INTERVAL' | 'RATE_LIMIT_EXCEEDED'; info: Limiter.LimiterInfo };

@Injectable()
export class RateLimiterService {
	private logger: Logger;
	private disabled = process.env.NODE_ENV !== 'production';

	constructor(@Inject(DI.redis) private redisClient: Redis.Redis, private loggerService: LoggerService) {
		this.logger = this.loggerService.getLogger('limiter');
	}

	private checkLimiter(options: Limiter.LimiterOption): Promise<Limiter.LimiterInfo> {
		return new Promise((resolve, reject) => new Limiter(options).get((err, info) => err ? reject(err) : resolve(info)));
	}

	@bindThis
	public async limit(limitation: IEndpointMeta['limit'] & { key: NonNullable<string> }, actor: string, factor = 1): Promise<RateLimitInfo | null> {
		if (this.disabled) return null;
		const check = async (id: string, duration: number, max: number, label: string, code: RateLimitInfo['code']) => {
			const info = await this.checkLimiter({ id, duration, max, db: this.redisClient });
			this.logger.debug(`${actor} ${limitation.key} ${label} remaining: ${info.remaining}`);
			return info.remaining === 0 ? { code, info } : null;
		};
		if (limitation.minInterval != null) {
			const res = await check(`${actor}:${limitation.key}:min`, limitation.minInterval * factor, 1, 'min', 'BRIEF_REQUEST_INTERVAL');
			if (res) return res;
		}
		if (limitation.duration != null && limitation.max != null) {
			return await check(`${actor}:${limitation.key}`, limitation.duration, limitation.max / factor, 'max', 'RATE_LIMIT_EXCEEDED');
		}
		return null;
	}
}
