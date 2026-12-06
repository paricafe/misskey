/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs';
import { Writable } from 'node:stream';
import { ReadableStream, TextEncoderStream } from 'node:stream/web';
import { Inject, Injectable } from '@nestjs/common';
import { In, IsNull, MoreThan, Not } from 'typeorm';
import type { FindOptionsOrder, FindOptionsRelations, FindOptionsWhere, Repository } from 'typeorm';
import { format as dateFormat } from 'date-fns';
import mime from 'mime-types';
import type * as Bull from 'bullmq';
import type { Config } from '@/config.js';
import type Logger from '@/logger.js';
import type {
	AntennasRepository,
	BlockingsRepository,
	ClipNotesRepository,
	ClipsRepository,
	EmojisRepository,
	FollowingsRepository,
	MiClip,
	MiClipNote,
	MiFollowing,
	MiNote,
	MiNoteFavorite,
	MiPoll,
	MiUser,
	MutingsRepository,
	NoteFavoritesRepository,
	NotesRepository,
	PollsRepository,
	UserListMembershipsRepository,
	UserListsRepository,
	UsersRepository,
} from '@/models/_.js';
import type { Packed } from '@/misc/json-schema.js';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { createTemp, createTempDir } from '@/misc/create-temp.js';
import { FileWriterStream } from '@/misc/FileWriterStream.js';
import { JsonArrayStream } from '@/misc/JsonArrayStream.js';
import { shouldHideNoteByTime } from '@/misc/should-hide-note-by-time.js';
import { ZipArchive } from '@/misc/zip.js';
import { DownloadService } from '@/core/DownloadService.js';
import { DriveService } from '@/core/DriveService.js';
import { IdService } from '@/core/IdService.js';
import { NotificationService } from '@/core/NotificationService.js';
import { QueryService } from '@/core/QueryService.js';
import { UtilityService } from '@/core/UtilityService.js';
import { DriveFileEntityService } from '@/core/entities/DriveFileEntityService.js';
import { QueueLoggerService } from '../QueueLoggerService.js';
import type { DBExportAntennasData, DbExportFollowingData, DbJobDataWithUser } from '../types.js';
import type { ExportedAntenna } from './import-processors.js';

export function writeStreamText(stream: fs.WriteStream, text: string, logger?: Logger): Promise<void> {
	return new Promise((resolve, reject) => {
		stream.write(text, err => {
			if (err) {
				logger?.error(err);
				reject(err);
			} else {
				resolve();
			}
		});
	});
}

export async function* paginateById<T extends { id: string }>(
	repository: Repository<T>,
	where: FindOptionsWhere<T>,
	relations?: FindOptionsRelations<T>,
): AsyncGenerator<T> {
	let cursor: string | null = null;
	while (true) {
		const page: T[] = await repository.find({
			where: cursor ? { ...where, id: MoreThan(cursor) } : where,
			take: 100,
			order: { id: 1 } as FindOptionsOrder<T>,
			relations,
		});
		if (page.length === 0) return;
		yield* page;
		cursor = page.at(-1)!.id;
	}
}

export function serializeExportedNote(
	idService: IdService,
	note: MiNote,
	poll: MiPoll | null,
	files: Packed<'DriveFile'>[],
): Record<string, unknown> {
	return {
		id: note.id,
		text: note.text,
		createdAt: idService.parse(note.id).date.toISOString(),
		fileIds: note.fileIds,
		files,
		replyId: note.replyId,
		renoteId: note.renoteId,
		poll,
		cw: note.cw,
		visibility: note.visibility,
		visibleUserIds: note.visibleUserIds,
		localOnly: note.localOnly,
		reactionAcceptance: note.reactionAcceptance,
	};
}

