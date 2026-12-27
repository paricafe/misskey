/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { In } from 'typeorm';
import { MAX_USER_EMOJIS } from '@/const.js';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { CacheService } from '@/core/CacheService.js';
import { IdService } from '@/core/IdService.js';
import { ReactionsBufferingService, type BufferedReactions } from '@/core/ReactionsBufferingService.js';
import type { CustomEmojiService } from '@/core/CustomEmojiService.js';
import type { ReactionService } from '@/core/ReactionService.js';
import { isQuotePacked, isRenotePacked } from '@/misc/is-renote.js';
import { canTokenReadDirectMessages, isDirectMessageNote } from '@/misc/is-direct-message-note.js';
import type { Packed } from '@/misc/json-schema.js';
import { DebounceLoader } from '@/misc/loader.js';
import { awaitAll } from '@/misc/prelude/await-all.js';
import { shouldHideNoteByTime } from '@/misc/should-hide-note-by-time.js';
import type {
	ChannelsRepository,
	FollowingsRepository,
	MiChannel,
	MiMeta,
	MiNote,
	MiPoll,
	MiPollVote,
	MiUser,
	NoteReactionsRepository,
	NotesRepository,
	PollsRepository,
	PollVotesRepository,
	UsersRepository,
} from '@/models/_.js';
import type { DriveFileEntityService } from './DriveFileEntityService.js';
import type { UserEntityService } from './UserEntityService.js';
import { indexBy, isoIdDate, nullIfEntityNotFound, packUsersToMap } from './entity-helpers.js';

const MAX_RENOTE_DETAIL_DEPTH = 2;

function isPureRenote(note: MiNote): note is MiNote & { renoteId: MiNote['id']; renote: MiNote } {
	return note.renote != null && note.reply == null && note.text == null && note.cw == null
		&& (note.fileIds == null || note.fileIds.length === 0) && !note.hasPoll;
}

type PendingMyReactionWaiter = { resolve: (value: string | undefined) => void; reject: (error: unknown) => void };

type NotePackHint = {
	bufferedReactions: Map<MiNote['id'], BufferedReactions> | null;
	myReactions: Map<MiNote['id'], string | null>;
	packedFiles: Map<MiNote['fileIds'][number], Packed<'DriveFile'> | null>;
	packedUsers: Map<MiUser['id'], Packed<'UserLite'>>;
	polls?: Map<MiNote['id'], MiPoll>;
	myVotes?: Map<MiNote['id'], MiPollVote[]>;
	channels?: Map<MiChannel['id'], MiChannel | null>;
	missingEmojiKeys?: ReadonlySet<string>;
	threadRoots?: Map<MiNote['id'], MiNote | null>;
	myFollowings?: Record<string, unknown> | null;
	myBlocked?: ReadonlySet<string> | null;
};

@Injectable()
export class NoteEntityService implements OnModuleInit {
	private userEntityService: UserEntityService;
	private driveFileEntityService: DriveFileEntityService;
	private cacheService: CacheService;
	private customEmojiService: CustomEmojiService;
	private reactionService: ReactionService;
	private reactionsBufferingService: ReactionsBufferingService;
	private idService: IdService;
	private noteLoader = new DebounceLoader(this.findNoteOrFail);
	#pendingMyReactionBatches = new Map<MiNote['id'], Map<MiUser['id'], PendingMyReactionWaiter[]>>();

