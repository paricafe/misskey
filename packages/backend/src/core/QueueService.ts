/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { randomUUID } from 'node:crypto';
import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { MetricsTime, type JobType } from 'bullmq';
import type * as Bull from 'bullmq';
import type httpSignature from '@peertube/http-signature';
import type { IActivity } from '@/core/activitypub/type.js';
import type { MiDriveFile } from '@/models/DriveFile.js';
import type { MiAnnouncement } from '@/models/moderation-models.js';
import type { MiWebhook, WebhookEventTypes, MiSystemWebhook, SystemWebhookEventType } from '@/models/system-models.js';
import type { MiNote } from '@/models/Note.js';
import type { Config } from '@/config.js';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { ApRequestCreator } from '@/core/activitypub/ApRequestService.js';
import { type SystemWebhookPayload } from '@/core/SystemWebhookService.js';
import type { Packed } from '@/misc/json-schema.js';
import { type UserWebhookPayload } from './UserWebhookService.js';
import type {
	Antenna,
	DbJobData,
	DbJobMap,
	ArchiveAnnouncementJobData,
	DeliverJobData,
	RelationshipJobData,
	SystemWebhookDeliverJobData,
	ThinUser,
	UserWebhookDeliverJobData,
} from '../queue/types.js';
import type {
	DbQueue,
	DeliverQueue,
	EndedPollNotificationQueue,
	PostScheduledNoteQueue,
	InboxQueue,
	ObjectStorageQueue,
	RelationshipQueue,
	SystemQueue,
	SystemWebhookDeliverQueue,
	UserWebhookDeliverQueue,
} from './QueueModule.js';

export const QUEUE_TYPES = [
	'system', 'endedPollNotification', 'postScheduledNote', 'deliver', 'inbox',
	'db', 'relationship', 'objectStorage', 'userWebhookDeliver', 'systemWebhookDeliver',
] as const;

type QueueType = typeof QUEUE_TYPES[number];
type ToDbJobName = 'importFollowingToDb' | 'importBlockingToDb' | 'importTweetsToDb' | 'importIGToDb' | 'importFBToDb' | 'importMastoToDb' | 'importPleroToDb' | 'importKeyNotesToDb';

const WEEK_SEC = 3600 * 24 * 7;
const DEFAULT_REMOVE: Pick<Bull.JobsOptions, 'removeOnComplete' | 'removeOnFail'> = {
	removeOnComplete: { age: WEEK_SEC, count: 30 },
	removeOnFail: { age: WEEK_SEC, count: 100 },
};
const SYSTEM_REMOVE: Pick<Bull.JobsOptions, 'removeOnComplete' | 'removeOnFail'> = {
	removeOnComplete: { age: WEEK_SEC },
	removeOnFail: { age: WEEK_SEC },
};
const ALL_QUEUE_STATES = ['completed', 'wait', 'active', 'paused', 'prioritized', 'delayed', 'failed'] as const;

const REPEATABLE_SYSTEM_JOB_DEF: readonly [string, string][] = [
	['tickCharts', '55 * * * *'],
	['resyncCharts', '0 0 * * *'],
	['cleanCharts', '0 0 * * *'],
	['aggregateRetention', '0 0 * * *'],
	['clean', '0 0 * * *'],
	['checkExpiredMutings', '*/5 * * * *'],
	['recoverScheduledNotes', '* * * * *'],
	['bakeBufferedReactions', '0 0 * * *'],
	['checkModeratorsActivity', '30 * * * *'],
	['cleanRemoteNotes', '0 4 * * *'],
];

function parseRedisInfo(infoText: string): Record<string, string> {
	const result: Record<string, string> = {};
	for (const line of infoText.split('\n')) {
		if (line.length === 0 || line.startsWith('#')) continue;
		const [key, value] = line.trim().split(':');
		result[key] = value;
	}
	return result;
}