export function serializeNoteEntry(
	idService: IdService,
	entry: { id: string; note: MiNote & { user: MiUser } },
	poll: MiPoll | null = null,
): Record<string, unknown> {
	return {
		id: entry.id,
		createdAt: idService.parse(entry.id).date.toISOString(),
		note: {
			id: entry.note.id,
			text: entry.note.text,
			createdAt: idService.parse(entry.note.id).date.toISOString(),
			fileIds: entry.note.fileIds,
			replyId: entry.note.replyId,
			renoteId: entry.note.renoteId,
			poll,
			cw: entry.note.cw,
			visibility: entry.note.visibility,
			visibleUserIds: entry.note.visibleUserIds,
			localOnly: entry.note.localOnly,
			reactionAcceptance: entry.note.reactionAcceptance,
			uri: entry.note.uri,
			url: entry.note.url,
			user: {
				id: entry.note.user.id,
				name: entry.note.user.name,
				username: entry.note.user.username,
				host: entry.note.user.host,
				uri: entry.note.user.uri,
			},
		},
	};
}

async function runUserExport(
	deps: {
		usersRepository: UsersRepository;
		driveService: DriveService;
		notificationService: NotificationService;
		logger: Logger;
	},
	userId: MiUser['id'],
	opts: { prefix: string; ext?: 'csv' | 'json'; exportedEntity: 'note' | 'favorite' | 'clip' | 'following' | 'muting' | 'blocking' | 'userList' | 'antenna' | 'customEmoji'; startLog?: string },
	writeFile: (path: string, user: MiUser) => Promise<void>,
): Promise<void> {
	if (opts.startLog) deps.logger.info(opts.startLog);
	const user = await deps.usersRepository.findOneBy({ id: userId });
	if (user == null) return;

	const [path, cleanup] = await createTemp();
	deps.logger.info(`Temp file is ${path}`);
	try {
		await writeFile(path, user);
		deps.logger.succ(`Exported to: ${path}`);
		const extSuffix = opts.ext ? `.${opts.ext}` : '.zip';
		const name = `${opts.prefix}-${dateFormat(new Date(), 'yyyy-MM-dd-HH-mm-ss')}${extSuffix}`;
		const driveFile = await deps.driveService.addFile({ user, path, name, force: true, ...(opts.ext ? { ext: opts.ext } : {}) });
		deps.logger.succ(`Exported to: ${driveFile.id}`);
		void deps.notificationService.createNotification(user.id, 'exportCompleted', { exportedEntity: opts.exportedEntity, fileId: driveFile.id });
	} finally {
		cleanup();
	}
}

@Injectable()
export class ExportNotesProcessorService {
	private logger: Logger;

	constructor(
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.pollsRepository) private pollsRepository: PollsRepository,
		@Inject(DI.notesRepository) private notesRepository: NotesRepository,
		private driveService: DriveService,
		queueLoggerService: QueueLoggerService,
		private driveFileEntityService: DriveFileEntityService,
		private idService: IdService,
		private notificationService: NotificationService,
	) {
		this.logger = queueLoggerService.logger.createSubLogger('export-notes');
	}

	@bindThis
	public async process(job: Bull.Job<DbJobDataWithUser>): Promise<void> {
		await runUserExport(
			{ usersRepository: this.usersRepository, driveService: this.driveService, notificationService: this.notificationService, logger: this.logger },
			job.data.user.id,
			{ prefix: 'notes', ext: 'json', exportedEntity: 'note', startLog: `Exporting notes of ${job.data.user.id} ...` },
			async (path, user) => {
				let exported = 0;
				let cursor: MiNote['id'] | null = null;
				const totalPromise = this.notesRepository.countBy({ userId: user.id });

				await new ReadableStream<Record<string, unknown>>({
					pull: async controller => {
						const notes = await this.notesRepository.find({
							where: { userId: user.id, ...(cursor !== null ? { id: MoreThan(cursor) } : {}) },
							take: 100,
							order: { id: 1 },
						});
						if (notes.length === 0) {
							void job.updateProgress(100);
							controller.close();
							return;
						}
						cursor = notes.at(-1)?.id ?? null;
						for (const note of notes) {
							const poll = note.hasPoll ? await this.pollsRepository.findOneByOrFail({ noteId: note.id }) : null;
							const files = await this.driveFileEntityService.packManyByIds(note.fileIds);
							controller.enqueue(serializeExportedNote(this.idService, note, poll, files));
							exported++;
						}
						void job.updateProgress(exported / (await totalPromise) * 100);
					},
				})
					.pipeThrough(new JsonArrayStream())
					.pipeThrough(new TextEncoderStream())
					.pipeTo(new FileWriterStream(path));
			},
		);
	}
}

