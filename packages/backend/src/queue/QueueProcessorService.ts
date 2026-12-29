/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, OnApplicationShutdown, Optional } from '@nestjs/common';
import * as Bull from 'bullmq';
import type { Config } from '@/config.js';
import { RuntimeDiagnosticsService } from '@/core/telemetry/RuntimeDiagnosticsService.js';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { TelemetryService } from '@/core/telemetry/TelemetryService.js';
import { runQueueJob } from './queue-job-runner.js';
import { QueueLoggerService } from './QueueLoggerService.js';
import { QUEUE, baseWorkerOptions } from './const.js';
import type { ArchiveAnnouncementJobData } from './types.js';

type QueueName = (typeof QUEUE)[keyof typeof QUEUE];
import { CheckModeratorsActivityProcessorService } from './processors/CheckModeratorsActivityProcessorService.js';
import { CleanRemoteNotesProcessorService } from './processors/CleanRemoteNotesProcessorService.js';
import { DeleteAccountProcessorService } from './processors/DeleteAccountProcessorService.js';
import { DeliverProcessorService } from './processors/DeliverProcessorService.js';
import { ExportAccountDataProcessorService } from './processors/ExportAccountDataProcessorService.js';
import { ImportNotesProcessorService } from './processors/ImportNotesProcessorService.js';
import { InboxProcessorService } from './processors/InboxProcessorService.js';
import { PostScheduledNoteProcessorService } from './processors/PostScheduledNoteProcessorService.js';
import { RelationshipProcessorService } from './processors/RelationshipProcessorService.js';
import {
	ExportAntennasProcessorService,
	ExportBlockingProcessorService,
	ExportClipsProcessorService,
	ExportCustomEmojisProcessorService,
	ExportFavoritesProcessorService,
	ExportFollowingProcessorService,
	ExportMutingProcessorService,
	ExportNotesProcessorService,
	ExportUserListsProcessorService,
} from './processors/export-processors.js';
import {
	ImportAntennasProcessorService,
	ImportBlockingProcessorService,
	ImportCustomEmojisProcessorService,
	ImportFollowingProcessorService,
	ImportMutingProcessorService,
	ImportUserListsProcessorService,
} from './processors/import-processors.js';
import {
	AggregateRetentionProcessorService,
	ArchiveAnnouncementProcessorService,
	BakeBufferedReactionsProcessorService,
	CheckExpiredMutingsProcessorService,
	CleanChartsProcessorService,
	CleanProcessorService,
	CleanRemoteFilesProcessorService,
	DeleteDriveFilesProcessorService,
	DeleteFileProcessorService,
	EndedPollNotificationProcessorService,
	ResyncChartsProcessorService,
	TickChartsProcessorService,
} from './processors/maintenance-processors.js';
import {
	SystemWebhookDeliverProcessorService,
	UserWebhookDeliverProcessorService,
} from './processors/webhook-processors.js';

function httpRelatedBackoff(attemptsMade: number) {
	const baseDelay = 60 * 1000;
	const maxBackoff = 8 * 60 * 60 * 1000;
	let backoff = Math.min((Math.pow(2, attemptsMade) - 1) * baseDelay, maxBackoff);
	backoff += Math.round(backoff * Math.random() * 0.2);
	return backoff;
}

function getJobInfo(job: Bull.Job | undefined, increment = false): string {
	if (job == null) return '-';
	const age = Date.now() - job.timestamp;
	const formated = age > 60000 ? `${Math.floor(age / 1000 / 60)}m`
		: age > 10000 ? `${Math.floor(age / 1000)}s`
		: `${age}ms`;
	const currentAttempts = job.attemptsMade + (increment ? 1 : 0);
	const maxAttempts = job.opts ? job.opts.attempts : 0;
	return `id=${job.id} attempts=${currentAttempts}/${maxAttempts} age=${formated}`;
}

function isUnrecoverableQueueError(err: Error): boolean {
	return err instanceof Bull.UnrecoverableError || err.name === 'UnrecoverableError';
}