@Injectable()
export class QueueService implements OnModuleInit {
	constructor(
		@Inject(DI.config) private config: Config,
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
	) {
		for (const [name, pattern] of REPEATABLE_SYSTEM_JOB_DEF) {
			if (name === 'recoverScheduledNotes') continue;
			this.systemQueue.upsertJobScheduler(name, { pattern, immediately: false }, { name, opts: SYSTEM_REMOVE });
		}
		this.systemQueue.getJobSchedulers().then(schedulers => {
			for (const scheduler of schedulers) {
				if (!REPEATABLE_SYSTEM_JOB_DEF.some(([name]) => name === scheduler.key)) {
					this.systemQueue.removeJobScheduler(scheduler.key);
				}
			}
		});
	}

	public async onModuleInit(): Promise<void> {
		await this.systemQueue.upsertJobScheduler('recoverScheduledNotes', {
			pattern: '* * * * *',
			immediately: true,
		}, {
			name: 'recoverScheduledNotes',
			opts: { attempts: 5, backoff: { type: 'exponential', delay: 1000 }, ...SYSTEM_REMOVE },
		});
	}

	private deliverOpts(): Bull.JobsOptions {
		return { attempts: this.config.deliverJobMaxAttempts ?? 12, backoff: { type: 'custom' }, ...DEFAULT_REMOVE };
	}

	private webhookOpts(attempts?: number): Bull.JobsOptions {
		return { attempts: attempts ?? 4, backoff: { type: 'custom' }, ...DEFAULT_REMOVE };
	}

	@bindThis
	public deliver(user: ThinUser, content: IActivity | null, to: string | null, isSharedInbox: boolean) {
		if (content == null || to == null) return null;
		const contentBody = JSON.stringify(content);
		const actor: ThinUser = user.actorType ? { id: user.id, actorType: user.actorType } : { id: user.id };
		const data: DeliverJobData = { user: actor, content: contentBody, digest: ApRequestCreator.createDigest(contentBody), to, isSharedInbox };
		return this.deliverQueue.add(to.replace('https://', '').replace('/inbox', ''), data, this.deliverOpts());
	}

	@bindThis
	public async deliverMany(user: ThinUser, content: IActivity | null, inboxes: Map<string, boolean>) {
		if (content == null) return null;
		const contentBody = JSON.stringify(content);
		const digest = ApRequestCreator.createDigest(contentBody);
		const opts = this.deliverOpts();
		const actor: ThinUser = user.actorType ? { id: user.id, actorType: user.actorType } : { id: user.id };
		await this.deliverQueue.addBulk(Array.from(inboxes.entries(), ([to, isSharedInbox]) => ({
			name: to.replace('https://', '').replace('/inbox', ''),
			data: { user: actor, content: contentBody, digest, to, isSharedInbox } satisfies DeliverJobData,
			opts,
		})));
		return;
	}

	@bindThis
	public inbox(activity: IActivity, signature: httpSignature.IParsedSignature) {
		const label = (activity.id ?? '').replace('https://', '').replace('/activity', '');
		return this.inboxQueue.add(label, { activity, signature }, {
			attempts: this.config.inboxJobMaxAttempts ?? 8,
			backoff: { type: 'custom' },
			...DEFAULT_REMOVE,
		});
	}

	private announcementArchiveJobId(announcementId: MiAnnouncement['id'], autoArchiveAt: Date): string {
		return `archiveAnnouncement-${announcementId}-${autoArchiveAt.getTime()}`;
	}

	@bindThis
	public async scheduleAnnouncementArchive(announcementId: MiAnnouncement['id'], autoArchiveAt: Date): Promise<void> {
		const jobId = this.announcementArchiveJobId(announcementId, autoArchiveAt);
		const existingJob = await this.systemQueue.getJob(jobId);
		if (existingJob != null) {
			const state = await existingJob.getState();
			if (state !== 'completed' && state !== 'failed') return;
			await this.systemQueue.remove(jobId);
		}
		const data: ArchiveAnnouncementJobData = { announcementId, autoArchiveAt: autoArchiveAt.getTime() };
		await this.systemQueue.add('archiveAnnouncement', data, {
			jobId,
			delay: Math.max(0, autoArchiveAt.getTime() - Date.now()),
			...DEFAULT_REMOVE,
		});
	}