@Injectable()
export class ExportFavoritesProcessorService {
	private logger: Logger;

	constructor(
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.pollsRepository) private pollsRepository: PollsRepository,
		@Inject(DI.noteFavoritesRepository) private noteFavoritesRepository: NoteFavoritesRepository,
		private driveService: DriveService,
		queueLoggerService: QueueLoggerService,
		private queryService: QueryService,
		private idService: IdService,
		private notificationService: NotificationService,
	) {
		this.logger = queueLoggerService.logger.createSubLogger('export-favorites');
	}

	@bindThis
	public async process(job: Bull.Job<DbJobDataWithUser>): Promise<void> {
		await runUserExport(
			{ usersRepository: this.usersRepository, driveService: this.driveService, notificationService: this.notificationService, logger: this.logger },
			job.data.user.id,
			{ prefix: 'favorites', ext: 'json', exportedEntity: 'favorite', startLog: `Exporting favorites of ${job.data.user.id} ...` },
			async (path, user) => {
				const stream = fs.createWriteStream(path, { flags: 'a' });
				await writeStreamText(stream, '[', this.logger);
				let exported = 0;
				let cursor: MiNoteFavorite['id'] | null = null;
				const total = await this.noteFavoritesRepository.countBy({ userId: user.id });

				while (true) {
					const query = this.noteFavoritesRepository.createQueryBuilder('favorite')
						.leftJoinAndSelect('favorite.note', 'note').leftJoinAndSelect('note.user', 'user')
						.where('favorite.userId = :userId', { userId: user.id }).orderBy('favorite.id', 'ASC').take(100);
					if (cursor) query.andWhere('favorite.id > :cursor', { cursor });
					this.queryService.generateVisibilityQuery(query, { id: user.id });

					const favorites = await query.getMany() as (MiNoteFavorite & { note: MiNote & { user: MiUser } })[];
					if (favorites.length === 0) {
						void job.updateProgress(100);
						break;
					}
					cursor = favorites.at(-1)?.id ?? null;
					for (const favorite of favorites) {
						if (shouldHideNoteByTime(favorite.note.user.makeNotesHiddenBefore, this.idService.parse(favorite.note.id).date)) continue;
						const poll = favorite.note.hasPoll ? await this.pollsRepository.findOneByOrFail({ noteId: favorite.note.id }) : null;
						const content = JSON.stringify(serializeNoteEntry(this.idService, favorite, poll));
						await writeStreamText(stream, exported === 0 ? content : ',\n' + content, this.logger);
						exported++;
					}
					void job.updateProgress(exported / total * 100);
				}
				await writeStreamText(stream, ']', this.logger);
				stream.end();
			},
		);
	}
}

@Injectable()
export class ExportClipsProcessorService {
	private logger: Logger;

