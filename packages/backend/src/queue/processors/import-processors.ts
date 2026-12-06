/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs';
import { Inject, Injectable } from '@nestjs/common';
import { IsNull } from 'typeorm';
import _Ajv from 'ajv';
import type * as Bull from 'bullmq';
import { DI } from '@/di-symbols.js';
import type {
	AntennasRepository,
	DriveFilesRepository,
	EmojisRepository,
	MiUser,
	UserListMembershipsRepository,
	UserListsRepository,
	UsersRepository,
} from '@/models/_.js';
import type Logger from '@/logger.js';
import * as Acct from '@/misc/acct.js';
import { createTempDir } from '@/misc/create-temp.js';
import { Schema, SchemaType } from '@/misc/json-schema.js';
import { ZipFile } from '@/misc/zip.js';
import { CustomEmojiService } from '@/core/CustomEmojiService.js';
import { DownloadService } from '@/core/DownloadService.js';
import { DriveService } from '@/core/DriveService.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { IdService } from '@/core/IdService.js';
import { QueueService } from '@/core/QueueService.js';
import { RemoteUserResolveService } from '@/core/RemoteUserResolveService.js';
import { UserListService } from '@/core/UserListService.js';
import { UserMutingService } from '@/core/UserMutingService.js';
import { UtilityService } from '@/core/UtilityService.js';
import { bindThis } from '@/decorators.js';
import { QueueLoggerService } from '../QueueLoggerService.js';
import type { DBAntennaImportJobData, DbUserImportJobData, DbUserImportToDbJobData } from '../types.js';

const Ajv = _Ajv.default;
const MAX_META_JSON_SIZE = 64 * 1024 * 1024;
const MAX_EMOJI_FILE_SIZE = 32 * 1024 * 1024;
const MAX_NAME_LENGTH = 255;
const FILE_NAME_PATTERN = /^[a-zA-Z0-9_]+(\.[a-zA-Z0-9]+)*$/;
const EMOJI_NAME_PATTERN = /^[\p{Letter}\p{Number}\p{Mark}_+-]+$/u;

const exportedAntennaSchema = {
	type: 'object',
	properties: {
		name: { type: 'string', minLength: 1, maxLength: 100 },
		src: { type: 'string', enum: ['home', 'all', 'users', 'list', 'users_blacklist'] },
		userListAccts: { type: 'array', items: { type: 'string' }, nullable: true },
		keywords: { type: 'array', items: { type: 'array', items: { type: 'string' } } },
		excludeKeywords: { type: 'array', items: { type: 'array', items: { type: 'string' } } },
		users: { type: 'array', items: { type: 'string' } },
		caseSensitive: { type: 'boolean' },
		localOnly: { type: 'boolean' },
		excludeBots: { type: 'boolean' },
		withReplies: { type: 'boolean' },
		withFile: { type: 'boolean' },
		excludeNotesInSensitiveChannel: { type: 'boolean' },
	},
	required: ['name', 'src', 'keywords', 'excludeKeywords', 'users', 'caseSensitive', 'withReplies', 'withFile'],
} as const satisfies Schema;

export type ExportedAntenna = SchemaType<typeof exportedAntennaSchema>;
const validateAntenna = new Ajv().compile<ExportedAntenna>(exportedAntennaSchema);

async function loadCsvImport(
	usersRepository: UsersRepository,
	driveFilesRepository: DriveFilesRepository,
	downloadService: DownloadService,
	job: Bull.Job<DbUserImportJobData>,
): Promise<{ user: MiUser; csv: string } | null> {
	const user = await usersRepository.findOneBy({ id: job.data.user.id });
	if (user == null) return null;
	const file = await driveFilesRepository.findOneBy({ id: job.data.fileId });
	if (file == null) return null;
	return { user, csv: await downloadService.downloadTextFile(file.url) };
}

async function resolveAccountUser(
	usersRepository: UsersRepository,
	utilityService: UtilityService,
	remoteUserResolveService: RemoteUserResolveService,
	username: string,
	host: string | null,
	requireHost = true,
): Promise<MiUser | null> {
	if (requireHost && !host) return null;
	let target = utilityService.isSelfHost(host!)
		? await usersRepository.findOneBy({ host: IsNull(), usernameLower: username.toLowerCase() })
		: await usersRepository.findOneBy({ host: utilityService.toPuny(host!), usernameLower: username.toLowerCase() });
	if (host == null && target == null) return null;
	if (target == null) target = await remoteUserResolveService.resolveUser(username, host);
	return target;
}