	@bindThis
	public async clearAnnouncementArchive(announcementId: MiAnnouncement['id'], autoArchiveAt: Date): Promise<void> {
		await this.systemQueue.remove(this.announcementArchiveJobId(announcementId, autoArchiveAt));
	}

	private addDb(name: keyof DbJobMap | 'exportClips', data: unknown, opts: Bull.JobsOptions = {}) {
		return this.dbQueue.add(name, data, { ...DEFAULT_REMOVE, ...opts });
	}

	@bindThis public createDeleteDriveFilesJob(user: ThinUser) { return this.addDb('deleteDriveFiles', { user: { id: user.id } }); }
	@bindThis public createExportCustomEmojisJob(user: ThinUser) { return this.addDb('exportCustomEmojis', { user: { id: user.id } }); }
	@bindThis public createExportAccountDataJob(user: ThinUser) { return this.dbQueue.add('exportAccountData', { user: { id: user.id } }, { removeOnComplete: true, removeOnFail: DEFAULT_REMOVE.removeOnFail }); }
	@bindThis public createExportNotesJob(user: ThinUser) { return this.addDb('exportNotes', { user: { id: user.id } }); }
	@bindThis public createExportClipsJob(user: ThinUser) { return this.addDb('exportClips', { user: { id: user.id } }); }
	@bindThis public createExportFavoritesJob(user: ThinUser) { return this.addDb('exportFavorites', { user: { id: user.id } }); }
	@bindThis public createExportFollowingJob(user: ThinUser, excludeMuting = false, excludeInactive = false) { return this.addDb('exportFollowing', { user: { id: user.id }, excludeMuting, excludeInactive }); }
	@bindThis public createExportMuteJob(user: ThinUser) { return this.addDb('exportMuting', { user: { id: user.id } }); }
	@bindThis public createExportBlockingJob(user: ThinUser) { return this.addDb('exportBlocking', { user: { id: user.id } }); }
	@bindThis public createExportUserListsJob(user: ThinUser) { return this.addDb('exportUserLists', { user: { id: user.id } }); }
	@bindThis public createExportAntennasJob(user: ThinUser) { return this.addDb('exportAntennas', { user: { id: user.id } }); }
	@bindThis public createImportFollowingJob(user: ThinUser, fileId: MiDriveFile['id'], withReplies?: boolean) { return this.addDb('importFollowing', { user: { id: user.id }, fileId, withReplies }); }
	@bindThis public createImportNotesJob(user: ThinUser, fileId: MiDriveFile['id'], type: string | null | undefined) { return this.addDb('importNotes', { user: { id: user.id }, fileId, type }); }
	@bindThis public createImportTweetsToDbJob(user: ThinUser, targets: string[], note: MiNote['id'] | null) { return this.dbQueue.addBulk(targets.map(target => this.generateToDbJobData('importTweetsToDb', { user: { id: user.id }, target, note }))); }
	@bindThis public createImportMastoToDbJob(user: ThinUser, targets: string[], note: MiNote['id'] | null) { return this.dbQueue.addBulk(targets.map(target => this.generateToDbJobData('importMastoToDb', { user: { id: user.id }, target, note }))); }
	@bindThis public createImportPleroToDbJob(user: ThinUser, targets: string[], note: MiNote['id'] | null) { return this.dbQueue.addBulk(targets.map(target => this.generateToDbJobData('importPleroToDb', { user: { id: user.id }, target, note }))); }
	@bindThis public createImportKeyNotesToDbJob(user: ThinUser, targets: string[], note: MiNote['id'] | null) { return this.dbQueue.addBulk(targets.map(target => this.generateToDbJobData('importKeyNotesToDb', { user: { id: user.id }, target, note }))); }
	@bindThis public createImportIGToDbJob(user: ThinUser, targets: string[]) { return this.dbQueue.addBulk(targets.map(target => this.generateToDbJobData('importIGToDb', { user: { id: user.id }, target }))); }
	@bindThis public createImportFBToDbJob(user: ThinUser, targets: string[]) { return this.dbQueue.addBulk(targets.map(target => this.generateToDbJobData('importFBToDb', { user: { id: user.id }, target }))); }
	@bindThis public createImportFollowingToDbJob(user: ThinUser, targets: string[], withReplies?: boolean) { return this.dbQueue.addBulk(targets.map(target => this.generateToDbJobData('importFollowingToDb', { user: { id: user.id }, target, withReplies }))); }
	@bindThis public createImportMutingJob(user: ThinUser, fileId: MiDriveFile['id']) { return this.addDb('importMuting', { user: { id: user.id }, fileId }); }
	@bindThis public createImportBlockingJob(user: ThinUser, fileId: MiDriveFile['id']) { return this.addDb('importBlocking', { user: { id: user.id }, fileId }); }
	@bindThis public createImportBlockingToDbJob(user: ThinUser, targets: string[]) { return this.dbQueue.addBulk(targets.map(target => this.generateToDbJobData('importBlockingToDb', { user: { id: user.id }, target }))); }