	constructor(
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.pollsRepository) private pollsRepository: PollsRepository,
		@Inject(DI.clipsRepository) private clipsRepository: ClipsRepository,
		@Inject(DI.clipNotesRepository) private clipNotesRepository: ClipNotesRepository,
		private driveService: DriveService,
		queueLoggerService: QueueLoggerService,
		private queryService: QueryService,
		private idService: IdService,
		private notificationService: NotificationService,
	) {
		this.logger = queueLoggerService.logger.createSubLogger('export-clips');
	}

	@bindThis
	public async process(job: Bull.Job<DbJobDataWithUser>): Promise<void> {
		await runUserExport(
			{ usersRepository: this.usersRepository, driveService: this.driveService, notificationService: this.notificationService, logger: this.logger },
			job.data.user.id,
			{ prefix: 'clips', ext: 'json', exportedEntity: 'clip', startLog: `Exporting clips of ${job.data.user.id} ...` },
			async (path, user) => {
				const writer = Writable.toWeb(fs.createWriteStream(path, { flags: 'a' })).getWriter();
				writer.closed.catch(this.logger.error);
				await writer.write('[');

				let exportedClips = 0;
				let cursor: MiClip['id'] | null = null;
				const total = await this.clipsRepository.countBy({ userId: user.id });

				while (true) {
					const query = this.clipsRepository.createQueryBuilder('clip')
						.where('clip.userId = :userId', { userId: user.id }).orderBy('clip.id', 'ASC').take(100);
					if (cursor) query.andWhere('clip.id > :cursor', { cursor });
					const clips = await query.getMany();
					if (clips.length === 0) {
						void job.updateProgress(100);
						break;
					}
					cursor = clips.at(-1)?.id ?? null;
					for (const clip of clips) {
						const clipJson = JSON.stringify({ id: clip.id, name: clip.name, description: clip.description, lastClippedAt: clip.lastClippedAt?.toISOString(), clipNotes: [] });
						await writer.write((exportedClips === 0 ? '' : ',\n') + clipJson.slice(0, -2));
						await this.writeClipNotes(writer, clip.id, user.id);
						await writer.write(']}');
						exportedClips++;
					}
					void job.updateProgress(exportedClips / total * 100);
				}

				await writer.write(']');
				await writer.close();
			},
		);
	}

	private async writeClipNotes(writer: WritableStreamDefaultWriter, clipId: string, userId: string): Promise<void> {
		let exportedNotes = 0;
		let cursor: MiClipNote['id'] | null = null;
		while (true) {
			const query = this.clipNotesRepository.createQueryBuilder('clipNote')
				.leftJoinAndSelect('clipNote.note', 'note').leftJoinAndSelect('note.user', 'user')
				.where('clipNote.clipId = :clipId', { clipId }).orderBy('clipNote.id', 'ASC').take(100);
			if (cursor) query.andWhere('clipNote.id > :cursor', { cursor });
			this.queryService.generateVisibilityQuery(query, { id: userId });

			const clipNotes = await query.getMany() as (MiClipNote & { note: MiNote & { user: MiUser } })[];
			if (clipNotes.length === 0) break;
			cursor = clipNotes.at(-1)?.id ?? null;
			for (const cn of clipNotes) {
				if (shouldHideNoteByTime(cn.note.user.makeNotesHiddenBefore, this.idService.parse(cn.note.id).date)) continue;
				const poll = cn.note.hasPoll ? await this.pollsRepository.findOneByOrFail({ noteId: cn.note.id }) : null;
				const content = JSON.stringify(serializeNoteEntry(this.idService, cn, poll));
				await writer.write(exportedNotes === 0 ? content : ',\n' + content);
				exportedNotes++;
			}
		}
	}
}

@Injectable()
export class ExportFollowingProcessorService {
	private logger: Logger;

	constructor(
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.followingsRepository) private followingsRepository: FollowingsRepository,
		@Inject(DI.mutingsRepository) private mutingsRepository: MutingsRepository,
		private utilityService: UtilityService,
		private driveService: DriveService,
		queueLoggerService: QueueLoggerService,
		private notificationService: NotificationService,
	) {
		this.logger = queueLoggerService.logger.createSubLogger('export-following');
	}

	@bindThis
	public async process(job: Bull.Job<DbExportFollowingData>): Promise<void> {
		await runUserExport(
			{ usersRepository: this.usersRepository, driveService: this.driveService, notificationService: this.notificationService, logger: this.logger },
			job.data.user.id,
			{ prefix: 'following', ext: 'csv', exportedEntity: 'following', startLog: `Exporting following of ${job.data.user.id} ...` },
			async (path, user) => {
				const stream = fs.createWriteStream(path, { flags: 'a' });
				const mutings = job.data.excludeMuting ? await this.mutingsRepository.findBy({ muterId: user.id }) : [];
				const where = {
					followerId: user.id,
					...(mutings.length > 0 ? { followeeId: Not(In(mutings.map(x => x.muteeId))) } : {}),
				};
				for await (const following of paginateById(this.followingsRepository, where as FindOptionsWhere<MiFollowing>)) {
					const u = await this.usersRepository.findOneBy({ id: following.followeeId });
					if (!u) continue;
					if (job.data.excludeInactive && u.updatedAt && Date.now() - u.updatedAt.getTime() > 1000 * 60 * 60 * 24 * 90) continue;
					const acct = this.utilityService.getFullApAccount(u.username, u.host);
					await writeStreamText(stream, `${acct},withReplies=${following.withReplies}\n`, this.logger);
				}
				stream.end();
			},
		);
	}
}

