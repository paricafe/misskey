/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import * as Redis from 'ioredis';
import type { MiUser, SystemWebhooksRepository } from '@/models/_.js';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { GlobalEvents, GlobalEventService } from '@/core/GlobalEventService.js';
import { subscribeInternalEvent } from '@/misc/redis-pubsub-bus.js';
import { MiSystemWebhook, type SystemWebhookEventType } from '@/models/system-models.js';
import { IdService } from '@/core/IdService.js';
import { QueueService } from '@/core/QueueService.js';
import { ModerationLogService } from '@/core/ModerationLogService.js';
import { Packed } from '@/misc/json-schema.js';
import { AbuseReportResolveType } from '@/models/moderation-models.js';
import { ModeratorInactivityRemainingTime } from '@/queue/processors/CheckModeratorsActivityProcessorService.js';

export type AbuseReportPayload = {
	id: string; targetUserId: string; targetUser: Packed<'UserLite'> | null; targetUserHost: string | null;
	reporterId: string; reporter: Packed<'UserLite'> | null; reporterHost: string | null;
	assigneeId: string | null; assignee: Packed<'UserLite'> | null;
	resolved: boolean; forwarded: boolean; comment: string; moderationNote: string; resolvedAs: AbuseReportResolveType | null;
};

export type InactiveModeratorsWarningPayload = { remainingTime: ModeratorInactivityRemainingTime };

export type SystemWebhookPayload<T extends SystemWebhookEventType> =
	T extends 'abuseReport' | 'abuseReportResolved' ? AbuseReportPayload :
	T extends 'userCreated' ? Packed<'UserLite'> :
	T extends 'inactiveModeratorsWarning' ? InactiveModeratorsWarningPayload :
	T extends 'inactiveModeratorsInvitationOnlyChanged' ? Record<string, never> : never;

type SystemWebhookFields = {
	isActive: MiSystemWebhook['isActive']; name: MiSystemWebhook['name']; on: MiSystemWebhook['on']; url: MiSystemWebhook['url']; secret: MiSystemWebhook['secret'];
};

@Injectable()
export class SystemWebhookService implements OnApplicationShutdown {
	private activeSystemWebhooksFetched = false;
	private activeSystemWebhooks: MiSystemWebhook[] = [];
	private unsubscribeInternal?: () => void;

	constructor(
		@Inject(DI.redisForSub) private redisForSub: Redis.Redis,
		@Inject(DI.systemWebhooksRepository) private systemWebhooksRepository: SystemWebhooksRepository,
		private idService: IdService,
		private queueService: QueueService,
		private moderationLogService: ModerationLogService,
		private globalEventService: GlobalEventService,
	) {
		this.unsubscribeInternal = subscribeInternalEvent(this.redisForSub, this.onInternalEvent);
	}

	@bindThis
	public async fetchActiveSystemWebhooks() {
		if (!this.activeSystemWebhooksFetched) {
			this.activeSystemWebhooks = await this.systemWebhooksRepository.findBy({ isActive: true });
			this.activeSystemWebhooksFetched = true;
		}
		return this.activeSystemWebhooks;
	}

	@bindThis
	public fetchSystemWebhooks(params?: { ids?: MiSystemWebhook['id'][]; isActive?: MiSystemWebhook['isActive']; on?: MiSystemWebhook['on'] }): Promise<MiSystemWebhook[]> {
		const q = this.systemWebhooksRepository.createQueryBuilder('systemWebhook');
		if (params?.ids?.length) q.andWhere('systemWebhook.id IN (:...ids)', { ids: params.ids });
		if (params?.isActive !== undefined) q.andWhere('systemWebhook.isActive = :isActive', { isActive: params.isActive });
		if (params?.on?.length) q.andWhere(':on <@ systemWebhook.on', { on: params.on });
		return q.getMany();
	}

	@bindThis
	public async createSystemWebhook(params: SystemWebhookFields, updater: MiUser): Promise<MiSystemWebhook> {
		const id = this.idService.gen();
		await this.systemWebhooksRepository.insert({ ...params, id });
		const webhook = await this.systemWebhooksRepository.findOneByOrFail({ id });
		this.globalEventService.publishInternalEvent('systemWebhookCreated', webhook);
		this.moderationLogService.log(updater, 'createSystemWebhook', { systemWebhookId: webhook.id, webhook });
		return webhook;
	}

	@bindThis
	public async updateSystemWebhook(params: SystemWebhookFields & { id: MiSystemWebhook['id'] }, updater: MiUser): Promise<MiSystemWebhook> {
		const before = await this.systemWebhooksRepository.findOneByOrFail({ id: params.id });
		const { id, ...fields } = params;
		await this.systemWebhooksRepository.update(before.id, { ...fields, updatedAt: new Date() });
		const after = await this.systemWebhooksRepository.findOneByOrFail({ id: before.id });
		this.globalEventService.publishInternalEvent('systemWebhookUpdated', after);
		this.moderationLogService.log(updater, 'updateSystemWebhook', { systemWebhookId: before.id, before, after });
		return after;
	}

	@bindThis
	public async deleteSystemWebhook(id: MiSystemWebhook['id'], updater: MiUser) {
		const webhook = await this.systemWebhooksRepository.findOneByOrFail({ id });
		await this.systemWebhooksRepository.delete(id);
		this.globalEventService.publishInternalEvent('systemWebhookDeleted', webhook);
		this.moderationLogService.log(updater, 'deleteSystemWebhook', { systemWebhookId: webhook.id, webhook });
	}

	@bindThis
	public async enqueueSystemWebhook<T extends SystemWebhookEventType>(type: T, content: SystemWebhookPayload<T>, opts?: { excludes?: MiSystemWebhook['id'][] }) {
		const webhooks = (await this.fetchActiveSystemWebhooks()).filter(w => !opts?.excludes?.includes(w.id) && w.on.includes(type));
		return Promise.all(webhooks.map(w => this.queueService.systemWebhookDeliver(w, type, content)));
	}

	@bindThis
	private async onInternalEvent(event: GlobalEvents['internal']['payload']): Promise<void> {
		if (event.type === 'systemWebhookCreated') {
			if (event.body.isActive) this.activeSystemWebhooks.push(MiSystemWebhook.deserialize(event.body));
		} else if (event.type === 'systemWebhookUpdated') {
			if (event.body.isActive) {
				const i = this.activeSystemWebhooks.findIndex(a => a.id === event.body.id);
				const item = MiSystemWebhook.deserialize(event.body);
				if (i > -1) this.activeSystemWebhooks[i] = item; else this.activeSystemWebhooks.push(item);
			} else {
				this.activeSystemWebhooks = this.activeSystemWebhooks.filter(a => a.id !== event.body.id);
			}
		} else if (event.type === 'systemWebhookDeleted') {
			this.activeSystemWebhooks = this.activeSystemWebhooks.filter(a => a.id !== event.body.id);
		}
	}

	@bindThis
	public dispose(): void { this.unsubscribeInternal?.(); this.unsubscribeInternal = undefined; }

	@bindThis
	public onApplicationShutdown(): void { this.dispose(); }
}
