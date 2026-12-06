/*
 * SPDX-FileCopyrightText: marie and other Sharkey contributors
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs';
import * as nodePath from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import { In, IsNull, Not } from 'typeorm';
import { format as dateFormat } from 'date-fns';
import mime from 'mime-types';
import type * as Bull from 'bullmq';
import { DI } from '@/di-symbols.js';
import type { AntennasRepository, BlockingsRepository, DriveFilesRepository, FollowingsRepository, MiNote, MiUser, MutingsRepository, NoteFavoritesRepository, NotesRepository, PollsRepository, SigninsRepository, UserListMembershipsRepository, UserListsRepository, UserProfilesRepository, UsersRepository } from '@/models/_.js';
import type { Config } from '@/config.js';
import type Logger from '@/logger.js';
import { DriveService } from '@/core/DriveService.js';
import { IdService } from '@/core/IdService.js';
import { DriveFileEntityService } from '@/core/entities/DriveFileEntityService.js';
import { createTemp, createTempDir } from '@/misc/create-temp.js';
import { ZipArchive } from '@/misc/zip.js';
import { bindThis } from '@/decorators.js';
import { UtilityService } from '@/core/UtilityService.js';
import { DownloadService } from '@/core/DownloadService.js';
import { EmailService } from '@/core/EmailService.js';
import { QueueLoggerService } from '../QueueLoggerService.js';
import { paginateById, serializeExportedNote, serializeNoteEntry, writeStreamText } from './export-processors.js';

function escapeCsvField(value: string): string {
	const safe = /^['=+\-@\t\r]/.test(value) ? `'${value}` : value;
	return /[",\r\n]/.test(safe) || /^\s|\s$/.test(value) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

@Injectable()
export class ExportAccountDataProcessorService {
	private logger: Logger;

	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.userProfilesRepository) private userProfilesRepository: UserProfilesRepository,
		@Inject(DI.notesRepository) private notesRepository: NotesRepository,
		@Inject(DI.noteFavoritesRepository) private noteFavoritesRepository: NoteFavoritesRepository,
		@Inject(DI.pollsRepository) private pollsRepository: PollsRepository,
		@Inject(DI.followingsRepository) private followingsRepository: FollowingsRepository,
		@Inject(DI.mutingsRepository) private mutingsRepository: MutingsRepository,
		@Inject(DI.blockingsRepository) private blockingsRepository: BlockingsRepository,
		@Inject(DI.driveFilesRepository) private driveFilesRepository: DriveFilesRepository,
		@Inject(DI.antennasRepository) private antennasRepository: AntennasRepository,
		@Inject(DI.userListsRepository) private userListsRepository: UserListsRepository,
		@Inject(DI.userListMembershipsRepository) private userListMembershipsRepository: UserListMembershipsRepository,
		@Inject(DI.signinsRepository) private signinsRepository: SigninsRepository,
		private utilityService: UtilityService,
		private driveService: DriveService,
		private idService: IdService,
		private driveFileEntityService: DriveFileEntityService,
		private downloadService: DownloadService,
		private emailService: EmailService,
		queueLoggerService: QueueLoggerService,
	) {
		this.logger = queueLoggerService.logger.createSubLogger('export-account-data');
	}

	@bindThis
	public async process(job: Bull.Job): Promise<void> {
		this.logger.info('Exporting Account Data...');
		const user = await this.usersRepository.findOneBy({ id: job.data.user.id });
		const profile = user && await this.userProfilesRepository.findOneBy({ userId: job.data.user.id });
		if (user == null || profile == null) return;

		const [path, cleanup] = await createTempDir();
		this.logger.info(`Temp dir is ${path}`);

		const pushAccount = async (push: (v: unknown) => Promise<void>, userId: MiUser['id'], skip?: (u: MiUser) => boolean) => {
			const u = await this.usersRepository.findOneBy({ id: userId });
			if (u != null && !skip?.(u)) await push(this.utilityService.getFullApAccount(u.username, u.host));
		};

		try {
			await this.writeJsonExport(path, 'user', async push => {
				const { host: _h, uri: _u, sharedInbox: _s, followersUri: _f, lastFetchedAt: _l, inbox: _i, token: _t, ...trimmed } = user;
				await push(trimmed);
			});

			await this.writeJsonExport(path, 'profile', async push => {
				const { emailVerifyCode: _e, twoFactorBackupSecret: _tb, twoFactorSecret: _ts, password: _p, twoFactorTempSecret: _tt, userHost: _uh, moderationNote: _mn, ...trimmed } = profile;
				await push(trimmed);
			});

			await this.writeJsonExport(path, 'ips', async push => {
				for await (const { userId: _u, id: _i, user: _usr, ...trimmed } of paginateById(this.signinsRepository, { userId: user.id })) {
					await push(trimmed);
				}
			});

			await this.writeJsonExport(path, 'notes', async push => {
				for await (const note of paginateById(this.notesRepository, { userId: user.id })) {
					const poll = note.hasPoll ? await this.pollsRepository.findOneBy({ noteId: note.id }) : null;
					const files = await this.driveFileEntityService.packManyByIds(note.fileIds);
					await push(serializeExportedNote(this.idService, note, poll, files));
				}
			});

			await this.writeJsonExport(path, 'followings', async push => {
				const mutings = await this.mutingsRepository.findBy({ muterId: user.id });
				const where = mutings.length > 0 ? { followerId: user.id, followeeId: Not(In(mutings.map(x => x.muteeId))) } : { followerId: user.id };
				for await (const f of paginateById(this.followingsRepository, where)) {
					await pushAccount(push, f.followeeId, u => u.updatedAt != null && Date.now() - u.updatedAt.getTime() > 1000 * 60 * 60 * 24 * 90);
				}
			});

			await this.writeJsonExport(path, 'followers', async push => {
				for await (const f of paginateById(this.followingsRepository, { followeeId: user.id })) await pushAccount(push, f.followerId);
			});

			fs.mkdirSync(`${path}/files`);
			await this.writeJsonExport(path, 'drive', async push => {
				for await (const file of paginateById(this.driveFilesRepository, { userId: user.id })) {
					if (/^data-request-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}\.zip$/.test(file.name)) continue;
					const ext = mime.extension(file.type);
					const fileName = ext ? `${file.id}.${ext}` : file.id;
					const filePath = `${path}/files/${fileName}`;
					try {
						await this.downloadService.downloadUrl(file.url, filePath);
					} catch (e) {
						this.logger.error(e instanceof Error ? e : new Error(String(e)));
						fs.rmSync(filePath, { force: true });
					}
					await push({ fileName, file });
				}
			});

			await this.writeJsonExport(path, 'mutings', async push => {
				for await (const m of paginateById(this.mutingsRepository, { muterId: user.id, expiresAt: IsNull() })) await pushAccount(push, m.muteeId);
			});

			await this.writeJsonExport(path, 'blockings', async push => {
				for await (const b of paginateById(this.blockingsRepository, { blockerId: user.id })) await pushAccount(push, b.blockeeId);
			});

			await this.writeJsonExport(path, 'favorites', async push => {
				for await (const fav of paginateById(this.noteFavoritesRepository, { userId: user.id }, { note: { user: true } })) {
					const typedFav = fav as typeof fav & { note: MiNote & { user: MiUser } };
					const poll = typedFav.note.hasPoll ? await this.pollsRepository.findOneBy({ noteId: typedFav.note.id }) : null;
					await push(serializeNoteEntry(this.idService, typedFav, poll));
				}
			});

			await this.writeJsonExport(path, 'antennas', async push => {
				for (const antenna of await this.antennasRepository.findBy({ userId: user.id })) {
					const users = antenna.userListId !== null
						? await this.usersRepository.findBy({ id: In((await this.userListMembershipsRepository.findBy({ userListId: antenna.userListId })).map(m => m.userId)) })
						: undefined;
					await push({
						name: antenna.name,
						src: antenna.src,
						keywords: antenna.keywords,
						excludeKeywords: antenna.excludeKeywords,
						users: antenna.users,
						userListAccts: users ? users.map(u => this.utilityService.getFullApAccount(u.username, u.host)) : null,
						caseSensitive: antenna.caseSensitive,
						localOnly: antenna.localOnly,
						withReplies: antenna.withReplies,
						withFile: antenna.withFile,
					});
				}
			});

			const listLines: string[] = [];
			for (const list of await this.userListsRepository.findBy({ userId: user.id })) {
				const memberships = await this.userListMembershipsRepository.findBy({ userListId: list.id });
				for (const u of await this.usersRepository.findBy({ id: In(memberships.map(m => m.userId)) })) {
					listLines.push(`${escapeCsvField(list.name)},${escapeCsvField(this.utilityService.getFullApAccount(u.username, u.host))}\n`);
				}
			}
			fs.writeFileSync(`${path}/lists.csv`, listLines.join(''), 'utf-8');

			const [archivePath, archiveCleanup] = await createTemp();
			try {
				const archive = await ZipArchive.create(archivePath);
				try {
					for (const entry of fs.readdirSync(path, { recursive: true, withFileTypes: true })) {
						if (!entry.isFile()) continue;
						const entryPath = nodePath.join(entry.parentPath, entry.name);
						await archive.addFile(nodePath.relative(path, entryPath).split(nodePath.sep).join('/'), entryPath);
					}
				} catch (e) {
					await archive.abort();
					throw e;
				}
				await archive.close();
				this.logger.succ(`Exported to: ${archivePath}`);

				const fileName = `data-request-${dateFormat(new Date(), 'yyyy-MM-dd-HH-mm-ss')}.zip`;
				const driveFile = await this.driveService.addFile({ user, path: archivePath, name: fileName, force: true, skipPolicyCheck: true });
				this.logger.succ(`Exported to: ${driveFile.id}`);

				if (profile.email && profile.emailVerified) {
					const driveUrl = this.config.url ? `${this.config.url.replace(/\/$/, '')}/my/drive` : `https://${this.config.host}/my/drive`;
					await Promise.resolve(this.emailService.sendEmail(
						profile.email,
						'Your data archive is ready',
						`Your account data archive (${fileName}) is ready. Sign in and download it from your Drive: <a href="${driveUrl}">${driveUrl}</a>`,
						`Your account data archive (${fileName}) is ready. Sign in and download it from your Drive: ${driveUrl}`,
					)).catch((err: unknown) => {
						this.logger.error(err instanceof Error ? err : new Error(String(err)));
					});
				}
			} finally {
				archiveCleanup();
			}
		} finally {
			cleanup();
		}
	}

	private async writeJsonExport(dir: string, key: string, writeItems: (push: (value: unknown) => Promise<void>) => Promise<void>): Promise<void> {
		const stream = fs.createWriteStream(`${dir}/${key}.json`);
		let first = true;
		try {
			await writeStreamText(stream, `{"metaVersion":1,"host":"${this.config.host}","exportedAt":"${new Date().toString()}","${key}":[`);
			await writeItems(async value => {
				await writeStreamText(stream, (first ? '' : ',\n') + JSON.stringify(value));
				first = false;
			});
			await writeStreamText(stream, ']}');
		} finally {
			await new Promise<void>(resolve => stream.end(resolve));
		}
	}
}