async function exportRelationCsv<T extends { id: string }>(
	deps: {
		usersRepository: UsersRepository;
		driveService: DriveService;
		notificationService: NotificationService;
		utilityService: UtilityService;
		logger: Logger;
	},
	job: Bull.Job<DbJobDataWithUser>,
	repo: Repository<T>,
	where: FindOptionsWhere<T>,
	getTargetId: (row: T) => string,
	opts: { prefix: string; exportedEntity: 'muting' | 'blocking'; startLog: string },
): Promise<void> {
	await runUserExport(deps, job.data.user.id, { ...opts, ext: 'csv' }, async (path) => {
		const stream = fs.createWriteStream(path, { flags: 'a' });
		const total = await repo.countBy(where);
		let exported = 0;
		for await (const row of paginateById(repo, where)) {
			const u = await deps.usersRepository.findOneBy({ id: getTargetId(row) });
			if (u) await writeStreamText(stream, utilityOrSelf(deps.utilityService, u) + '\n', deps.logger);
			exported++;
			void job.updateProgress(exported / total * 100);
		}
		if (exported === 0) void job.updateProgress(100);
		else void job.updateProgress(100);
		stream.end();
	});
}

const utilityOrSelf = (utilityService: UtilityService, u: MiUser) => utilityService.getFullApAccount(u.username, u.host);

@Injectable()
export class ExportMutingProcessorService {
	private logger: Logger;

	constructor(
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.mutingsRepository) private mutingsRepository: MutingsRepository,
		private utilityService: UtilityService,
		private driveService: DriveService,
		queueLoggerService: QueueLoggerService,
		private notificationService: NotificationService,
	) {
		this.logger = queueLoggerService.logger.createSubLogger('export-muting');
	}

	@bindThis
	public async process(job: Bull.Job<DbJobDataWithUser>): Promise<void> {
		await exportRelationCsv(
			{ usersRepository: this.usersRepository, driveService: this.driveService, notificationService: this.notificationService, utilityService: this.utilityService, logger: this.logger },
			job,
			this.mutingsRepository,
			{ muterId: job.data.user.id, expiresAt: IsNull() },
			m => m.muteeId,
			{ prefix: 'mute', exportedEntity: 'muting', startLog: `Exporting muting of ${job.data.user.id} ...` },
		);
	}
}

@Injectable()
export class ExportBlockingProcessorService {
	private logger: Logger;

	constructor(
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.blockingsRepository) private blockingsRepository: BlockingsRepository,
		private utilityService: UtilityService,
		private notificationService: NotificationService,
		private driveService: DriveService,
		queueLoggerService: QueueLoggerService,
	) {
		this.logger = queueLoggerService.logger.createSubLogger('export-blocking');
	}

	@bindThis
	public async process(job: Bull.Job<DbJobDataWithUser>): Promise<void> {
		await exportRelationCsv(
			{ usersRepository: this.usersRepository, driveService: this.driveService, notificationService: this.notificationService, utilityService: this.utilityService, logger: this.logger },
			job,
			this.blockingsRepository,
			{ blockerId: job.data.user.id },
			b => b.blockeeId,
			{ prefix: 'blocking', exportedEntity: 'blocking', startLog: `Exporting blocking of ${job.data.user.id} ...` },
		);
	}
}

