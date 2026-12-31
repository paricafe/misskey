/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, Optional } from '@nestjs/common';
import type * as Bull from 'bullmq';
import { type FindOptionsWhere, In, IsNull, LessThan, MoreThan, Not } from 'typeorm';
import type { Config } from '@/config.js';
import type Logger from '@/logger.js';
import type {
	AntennasRepository, DriveFilesRepository, MiDriveFile, MiMeta, MutingsRepository,
	NotesRepository, PollsRepository, PollVotesRepository, RetentionAggregationsRepository, RoleAssignmentsRepository, UserIpsRepository, UsersRepository,
} from '@/models/_.js';
import { AnnouncementService } from '@/core/AnnouncementService.js';
import { CacheService } from '@/core/CacheService.js';
import { ChannelMutingService } from '@/core/ChannelMutingService.js';
import { DriveService } from '@/core/DriveService.js';
import { IdService } from '@/core/IdService.js';
import { NotificationService } from '@/core/NotificationService.js';
import { ReactionsBufferingService } from '@/core/ReactionsBufferingService.js';
import { ReversiService } from '@/core/ReversiService.js';
import { UserMutingService } from '@/core/UserMutingService.js';
import { ChartManagementService } from '@/core/chart/ChartManagementService.js';
import { ChartResyncStageError, DriveChart, NotesChart, UsersChart, type ChartResyncTimings } from '@/core/chart/charts.js';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { deepClone } from '@/misc/clone.js';
import { isDuplicateKeyValueError } from '@/misc/is-duplicate-key-value-error.js';
import { QueueLoggerService } from '../QueueLoggerService.js';
import type { ArchiveAnnouncementJobData, DbJobDataWithUser, EndedPollNotificationJobData, ObjectStorageFileJobData } from '../types.js';

@Injectable()
export class AggregateRetentionProcessorService {
	private logger: Logger;

	constructor(
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.retentionAggregationsRepository) private retentionAggregationsRepository: RetentionAggregationsRepository,
		private idService: IdService,
		queueLoggerService: QueueLoggerService,
	) {
		this.logger = queueLoggerService.logger.createSubLogger('aggregate-retention');
	}

	@bindThis
	public async process(): Promise<void> {
		this.logger.info('Aggregating retention...');
		const now = new Date();
		const dateKey = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
		const dayMs = 1000 * 60 * 60 * 24;

		const pastRecords = await this.retentionAggregationsRepository.findBy({ createdAt: MoreThan(new Date(Date.now() - dayMs * 31)) });
		const targetUserIds = (await this.usersRepository.find({ select: { id: true }, where: { host: IsNull(), id: MoreThan(this.idService.gen(Date.now() - dayMs)) } })).map(u => u.id);

		try {
			await this.retentionAggregationsRepository.insert({ id: this.idService.gen(), createdAt: now, updatedAt: now, dateKey, userIds: targetUserIds, usersCount: targetUserIds.length });
		} catch (err) {
			if (isDuplicateKeyValueError(err)) { this.logger.succ('Skip because it has already been processed by another worker.'); return; }
			throw err;
		}

		const activeIds = new Set((await this.usersRepository.find({ select: { id: true }, where: { host: IsNull(), lastActiveDate: MoreThan(new Date(Date.now() - dayMs)) } })).map(u => u.id));
		for (const record of pastRecords) {
			const data = deepClone(record.data);
			data[dateKey] = record.userIds.filter(id => activeIds.has(id)).length;
			void this.retentionAggregationsRepository.update(record.id, { updatedAt: now, data });
		}
		this.logger.succ('Retention aggregated.');
	}
}

@Injectable()
export class ArchiveAnnouncementProcessorService {
	private logger: Logger;
	constructor(private announcementService: AnnouncementService, queueLoggerService: QueueLoggerService) { this.logger = queueLoggerService.logger.createSubLogger('archive-announcement'); }

	@bindThis
	public async process(job: Bull.Job<ArchiveAnnouncementJobData>): Promise<void> {
		if (await this.announcementService.archiveAnnouncement(job.data.announcementId, new Date(job.data.autoArchiveAt))) this.logger.succ(`Archived announcement ${job.data.announcementId}.`);
		else this.logger.debug(`Announcement ${job.data.announcementId} no longer matches the scheduled archive job.`);
	}
}

