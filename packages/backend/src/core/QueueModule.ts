/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Module, OnApplicationShutdown } from '@nestjs/common';
import * as Bull from 'bullmq';
import { Redis } from 'ioredis';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import { baseQueueOptions, QUEUE, queueRedisOptions } from '@/queue/const.js';
import { allSettled } from '@/misc/promise-tracker.js';
import type {
	DeliverJobData,
	EndedPollNotificationJobData,
	InboxJobData,
	RelationshipJobData,
	UserWebhookDeliverJobData,
	SystemWebhookDeliverJobData,
	PostScheduledNoteJobData,
} from '../queue/types.js';
import type { Provider } from '@nestjs/common';

export type SystemQueue = Bull.Queue<Record<string, unknown>>;
export type EndedPollNotificationQueue = Bull.Queue<EndedPollNotificationJobData>;
export type PostScheduledNoteQueue = Bull.Queue<PostScheduledNoteJobData>;
export type DeliverQueue = Bull.Queue<DeliverJobData>;
export type InboxQueue = Bull.Queue<InboxJobData>;
export type DbQueue = Bull.Queue;
export type RelationshipQueue = Bull.Queue<RelationshipJobData>;
export type ObjectStorageQueue = Bull.Queue;
export type UserWebhookDeliverQueue = Bull.Queue<UserWebhookDeliverJobData>;
export type SystemWebhookDeliverQueue = Bull.Queue<SystemWebhookDeliverJobData>;

const $redisForQueueProducers: Provider = {
	provide: DI.redisForQueueProducers,
	useFactory: (config: Config) => {
		const { url, ...redisOptions } = queueRedisOptions(config);
		const options = {
			retryStrategy: (times: number) => Math.max(1000, Math.min(Math.exp(times), 20000)),
			...redisOptions,
		};
		return url ? new Redis(url, options) : new Redis(options);
	},
	inject: [DI.config],
};

const queueProviders: Provider[] = Object.values(QUEUE).map(queueName => {
	const dedicated = queueName === QUEUE.DELIVER || queueName === QUEUE.INBOX;
	return {
		provide: `queue:${queueName}`,
		useFactory: (config: Config, connection?: Redis) => new Bull.Queue(queueName, baseQueueOptions(config, queueName, connection)),
		inject: dedicated ? [DI.config] : [DI.config, DI.redisForQueueProducers],
	};
});

@Module({
	providers: [$redisForQueueProducers, ...queueProviders],
	exports: queueProviders,
})
export class QueueModule implements OnApplicationShutdown {
	private closing?: Promise<void>;

	constructor(
		@Inject(DI.redisForQueueProducers) private readonly sharedConnection: Redis,
		@Inject('queue:system') public systemQueue: SystemQueue,
		@Inject('queue:endedPollNotification') public endedPollNotificationQueue: EndedPollNotificationQueue,
		@Inject('queue:postScheduledNote') public postScheduledNoteQueue: PostScheduledNoteQueue,
		@Inject('queue:deliver') public deliverQueue: DeliverQueue,
		@Inject('queue:inbox') public inboxQueue: InboxQueue,
		@Inject('queue:db') public dbQueue: DbQueue,
		@Inject('queue:relationship') public relationshipQueue: RelationshipQueue,
		@Inject('queue:objectStorage') public objectStorageQueue: ObjectStorageQueue,
		@Inject('queue:userWebhookDeliver') public userWebhookDeliverQueue: UserWebhookDeliverQueue,
		@Inject('queue:systemWebhookDeliver') public systemWebhookDeliverQueue: SystemWebhookDeliverQueue,
	) {}

	public dispose(): Promise<void> {
		return this.closing ??= this.closeQueues();
	}

	private async closeQueues(): Promise<void> {
		await allSettled();
		const results = await Promise.allSettled([
			this.systemQueue.close(),
			this.endedPollNotificationQueue.close(),
			this.postScheduledNoteQueue.close(),
			this.deliverQueue.close(),
			this.inboxQueue.close(),
			this.dbQueue.close(),
			this.relationshipQueue.close(),
			this.objectStorageQueue.close(),
			this.userWebhookDeliverQueue.close(),
			this.systemWebhookDeliverQueue.close(),
		]);

		if (this.sharedConnection.status === 'ready') {
			await this.sharedConnection.quit();
		} else {
			this.sharedConnection.disconnect();
		}

		const failure = results.find(result => result.status === 'rejected');
		if (failure) throw failure.reason;
	}

	async onApplicationShutdown(_signal: string): Promise<void> {
		await this.dispose();
	}
}