@Injectable()
export class ExportUserListsProcessorService {
	private logger: Logger;

	constructor(
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.userListsRepository) private userListsRepository: UserListsRepository,
		@Inject(DI.userListMembershipsRepository) private userListMembershipsRepository: UserListMembershipsRepository,
		private utilityService: UtilityService,
		private driveService: DriveService,
		queueLoggerService: QueueLoggerService,
		private notificationService: NotificationService,
	) {
		this.logger = queueLoggerService.logger.createSubLogger('export-user-lists');
	}

	@bindThis
	public async process(job: Bull.Job<DbJobDataWithUser>): Promise<void> {
		await runUserExport(
			{ usersRepository: this.usersRepository, driveService: this.driveService, notificationService: this.notificationService, logger: this.logger },
			job.data.user.id,
			{ prefix: 'user-lists', ext: 'csv', exportedEntity: 'userList', startLog: `Exporting user lists of ${job.data.user.id} ...` },
			async (path, user) => {
				const stream = fs.createWriteStream(path, { flags: 'a' });
				for (const list of await this.userListsRepository.findBy({ userId: user.id })) {
					const memberships = await this.userListMembershipsRepository.findBy({ userListId: list.id });
					const users = await this.usersRepository.findBy({ id: In(memberships.map(m => m.userId)) });
					const withReplies = new Set(memberships.filter(m => m.withReplies).map(m => m.userId));
					for (const u of users) {
						await writeStreamText(stream, `${list.name},${this.utilityService.getFullApAccount(u.username, u.host)},withReplies=${withReplies.has(u.id)}\n`, this.logger);
					}
				}
				stream.end();
			},
		);
	}
}

@Injectable()
export class ExportAntennasProcessorService {
	private logger: Logger;

	constructor(
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.antennasRepository) private antennsRepository: AntennasRepository,
		@Inject(DI.userListMembershipsRepository) private userListMembershipsRepository: UserListMembershipsRepository,
		private driveService: DriveService,
		private utilityService: UtilityService,
		queueLoggerService: QueueLoggerService,
		private notificationService: NotificationService,
	) {
		this.logger = queueLoggerService.logger.createSubLogger('export-antennas');
	}

	@bindThis
	public async process(job: Bull.Job<DBExportAntennasData>): Promise<void> {
		await runUserExport(
			{ usersRepository: this.usersRepository, driveService: this.driveService, notificationService: this.notificationService, logger: this.logger },
			job.data.user.id,
			{ prefix: 'antennas', ext: 'json', exportedEntity: 'antenna' },
			async (path, user) => {
				const stream = fs.createWriteStream(path, { flags: 'a' });
				const antennas = await this.antennsRepository.findBy({ userId: user.id });
				await writeStreamText(stream, '[', this.logger);
				for (const [index, antenna] of antennas.entries()) {
					let users: MiUser[] | undefined;
					if (antenna.userListId !== null) {
						const memberships = await this.userListMembershipsRepository.findBy({ userListId: antenna.userListId });
						users = await this.usersRepository.findBy({ id: In(memberships.map(m => m.userId)) });
					}
					const payload = JSON.stringify({
						name: antenna.name,
						src: antenna.src,
						keywords: antenna.keywords,
						excludeKeywords: antenna.excludeKeywords,
						users: antenna.users,
						userListAccts: users ? users.map(u => this.utilityService.getFullApAccount(u.username, u.host)) : null,
						caseSensitive: antenna.caseSensitive,
						localOnly: antenna.localOnly,
						excludeBots: antenna.excludeBots,
						withReplies: antenna.withReplies,
						withFile: antenna.withFile,
						excludeNotesInSensitiveChannel: antenna.excludeNotesInSensitiveChannel,
					} satisfies Required<ExportedAntenna>);
					await writeStreamText(stream, payload + (index < antennas.length - 1 ? ', ' : ''), this.logger);
				}
				await writeStreamText(stream, ']', this.logger);
				stream.end();
			},
		);
	}
}

