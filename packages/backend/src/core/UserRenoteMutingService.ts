/*
 * SPDX-FileCopyrightText: syuilo and misskey-project , Type4ny-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { In } from 'typeorm';
import type { RenoteMutingsRepository } from '@/models/_.js';
import type { MiRenoteMuting } from '@/models/social-models.js';

import { IdService } from '@/core/IdService.js';
import type { MiUser } from '@/models/User.js';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { CacheService } from '@/core/CacheService.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';

@Injectable()
export class UserRenoteMutingService {
	constructor(
		@Inject(DI.renoteMutingsRepository) private renoteMutingsRepository: RenoteMutingsRepository,
		private idService: IdService,
		private cacheService: CacheService,
		private globalEventService: GlobalEventService,
	) {}

	@bindThis
	public async mute(user: MiUser, target: MiUser, _expiresAt: Date | null = null): Promise<void> {
		await this.renoteMutingsRepository.insert({ id: this.idService.gen(), muterId: user.id, muteeId: target.id });
		await this.cacheService.renoteMutingsCache.delete(user.id).catch(() => {});
		this.globalEventService.publishInternalEvent('renoteMute', { muterId: user.id, muteeId: target.id });
	}

	@bindThis
	public async unmute(mutings: MiRenoteMuting[]): Promise<void> {
		if (mutings.length === 0) return;
		await this.renoteMutingsRepository.delete({ id: In(mutings.map(m => m.id)) });
		await Promise.all([...new Set(mutings.map(m => m.muterId))].map(id => this.cacheService.renoteMutingsCache.delete(id).catch(() => {})));
		for (const m of mutings) this.globalEventService.publishInternalEvent('renoteUnmute', { muterId: m.muterId, muteeId: m.muteeId });
	}
}