@Injectable()
export class BakeBufferedReactionsProcessorService {
	private logger: Logger;
	constructor(@Inject(DI.meta) private meta: MiMeta, private reactionsBufferingService: ReactionsBufferingService, queueLoggerService: QueueLoggerService) {
		this.logger = queueLoggerService.logger.createSubLogger('bake-buffered-reactions');
	}

	@bindThis
	public async process(): Promise<void> {
		this.logger.info(this.meta.enableReactionsBuffering ? 'Baking buffered reactions...' : 'Draining remaining buffered reactions after buffering was disabled...');
		await this.reactionsBufferingService.bake();
		this.logger.succ('All buffered reactions baked.');
	}
}

@Injectable()
export class CheckExpiredMutingsProcessorService {
	private logger: Logger;
	constructor(
		@Inject(DI.mutingsRepository) private mutingsRepository: MutingsRepository,
		private userMutingService: UserMutingService,
		private channelMutingService: ChannelMutingService,
		queueLoggerService: QueueLoggerService,
	) { this.logger = queueLoggerService.logger.createSubLogger('check-expired-mutings'); }

	@bindThis
	public async process(): Promise<void> {
		this.logger.info('Checking expired mutings...');
		const expired = await this.mutingsRepository.createQueryBuilder('muting').where('muting.expiresAt IS NOT NULL').andWhere('muting.expiresAt < :now', { now: new Date() }).innerJoinAndSelect('muting.mutee', 'mutee').getMany();
		if (expired.length > 0) await this.userMutingService.unmute(expired);
		await this.channelMutingService.eraseExpiredMutings();
		this.logger.succ('All expired mutings checked.');
	}
}

@Injectable()
export class CleanChartsProcessorService {
	private logger: Logger;
	constructor(private chartManagementService: ChartManagementService, queueLoggerService: QueueLoggerService) { this.logger = queueLoggerService.logger.createSubLogger('clean-charts'); }

	@bindThis
	public async process(): Promise<void> {
		this.logger.info('Clean charts...');
		for (const chart of this.chartManagementService.charts) await chart.clean();
		this.logger.succ('All charts successfully cleaned.');
	}
}

@Injectable()
export class TickChartsProcessorService {
	private logger: Logger;
	constructor(private chartManagementService: ChartManagementService, queueLoggerService: QueueLoggerService) { this.logger = queueLoggerService.logger.createSubLogger('tick-charts'); }

	@bindThis
	public async process(): Promise<void> {
		this.logger.info('Tick charts...');
		for (const chart of this.chartManagementService.charts) await chart.tick(false);
		this.logger.succ('All charts successfully ticked.');
	}
}

@Injectable()
export class ResyncChartsProcessorService {
	private logger: Logger;
	constructor(private notesChart: NotesChart, private usersChart: UsersChart, private driveChart: DriveChart, queueLoggerService: QueueLoggerService) {
		this.logger = queueLoggerService.logger.createSubLogger('resync-charts');
	}

