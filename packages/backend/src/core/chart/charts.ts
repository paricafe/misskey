/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable, Inject } from '@nestjs/common';
import { Not, IsNull, DataSource } from 'typeorm';
import * as Redis from 'ioredis';
import type { MiUser } from '@/models/User.js';
import type { MiNote } from '@/models/Note.js';
import type { MiDriveFile } from '@/models/DriveFile.js';
import type { DriveFilesRepository, FollowingsRepository, InstancesRepository, MiMeta, NotesRepository, UsersRepository } from '@/models/_.js';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { IdService } from '@/core/IdService.js';
import { UtilityService } from '@/core/UtilityService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { DriveFileEntityService } from '@/core/entities/DriveFileEntityService.js';
import Chart, { ChartResyncStageError, type ChartResyncStage, type ChartResyncTimings, type KVs } from './core.js';

export { ChartResyncStageError };
export type { ChartResyncStage, ChartResyncTimings };
import { ChartLoggerService } from './ChartLoggerService.js';
import {
	activeUsersSchema,
	apRequestSchema,
	driveSchema,
	federationSchema,
	instanceSchema,
	notesSchema,
	perUserDriveSchema,
	perUserFollowingSchema,
	perUserNotesSchema,
	perUserPvSchema,
	perUserReactionsSchema,
	usersSchema,
} from './entities.js';

const WEEK_MS = 1000 * 60 * 60 * 24 * 7;
const MONTH_MS = 1000 * 60 * 60 * 24 * 30;
const YEAR_MS = 1000 * 60 * 60 * 24 * 365;

function noteDiffs(note: Pick<MiNote, 'replyId' | 'renoteId' | 'fileIds'>, isAdditional: boolean, prefix = '') {
	const d = isAdditional ? 1 : -1;
	return {
		[`${prefix}diffs.normal`]: note.replyId == null && note.renoteId == null ? d : 0,
		[`${prefix}diffs.renote`]: note.renoteId != null ? d : 0,
		[`${prefix}diffs.reply`]: note.replyId != null ? d : 0,
		[`${prefix}diffs.withFile`]: note.fileIds.length > 0 ? d : 0,
	};
}

function deltaDiff(isAdd: boolean, prefix = '') {
	return { [`${prefix}total`]: isAdd ? 1 : -1, [`${prefix}inc`]: isAdd ? 1 : 0, [`${prefix}dec`]: isAdd ? 0 : 1 };
}

@Injectable()
export class ActiveUsersChart extends Chart<typeof activeUsersSchema> {
	constructor(@Inject(DI.db) db: DataSource, @Inject(DI.redis) redisClient: Redis.Redis, chartLoggerService: ChartLoggerService, private idService: IdService) {
		super(db, redisClient, chartLoggerService.logger, 'activeUsers', activeUsersSchema);
	}

	@bindThis
	public async read(user: { id: MiUser['id']; host: null }): Promise<void> {
		const age = Date.now() - this.idService.parse(user.id).date.getTime();
		await this.commit({
			read: [user.id],
			registeredWithinWeek: age < WEEK_MS ? [user.id] : [],
			registeredWithinMonth: age < MONTH_MS ? [user.id] : [],
			registeredWithinYear: age < YEAR_MS ? [user.id] : [],
			registeredOutsideWeek: age > WEEK_MS ? [user.id] : [],
			registeredOutsideMonth: age > MONTH_MS ? [user.id] : [],
			registeredOutsideYear: age > YEAR_MS ? [user.id] : [],
		});
	}

	@bindThis public async write(user: { id: MiUser['id']; host: null }): Promise<void> { await this.commit({ write: [user.id] }); }
}

@Injectable()
export class ApRequestChart extends Chart<typeof apRequestSchema> {
	constructor(@Inject(DI.db) db: DataSource, @Inject(DI.redis) redisClient: Redis.Redis, chartLoggerService: ChartLoggerService) {
		super(db, redisClient, chartLoggerService.logger, 'apRequest', apRequestSchema);
	}

	@bindThis public async deliverSucc(): Promise<void> { await this.commit({ deliverSucceeded: 1 }); }
	@bindThis public async deliverFail(): Promise<void> { await this.commit({ deliverFailed: 1 }); }
	@bindThis public async inbox(): Promise<void> { await this.commit({ inboxReceived: 1 }); }
}

