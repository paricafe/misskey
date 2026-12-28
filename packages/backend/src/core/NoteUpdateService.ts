/*
 * SPDX-FileCopyrightText: Nya Candy and NyaOne
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable, Inject, Optional } from '@nestjs/common';
import { In, IsNull } from 'typeorm';
import * as mfm from 'mfm-js';
import type { MiUser, MiLocalUser, MiRemoteUser } from '@/models/User.js';
import { MiNote } from '@/models/Note.js';
import { MiDriveFile } from '@/models/DriveFile.js';
import { MiPoll, MiPollVote } from '@/models/content-models.js';
import type {
	ChannelFollowingsRepository,
	ChannelsRepository,
	FollowingsRepository,
	NotesRepository,
	PollsRepository,
	PollVotesRepository,
	UserListMembershipsRepository,
	UsersRepository,
} from '@/models/_.js';
import { ChannelFederationService } from '@/core/ChannelFederationService.js';
import { FeaturedService } from '@/core/FeaturedService.js';
import { FanoutTimelineService, resolveNoteFanoutTargets, type FanoutTimelineName } from '@/core/FanoutTimelineService.js';
import { prepareStreamNote } from '@/core/note-stream-helper.js';
import { isDirectMessageNote } from '@/misc/is-direct-message-note.js';
import { isReply } from '@/misc/is-reply.js';
import { RelayService } from '@/core/RelayService.js';
import { FederatedInstanceService } from '@/core/FederatedInstanceService.js';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import { DB_MAX_NOTE_TEXT_LENGTH } from '@/const.js';
import type { Packed } from '@/misc/json-schema.js';
import { isQuote, isRenote } from '@/misc/is-renote.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { ApRendererService } from '@/core/activitypub/ApRendererService.js';
import { ApDeliverManagerService } from '@/core/activitypub/ApDeliverManagerService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { bindThis } from '@/decorators.js';
import { MetaService } from '@/core/MetaService.js';
import { SearchService } from '@/core/SearchService.js';
import { IdService } from '@/core/IdService.js';
import { trackPromise } from '@/misc/promise-tracker.js';
import { resolveNoteMentions } from '@/misc/resolve-note-mentions.js';
import { RemoteUserResolveService } from '@/core/RemoteUserResolveService.js';
import { RoleService } from '@/core/RoleService.js';
import { HashtagService } from '@/core/HashtagService.js';
import { NoteDeleteService } from '@/core/NoteDeleteService.js';
import { QueueService } from '@/core/QueueService.js';
import { extractHashtags } from '@/misc/extract-hashtags.js';
import { extractCustomEmojisFromMfm } from '@/misc/extract-custom-emojis-from-mfm.js';
import { UtilityService } from '@/core/UtilityService.js';
import { CustomEmojiService } from '@/core/CustomEmojiService.js';
import { DriveFileEntityService } from '@/core/entities/DriveFileEntityService.js';
import { awaitAll } from '@/misc/prelude/await-all.js';
import { IdentifiableError } from '@/misc/identifiable-error.js';
import { extractUrlsForKeyWordCheck } from '@/misc/extract-urls-for-keyword-check.js';
import { normalizeTag } from '@/misc/normalize-tag.js';

export const MAX_NOTE_HISTORY_REVISIONS = 100;
export const MAX_NOTE_HISTORY_BYTES = 1024 * 1024;
export const NOTE_HISTORY_LIMIT_ERROR_ID = '8a2c5b6f-8e2b-4f1d-a5d9-f2b96c5b0d34';
export const NOTE_PROHIBITED_WORDS_ERROR_ID = '689ee33f-f97c-479a-ac49-1b9f8140af99';
export const NOTE_SENSITIVE_WORDS_ERROR_ID = '3f0e7c8a-5b2d-4c1e-9a6f-8d4b2e7c1a90';
export const NOTE_NOT_FOUND_ERROR_ID = '512d8fe8-453e-463c-bf87-5b795293dc0c';
export const NOTE_NO_CONTENT_ERROR_ID = '238ea885-ef3d-489f-8a93-76b4709c3b5e';
export const NOTE_CANNOT_EDIT_RENOTE_ERROR_ID = 'a1b94f1c-4d23-4b88-9c10-2c3f6a7d8e11';
export const NOTE_TOO_MANY_MENTIONS_ERROR_ID = 'b7e34a90-2e12-4a61-8f5d-9b0c1d2e3f44';
export const NOTE_FILE_NOT_FOUND_ERROR_ID = 'c8d45b91-3f24-4c72-9a6e-1c0d2e3f4a55';
export const NOTE_RESTRICTED_BY_ROLE_ERROR_ID = 'd4f7c1a8-3b9e-4e5a-8c2d-6f1a9b3e5c72';
export const NOTE_CANNOT_CHANGE_VISIBILITY_ERROR_ID = 'e7a14c29-9b3d-4f6a-8c5e-1d2f3a4b5c6d';
export const NOTE_CANNOT_EDIT_POLL_ERROR_ID = 'f2c63d84-7a1e-4b9c-8e3f-5a1b9c2d4e6f';
export const NOTE_POLL_ALREADY_EXPIRED_ERROR_ID = '0c11c11e-0c8d-48e7-822c-76ccef660068';

const LOCAL_NARROW_RANK: Record<'public' | 'home' | 'followers', number> = {
	public: 3,
	home: 2,
	followers: 1,
};

export function canNarrowLocalNoteVisibility(
	current: MiNote['visibility'],
	next: MiNote['visibility'],
	channelId: MiNote['channelId'] | undefined,
): boolean {
	if (next === current) return true;
	if (current === 'specified' || next === 'specified') return false;
	if (channelId != null) return current === 'public' && next === 'home';
	return LOCAL_NARROW_RANK[next] < LOCAL_NARROW_RANK[current];
}

type Option = {
	updatedAt?: Date | null;
	text: string | null;
	files?: MiDriveFile[] | null;
	fileComments?: ReadonlyArray<{ fileId: MiDriveFile['id']; comment: string | null }>;
	fileSensitives?: ReadonlyArray<{ fileId: MiDriveFile['id']; isSensitive: boolean }>;
	cw: string | null;
	apHashtags?: string[] | null;
	apEmojis?: string[] | null;
	apMentions?: MiUser[];
	apMentionRawCount?: number;
	visibility?: MiNote['visibility'];
	visibleUserIds?: MiNote['visibleUserIds'];
	poll?: {
		choices: string[];
		multiple: boolean;
		expiresAt: Date | null;
		votes?: number[];
	};
};

type PollSnapshot = { poll?: NonNullable<Packed<'Note'>['poll']>; votersCount?: number };

export type NoteUpdatePreparation = Readonly<{
	noteId: MiNote['id'];
	sourceHistory: MiNote['history'];
	sourceUpdatedAt: MiNote['updatedAt'];
	history: NonNullable<MiNote['history']>;
}>;

@Injectable()
export class NoteUpdateService {
	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.notesRepository) private notesRepository: NotesRepository,
		@Inject(DI.pollsRepository) private pollsRepository: PollsRepository,
		@Inject(DI.pollVotesRepository) private pollVotesRepository: PollVotesRepository,
		private customEmojiService: CustomEmojiService,
		private driveFileEntityService: DriveFileEntityService,
		private userEntityService: UserEntityService,
		private noteEntityService: NoteEntityService,
		private globalEventService: GlobalEventService,
		private relayService: RelayService,
		private federatedInstanceService: FederatedInstanceService,
		private remoteUserResolveService: RemoteUserResolveService,
		private apRendererService: ApRendererService,
		private apDeliverManagerService: ApDeliverManagerService,
		private metaService: MetaService,
		private searchService: SearchService,
		private idService: IdService,
		private utilityService: UtilityService,
		@Optional() private roleService?: RoleService,
		@Optional() @Inject(DI.channelsRepository) private channelsRepository?: ChannelsRepository,
		@Optional() private channelFederationService?: ChannelFederationService,
		@Optional() private fanoutTimelineService?: FanoutTimelineService,
		@Optional() private hashtagService?: HashtagService,
		@Optional() @Inject(DI.followingsRepository) private followingsRepository?: FollowingsRepository,
		@Optional() @Inject(DI.userListMembershipsRepository) private userListMembershipsRepository?: UserListMembershipsRepository,
		@Optional() @Inject(DI.channelFollowingsRepository) private channelFollowingsRepository?: ChannelFollowingsRepository,
		@Optional() private noteDeleteService?: NoteDeleteService,
		@Optional() private queueService?: QueueService,
		@Optional() private featuredService?: FeaturedService,
	) {}

	async update(
		user: {
			id: MiUser['id'];
			uri: MiUser['uri'];
			host: MiUser['host'];
			isBot: MiUser['isBot'];
			requireSigninToViewContents?: MiUser['requireSigninToViewContents'];
			makeNotesFollowersOnlyBefore?: MiUser['makeNotesFollowersOnlyBefore'];
			makeNotesHiddenBefore?: MiUser['makeNotesHiddenBefore'];
		},
		note: MiNote,
		data: Option,
		quiet = false,
		_updater?: MiUser,
	): Promise<MiNote> {
		if (!data.updatedAt) throw new Error('update time is required');
		const updatedAt = data.updatedAt;

		this.assertNoteOwner(user, note);
		if (isRenote(note) && !isQuote(note)) throw new IdentifiableError(NOTE_CANNOT_EDIT_RENOTE_ERROR_ID, 'Cannot edit a pure renote');
		if (data.poll != null && !note.hasPoll) throw new IdentifiableError(NOTE_CANNOT_EDIT_POLL_ERROR_ID, 'Cannot add a poll to a non-poll note.');
		if (this.isUpdateAlreadyApplied(note, updatedAt)) return note;

		const trimmedText = data.text?.trim();
		const text = trimmedText && trimmedText.length > 0 ? trimmedText.slice(0, DB_MAX_NOTE_TEXT_LENGTH) : null;
		const cw = data.cw != null && data.cw.length > 0 ? data.cw : null;
		const pollChoicesForWords = data.poll?.choices ?? [];

		const meta = await this.metaService.fetch();
		if (meta.prohibitedWords.length > 0 && this.utilityService.isKeyWordIncluded(
			this.utilityService.concatNoteContentsForKeyWordCheck({
				cw,
				text,
				pollChoices: pollChoicesForWords,
				others: [
					...extractUrlsForKeyWordCheck(cw ?? ''),
					...extractUrlsForKeyWordCheck(text ?? ''),
					...pollChoicesForWords.flatMap(choice => extractUrlsForKeyWordCheck(choice)),
				],
			}),
			meta.prohibitedWords,
		)) {
			throw new IdentifiableError(NOTE_PROHIBITED_WORDS_ERROR_ID, 'Note contains prohibited words');
		}
		if (user.host == null && data.visibility !== undefined && !canNarrowLocalNoteVisibility(note.visibility, data.visibility, note.channelId)) {
			throw new IdentifiableError(NOTE_CANNOT_CHANGE_VISIBILITY_ERROR_ID, 'Note visibility can only be narrowed.');
		}
		const targetVisibilityForWords = data.visibility ?? note.visibility;
		const sensitiveWordsTarget = cw ?? text ?? '';
		const hasSensitiveWords = meta.sensitiveWords.length > 0 &&
			this.utilityService.isKeyWordIncluded([sensitiveWordsTarget, ...extractUrlsForKeyWordCheck(sensitiveWordsTarget)].join('\n'), meta.sensitiveWords);
		if (user.host == null && targetVisibilityForWords === 'public' && hasSensitiveWords) {
			throw new IdentifiableError(NOTE_SENSITIVE_WORDS_ERROR_ID, 'Public note contains sensitive words');
		}
		const remoteSilenced = user.host != null && Array.isArray(meta.silencedHosts) && this.utilityService.isSilencedHost(meta.silencedHosts, user.host);
		const remoteMediaSilenced = user.host != null && Array.isArray(meta.mediaSilencedHosts) && this.utilityService.isMediaSilencedHost(meta.mediaSilencedHosts, user.host);
		const userPolicies = this.roleService != null ? await this.roleService.getUserPolicies(user.id) : null;
		const disallowPublicByRole = user.host != null && userPolicies?.canPublicNote === false;
		const alwaysMarkNsfw = userPolicies?.alwaysMarkNsfw === true;
		if (user.host == null && alwaysMarkNsfw && data.fileSensitives?.some(entry => !entry.isSensitive)) {
			throw new IdentifiableError(NOTE_RESTRICTED_BY_ROLE_ERROR_ID, 'Cannot unmark sensitive flag due to role policy.');
		}
		const clampRemotePublic = (
			candidate: { visibility: MiNote['visibility']; visibleUserIds: MiNote['visibleUserIds'] },
			channelId: MiNote['channelId'],
		): { visibility: MiNote['visibility']; visibleUserIds: MiNote['visibleUserIds'] } =>
			this.clampRemoteVisibility(user, candidate, channelId, { hasSensitiveWords, disallowPublicByRole, remoteSilenced });

		const pollChoices = data.poll?.choices ?? (
			note.hasPoll && (!data.apHashtags || !data.apEmojis || data.apMentions == null)
				? (await this.pollsRepository.findOneByOrFail({ noteId: note.id })).choices
				: []
		);
		let tags = data.apHashtags;
		let emojis = data.apEmojis;
		const parsedTokens = (!tags || !emojis || data.apMentions == null)
			? [text, cw, ...pollChoices].flatMap(v => v ? mfm.parse(v) : [])
			: [];
		if (!tags || !emojis) {
			tags = data.apHashtags ?? extractHashtags(parsedTokens);
			emojis = data.apEmojis ?? extractCustomEmojisFromMfm(parsedTokens);
		}
		if (this.utilityService.isMediaSilencedHost(meta.mediaSilencedHosts, user.host)) emojis = [];
		tags = [...new Set(tags.filter(tag => Array.from(tag).length <= 128).map(normalizeTag))].slice(0, 32);

		const { visibility: nextVisibility, visibleUserIds: nextVisibleUserIds } = clampRemotePublic(
			await this.resolveUpdatedAudience(note, data),
			note.channelId,
		);
		let mentionedUsers = data.apMentions ?? await resolveNoteMentions(user.host, parsedTokens, this.remoteUserResolveService.resolveUser);
		const audienceIds = [...new Set([...(nextVisibleUserIds ?? []), ...(note.replyUserId && note.replyUserId !== user.id ? [note.replyUserId] : [])])];
		const missingAudienceIds = audienceIds.filter(id => !mentionedUsers.some(u => u.id === id));
		if (missingAudienceIds.length > 0) mentionedUsers.push(...await this.usersRepository.findBy({ id: In(missingAudienceIds) }));
		if (nextVisibility === 'specified') mentionedUsers = mentionedUsers.filter(u => audienceIds.includes(u.id));

		const dedupedMentioned = [...new Map(mentionedUsers.map(u => [u.id, u])).values()];
		await this.assertMentionLimit(user.id, Math.max(dedupedMentioned.length, data.apMentionRawCount ?? 0));
		const mentions = dedupedMentioned.map(u => u.id);
		const mentionedRemoteUsers = JSON.stringify(dedupedMentioned.filter(u => u.host != null).map(u => ({ uri: u.uri, username: u.username, host: u.host })));

		const result = await this.notesRepository.manager.transaction(async em => {
			const repo = em.getRepository(MiNote);
			const lockedRow = await repo.findOne({ where: { id: note.id }, lock: { mode: 'pessimistic_write' } });
			if (lockedRow == null) throw new IdentifiableError(NOTE_NOT_FOUND_ERROR_ID, 'note is not registered');

			const lockedNote = await this.withHistory({ ...note, ...lockedRow }, repo);
			this.assertNoteOwner(user, lockedNote);
			if (isRenote(lockedNote) && !isQuote(lockedNote)) throw new IdentifiableError(NOTE_CANNOT_EDIT_RENOTE_ERROR_ID, 'Cannot edit a pure renote');
			if (data.poll != null && !lockedNote.hasPoll) throw new IdentifiableError(NOTE_CANNOT_EDIT_POLL_ERROR_ID, 'Cannot add a poll to a non-poll note.');
			if (user.host == null && data.visibility !== undefined && !canNarrowLocalNoteVisibility(lockedNote.visibility, data.visibility, lockedNote.channelId)) {
				throw new IdentifiableError(NOTE_CANNOT_CHANGE_VISIBILITY_ERROR_ID, 'Note visibility can only be narrowed.');
			}
			if (this.isUpdateAlreadyApplied(lockedNote, updatedAt)) {
				return {
					updatedNote: lockedNote,
					changed: false,
					hadFiles: lockedNote.fileIds.length > 0,
					previousTags: lockedNote.tags,
					previousVisibility: lockedNote.visibility,
					updatedPoll: undefined as Packed<'Note'>['poll'] | undefined,
					pollVotesReset: false,
					pollExpiresAtChanged: false,
				};
			}

			const fileIds = data.files === undefined ? [...lockedNote.fileIds] : data.files?.map(f => f.id) ?? [];
			const attachedFileTypes = data.files === undefined ? [...(lockedNote.attachedFileTypes ?? [])] : data.files?.map(f => f.type) ?? [];
			if ((text == null || text.length === 0) && fileIds.length === 0 && !lockedNote.hasPoll) {
				throw new IdentifiableError(NOTE_NO_CONTENT_ERROR_ID, 'Note must have text, files, or a poll');
			}
			if (data.fileComments?.some(entry => !fileIds.includes(entry.fileId))) {
				throw new IdentifiableError(NOTE_FILE_NOT_FOUND_ERROR_ID, 'Some files are not found.');
			}
			if (data.fileSensitives?.some(entry => !fileIds.includes(entry.fileId))) {
				throw new IdentifiableError(NOTE_FILE_NOT_FOUND_ERROR_ID, 'Some files are not found.');
			}

			const txPollsRepo = em.getRepository(MiPoll);
			const txPollVotesRepo = em.getRepository(MiPollVote);

			let existingPoll: MiPoll | null = null;
			let choicesChanged = false;
			let multipleChanged = false;
			let expiresAtChanged = false;
			if (data.poll != null) {
				existingPoll = await txPollsRepo.findOne({ where: { noteId: lockedNote.id }, lock: { mode: 'pessimistic_write' } });
				if (existingPoll == null) {
					throw new IdentifiableError(NOTE_CANNOT_EDIT_POLL_ERROR_ID, 'Cannot add a poll to a non-poll note.');
				}
				choicesChanged = existingPoll.choices.length !== data.poll.choices.length
					|| existingPoll.choices.some((choice, idx) => choice !== data.poll!.choices[idx]);
				multipleChanged = existingPoll.multiple !== data.poll.multiple;
				expiresAtChanged = (existingPoll.expiresAt?.getTime() ?? null) !== (data.poll.expiresAt?.getTime() ?? null);
				if (
					user.host == null
					&& (choicesChanged || multipleChanged || expiresAtChanged)
					&& data.poll.expiresAt != null
					&& data.poll.expiresAt.getTime() <= Date.now()
				) {
					throw new IdentifiableError(NOTE_POLL_ALREADY_EXPIRED_ERROR_ID, 'Poll expiration must be future time');
				}
			}

			const { history } = await this.prepareUpdate(user, lockedNote, txPollsRepo, txPollVotesRepo);
			if (data.fileComments?.length) {
				const filesRepo = em.getRepository(MiDriveFile);
				for (const entry of data.fileComments) {
					const upd = await filesRepo.update({ id: entry.fileId, userId: user.id }, { comment: entry.comment });
					if (upd?.affected === 0) throw new IdentifiableError(NOTE_FILE_NOT_FOUND_ERROR_ID, 'Some files are not found.');
				}
			}
			if (data.fileSensitives?.length) {
				const filesRepo = em.getRepository(MiDriveFile);
				for (const entry of data.fileSensitives) {
					if (!entry.isSensitive && user.host != null) {
						if (alwaysMarkNsfw || remoteMediaSilenced) continue;
						const matchedFile = data.files?.find(f => f.id === entry.fileId);
						if (matchedFile?.maybeSensitive && meta.setSensitiveFlagAutomatically) continue;
					}
					const upd = await filesRepo.update({ id: entry.fileId, userId: user.id }, { isSensitive: entry.isSensitive });
					if (upd?.affected === 0) throw new IdentifiableError(NOTE_FILE_NOT_FOUND_ERROR_ID, 'Some files are not found.');
				}
			}

			const resolvedAudience = data.visibility !== undefined || data.visibleUserIds !== undefined || (
				user.host != null && lockedNote.visibility === 'public' && (hasSensitiveWords || remoteSilenced || disallowPublicByRole)
			)
				? clampRemotePublic(await this.resolveUpdatedAudience(lockedNote, data), lockedNote.channelId)
				: null;
			const patch = {
				updatedAt, fileIds, history: [...history], cw, text, tags, emojis, mentions, mentionedRemoteUsers,
				...(resolvedAudience != null ? {
					visibility: resolvedAudience.visibility,
					visibleUserIds: resolvedAudience.visibleUserIds,
				} : {}),
			};
			await repo.update({ id: lockedNote.id }, {
				...patch,
				...(data.files !== undefined ? { attachedFileTypes } : {}),
			});
			let updatedPoll: Packed<'Note'>['poll'] | undefined;
			let pollVotesReset = false;
			if (lockedNote.hasPoll && data.poll != null && existingPoll != null) {
				const resetVotes = choicesChanged || multipleChanged;
				const nextVotes = resetVotes
					? (user.host != null && data.poll.votes?.length === data.poll.choices.length
						? [...data.poll.votes]
						: Array<number>(data.poll.choices.length).fill(0))
					: (user.host != null && data.poll.votes?.length === existingPoll.choices.length
						? [...data.poll.votes]
						: [...existingPoll.votes]);
				const votesChanged = existingPoll.votes.length !== nextVotes.length
					|| existingPoll.votes.some((v, idx) => v !== nextVotes[idx]);
				const visibilityPatch = resolvedAudience != null && resolvedAudience.visibility !== lockedNote.visibility
					? { noteVisibility: resolvedAudience.visibility }
					: {};
				if (resetVotes) {
					await txPollVotesRepo.delete?.({ noteId: lockedNote.id });
					pollVotesReset = true;
				}
				const pollChanged = choicesChanged || multipleChanged || expiresAtChanged || votesChanged;
				if (pollChanged || Object.keys(visibilityPatch).length > 0) {
					await txPollsRepo.update?.({ noteId: lockedNote.id }, {
						...(choicesChanged ? { choices: data.poll.choices } : {}),
						...(multipleChanged ? { multiple: data.poll.multiple } : {}),
						...(expiresAtChanged ? { expiresAt: data.poll.expiresAt } : {}),
						...(resetVotes || votesChanged ? { votes: nextVotes } : {}),
						...visibilityPatch,
					});
				}
				if (pollChanged) {
					updatedPoll = {
						multiple: data.poll.multiple,
						expiresAt: data.poll.expiresAt?.toISOString() ?? null,
						choices: data.poll.choices.map((choiceText, idx) => ({
							text: choiceText,
							votes: nextVotes[idx] ?? 0,
							isVoted: false,
						})),
					};
				}
			} else if (lockedNote.hasPoll && resolvedAudience != null && resolvedAudience.visibility !== lockedNote.visibility) {
				await txPollsRepo.update?.({ noteId: lockedNote.id }, { noteVisibility: resolvedAudience.visibility }).catch(() => {});
			}
			return {
				updatedNote: { ...lockedNote, ...patch, attachedFileTypes },
				changed: true,
				hadFiles: lockedNote.fileIds.length > 0,
				previousTags: lockedNote.tags,
				previousVisibility: lockedNote.visibility,
				updatedPoll,
				pollVotesReset,
				pollExpiresAtChanged: expiresAtChanged,
			};
		});

		if (!result.changed) return result.updatedNote;
		const updatedNote = result.updatedNote;
		const isSearchIndexable = (updatedNote.text != null || updatedNote.cw != null) && ['home', 'public'].includes(updatedNote.visibility);
		if (!isSearchIndexable) this.searchService.unindexNote?.(updatedNote);
		else this.searchService.indexNote(updatedNote);

		if (this.hashtagService && (updatedNote.visibility === 'public' || updatedNote.visibility === 'home')) {
			const wasPublicOrHome = result.previousVisibility === 'public' || result.previousVisibility === 'home';
			const addedTags = wasPublicOrHome
				? updatedNote.tags.filter(tag => !result.previousTags.includes(tag))
				: updatedNote.tags;
			if (addedTags.length > 0) {
				void this.hashtagService.updateHashtags(user, addedTags).catch(() => {});
			}
		}

		const hasFiles = updatedNote.fileIds.length > 0;
		if (meta.enableFanoutTimeline && this.fanoutTimelineService) {
			if (result.previousVisibility !== updatedNote.visibility) {
				await this.pruneNarrowedFanoutTimelines(user, updatedNote, result.previousVisibility).catch(() => {});
			}
			if (result.hadFiles !== hasFiles) {
				await this.syncWithFilesFanoutTimelines(user, updatedNote, hasFiles, meta).catch(() => {});
			}
		}
		if (result.previousVisibility !== updatedNote.visibility) {
			await this.cleanupUnauthorizedPureRenotes(updatedNote, result.previousVisibility).catch(() => {});
			if (this.featuredService) {
				if (updatedNote.visibility !== 'public') {
					await Promise.all([
						this.featuredService.removeGlobalNoteFromRanking(updatedNote.id).catch(() => {}),
						this.featuredService.removePerUserNoteFromRanking(updatedNote.userId, updatedNote.id).catch(() => {}),
					]);
				}
				if (updatedNote.channelId != null && updatedNote.visibility !== 'public' && updatedNote.visibility !== 'home') {
					await this.featuredService.removeInChannelNoteFromRanking(updatedNote.channelId, updatedNote.id).catch(() => {});
				}
			}
		}
		if (
			result.pollExpiresAtChanged
			&& data.poll?.expiresAt != null
			&& this.queueService?.endedPollNotificationQueue
		) {
			const delay = Math.max(0, data.poll.expiresAt.getTime() - Date.now());
			const week = 3600 * 24 * 7;
			void this.queueService.endedPollNotificationQueue.add(updatedNote.id, {
				noteId: updatedNote.id,
				expiresAt: data.poll.expiresAt.getTime(),
			}, {
				delay,
				removeOnComplete: { age: week, count: 30 },
				removeOnFail: { age: week, count: 100 },
			}).catch(() => {});
		}

		if (!quiet) {
			const baseStreamNote = await prepareStreamNote(
				updatedNote,
				{ idService: this.idService, usersRepository: this.usersRepository },
				user as unknown as Partial<MiUser>,
			);
			const streamNote = {
				...baseStreamNote,
				previousVisibility: result.previousVisibility,
			};
			this.globalEventService.publishNoteStream(streamNote, 'updated', await awaitAll({
				fileIds: updatedNote.fileIds,
				files: this.driveFileEntityService.packManyByIds(updatedNote.fileIds),
				cw: updatedNote.cw,
				text: updatedNote.text ?? '',
				updatedAt: updatedNote.updatedAt!.toISOString(),
				visibility: updatedNote.visibility,
				tags: updatedNote.tags.length > 0 ? updatedNote.tags : undefined,
				emojis: updatedNote.userHost != null ? this.customEmojiService.populateEmojis(updatedNote.emojis, updatedNote.userHost) : undefined,
				...(result.updatedPoll != null ? {
					poll: result.updatedPoll,
					pollVotesReset: result.pollVotesReset,
				} : {}),
			}));
			if (this.userEntityService.isLocalUser(user) && !updatedNote.localOnly) {
				const content = this.apRendererService.addContext(this.apRendererService.renderUpdateNote(await this.apRendererService.renderNote(updatedNote, false), updatedNote));
				trackPromise(this.deliverToConcerned(user, updatedNote, content, result.previousVisibility).catch(() => {}));
			}
		}
		return updatedNote;
	}

	async assertMentionLimit(userId: MiUser['id'], mentionCount: number): Promise<void> {
		if (this.roleService == null || mentionCount <= 0) return;
		const policies = await this.roleService.getUserPolicies(userId);
		if (mentionCount > policies.mentionLimit) throw new IdentifiableError(NOTE_TOO_MANY_MENTIONS_ERROR_ID, 'Too many mentions');
	}

	private resolveNoteBaselineMs(note: Pick<MiNote, 'updatedAt'> & { id?: unknown }): number | null {
		if (note.updatedAt != null) return note.updatedAt.getTime();
		if (typeof note.id === 'string' && typeof this.idService?.parse === 'function') {
			try {
				const parsedMs = this.idService.parse(note.id).date.getTime();
				if (Number.isFinite(parsedMs) && parsedMs > 0) return parsedMs;
			} catch {
			}
		}
		return null;
	}

	isUpdateAlreadyApplied(note: Pick<MiNote, 'history' | 'updatedAt'> & { id?: unknown }, updatedAt: Date): boolean {
		const baselineMs = this.resolveNoteBaselineMs(note);
		return (baselineMs != null && updatedAt.getTime() <= baselineMs) ||
			(note.history?.some(rev => rev.createdAt === updatedAt.toISOString()) ?? false);
	}

	async withHistory<T extends Pick<MiNote, 'id'>>(note: T, notesRepository: Pick<NotesRepository, 'findOne'> = this.notesRepository): Promise<T & Pick<MiNote, 'history'>> {
		const row = await notesRepository.findOne({ where: { id: note.id }, select: { id: true, history: true } });
		return { ...note, history: row?.history ?? null };
	}

	private clampRemoteVisibility(
		user: { host: MiUser['host'] },
		candidate: { visibility: MiNote['visibility']; visibleUserIds: MiNote['visibleUserIds'] },
		channelId: MiNote['channelId'],
		flags: { hasSensitiveWords: boolean; disallowPublicByRole: boolean; remoteSilenced: boolean },
	): { visibility: MiNote['visibility']; visibleUserIds: MiNote['visibleUserIds'] } {
		if (user.host == null || candidate.visibility !== 'public') return candidate;
		if (flags.hasSensitiveWords) return { visibility: 'home', visibleUserIds: [] };
		if (flags.disallowPublicByRole) return { visibility: channelId != null ? 'home' : 'followers', visibleUserIds: [] };
		if (flags.remoteSilenced) return { visibility: 'home', visibleUserIds: [] };
		return candidate;
	}

	async resolveEffectiveRemoteAudience(
		user: { id: MiUser['id']; host: MiUser['host'] },
		note: Pick<MiNote, 'channelId' | 'visibility' | 'visibleUserIds'>,
		candidate: { visibility?: MiNote['visibility']; visibleUserIds?: MiNote['visibleUserIds'] },
		cw: string | null,
		text: string | null,
	): Promise<{ visibility: MiNote['visibility']; visibleUserIds: MiNote['visibleUserIds']; mediaSilenced: boolean }> {
		const meta = await this.metaService.fetch();
		const sensitiveWordsTarget = cw ?? text ?? '';
		const hasSensitiveWords = meta.sensitiveWords.length > 0 &&
			this.utilityService.isKeyWordIncluded([sensitiveWordsTarget, ...extractUrlsForKeyWordCheck(sensitiveWordsTarget)].join('\n'), meta.sensitiveWords);
		const remoteSilenced = user.host != null && Array.isArray(meta.silencedHosts) && this.utilityService.isSilencedHost(meta.silencedHosts, user.host);
		const remoteMediaSilenced = user.host != null && Array.isArray(meta.mediaSilencedHosts) && this.utilityService.isMediaSilencedHost(meta.mediaSilencedHosts, user.host);
		const userPolicies = this.roleService != null ? await this.roleService.getUserPolicies(user.id) : null;
		const disallowPublicByRole = user.host != null && userPolicies?.canPublicNote === false;
		const resolved = await this.resolveUpdatedAudience(note, candidate);
		const clamped = this.clampRemoteVisibility(user, resolved, note.channelId, { hasSensitiveWords, disallowPublicByRole, remoteSilenced });
		return { ...clamped, mediaSilenced: remoteMediaSilenced };
	}

	async assertHistoryLimit(
		user: { id: MiUser['id'] },
		note: Pick<MiNote, 'id' | 'userId' | 'history' | 'updatedAt' | 'cw' | 'text' | 'fileIds' | 'tags' | 'visibility' | 'visibleUserIds' | 'hasPoll'> & Partial<Pick<MiNote, 'mentions' | 'emojis'>>,
	): Promise<void> {
		this.assertNoteOwner(user, note);
		const history = note.history ?? [];
		if (history.length >= MAX_NOTE_HISTORY_REVISIONS) {
			throw new IdentifiableError(NOTE_HISTORY_LIMIT_ERROR_ID, 'Note edit history limit exceeded.');
		}
		const syntheticRevision = {
			createdAt: (note.updatedAt ?? new Date(0)).toISOString(),
			cw: note.cw ?? null,
			text: note.text ?? null,
			mentions: [],
			fileIds: note.fileIds ?? [],
			files: [],
			sensitive: false,
			emojis: [],
			emojiUrls: {},
			renoteId: null,
			visibility: note.visibility ?? 'public',
			...(note.visibility === 'specified' ? { visibleUserIds: note.visibleUserIds ?? [] } : {}),
		};
		const projectedBytes = Buffer.byteLength(JSON.stringify([...history, syntheticRevision]), 'utf8');
		if (projectedBytes > MAX_NOTE_HISTORY_BYTES) {
			throw new IdentifiableError(NOTE_HISTORY_LIMIT_ERROR_ID, 'Note edit history limit exceeded.');
		}
		const marginBytes = 4096
			+ (note.fileIds?.length ?? 0) * 4096
			+ (note.mentions?.length ?? 0) * 256
			+ (note.emojis?.length ?? 0) * 256;
		if (projectedBytes + marginBytes > MAX_NOTE_HISTORY_BYTES) {
			await this.prepareUpdate(user, note as MiNote);
		}
	}

	async prepareUpdate(
		user: { id: MiUser['id'] },
		note: MiNote,
		pollsRepository: Pick<PollsRepository, 'findOneByOrFail'> = this.pollsRepository,
		pollVotesRepository: Pick<PollVotesRepository, 'createQueryBuilder'> = this.pollVotesRepository,
	): Promise<NoteUpdatePreparation> {
		this.assertNoteOwner(user, note);
		const oldRevision = await this.snapshotRevision(user, note, pollsRepository, pollVotesRepository);
		const history = [...(note.history || []), oldRevision];
		if (history.length > MAX_NOTE_HISTORY_REVISIONS || Buffer.byteLength(JSON.stringify(history), 'utf8') > MAX_NOTE_HISTORY_BYTES) {
			throw new IdentifiableError(NOTE_HISTORY_LIMIT_ERROR_ID, 'Note edit history limit exceeded.');
		}
		return { noteId: note.id, sourceHistory: note.history, sourceUpdatedAt: note.updatedAt, history };
	}

	private assertNoteOwner(user: { id: MiUser['id'] }, note: Pick<MiNote, 'userId'>): void {
		if (user.id !== note.userId) throw new Error('note author does not match the cached note owner');
	}

	private async pruneNarrowedFanoutTimelines(
		user: { id: MiUser['id'] },
		updatedNote: MiNote,
		previousVisibility: MiNote['visibility'],
	): Promise<void> {
		if (!this.fanoutTimelineService) return;
		const toRemove = new Set<FanoutTimelineName>();
		if (previousVisibility === 'public' && updatedNote.visibility !== 'public') {
			toRemove.add('localTimeline');
			toRemove.add('localTimelineWithFiles');
			toRemove.add('localTimelineWithReplies');
			if (updatedNote.replyUserId != null && updatedNote.replyUserHost == null) {
				toRemove.add(`localTimelineWithReplyTo:${updatedNote.replyUserId}`);
			}
			if (updatedNote.channelId != null) {
				const [channelFollowings, authorFollowings] = await Promise.all([
					this.channelFollowingsRepository
						? this.channelFollowingsRepository.createQueryBuilder('cf')
							.innerJoin('user', 'u', 'u.id = cf."followerId"')
							.select('cf."followerId"', 'followerId')
							.where('cf."followeeId" = :channelId', { channelId: updatedNote.channelId })
							.andWhere('u.host IS NULL')
							.getRawMany<{ followerId: string }>()
						: Promise.resolve([]),
					this.followingsRepository
						? this.followingsRepository.find({
							where: { followeeId: user.id, followerHost: IsNull(), isFollowerHibernated: false },
							select: { followerId: true },
						})
						: Promise.resolve([]),
				]);
				const channelFollowerIds = new Set(channelFollowings.map(cf => cf.followerId));
				const candidateHomeIds = [
					...(updatedNote.userHost == null ? [user.id] : []),
					...authorFollowings.map(f => f.followerId),
				];
				for (const uid of candidateHomeIds) {
					if (!channelFollowerIds.has(uid)) {
						toRemove.add(`homeTimeline:${uid}`);
						toRemove.add(`homeTimelineWithFiles:${uid}`);
					}
				}
			}
		}

		if (updatedNote.channelId == null && (updatedNote.visibility === 'followers' || updatedNote.visibility === 'specified')) {
			const [followings, memberships] = await Promise.all([
				this.followingsRepository
					? this.followingsRepository.find({
						where: { followeeId: user.id, followerHost: IsNull(), isFollowerHibernated: false },
						select: { followerId: true },
					})
					: Promise.resolve([]),
				this.userListMembershipsRepository
					? this.userListMembershipsRepository.find({
						where: { userId: user.id },
						select: { userListId: true, userListUserId: true },
					})
					: Promise.resolve([]),
			]);
			if (updatedNote.visibility === 'followers') {
				const followerIds = new Set(followings.map(f => f.followerId));
				for (const m of memberships) {
					if (m.userListUserId !== user.id && !followerIds.has(m.userListUserId)) {
						toRemove.add(`userListTimeline:${m.userListId}`);
						toRemove.add(`userListTimelineWithFiles:${m.userListId}`);
					}
				}
			} else {
				const allowedRecipients = new Set([user.id, ...updatedNote.visibleUserIds]);
				for (const f of followings) {
					if (!allowedRecipients.has(f.followerId)) {
						toRemove.add(`homeTimeline:${f.followerId}`);
						toRemove.add(`homeTimelineWithFiles:${f.followerId}`);
					}
				}
				for (const m of memberships) {
					if (!allowedRecipients.has(m.userListUserId)) {
						toRemove.add(`userListTimeline:${m.userListId}`);
						toRemove.add(`userListTimelineWithFiles:${m.userListId}`);
					}
				}
			}
		}

		if (toRemove.size === 0) return;
		await Promise.all([...toRemove].map(tl => this.fanoutTimelineService!.remove(tl, updatedNote.id)));
	}

	private async cleanupUnauthorizedPureRenotes(
		updatedNote: MiNote,
		previousVisibility: MiNote['visibility'],
	): Promise<void> {
		if (typeof this.notesRepository.find !== 'function') return;
		const demotedToHome = previousVisibility === 'public' && updatedNote.visibility === 'home';
		const narrowedToPrivate = (previousVisibility === 'public' || previousVisibility === 'home')
			&& (updatedNote.visibility === 'followers' || updatedNote.visibility === 'specified');
		if (!demotedToHome && !narrowedToPrivate) {
			return;
		}
		const renotes = await this.notesRepository.find({
			where: {
				renoteId: updatedNote.id,
				replyId: IsNull(),
				text: IsNull(),
				cw: IsNull(),
				hasPoll: false,
			},
		});
		const pureRenotes = renotes.filter(r => r.fileIds.length === 0);
		if (pureRenotes.length === 0) return;
		if (demotedToHome) {
			const publicPureRenotes = pureRenotes.filter(r => r.visibility === 'public');
			if (publicPureRenotes.length === 0) return;
			const publicIds = publicPureRenotes.map(r => r.id);
			await this.notesRepository.update?.({ id: In(publicIds) }, { visibility: 'home' });
			if (this.fanoutTimelineService) {
				await Promise.all(publicIds.flatMap(id => [
					this.fanoutTimelineService!.remove('localTimeline', id),
					this.fanoutTimelineService!.remove('localTimelineWithFiles', id),
					this.fanoutTimelineService!.remove('localTimelineWithReplies', id),
				]));
			}
			return;
		}
		if (!this.noteDeleteService) return;
		const unauthorized = pureRenotes.filter(r => (
			updatedNote.visibility === 'specified'
			|| r.userId !== updatedNote.userId
			|| r.visibility !== 'followers'
			|| r.channelId != null
		));
		if (unauthorized.length === 0) return;
		const authorIds = [...new Set(unauthorized.map(r => r.userId))];
		const authors = await this.usersRepository.findBy({ id: In(authorIds) });
		const authorById = new Map(authors.map(u => [u.id, u]));
		for (const renote of unauthorized) {
			const renoteAuthor = authorById.get(renote.userId);
			if (renoteAuthor) {
				await this.noteDeleteService.delete(renoteAuthor, renote).catch(() => {});
			}
		}
	}

	private async syncWithFilesFanoutTimelines(
		user: { id: MiUser['id'] },
		updatedNote: MiNote,
		hasFiles: boolean,
		meta: {
			perLocalUserUserTimelineCacheMax: number;
			perRemoteUserUserTimelineCacheMax: number;
			perUserHomeTimelineCacheMax: number;
			perUserListTimelineCacheMax?: number;
		},
	): Promise<void> {
		if (!this.fanoutTimelineService) return;
		const tls = new Map<FanoutTimelineName, number>();
		const userTlBase = updatedNote.userHost == null ? meta.perLocalUserUserTimelineCacheMax : meta.perRemoteUserUserTimelineCacheMax;
		const userTlMax = Math.max(1, Math.floor(userTlBase / 2));
		const homeMax = Math.max(1, Math.floor(meta.perUserHomeTimelineCacheMax / 2));
		const listMax = Math.max(1, Math.floor((meta.perUserListTimelineCacheMax ?? meta.perUserHomeTimelineCacheMax) / 2));

		if (updatedNote.channelId != null) {
			const broadcastPublic = updatedNote.visibility === 'public';
			const [channelFollowings, authorFollowings] = await Promise.all([
				this.channelFollowingsRepository
					? this.channelFollowingsRepository.createQueryBuilder('cf')
						.innerJoin('user', 'u', 'u.id = cf."followerId"')
						.select('cf."followerId"', 'followerId')
						.where('cf."followeeId" = :channelId', { channelId: updatedNote.channelId })
						.andWhere('u.host IS NULL')
						.getRawMany<{ followerId: string }>()
					: Promise.resolve([]),
				broadcastPublic && this.followingsRepository
					? this.followingsRepository.find({
						where: { followeeId: user.id, followerHost: IsNull(), isFollowerHibernated: false },
						select: { followerId: true, withReplies: true },
					})
					: Promise.resolve([]),
			]);
			const targets = resolveNoteFanoutTargets({
				note: updatedNote,
				authorId: user.id,
				channelFollowerIds: channelFollowings.map(cf => cf.followerId),
				followings: authorFollowings,
			});
			for (const uid of targets.homeUserIds) {
				tls.set(`homeTimelineWithFiles:${uid}`, homeMax);
			}
			if (targets.includeLocalTimeline && !isReply(updatedNote)) {
				tls.set('localTimelineWithFiles', 500);
			}
		} else if (!isDirectMessageNote(updatedNote)) {
			const [followings, rawMemberships] = await Promise.all([
				this.followingsRepository
					? this.followingsRepository.find({
						where: { followeeId: user.id, followerHost: IsNull(), isFollowerHibernated: false },
						select: { followerId: true, withReplies: true },
					})
					: Promise.resolve([]),
				this.userListMembershipsRepository
					? this.userListMembershipsRepository.find({
						where: { userId: user.id },
						select: { userListId: true, userListUserId: true, withReplies: true },
					})
					: Promise.resolve([]),
			]);
			const targets = resolveNoteFanoutTargets({
				note: updatedNote,
				authorId: user.id,
				followings,
				memberships: rawMemberships,
			});
			for (const uid of targets.homeUserIds) {
				tls.set(`homeTimelineWithFiles:${uid}`, homeMax);
			}
			for (const listId of targets.userListIds) {
				tls.set(`userListTimelineWithFiles:${listId}`, listMax);
			}
			if (!isReply(updatedNote)) {
				tls.set(`userTimelineWithFiles:${user.id}`, userTlMax);
				if (targets.includeLocalTimeline) {
					tls.set('localTimelineWithFiles', 500);
				}
			}
		}

		if (tls.size === 0) return;
		await Promise.all([...tls.entries()].map(([name, max]) => (
			hasFiles
				? this.fanoutTimelineService!.upsert(name, updatedNote.id, max)
				: this.fanoutTimelineService!.remove(name, updatedNote.id)
		)));
	}

	private async snapshotRevision(
		user: { id: MiUser['id'] },
		note: MiNote,
		pollsRepository: Pick<PollsRepository, 'findOneByOrFail'> = this.pollsRepository,
		pollVotesRepository: Pick<PollVotesRepository, 'createQueryBuilder'> = this.pollVotesRepository,
	): Promise<NonNullable<MiNote['history']>[number]> {
		const [packed, pollSnapshot] = await Promise.all([
			this.noteEntityService.pack(note, user, { detail: false, skipHide: true }),
			this.snapshotPoll(note, pollsRepository, pollVotesRepository),
		]);
		const files = (packed.files ?? []).map(f => ({ ...f, properties: { ...f.properties } }));
		const emojiUrls = packed.emojis == null && note.userHost == null
			? this.snapshotLocalEmojiUrls(note.emojis, await this.customEmojiService.localEmojisCache.fetch())
			: { ...(packed.emojis ?? {}) };

		return {
			createdAt: (note.updatedAt || this.idService.parse(note.id).date).toISOString(),
			cw: note.cw, text: note.text, mentions: [...note.mentions], fileIds: [...note.fileIds], files,
			sensitive: files.some(f => f.isSensitive) || packed.channel?.isSensitive === true,
			emojis: [...note.emojis], emojiUrls,
			...(pollSnapshot.poll == null ? {} : { poll: pollSnapshot.poll }),
			...(pollSnapshot.votersCount == null ? {} : { pollVotersCount: pollSnapshot.votersCount }),
			renoteId: note.renoteId,
			visibility: note.visibility,
			...(note.visibility === 'specified' ? { visibleUserIds: [...note.visibleUserIds] } : {}),
		};
	}

	private snapshotLocalEmojiUrls(names: readonly string[], localEmojis: ReadonlyMap<string, { publicUrl: string; originalUrl: string }>): Record<string, string> {
		return Object.fromEntries(names.flatMap(name => {
			const emoji = localEmojis.get(name);
			const url = emoji?.publicUrl || emoji?.originalUrl;
			return url == null ? [] : [[name, url]];
		}));
	}

	private async snapshotPoll(
		note: Pick<MiNote, 'id' | 'hasPoll'>,
		pollsRepository: Pick<PollsRepository, 'findOneByOrFail'> = this.pollsRepository,
		pollVotesRepository: Pick<PollVotesRepository, 'createQueryBuilder'> = this.pollVotesRepository,
	): Promise<PollSnapshot> {
		if (!note.hasPoll) return {};
		const poll = await pollsRepository.findOneByOrFail({ noteId: note.id });
		const snapshot: PollSnapshot = {
			poll: {
				multiple: poll.multiple,
				expiresAt: poll.expiresAt?.toISOString() ?? null,
				choices: poll.choices.map((text, index) => ({ text, votes: poll.votes[index] ?? 0, isVoted: false })),
			},
		};
		if (poll.multiple) {
			const row = await pollVotesRepository.createQueryBuilder('vote')
				.select('COUNT(DISTINCT vote."userId")', 'count')
				.where('vote."noteId" = :noteId', { noteId: note.id })
				.getRawOne<{ count: number | string }>();
			const votersCount = Number(row?.count ?? 0);
			if (Number.isSafeInteger(votersCount) && votersCount >= 0) snapshot.votersCount = votersCount;
		}
		return snapshot;
	}

	private async resolveUpdatedAudience(
		note: Pick<MiNote, 'channelId' | 'visibility' | 'visibleUserIds'>,
		data: Pick<Option, 'visibility' | 'visibleUserIds'>,
	): Promise<{ visibility: MiNote['visibility']; visibleUserIds: MiNote['visibleUserIds'] }> {
		let visibility = data.visibility ?? note.visibility;
		let visibleUserIds = data.visibleUserIds ?? note.visibleUserIds;
		if (note.channelId == null) return { visibility, visibleUserIds };

		// Never widen legacy followers/specified channel notes to home/public,
		// while still honoring audience narrowing (removing recipients or followers -> specified).
		if (note.visibility === 'specified') {
			if ((data.visibility === undefined || data.visibility === 'specified') && data.visibleUserIds !== undefined) {
				const allowed = new Set(note.visibleUserIds);
				return {
					visibility: 'specified',
					visibleUserIds: [...new Set(data.visibleUserIds.filter(id => allowed.has(id)))],
				};
			}
			return {
				visibility: 'specified',
				visibleUserIds: [...note.visibleUserIds],
			};
		}
		if (note.visibility === 'followers') {
			if (data.visibility === 'specified') {
				return {
					visibility: 'specified',
					visibleUserIds: [...new Set(data.visibleUserIds ?? [])],
				};
			}
			return {
				visibility: 'followers',
				visibleUserIds: [],
			};
		}

		if (data.visibility !== undefined) {
			if (visibility !== 'public' && visibility !== 'home') {
				visibility = note.visibility;
			}
			if (visibility === 'public') {
				const channel = this.channelsRepository
					? await this.channelsRepository.findOne({ where: { id: note.channelId }, select: { id: true, broadcastToPublicTimeline: true } })
					: null;
				if (!channel?.broadcastToPublicTimeline) visibility = 'home';
			}
		}
		if (visibility !== 'specified') {
			visibleUserIds = [];
		}
		return { visibility, visibleUserIds };
	}

	private addRemoteRecipients(dm: ReturnType<ApDeliverManagerService['createDeliverManager']>, users: MiUser[]) {
		for (const u of users) {
			if (this.userEntityService.isRemoteUser(u)) dm.addDirectRecipe(u as MiRemoteUser);
		}
	}

	private async addRemoteReply(dm: ReturnType<ApDeliverManagerService['createDeliverManager']>, note: MiNote) {
		if (note.replyUserId != null && note.replyUserHost != null) {
			const u = await this.usersRepository.findOneBy({ id: note.replyUserId });
			if (u && this.userEntityService.isRemoteUser(u)) dm.addDirectRecipe(u);
		}
	}

	private async addRemoteReplyAndRenote(dm: ReturnType<ApDeliverManagerService['createDeliverManager']>, note: MiNote) {
		for (const [id, host] of [[note.replyUserId, note.replyUserHost], [note.renoteUserId, note.renoteUserHost]] as const) {
			if (id != null && host != null) {
				const u = await this.usersRepository.findOneBy({ id });
				if (u && this.userEntityService.isRemoteUser(u)) dm.addDirectRecipe(u);
			}
		}
	}

	@bindThis
	private async deliverToConcerned(
		user: { id: MiLocalUser['id']; host: null },
		note: MiNote,
		noteActivity: any,
		previousVisibility: MiNote['visibility'] = note.visibility,
	) {
		const dm = this.apDeliverManagerService.createDeliverManager(user, noteActivity);

		if (note.visibility === 'specified') {
			if (note.visibleUserIds == null) throw new Error('invalid param');
			const allowedIds = [...new Set([...note.visibleUserIds, ...(note.replyUserId != null && note.replyUserId !== user.id ? [note.replyUserId] : [])])];
			if (allowedIds.length > 0) this.addRemoteRecipients(dm, await this.usersRepository.findBy({ id: In(allowedIds) }));
		} else if (note.visibility === 'followers') {
			if (note.mentions.length > 0) this.addRemoteRecipients(dm, await this.usersRepository.findBy({ id: In([...new Set(note.mentions)]) }));
			await this.addRemoteReply(dm, note);
		} else {
			const legacyRevisions = (note.history ?? []).filter(rev => rev.mentions == null);
			const tokens = legacyRevisions.flatMap(rev => [rev.text, rev.cw].flatMap(t => t ? mfm.parse(t) : []));
			const mentionedUsers = await resolveNoteMentions(user.host, tokens, this.remoteUserResolveService.resolveUser);
			const mentionIds = new Set([...note.mentions, ...(note.history ?? []).flatMap(rev => rev.mentions ?? [])]);
			const prevIds = [...mentionIds].filter(id => !mentionedUsers.some(u => u.id === id));
			if (prevIds.length > 0) mentionedUsers.push(...await this.usersRepository.findBy({ id: In(prevIds) }));
			this.addRemoteRecipients(dm, mentionedUsers);
			await this.addRemoteReplyAndRenote(dm, note);
		}

		if (['public', 'home', 'followers'].includes(note.visibility) && (note.channelId == null || note.visibility === 'public' || (previousVisibility === 'public' && note.visibility === 'home'))) {
			dm.addFollowersRecipe();
		}
		if (note.channelId != null && (note.visibility === 'public' || note.visibility === 'home') && this.channelFederationService) {
			dm.addInboxes(await this.channelFederationService.collectFederatedChannelInboxes(note.channelId));
		}
		if (note.visibility === 'public' || (previousVisibility === 'public' && note.visibility === 'home')) {
			this.relayService.deliverToRelays(user, noteActivity);
		}
		trackPromise(dm.execute());
	}
}
