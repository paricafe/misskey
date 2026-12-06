/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Module, OnApplicationShutdown } from '@nestjs/common';
import * as Bull from 'bullmq';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import { baseQueueOptions, QUEUE } from '@/queue/const.js';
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

const QUEUE_DEFS: ReadonlyArray<readonly [string, string]> = [
	['queue:system', QUEUE.SYSTEM],
	['queue:endedPollNotification', QUEUE.ENDED_POLL_NOTIFICATION],
	['queue:postScheduledNote', QUEUE.POST_SCHEDULED_NOTE],
	['queue:deliver', QUEUE.DELIVER],
	['queue:inbox', QUEUE.INBOX],
	['queue:db', QUEUE.DB],
	['queue:relationship', QUEUE.RELATIONSHIP],
	['queue:objectStorage', QUEUE.OBJECT_STORAGE],
	['queue:userWebhookDeliver', QUEUE.USER_WEBHOOK_DELIVER],
	['queue:systemWebhookDeliver', QUEUE.SYSTEM_WEBHOOK_DELIVER],
];

const queueProviders: Provider[] = QUEUE_DEFS.map(([provide, name]) => ({
	provide,
	useFactory: (config: Config) => new Bull.Queue(name, baseQueueOptions(config, name)),
	inject: [DI.config],
}));

@Module({
	imports: [],
	providers: queueProviders,
	exports: queueProviders,
})
export class QueueModule implements OnApplicationShutdown {
	constructor(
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

	public async dispose(): Promise<void> {
		await allSettled();
		await Promise.all([
			this.systemQueue, this.endedPollNotificationQueue, this.postScheduledNoteQueue,
			this.deliverQueue, this.inboxQueue, this.dbQueue, this.relationshipQueue,
			this.objectStorageQueue, this.userWebhookDeliverQueue, this.systemWebhookDeliverQueue,
		].map(q => q.close()));
	}

	async onApplicationShutdown(_signal: string): Promise<void> {
		await this.dispose();
	}
}