	@bindThis
	private generateToDbJobData<T extends ToDbJobName, D extends DbJobData<T>>(name: T, data: D): { name: string; data: D; opts: Bull.JobsOptions } {
		return { name, data, opts: DEFAULT_REMOVE };
	}

	@bindThis public createImportUserListsJob(user: ThinUser, fileId: MiDriveFile['id']) { return this.addDb('importUserLists', { user: { id: user.id }, fileId }); }
	@bindThis public createImportCustomEmojisJob(user: ThinUser, fileId: MiDriveFile['id']) { return this.addDb('importCustomEmojis', { user: { id: user.id }, fileId }); }
	@bindThis public createImportAntennasJob(user: ThinUser, antenna: Antenna) { return this.addDb('importAntennas', { user: { id: user.id }, antenna }); }

	@bindThis
	public createDeleteAccountJob(user: ThinUser, opts: { soft?: boolean } = {}) {
		return this.dbQueue.add('deleteAccount', { user: { id: user.id }, soft: opts.soft }, {
			deduplication: { id: `deleteAccount-${user.id}-${opts.soft ? 'soft' : 'hard'}` },
			...DEFAULT_REMOVE,
		});
	}

	@bindThis public createFollowJob(followings: { from: ThinUser; to: ThinUser; requestId?: string; silent?: boolean; withReplies?: boolean }[]) { return this.relationshipQueue.addBulk(followings.map(rel => this.generateRelationshipJobData('follow', rel))); }
	@bindThis public createUnfollowJob(followings: { from: ThinUser; to: ThinUser; requestId?: string }[]) { return this.relationshipQueue.addBulk(followings.map(rel => this.generateRelationshipJobData('unfollow', rel))); }
	@bindThis public createDelayedUnfollowJob(followings: { from: ThinUser; to: ThinUser; requestId?: string }[], delay: number) { return this.relationshipQueue.addBulk(followings.map(rel => this.generateRelationshipJobData('unfollow', rel, { delay }))); }
	@bindThis public createBlockJob(blockings: { from: ThinUser; to: ThinUser; silent?: boolean }[]) { return this.relationshipQueue.addBulk(blockings.map(rel => this.generateRelationshipJobData('block', rel))); }
	@bindThis public createUnblockJob(blockings: { from: ThinUser; to: ThinUser; silent?: boolean }[]) { return this.relationshipQueue.addBulk(blockings.map(rel => this.generateRelationshipJobData('unblock', rel))); }

