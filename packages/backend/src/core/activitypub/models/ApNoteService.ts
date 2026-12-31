/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { forwardRef, Inject, Injectable, Optional } from '@nestjs/common';
import * as Bull from 'bullmq';
import { In } from 'typeorm';
import * as Redis from 'ioredis';
import { DI } from '@/di-symbols.js';
import { DB_MAX_IMAGE_COMMENT_LENGTH, DB_MAX_NOTE_TEXT_LENGTH } from '@/const.js';
import { exceedsDriveFileUrlLimit } from '@/core/DriveService.js';
import { normalizeTag } from '@/misc/normalize-tag.js';
import { truncate } from '@/misc/truncate.js';
import type { PollsRepository, EmojisRepository, NotesRepository, MiMeta } from '@/models/_.js';
import type { Config } from '@/config.js';
import type { MiRemoteUser } from '@/models/User.js';
import type { MiNote } from '@/models/Note.js';
import { acquireApObjectLock } from '@/misc/distributed-lock.js';
import { toArray, toSingle, unique } from '@/misc/prelude/array.js';
import type { MiEmoji } from '@/models/moderation-models.js';
import { MiDriveFile } from '@/models/DriveFile.js';
import { NoteCreateService } from '@/core/NoteCreateService.js';
import { NoteUpdateService } from '@/core/NoteUpdateService.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import type Logger from '@/logger.js';
import { IdService } from '@/core/IdService.js';
import { PollVoteService } from '@/core/PollVoteService.js';
import { StatusError } from '@/misc/status-error.js';
import { UtilityService } from '@/core/UtilityService.js';
import { bindThis } from '@/decorators.js';
import { checkHttps } from '@/misc/check-https.js';
import { IdentifiableError } from '@/misc/identifiable-error.js';
import { ApiError } from '@/server/api/error.js';
import { getOneApId, getApId, getApIds, getOneApHrefNullable, validPost, isDocument, isEmoji, isQuestion, getApType } from '../type.js';
import { ApLoggerService } from '../ApLoggerService.js';
import { ChannelFederationService } from '@/core/ChannelFederationService.js';
import { ApMfmService } from '../ApMfmService.js';
import { ApDbResolverService } from '../ApDbResolverService.js';
import { ApResolverService } from '../ApResolverService.js';
import { ApAudienceService } from '../ApAudienceService.js';
import { ApPersonService } from './ApPersonService.js';
import { extractApHashtags } from './tag.js';
import { ApMentionService } from './ApMentionService.js';
import { ApQuestionService } from './ApQuestionService.js';
import { ApImageService } from './ApImageService.js';
import type { Resolver } from '../ApResolverService.js';
import type { IObject, IPost } from '../type.js';

const INVALID_NOTE_ID = 'd450b8a9-48e4-4dab-ae36-f4db763fda7c';

