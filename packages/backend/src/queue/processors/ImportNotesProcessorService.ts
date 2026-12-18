/*
 * SPDX-FileCopyrightText: marie and other Sharkey contributors
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import * as crypto from 'node:crypto';
import { dirname, join } from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import type * as Bull from 'bullmq';
import type { Config } from '@/config.js';
import type Logger from '@/logger.js';
import type { DriveFilesRepository, DriveFoldersRepository, MiDriveFile, MiDriveFolder, MiNote, MiUser, NotesRepository, UsersRepository } from '@/models/_.js';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { createTemp, createTempDir } from '@/misc/create-temp.js';
import { ZipExtractError, ZipFile } from '@/misc/zip.js';
import { DownloadService } from '@/core/DownloadService.js';
import { DriveService } from '@/core/DriveService.js';
import { IdService } from '@/core/IdService.js';
import { MfmService } from '@/core/MfmService.js';
import { NoteCreateService } from '@/core/NoteCreateService.js';
import { QueueService } from '@/core/QueueService.js';
import { ApNoteService } from '@/core/activitypub/models/ApNoteService.js';
import { extractApHashtagObjects } from '@/core/activitypub/models/tag.js';
import { QueueLoggerService } from '../QueueLoggerService.js';
import type { DbNoteImportJobData, DbNoteImportToDbJobData, DbNoteWithParentImportToDbJobData } from '../types.js';

const MAX_ZIP_ENTRIES = 100_000, MAX_ZIP_ENTRY_SIZE = 256 * 1024 * 1024, MAX_ZIP_TOTAL_SIZE = 2 * 1024 * 1024 * 1024;
const MAX_IMPORT_NOTES = 50_000, MAX_IMPORT_REPLY_DEPTH = 200, MAX_IMPORT_ATTACHMENTS_PER_NOTE = 16;
const ALLOWED_VISIBILITIES = new Set(['public', 'home', 'followers']);
const AP_PUBLIC = 'https://www.w3.org/ns/activitystreams#Public';
const FB_POSTS = 'your_activity_across_facebook/posts/your_posts__check_ins__photos_and_videos_1.json', FB_MEDIA = 'your_activity_across_facebook/posts/media/';
const IG_POSTS = 'content/posts_1.json', IG_MEDIA = 'media/posts/', MASTODON_MEDIA = 'media_attachments/files/';

const isHttpUrl = (v: unknown): v is string => {
	if (typeof v !== 'string') return false;
	try { const u = new URL(v); return u.protocol === 'http:' || u.protocol === 'https:'; } catch { return false; }
};
const safeImportDate = (v: unknown): Date => {
	const d = v instanceof Date ? v : new Date(v as string | number);
	return Number.isNaN(d.getTime()) ? new Date() : d;
};
const isIterable = (obj: any) => obj != null && typeof obj[Symbol.iterator] === 'function';
const decodeLatin1Utf8 = (str: string) => Buffer.from(Array.from({ length: str.length }, (_, i) => str.charCodeAt(i))).toString('utf8');

function parseImportedPoll(rawPoll: any): { choices: string[]; multiple: boolean; expiresAt: Date | null } | undefined {
	if (!rawPoll || typeof rawPoll !== 'object' || !Array.isArray(rawPoll.choices)) return undefined;
	const choices = rawPoll.choices
		.filter((c: unknown): c is string => typeof c === 'string')
		.map((c: string) => c.trim())
		.filter((c: string) => c.length > 0 && c.length <= 50)
		.slice(0, 10);
	if (choices.length < 2) return undefined;
	let expiresAt: Date | null = null;
	if (rawPoll.expiresAt != null) {
		const parsed = new Date(rawPoll.expiresAt);
		if (!Number.isNaN(parsed.getTime())) expiresAt = parsed;
	}
	return { choices, multiple: Boolean(rawPoll.multiple), expiresAt };
}

@Injectable()
export class ImportNotesProcessorService {
	private logger: Logger;

	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.driveFilesRepository) private driveFilesRepository: DriveFilesRepository,
		@Inject(DI.driveFoldersRepository) private driveFoldersRepository: DriveFoldersRepository,
		@Inject(DI.notesRepository) private notesRepository: NotesRepository,
		private queueService: QueueService,
		private noteCreateService: NoteCreateService,
		private mfmService: MfmService,
		private apNoteService: ApNoteService,
		private driveService: DriveService,
		private downloadService: DownloadService,
		private idService: IdService,
		queueLoggerService: QueueLoggerService,
	) {
		this.logger = queueLoggerService.logger.createSubLogger('import-notes');
	}

	private async ensureFolder(name: string, userId: MiUser['id'], parentId?: MiDriveFolder['id']): Promise<MiDriveFolder | null> {
		const where = parentId != null ? { name, userId, parentId } : { name, userId };
		const existing = await this.driveFoldersRepository.findOneBy(where);
		if (existing != null) return existing;
		await this.driveFoldersRepository.insert({ id: this.idService.gen(), ...where });
		return await this.driveFoldersRepository.findOneBy(where);
	}

	private downloadUrl(url: string, path: string) {
		return this.downloadService.downloadUrl(url, path, { operationTimeout: this.config.import?.downloadTimeout, maxSize: this.config.import?.maxFileSize });
	}

	private async downloadArchiveToTemp(url: string, destPath: string, encoding: 'binary' | 'utf-8' = 'binary'): Promise<void> {
		try {
			await fsp.writeFile(destPath, '', encoding);
			await this.downloadUrl(url, destPath);
		} catch (e) { if (e instanceof Error || typeof e === 'string') this.logger.error(e); throw e; }
	}

	private async downloadMediaAttachment(user: MiUser, url: string, name: string, folderId?: MiDriveFolder['id'], comment?: string, checkGlobalExisting = false): Promise<MiDriveFile | null> {
		const [filePath, cleanup] = await createTemp();
		try {
			const existing = (checkGlobalExisting ? await this.driveFilesRepository.findOneBy({ name, userId: user.id }) : null)
				?? (folderId != null ? await this.driveFilesRepository.findOneBy({ name, userId: user.id, folderId }) : null);
			if (existing) return existing;
			try { await this.downloadUrl(url, filePath); } catch (e) { if (e instanceof Error || typeof e === 'string') this.logger.error(e); return null; }
			return await this.driveService.addFile({ user, path: filePath, name, ...(comment ? { comment } : {}), folderId });
		} finally { cleanup(); }
	}

	@bindThis
	private async uploadFiles(dir: string, user: MiUser, folder?: MiDriveFolder['id']) {
		for (const file of await fsp.readdir(dir)) {
			const name = `${dir}/${file}`;
			if (fs.statSync(name).isDirectory()) await this.uploadFiles(name, user, folder);
			else if (!file.endsWith('.srt') && !await this.driveFilesRepository.findOneBy({ name: file, userId: user.id, folderId: folder })) {
				await this.driveService.addFile({ user, path: name, name: file, folderId: folder });
			}
		}
	}

	private recreateChain(idPath: string[], replyPath: string[], arr: any[], includeOrphans: boolean): any[] {
		const tree: any[] = [], byId = new Map<string, any>(), waiting = new Map<string, any[]>();
		const read = (obj: any, path: string[]) => path.reduce((acc, k) => acc?.[k], obj);
		for (const note of arr) {
			const rawId = read(note, idPath);
			if (rawId == null) continue;
			const id = String(rawId);
			byId.set(id, note);
			note.childNotes = waiting.get(id) ?? [];
			waiting.delete(id);
			const rawReply = read(note, replyPath);
			const replyId = rawReply == null ? null : String(rawReply);
			if (replyId == null || replyId === id) tree.push(note);
			else if (byId.has(replyId)) byId.get(replyId).childNotes.push(note);
			else { const list = waiting.get(replyId); if (list) list.push(note); else waiting.set(replyId, [note]); }
		}
		if (includeOrphans) for (const orphans of waiting.values()) tree.push(...orphans);
		return tree;
	}

	private async extractZip(zipPath: string, outputPath: string, include: (name: string) => boolean): Promise<string[]> {
		const names: string[] = [];
		let totalSize = 0;
		const zip = await ZipFile.open(zipPath);
		try {
			for await (const entry of zip.entries()) {
				names.push(entry.filename);
				if (names.length > MAX_ZIP_ENTRIES) throw new ZipExtractError(`too many entries (> ${MAX_ZIP_ENTRIES})`);
				if (!include(entry.filename)) continue;
				const destPath = join(outputPath, entry.filename);
				await fsp.mkdir(dirname(destPath), { recursive: true });
				await zip.extractToFile(entry, destPath, { maxBytes: Math.min(MAX_ZIP_ENTRY_SIZE, MAX_ZIP_TOTAL_SIZE - totalSize) });
				totalSize += (await fsp.stat(destPath)).size;
			}
		} finally { await zip.close(); }
		return names;
	}

	private assertImportSize(roots: any[]): void {
		let count = 0;
		const stack: [any, number][] = roots.map(n => [n, 1]);
		while (stack.length > 0) {
			const [note, depth] = stack.pop()!;
			if (++count > MAX_IMPORT_NOTES) throw new Error(`too many notes to import (> ${MAX_IMPORT_NOTES})`);
			if (depth > MAX_IMPORT_REPLY_DEPTH) throw new Error(`reply chain is too deep to import (> ${MAX_IMPORT_REPLY_DEPTH})`);
			for (const child of note.childNotes ?? []) stack.push([child, depth + 1]);
		}
	}

	private async withZipArchive(fileUrl: string, tag: string, include: (name: string) => boolean, run: (out: string, entryNames: string[]) => Promise<void>) {
		const [path, cleanup] = await createTempDir();
		try {
			const dest = `${path}/${tag}.zip`, out = `${path}/${tag}`;
			await this.downloadArchiveToTemp(fileUrl, dest);
			await run(out, await this.extractZip(dest, out, include));
		} finally { cleanup(); }
	}

	private async resolveReplyAndContent(job: Bull.Job<DbNoteWithParentImportToDbJobData>, obj: any): Promise<{ reply: MiNote | null; text: string | undefined }> {
		let reply: MiNote | null = null;
		if (obj.inReplyTo != null) {
			reply = job.data.note ? await this.notesRepository.findOneBy({ id: job.data.note }) : null;
			if (!reply) try { reply = await this.apNoteService.resolveNote(obj.inReplyTo); } catch { reply = null; }
		}
		const hashtagNames = extractApHashtagObjects(obj.tag).map(x => x.name).filter((x): x is string => x != null);
		let text: string | undefined;
		try { text = await this.mfmService.fromHtml(obj.content, { hashtagNames }); } catch { text = undefined; }
		return { reply, text };
	}

	@bindThis
	public async process(job: Bull.Job<DbNoteImportJobData>): Promise<void> {
		this.logger.info(`Starting note import of ${job.data.user.id} ...`);
		const user = await this.usersRepository.findOneBy({ id: job.data.user.id });
		const file = user && await this.driveFilesRepository.findOneBy({ id: job.data.fileId });
		if (user == null || file == null) return;

		const folder = await this.ensureFolder('Imports', user.id);
		const type = job.data.type;

		if (type === 'Twitter' || (file.name.startsWith('twitter') && file.name.endsWith('.zip'))) {
			await this.withZipArchive(file.url, 'twitter', n => n === 'data/tweets.js', async out => {
				const jsonStr = (await fsp.readFile(`${out}/data/tweets.js`, 'utf-8')).replace(/^\s*window\.YTD\.tweets\.part0\s*=\s*/, '');
				let unprocessed: { tweet: object }[];
				try { unprocessed = JSON.parse(jsonStr); } catch (e) { this.logger.warn('Failed to import twitter notes due to malformed file'); throw e; }
				const processed = this.recreateChain(['id_str'], ['in_reply_to_status_id_str'], unprocessed.map(e => e.tweet), false);
				this.assertImportSize(processed);
				await this.queueService.createImportTweetsToDbJob({ id: user.id }, processed, null);
			});
		} else if (type === 'Facebook' || (file.name.startsWith('facebook-') && file.name.endsWith('.zip'))) {
			await this.withZipArchive(file.url, 'facebook', n => n === FB_POSTS || n.startsWith(FB_MEDIA), async out => {
				const posts = JSON.parse(await fsp.readFile(`${out}/${FB_POSTS}`, 'utf-8'));
				this.assertImportSize(posts);
				const fbFolder = folder ? await this.ensureFolder('Facebook', user.id, folder.id) : null;
				if (fbFolder && fs.existsSync(`${out}/${FB_MEDIA.slice(0, -1)}`)) await this.uploadFiles(`${out}/${FB_MEDIA.slice(0, -1)}`, user, fbFolder.id);
				await this.queueService.createImportFBToDbJob({ id: user.id }, posts);
			});
		} else if (file.name.endsWith('.zip')) {
			await this.withZipArchive(file.url, 'unknown', n => n === IG_POSTS || n.startsWith(IG_MEDIA) || n === 'actor.json' || n === 'outbox.json' || n.startsWith(MASTODON_MEDIA), async (out, entryNames) => {
				if (type === 'Instagram' || entryNames.some(n => n.startsWith('instagram_live/') || n.startsWith('instagram_ads_and_businesses/'))) {
					const posts = JSON.parse(await fsp.readFile(`${out}/${IG_POSTS}`, 'utf-8'));
					this.assertImportSize(posts);
					const igFolder = folder ? await this.ensureFolder('Instagram', user.id, folder.id) : null;
					if (igFolder && fs.existsSync(`${out}/media/posts`)) await this.uploadFiles(`${out}/media/posts`, user, igFolder.id);
					await this.queueService.createImportIGToDbJob({ id: user.id }, posts);
				} else if (type === 'Mastodon' || entryNames.includes('outbox.json')) {
					const actor = JSON.parse(await fsp.readFile(`${out}/actor.json`, 'utf-8'));
					const isPleroma = Array.isArray(actor['@context']) && actor['@context'].some((v: any) => typeof v === 'string' && /litepub(.*)/.test(v));
					const outbox = JSON.parse(await fsp.readFile(`${out}/outbox.json`, 'utf-8'));
					const toots = this.recreateChain(['object', 'id'], ['object', 'inReplyTo'], outbox.orderedItems.filter((x: any) => x.type === 'Create' && x.object.type === 'Note'), true);
					this.assertImportSize(toots);
					if (isPleroma) {
						await this.queueService.createImportPleroToDbJob({ id: user.id }, toots, null);
					} else {
						const mastoFolder = folder ? await this.ensureFolder('Mastodon', user.id, folder.id) : null;
						if (mastoFolder && fs.existsSync(`${out}/media_attachments/files`)) await this.uploadFiles(`${out}/media_attachments/files`, user, mastoFolder.id);
						await this.queueService.createImportMastoToDbJob({ id: user.id }, toots, null);
					}
				}
			});
		} else if (type === 'Misskey' || (file.name.startsWith('notes-') && file.name.endsWith('.json'))) {
			const [path, cleanup] = await createTemp();
			try {
				await this.downloadArchiveToTemp(file.url, path, 'utf-8');
				const parsed = JSON.parse(await fsp.readFile(path, 'utf-8'));
				const notes = Array.isArray(parsed) ? parsed : (parsed && typeof parsed === 'object' && Array.isArray(parsed.notes) ? parsed.notes : null);
				if (!notes) throw new Error('Malformed Misskey notes archive: expected an array or an object with a notes array');
				const processed = this.recreateChain(['id'], ['replyId'], notes, true);
				this.assertImportSize(processed);
				await this.queueService.createImportKeyNotesToDbJob({ id: user.id }, processed, null);
			} finally { cleanup(); }
		}
		this.logger.succ('Import jobs created');
	}

	@bindThis
	public async processKeyNotesToDb(job: Bull.Job<DbNoteWithParentImportToDbJobData>): Promise<void> {
		const note = job.data.target;
		const user = await this.usersRepository.findOneBy({ id: job.data.user.id });
		if (user == null) return;
		const parentNote = job.data.note ? await this.notesRepository.findOneBy({ id: job.data.note }) : null;
		const folder = await this.driveFoldersRepository.findOneBy({ name: 'Imports', userId: user.id });
		if (folder == null) return;

		const enqueueChildren = async (parentId: MiNote['id'] | null) => {
			if (Array.isArray(note.childNotes) && note.childNotes.length > 0) {
				await this.queueService.createImportKeyNotesToDbJob({ id: user.id }, note.childNotes, parentId);
			}
		};

		if (note.visibility === 'specified') {
			this.logger.warn(`Skipping imported specified note ${note.id ?? ''}: recipient identities cannot be verified from archive`);
			await enqueueChildren(null);
			return;
		}
		let visibility: 'public' | 'home' | 'followers' = 'home';
		if (note.visibility != null) {
			if (!ALLOWED_VISIBILITIES.has(note.visibility)) {
				this.logger.warn(`Skipping imported note ${note.id ?? ''}: unsupported visibility ${String(note.visibility)}`);
				await enqueueChildren(null);
				return;
			}
			visibility = note.visibility;
		}

		const text = typeof note.text === 'string' && note.text.trim().length > 0 ? note.text : null;
		const cw = typeof note.cw === 'string' && note.cw.length > 0 ? note.cw : null;
		const poll = parseImportedPoll(note.poll);

		// Skip pure renotes (no author content) while preserving child replies; keep quote notes' own content.
		if (note.renoteId && text == null && cw == null && poll == null && (!Array.isArray(note.files) || note.files.length === 0)) {
			await enqueueChildren(null);
			return;
		}

		const files: MiDriveFile[] = [];
		if (note.files && isIterable(note.files)) {
			const keyFolder = await this.ensureFolder('Misskey', user.id, folder.id);
			for await (const file of note.files) {
				if (files.length >= MAX_IMPORT_ATTACHMENTS_PER_NOTE) break;
				if (!isHttpUrl(file?.url)) continue;
				const uploaded = await this.downloadMediaAttachment(user, file.url, file.url.substring(file.url.lastIndexOf('/') + 1), keyFolder?.id);
				if (uploaded) files.push(uploaded);
			}
		}

		if (text == null && files.length === 0 && poll == null) {
			this.logger.warn(`Skipping imported note ${note.id ?? ''}: no text, files, or poll content`);
			await enqueueChildren(parentNote?.id ?? null);
			return;
		}

		const created = await this.noteCreateService.import(user, {
			createdAt: safeImportDate(note.createdAt), reply: parentNote, text, apMentions: [], visibility, localOnly: Boolean(note.localOnly), files, cw, poll,
		});
		await enqueueChildren(created.id);
	}

	@bindThis
	public async processMastoToDb(job: Bull.Job<DbNoteWithParentImportToDbJobData>): Promise<void> {
		const toot = job.data.target;
		const user = await this.usersRepository.findOneBy({ id: job.data.user.id });
		if (user == null) return;
		const followers = toot.to.some((str: string) => str.includes('/followers'));
		if (toot.directMessage || (!toot.to.includes(AP_PUBLIC) && !followers)) return;

		const visibility = followers ? (toot.cc.includes(AP_PUBLIC) ? 'home' : 'followers') : 'public';
		const { reply, text } = await this.resolveReplyAndContent(job, toot.object);
		const files: MiDriveFile[] = [];
		if (toot.object.attachment && isIterable(toot.object.attachment)) {
			for await (const file of toot.object.attachment) {
				const exists = await this.driveFilesRepository.findOneBy({ name: file.url.substring(file.url.lastIndexOf('/') + 1), userId: user.id });
				if (exists) { if (file.name) void this.driveService.updateFile(exists, { comment: file.name }, user); files.push(exists); }
			}
		}
		const created = await this.noteCreateService.import(user, {
			createdAt: new Date(toot.object.published), text, files, visibility, apMentions: [], cw: toot.object.sensitive ? toot.object.summary : null, reply,
		});
		if (toot.childNotes) await this.queueService.createImportMastoToDbJob({ id: user.id }, toot.childNotes, created.id);
	}

	@bindThis
	public async processPleroToDb(job: Bull.Job<DbNoteWithParentImportToDbJobData>): Promise<void> {
		const post = job.data.target;
		const user = await this.usersRepository.findOneBy({ id: job.data.user.id });
		if (user == null || post.directMessage) return;

		const to = Array.isArray(post.object.to ?? post.to ?? []) ? (post.object.to ?? post.to ?? []) : [post.object.to ?? post.to];
		const cc = Array.isArray(post.object.cc ?? post.cc ?? []) ? (post.object.cc ?? post.cc ?? []) : [post.object.cc ?? post.cc];
		const visibility = to.includes(AP_PUBLIC) ? 'public' : cc.includes(AP_PUBLIC) ? 'home' : to.some((u: unknown) => typeof u === 'string' && u.endsWith('/followers')) ? 'followers' : null;
		const folder = visibility != null ? await this.driveFoldersRepository.findOneBy({ name: 'Imports', userId: user.id }) : null;
		if (visibility == null || folder == null) return;

		const { reply, text } = await this.resolveReplyAndContent(job, post.object);
		const files: MiDriveFile[] = [];
		if (post.object.attachment && isIterable(post.object.attachment)) {
			const pleroFolder = await this.ensureFolder('Pleroma', user.id, folder.id);
			for await (const file of post.object.attachment) {
				if (files.length >= MAX_IMPORT_ATTACHMENTS_PER_NOTE) break;
				if (!isHttpUrl(file?.url)) continue;
				const name = `${crypto.createHash('md5').update(file.url).digest('base64url')}-${file.url.substring(file.url.lastIndexOf('/') + 1)}`;
				const uploaded = await this.downloadMediaAttachment(user, file.url, name, pleroFolder?.id, file.name, true);
				if (uploaded) files.push(uploaded);
			}
		}
		const created = await this.noteCreateService.import(user, {
			createdAt: new Date(post.object.published), text, files, visibility, apMentions: [], cw: post.object.sensitive ? post.object.summary : null, reply,
		});
		if (post.childNotes) await this.queueService.createImportPleroToDbJob({ id: user.id }, post.childNotes, created.id);
	}

	@bindThis
	public async processIGDb(job: Bull.Job<DbNoteImportToDbJobData>): Promise<void> {
		const post = job.data.target;
		const user = await this.usersRepository.findOneBy({ id: job.data.user.id });
		if (user == null) return;
		const files: MiDriveFile[] = [];
		let date: Date | undefined, title: string | undefined;
		if (post.media && isIterable(post.media)) {
			const multi = post.media.length > 1;
			date = new Date((multi ? post.creation_timestamp : post.media[0].creation_timestamp) * 1000);
			title = decodeLatin1Utf8(multi ? post.title : post.media[0].title);
			for (const item of multi ? post.media : [post.media[0]]) {
				const n = item.uri.substring(item.uri.lastIndexOf('/') + 1);
				const exists = await this.driveFilesRepository.findOneBy({ name: n, userId: user.id })
					?? await this.driveFilesRepository.findOneBy({ name: `${n}.jpg`, userId: user.id })
					?? await this.driveFilesRepository.findOneBy({ name: `${n}.mp4`, userId: user.id });
				if (exists) files.push(exists);
			}
		}
		await this.noteCreateService.import(user, { createdAt: date, text: title, files });
	}

	@bindThis
	public async processTwitterDb(job: Bull.Job<DbNoteWithParentImportToDbJobData>): Promise<void> {
		const tweet = job.data.target;
		const user = await this.usersRepository.findOneBy({ id: job.data.user.id });
		const folder = user && await this.driveFoldersRepository.findOneBy({ name: 'Imports', userId: user.id });
		if (user == null || folder == null) return;
		const parentNote = job.data.note ? await this.notesRepository.findOneBy({ id: job.data.note }) : null;
		let createdNote: MiNote | null = null;
		try {
			let text = tweet.full_text.replaceAll('&gt;', '>').replaceAll('&lt;', '<').replaceAll('&amp;', '&');
			for (const u of tweet.entities.urls ?? []) text = text.replaceAll(u.url, u.expanded_url);
			for (const m of tweet.entities.user_mentions ?? []) text = text.replaceAll(`@${m.screen_name}`, `[@${m.screen_name}](https://twitter.com/${m.screen_name})`);
			const files: MiDriveFile[] = [];
			if (tweet.extended_entities && isIterable(tweet.extended_entities.media)) {
				const twitFolder = await this.ensureFolder('Twitter', user.id, folder.id);
				for await (const media of tweet.extended_entities.media) {
					if (files.length >= MAX_IMPORT_ATTACHMENTS_PER_NOTE) break;
					const url = media.video_info && Array.isArray(media.video_info.variants)
						? media.video_info.variants.find((x: any) => x?.content_type === 'video/mp4' && isHttpUrl(x.url))?.url
						: (isHttpUrl(media.media_url_https) ? media.media_url_https : null);
					if (!url) continue;
					const uploaded = await this.downloadMediaAttachment(user, url, url.substring(url.lastIndexOf('/') + 1), twitFolder?.id);
					if (uploaded) files.push(uploaded);
				}
			}
			createdNote = await this.noteCreateService.import(user, { createdAt: safeImportDate(tweet.created_at), reply: parentNote, text, files });
		} catch (e) { this.logger.warn(`Error: ${e}`); return; }
		if (createdNote && tweet.childNotes) await this.queueService.createImportTweetsToDbJob({ id: user.id }, tweet.childNotes, createdNote.id);
	}

	@bindThis
	public async processFBDb(job: Bull.Job<DbNoteImportToDbJobData>): Promise<void> {
		const post = job.data.target;
		const user = await this.usersRepository.findOneBy({ id: job.data.user.id });
		if (user == null || !isIterable(post.data) || post.data[0].post === undefined) return;
		const files: MiDriveFile[] = [];
		if (post.attachments && isIterable(post.attachments)) {
			for (const data of post.attachments[0].data) {
				if (!data.media) continue;
				const exists = await this.driveFilesRepository.findOneBy({ name: data.media.uri.substring(data.media.uri.lastIndexOf('/') + 1), userId: user.id });
				if (exists) files.push(exists);
			}
		}
		await this.noteCreateService.import(user, { createdAt: new Date(post.timestamp * 1000), text: decodeLatin1Utf8(post.data[0].post), files });
	}
}