@Injectable()
export class ImportAntennasProcessorService {
	private logger: Logger;

	constructor(
		@Inject(DI.antennasRepository) private antennasRepository: AntennasRepository,
		queueLoggerService: QueueLoggerService,
		private idService: IdService,
		private globalEventService: GlobalEventService,
	) {
		this.logger = queueLoggerService.logger.createSubLogger('import-antennas');
	}

	@bindThis
	public async process(job: Bull.Job<DBAntennaImportJobData>): Promise<void> {
		const now = new Date();
		try {
			for (const antenna of job.data.antenna) {
				if (antenna.keywords.length === 0 || antenna.keywords[0].every(x => x === '')) continue;
				if (!validateAntenna(antenna)) {
					this.logger.warn('Validation Failed');
					continue;
				}
				const result = await this.antennasRepository.insertOne({
					id: this.idService.gen(now.getTime()),
					lastUsedAt: now,
					userId: job.data.user.id,
					name: antenna.name,
					src: antenna.src === 'list' && antenna.userListAccts ? 'users' : antenna.src,
					userListId: null,
					keywords: antenna.keywords,
					excludeKeywords: antenna.excludeKeywords,
					users: (antenna.src === 'list' && antenna.userListAccts !== null ? antenna.userListAccts : antenna.users).filter(Boolean),
					caseSensitive: antenna.caseSensitive,
					localOnly: antenna.localOnly,
					excludeBots: antenna.excludeBots,
					withReplies: antenna.withReplies,
					withFile: antenna.withFile,
					excludeNotesInSensitiveChannel: antenna.excludeNotesInSensitiveChannel,
				});
				this.logger.succ('Antenna created: ' + result.id);
				this.globalEventService.publishInternalEvent('antennaCreated', result);
			}
		} catch (err: any) {
			this.logger.error(err);
		}
	}
}

@Injectable()
export class ImportBlockingProcessorService {
	private logger: Logger;

	constructor(
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.driveFilesRepository) private driveFilesRepository: DriveFilesRepository,
		private queueService: QueueService,
		private utilityService: UtilityService,
		private remoteUserResolveService: RemoteUserResolveService,
		private downloadService: DownloadService,
		queueLoggerService: QueueLoggerService,
	) {
		this.logger = queueLoggerService.logger.createSubLogger('import-blocking');
	}

	@bindThis
	public async process(job: Bull.Job<DbUserImportJobData>): Promise<void> {
		this.logger.info(`Importing blocking of ${job.data.user.id} ...`);
		const loaded = await loadCsvImport(this.usersRepository, this.driveFilesRepository, this.downloadService, job);
		if (!loaded) return;
		await this.queueService.createImportBlockingToDbJob({ id: loaded.user.id }, loaded.csv.trim().split('\n'));
		this.logger.succ('Import jobs created');
	}

	@bindThis
	public async processDb(job: Bull.Job<DbUserImportToDbJobData>): Promise<void> {
		try {
			const { username, host } = Acct.parse(job.data.target.split(',')[0].trim());
			const target = await resolveAccountUser(this.usersRepository, this.utilityService, this.remoteUserResolveService, username, host);
			if (!host) return;
			if (target == null) throw new Error(`Unable to resolve user: @${username}@${host}`);
			if (target.id === job.data.user.id) return;
			this.logger.info(`Block ${target.id} ...`);
			void this.queueService.createBlockJob([{ from: { id: job.data.user.id }, to: { id: target.id }, silent: true }]);
		} catch (e) {
			this.logger.warn(`Error: ${e}`);
		}
	}
}

@Injectable()
export class ImportFollowingProcessorService {
	private logger: Logger;

