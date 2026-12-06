/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import * as Redis from 'ioredis';
import { MiUser, type WebhooksRepository } from '@/models/_.js';
import { MiWebhook, WebhookEventTypes } from '@/models/system-models.js';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { GlobalEvents } from '@/core/GlobalEventService.js';
import { subscribeInternalEvent } from '@/misc/redis-pubsub-bus.js';
import type { Packed } from '@/misc/json-schema.js';
import { QueueService } from '@/core/QueueService.js';
import type { OnApplicationShutdown } from '@nestjs/common';

export type UserWebhookPayload<T extends WebhookEventTypes> =
	T extends 'note' | 'reply' | 'renote' | 'mention' ? { note: Packed<'Note'> } :
	T extends 'follow' | 'unfollow' ? { user: Packed<'UserDetailedNotMe'> } :
	T extends 'followed' ? { user: Packed<'UserLite'> } : never;

type InternalWebhook = Omit<MiWebhook, 'user' | 'latestSentAt'> & { latestSentAt: Date | string | null };
const hydrateWebhook = (body: InternalWebhook): MiWebhook => ({
	...body,
	latestSentAt: body.latestSentAt ? new Date(body.latestSentAt) : null,
	user: null,
});

@Injectable()
export class UserWebhookService implements OnApplicationShutdown {
	private activeWebhooksFetched = false;
	private activeWebhooks: MiWebhook[] = [];
	private unsubscribeInternal?: () => void;

	constructor(
		@Inject(DI.redisForSub) private redisForSub: Redis.Redis,
		@Inject(DI.webhooksRepository) private webhooksRepository: WebhooksRepository,
		private queueService: QueueService,
	) {
		this.unsubscribeInternal = subscribeInternalEvent(this.redisForSub, this.onInternalEvent);
	}

	@bindThis
	public async getActiveWebhooks() {
		if (!this.activeWebhooksFetched) {
			this.activeWebhooks = await this.webhooksRepository.findBy({ active: true });
			this.activeWebhooksFetched = true;
		}
		return this.activeWebhooks;
	}

	@bindThis
	public fetchWebhooks(params?: { ids?: MiWebhook['id'][]; isActive?: MiWebhook['active']; on?: MiWebhook['on'] }): Promise<MiWebhook[]> {
		const query = this.webhooksRepository.createQueryBuilder('webhook');
		if (params?.ids?.length) query.andWhere('webhook.id IN (:...ids)', { ids: params.ids });
		if (params?.isActive !== undefined) query.andWhere('webhook.active = :isActive', { isActive: params.isActive });
		if (params?.on?.length) query.andWhere(':on <@ webhook.on', { on: params.on });
		return query.getMany();
	}

	@bindThis
	public async enqueueUserWebhook<T extends WebhookEventTypes>(userId: MiUser['id'], type: T, content: UserWebhookPayload<T>) {
		const webhooks = (await this.getActiveWebhooks()).filter(w => w.userId === userId && w.on.includes(type));
		return Promise.all(webhooks.map(w => this.queueService.userWebhookDeliver(w, type, content)));
	}

	@bindThis
	private async onInternalEvent(event: GlobalEvents['internal']['payload']): Promise<void> {
		if (event.type === 'webhookCreated') {
			if (event.body.active) this.activeWebhooks.push(hydrateWebhook(event.body));
		} else if (event.type === 'webhookUpdated') {
			if (event.body.active) {
				const i = this.activeWebhooks.findIndex(a => a.id === event.body.id);
				const item = hydrateWebhook(event.body);
				if (i > -1) this.activeWebhooks[i] = item;
				else this.activeWebhooks.push(item);
			} else {
				this.activeWebhooks = this.activeWebhooks.filter(a => a.id !== event.body.id);
			}
		} else if (event.type === 'webhookDeleted') {
			this.activeWebhooks = this.activeWebhooks.filter(a => a.id !== event.body.id);
		}
	}

	@bindThis
	public dispose(): void {
		this.unsubscribeInternal?.();
		this.unsubscribeInternal = undefined;
	}

	@bindThis
	public onApplicationShutdown(_signal?: string): void {
		this.dispose();
	}
}
