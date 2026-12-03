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
import { MiNoteReaction } from '@/models/NoteReaction.js';
import { isDuplicateKeyValueError } from '@/misc/is-duplicate-key-value-error.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { NotificationService } from '@/core/NotificationService.js';
import PerUserReactionsChart from '@/core/chart/charts/per-user-reactions.js';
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
import { isFederatedDirectMessageNote } from '@/misc/is-direct-message-note.js';

const FALLBACK = '\u2764';

const legacies: Record<string, string> = {
	'like': '👍',
	'love': '\u2764',
	'laugh': '😆',
	'hmm': '🤔',
	'surprise': '😮',
	'congrats': '🎉',
	'angry': '💢',
	'confused': '😥',
	'rip': '😇',
	'pudding': '🍮',
	'star': '⭐',
};

type DecodedReaction = {
	reaction: string;

	name?: string;

	host?: string | null;
};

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
			if (this.pendingMutations.get(key) === tracked) {
				this.pendingMutations.delete(key);
			}
		});
		this.pendingMutations.set(key, tracked);
		return next;
	}

	constructor(
		@Inject(DI.meta)
		private meta: MiMeta,

		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		@Inject(DI.notesRepository)
		private notesRepository: NotesRepository,

		@Inject(DI.noteReactionsRepository)
		private noteReactionsRepository: NoteReactionsRepository,

		@Inject(DI.noteThreadMutingsRepository)
		private noteThreadMutingsRepository: NoteThreadMutingsRepository,

		@Inject(DI.emojisRepository)
		private emojisRepository: EmojisRepository,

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
	) {
	}

	@bindThis
	public async create(user: { id: MiUser['id']; host: MiUser['host']; isBot: MiUser['isBot'] }, note: MiNote, _reaction?: string | null, options: { replaceExisting?: boolean } = {}) {
		return this.runSerialized(note.id, user.id, () => this.createLocked(user, note, _reaction, options));
	}

	private async createLocked(user: { id: MiUser['id']; host: MiUser['host']; isBot: MiUser['isBot'] }, note: MiNote, _reaction?: string | null, options: { replaceExisting?: boolean } = {}) {
		if (note.userId !== user.id) {
			const blocked = await this.userBlockingService.checkBlocked(note.userId, user.id);
			if (blocked) {
				throw new IdentifiableError('e70412a4-7197-4726-8e74-f3e0deb92aa7');
			}
		}

		if (!await this.noteEntityService.isVisibleForMe(note, user.id)) {
			throw new IdentifiableError('68e9d2d1-48bf-42c2-b90a-b20e09fd3d48', 'Note not accessible for you.');
		}

		if (isRenote(note) && !isQuote(note)) {
			throw new IdentifiableError('12c35529-3c79-4327-b1cc-e2cf63a71925', 'You cannot react to Renote.');
		}

		let reaction = _reaction ?? FALLBACK;

		if (note.reactionAcceptance === 'likeOnly' || ((note.reactionAcceptance === 'likeOnlyForRemote' || note.reactionAcceptance === 'nonSensitiveOnlyForLocalLikeOnlyForRemote') && (user.host != null))) {
			reaction = '\u2764';
		} else if (_reaction != null) {
			const custom = reaction.match(isCustomEmojiRegexp);
			if (custom) {
				const name = custom[1];
				const reacterHost = this.utilityService.toPunyNullable(user.host);

				let emoji = null;
				let useLocalEmoji = false;

				if (reacterHost != null) {
					const localEmoji = (await this.customEmojiService.localEmojisCache.fetch()).get(name);
					if (localEmoji) {
						emoji = localEmoji;
						useLocalEmoji = true;
					} else {
						emoji = await this.emojisRepository.findOneBy({
							host: reacterHost,
							name,
						});
					}
				} else {
					emoji = (await this.customEmojiService.localEmojisCache.fetch()).get(name);
				}

				if (emoji) {
					const emojiHost = useLocalEmoji ? null : reacterHost;
					const canUseLocalOnlyEmoji = note.userHost === emojiHost && (note.renoteUserHost == null || note.renoteUserHost === emojiHost);

					if ((!emoji.localOnly || canUseLocalOnlyEmoji) && (emoji.roleIdsThatCanBeUsedThisEmojiAsReaction.length === 0 || (await this.roleService.getUserRoles(user.id)).some(r => emoji.roleIdsThatCanBeUsedThisEmojiAsReaction.includes(r.id)))) {
						reaction = emojiHost ? `:${name}@${emojiHost}:` : `:${name}:`;

						if ((note.reactionAcceptance === 'nonSensitiveOnly' || note.reactionAcceptance === 'nonSensitiveOnlyForLocalLikeOnlyForRemote') && emoji.isSensitive) {
							reaction = FALLBACK;
						}

						if (reacterHost != null && this.utilityService.isMediaSilencedHost(this.meta.mediaSilencedHosts, reacterHost)) {
							reaction = FALLBACK;
						}
					} else {
						reaction = FALLBACK;
					}
				} else {
					reaction = FALLBACK;
				}
			} else {
				reaction = this.normalize(reaction);
			}
		}

		const record: MiNoteReaction = {
			id: this.idService.gen(),
			noteId: note.id,
			userId: user.id,
			reaction,
		};

		if (typeof this.noteReactionsRepository.manager?.transaction === 'function') {
			const replacedReaction = await this.noteReactionsRepository.manager.transaction(async em => {
				const repo = em.getRepository(MiNoteReaction);
				await repo.query(
					'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
					[JSON.stringify(['reaction', note.id, user.id])],
				);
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
			if (replacedReaction != null) {
				await this.emitRemovedReactionSideEffects(user, replacedReaction, note);
			}
		} else {
			try {
				await this.noteReactionsRepository.insert(record);
			} catch (e) {
				if (isDuplicateKeyValueError(e)) {
					const exists = await this.noteReactionsRepository.findOneByOrFail({
						noteId: note.id,
						userId: user.id,
					});

					if (exists.reaction !== reaction && options.replaceExisting !== false) {
						await this.deleteLocked(user, note);
						await this.noteReactionsRepository.insert(record);
					} else {
						throw new IdentifiableError('51c42bb4-931a-456b-bff7-e5a8a70dd298');
					}
				} else {
					throw e;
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

		if (
			Math.random() < 0.3 &&
			note.userId !== user.id &&
			(Date.now() - this.idService.parse(note.id).date.getTime()) < 1000 * 60 * 60 * 24 * 3
		) {
			if (note.channelId != null) {
				if (note.replyId == null) {
					this.featuredService.updateInChannelNotesRanking(note.channelId, note.id, 1);
				}
			} else {
				if (note.visibility === 'public' && note.userHost == null && note.replyId == null) {
					this.featuredService.updateGlobalNotesRanking(note.id, 1);
					this.featuredService.updatePerUserNotesRanking(note.userId, note.id, 1);
				}
			}
		}

		if (this.meta.enableChartsForRemoteUser || (user.host == null)) {
			this.perUserReactionsChart.update(user, note);
		}

		const decodedReaction = this.decodeReaction(reaction);

		const customEmoji = decodedReaction.name == null ? null : decodedReaction.host == null
			? (await this.customEmojiService.localEmojisCache.fetch()).get(decodedReaction.name)
			: await this.emojisRepository.findOne(
				{
					where: {
						name: decodedReaction.name,
						host: decodedReaction.host,
					},
				});

		this.globalEventService.publishNoteStream(note, 'reacted', {
			reaction: decodedReaction.reaction,
			emoji: customEmoji != null ? {
				name: customEmoji.host ? `${customEmoji.name}@${customEmoji.host}` : `${customEmoji.name}@.`,
				url: customEmoji.publicUrl || customEmoji.originalUrl,
			} : null,
			userId: user.id,
		});

		if (note.userHost === null && !isFederatedDirectMessageNote(note, [{ id: user.id, host: user.host }])) {
			const isThreadMuted = await this.noteThreadMutingsRepository.exists({
				where: {
					userId: note.userId,
					threadId: note.threadId ?? note.id,
				},
			});

			if (!isThreadMuted) {
				this.notificationService.createNotification(note.userId, 'reaction', {
					noteId: note.id,
					reaction: reaction,
				}, user.id);
			}
		}

		if (this.userEntityService.isLocalUser(user) && !note.localOnly) {
			const content = this.apRendererService.addContext(await this.apRendererService.renderLike(record, note));
			const dm = this.apDeliverManagerService.createDeliverManager(user, content);
			if (note.userHost !== null) {
				const reactee = await this.usersRepository.findOneBy({ id: note.userId });
				dm.addDirectRecipe(reactee as MiRemoteUser);
			}

			if (['public', 'home', 'followers'].includes(note.visibility)) {
				dm.addFollowersRecipe();
			} else if (note.visibility === 'specified') {
				const visibleUserIds = [...new Set(note.visibleUserIds)];
				if (visibleUserIds.length > 0) {
					const visibleUsers = await this.usersRepository.findBy({ id: In(visibleUserIds) });
					for (const u of visibleUsers) {
						if (this.userEntityService.isRemoteUser(u)) {
							dm.addDirectRecipe(u as MiRemoteUser);
						}
					}
				}
			}

			trackPromise(dm.execute());
		}
	}

	@bindThis
	public async delete(user: { id: MiUser['id']; host: MiUser['host']; isBot: MiUser['isBot']; }, note: MiNote, expectedReaction?: string) {
		return this.runSerialized(note.id, user.id, () => this.deleteLocked(user, note, expectedReaction));
	}

	private async deleteLocked(user: { id: MiUser['id']; host: MiUser['host']; isBot: MiUser['isBot']; }, note: MiNote, expectedReaction?: string) {
		const exist = await this.noteReactionsRepository.findOneBy({
			noteId: note.id,
			userId: user.id,
		});

		if (exist == null || (expectedReaction != null && exist.reaction !== expectedReaction)) {
			throw new IdentifiableError('60527ec9-b4cb-4a88-a6bd-32d3ad26817d', 'not reacted');
		}

		if (!await this.removeReaction(exist, note)) {
			throw new IdentifiableError('60527ec9-b4cb-4a88-a6bd-32d3ad26817d', 'not reacted');
		}

		if (this.userEntityService.isLocalUser(user) && !note.localOnly) {
			const content = this.apRendererService.addContext(this.apRendererService.renderUndo(await this.apRendererService.renderLike(exist, note), user));
			const dm = this.apDeliverManagerService.createDeliverManager(user, content);
			if (note.userHost !== null) {
				const reactee = await this.usersRepository.findOneBy({ id: note.userId });
				dm.addDirectRecipe(reactee as MiRemoteUser);
			}
			dm.addFollowersRecipe();
			trackPromise(dm.execute());
		}
	}

	private async emitRemovedReactionSideEffects(
		user: { id: MiUser['id']; host: MiUser['host']; isBot: MiUser['isBot']; },
		exist: MiNoteReaction,
		note: MiNote,
	): Promise<void> {
		if (this.meta.enableReactionsBuffering) {
			await this.reactionsBufferingService.delete(note.id, exist.userId, exist.reaction);
		} else {
			await this.notesRepository.createQueryBuilder().update()
				.set({
					reactions: () => `jsonb_set("reactions", ARRAY[:reaction], (COALESCE("reactions"->>:reaction, '0')::int - 1)::text::jsonb)`,
					reactionAndUserPairCache: () => `array_remove("reactionAndUserPairCache", :pair)`,
				})
				.where('id = :id', { id: note.id })
				.setParameters({ reaction: exist.reaction, pair: `${exist.userId}/${exist.reaction}` })
				.execute();
		}

		this.globalEventService.publishNoteStream(note, 'unreacted', {
			reaction: this.decodeReaction(exist.reaction).reaction,
			userId: exist.userId,
		});

		if (this.userEntityService.isLocalUser(user) && !note.localOnly) {
			const content = this.apRendererService.addContext(this.apRendererService.renderUndo(await this.apRendererService.renderLike(exist, note), user));
			const dm = this.apDeliverManagerService.createDeliverManager(user, content);
			if (note.userHost !== null) {
				const reactee = await this.usersRepository.findOneBy({ id: note.userId });
				dm.addDirectRecipe(reactee as MiRemoteUser);
			}
			dm.addFollowersRecipe();
			trackPromise(dm.execute());
		}
	}

	@bindThis
	public async removeReaction(reaction: MiNoteReaction, note: MiNote): Promise<boolean> {
		const result = await this.noteReactionsRepository.delete(reaction.id);

		if (result.affected !== 1) {
			return false;
		}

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

		this.globalEventService.publishNoteStream(note, 'unreacted', {
			reaction: this.decodeReaction(reaction.reaction).reaction,
			userId: reaction.userId,
		});

		return true;
	}

	@bindThis
	public convertLegacyReaction(reaction: string): string {
		reaction = this.decodeReaction(reaction).reaction;
		if (Object.keys(legacies).includes(reaction)) return legacies[reaction];
		return reaction;
	}

	@bindThis
	public convertLegacyReactions(reactions: MiNote['reactions']): MiNote['reactions'] {
		return Object.entries(reactions)
			.filter(([, count]) => {
				return count > 0;
			})
			.map(([reaction, count]) => {
				const key = this.convertLegacyReaction(reaction);

				return [key, count] as const;
			})
			.reduce<MiNote['reactions']>((acc, [key, count]) => {
				const prevCount = acc[key] as number | undefined;

				acc[key] = (prevCount ?? 0) + count;

				return acc;
			}, {});
	}

	@bindThis
	public normalize(reaction: string | null): string {
		if (reaction == null) return FALLBACK;

		if (Object.keys(legacies).includes(reaction)) return legacies[reaction];

		const match = emojiRegex.exec(reaction);
		if (match) {
			const unicode = match[0];

			return unicode.match('\u200d') ? unicode : unicode.replace(/\ufe0f/g, '');
		}

		return FALLBACK;
	}

	@bindThis
	public decodeReaction(str: string): DecodedReaction {
		const custom = str.match(decodeCustomEmojiRegexp);

		if (custom) {
			const name = custom[1];
			const host = custom[2] ?? null;

			return {
				reaction: `:${name}@${host ?? '.'}:`,
				name,
				host,
			};
		}

		return {
			reaction: str,
			name: undefined,
			host: undefined,
		};
	}
}