	constructor(
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.driveFilesRepository) private driveFilesRepository: DriveFilesRepository,
		private queueService: QueueService,
		private utilityService: UtilityService,
		private remoteUserResolveService: RemoteUserResolveService,
		private downloadService: DownloadService,
		queueLoggerService: QueueLoggerService,
	) {
		this.logger = queueLoggerService.logger.createSubLogger('import-following');
	}

	@bindThis
	public async process(job: Bull.Job<DbUserImportJobData>): Promise<void> {
		this.logger.info(`Importing following of ${job.data.user.id} ...`);
		const loaded = await loadCsvImport(this.usersRepository, this.driveFilesRepository, this.downloadService, job);
		if (!loaded) return;
		await this.queueService.createImportFollowingToDbJob({ id: loaded.user.id }, loaded.csv.trim().split('\n'), job.data.withReplies);
		this.logger.succ('Import jobs created');
	}

	@bindThis
	public async processDb(job: Bull.Job<DbUserImportToDbJobData>): Promise<void> {
		try {
			const parts = job.data.target.split(',');
			const { username, host } = Acct.parse(parts[0].trim());
			let withReplies: boolean | null = null;
			for (const kv of parts.slice(2)) {
				const [k, v] = kv.split('=');
				if (k === 'withReplies') withReplies = v === 'true';
			}
			if (!host) return;
			const target = await resolveAccountUser(this.usersRepository, this.utilityService, this.remoteUserResolveService, username, host);
			if (target == null) throw new Error(`Unable to resolve user: @${username}@${host}`);
			if (target.id === job.data.user.id) return;
			this.logger.info(`Follow ${target.id} ${job.data.withReplies ? 'with replies' : 'without replies'} ...`);
			await this.queueService.createFollowJob([{ from: job.data.user, to: { id: target.id }, silent: true, withReplies: withReplies ?? job.data.withReplies }]);
		} catch (e) {
			this.logger.warn(`Error: ${e}`);
		}
	}
}

@Injectable()
export class ImportMutingProcessorService {
	private logger: Logger;

	constructor(
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.driveFilesRepository) private driveFilesRepository: DriveFilesRepository,
		private utilityService: UtilityService,
		private userMutingService: UserMutingService,
		private remoteUserResolveService: RemoteUserResolveService,
		private downloadService: DownloadService,
		queueLoggerService: QueueLoggerService,
	) {
		this.logger = queueLoggerService.logger.createSubLogger('import-muting');
	}

	@bindThis
	public async process(job: Bull.Job<DbUserImportJobData>): Promise<void> {
		this.logger.info(`Importing muting of ${job.data.user.id} ...`);
		const loaded = await loadCsvImport(this.usersRepository, this.driveFilesRepository, this.downloadService, job);
		if (!loaded) return;

		let linenum = 0;
		for (const line of loaded.csv.trim().split('\n')) {
			linenum++;
			try {
				const { username, host } = Acct.parse(line.split(',')[0].trim());
				if (!host) continue;
				const target = await resolveAccountUser(this.usersRepository, this.utilityService, this.remoteUserResolveService, username, host);
				if (target == null) throw new Error(`cannot resolve user: @${username}@${host}`);
				if (target.id === job.data.user.id) continue;
				this.logger.info(`Mute[${linenum}] ${target.id} ...`);
				await this.userMutingService.mute(loaded.user, target);
			} catch (e) {
				this.logger.warn(`Error in line:${linenum} ${e}`);
			}
		}
		this.logger.succ('Imported');
	}
}

type ParsedCsvField = { value: string; quoted: boolean };

function parseCsvRows(input: string): ParsedCsvField[][] {
	const rows: ParsedCsvField[][] = [];
	let row: ParsedCsvField[] = [];
	let field = '';
	let inQuotes = false;
	let wasQuoted = false;
	for (let i = 0; i < input.length; i++) {
		const ch = input[i];
		if (inQuotes) {
			if (ch === '"') {
				if (input[i + 1] === '"') {
					field += '"';
					i++;
				} else {
					inQuotes = false;
				}
			} else field += ch;
		} else if (ch === '"' && field.length === 0 && !wasQuoted) {
			inQuotes = true;
			wasQuoted = true;
		} else if (ch === ',') {
			row.push({ value: field, quoted: wasQuoted });
			field = '';
			wasQuoted = false;
		} else if (ch === '\r' || ch === '\n') {
			if (ch === '\r' && input[i + 1] === '\n') i++;
			row.push({ value: field, quoted: wasQuoted });
			field = '';
			wasQuoted = false;
			if (row.some(cell => cell.value.length > 0 || cell.quoted)) rows.push(row);
			row = [];
		} else {
			field += ch;
		}
	}
	if (field.length > 0 || wasQuoted || row.length > 0) {
		row.push({ value: field, quoted: wasQuoted });
		if (row.some(cell => cell.value.length > 0 || cell.quoted)) rows.push(row);
	}
	return rows;
}