@Injectable()
export class ExportCustomEmojisProcessorService {
	private logger: Logger;

	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.emojisRepository) private emojisRepository: EmojisRepository,
		private driveService: DriveService,
		private downloadService: DownloadService,
		queueLoggerService: QueueLoggerService,
		private notificationService: NotificationService,
	) {
		this.logger = queueLoggerService.logger.createSubLogger('export-custom-emojis');
	}

	@bindThis
	public async process(job: Bull.Job<DbJobDataWithUser>): Promise<void> {
		this.logger.info('Exporting custom emojis ...');
		const user = await this.usersRepository.findOneBy({ id: job.data.user.id });
		if (user == null) return;

		const [dirPath, cleanup] = await createTempDir();
		const [archivePath, archiveCleanup] = await createTemp();
		this.logger.info(`Temp dir is ${dirPath}`);

		const metaFileName = 'meta.json';
		const metaPath = `${dirPath}/${metaFileName}`;
		fs.writeFileSync(metaPath, '', 'utf-8');
		const metaStream = fs.createWriteStream(metaPath, { flags: 'a' });

		try {
			await writeStreamText(metaStream, `{"metaVersion":2,"host":"${this.config.host}","exportedAt":"${new Date().toString()}","emojis":[`, this.logger);
			const customEmojis = await this.emojisRepository.find({ where: { host: IsNull() }, order: { id: 'ASC' } });
			const emojiFiles = new Map<string, string>();
			let first = true;

			for (const emoji of customEmojis) {
				if (!/^[\p{Letter}\p{Number}\p{Mark}_+-]+$/u.test(emoji.name)) {
					this.logger.error(`invalid emoji name: ${emoji.name}`);
					continue;
				}
				const ext = mime.extension(emoji.type ?? 'image/png');
				const fileName = emoji.name + (ext ? '.' + ext : '');
				const emojiPath = `${dirPath}/emoji-${emoji.id}`;
				fs.writeFileSync(emojiPath, '', 'binary');
				let downloaded = false;
				try {
					await this.downloadService.downloadUrl(emoji.originalUrl, emojiPath);
					downloaded = true;
				} catch (e) {
					this.logger.error(e instanceof Error ? e : new Error(String(e)));
				}
				if (downloaded) {
					const prev = emojiFiles.get(fileName);
					if (prev != null) fs.unlinkSync(prev);
					emojiFiles.set(fileName, emojiPath);
				} else {
					fs.unlinkSync(emojiPath);
				}
				const content = JSON.stringify({ fileName, downloaded, emoji });
				await writeStreamText(metaStream, (first ? '' : ',\n') + content, this.logger);
				first = false;
			}
			await writeStreamText(metaStream, ']}', this.logger);
			await new Promise<void>((res, rej) => { metaStream.on('error', rej); metaStream.end(res); });

			const archive = await ZipArchive.create(archivePath);
			try {
				await archive.addFile(metaFileName, metaPath);
				for (const [fileName, emojiPath] of emojiFiles) await archive.addFile(fileName, emojiPath);
			} catch (e) {
				await archive.abort();
				throw e;
			}
			await archive.close();

			this.logger.succ(`Exported to: ${archivePath}`);
			const name = `custom-emojis-${dateFormat(new Date(), 'yyyy-MM-dd-HH-mm-ss')}.zip`;
			const driveFile = await this.driveService.addFile({ user, path: archivePath, name, force: true });
			this.logger.succ(`Exported to: ${driveFile.id}`);
			void this.notificationService.createNotification(user.id, 'exportCompleted', { exportedEntity: 'customEmoji', fileId: driveFile.id });
		} finally {
			cleanup();
			archiveCleanup();
		}
	}
}

export const EXPORT_PROCESSORS = [
	ExportCustomEmojisProcessorService,
	ExportNotesProcessorService,
	ExportClipsProcessorService,
	ExportFavoritesProcessorService,
	ExportFollowingProcessorService,
	ExportMutingProcessorService,
	ExportBlockingProcessorService,
	ExportUserListsProcessorService,
	ExportAntennasProcessorService,
] as const;