@Injectable()
export class DriveChart extends Chart<typeof driveSchema> {
	constructor(@Inject(DI.db) db: DataSource, @Inject(DI.redis) redisClient: Redis.Redis, chartLoggerService: ChartLoggerService) {
		super(db, redisClient, chartLoggerService.logger, 'drive', driveSchema);
	}

	protected override async tickMajor(): Promise<Partial<KVs<typeof driveSchema>>> {
		return {};
	}

	@bindThis
	public async update(file: MiDriveFile, isAdditional: boolean): Promise<void> {
		const kb = file.size / 1000;
		const prefix = file.userHost === null ? 'local' : 'remote';
		await this.commit({
			[`${prefix}.incCount`]: isAdditional ? 1 : 0,
			[`${prefix}.incSize`]: isAdditional ? kb : 0,
			[`${prefix}.decCount`]: isAdditional ? 0 : 1,
			[`${prefix}.decSize`]: isAdditional ? 0 : kb,
		});
	}
}

@Injectable()
export class FederationChart extends Chart<typeof federationSchema> {
	constructor(
		@Inject(DI.db) db: DataSource,
		@Inject(DI.meta) private meta: MiMeta,
		@Inject(DI.redis) redisClient: Redis.Redis,
		@Inject(DI.followingsRepository) private followingsRepository: FollowingsRepository,
		@Inject(DI.instancesRepository) private instancesRepository: InstancesRepository,
		chartLoggerService: ChartLoggerService,
	) {
		super(db, redisClient, chartLoggerService.logger, 'federation', federationSchema);
	}

	protected async tickMinor(): Promise<Partial<KVs<typeof federationSchema>>> {
		const suspendedQuery = this.instancesRepository.createQueryBuilder('instance').select('instance.host').where('instance.suspensionState != \'none\'').getQuery();
		const subHosts = this.followingsRepository.createQueryBuilder('f').select('f.followeeHost').where('f.followeeHost IS NOT NULL').getQuery();
		const pubSubQuery = this.followingsRepository.createQueryBuilder('f').select('f.followerHost').where('f.followerHost IS NOT NULL');
		const pubHosts = pubSubQuery.getQuery();
		const blocked = this.meta.blockedHosts.flatMap(x => [x, `%.${x}`]);
		const notBlocked = (col: string): [string, Record<string, unknown>] => blocked.length === 0 ? ['1=1', {}] : [`${col} NOT ILIKE ALL(ARRAY[:...blocked])`, { blocked }];

		const countFollowingHosts = (col: 'followeeHost' | 'followerHost', intersectPub = false) => {
			const qb = this.followingsRepository.createQueryBuilder('following')
				.select(`COUNT(DISTINCT following.${col})`)
				.where(`following.${col} IS NOT NULL`)
				.andWhere(...notBlocked(`following.${col}`))
				.andWhere(`following.${col} NOT IN (${suspendedQuery})`);
			if (intersectPub) qb.andWhere(`following.${col} IN (${pubHosts})`).setParameters(pubSubQuery.getParameters());
			return qb.getRawOne().then(x => parseInt(x.count, 10));
		};
		const countActiveInstances = (inHostsQuery: string) =>
			this.instancesRepository.createQueryBuilder('instance')
				.select('COUNT(instance.id)')
				.where(`instance.host IN (${inHostsQuery})`)
				.andWhere(...notBlocked('instance.host'))
				.andWhere('instance.suspensionState = \'none\'')
				.andWhere('instance.isNotResponding = false')
				.getRawOne()
				.then(x => parseInt(x.count, 10));

		const [sub, pub, pubsub, subActive, pubActive] = await Promise.all([
			countFollowingHosts('followeeHost'), countFollowingHosts('followerHost'), countFollowingHosts('followeeHost', true),
			countActiveInstances(subHosts), countActiveInstances(pubHosts),
		]);
		return { sub, pub, pubsub, subActive, pubActive };
	}

