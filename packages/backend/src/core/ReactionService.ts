/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { In } from 'typeorm';
import { Inject, Injectable } from '@nestjs/common';
import { DI } from '@/di-symbols.js';
import type { EmojisRepository, NoteReactionsRepository, UsersRepository, NotesRepository, NoteThreadMutingsRepository, MiMeta } from '@/models/_.js';
import { IdentifiableError } from '@/misc/identifiable-error.js';
import type { MiRemoteUser, MiUser } from '@/models/User.js';
import type { MiNote } from '@/models/Note.js';
import { IdService } from '@/core/IdService.js';
import { MiNoteReaction } from '@/models/content-models.js';
import { isDuplicateKeyValueError } from '@/misc/is-duplicate-key-value-error.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { NotificationService } from '@/core/NotificationService.js';
import { PerUserReactionsChart } from '@/core/chart/charts.js';
import { emojiRegex } from '@/misc/emoji-regex.js';
import { ApDeliverManagerService } from '@/core/activitypub/ApDeliverManagerService.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { ApRendererService } from '@/core/activitypub/ApRendererService.js';
import { bindThis } from '@/decorators.js';
import { UtilityService } from '@/core/UtilityService.js';
import { UserBlockingService } from '@/core/UserBlockingService.js';
import { CustomEmojiService } from '@/core/CustomEmojiService.js';
import { RoleService } from '@/core/RoleService.js';
import { FeaturedService } from '@/core/FeaturedService.js';
import { trackPromise } from '@/misc/promise-tracker.js';
import { isQuote, isRenote } from '@/misc/is-renote.js';
import { ReactionsBufferingService } from '@/core/ReactionsBufferingService.js';
import { PER_NOTE_REACTION_USER_PAIR_CACHE_MAX } from '@/const.js';
import { isDirectMessageNote } from '@/misc/is-direct-message-note.js';
import type { IActivity } from '@/core/activitypub/type.js';

const FALLBACK = '\u2764';
const legacies: Record<string, string> = {
	like: '👍', love: '\u2764', laugh: '😆', hmm: '🤔', surprise: '😮', congrats: '🎉',
	angry: '💢', confused: '😥', rip: '😇', pudding: '🍮', star: '⭐',
};

type DecodedReaction = { reaction: string; name?: string; host?: string | null };
type ReactionUser = { id: MiUser['id']; host: MiUser['host']; isBot: MiUser['isBot'] };

const isCustomEmojiRegexp = /^:([\p{Letter}\p{Number}\p{Mark}_+-]+)(?:@\.)?:$/u;
const decodeCustomEmojiRegexp = /^:([\p{Letter}\p{Number}\p{Mark}_+-]+)(?:@([\w.-]+))?:$/u;

@Injectable()
export class ReactionService {
	private readonly pendingMutations = new Map<string, Promise<unknown>>();

	private runSerialized<T>(noteId: MiNote['id'], userId: MiUser['id'], task: () => Promise<T>): Promise<T> {
		const key = `${noteId}:${userId}`;
		const prev = this.pendingMutations.get(key) ?? Promise.resolve();
		const next = prev.catch(() => undefined).then(task);
		const tracked = next.then(() => undefined, () => undefined).finally(() => {
			if (this.pendingMutations.get(key) === tracked) this.pendingMutations.delete(key);
		});
		this.pendingMutations.set(key, tracked);
		return next;
	}