@Injectable()
export class ImportUserListsProcessorService {
	private logger: Logger;

	constructor(
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.driveFilesRepository) private driveFilesRepository: DriveFilesRepository,
		@Inject(DI.userListsRepository) private userListsRepository: UserListsRepository,
		@Inject(DI.userListMembershipsRepository) private userListMembershipsRepository: UserListMembershipsRepository,
		private utilityService: UtilityService,
		private idService: IdService,
		private userListService: UserListService,
		private remoteUserResolveService: RemoteUserResolveService,
		private downloadService: DownloadService,
		queueLoggerService: QueueLoggerService,
	) {
		this.logger = queueLoggerService.logger.createSubLogger('import-user-lists');
	}

	@bindThis
	public async process(job: Bull.Job<DbUserImportJobData>): Promise<void> {
		this.logger.info(`Importing user lists of ${job.data.user.id} ...`);
		const loaded = await loadCsvImport(this.usersRepository, this.driveFilesRepository, this.downloadService, job);
		if (!loaded) return;

		let linenum = 0;
		const unescape = (v: string) => (/^'['=+\-@\t\r]/.test(v) ? v.slice(1) : v);
		for (const parts of parseCsvRows(loaded.csv)) {
			linenum++;
			try {
				if (parts.length < 2) continue;
				const rawListName = unescape(parts[0].value);
				const listName = parts[0].quoted ? rawListName : rawListName.trim();
				const { username, host } = Acct.parse(unescape(parts[1].value).trim());
				let withReplies = false;
				for (const kv of parts.slice(2)) {
					const [k, v] = kv.value.split('=');
					if (k === 'withReplies') withReplies = v === 'true';
				}
				const list = await this.userListsRepository.findOneBy({ userId: loaded.user.id, name: listName })
					?? await this.userListsRepository.insertOne({ id: this.idService.gen(), userId: loaded.user.id, name: listName });
				const target = await resolveAccountUser(this.usersRepository, this.utilityService, this.remoteUserResolveService, username, host, false);
				if (target == null) continue;
				if (await this.userListMembershipsRepository.findOneBy({ userListId: list.id, userId: target.id }) != null) continue;
				await this.userListService.addMember(target, list, loaded.user, { withReplies });
			} catch (e) {
				this.logger.warn(`Error in line:${linenum} ${e}`);
			}
		}
		this.logger.succ('Imported');
	}
}

type EmojiRecord = {
	fileName: string;
	downloaded: boolean;
	emoji: { name: string; category: string | null; aliases: string[]; license: string | null; isSensitive: boolean; localOnly: boolean };
};

const isValidName = (v: unknown, pat: RegExp): v is string => typeof v === 'string' && v.length <= MAX_NAME_LENGTH && pat.test(v);
const truncateForLog = (v: unknown) => {
	const text = typeof v === 'string' ? v : JSON.stringify(v) ?? String(v);
	return text.length > MAX_NAME_LENGTH ? text.slice(0, MAX_NAME_LENGTH) + '...' : text;
};

@Injectable()
export class ImportCustomEmojisProcessorService {
	private logger: Logger;

	constructor(
		@Inject(DI.driveFilesRepository) private driveFilesRepository: DriveFilesRepository,
		@Inject(DI.emojisRepository) private emojisRepository: EmojisRepository,
		private customEmojiService: CustomEmojiService,
		private driveService: DriveService,
		private downloadService: DownloadService,
		queueLoggerService: QueueLoggerService,
	) {
		this.logger = queueLoggerService.logger.createSubLogger('import-custom-emojis');
	}