@Injectable()
export class ApNoteService {
	private logger: Logger;

	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.meta) private meta: MiMeta,
		@Inject(DI.redis) private redisClient: Redis.Redis,
		@Inject(DI.pollsRepository) private pollsRepository: PollsRepository,
		@Inject(DI.emojisRepository) private emojisRepository: EmojisRepository,
		@Inject(DI.notesRepository) private notesRepository: NotesRepository,
		private idService: IdService,
		private apMfmService: ApMfmService,
		private apResolverService: ApResolverService,
		@Inject(forwardRef(() => ApPersonService)) private apPersonService: ApPersonService,
		private utilityService: UtilityService,
		private apAudienceService: ApAudienceService,
		private apMentionService: ApMentionService,
		private apImageService: ApImageService,
		private apQuestionService: ApQuestionService,
		private pollVoteService: PollVoteService,
		private noteCreateService: NoteCreateService,
		private noteUpdateService: NoteUpdateService,
		private noteEntityService: NoteEntityService,
		private apDbResolverService: ApDbResolverService,
		private apLoggerService: ApLoggerService,
		@Optional() private channelFederationService?: ChannelFederationService,
	) {
		this.logger = this.apLoggerService.logger;
	}

	private extractNoteText(note: IPost): string | null {
		if (note.source?.mediaType === 'text/x.misskeymarkdown' && typeof note.source.content === 'string') return note.source.content;
		if (typeof note._misskey_content !== 'undefined') return note._misskey_content;
		if (typeof note.content === 'string') {
			return this.apMfmService.htmlToMfm(note.content, { tag: note.tag, hasQuote: !!(note._misskey_quote ?? note.quoteUrl) });
		}
		return null;
	}

	private async resolveAttachmentsWithMeta(actor: MiRemoteUser, note: IPost): Promise<{
		files: MiDriveFile[];
		fileComments: Array<{ fileId: MiDriveFile['id']; comment: string | null }>;
		fileSensitives: Array<{ fileId: MiDriveFile['id']; isSensitive: boolean }>;
	}> {
		const files: MiDriveFile[] = [];
		const commentByFileId = new Map<MiDriveFile['id'], string | null>();
		const sensitiveByFileId = new Map<MiDriveFile['id'], boolean>();
		const attachments = toArray(note.attachment);
		for (const attach of attachments) {
			if (isDocument(attach) && typeof attach.url === 'string' && exceedsDriveFileUrlLimit(attach.url)) {
				throw new Bull.UnrecoverableError('skip: remote note attachment URL exceeds 1024 characters');
			}
		}
		for (const attach of attachments) {
			const explicitSensitive = typeof attach.sensitive === 'boolean'
				? attach.sensitive
				: typeof note.sensitive === 'boolean'
					? note.sensitive
					: undefined;
			if (explicitSensitive !== undefined) {
				attach.sensitive = explicitSensitive;
			}
			const file = await this.apImageService.resolveImage(actor, attach);
			if (!file) continue;
			files.push(file);
			const rawComment = truncate(attach.name ?? undefined, DB_MAX_IMAGE_COMMENT_LENGTH) ?? null;
			const desiredComment = rawComment != null && rawComment !== file.name && rawComment.length > 0 ? rawComment : null;
			if ((file.comment ?? null) !== desiredComment) {
				commentByFileId.set(file.id, desiredComment);
			}
			if (explicitSensitive !== undefined && Boolean(file.isSensitive) !== explicitSensitive) {
				sensitiveByFileId.set(file.id, explicitSensitive);
			}
		}
		return {
			files,
			fileComments: [...commentByFileId.entries()].map(([fileId, comment]) => ({ fileId, comment })),
			fileSensitives: [...sensitiveByFileId.entries()].map(([fileId, isSensitive]) => ({ fileId, isSensitive })),
		};
	}

	private async resolveAttachments(actor: MiRemoteUser, note: IPost): Promise<MiDriveFile[]> {
		const { files } = await this.resolveAttachmentsWithMeta(actor, note);
		return files;
	}

	private async extractEmojiNames(tags: IObject | IObject[] | undefined, host: string): Promise<string[]> {
		try {
			return (await this.extractEmojis(tags ?? [], host)).map(e => e.name);
		} catch (e) {
			this.logger.info(`extractEmojis: ${e}`);
			return [];
		}
	}

	@bindThis
	public validateNote(object: IObject, uri: string, actor?: MiRemoteUser): Error | null {
		const expectHost = this.utilityService.extractDbHost(uri);
		const apType = getApType(object);
		if (apType == null || !validPost.includes(apType)) {
			return new IdentifiableError(INVALID_NOTE_ID, `invalid Note: invalid object type ${apType ?? 'undefined'}`);
		}
		if (object.id && this.utilityService.extractDbHost(object.id) !== expectHost) {
			return new IdentifiableError(INVALID_NOTE_ID, `invalid Note: id has different host. expected: ${expectHost}, actual: ${this.utilityService.extractDbHost(object.id)}`);
		}
		const actualHost = object.attributedTo && this.utilityService.extractDbHost(getOneApId(object.attributedTo));
		if (object.attributedTo && actualHost !== expectHost) {
			return new IdentifiableError(INVALID_NOTE_ID, `invalid Note: attributedTo has different host. expected: ${expectHost}, actual: ${actualHost}`);
		}
		if (object.published && !this.idService.isSafeT(new Date(object.published).valueOf())) {
			return new IdentifiableError(INVALID_NOTE_ID, 'invalid Note: published timestamp is malformed');
		}
		if (actor) {
			const attribution = object.attributedTo ? getOneApId(object.attributedTo) : actor.uri;
			if (attribution !== actor.uri) {
				return new IdentifiableError(INVALID_NOTE_ID, `invalid Note: attribution does not match the actor that send it. attribution: ${attribution}, actor: ${actor.uri}`);
			}
		}
		return null;
	}

	@bindThis
	public async fetchNote(object: string | IObject): Promise<MiNote | null> {
		return await this.apDbResolverService.getNoteFromApId(object);
	}

	@bindThis
	public async createNote(value: string | IObject, actor?: MiRemoteUser, resolver?: Resolver, silent = false): Promise<MiNote | null> {
		// eslint-disable-next-line no-param-reassign
		resolver ??= await this.apResolverService.createResolver();
		const object = await resolver.resolve(value);

		const err = this.validateNote(object, getApId(value), actor);
		if (err) {
			this.logger.error(err.message, { resolver: { history: resolver.getHistory() }, value, object });
			throw err;
		}

		const note = object as IPost;
		this.logger.debug(`Note fetched: ${JSON.stringify(note, null, 2)}`);
		if (note.id == null) throw new Error('Refusing to create note without id');
		if (!checkHttps(note.id)) throw new Error('unexpected schema of note.id: ' + note.id);

		const url = getOneApHrefNullable(note.url);
		if (url && !checkHttps(url)) throw new Error('unexpected schema of note url: ' + url);
		if (note.attributedTo == null) throw new Error('invalid note.attributedTo: ' + note.attributedTo);

		this.logger.info(`Creating the Note: ${note.id}`);
		const uri = getOneApId(note.attributedTo);

		// eslint-disable-next-line no-param-reassign
		actor ??= await this.apPersonService.fetchPerson(uri) as MiRemoteUser | undefined;
		if (actor?.isSuspended) throw new IdentifiableError('85ab9bd7-3a41-4530-959d-f07073900109', 'actor has been suspended');

		const apMentionRawCount = new Set(this.apMentionService.extractApMentionObjects(note.tag).map(x => x.href)).size;
		const apMentions = await this.apMentionService.extractApMentions(note.tag, resolver);
		const apHashtags = extractApHashtags(note.tag);
		const cw = note.summary === '' ? null : note.summary;
		const text = this.extractNoteText(note);
		const poll = await this.apQuestionService.extractPollFromQuestion(note, resolver).catch(() => undefined);

		if (this.noteCreateService.checkProhibitedWordsContain({ cw, text, pollChoices: poll?.choices })) {
			throw new IdentifiableError('689ee33f-f97c-479a-ac49-1b9f8140af99', 'Note contains prohibited words');
		}

		// eslint-disable-next-line no-param-reassign
		actor ??= await this.apPersonService.resolvePerson(uri, resolver) as MiRemoteUser;
		if (actor.isSuspended) throw new IdentifiableError('85ab9bd7-3a41-4530-959d-f07073900109', 'actor has been suspended');

		const noteAudience = await this.apAudienceService.parseAudience(actor, note.to, note.cc, resolver);
		const visibleUsers = noteAudience.visibleUsers;

		const files = await this.resolveAttachments(actor, note);

		const reply: MiNote | null = note.inReplyTo
			? await this.resolveNote(note.inReplyTo, { resolver })
				.then(async x => {
					if (x == null) {
						this.logger.warn('Specified inReplyTo, but not found');
						throw new Error('inReplyTo not found');
					}
					if (x.userHost === null && (x.localOnly || !(await this.noteEntityService.isVisibleForMe(x, actor.id)))) {
						this.logger.warn('Specified inReplyTo, but not visible to the actor');
						throw new StatusError('inReplyTo not found', 404, 'inReplyTo not found');
					}
					return x;
				})
				.catch(async err => {
					this.logger.warn(`Error in inReplyTo ${note.inReplyTo} - ${err.statusCode ?? err}`);
					throw err;
				})
			: null;

		let quote: MiNote | undefined | null = null;
		if (note._misskey_quote ?? note.quoteUrl) {
			const uris = unique([note._misskey_quote, note.quoteUrl].filter(x => x != null));
			const results = await Promise.all(uris.map(async (qUri): Promise<{ status: 'ok'; res: MiNote } | { status: 'permerror' | 'temperror' }> => {
				if (!/^https?:/.test(qUri)) return { status: 'permerror' };
				try {
					const res = await this.resolveNote(qUri, { resolver });
					if (res == null || (res.userHost === null && res.localOnly)) return { status: 'permerror' };
					return { status: 'ok', res };
				} catch (e) {
					return { status: (e instanceof StatusError && !e.isRetryable) ? 'permerror' : 'temperror' };
				}
			}));

			quote = results.filter((x): x is { status: 'ok'; res: MiNote } => x.status === 'ok').map(x => x.res).at(0);
			if (!quote && results.some(x => x.status === 'temperror')) throw new Error('quote resolve failed');
		}

		if (reply?.hasPoll && note.name) {
			const replyPoll = await this.pollsRepository.findOneByOrFail({ noteId: reply.id });
			const index = replyPoll.choices.findIndex(x => x === note.name);
			if (replyPoll.expiresAt && Date.now() > new Date(replyPoll.expiresAt).getTime()) {
				this.logger.warn(`vote to expired poll from AP: actor=${actor.username}@${actor.host}, note=${note.id}, choice=${note.name}`);
			} else if (index >= 0) {
				this.logger.info(`vote from AP: actor=${actor.username}@${actor.host}, note=${note.id}, choice=${note.name}`);
				try {
					await this.pollVoteService.vote(reply.id, [index], actor, [note.name]);
				} catch (err) {
					if (err instanceof ApiError) {
						const logFn = this.logger.warn ?? this.logger.info;
						logFn?.call(this.logger, `Skipped AP poll vote (${err.code}): actor=${actor.username}@${actor.host}, note=${note.id}, choice=${note.name}`);
						return null;
					}
					throw err;
				}
			}
			return null;
		}

		const apEmojis = await this.extractEmojiNames(note.tag, actor.host);
		const targetsLocalChannel = this.channelFederationService
			? (reply?.channelId != null
				|| [...getApIds(note.audience), ...getApIds(note.to), ...getApIds(note.cc)].some(u => this.channelFederationService!.parseLocalChannelIdFromUri(u) != null)
				|| toArray(note.tag ?? []).some(tag => tag?.type === 'Mention' && typeof tag.href === 'string' && this.channelFederationService!.parseLocalChannelIdFromUri(tag.href) != null))
			: false;
		const visibility = noteAudience.visibility === 'specified' && visibleUsers.length === 0 && typeof value === 'string' && !targetsLocalChannel
			? 'public'
			: noteAudience.visibility;
		const inboundChannel = this.channelFederationService
			? await this.channelFederationService.resolveTargetChannelForInboundNote(actor, note, reply, noteAudience.visibility)
			: null;

		try {
			const publishedAt = note.published ? new Date(note.published) : null;
			const rawUpdatedAt = typeof note.updated === 'string' ? new Date(note.updated) : null;
			const updatedAt = rawUpdatedAt && !Number.isNaN(rawUpdatedAt.getTime()) && (publishedAt == null || rawUpdatedAt.getTime() > publishedAt.getTime())
				? rawUpdatedAt
				: null;
			return await this.noteCreateService.create(actor, {
				createdAt: publishedAt,
				updatedAt,
				files,
				reply,
				renote: quote,
				name: note.name,
				cw,
				text,
				localOnly: false,
				visibility,
				visibleUsers,
				channel: inboundChannel,
				skipReplyChannelInheritance: true,
				apMentions,
				apMentionRawCount,
				apHashtags,
				apEmojis,
				poll,
				uri: note.id,
				url,
			}, silent);
		} catch (err: any) {
			if (err.name !== 'duplicated') throw err;
			this.logger.info('The note is already inserted while creating itself, reading again');
			const duplicate = await this.fetchNote(value);
			if (!duplicate) throw new Error('The note creation failed with duplication error even when there is no duplication');
			return duplicate;
		}
	}

	@bindThis
	public async updateNote(value: string | IObject, resolver?: Resolver, silent = false): Promise<string | undefined> {
		const uri = typeof value === 'string' ? value : value.id;
		if (uri == null) throw new Error('uri is null');
		if (uri.startsWith(`${this.config.url}/`)) throw new Error('uri points local');

		const unlock = await acquireApObjectLock(this.redisClient, uri);
		try {
			return await this.updateNoteLocked(value, uri, resolver, silent, unlock.assertOwned);
		} finally {
			await unlock();
		}
	}

	private async updateNoteLocked(
		value: string | IObject,
		_uri: string,
		resolver: Resolver | undefined,
		silent: boolean,
		assertLockOwned: () => Promise<void>,
	): Promise<string | undefined> {
		const registeredNote = await this.notesRepository.findOneBy({ uri: _uri });
		if (registeredNote === null) return 'skip: note is not registered';
		const originNote = await this.noteUpdateService.withHistory(registeredNote);
		const note = value as IPost;

		const updatedAt = typeof note.updated === 'string' ? new Date(note.updated) : null;
		if (updatedAt == null || Number.isNaN(updatedAt.getTime())) {
			throw new IdentifiableError(INVALID_NOTE_ID, 'invalid Note: updated timestamp is missing or malformed');
		}
		if (!note.attributedTo) {
			throw new IdentifiableError(INVALID_NOTE_ID, 'invalid Note: attributedTo is missing');
		}
		const actor = await this.apPersonService.resolvePerson(getOneApId(note.attributedTo), resolver) as MiRemoteUser;
		if (actor.id !== originNote.userId) {
			throw new IdentifiableError(INVALID_NOTE_ID, 'invalid Note: note author does not match the cached note owner');
		}
		const isPollNote = originNote.hasPoll && isQuestion(note) && this.apQuestionService != null;
		const questionWatermarkMs = isPollNote
			? (await this.apQuestionService.getQuestionWatermarkMs?.(originNote.id) ?? null)
			: null;
		if (questionWatermarkMs != null && updatedAt.getTime() < questionWatermarkMs) {
			return;
		}
		if (
			this.noteUpdateService.isUpdateAlreadyApplied(originNote, updatedAt)
			|| (questionWatermarkMs != null && updatedAt.getTime() === questionWatermarkMs)
		) {
			if (isPollNote) {
				await this.apQuestionService.updateQuestion(note, actor, resolver);
			}
			return;
		}

		const apHashtags = extractApHashtags(note.tag);
		const cw = note.summary || null;
		const text = this.extractNoteText(note);
		const trimmedText = text?.trim();
		const normText = trimmedText && trimmedText.length > 0 ? trimmedText.slice(0, DB_MAX_NOTE_TEXT_LENGTH) : null;
		const normCw = cw != null && cw.length > 0 ? cw : null;
		const apMentionRawCount = new Set(this.apMentionService.extractApMentionObjects(note.tag).map(x => x.href)).size;
		await this.noteUpdateService.assertMentionLimit(actor.id, apMentionRawCount);
		let prematchedAttachmentMeta: {
			files: MiDriveFile[];
			fileComments: Array<{ fileId: MiDriveFile['id']; comment: string | null }>;
			fileSensitives: Array<{ fileId: MiDriveFile['id']; isSensitive: boolean }>;
		} | undefined;
		if (isPollNote && Object.hasOwn(note, 'attachment')) {
			const rawAttachments = toArray(note.attachment);
			const originFileIds = originNote.fileIds ?? [];
			if (rawAttachments.length === 0 && originFileIds.length === 0) {
				prematchedAttachmentMeta = { files: [], fileComments: [], fileSensitives: [] };
			} else if (rawAttachments.length > 0 && rawAttachments.length === originFileIds.length && typeof this.notesRepository.manager?.getRepository === 'function') {
				const existingFiles = await this.notesRepository.manager.getRepository(MiDriveFile).findBy({ id: In(originFileIds) });
				const existingById = new Map(existingFiles.map(f => [f.id, f]));
				const orderedExisting: MiDriveFile[] = [];
				let allMatched = true;
				for (let i = 0; i < rawAttachments.length; i++) {
					const attach = rawAttachments[i];
					const existing = existingById.get(originFileIds[i]);
					if (!existing || !isDocument(attach) || typeof attach.url !== 'string' || (existing.uri !== attach.url && existing.url !== attach.url)) {
						allMatched = false;
						break;
					}
					const explicitSensitive = typeof attach.sensitive === 'boolean'
						? attach.sensitive
						: typeof note.sensitive === 'boolean'
							? note.sensitive
							: undefined;
					const rawComment = truncate(attach.name ?? undefined, DB_MAX_IMAGE_COMMENT_LENGTH) ?? null;
					const desiredComment = rawComment != null && rawComment !== existing.name && rawComment.length > 0 ? rawComment : null;
					if ((existing.comment ?? null) !== desiredComment || (explicitSensitive !== undefined && Boolean(existing.isSensitive) !== explicitSensitive)) {
						allMatched = false;
						break;
					}
					orderedExisting.push(existing);
				}
				if (allMatched) {
					prematchedAttachmentMeta = { files: orderedExisting, fileComments: [], fileSensitives: [] };
				}
			}
		}
		const attachmentDefinitelyUnchanged = !Object.hasOwn(note, 'attachment') || prematchedAttachmentMeta != null;
		const preliminaryEdit = !isPollNote
			|| normText !== (originNote.text ?? null)
			|| normCw !== (originNote.cw ?? null)
			|| !attachmentDefinitelyUnchanged;
		if (preliminaryEdit) {
			await this.noteUpdateService.assertHistoryLimit(actor, originNote);
		}

		const resolvedAttachmentMeta = prematchedAttachmentMeta ?? (Object.hasOwn(note, 'attachment') ? await this.resolveAttachmentsWithMeta(actor, note) : undefined);
		const files = resolvedAttachmentMeta?.files;
		const apEmojis = await this.extractEmojiNames(note.tag, actor.host);

		// eslint-disable-next-line no-param-reassign
		resolver ??= await this.apResolverService.createResolver();
		const hasAudience = Object.hasOwn(note, 'to') || Object.hasOwn(note, 'cc');
		const noteAudience = hasAudience ? await this.apAudienceService.parseAudience(actor, note.to, note.cc, resolver) : null;
		const apMentions = await this.apMentionService.extractApMentions(note.tag, resolver);
		const apPoll = isPollNote
			? await this.apQuestionService.extractPollFromQuestion(note, resolver).catch(() => undefined)
			: undefined;

		if (isPollNote) {
			const sameStringList = (a: readonly string[], b: readonly string[]) => (
				a.length === b.length && a.every((v, idx) => v === b[idx])
			);
			const sameStringSet = (a: readonly string[], b: readonly string[]) => (
				sameStringList([...new Set(a)].sort(), [...new Set(b)].sort())
			);
			const contentChanged = normText !== (originNote.text ?? null) || normCw !== (originNote.cw ?? null);
			const attachmentChanged = resolvedAttachmentMeta != null && (
				!sameStringList(resolvedAttachmentMeta.files.map(f => f.id), originNote.fileIds ?? [])
				|| resolvedAttachmentMeta.fileComments.length > 0
				|| resolvedAttachmentMeta.fileSensitives.length > 0
			);
			const normTags = [...new Set(apHashtags.filter(tag => Array.from(tag).length <= 128).map(normalizeTag))].slice(0, 32);
			const tagsChanged = !sameStringSet(normTags, originNote.tags ?? []);
			const rawCandidateAudience = {
				visibility: noteAudience?.visibility,
				visibleUserIds: noteAudience != null ? noteAudience.visibleUsers.map(u => u.id) : undefined,
			};
			const effectiveAudience = typeof this.noteUpdateService.resolveEffectiveRemoteAudience === 'function'
				? await this.noteUpdateService.resolveEffectiveRemoteAudience(actor, originNote, rawCandidateAudience, normCw, normText)
				: {
					visibility: rawCandidateAudience.visibility ?? originNote.visibility,
					visibleUserIds: rawCandidateAudience.visibleUserIds ?? originNote.visibleUserIds ?? [],
					mediaSilenced: Boolean(this.utilityService.isMediaSilencedHost?.(this.meta?.mediaSilencedHosts ?? [], actor.host)),
				};
			const normEmojis = effectiveAudience.mediaSilenced ? [] : apEmojis;
			const emojisChanged = !sameStringSet(normEmojis, originNote.emojis ?? []);
			const audienceChanged = effectiveAudience.visibility !== originNote.visibility
				|| !sameStringSet(effectiveAudience.visibleUserIds, originNote.visibleUserIds ?? []);
			const audienceIds = [...new Set([...effectiveAudience.visibleUserIds, ...(originNote.replyUserId && originNote.replyUserId !== actor.id ? [originNote.replyUserId] : [])])];
			const rawMentionIds = [...apMentions.map(u => u.id), ...audienceIds];
			const normMentionIds = effectiveAudience.visibility === 'specified'
				? rawMentionIds.filter(id => audienceIds.includes(id))
				: rawMentionIds;
			const mentionsChanged = !sameStringSet(normMentionIds, originNote.mentions ?? []);
			const existingPoll = typeof this.pollsRepository?.findOneBy === 'function'
				? await this.pollsRepository.findOneBy({ noteId: originNote.id })
				: null;
			const pollStructureChanged = existingPoll != null && apPoll != null && apPoll.choices.length >= 2 && (
				!sameStringList(existingPoll.choices, apPoll.choices)
				|| existingPoll.multiple !== apPoll.multiple
				|| (existingPoll.expiresAt?.getTime() ?? null) !== (apPoll.expiresAt?.getTime() ?? null)
			);
			if (!contentChanged && !attachmentChanged && !tagsChanged && !emojisChanged && !audienceChanged && !mentionsChanged && !pollStructureChanged) {
				await assertLockOwned();
				await this.apQuestionService.updateQuestion(note, actor, resolver);
				return undefined;
			}
			if (!preliminaryEdit) {
				await this.noteUpdateService.assertHistoryLimit(actor, originNote);
			}
		}

		await assertLockOwned();
		await this.noteUpdateService.update(actor, originNote, {
			files,
			...(resolvedAttachmentMeta && resolvedAttachmentMeta.fileComments.length > 0 ? { fileComments: resolvedAttachmentMeta.fileComments } : {}),
			...(resolvedAttachmentMeta && resolvedAttachmentMeta.fileSensitives.length > 0 ? { fileSensitives: resolvedAttachmentMeta.fileSensitives } : {}),
			cw,
			text,
			apHashtags,
			apEmojis,
			apMentions,
			apMentionRawCount,
			...(apPoll && apPoll.choices.length >= 2 ? {
				poll: {
					choices: apPoll.choices,
					multiple: apPoll.multiple,
					expiresAt: apPoll.expiresAt,
					votes: apPoll.votes,
				},
			} : {}),
			...(noteAudience != null ? {
				visibility: noteAudience.visibility,
				visibleUserIds: noteAudience.visibleUsers.map(u => u.id),
			} : {}),
			updatedAt,
		}, silent);
		if (isPollNote) {
			await this.apQuestionService.advanceQuestionWatermarkMs?.(originNote.id, updatedAt.getTime());
		}
		return undefined;
	}

	@bindThis
	public async resolveNote(value: string | IObject, options: { sentFrom?: URL; resolver?: Resolver } = {}): Promise<MiNote | null> {
		const uri = getApId(value);
		if (!this.utilityService.isFederationAllowedUri(uri)) throw new StatusError('blocked host', 451);

		const unlock = await acquireApObjectLock(this.redisClient, uri);
		try {
			const exist = await this.fetchNote(uri);
			if (exist) return exist;
			if (this.utilityService.isUriLocal(uri)) throw new StatusError('cannot resolve local note', 400, 'cannot resolve local note');

			const createFrom = options.sentFrom?.origin === new URL(uri).origin ? value : uri;
			return await this.createNote(createFrom, undefined, options.resolver, true);
		} finally {
			await unlock();
		}
	}

	@bindThis
	public async extractEmojis(tags: IObject | IObject[], host: string): Promise<MiEmoji[]> {
		// eslint-disable-next-line no-param-reassign
		host = this.utilityService.toPuny(host);

		const emojiTags = toArray(tags).filter(isEmoji).filter(tag => {
			const url = toSingle(tag.icon)?.url;
			const name = tag.name.replaceAll(':', '');
			return typeof url === 'string' && checkHttps(url) && name.length > 0 && [...name].length <= 128;
		});

		const existingEmojis = await this.emojisRepository.findBy({
			host,
			name: In(emojiTags.map(tag => tag.name.replaceAll(':', ''))),
		});

		return await Promise.all(emojiTags.map(async tag => {
			const name = tag.name.replaceAll(':', '');
			tag.icon = toSingle(tag.icon);
			const exists = existingEmojis.find(x => x.name === name);
			const license = tag._misskey_license?.freeText ?? null;

			if (exists) {
				if (exists.updatedAt == null || (tag.id != null && exists.uri == null) || new Date(tag.updated) > exists.updatedAt || tag.icon.url !== exists.originalUrl) {
					await this.emojisRepository.update({ host, name }, {
						uri: tag.id,
						originalUrl: tag.icon.url,
						publicUrl: tag.icon.url,
						updatedAt: new Date(),
						license,
					});
					const emoji = await this.emojisRepository.findOneBy({ host, name });
					if (emoji == null) throw new Error('emoji update failed');
					return emoji;
				}
				return exists;
			}

			this.logger.info(`register emoji host=${host}, name=${name}`);
			return await this.emojisRepository.insertOne({
				id: this.idService.gen(),
				host,
				name,
				uri: tag.id,
				originalUrl: tag.icon.url,
				publicUrl: tag.icon.url,
				updatedAt: new Date(),
				aliases: [],
				license,
			});
		}));
	}
}