	@bindThis
	public async process(): Promise<void> {
		this.logger.info('Resync charts...');
		const jobStart = performance.now();
		const summaries: ChartResyncTimings[] = [];
		const targets = [
			['drive', this.driveChart],
			['notes', this.notesChart],
			['users', this.usersChart],
		] as const;

		for (const [label, chart] of targets) {
			const chartStart = performance.now();
			try {
				const raw = await chart.resync();
				const fallbackMs = Math.max(0, Math.round(performance.now() - chartStart));
				const timings: ChartResyncTimings = raw ?? {
					chart: label,
					aggregateMs: fallbackMs,
					writeMs: 0,
					totalMs: fallbackMs,
					updatedColumns: 0,
				};
				summaries.push(timings);
				this.logger.info(
					`Resynced ${timings.chart} chart: aggregate=${timings.aggregateMs}ms write=${timings.writeMs}ms total=${timings.totalMs}ms (columns=${timings.updatedColumns})`,
					timings,
				);
			} catch (err) {
				const fallbackElapsed = Math.max(0, Math.round(performance.now() - chartStart));
				const jobElapsedMs = Math.max(0, Math.round(performance.now() - jobStart));
				const stage = err instanceof ChartResyncStageError ? err.stage : 'aggregate';
				const chartName = err instanceof ChartResyncStageError ? err.chart : label;
				const elapsedMs = err instanceof ChartResyncStageError ? err.elapsedMs : fallbackElapsed;
				const aggregateMs = err instanceof ChartResyncStageError ? err.aggregateMs : fallbackElapsed;
				const writeMs = err instanceof ChartResyncStageError ? err.writeMs : 0;
				this.logger.error({
					message: `Failed to resync ${chartName} chart during ${stage} after ${elapsedMs}ms (aggregate=${aggregateMs}ms, write=${writeMs}ms, jobElapsed=${jobElapsedMs}ms)`,
					attributes: { chart: chartName, stage, elapsedMs, aggregateMs, writeMs, jobElapsedMs },
					error: err,
				});
				throw err;
			}
		}

		const totalMs = Math.max(0, Math.round(performance.now() - jobStart));
		this.logger.succ(`All charts successfully resynced in ${totalMs}ms.`, { totalMs, charts: summaries });
	}
}

@Injectable()
export class CleanProcessorService {
	private logger: Logger;
	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.userIpsRepository) private userIpsRepository: UserIpsRepository,
		@Inject(DI.antennasRepository) private antennasRepository: AntennasRepository,
		@Inject(DI.roleAssignmentsRepository) private roleAssignmentsRepository: RoleAssignmentsRepository,
		queueLoggerService: QueueLoggerService,
		private reversiService: ReversiService,
	) { this.logger = queueLoggerService.logger.createSubLogger('clean'); }

	@bindThis
	public async process(): Promise<void> {
		this.logger.info('Cleaning...');
		void this.userIpsRepository.delete({ createdAt: LessThan(new Date(Date.now() - 1000 * 60 * 60 * 24 * 90)) });
		if (this.config.deactivateAntennaThreshold > 0) void this.antennasRepository.update({ lastUsedAt: LessThan(new Date(Date.now() - this.config.deactivateAntennaThreshold)) }, { isActive: false });
		const expiredRoles = await this.roleAssignmentsRepository.createQueryBuilder('assign').where('assign.expiresAt IS NOT NULL').andWhere('assign.expiresAt < :now', { now: new Date() }).getMany();
		if (expiredRoles.length > 0) await this.roleAssignmentsRepository.delete({ id: In(expiredRoles.map(x => x.id)) });
		void this.reversiService.cleanOutdatedGames();
		this.logger.succ('Cleaned.');
	}
}

async function paginateDriveDelete(
	repo: DriveFilesRepository,
	where: FindOptionsWhere<MiDriveFile>,
	take: number,
	job: Bull.Job<Record<string, unknown>>,
	onBatch: (files: MiDriveFile[], total: number) => Promise<number>,
): Promise<number> {
	let count = 0;
	let cursor: MiDriveFile['id'] | null = null;
	const total = await repo.countBy(where);
	for (;;) {
		const files = await repo.find({ where: { ...where, ...(cursor ? { id: MoreThan(cursor) } : {}) }, take, order: { id: 1 } });
		if (files.length === 0) { void job.updateProgress(100); return count; }
		cursor = files.at(-1)?.id ?? null;
		count = await onBatch(files, total);
	}
}

@Injectable()
export class CleanRemoteFilesProcessorService {
	private logger: Logger;
	constructor(@Inject(DI.driveFilesRepository) private driveFilesRepository: DriveFilesRepository, private driveService: DriveService, queueLoggerService: QueueLoggerService) {
		this.logger = queueLoggerService.logger.createSubLogger('clean-remote-files');
	}