	@bindThis public async deliverd(host: string, succeeded: boolean): Promise<void> { await this.commit(succeeded ? { deliveredInstances: [host] } : { stalled: [host] }); }
	@bindThis public async inbox(host: string): Promise<void> { await this.commit({ inboxInstances: [host] }); }
}

@Injectable()
export class InstanceChart extends Chart<typeof instanceSchema> {
	constructor(
		@Inject(DI.db) db: DataSource,
		@Inject(DI.redis) redisClient: Redis.Redis,
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.notesRepository) private notesRepository: NotesRepository,
		@Inject(DI.driveFilesRepository) private driveFilesRepository: DriveFilesRepository,
		@Inject(DI.followingsRepository) private followingsRepository: FollowingsRepository,
		private utilityService: UtilityService,
		chartLoggerService: ChartLoggerService,
	) {
		super(db, redisClient, chartLoggerService.logger, 'instance', instanceSchema, true);
	}

	protected async tickMajor(group: string): Promise<Partial<KVs<typeof instanceSchema>>> {
		const [notesCount, usersCount, followingCount, followersCount, driveFiles] = await Promise.all([
			this.notesRepository.countBy({ userHost: group }),
			this.usersRepository.countBy({ host: group }),
			this.followingsRepository.countBy({ followerHost: group }),
			this.followingsRepository.countBy({ followeeHost: group }),
			this.driveFilesRepository.countBy({ userHost: group }),
		]);
		return { 'notes.total': notesCount, 'users.total': usersCount, 'following.total': followingCount, 'followers.total': followersCount, 'drive.totalFiles': driveFiles };
	}

	@bindThis public async requestReceived(host: string): Promise<void> { await this.commit({ 'requests.received': 1 }, this.utilityService.toPuny(host)); }
	@bindThis public async requestSent(host: string, isSucceeded: boolean): Promise<void> {
		await this.commit({ 'requests.succeeded': isSucceeded ? 1 : 0, 'requests.failed': isSucceeded ? 0 : 1 }, this.utilityService.toPuny(host));
	}
	@bindThis public async newUser(host: string): Promise<void> { await this.commit({ 'users.total': 1, 'users.inc': 1 }, this.utilityService.toPuny(host)); }
	@bindThis public async updateNote(host: string, note: MiNote, isAdditional: boolean): Promise<void> {
		await this.commit({ ...deltaDiff(isAdditional, 'notes.'), ...noteDiffs(note, isAdditional, 'notes.') }, this.utilityService.toPuny(host));
	}
	@bindThis public async updateFollowing(host: string, isAdditional: boolean): Promise<void> {
		await this.commit(deltaDiff(isAdditional, 'following.'), this.utilityService.toPuny(host));
	}
	@bindThis public async updateFollowers(host: string, isAdditional: boolean): Promise<void> {
		await this.commit(deltaDiff(isAdditional, 'followers.'), this.utilityService.toPuny(host));
	}
	@bindThis public async updateDrive(file: MiDriveFile, isAdditional: boolean): Promise<void> {
		const fileSizeKb = file.size / 1000;
		await this.commit({
			'drive.totalFiles': isAdditional ? 1 : -1,
			'drive.incFiles': isAdditional ? 1 : 0,
			'drive.incUsage': isAdditional ? fileSizeKb : 0,
			'drive.decFiles': isAdditional ? 1 : 0,
			'drive.decUsage': isAdditional ? fileSizeKb : 0,
		}, file.userHost);
	}
}

@Injectable()
export class NotesChart extends Chart<typeof notesSchema> {
	constructor(@Inject(DI.db) db: DataSource, @Inject(DI.redis) redisClient: Redis.Redis, @Inject(DI.notesRepository) private notesRepository: NotesRepository, chartLoggerService: ChartLoggerService) {
		super(db, redisClient, chartLoggerService.logger, 'notes', notesSchema);
	}