	@bindThis
	private generateRelationshipJobData(name: 'follow' | 'unfollow' | 'block' | 'unblock', data: RelationshipJobData, opts: Bull.JobsOptions = {}): { name: string; data: RelationshipJobData; opts: Bull.JobsOptions } {
		return {
			name,
			data: { from: { id: data.from.id }, to: { id: data.to.id }, silent: data.silent, requestId: data.requestId, withReplies: data.withReplies },
			opts: { ...DEFAULT_REMOVE, ...opts },
		};
	}

	@bindThis public createDeleteObjectStorageFileJob(key: string) { return this.objectStorageQueue.add('deleteFile', { key }, DEFAULT_REMOVE); }
	@bindThis public createCleanRemoteFilesJob() { return this.objectStorageQueue.add('cleanRemoteFiles', {}, DEFAULT_REMOVE); }

	@bindThis
	public userWebhookDeliver<T extends WebhookEventTypes>(webhook: MiWebhook, type: T, content: UserWebhookPayload<T>, opts?: { attempts?: number }) {
		const data: UserWebhookDeliverJobData = {
			type, content, webhookId: webhook.id, userId: webhook.userId,
			to: webhook.url, secret: webhook.secret, createdAt: Date.now(), eventId: randomUUID(),
		};
		return this.userWebhookDeliverQueue.add(webhook.id, data, this.webhookOpts(opts?.attempts));
	}

	@bindThis
	public systemWebhookDeliver<T extends SystemWebhookEventType>(webhook: MiSystemWebhook, type: T, content: SystemWebhookPayload<T>, opts?: { attempts?: number }) {
		const data: SystemWebhookDeliverJobData = {
			type, content, webhookId: webhook.id,
			to: webhook.url, secret: webhook.secret, createdAt: Date.now(), eventId: randomUUID(),
		};
		return this.systemWebhookDeliverQueue.add(webhook.id, data, this.webhookOpts(opts?.attempts));
	}

	@bindThis
	private getQueue(type: QueueType): Bull.Queue {
		const queues: Record<QueueType, Bull.Queue> = {
			system: this.systemQueue,
			endedPollNotification: this.endedPollNotificationQueue,
			postScheduledNote: this.postScheduledNoteQueue,
			deliver: this.deliverQueue,
			inbox: this.inboxQueue,
			db: this.dbQueue,
			relationship: this.relationshipQueue,
			objectStorage: this.objectStorageQueue,
			userWebhookDeliver: this.userWebhookDeliverQueue,
			systemWebhookDeliver: this.systemWebhookDeliverQueue,
		};
		const queue = queues[type];
		if (!queue) throw new Error(`Unrecognized queue type: ${type}`);
		return queue;
	}

	@bindThis
	public async queueClear(queueType: QueueType, state: '*' | typeof ALL_QUEUE_STATES[number]) {
		const queue = this.getQueue(queueType);
		if (state === '*') {
			await Promise.all(ALL_QUEUE_STATES.map(s => queue.clean(0, 0, s)));
		} else {
			await queue.clean(0, 0, state);
		}
	}

	@bindThis public async queuePromoteJobs(queueType: QueueType) { await this.getQueue(queueType).promoteJobs(); }
	@bindThis public async queuePause(queueType: QueueType) { await this.getQueue(queueType).pause(); }
	@bindThis public async queueResume(queueType: QueueType) { await this.getQueue(queueType).resume(); }

	@bindThis
	public async queueRetryJob(queueType: QueueType, jobId: string) {
		const job = await this.getQueue(queueType).getJob(jobId);
		if (job != null) await (job.finishedOn != null ? job.retry() : job.promote());
	}

	@bindThis
	public async queueRemoveJob(queueType: QueueType, jobId: string) {
		const job = await this.getQueue(queueType).getJob(jobId);
		if (job != null) await job.remove();
	}