	@bindThis
	public async process(job: Bull.Job<Record<string, unknown>>): Promise<void> {
		this.logger.info('Deleting cached remote files...');
		let deletedCount = 0;
		await paginateDriveDelete(this.driveFilesRepository, { userHost: Not(IsNull()), isLink: false }, 8, job, async (files, total) => {
			await Promise.all(files.map(file => this.driveService.deleteFileSync(file, true)));
			deletedCount += 8;
			void job.updateProgress(deletedCount * total / 100);
			return deletedCount;
		});
		this.logger.succ('All cached remote files has been deleted.');
	}
}

@Injectable()
export class DeleteDriveFilesProcessorService {
	private logger: Logger;
	constructor(@Inject(DI.usersRepository) private usersRepository: UsersRepository, @Inject(DI.driveFilesRepository) private driveFilesRepository: DriveFilesRepository, private driveService: DriveService, queueLoggerService: QueueLoggerService) {
		this.logger = queueLoggerService.logger.createSubLogger('delete-drive-files');
	}

	@bindThis
	public async process(job: Bull.Job<DbJobDataWithUser>): Promise<void> {
		this.logger.info(`Deleting drive files of ${job.data.user.id} ...`);
		const user = await this.usersRepository.findOneBy({ id: job.data.user.id });
		if (user == null) return;
		let deletedCount = 0;
		await paginateDriveDelete(this.driveFilesRepository, { userId: user.id }, 100, job, async (files, total) => {
			for (const file of files) { await this.driveService.deleteFileSync(file); deletedCount++; }
			void job.updateProgress(deletedCount / total * 100);
			return deletedCount;
		});
		this.logger.succ(`All drive files (${deletedCount}) of ${user.id} has been deleted.`);
	}
}

@Injectable()
export class DeleteFileProcessorService {
	private logger: Logger;
	constructor(private driveService: DriveService, queueLoggerService: QueueLoggerService) { this.logger = queueLoggerService.logger.createSubLogger('delete-file'); }

	@bindThis
	public async process(job: Bull.Job<ObjectStorageFileJobData>): Promise<string> {
		await this.driveService.deleteObjectStorageFile(job.data.key);
		return 'Success';
	}
}

@Injectable()
export class EndedPollNotificationProcessorService {
	private logger: Logger;
	constructor(
		@Inject(DI.notesRepository) private notesRepository: NotesRepository,
		@Inject(DI.pollVotesRepository) private pollVotesRepository: PollVotesRepository,
		private cacheService: CacheService,
		private notificationService: NotificationService,
		queueLoggerService: QueueLoggerService,
		@Optional() @Inject(DI.pollsRepository) private pollsRepository?: PollsRepository,
	) { this.logger = queueLoggerService.logger.createSubLogger('ended-poll-notification'); }

	@bindThis
	public async process(job: Bull.Job<EndedPollNotificationJobData>): Promise<void> {
		const note = typeof this.notesRepository.findOne === 'function'
			? await this.notesRepository.findOne({ where: { id: job.data.noteId }, relations: { reply: true, renote: true } })
			: await this.notesRepository.findOneBy({ id: job.data.noteId });
		if (note == null || !note.hasPoll) return;
		if (this.pollsRepository) {
			const poll = await this.pollsRepository.findOneBy({ noteId: note.id });
			if (poll == null || poll.expiresAt == null || poll.expiresAt.getTime() > Date.now() + 1000) return;
			if (job.data.expiresAt != null && poll.expiresAt.getTime() !== job.data.expiresAt) return;
			if (job.data.expiresAt == null && job.timestamp != null && job.opts?.delay != null) {
				if (Math.abs(poll.expiresAt.getTime() - (job.timestamp + job.opts.delay)) > 5000) return;
			}
		}
		const votes = await this.pollVotesRepository.createQueryBuilder('vote').select('vote.userId').where('vote.noteId = :noteId', { noteId: note.id }).innerJoinAndSelect('vote.user', 'user').andWhere('user.host IS NULL').getMany();
		for (const userId of new Set([note.userId, ...votes.map(v => v.userId)])) {
			if ((await this.cacheService.userProfileCache.fetch(userId)).userHost === null) {
				void this.notificationService.createNotification(
					userId,
					'pollEnded',
					{ noteId: note.id },
					undefined,
					note,
				);
			}
		}
	}
}

export const MAINTENANCE_PROCESSORS = [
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
] as const;