	protected override async tickMajor(): Promise<Partial<KVs<typeof notesSchema>>> {
		if (typeof this.notesRepository.createQueryBuilder === 'function') {
			const row = await this.notesRepository.createQueryBuilder('note')
				.select('COUNT(*) FILTER (WHERE note.userHost IS NULL)', 'local')
				.addSelect('COUNT(*) FILTER (WHERE note.userHost IS NOT NULL)', 'remote')
				.getRawOne<{ local?: string | number; remote?: string | number }>();
			return { 'local.total': Number(row?.local ?? 0), 'remote.total': Number(row?.remote ?? 0) };
		}
		const [localCount, remoteCount] = await Promise.all([this.notesRepository.countBy({ userHost: IsNull() }), this.notesRepository.countBy({ userHost: Not(IsNull()) })]);
		return { 'local.total': localCount, 'remote.total': remoteCount };
	}

	@bindThis public async update(note: MiNote, isAdditional: boolean): Promise<void> {
		const prefix = `${note.userHost === null ? 'local' : 'remote'}.`;
		await this.commit({ ...deltaDiff(isAdditional, prefix), ...noteDiffs(note, isAdditional, prefix) });
	}
}

@Injectable()
export class PerUserDriveChart extends Chart<typeof perUserDriveSchema> {
	constructor(
		@Inject(DI.db) db: DataSource,
		@Inject(DI.redis) redisClient: Redis.Redis,
		@Inject(DI.driveFilesRepository) private driveFilesRepository: DriveFilesRepository,
		private driveFileEntityService: DriveFileEntityService,
		chartLoggerService: ChartLoggerService,
	) {
		super(db, redisClient, chartLoggerService.logger, 'perUserDrive', perUserDriveSchema, true);
	}

	protected async tickMajor(group: string): Promise<Partial<KVs<typeof perUserDriveSchema>>> {
		const [totalCount, totalSize] = await Promise.all([this.driveFilesRepository.countBy({ userId: group }), this.driveFileEntityService.calcDriveUsageOf(group)]);
		return { totalCount, totalSize };
	}

	@bindThis public async update(file: MiDriveFile, isAdditional: boolean): Promise<void> {
		if (file.userId == null) return;
		const kb = file.size / 1000;
		await this.commit({
			totalCount: isAdditional ? 1 : -1,
			totalSize: isAdditional ? kb : -kb,
			incCount: isAdditional ? 1 : 0,
			incSize: isAdditional ? kb : 0,
			decCount: isAdditional ? 0 : 1,
			decSize: isAdditional ? 0 : kb,
		}, file.userId);
	}
}

@Injectable()
export class PerUserFollowingChart extends Chart<typeof perUserFollowingSchema> {
	constructor(
		@Inject(DI.db) db: DataSource,
		@Inject(DI.redis) redisClient: Redis.Redis,
		@Inject(DI.followingsRepository) private followingsRepository: FollowingsRepository,
		private userEntityService: UserEntityService,
		chartLoggerService: ChartLoggerService,
	) {
		super(db, redisClient, chartLoggerService.logger, 'perUserFollowing', perUserFollowingSchema, true);
	}

	protected async tickMajor(group: string): Promise<Partial<KVs<typeof perUserFollowingSchema>>> {
		const [localFollowings, localFollowers, remoteFollowings, remoteFollowers] = await Promise.all([
			this.followingsRepository.countBy({ followerId: group, followeeHost: IsNull() }),
			this.followingsRepository.countBy({ followeeId: group, followerHost: IsNull() }),
			this.followingsRepository.countBy({ followerId: group, followeeHost: Not(IsNull()) }),
			this.followingsRepository.countBy({ followeeId: group, followerHost: Not(IsNull()) }),
		]);
		return { 'local.followings.total': localFollowings, 'local.followers.total': localFollowers, 'remote.followings.total': remoteFollowings, 'remote.followers.total': remoteFollowers };
	}

	@bindThis public async update(follower: { id: MiUser['id']; host: MiUser['host'] }, followee: { id: MiUser['id']; host: MiUser['host'] }, isFollow: boolean): Promise<void> {
		const pf = this.userEntityService.isLocalUser(follower) ? 'local' : 'remote';
		const pe = this.userEntityService.isLocalUser(followee) ? 'local' : 'remote';
		this.commit(deltaDiff(isFollow, `${pf}.followings.`), follower.id);
		this.commit(deltaDiff(isFollow, `${pe}.followers.`), followee.id);
	}
}