	@bindThis
	private redactJobData<T>(queueType: QueueType, data: T): T {
		if ((queueType === 'userWebhookDeliver' || queueType === 'systemWebhookDeliver') && typeof data === 'object' && data != null && 'secret' in data) {
			return { ...data, secret: '(redacted)' };
		}
		return data;
	}

	@bindThis
	private packJobData(queueType: QueueType, job: Bull.Job): Packed<'QueueJob'> {
		// eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
		const stacktrace = (job.stacktrace ? job.stacktrace.filter(Boolean) : []).reverse();
		return {
			id: job.id!, name: job.name, data: this.redactJobData(queueType, job.data),
			opts: job.opts, timestamp: job.timestamp, processedOn: job.processedOn,
			processedBy: job.processedBy, finishedOn: job.finishedOn, progress: job.progress,
			attempts: job.attemptsMade, delay: job.delay, failedReason: job.failedReason,
			stacktrace, returnValue: job.returnvalue,
			isFailed: !!job.failedReason || stacktrace.length > 0,
		};
	}

	@bindThis
	public async queueGetJob(queueType: QueueType, jobId: string) {
		const job = await this.getQueue(queueType).getJob(jobId);
		if (job == null) throw new Error(`Job not found: ${jobId}`);
		return this.packJobData(queueType, job);
	}

	@bindThis
	public async queueGetJobLogs(queueType: QueueType, jobId: string) {
		return (await this.getQueue(queueType).getJobLogs(jobId)).logs;
	}

	@bindThis
	public async queueGetJobs(queueType: QueueType, jobTypes: JobType[], search?: string) {
		const RETURN_LIMIT = 100;
		const queue = this.getQueue(queueType);
		if (search) {
			const terms = search.toLowerCase().split(' ');
			const jobs = (await queue.getJobs(jobTypes, 0, 1000)).map(job => this.packJobData(queueType, job));
			return jobs.filter(job => {
				const s = JSON.stringify(job).toLowerCase();
				return terms.every(term => s.includes(term));
			}).slice(0, RETURN_LIMIT);
		}
		return (await queue.getJobs(jobTypes, 0, RETURN_LIMIT)).map(job => this.packJobData(queueType, job));
	}

	private async fetchQueueStats(queue: Bull.Queue, name: QueueType) {
		const [counts, isPaused, completed, failed] = await Promise.all([
			queue.getJobCounts(),
			queue.isPaused(),
			queue.getMetrics('completed', 0, MetricsTime.ONE_WEEK),
			queue.getMetrics('failed', 0, MetricsTime.ONE_WEEK),
		]);
		return { name, counts, isPaused, metrics: { completed, failed } };
	}

	@bindThis
	public async queueGetQueues() {
		return await Promise.all(QUEUE_TYPES.map(type => this.fetchQueueStats(this.getQueue(type), type)));
	}

	@bindThis
	public async queueGetQueue(queueType: QueueType) {
		const queue = this.getQueue(queueType);
		const [stats, infoText] = await Promise.all([
			this.fetchQueueStats(queue, queueType),
			Promise.resolve(queue.getBackend().client).then(c => c.info()),
		]);
		const db = parseRedisInfo(infoText);
		return {
			...stats,
			qualifiedName: queue.qualifiedName,
			db: {
				version: db.redis_version,
				mode: db.redis_mode as 'cluster' | 'standalone' | 'sentinel',
				runId: db.run_id,
				processId: db.process_id,
				port: parseInt(db.tcp_port),
				os: db.os,
				uptime: parseInt(db.uptime_in_seconds),
				memory: {
					total: parseInt(db.total_system_memory) || parseInt(db.maxmemory),
					used: parseInt(db.used_memory),
					fragmentationRatio: parseInt(db.mem_fragmentation_ratio),
					peak: parseInt(db.used_memory_peak),
				},
				clients: {
					connected: parseInt(db.connected_clients),
					blocked: parseInt(db.blocked_clients),
				},
			},
		};
	}
}
