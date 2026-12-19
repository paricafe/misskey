/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, Optional } from '@nestjs/common';
import { In } from 'typeorm';
import type { MutingsRepository, MiMuting } from '@/models/_.js';
import { IdService } from '@/core/IdService.js';
import type { MiUser } from '@/models/User.js';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { CacheService } from '@/core/CacheService.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { ChatService } from '@/core/ChatService.js';
import { runPostCommit } from '@/misc/post-commit.js';
import Logger from '@/logger.js';

const logger = new Logger('user-mute');

@Injectable()
export class UserMutingService {
	constructor(
		@Inject(DI.mutingsRepository) private mutingsRepository: MutingsRepository,
		private idService: IdService,
		private cacheService: CacheService,
		private globalEventService: GlobalEventService,
		@Optional() private chatService?: ChatService,
	) {}

	@bindThis
	public async mute(user: MiUser, target: MiUser, expiresAt: Date | null = null): Promise<void> {
		await this.mutingsRepository.insert({ id: this.idService.gen(), expiresAt: expiresAt ?? null, muterId: user.id, muteeId: target.id });
		await this.cacheService.userMutingsCache.delete(user.id).catch(() => {});
		this.globalEventService.publishInternalEvent('mute', { muterId: user.id, muteeId: target.id });
		if (this.chatService) {
			await runPostCommit(logger, `clear chat unread on mute ${user.id} -> ${target.id}`,
				() => this.chatService!.clearUserRelationshipUnread(user.id, target.id), true);
		}
	}

	@bindThis
	public async unmute(mutings: MiMuting[]): Promise<void> {
		if (mutings.length === 0) return;
		await this.mutingsRepository.delete({ id: In(mutings.map(m => m.id)) });
		await Promise.all([...new Set(mutings.map(m => m.muterId))].map(id => this.cacheService.userMutingsCache.delete(id).catch(() => {})));
		for (const m of mutings) this.globalEventService.publishInternalEvent('unmute', { muterId: m.muterId, muteeId: m.muteeId });
	}
}