@Injectable()
export class PerUserNotesChart extends Chart<typeof perUserNotesSchema> {
	constructor(@Inject(DI.db) db: DataSource, @Inject(DI.redis) redisClient: Redis.Redis, @Inject(DI.notesRepository) private notesRepository: NotesRepository, chartLoggerService: ChartLoggerService) {
		super(db, redisClient, chartLoggerService.logger, 'perUserNotes', perUserNotesSchema, true);
	}

	protected async tickMajor(group: string): Promise<Partial<KVs<typeof perUserNotesSchema>>> {
		return { total: await this.notesRepository.countBy({ userId: group }) };
	}

	@bindThis public update(user: { id: MiUser['id'] }, note: MiNote, isAdditional: boolean): void {
		this.commit({ ...deltaDiff(isAdditional), ...noteDiffs(note, isAdditional) }, user.id);
	}
}

@Injectable()
export class PerUserPvChart extends Chart<typeof perUserPvSchema> {
	constructor(@Inject(DI.db) db: DataSource, @Inject(DI.redis) redisClient: Redis.Redis, chartLoggerService: ChartLoggerService) {
		super(db, redisClient, chartLoggerService.logger, 'perUserPv', perUserPvSchema, true);
	}

	@bindThis public async commitByUser(user: { id: MiUser['id'] }, key: string): Promise<void> { await this.commit({ 'upv.user': [key], 'pv.user': 1 }, user.id); }
	@bindThis public async commitByVisitor(user: { id: MiUser['id'] }, key: string): Promise<void> { await this.commit({ 'upv.visitor': [key], 'pv.visitor': 1 }, user.id); }
}

@Injectable()
export class PerUserReactionsChart extends Chart<typeof perUserReactionsSchema> {
	constructor(@Inject(DI.db) db: DataSource, @Inject(DI.redis) redisClient: Redis.Redis, private userEntityService: UserEntityService, chartLoggerService: ChartLoggerService) {
		super(db, redisClient, chartLoggerService.logger, 'perUserReaction', perUserReactionsSchema, true);
	}

	@bindThis public async update(user: { id: MiUser['id']; host: MiUser['host'] }, note: MiNote): Promise<void> {
		this.commit({ [`${this.userEntityService.isLocalUser(user) ? 'local' : 'remote'}.count`]: 1 }, note.userId);
	}
}

@Injectable()
export class UsersChart extends Chart<typeof usersSchema> {
	constructor(@Inject(DI.db) db: DataSource, @Inject(DI.redis) redisClient: Redis.Redis, @Inject(DI.usersRepository) private usersRepository: UsersRepository, private userEntityService: UserEntityService, chartLoggerService: ChartLoggerService) {
		super(db, redisClient, chartLoggerService.logger, 'users', usersSchema);
	}

	protected override async tickMajor(): Promise<Partial<KVs<typeof usersSchema>>> {
		if (typeof this.usersRepository.createQueryBuilder === 'function') {
			const row = await this.usersRepository.createQueryBuilder('user')
				.select('COUNT(*) FILTER (WHERE user.host IS NULL)', 'local')
				.addSelect('COUNT(*) FILTER (WHERE user.host IS NOT NULL)', 'remote')
				.getRawOne<{ local?: string | number; remote?: string | number }>();
			return { 'local.total': Number(row?.local ?? 0), 'remote.total': Number(row?.remote ?? 0) };
		}
		const [localCount, remoteCount] = await Promise.all([this.usersRepository.countBy({ host: IsNull() }), this.usersRepository.countBy({ host: Not(IsNull()) })]);
		return { 'local.total': localCount, 'remote.total': remoteCount };
	}

	@bindThis public async update(user: { id: MiUser['id']; host: MiUser['host'] }, isAdditional: boolean): Promise<void> {
		await this.commit(deltaDiff(isAdditional, `${this.userEntityService.isLocalUser(user) ? 'local' : 'remote'}.`));
	}
}

export const PRODUCTION_CHART_MAP = {
	FederationChart,
	NotesChart,
	UsersChart,
	ActiveUsersChart,
	InstanceChart,
	PerUserNotesChart,
	PerUserPvChart,
	DriveChart,
	PerUserReactionsChart,
	PerUserFollowingChart,
	PerUserDriveChart,
	ApRequestChart,
};