function renderError(e?: Error) {
	if (!e) return '?';
	if (isUnrecoverableQueueError(e) || e.name === 'AbortError') return `${e.name}: ${e.message}`;
	return { stack: e.stack, message: e.message, name: e.name };
}

function renderJob(job?: Bull.Job) {
	if (!job) return '?';
	return {
		name: job.name || undefined,
		info: getJobInfo(job),
		failedReason: job.failedReason || undefined,
		data: job.data,
	};
}

const intentionalSkip = /^(?:skip\b|Blocked request\b|Old keyId\b)/i;

function federationOutcome(queue: QueueName, result: string) {
	if (result === (queue === QUEUE.DELIVER ? 'Success' : 'ok')) return 'completed';
	if (intentionalSkip.test(result) || result.startsWith('Ignored announce target ')
		|| result === 'blocked notes with prohibited words'
		|| result === 'actor has been suspended'
		|| result === 'note contains too many mentions') return 'skipped';
	return 'rejected';
}

@Injectable()
export class QueueProcessorService implements OnApplicationShutdown {
	private workers: Bull.Worker[];

	constructor(
		@Inject(DI.config)
		private config: Config,
		private queueLoggerService: QueueLoggerService,
		private telemetryService: TelemetryService,
		private userWebhookDeliverProcessorService: UserWebhookDeliverProcessorService,
		private systemWebhookDeliverProcessorService: SystemWebhookDeliverProcessorService,
		private endedPollNotificationProcessorService: EndedPollNotificationProcessorService,
		private postScheduledNoteProcessorService: PostScheduledNoteProcessorService,
		private deliverProcessorService: DeliverProcessorService,
		private inboxProcessorService: InboxProcessorService,
		private deleteDriveFilesProcessorService: DeleteDriveFilesProcessorService,
		private exportAccountDataProcessorService: ExportAccountDataProcessorService,
		private exportCustomEmojisProcessorService: ExportCustomEmojisProcessorService,
		private exportNotesProcessorService: ExportNotesProcessorService,
		private exportClipsProcessorService: ExportClipsProcessorService,
		private exportFavoritesProcessorService: ExportFavoritesProcessorService,
		private exportFollowingProcessorService: ExportFollowingProcessorService,
		private exportMutingProcessorService: ExportMutingProcessorService,
		private exportBlockingProcessorService: ExportBlockingProcessorService,
		private exportUserListsProcessorService: ExportUserListsProcessorService,
		private exportAntennasProcessorService: ExportAntennasProcessorService,
		private importFollowingProcessorService: ImportFollowingProcessorService,
		private importNotesProcessorService: ImportNotesProcessorService,
		private importMutingProcessorService: ImportMutingProcessorService,
		private importBlockingProcessorService: ImportBlockingProcessorService,
		private importUserListsProcessorService: ImportUserListsProcessorService,
		private importCustomEmojisProcessorService: ImportCustomEmojisProcessorService,
		private importAntennasProcessorService: ImportAntennasProcessorService,
		private deleteAccountProcessorService: DeleteAccountProcessorService,
		private deleteFileProcessorService: DeleteFileProcessorService,
		private cleanRemoteFilesProcessorService: CleanRemoteFilesProcessorService,
		private relationshipProcessorService: RelationshipProcessorService,
		private tickChartsProcessorService: TickChartsProcessorService,
		private resyncChartsProcessorService: ResyncChartsProcessorService,
		private cleanChartsProcessorService: CleanChartsProcessorService,
		private aggregateRetentionProcessorService: AggregateRetentionProcessorService,
		private checkExpiredMutingsProcessorService: CheckExpiredMutingsProcessorService,
		private archiveAnnouncementProcessorService: ArchiveAnnouncementProcessorService,
		private bakeBufferedReactionsProcessorService: BakeBufferedReactionsProcessorService,
		private checkModeratorsActivityProcessorService: CheckModeratorsActivityProcessorService,
		private cleanProcessorService: CleanProcessorService,
		private cleanRemoteNotesProcessorService: CleanRemoteNotesProcessorService,
		@Optional() private runtimeDiagnostics?: RuntimeDiagnosticsService,
	) {
		const dispatch = (
			queueLabel: string,
			handlers: Record<string, (job: Bull.Job) => Promise<unknown>>,
		) => (job: Bull.Job) => {
			const fn = handlers[job.name];
			if (!fn) throw new Error(`unrecognized job type ${job.name} for ${queueLabel}`);
			return fn(job);
		};

		const createDispatchWorker = (
			queueName: QueueName,
			subLogger: string,
			telemetryLabel: string,
			handlers: Record<string, (job: Bull.Job) => Promise<unknown>>,
			extraOpts: Partial<Bull.WorkerOptions> = {},
		) => this.createWorker(queueName, subLogger, telemetryLabel, {
			processor: dispatch(subLogger, handlers),
			includeJobNameInTelemetry: true,
			extraOpts,
		});

		const createHttpWorker = (
			queueName: QueueName,
			subLogger: string,
			telemetryLabel: string,
			processor: (job: Bull.Job) => Promise<unknown>,
			concurrency: number,
			limiterMax: number,
			redactTelemetry = false,
		) => this.createWorker(queueName, subLogger, telemetryLabel, {
			processor,
			httpStyleLog: true,
			redactTelemetry,
			extraOpts: {
				concurrency,
				limiter: { max: limiterMax, duration: 1000 },
				settings: { backoffStrategy: httpRelatedBackoff },
			},
		});

		this.workers = [
			createDispatchWorker(QUEUE.SYSTEM, 'system', 'System', {
				tickCharts: () => this.tickChartsProcessorService.process(),
				resyncCharts: () => this.resyncChartsProcessorService.process(),
				cleanCharts: () => this.cleanChartsProcessorService.process(),
				aggregateRetention: () => this.aggregateRetentionProcessorService.process(),
				checkExpiredMutings: () => this.checkExpiredMutingsProcessorService.process(),
				recoverScheduledNotes: () => this.postScheduledNoteProcessorService.recover(),
				archiveAnnouncement: (job) => this.archiveAnnouncementProcessorService.process(job as Bull.Job<ArchiveAnnouncementJobData>),
				bakeBufferedReactions: () => this.bakeBufferedReactionsProcessorService.process(),
				checkModeratorsActivity: () => this.checkModeratorsActivityProcessorService.process(),
				clean: () => this.cleanProcessorService.process(),
				cleanRemoteNotes: (job) => this.cleanRemoteNotesProcessorService.process(job),
			}),
			createDispatchWorker(QUEUE.DB, 'db', 'DB', {
				deleteDriveFiles: (job) => this.deleteDriveFilesProcessorService.process(job),
				exportCustomEmojis: (job) => this.exportCustomEmojisProcessorService.process(job),
				exportNotes: (job) => this.exportNotesProcessorService.process(job),
				exportClips: (job) => this.exportClipsProcessorService.process(job),
				exportFavorites: (job) => this.exportFavoritesProcessorService.process(job),
				exportFollowing: (job) => this.exportFollowingProcessorService.process(job),
				exportMuting: (job) => this.exportMutingProcessorService.process(job),
				exportBlocking: (job) => this.exportBlockingProcessorService.process(job),
				exportUserLists: (job) => this.exportUserListsProcessorService.process(job),
				exportAntennas: (job) => this.exportAntennasProcessorService.process(job),
				exportAccountData: (job) => this.exportAccountDataProcessorService.process(job),
				importFollowing: (job) => this.importFollowingProcessorService.process(job),
				importFollowingToDb: (job) => this.importFollowingProcessorService.processDb(job),
				importMuting: (job) => this.importMutingProcessorService.process(job),
				importBlocking: (job) => this.importBlockingProcessorService.process(job),
				importBlockingToDb: (job) => this.importBlockingProcessorService.processDb(job),
				importUserLists: (job) => this.importUserListsProcessorService.process(job),
				importCustomEmojis: (job) => this.importCustomEmojisProcessorService.process(job),
				importAntennas: (job) => this.importAntennasProcessorService.process(job),
				importNotes: (job) => this.importNotesProcessorService.process(job),
				importTweetsToDb: (job) => this.importNotesProcessorService.processTwitterDb(job),
				importIGToDb: (job) => this.importNotesProcessorService.processIGDb(job),
				importFBToDb: (job) => this.importNotesProcessorService.processFBDb(job),
				importMastoToDb: (job) => this.importNotesProcessorService.processMastoToDb(job),
				importPleroToDb: (job) => this.importNotesProcessorService.processPleroToDb(job),
				importKeyNotesToDb: (job) => this.importNotesProcessorService.processKeyNotesToDb(job),
				deleteAccount: (job) => this.deleteAccountProcessorService.process(job),
			}),
			createHttpWorker(
				QUEUE.DELIVER, 'deliver', 'Deliver',
				(job) => this.deliverProcessorService.process(job),
				this.config.deliverJobConcurrency ?? 128,
				this.config.deliverJobPerSec ?? 128,
			),
			createHttpWorker(
				QUEUE.INBOX, 'inbox', 'Inbox',
				(job) => this.inboxProcessorService.process(job),
				this.config.inboxJobConcurrency ?? 16,
				this.config.inboxJobPerSec ?? 32,
			),
			createHttpWorker(
				QUEUE.USER_WEBHOOK_DELIVER, 'user-webhook', 'UserWebhookDeliver',
				(job) => this.userWebhookDeliverProcessorService.process(job),
				64, 64, true,
			),
			createHttpWorker(
				QUEUE.SYSTEM_WEBHOOK_DELIVER, 'system-webhook', 'SystemWebhookDeliver',
				(job) => this.systemWebhookDeliverProcessorService.process(job),
				16, 16, true,
			),
			createDispatchWorker(QUEUE.RELATIONSHIP, 'relationship', 'Relationship', {
				follow: (job) => this.relationshipProcessorService.processFollow(job),
				unfollow: (job) => this.relationshipProcessorService.processUnfollow(job),
				block: (job) => this.relationshipProcessorService.processBlock(job),
				unblock: (job) => this.relationshipProcessorService.processUnblock(job),
			}, {
				concurrency: this.config.relationshipJobConcurrency ?? 16,
				limiter: { max: this.config.relationshipJobPerSec ?? 64, duration: 1000 },
			}),
			createDispatchWorker(QUEUE.OBJECT_STORAGE, 'objectStorage', 'ObjectStorage', {
				deleteFile: (job) => this.deleteFileProcessorService.process(job),
				cleanRemoteFiles: (job) => this.cleanRemoteFilesProcessorService.process(job),
			}, { concurrency: 16 }),
			this.createWorker(QUEUE.ENDED_POLL_NOTIFICATION, 'ended-poll-notification', 'EndedPollNotification', {
				processor: (job) => this.endedPollNotificationProcessorService.process(job),
				attachEvents: false,
			}),
			this.createWorker(QUEUE.POST_SCHEDULED_NOTE, 'post-scheduled-note', 'PostScheduledNote', {
				processor: (job) => this.postScheduledNoteProcessorService.process(job),
				attachEvents: false,
			}),
		];
	}