	constructor(
		@Inject(DI.meta) private meta: MiMeta,
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.notesRepository) private notesRepository: NotesRepository,
		@Inject(DI.noteReactionsRepository) private noteReactionsRepository: NoteReactionsRepository,
		@Inject(DI.noteThreadMutingsRepository) private noteThreadMutingsRepository: NoteThreadMutingsRepository,
		@Inject(DI.emojisRepository) private emojisRepository: EmojisRepository,
		private utilityService: UtilityService,
		private customEmojiService: CustomEmojiService,
		private roleService: RoleService,
		private userEntityService: UserEntityService,
		private noteEntityService: NoteEntityService,
		private userBlockingService: UserBlockingService,
		private reactionsBufferingService: ReactionsBufferingService,
		private idService: IdService,
		private featuredService: FeaturedService,
		private globalEventService: GlobalEventService,
		private apRendererService: ApRendererService,
		private apDeliverManagerService: ApDeliverManagerService,
		private notificationService: NotificationService,
		private perUserReactionsChart: PerUserReactionsChart,
	) {}

	private async prepareStreamNote(note: MiNote): Promise<MiNote & { createdAt?: string }> {
		let createdAt = (note as MiNote & { createdAt?: string }).createdAt;
		if (createdAt == null && typeof note.id === 'string' && typeof this.idService?.parse === 'function') {
			try {
				const parsed = this.idService.parse(note.id).date;
				if (!Number.isNaN(parsed.getTime())) {
					createdAt = parsed.toISOString();
				}
			} catch {
			}
		}
		let author = note.user ?? null;
		if (author == null && typeof this.usersRepository?.findOne === 'function') {
			author = await this.usersRepository.findOne({
				where: { id: note.userId },
				select: {
					id: true,
					requireSigninToViewContents: true,
					makeNotesFollowersOnlyBefore: true,
					makeNotesHiddenBefore: true,
				},
			});
		}
		return {
			...note,
			...(createdAt != null ? { createdAt } : {}),
			...(author != null ? { user: author } : {}),
		};
	}

	@bindThis
	public async create(user: ReactionUser, note: MiNote, _reaction?: string | null, options: { replaceExisting?: boolean } = {}) {
		return this.runSerialized(note.id, user.id, () => this.createLocked(user, note, _reaction, options));
	}

	private async resolveReaction(user: ReactionUser, note: MiNote, _reaction?: string | null): Promise<string> {
		const reaction = _reaction ?? FALLBACK;
		if (note.reactionAcceptance === 'likeOnly' || ((note.reactionAcceptance === 'likeOnlyForRemote' || note.reactionAcceptance === 'nonSensitiveOnlyForLocalLikeOnlyForRemote') && user.host != null)) {
			return FALLBACK;
		}
		if (_reaction == null) return reaction;

		const custom = reaction.match(isCustomEmojiRegexp);
		if (!custom) return this.normalize(reaction);

		const name = custom[1];
		const reacterHost = this.utilityService.toPunyNullable(user.host);
		const localEmoji = (await this.customEmojiService.localEmojisCache.fetch()).get(name);
		const emoji = localEmoji ?? (reacterHost != null ? await this.emojisRepository.findOneBy({ host: reacterHost, name }) : null);
		if (!emoji) return FALLBACK;

		const emojiHost = localEmoji ? null : reacterHost;
		const canUseLocalOnly = note.userHost === emojiHost && (note.renoteUserHost == null || note.renoteUserHost === emojiHost);
		const hasRole = emoji.roleIdsThatCanBeUsedThisEmojiAsReaction.length === 0 ||
			(await this.roleService.getUserRoles(user.id)).some(r => emoji.roleIdsThatCanBeUsedThisEmojiAsReaction.includes(r.id));
		if ((emoji.localOnly && !canUseLocalOnly) || !hasRole) return FALLBACK;
		if ((note.reactionAcceptance === 'nonSensitiveOnly' || note.reactionAcceptance === 'nonSensitiveOnlyForLocalLikeOnlyForRemote') && emoji.isSensitive) return FALLBACK;
		if (reacterHost != null && this.utilityService.isMediaSilencedHost(this.meta.mediaSilencedHosts, reacterHost)) return FALLBACK;
		return emojiHost ? `:${name}@${emojiHost}:` : `:${name}:`;
	}

	private async createLocked(user: ReactionUser, note: MiNote, _reaction?: string | null, options: { replaceExisting?: boolean } = {}) {
		if (note.userId !== user.id && await this.userBlockingService.checkBlocked(note.userId, user.id)) {
			throw new IdentifiableError('e70412a4-7197-4726-8e74-f3e0deb92aa7');
		}
		if (!await this.noteEntityService.isVisibleForMe(note, user.id)) {
			throw new IdentifiableError('68e9d2d1-48bf-42c2-b90a-b20e09fd3d48', 'Note not accessible for you.');
		}
		if (isRenote(note) && !isQuote(note)) {
			throw new IdentifiableError('12c35529-3c79-4327-b1cc-e2cf63a71925', 'You cannot react to Renote.');
		}

		const reaction = await this.resolveReaction(user, note, _reaction);
		const streamNote = await this.prepareStreamNote(note);
		const record: MiNoteReaction = { id: this.idService.gen(), noteId: note.id, userId: user.id, reaction };

		if (typeof this.noteReactionsRepository.manager?.transaction === 'function') {
			const replaced = await this.noteReactionsRepository.manager.transaction(async em => {
				const repo = em.getRepository(MiNoteReaction);
				await repo.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [JSON.stringify(['reaction', note.id, user.id])]);
				const exists = await repo.findOneBy({ noteId: note.id, userId: user.id });
				if (exists != null) {
					if (exists.reaction !== reaction && options.replaceExisting !== false) {
						await repo.delete(exists.id);
						await repo.insert(record);
						return exists;
					}
					throw new IdentifiableError('51c42bb4-931a-456b-bff7-e5a8a70dd298');
				}
				await repo.insert(record);
				return null;
			});
			if (replaced != null) {
				await this.applyRemovedReaction(replaced, note, streamNote);
				await this.deliverUndoIfLocal(user, replaced, note);
			}
		} else {
			try {
				await this.noteReactionsRepository.insert(record);
			} catch (e) {
				if (!isDuplicateKeyValueError(e)) throw e;
				const exists = await this.noteReactionsRepository.findOneByOrFail({ noteId: note.id, userId: user.id });
				if (exists.reaction !== reaction && options.replaceExisting !== false) {
					await this.deleteLocked(user, note, undefined, streamNote);
					await this.noteReactionsRepository.insert(record);
				} else {
					throw new IdentifiableError('51c42bb4-931a-456b-bff7-e5a8a70dd298');
				}
			}
		}

		if (this.meta.enableReactionsBuffering) {
			await this.reactionsBufferingService.create(note.id, user.id, reaction);
		} else {
			await this.notesRepository.createQueryBuilder().update()
				.set({
					reactions: () => `jsonb_set("reactions", ARRAY[:reaction], (COALESCE("reactions"->>:reaction, '0')::int + 1)::text::jsonb)`,
					...(note.reactionAndUserPairCache.length < PER_NOTE_REACTION_USER_PAIR_CACHE_MAX ? {
						reactionAndUserPairCache: () => `array_append("reactionAndUserPairCache", :pair)`,
					} : {}),
				})
				.where('id = :id', { id: note.id })
				.setParameters({ reaction, pair: `${user.id}/${reaction}` })
				.execute();
		}

		if (Math.random() < 0.3 && note.userId !== user.id && (Date.now() - this.idService.parse(note.id).date.getTime()) < 1000 * 60 * 60 * 24 * 3) {
			if (note.channelId != null) {
				if ((note.visibility === 'public' || note.visibility === 'home') && note.replyId == null) {
					this.featuredService.updateInChannelNotesRanking(note.channelId, note.id, 1);
				}
			} else if (note.visibility === 'public' && note.userHost == null && note.replyId == null) {
				this.featuredService.updateGlobalNotesRanking(note.id, 1);
				this.featuredService.updatePerUserNotesRanking(note.userId, note.id, 1);
			}
		}

		if (this.meta.enableChartsForRemoteUser || user.host == null) this.perUserReactionsChart.update(user, note);

		const decoded = this.decodeReaction(reaction);
		const customEmoji = decoded.name == null ? null
			: decoded.host == null ? (await this.customEmojiService.localEmojisCache.fetch()).get(decoded.name)
				: await this.emojisRepository.findOne({ where: { name: decoded.name, host: decoded.host } });

		this.globalEventService.publishNoteStream(streamNote, 'reacted', {
			reaction: decoded.reaction,
			emoji: customEmoji != null ? { name: customEmoji.host ? `${customEmoji.name}@${customEmoji.host}` : `${customEmoji.name}@.`, url: customEmoji.publicUrl || customEmoji.originalUrl } : null,
			userId: user.id,
		});

		if (note.userHost === null) {
			const isThreadMuted = await this.noteThreadMutingsRepository.exists({ where: { userId: note.userId, threadId: note.threadId ?? note.id } });
			if (!isThreadMuted) {
				if (isDirectMessageNote(note)) {
					this.notificationService.createNotification(note.userId, 'reaction', { noteId: note.id, reaction }, user.id, { isDirectMessage: true });
				} else {
					this.notificationService.createNotification(note.userId, 'reaction', { noteId: note.id, reaction }, user.id);
				}
			}
		}

		if (this.userEntityService.isLocalUser(user) && !note.localOnly) {
			await this.deliverReactionActivity(user, note, this.apRendererService.addContext(await this.apRendererService.renderLike(record, note)));
		}
	}

	@bindThis
	public async delete(user: ReactionUser, note: MiNote, expectedReaction?: string) {
		return this.runSerialized(note.id, user.id, () => this.deleteLocked(user, note, expectedReaction));
	}

	private async deleteLocked(
		user: ReactionUser,
		note: MiNote,
		expectedReaction?: string,
		preloadedStreamNote?: MiNote & { createdAt?: string },
	) {
		const exist = await this.noteReactionsRepository.findOneBy({ noteId: note.id, userId: user.id });
		if (exist == null || (expectedReaction != null && exist.reaction !== expectedReaction) || !(await this.removeReaction(exist, note, preloadedStreamNote))) {
			throw new IdentifiableError('60527ec9-b4cb-4a88-a6bd-32d3ad26817d', 'not reacted');
		}
		await this.deliverUndoIfLocal(user, exist, note);
	}

	private async deliverUndoIfLocal(user: ReactionUser, reaction: MiNoteReaction, note: MiNote): Promise<void> {
		if (this.userEntityService.isLocalUser(user) && !note.localOnly) {
			const content = this.apRendererService.addContext(this.apRendererService.renderUndo(await this.apRendererService.renderLike(reaction, note), user));
			await this.deliverReactionActivity(user, note, content);
		}
	}

	private async applyRemovedReaction(
		reaction: MiNoteReaction,
		note: MiNote,
		preloadedStreamNote?: MiNote & { createdAt?: string },
	): Promise<void> {
		const streamNote = preloadedStreamNote ?? await this.prepareStreamNote(note);
		if (this.meta.enableReactionsBuffering) {
			await this.reactionsBufferingService.delete(note.id, reaction.userId, reaction.reaction);
		} else {
			await this.notesRepository.createQueryBuilder().update()
				.set({
					reactions: () => `jsonb_set("reactions", ARRAY[:reaction], (COALESCE("reactions"->>:reaction, '0')::int - 1)::text::jsonb)`,
					reactionAndUserPairCache: () => `array_remove("reactionAndUserPairCache", :pair)`,
				})
				.where('id = :id', { id: note.id })
				.setParameters({ reaction: reaction.reaction, pair: `${reaction.userId}/${reaction.reaction}` })
				.execute();
		}
		this.globalEventService.publishNoteStream(streamNote, 'unreacted', { reaction: this.decodeReaction(reaction.reaction).reaction, userId: reaction.userId });
	}

	private async deliverReactionActivity(user: { id: MiUser['id']; host: null; isBot: MiUser['isBot'] }, note: MiNote, content: IActivity): Promise<void> {
		const dm = this.apDeliverManagerService.createDeliverManager(user, content);
		if (note.userHost !== null) {
			const reactee = await this.usersRepository.findOneBy({ id: note.userId });
			dm.addDirectRecipe(reactee as MiRemoteUser);
		}
		if (['public', 'home', 'followers'].includes(note.visibility)) {
			dm.addFollowersRecipe();
		} else if (note.visibility === 'specified') {
			const ids = [...new Set(note.visibleUserIds)];
			if (ids.length > 0) {
				for (const u of await this.usersRepository.findBy({ id: In(ids) })) {
					if (this.userEntityService.isRemoteUser(u)) dm.addDirectRecipe(u as MiRemoteUser);
				}
			}
		}
		trackPromise(dm.execute());
	}

	@bindThis
	public async removeReaction(
		reaction: MiNoteReaction,
		note: MiNote,
		preloadedStreamNote?: MiNote & { createdAt?: string },
	): Promise<boolean> {
		const streamNote = preloadedStreamNote ?? await this.prepareStreamNote(note);
		const result = await this.noteReactionsRepository.delete(reaction.id);
		if (result.affected !== 1) return false;
		await this.applyRemovedReaction(reaction, note, streamNote);
		return true;
	}

	@bindThis
	public convertLegacyReaction(reaction: string): string {
		const decoded = this.decodeReaction(reaction).reaction;
		return Object.hasOwn(legacies, decoded) ? legacies[decoded] : decoded;
	}

	@bindThis
	public convertLegacyReactions(reactions: MiNote['reactions']): MiNote['reactions'] {
		const acc: MiNote['reactions'] = {};
		for (const [reaction, count] of Object.entries(reactions)) {
			if (count <= 0) continue;
			const key = this.convertLegacyReaction(reaction);
			acc[key] = ((acc[key] as number | undefined) ?? 0) + count;
		}
		return acc;
	}

	@bindThis
	public normalize(reaction: string | null): string {
		if (reaction == null) return FALLBACK;
		if (Object.hasOwn(legacies, reaction)) return legacies[reaction];
		const match = emojiRegex.exec(reaction);
		if (!match) return FALLBACK;
		const unicode = match[0];
		return unicode.match('\u200d') ? unicode : unicode.replace(/\ufe0f/g, '');
	}

	@bindThis
	public decodeReaction(str: string): DecodedReaction {
		const custom = str.match(decodeCustomEmojiRegexp);
		if (!custom) return { reaction: str, name: undefined, host: undefined };
		const [, name, rawHost] = custom;
		const host = rawHost ?? null;
		return { reaction: `:${name}@${host ?? '.'}:`, name, host };
	}
}