	constructor(
		private moduleRef: ModuleRef,
		@Inject(DI.meta) private meta: MiMeta,
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.notesRepository) private notesRepository: NotesRepository,
		@Inject(DI.followingsRepository) private followingsRepository: FollowingsRepository,
		@Inject(DI.pollsRepository) private pollsRepository: PollsRepository,
		@Inject(DI.pollVotesRepository) private pollVotesRepository: PollVotesRepository,
		@Inject(DI.noteReactionsRepository) private noteReactionsRepository: NoteReactionsRepository,
		@Inject(DI.channelsRepository) private channelsRepository: ChannelsRepository,
	) {}

	onModuleInit() {
		this.userEntityService = this.moduleRef.get('UserEntityService');
		this.driveFileEntityService = this.moduleRef.get('DriveFileEntityService');
		this.cacheService = this.moduleRef.get('CacheService');
		this.customEmojiService = this.moduleRef.get('CustomEmojiService');
		this.reactionService = this.moduleRef.get('ReactionService');
		this.reactionsBufferingService = this.moduleRef.get('ReactionsBufferingService');
		this.idService = this.moduleRef.get('IdService');
	}

	private populateEmojis(names: string[], host: string | null, missingKeys?: ReadonlySet<string>) {
		if (names.length === 0) return {};
		return missingKeys && missingKeys.size > 0
			? this.customEmojiService.populateEmojis(names, host, missingKeys)
			: this.customEmojiService.populateEmojis(names, host);
	}

	private decodeReactionEmojiNames(reactions: Record<string, number>): string[] {
		const keys = Object.keys(reactions);
		if (keys.length === 0) return [];
		return keys
			.filter(x => x.startsWith(':') && x.includes('@') && !x.includes('@.'))
			.map(x => this.reactionService.decodeReaction(x).reaction.replaceAll(':', ''));
	}

	@bindThis
	private treatVisibility(packedNote: Packed<'Note'>): Packed<'Note'>['visibility'] {
		if ((packedNote.visibility === 'public' || packedNote.visibility === 'home')
			&& shouldHideNoteByTime(packedNote.user.makeNotesFollowersOnlyBefore, packedNote.createdAt)) {
			packedNote.visibility = 'followers';
		}
		return packedNote.visibility;
	}

	@bindThis
	public async shouldHideNote(
		packedNote: Packed<'Note'>,
		meId: MiUser['id'] | null,
		myFollowings?: Record<string, unknown> | null,
		myBlocked?: ReadonlySet<string> | null,
	): Promise<boolean> {
		if (meId === packedNote.userId) return false;
		if (
			meId == null && (
				this.meta.ugcVisibilityForVisitor === 'none'
				|| (this.meta.ugcVisibilityForVisitor === 'local' && packedNote.user.host != null)
				|| packedNote.user.requireSigninToViewContents
			)
		) return true;
		if (shouldHideNoteByTime(packedNote.user.makeNotesHiddenBefore, packedNote.createdAt)) return true;
		if (meId != null && (myBlocked != null || this.cacheService?.userBlockedCache != null)) {
			const blockedSet = myBlocked ?? await this.cacheService.userBlockedCache.fetch(meId);
			if (blockedSet.has(packedNote.userId)) return true;
		}
		if (packedNote.visibility === 'specified') return meId == null || !packedNote.visibleUserIds!.some(id => meId === id);
		if (packedNote.visibility === 'followers') {
			if (meId == null) return true;
			if (packedNote.reply && meId === packedNote.reply.userId) return false;
			if (packedNote.mentions?.some(id => meId === id)) return false;
			const followings = myFollowings ?? await this.cacheService.userFollowingsCache.fetch(meId);
			return !Object.hasOwn(followings, packedNote.userId);
		}
		return false;
	}

	@bindThis
	public hideNote(packedNote: Packed<'Note'>): void {
		packedNote.visibleUserIds = undefined;
		packedNote.fileIds = [];
		packedNote.files = [];
		packedNote.text = null;
		packedNote.poll = undefined;
		packedNote.hasPoll = undefined;
		packedNote.cw = null;
		packedNote.tags = undefined;
		packedNote.mentions = undefined;
		packedNote.emojis = undefined;
		packedNote.history = undefined;
		packedNote.updatedAt = undefined;
		packedNote.clippedCount = undefined;
		packedNote.reactionAndUserPairCache = undefined;
		packedNote.reactions = {};
		packedNote.reactionEmojis = {};
		packedNote.reactionCount = 0;
		packedNote.myReaction = undefined;
		packedNote.isHidden = true;
	}

	private buildPollSync(poll: MiPoll, meId: MiUser['id'] | null, prefetchedVotes: MiPollVote[]) {
		const choices = poll.choices.map((c, i) => ({ text: c, votes: poll.votes[i], isVoted: false }));
		if (meId) {
			for (const vote of poll.multiple ? prefetchedVotes : prefetchedVotes.slice(0, 1)) {
				choices[vote.choice].isVoted = true;
			}
		}
		return { multiple: poll.multiple, expiresAt: poll.expiresAt?.toISOString() ?? null, choices };
	}

	@bindThis
	private async populatePoll(note: Pick<MiNote, 'id'>, meId: MiUser['id'] | null, _hint_?: Pick<NotePackHint, 'polls' | 'myVotes'>) {
		const poll = _hint_?.polls?.get(note.id) ?? await this.pollsRepository.findOneByOrFail({ noteId: note.id });
		const prefetchedVotes = meId ? _hint_?.myVotes?.get(note.id) : undefined;
		if (!meId || prefetchedVotes != null) return this.buildPollSync(poll, meId, prefetchedVotes ?? []);
		const votes = poll.multiple
			? await this.pollVotesRepository.findBy({ userId: meId, noteId: note.id })
			: ((v) => (v ? [v] : []))(await this.pollVotesRepository.findOneBy({ userId: meId, noteId: note.id }));
		return this.buildPollSync(poll, meId, votes);
	}

	@bindThis
	public async withMyPollVotes(note: Packed<'Note'>, meId: MiUser['id'] | null): Promise<Packed<'Note'>> {
		const [poll, renote, reply] = await Promise.all([
			note.poll ? this.populatePoll(note, meId) : note.poll,
			note.renote ? this.withMyPollVotes(note.renote, meId) : note.renote,
			note.reply ? this.withMyPollVotes(note.reply, meId) : note.reply,
		]);
		return poll === note.poll && renote === note.renote && reply === note.reply ? note : { ...note, poll, renote, reply };
	}

	#loadMyReactionBatched(noteId: MiNote['id'], meId: MiUser['id']): Promise<string | undefined> {
		let byUser = this.#pendingMyReactionBatches.get(noteId);
		const shouldSchedule = byUser == null;
		if (!byUser) {
			byUser = new Map();
			this.#pendingMyReactionBatches.set(noteId, byUser);
		}
		let waiters = byUser.get(meId);
		if (!waiters) {
			waiters = [];
			byUser.set(meId, waiters);
		}
		const promise = new Promise<string | undefined>((resolve, reject) => waiters!.push({ resolve, reject }));
		if (shouldSchedule) queueMicrotask(() => { void this.#flushMyReactionBatch(noteId); });
		return promise;
	}

	async #flushMyReactionBatch(noteId: MiNote['id']): Promise<void> {
		const byUser = this.#pendingMyReactionBatches.get(noteId);
		if (byUser == null) return;
		this.#pendingMyReactionBatches.delete(noteId);
		const userIds = [...byUser.keys()];
		try {
			if (userIds.length === 1) {
				const r = await this.noteReactionsRepository.findOneBy({ userId: userIds[0], noteId });
				const converted = r ? this.reactionService.convertLegacyReaction(r.reaction) : undefined;
				for (const w of byUser.get(userIds[0])!) w.resolve(converted);
				return;
			}
			const reactions = await this.noteReactionsRepository.findBy({ noteId, userId: In(userIds) });
			const byUserId = new Map(reactions.map(r => [r.userId, this.reactionService.convertLegacyReaction(r.reaction)]));
			for (const [userId, waiters] of byUser) {
				const converted = byUserId.get(userId);
				for (const w of waiters) w.resolve(converted);
			}
		} catch (error) {
			for (const waiters of byUser.values()) for (const w of waiters) w.reject(error);
		}
	}

	@bindThis
	public async populateMyReaction(
		note: { id: MiNote['id']; reactions: MiNote['reactions']; reactionAndUserPairCache?: MiNote['reactionAndUserPairCache'] },
		meId: MiUser['id'],
		_hint_?: { myReactions: Map<MiNote['id'], string | null> },
	) {
		if (_hint_?.myReactions.has(note.id)) {
			const reaction = _hint_.myReactions.get(note.id);
			return reaction ? this.reactionService.convertLegacyReaction(reaction) : undefined;
		}
		const reactionsCount = Object.values(note.reactions).reduce((a, b) => a + b, 0);
		if (reactionsCount === 0) return undefined;
		if (note.reactionAndUserPairCache && reactionsCount <= note.reactionAndUserPairCache.length) {
			const pair = note.reactionAndUserPairCache.find(p => p.startsWith(meId));
			return pair ? this.reactionService.convertLegacyReaction(pair.split('/')[1]) : undefined;
		}
		if (this.idService.parse(note.id).date.getTime() + 2000 > Date.now()) return undefined;
		return this.#loadMyReactionBatched(note.id, meId);
	}

	@bindThis
	public async withMyRenoteReaction(note: Packed<'Note'>, meId: MiUser['id'] | null): Promise<Packed<'Note'>> {
		if (meId == null || !isRenotePacked(note) || isQuotePacked(note) || note.renote == null || Object.keys(note.renote.reactions).length === 0) return note;
		const myReaction = await this.populateMyReaction(note.renote, meId);
		return { ...note, renote: { ...note.renote, myReaction } };
	}

	@bindThis
	public async isVisibleForMe(note: MiNote, meId: MiUser['id'] | null): Promise<boolean> {
		if (note.visibility === 'specified') return meId != null && (meId === note.userId || note.visibleUserIds.some(id => meId === id));
		if (note.visibility === 'followers') {
			if (meId == null) return false;
			if (meId === note.userId || (note.replyUserId && meId === note.replyUserId) || note.mentions?.some(id => meId === id)) return true;
			const [isFollowing, user] = await Promise.all([
				this.followingsRepository.exists({ where: { followeeId: note.userId, followerId: meId } }),
				this.usersRepository.findOneByOrFail({ id: meId }),
			]);
			return isFollowing || (note.userHost != null && user.host != null);
		}
		if (meId != null && (await this.cacheService.userBlockedCache.fetch(meId)).has(note.userId)) return false;
		return true;
	}

	@bindThis
	public async packAttachedFiles(fileIds: MiNote['fileIds'], packedFiles: Map<MiNote['fileIds'][number], Packed<'DriveFile'> | null>): Promise<Packed<'DriveFile'>[]> {
		const missingIds = fileIds.filter(id => !packedFiles.has(id));
		if (missingIds.length) {
			for (const [k, v] of await this.driveFileEntityService.packManyByIdsMap(missingIds)) packedFiles.set(k, v);
		}
		return fileIds.map(id => packedFiles.get(id)).filter((x): x is Packed<'DriveFile'> => x != null);
	}

	private packAttachedFilesSync(fileIds: MiNote['fileIds'], packedFiles: Map<MiNote['fileIds'][number], Packed<'DriveFile'> | null>): Packed<'DriveFile'>[] | null {
		const result: Packed<'DriveFile'>[] = [];
		for (const id of fileIds) {
			if (!packedFiles.has(id)) return null;
			const file = packedFiles.get(id);
			if (file != null) result.push(file);
		}
		return result;
	}

	private stripInternalHistoryFields(
		rev: NonNullable<MiNote['history']>[number],
	): NonNullable<Packed<'Note'>['history']>[number] {
		const { visibility: _visibility, visibleUserIds: _visibleUserIds, ...publicRev } = rev;
		return publicRev;
	}

	private async filterVisibleHistory(
		rawHistory: MiNote['history'],
		note: Pick<MiNote, 'userId' | 'replyUserId'>,
		packed: Packed<'Note'>,
		meId: MiUser['id'] | null,
		skipHide: boolean,
		myFollowings?: Record<string, unknown> | null,
	): Promise<Packed<'Note'>['history']> {
		if (rawHistory == null) return rawHistory;
		if (skipHide || (meId != null && meId === note.userId)) {
			return rawHistory.map(rev => this.stripInternalHistoryFields(rev));
		}

		let loadedFollowings: Record<string, unknown> | null | undefined = myFollowings;
		const getFollowings = async (): Promise<Record<string, unknown>> => {
			if (loadedFollowings != null) return loadedFollowings;
			if (meId == null) return {};
			loadedFollowings = await this.cacheService.userFollowingsCache.fetch(meId);
			return loadedFollowings;
		};

		const followersOnlyByTime = shouldHideNoteByTime(packed.user.makeNotesFollowersOnlyBefore, packed.createdAt);
		const visible: NonNullable<Packed<'Note'>['history']> = [];
		for (const rev of rawHistory) {
			let revVisibility = rev.visibility;
			if ((revVisibility === 'public' || revVisibility === 'home') && followersOnlyByTime) {
				revVisibility = 'followers';
			}

			let allowed = false;
			if (revVisibility == null) {
				// Legacy snapshots predating per-revision audience metadata:
				// hide on specified notes (cannot prove prior recipient membership),
				// require follower/reply/revision-mention proof on followers notes,
				// and preserve visibility on public/home notes.
				if (packed.visibility === 'public' || packed.visibility === 'home') {
					allowed = true;
				} else if (packed.visibility === 'followers' && meId != null) {
					allowed = (note.replyUserId != null && meId === note.replyUserId)
						|| (rev.mentions?.includes(meId) ?? false)
						|| Object.hasOwn(await getFollowings(), note.userId);
				}
			} else if (revVisibility === 'public' || revVisibility === 'home') {
				allowed = true;
			} else if (revVisibility === 'specified') {
				allowed = meId != null && (rev.visibleUserIds?.includes(meId) ?? false);
			} else if (revVisibility === 'followers' && meId != null) {
				allowed = (note.replyUserId != null && meId === note.replyUserId)
					|| (rev.mentions?.includes(meId) ?? false)
					|| Object.hasOwn(await getFollowings(), note.userId);
			}

			if (allowed) {
				visible.push(this.stripInternalHistoryFields(rev));
			}
		}
		return visible;
	}

	@bindThis
	public async pack(
		src: MiNote['id'] | MiNote,
		me?: { id: MiUser['id'] } | null,
		options?: { detail?: boolean; skipHide?: boolean; withReactionAndUserPairCache?: boolean; withHistory?: boolean; _depth_?: number; _hint_?: NotePackHint },
	): Promise<Packed<'Note'>> {
		const opts = Object.assign({ detail: true, skipHide: false, withReactionAndUserPairCache: false }, options);
		const meId = me ? me.id : null;
		const depth = opts._depth_ ?? 0;
		const note = typeof src === 'object' ? src : await this.noteLoader.load(src);
		const host = note.userHost;

		const bufferedReactions = opts._hint_?.bufferedReactions?.get(note.id)
			?? (this.meta.enableReactionsBuffering ? await this.reactionsBufferingService.get(note.id) : undefined);
		const deltas = bufferedReactions ? this.reactionsBufferingService.getDeltas(note, bufferedReactions) : {};
		const reactions = this.reactionService.convertLegacyReactions(this.reactionsBufferingService.mergeReactions(note.reactions, deltas));
		const reactionAndUserPairCache = bufferedReactions ? this.reactionsBufferingService.getPairs(note, bufferedReactions) : note.reactionAndUserPairCache;
		const text = note.name && (note.url ?? note.uri) ? `【${note.name}】\n${(note.text ?? '').trim()}\n\n${note.url ?? note.uri}` : note.text;

		const channel = note.channelId
			? note.channel ?? (opts._hint_?.channels?.has(note.channelId) ? (opts._hint_.channels.get(note.channelId) ?? null) : await this.channelsRepository.findOneBy({ id: note.channelId }))
			: null;

		const reactionEmojiNames = this.decodeReactionEmojiNames(reactions);
		let reactionCount = 0;
		for (const k in reactions) reactionCount += reactions[k];

		const packedFiles = opts._hint_?.packedFiles;
		const packedUsers = opts._hint_?.packedUsers;
		const missingEmojiKeys = opts._hint_?.missingEmojiKeys;
		const threadRootId = opts.detail && note.replyId != null && note.threadId != null && note.threadId !== note.replyId ? note.threadId : null;
		const threadRootHintMap = opts._hint_?.threadRoots;

		const filesField = note.fileIds.length === 0
			? []
			: packedFiles != null
				? (this.packAttachedFilesSync(note.fileIds, packedFiles) ?? this.packAttachedFiles(note.fileIds, packedFiles))
				: this.driveFileEntityService.packManyByIds(note.fileIds);

		const hintPoll = opts.detail && note.hasPoll ? opts._hint_?.polls?.get(note.id) : undefined;
		const hintMyVotes = opts.detail && note.hasPoll && meId ? opts._hint_?.myVotes?.get(note.id) : undefined;
		const pollField = opts.detail && note.hasPoll
			? (hintPoll != null && (!meId || hintMyVotes !== undefined) ? this.buildPollSync(hintPoll, meId, hintMyVotes ?? []) : this.populatePoll(note, meId, opts._hint_))
			: undefined;

		let myReactionField: Promise<string | undefined> | string | undefined;
		const includeMyReaction = Boolean(opts.detail && meId && Object.keys(reactions).length > 0);
		if (includeMyReaction) {
			if (opts._hint_?.myReactions.has(note.id)) {
				const raw = opts._hint_.myReactions.get(note.id);
				myReactionField = raw ? this.reactionService.convertLegacyReaction(raw) : undefined;
			} else {
				myReactionField = this.populateMyReaction({ id: note.id, reactions, reactionAndUserPairCache }, meId!, opts._hint_);
			}
		}

		const subPackOpts = (detail: boolean, nextDepth = depth) => ({
			detail, skipHide: opts.skipHide, withReactionAndUserPairCache: opts.withReactionAndUserPairCache, _depth_: nextDepth, _hint_: opts._hint_,
		});

		const packed: Packed<'Note'> = await awaitAll({
			id: note.id,
			createdAt: isoIdDate(this.idService, note.id),
			updatedAt: note.updatedAt?.toISOString(),
			userId: note.userId,
			user: packedUsers?.get(note.userId) ?? this.userEntityService.pack(note.user ?? note.userId, me),
			text,
			cw: note.cw,
			visibility: note.visibility,
			localOnly: note.localOnly,
			reactionAcceptance: note.reactionAcceptance,
			visibleUserIds: note.visibility === 'specified' ? note.visibleUserIds : undefined,
			renoteCount: note.renoteCount,
			repliesCount: note.repliesCount,
			reactionCount,
			reactions,
			reactionEmojis: this.populateEmojis(reactionEmojiNames, host, missingEmojiKeys),
			reactionAndUserPairCache: opts.withReactionAndUserPairCache ? reactionAndUserPairCache : undefined,
			emojis: host != null ? this.populateEmojis(note.emojis, host, missingEmojiKeys) : undefined,
			tags: note.tags.length > 0 ? note.tags : undefined,
			fileIds: note.fileIds,
			files: filesField,
			replyId: note.replyId,
			renoteId: note.renoteId,
			threadId: note.threadId ?? undefined,
			channelId: note.channelId ?? undefined,
			channel: channel ? { id: channel.id, name: channel.name, color: channel.color, isSensitive: channel.isSensitive, allowRenoteToExternal: channel.allowRenoteToExternal, broadcastToPublicTimeline: channel.broadcastToPublicTimeline ?? false, federationEnabled: channel.federationEnabled ?? false, userId: channel.userId } : undefined,
			mentions: note.mentions.length > 0 ? note.mentions : undefined,
			hasPoll: note.hasPoll || undefined,
			uri: note.uri ?? undefined,
			url: note.url ?? undefined,
			...(opts.detail ? {
				clippedCount: note.clippedCount,
				reply: (note.replyId && note.reply === null) ? null : note.replyId ? nullIfEntityNotFound(this.pack(note.reply ?? note.replyId, me, subPackOpts(false))) : undefined,
				threadRoot: threadRootId
					? ((threadRootHintMap?.has(threadRootId) && threadRootHintMap.get(threadRootId) == null)
						? null
						: nullIfEntityNotFound(this.pack(threadRootHintMap?.get(threadRootId) ?? threadRootId, me, subPackOpts(false))))
					: undefined,
				renote: (note.renoteId && note.renote === null) ? null : note.renoteId ? nullIfEntityNotFound(this.pack(note.renote ?? note.renoteId, me, subPackOpts(depth < MAX_RENOTE_DETAIL_DEPTH, depth + 1))) : undefined,
				poll: pollField,
				...(includeMyReaction ? { myReaction: myReactionField } : {}),
			} : {}),
		});

		this.treatVisibility(packed);
		if (!opts.skipHide && (await this.shouldHideNote(packed, meId, opts._hint_?.myFollowings, opts._hint_?.myBlocked))) {
			this.hideNote(packed);
			return packed;
		}
		if (opts.withHistory) {
			const rawHistory = (await this.notesRepository.findOne({ where: { id: note.id }, select: { id: true, history: true } }))?.history ?? null;
			packed.history = await this.filterVisibleHistory(
				rawHistory,
				note,
				packed,
				meId,
				opts.skipHide,
				opts._hint_?.myFollowings,
			);
		}
		return packed;
	}

	@bindThis
	public async packMany(notes: MiNote[], me?: { id: MiUser['id'] } | null, options?: { detail?: boolean; skipHide?: boolean; polls?: MiPoll[] }) {
		if (notes.length === 0) return [];
		const meId = me ? me.id : null;
		const includeNested = options?.detail !== false;
		const skipHide = options?.skipHide === true;
		const bufferingEnabled = this.meta.enableReactionsBuffering === true;

		const polls = new Map(options?.polls?.map(poll => [poll.noteId, poll]));
		const myVotes = new Map<MiNote['id'], MiPollVote[]>();
		const pollNoteIds = new Set<MiNote['id']>();
		const threadRootIds = new Set<MiNote['id']>();
		const appearNoteIds = bufferingEnabled ? new Set<string>() : null;
		const reactionNotes: MiNote[] = [];
		const myReactionsMap = new Map<MiNote['id'], string | null>();
		const oldId = meId ? this.idService.gen(Date.now() - 2000) : '';
		const missingChannelIds = new Set<MiChannel['id']>();
		const usersById = new Map<MiUser['id'], MiUser | MiUser['id']>();
		const fileIdSet = new Set<MiNote['fileIds'][number]>();
		let needsFollowings = false;

		const addUser = (user: MiUser | null | undefined, userId: MiUser['id'] | null | undefined) => {
			if (user != null) usersById.set(user.id, user);
			else if (userId != null && !usersById.has(userId)) usersById.set(userId, userId);
		};
		const visitedForMeta = new Map<MiNote['id'], boolean>();
		const collectNoteMeta = (note: MiNote, recurse: boolean) => {
			const prev = visitedForMeta.get(note.id);
			if (prev === true || (prev === false && !recurse)) return;
			visitedForMeta.set(note.id, recurse);
			if (prev == null) {
				appearNoteIds?.add(note.id);
				addUser(note.user, note.userId);
				if (!needsFollowings && !skipHide && meId != null && note.userId !== meId
					&& (note.visibility === 'followers' || ((note.visibility === 'public' || note.visibility === 'home') && note.user?.makeNotesFollowersOnlyBefore != null))) {
					needsFollowings = true;
				}
				if (note.channelId != null && note.channel == null) missingChannelIds.add(note.channelId);
				for (const fid of note.fileIds) fileIdSet.add(fid);
			}
			if (recurse) {
				if (note.reply != null) collectNoteMeta(note.reply, false);
				else if (note.replyUserId != null) addUser(null, note.replyUserId);
				if (note.renote != null) collectNoteMeta(note.renote, true);
				else if (note.renoteUserId != null) addUser(null, note.renoteUserId);
			}
		};

		const visitedChain = new Set<MiNote['id']>();
		for (const root of notes) {
			collectNoteMeta(root, includeNested);
			if (!includeNested && !meId) continue;
			let cur: MiNote | null = root;
			while (cur != null && !visitedChain.has(cur.id)) {
				visitedChain.add(cur.id);
				if (includeNested) {
					if (cur.hasPoll) pollNoteIds.add(cur.id);
					if (cur.replyId != null && cur.threadId != null && cur.threadId !== cur.replyId) {
						threadRootIds.add(cur.threadId);
						appearNoteIds?.add(cur.threadId);
					}
					if (meId && !isPureRenote(cur)) {
						if (cur === root && cur.id >= oldId && !bufferingEnabled && Object.keys(cur.reactions).length === 0) myReactionsMap.set(cur.id, null);
						else reactionNotes.push(cur);
					}
				}
				cur = includeNested ? cur.renote : null;
			}
		}

		const missingPollIds = includeNested ? [...pollNoteIds].filter(id => !polls.has(id)) : [];
		const canCheckFollowingsCache = this.cacheService?.userFollowingsCache != null;
		const canCheckBlockedCache = !skipHide && meId != null && this.cacheService?.userBlockedCache != null;

		const computeIdsNeedFetchMyReaction = (buf: Map<MiNote['id'], BufferedReactions> | null) => {
			const ids = new Set<MiNote['id']>();
			if (!meId) return ids;
			for (const rn of reactionNotes) {
				const buffered = buf?.get(rn.id);
				const deltas = buffered ? this.reactionsBufferingService.getDeltas(rn, buffered) : {};
				const merged = this.reactionsBufferingService.mergeReactions(rn.reactions, deltas);
				let count = 0;
				for (const key in merged) if (Object.hasOwn(merged, key)) count += merged[key];
				const pairs = buffered ? this.reactionsBufferingService.getPairs(rn, buffered) : rn.reactionAndUserPairCache;
				if (count === 0) myReactionsMap.set(rn.id, null);
				else if (count <= pairs.length) {
					const pair = pairs.find(p => p.startsWith(meId + '/'));
					myReactionsMap.set(rn.id, pair ? pair.split('/')[1] : null);
				} else ids.add(rn.id);
			}
			return ids;
		};

		const startCommonFetches = (idsNeedFetchMyReaction: Set<MiNote['id']>, notesForEmojis: MiNote[], buf: Map<MiNote['id'], BufferedReactions> | null) => {
			const fileIds = [...fileIdSet];
			return Promise.all([
				meId && idsNeedFetchMyReaction.size > 0 ? this.noteReactionsRepository.findBy({ userId: meId, noteId: In([...idsNeedFetchMyReaction]) }) : Promise.resolve([]),
				missingChannelIds.size > 0 ? this.channelsRepository.findBy({ id: In([...missingChannelIds]) }) : Promise.resolve([]),
				this.customEmojiService.prefetchEmojis(this.aggregateNoteEmojis(notesForEmojis, buf, includeNested)),
				fileIds.length > 0 ? this.driveFileEntityService.packManyByIdsMap(fileIds) : Promise.resolve(new Map<string, Packed<'DriveFile'> | null>()),
				packUsersToMap(this.userEntityService, usersById.values(), me),
				needsFollowings && canCheckFollowingsCache ? this.cacheService.userFollowingsCache.fetch(meId!) : Promise.resolve(undefined),
				canCheckBlockedCache ? this.cacheService.userBlockedCache.fetch(meId!) : Promise.resolve(undefined),
			] as const);
		};

		let bufferedReactions: Map<MiNote['id'], BufferedReactions> | null = null;
		const threadRoots = new Map<MiNote['id'], MiNote | null>();
		const channels = new Map<MiChannel['id'], MiChannel | null>();

		let commonResult: Awaited<ReturnType<typeof startCommonFetches>>;
		let idsNeedFetchMyReaction: Set<MiNote['id']>;
		let fetchedPolls: MiPoll[];
		let votes: MiPollVote[];

		if (threadRootIds.size === 0 && !bufferingEnabled) {
			idsNeedFetchMyReaction = computeIdsNeedFetchMyReaction(null);
			[[fetchedPolls, votes], commonResult] = await Promise.all([
				Promise.all([
					missingPollIds.length > 0 ? this.pollsRepository.findBy({ noteId: In(missingPollIds) }) : Promise.resolve([]),
					meId && pollNoteIds.size > 0 ? this.pollVotesRepository.findBy({ userId: meId, noteId: In([...pollNoteIds]) }) : Promise.resolve([]),
				]),
				startCommonFetches(idsNeedFetchMyReaction, notes, null),
			]);
		} else {
			for (const id of threadRootIds) threadRoots.set(id, null);
			let fetchedRoots: MiNote[];
			[bufferedReactions, fetchedPolls, votes, fetchedRoots] = await Promise.all([
				bufferingEnabled ? this.reactionsBufferingService.getMany([...appearNoteIds!]) : Promise.resolve(null),
				missingPollIds.length > 0 ? this.pollsRepository.findBy({ noteId: In(missingPollIds) }) : Promise.resolve([]),
				meId && pollNoteIds.size > 0 ? this.pollVotesRepository.findBy({ userId: meId, noteId: In([...pollNoteIds]) }) : Promise.resolve([]),
				threadRootIds.size > 0 ? this.notesRepository.findBy({ id: In([...threadRootIds]) }) : Promise.resolve([]),
			]);
			const threadRootList: MiNote[] = [];
			for (const rootNote of fetchedRoots) {
				threadRoots.set(rootNote.id, rootNote);
				threadRootList.push(rootNote);
				collectNoteMeta(rootNote, false);
			}
			idsNeedFetchMyReaction = computeIdsNeedFetchMyReaction(bufferedReactions);
			commonResult = await startCommonFetches(
				idsNeedFetchMyReaction,
				threadRootList.length > 0 ? [...notes, ...threadRootList] : notes,
				bufferedReactions,
			);
		}

		for (const poll of fetchedPolls) polls.set(poll.noteId, poll);
		const [myReactions, fetchedChannels, prefetchedEmojiKeys, packedFiles, packedUsers, myFollowings, myBlocked] = commonResult;
		if (meId) {
			for (const id of pollNoteIds) myVotes.set(id, []);
			for (const vote of votes) myVotes.get(vote.noteId)!.push(vote);
			const byNoteId = indexBy(myReactions, r => r.noteId);
			for (const id of idsNeedFetchMyReaction) myReactionsMap.set(id, byNoteId.get(id)?.reaction ?? null);
		}
		for (const id of missingChannelIds) channels.set(id, null);
		for (const ch of fetchedChannels) channels.set(ch.id, ch);

		return Promise.all(notes.map(n => this.pack(n, me, {
			...options,
			_hint_: {
				bufferedReactions,
				myReactions: myReactionsMap,
				packedFiles,
				packedUsers,
				polls,
				myVotes,
				channels,
				missingEmojiKeys: prefetchedEmojiKeys ?? undefined,
				threadRoots,
				myFollowings,
				myBlocked,
			},
		})));
	}

	@bindThis
	public aggregateNoteEmojis(notes: MiNote[], bufferedReactions?: Map<MiNote['id'], BufferedReactions> | null, includeNested = true) {
		const emojis: { name: string; host: string }[] = [];
		const visited = new Map<MiNote['id'], boolean>();
		const pushParsed = (names: string[] | undefined, host: string | null) => {
			if (!names?.length) return;
			for (const e of names) {
				const parsed = this.customEmojiService.parseEmojiStr(e, host);
				if (parsed.name != null && parsed.host != null) emojis.push({ name: parsed.name, host: parsed.host });
			}
		};
		const processedUserIds = new Set<MiUser['id']>();
		const pushUserEmojis = (user: MiUser, host: string | null) => {
			if (processedUserIds.has(user.id)) return;
			processedUserIds.add(user.id);
			pushParsed(user.emojis?.slice(0, MAX_USER_EMOJIS), host);
		};
		const visit = (note: MiNote, recurse: boolean) => {
			const prev = visited.get(note.id);
			if (prev === true || (prev === false && !recurse)) return;
			visited.set(note.id, recurse);
			if (prev == null) {
				pushParsed(note.emojis, note.userHost);
				const buffered = bufferedReactions?.get(note.id);
				const deltas = buffered ? this.reactionsBufferingService.getDeltas(note, buffered) : null;
				const merged = deltas ? this.reactionsBufferingService.mergeReactions(note.reactions, deltas) : note.reactions;
				for (const [reaction, count] of Object.entries(merged)) {
					if (count <= 0) continue;
					const decoded = this.reactionService.decodeReaction(reaction);
					if (decoded.name != null && decoded.host != null) emojis.push({ name: decoded.name, host: decoded.host });
				}
				if (note.user) pushUserEmojis(note.user, note.userHost);
			}
			if (recurse) {
				if (note.reply) visit(note.reply, false);
				if (note.renote) visit(note.renote, true);
			}
		};
		for (const note of notes) visit(note, includeNested);
		return emojis;
	}

	@bindThis
	private findNoteOrFail(id: string): Promise<MiNote> {
		return this.notesRepository.findOneOrFail({ where: { id }, relations: { user: true, renote: true, reply: true } });
	}

	private resolveNoteCreatedAtIso(noteId: MiNote['id']): string | null {
		if (typeof noteId !== 'string' || typeof this.idService?.parse !== 'function') return null;
		try {
			const parsed = this.idService.parse(noteId).date;
			return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
		} catch {
			return null;
		}
	}

	@bindThis
	public async fetchDiffs(
		noteIds: MiNote['id'][],
		meId: MiUser['id'] | null = null,
		token?: { permission?: readonly string[] } | null,
	) {
		if (noteIds.length === 0 || (meId == null && this.meta.ugcVisibilityForVisitor === 'none')) return [];
		const fetched = await this.notesRepository.find({
			where: { id: In(noteIds) },
			select: { id: true, userId: true, userHost: true, channelId: true, visibility: true, visibleUserIds: true, mentions: true, replyUserId: true, reactions: true, lastReactionsBufferId: true, reactionAndUserPairCache: true, repliesCount: true, renoteCount: true, updatedAt: true, hasPoll: true },
		});
		if (fetched.length === 0) return [];

		const canReadDm = canTokenReadDirectMessages(token);
		const otherAuthorIds = [...new Set(fetched.filter(note => note.userId !== meId).map(note => note.userId))];
		const needsBlockedSet = meId != null && otherAuthorIds.length > 0 && this.cacheService?.userBlockedCache != null;
		const loadAuthorPolicies = async (): Promise<MiUser[]> => {
			if (otherAuthorIds.length === 0) return [];
			if (typeof this.usersRepository?.find === 'function') {
				return await this.usersRepository.find({
					where: { id: In(otherAuthorIds) },
					select: {
						id: true,
						requireSigninToViewContents: true,
						makeNotesFollowersOnlyBefore: true,
						makeNotesHiddenBefore: true,
					},
				});
			}
			if (typeof this.usersRepository?.findBy === 'function') {
				return await this.usersRepository.findBy({ id: In(otherAuthorIds) });
			}
			return [];
		};

		const [blockedSet, authorPolicyRows, bufferedReactionsMap] = await Promise.all([
			needsBlockedSet ? this.cacheService.userBlockedCache.fetch(meId!) : Promise.resolve(null),
			loadAuthorPolicies(),
			this.meta.enableReactionsBuffering ? this.reactionsBufferingService.getMany(noteIds) : Promise.resolve(null),
		]);
		const authorPolicyMap = new Map<MiUser['id'], Partial<MiUser>>();
		for (const row of authorPolicyRows) {
			if (row?.id) authorPolicyMap.set(row.id, row);
		}

		type DiffCandidate = { note: MiNote; needsFollowerCheck: boolean };
		const candidates: DiffCandidate[] = [];
		let needsFollowersLookup = false;
		for (const note of fetched) {
			if (!canReadDm && isDirectMessageNote(note)) continue;
			if (meId == null && this.meta.ugcVisibilityForVisitor === 'local' && note.userHost != null) continue;
			if (note.userId === meId) {
				candidates.push({ note, needsFollowerCheck: false });
				continue;
			}
			if (meId != null && blockedSet?.has(note.userId)) continue;
			const authorPolicy = authorPolicyMap.get(note.userId) ?? note.user ?? undefined;
			if (meId == null && authorPolicy?.requireSigninToViewContents) continue;
			const createdAtIso = this.resolveNoteCreatedAtIso(note.id);
			if (createdAtIso != null && shouldHideNoteByTime(authorPolicy?.makeNotesHiddenBefore, createdAtIso)) continue;

			let effectiveVisibility = note.visibility;
			if (
				(effectiveVisibility === 'public' || effectiveVisibility === 'home')
				&& createdAtIso != null
				&& shouldHideNoteByTime(authorPolicy?.makeNotesFollowersOnlyBefore, createdAtIso)
			) {
				effectiveVisibility = 'followers';
			}

			if (effectiveVisibility === 'specified') {
				if (meId != null && Array.isArray(note.visibleUserIds) && note.visibleUserIds.includes(meId)) {
					candidates.push({ note, needsFollowerCheck: false });
				}
				continue;
			}
			if (effectiveVisibility === 'followers') {
				if (meId == null) continue;
				if ((note.replyUserId && meId === note.replyUserId) || note.mentions?.some(id => meId === id)) {
					candidates.push({ note, needsFollowerCheck: false });
				} else {
					needsFollowersLookup = true;
					candidates.push({ note, needsFollowerCheck: true });
				}
				continue;
			}
			candidates.push({ note, needsFollowerCheck: false });
		}
		if (candidates.length === 0) return [];

		const canUseFollowingsCache = this.cacheService?.userFollowingsCache != null;
		const [followingsMap, meUser] = needsFollowersLookup
			? await Promise.all([
				canUseFollowingsCache ? this.cacheService.userFollowingsCache.fetch(meId!) : Promise.resolve(null),
				this.usersRepository.findOneByOrFail({ id: meId! }),
			])
			: [null, null];

		const notes: MiNote[] = [];
		for (const { note, needsFollowerCheck } of candidates) {
			if (!needsFollowerCheck) {
				notes.push(note);
				continue;
			}
			if (note.userHost != null && meUser?.host != null) {
				notes.push(note);
				continue;
			}
			const isFollowing = followingsMap != null
				? Object.hasOwn(followingsMap, note.userId)
				: await this.followingsRepository.exists({ where: { followeeId: note.userId, followerId: meId! } });
			if (isFollowing) {
				notes.push(note);
			}
		}
		if (notes.length === 0) return [];

		const prepared = notes.map(note => {
			const buf = bufferedReactionsMap?.get(note.id);
			const deltas = buf ? this.reactionsBufferingService.getDeltas(note, buf) : {};
			const reactions = this.reactionService.convertLegacyReactions(this.reactionsBufferingService.mergeReactions(note.reactions, deltas));
			const reactionAndUserPairCache = buf ? this.reactionsBufferingService.getPairs(note, buf) : note.reactionAndUserPairCache;
			return { note, reactions, reactionAndUserPairCache, reactionEmojiNames: this.decodeReactionEmojiNames(reactions) };
		});
		const emojisToPrefetch = prepared.flatMap(item => item.reactionEmojiNames.flatMap(name => {
			const p = this.customEmojiService.parseEmojiStr(name, item.note.userHost);
			return p.name != null && p.host != null ? [{ name: p.name, host: p.host }] : [];
		}));
		const missingEmojiKeys = emojisToPrefetch.length > 0 ? await this.customEmojiService.prefetchEmojis(emojisToPrefetch) : undefined;
		return Promise.all(prepared.map(async ({ note, reactions, reactionAndUserPairCache, reactionEmojiNames }) => {
			const myReaction = meId != null
				? ((await this.populateMyReaction({ id: note.id, reactions, reactionAndUserPairCache }, meId)) ?? null)
				: undefined;
			return {
				id: note.id,
				reactions,
				reactionEmojis: await this.populateEmojis(reactionEmojiNames, note.userHost, missingEmojiKeys),
				repliesCount: note.repliesCount,
				renoteCount: note.renoteCount,
				updatedAt: note.updatedAt?.toISOString() ?? null,
				...(myReaction !== undefined ? { myReaction } : {}),
				...(note.hasPoll ? { hasPoll: true } : {}),
			};
		}));
	}
}