	@bindThis
	public async process(job: Bull.Job<DbUserImportJobData>): Promise<void> {
		this.logger.info('Importing custom emojis ...');
		const file = await this.driveFilesRepository.findOneBy({ id: job.data.fileId });
		if (file == null) return;

		const [path, cleanup] = await createTempDir();
		this.logger.info(`Temp dir is ${path}`);
		const destPath = `${path}/emojis.zip`;
		const outputPath = `${path}/emojis`;

		try {
			fs.writeFileSync(destPath, '', 'binary');
			await this.downloadService.downloadUrl(file.url, destPath);
			this.logger.succ(`Unzipping to ${outputPath}`);
			await fs.promises.mkdir(outputPath);

			const zip = await ZipFile.open(destPath);
			try {
				const metaPath = `${outputPath}/meta.json`;
				let metaFound = false;
				for await (const entry of zip.entries()) {
					if (entry.filename === 'meta.json') {
						await zip.extractToFile(entry, metaPath, { maxBytes: MAX_META_JSON_SIZE });
						metaFound = true;
					}
				}
				if (!metaFound) throw new Error('meta.json not found in the archive');
				const meta = JSON.parse(await fs.promises.readFile(metaPath, 'utf-8'));

				const wanted = new Map<string, EmojiRecord[]>();
				for (const record of meta.emojis as EmojiRecord[]) {
					if (!record.downloaded) continue;
					if (!isValidName(record.fileName, FILE_NAME_PATTERN)) {
						this.logger.error(`invalid filename: ${truncateForLog(record.fileName)}`);
						continue;
					}
					const emojiName = typeof record.emoji?.name === 'string' ? record.emoji.name.normalize('NFC') : record.emoji?.name;
					if (!isValidName(emojiName, EMOJI_NAME_PATTERN)) {
						this.logger.error(`invalid emojiname: ${truncateForLog(record.emoji?.name)}`);
						continue;
					}
					record.emoji.name = emojiName;
					const list = wanted.get(record.fileName);
					if (list) list.push(record); else wanted.set(record.fileName, [record]);
				}

				for await (const entry of zip.entries()) {
					const records = wanted.get(entry.filename);
					if (!records) continue;
					wanted.delete(entry.filename);
					const emojiPath = `${outputPath}/${entry.filename}`;
					try {
						await zip.extractToFile(entry, emojiPath, { maxBytes: MAX_EMOJI_FILE_SIZE });
					} catch (e) {
						this.logger.error(`couldn't extract ${entry.filename}: ${e}`);
						continue;
					}
					try {
						for (const record of records) await this.importEmoji(record, emojiPath);
					} finally {
						await fs.promises.rm(emojiPath, { force: true });
					}
				}
				for (const fileName of wanted.keys()) this.logger.error(`file not found in the archive: ${fileName}`);
			} finally {
				await zip.close();
			}
			this.logger.succ('Imported');
		} catch (e) {
			this.logger.error(e instanceof Error ? e : new Error(String(e)));
			throw e;
		} finally {
			cleanup();
		}
	}

	@bindThis
	private async importEmoji(record: EmojiRecord, emojiPath: string): Promise<void> {
		const emojiInfo = record.emoji;
		try {
			await this.emojisRepository.delete({ name: emojiInfo.name, host: IsNull() });
			const driveFile = await this.driveService.addFile({ user: null, path: emojiPath, name: record.fileName, force: true });
			await this.customEmojiService.add({
				originalUrl: driveFile.url,
				publicUrl: driveFile.webpublicUrl ?? driveFile.url,
				fileType: driveFile.webpublicType ?? driveFile.type,
				name: emojiInfo.name,
				category: emojiInfo.category,
				host: null,
				aliases: emojiInfo.aliases,
				license: emojiInfo.license,
				isSensitive: emojiInfo.isSensitive,
				localOnly: emojiInfo.localOnly,
				roleIdsThatCanBeUsedThisEmojiAsReaction: [],
			});
		} catch (e) {
			this.logger.error(`couldn't import ${emojiPath} for ${emojiInfo.name}: ${e instanceof Error ? e.message : String(e)}`);
		}
	}
}

export const IMPORT_PROCESSORS = [
	ImportAntennasProcessorService,
	ImportBlockingProcessorService,
	ImportCustomEmojisProcessorService,
	ImportFollowingProcessorService,
	ImportMutingProcessorService,
	ImportUserListsProcessorService,
] as const;