	private createWorker(
		queueName: QueueName,
		subLogger: string,
		telemetryLabel: string,
		opts: {
			processor: (job: Bull.Job) => Promise<unknown>;
			includeJobNameInTelemetry?: boolean;
			httpStyleLog?: boolean;
			redactTelemetry?: boolean;
			attachEvents?: boolean;
			extraOpts?: Partial<Bull.WorkerOptions>;
		},
	): Bull.Worker {
		const logger = this.queueLoggerService.logger.createSubLogger(subLogger);
		const isFederation = queueName === QUEUE.DELIVER || queueName === QUEUE.INBOX;
		const metrics = isFederation ? this.runtimeDiagnostics : undefined;
		const worker = new Bull.Worker(queueName, (job) => {
			const started = metrics ? performance.now() : 0;
			if (metrics && job.attemptsMade === 0 && !job.opts.delay) {
				metrics.recordTiming(`queue.${queueName}.wait_ms`, Date.now() - job.timestamp);
			}
			const prefix = opts.includeJobNameInTelemetry ? `Queue: ${telemetryLabel}: ${job.name}` : `Queue: ${telemetryLabel}`;
			const result = runQueueJob(
				this.telemetryService,
				prefix,
				() => opts.processor(job),
				err => {
					if (isUnrecoverableQueueError(err) && (err.message.startsWith('skip:') || intentionalSkip.test(err.message))) {
						metrics?.count(`queue.${queueName}.skipped`);
						const skipMessage = opts.httpStyleLog
							? `skipped(${err.message}) ${getJobInfo(job)} to=${job.data.to}`
							: `skipped(${err.message}) id=${job.id}`;
						if (typeof logger.debug === 'function') {
							logger.debug(skipMessage);
						} else if (typeof logger.info === 'function') {
							logger.info(skipMessage);
						} else if (typeof logger.warn === 'function') {
							logger.warn(skipMessage);
						}
						return;
					}
					const maxAttempts = typeof job.opts?.attempts === 'number' && job.opts.attempts > 0 ? job.opts.attempts : 1;
					const hasRetriesRemaining = !isUnrecoverableQueueError(err)
						&& maxAttempts > 1
						&& (typeof job.attemptsMade === 'number' ? job.attemptsMade + 1 < maxAttempts : false);
					metrics?.count(`queue.${queueName}.${hasRetriesRemaining ? 'retry' : 'failed'}`);
					if (hasRetriesRemaining) {
						const warnFn = logger.warn ?? logger.error;
						if (opts.httpStyleLog) {
							warnFn.call(logger, `retrying(${err.name}: ${err.message}) ${getJobInfo(job)} to=${job.data.to}`);
						} else {
							warnFn.call(logger, `retrying(${err.name}: ${err.message}) id=${job.id}`, { job: renderJob(job) });
						}
						return;
					}
					if (opts.httpStyleLog) {
						logger.error(`failed(${err.name}: ${err.message}) ${getJobInfo(job)} to=${job.data.to}`, { e: renderError(err) });
					} else {
						logger.error(`failed(${err.name}: ${err.message}) id=${job.id}`, { job: renderJob(job), e: renderError(err) });
					}
					this.telemetryService.captureMessage(`${prefix}: ${err.name}: ${err.message}`, {
						level: 'error',
						extra: opts.redactTelemetry ? { jobId: job.id, attemptsMade: job.attemptsMade } : { job, err },
					});
				},
			);
			if (!metrics) return result;
			return result.finally(() => metrics.recordTiming(`queue.${queueName}.run_ms`, performance.now() - started));
		}, {
			...baseWorkerOptions(this.config, queueName),
			autorun: false,
			...opts.extraOpts,
		});

		if (opts.attachEvents !== false) {
			worker
				.on('active', (job) => logger.debug(() => opts.httpStyleLog ? `active ${getJobInfo(job, true)} to=${job.data.to}` : `active id=${job.id}`))
				.on('completed', (job, result) => {
					const outcome = isFederation ? federationOutcome(queueName, result) : 'completed';
					metrics?.count(`queue.${queueName}.${outcome}`);
					logger.debug(() => opts.httpStyleLog ? `${outcome}(${result}) ${getJobInfo(job, true)} to=${job.data.to}` : `completed(${result}) id=${job.id}`);
				})
				.on('error', (err: Error) => logger.error(`error ${err.name}: ${err.message}`, { e: renderError(err) }))
				.on('stalled', (jobId) => {
					metrics?.count(`queue.${queueName}.stalled`);
					logger.warn(`stalled id=${jobId}`);
				});
		}

		return worker;
	}

	@bindThis
	public async start(): Promise<void> {
		await Promise.all(this.workers.map(w => w.run()));
	}

	@bindThis
	public async stop(): Promise<void> {
		await Promise.all(this.workers.map(w => w.close()));
	}

	@bindThis
	public async onApplicationShutdown(_signal?: string | undefined): Promise<void> {
		await this.stop();
	}
}
