/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { setImmediate } from 'node:timers/promises';
import * as mfm from 'mfm-js';
import { In, DataSource, IsNull, LessThan } from 'typeorm';
import * as Redis from 'ioredis';
import { Inject, Injectable, Optional, OnApplicationShutdown } from '@nestjs/common';
import { extractMentions } from '@/misc/extract-mentions.js';
import { extractCustomEmojisFromMfm } from '@/misc/extract-custom-emojis-from-mfm.js';
import { extractHashtags } from '@/misc/extract-hashtags.js';
import { MiNote } from '@/models/Note.js';
import { MiNoteDraft } from '@/models/NoteDraft.js';
import type { BlockingsRepository, ChannelFollowingsRepository, ChannelsRepository, DriveFilesRepository, FollowingsRepository, InstancesRepository, MiFollowing, MiMeta, MutingsRepository, NotesRepository, NoteThreadMutingsRepository, UserListMembershipsRepository, UserProfilesRepository, UsersRepository } from '@/models/_.js';
import type { MiDriveFile } from '@/models/DriveFile.js';
import type { MiApp } from '@/models/user-models.js';
import { IdService } from '@/core/IdService.js';
import type { MiUser, MiRemoteUser } from '@/models/User.js';
import { type IPoll, MiPoll } from '@/models/content-models.js';
import { isDuplicateKeyValueError } from '@/misc/is-duplicate-key-value-error.js';
import type { MiChannel } from '@/models/social-models.js';
import { normalizeTag } from '@/misc/normalize-tag.js';
import { RelayService } from '@/core/RelayService.js';
import { FederatedInstanceService } from '@/core/FederatedInstanceService.js';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import { ActiveUsersChart, InstanceChart, NotesChart, PerUserNotesChart } from '@/core/chart/charts.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { NotificationService } from '@/core/NotificationService.js';
import { UserWebhookService } from '@/core/UserWebhookService.js';
import { HashtagService } from '@/core/HashtagService.js';
import { AntennaService } from '@/core/AntennaService.js';
import { QueueService } from '@/core/QueueService.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { ApRendererService } from '@/core/activitypub/ApRendererService.js';
import { ChatService } from '@/core/ChatService.js';
import {
	CHANNEL_FEDERATION_BLOCKED_ERROR_ID,
	CHANNEL_VISIBILITY_NOT_ALLOWED_ERROR_ID,
	ChannelFederationService,
} from '@/core/ChannelFederationService.js';
import { getDirectMessageConversationKey, isDirectMessageNote } from '@/misc/is-direct-message-note.js';
import { ApDeliverManagerService } from '@/core/activitypub/ApDeliverManagerService.js';
import { RemoteUserResolveService } from '@/core/RemoteUserResolveService.js';
import { bindThis } from '@/decorators.js';
import { DB_MAX_NOTE_TEXT_LENGTH } from '@/const.js';
import { RoleService } from '@/core/RoleService.js';
import { SearchService } from '@/core/SearchService.js';
import { FeaturedService } from '@/core/FeaturedService.js';
import { FanoutTimelineService } from '@/core/FanoutTimelineService.js';
import { UtilityService } from '@/core/UtilityService.js';
import { UserBlockingService } from '@/core/UserBlockingService.js';
import { isReply } from '@/misc/is-reply.js';
import { trackPromise } from '@/misc/promise-tracker.js';
import { isUserRelated } from '@/misc/is-user-related.js';
import { IdentifiableError } from '@/misc/identifiable-error.js';
import { CollapsedQueue } from '@/misc/collapsed-queue.js';
import { CacheService } from '@/core/CacheService.js';
import { LoggerService } from '@/core/LoggerService.js';
import type Logger from '@/logger.js';
import { isQuote, isRenote } from '@/misc/is-renote.js';
import { shouldCountRenote } from '@/misc/should-count-renote.js';
import { extractUrlsForKeyWordCheck } from '@/misc/extract-urls-for-keyword-check.js';

type NotificationType = 'reply' | 'renote' | 'quote' | 'mention';
type MinimumUser = { id: MiUser['id']; host: MiUser['host']; username: MiUser['username']; uri: MiUser['uri'] };
type AuthorUser = { id: MiUser['id']; username: MiUser['username']; host: MiUser['host']; isBot: MiUser['isBot']; isCat: MiUser['isCat'] };

type Option = {
	scheduledDraft?: { id: string; revision: number };
	createdAt?: Date | null;
	updatedAt?: Date | null;
	name?: string | null;
	text?: string | null;
	reply?: MiNote | null;
	renote?: MiNote | null;
	files?: MiDriveFile[] | null;
	poll?: IPoll | null;
	localOnly?: boolean | null;
	reactionAcceptance?: MiNote['reactionAcceptance'];
	cw?: string | null;
	visibility?: string;
	visibleUsers?: MinimumUser[] | null;
	channel?: MiChannel | null;
	skipReplyChannelInheritance?: boolean;
	apMentions?: MinimumUser[] | null;
	apMentionRawCount?: number | null;
	apHashtags?: string[] | null;
	apEmojis?: string[] | null;
	uri?: string | null;
	url?: string | null;
	app?: MiApp | null;
};

class NotificationManager {
	private queue = new Map<string, { target: string; reason: NotificationType }>();
	private directConversationKeys = new Map<string, string>();

	constructor(
		private notificationService: NotificationService,
		private notifier: { id: MiUser['id'] },
		private note: MiNote,
		private isDirectMessage = isDirectMessageNote(note),
	) {}

	public markDirectConversationKey(notifiee: string, conversationKey: string) {
		this.directConversationKeys.set(notifiee, conversationKey);
	}

	public hasDirectConversationKey(notifiee: string): boolean {
		return this.directConversationKeys.has(notifiee);
	}

	public push(notifiee: string, reason: NotificationType) {
		if (this.notifier.id === notifiee) return;
		const exist = this.queue.get(notifiee);
		if (exist) {
			if (reason !== 'mention') exist.reason = reason;
		} else {
			this.queue.set(notifiee, { reason, target: notifiee });
		}
	}

	public async notify() {
		if (this.queue.size === 0) return;
		const v = this.note.visibility;
		const visibleUserIds = v === 'specified' ? new Set(this.note.visibleUserIds)
			: (v === 'public' || v === 'home' || v === 'followers') ? null : new Set<string>();
		for (const x of this.queue.values()) {
			if (visibleUserIds !== null && !visibleUserIds.has(x.target)) continue;
			const data = x.reason === 'renote' ? { noteId: this.note.id, targetNoteId: this.note.renoteId! } : { noteId: this.note.id };
			if (this.isDirectMessage) {
				this.notificationService.createNotification(x.target, x.reason, data, this.notifier.id, {
					isDirectMessage: true,
					directConversationKey: this.directConversationKeys.get(x.target) ?? null,
					note: this.note,
				});
			} else {
				this.notificationService.createNotification(x.target, x.reason, data, this.notifier.id, this.note);
			}
		}
	}
}

export class ScheduledNoteNotReadyError extends Error {}

function parseVisibility(v?: string | null): MiNote['visibility'] {
	return v === 'home' || v === 'followers' || v === 'specified' ? v : 'public';
}

@Injectable()
export class NoteCreateService implements OnApplicationShutdown {
	#shutdownController = new AbortController();
	private updateNotesCountQueue: CollapsedQueue<MiNote['id'], number>;
	private logger: Logger;

	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.meta) private meta: MiMeta,
		@Inject(DI.db) private db: DataSource,
		@Inject(DI.redisForTimelines) private redisForTimelines: Redis.Redis,
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.notesRepository) private notesRepository: NotesRepository,
		@Inject(DI.mutingsRepository) private mutingsRepository: MutingsRepository,
		@Inject(DI.instancesRepository) private instancesRepository: InstancesRepository,
		@Inject(DI.userProfilesRepository) private userProfilesRepository: UserProfilesRepository,
		@Inject(DI.userListMembershipsRepository) private userListMembershipsRepository: UserListMembershipsRepository,
		@Inject(DI.channelsRepository) private channelsRepository: ChannelsRepository,
		@Inject(DI.noteThreadMutingsRepository) private noteThreadMutingsRepository: NoteThreadMutingsRepository,
		@Inject(DI.followingsRepository) private followingsRepository: FollowingsRepository,
		@Inject(DI.channelFollowingsRepository) private channelFollowingsRepository: ChannelFollowingsRepository,
		@Inject(DI.blockingsRepository) private blockingsRepository: BlockingsRepository,
		@Inject(DI.driveFilesRepository) private driveFilesRepository: DriveFilesRepository,
		private userEntityService: UserEntityService,
		private noteEntityService: NoteEntityService,
		private idService: IdService,
		private globalEventService: GlobalEventService,
		private queueService: QueueService,
		private fanoutTimelineService: FanoutTimelineService,
		private notificationService: NotificationService,
		private relayService: RelayService,
		private federatedInstanceService: FederatedInstanceService,
		private hashtagService: HashtagService,
		private antennaService: AntennaService,
		private webhookService: UserWebhookService,
		private featuredService: FeaturedService,
		private remoteUserResolveService: RemoteUserResolveService,
		private apDeliverManagerService: ApDeliverManagerService,
		private apRendererService: ApRendererService,
		private roleService: RoleService,
		private searchService: SearchService,
		private notesChart: NotesChart,
		private perUserNotesChart: PerUserNotesChart,
		private activeUsersChart: ActiveUsersChart,
		private instanceChart: InstanceChart,
		private utilityService: UtilityService,
		private userBlockingService: UserBlockingService,
		private cacheService: CacheService,
		private loggerService: LoggerService,
		private chatService: ChatService,
		@Optional() private channelFederationService?: ChannelFederationService,
	) {
		this.logger = this.loggerService.getLogger('note-create');
		this.updateNotesCountQueue = new CollapsedQueue(process.env.NODE_ENV !== 'test' ? 60 * 1000 * 5 : 0, this.collapseNotesCount, this.performUpdateNotesCount);
	}

	private async assertNotBlocked(blockerId: string, blockeeId: string, errId: string) {
		if (blockerId !== blockeeId && await this.blockingsRepository.exists({ where: { blockerId, blockeeId } })) {
			throw new IdentifiableError(errId, 'You have been blocked by the user');
		}
	}

	@bindThis
	public async fetchAndCreate(user: AuthorUser, data: {
		scheduledDraft?: Option['scheduledDraft'];
		createdAt: Date;
		replyId: MiNote['id'] | null;
		renoteId: MiNote['id'] | null;
		fileIds: MiDriveFile['id'][];
		text: string | null;
		cw: string | null;
		visibility: string;
		visibleUserIds: MiUser['id'][];
		channelId: MiChannel['id'] | null;
		localOnly: boolean;
		reactionAcceptance: MiNote['reactionAcceptance'];
		poll: IPoll | null;
		apMentions?: MinimumUser[] | null;
		apHashtags?: string[] | null;
		apEmojis?: string[] | null;
	}): Promise<MiNote> {
		const visibleUsers = data.visibleUserIds.length > 0 ? await this.usersRepository.findBy({ id: In(data.visibleUserIds) }) : [];

		let files: MiDriveFile[] = [];
		if (data.fileIds.length > 0) {
			files = await this.driveFilesRepository.createQueryBuilder('file')
				.where('file.userId = :userId AND file.id IN (:...fileIds)', { userId: user.id, fileIds: data.fileIds })
				.orderBy('array_position(ARRAY[:...fileIds], "id"::text)')
				.setParameters({ fileIds: data.fileIds })
				.getMany();
			if (files.length !== data.fileIds.length) throw new IdentifiableError('801c046c-5bf5-4234-ad2b-e78fc20a2ac7', 'No such file');
		}

		let renote: MiNote | null = null;
		if (data.renoteId != null) {
			renote = await this.notesRepository.findOne({ where: { id: data.renoteId }, relations: { user: true, renote: true, reply: true } });
			if (renote == null) throw new IdentifiableError('53983c56-e163-45a6-942f-4ddc485d4290', 'No such renote target');
			if (isRenote(renote) && !isQuote(renote)) throw new IdentifiableError('bde24c37-121f-4e7d-980d-cec52f599f02', 'Cannot renote pure renote');
			await this.assertNotBlocked(renote.userId, user.id, '2b4fe776-4414-4a2d-ae39-f3418b8fd4d3');
			if (renote.visibility === 'followers' && renote.userId !== user.id) throw new IdentifiableError('90b9d6f0-893a-4fef-b0f1-e9a33989f71a', 'Renote target visibility');
			if (renote.visibility === 'specified') throw new IdentifiableError('48d7a997-da5c-4716-b3c3-92db3f37bf7d', 'Renote target visibility');
			if (renote.channelId && renote.channelId !== data.channelId) {
				const ch = await this.channelsRepository.findOneBy({ id: renote.channelId });
				if (ch == null) throw new IdentifiableError('b060f9a6-8909-4080-9e0b-94d9fa6f6a77', 'No such channel');
				if (!ch.allowRenoteToExternal) throw new IdentifiableError('7e435f4a-780d-4cfc-a15a-42519bd6fb67', 'Channel does not allow renote to external');
			}
		}

		let reply: MiNote | null = null;
		if (data.replyId != null) {
			reply = await this.notesRepository.findOne({ where: { id: data.replyId }, relations: { user: true } });
			if (reply == null) throw new IdentifiableError('60142edb-1519-408e-926d-4f108d27bee0', 'No such reply target');
			if (isRenote(reply) && !isQuote(reply)) throw new IdentifiableError('f089e4e2-c0e7-4f60-8a23-e5a6bf786b36', 'Cannot reply to pure renote');
			if (!(await this.noteEntityService.isVisibleForMe(reply, user.id))) throw new IdentifiableError('11cd37b3-a411-4f77-8633-c580ce6a8dce', 'No such reply target');
			if (reply.visibility === 'specified' && data.visibility !== 'specified') throw new IdentifiableError('ced780a1-2012-4caf-bc7e-a95a291294cb', 'Cannot reply to specified note with different visibility');
			await this.assertNotBlocked(reply.userId, user.id, 'b0df6025-f2e8-44b4-a26a-17ad99104612');
		}

		if (data.poll?.expiresAt != null && data.poll.expiresAt.getTime() < Date.now()) {
			throw new IdentifiableError('0c11c11e-0c8d-48e7-822c-76ccef660068', 'Poll expiration must be future time');
		}

		let channel: MiChannel | null = null;
		if (data.channelId != null) {
			channel = await this.channelsRepository.findOneBy({ id: data.channelId, isArchived: false });
			if (channel == null) throw new IdentifiableError('bfa3905b-25f5-4894-b430-da331a490e4b', 'No such channel');
		}

		return this.create(user, {
			scheduledDraft: data.scheduledDraft, createdAt: data.createdAt, files, poll: data.poll,
			text: data.text, reply, renote, cw: data.cw, localOnly: data.localOnly,
			reactionAcceptance: data.reactionAcceptance, visibility: data.visibility, visibleUsers, channel,
			apMentions: data.apMentions, apHashtags: data.apHashtags, apEmojis: data.apEmojis,
		});
	}

	@bindThis
	public async create(user: AuthorUser, data: Option, silent = false): Promise<MiNote> {
		if (
			!data.skipReplyChannelInheritance
			&& data.reply
			&& (data.reply.visibility === 'public' || data.reply.visibility === 'home')
			&& ((data.channel && data.reply.channelId !== data.channel.id) || (data.channel == null && data.reply.channelId))
		) {
			data.channel = data.reply.channelId ? await this.channelsRepository.findOneBy({ id: data.reply.channelId }) : null;
		}
		data.createdAt ??= new Date();
		data.visibility ??= 'public';
		data.localOnly ??= false;
		if (data.channel != null) {
			if (user.host == null && this.channelFederationService && await this.channelFederationService.isBlocked(data.channel.id, user)) {
				throw new IdentifiableError(CHANNEL_FEDERATION_BLOCKED_ERROR_ID, 'You are blocked from posting in this channel');
			}
			if (data.visibility !== 'public' && data.visibility !== 'home') {
				throw new IdentifiableError(CHANNEL_VISIBILITY_NOT_ALLOWED_ERROR_ID, 'Only public and home visibility are allowed in channels');
			}
			if (!data.channel.broadcastToPublicTimeline && data.visibility === 'public') {
				data.visibility = 'home';
			}
			const canFederateChannel = this.channelFederationService?.isChannelFederatable(data.channel) ?? false;
			if (!canFederateChannel && user.host == null) {
				data.localOnly = true;
			}
		}

		let userRoles: Awaited<ReturnType<RoleService['getUserRoles']>> | null = null;
		const getUserRoles = async () => (userRoles ??= await this.roleService.getUserRoles(user.id));

		if (data.visibility === 'public') {
			const sensitiveWords = this.meta.sensitiveWords;
			const target = data.cw ?? data.text ?? '';
			if (sensitiveWords.length > 0 && this.utilityService.isKeyWordIncluded([target, ...extractUrlsForKeyWordCheck(target)].join('\n'), sensitiveWords)) {
				data.visibility = 'home';
			} else if (this.roleService.getUserPolicyFromRoles(await getUserRoles(), 'canPublicNote') === false) {
				data.visibility = data.channel != null ? 'home' : 'followers';
			}
		}

		if (this.checkProhibitedWordsContain({ cw: data.cw, text: data.text, pollChoices: data.poll?.choices }, this.meta.prohibitedWords)) {
			throw new IdentifiableError('689ee33f-f97c-479a-ac49-1b9f8140af99', 'Note contains prohibited words');
		}
		if (data.visibility === 'public' && user.host !== null && this.utilityService.isSilencedHost(this.meta.silencedHosts, user.host)) {
			data.visibility = 'home';
		}

		if (data.renote) {
			if (data.renote.visibility === 'specified' || (data.renote.visibility === 'followers' && (data.renote.userId !== user.id || data.channel != null))) {
				throw new IdentifiableError('90b9d6f0-893a-4fef-b0f1-e9a33989f71a', 'Renote target is not public or home');
			}
			if (data.renote.visibility === 'home' && data.visibility === 'public') data.visibility = 'home';
			else if (data.renote.visibility === 'followers' && (data.visibility === 'public' || data.visibility === 'home')) data.visibility = 'followers';
			if (data.renote.localOnly) data.localOnly = true;
		}

		if (this.isRenote(data) && !this.isQuote(data) && data.renote.userHost === null && data.renote.userId !== user.id) {
			if (await this.userBlockingService.checkBlocked(data.renote.userId, user.id)) throw new Error('blocked');
		}

		if (data.reply) {
			if (data.channel != null && (data.reply.visibility === 'followers' || data.reply.visibility === 'specified')) {
				throw new IdentifiableError(CHANNEL_VISIBILITY_NOT_ALLOWED_ERROR_ID, 'Only public and home visibility are allowed in channels');
			}
			if (data.reply.visibility === 'home' && data.visibility === 'public') data.visibility = 'home';
			else if (data.reply.visibility === 'followers' && (data.visibility === 'public' || data.visibility === 'home')) data.visibility = 'followers';
			else if (data.reply.visibility === 'specified' && data.visibility !== 'specified') data.visibility = 'specified';
			if (data.reply.localOnly) data.localOnly = true;
		}

		const trimmed = data.text ? data.text.slice(0, DB_MAX_NOTE_TEXT_LENGTH).trim() : '';
		data.text = trimmed === '' ? null : trimmed;

		let tags = data.apHashtags;
		let emojis = data.apEmojis;
		let mentionedUsers = data.apMentions;
		if (!tags || !emojis || !mentionedUsers) {
			const combined = [
				...(data.text ? mfm.parse(data.text)! : []),
				...(data.cw ? mfm.parse(data.cw)! : []),
				...(data.poll?.choices ? data.poll.choices.flatMap(c => mfm.parse(c)!) : []),
			];
			tags ??= extractHashtags(combined);
			emojis ??= extractCustomEmojisFromMfm(combined);
			mentionedUsers ??= await this.extractMentionedUsers(user, combined);
		}
		if (this.utilityService.isMediaSilencedHost(this.meta.mediaSilencedHosts, user.host)) emojis = [];
		tags = tags.filter(t => Array.from(t).length <= 128).splice(0, 32);

		if (data.reply && user.id !== data.reply.userId && !mentionedUsers.some(u => u.id === data.reply!.userId)) {
			mentionedUsers.push(await this.usersRepository.findOneByOrFail({ id: data.reply.userId }));
		}
		if (data.visibility === 'specified') {
			if (data.visibleUsers == null) throw new Error('invalid param');
			for (const u of data.visibleUsers) {
				if (!mentionedUsers.some(x => x.id === u.id)) mentionedUsers.push(u);
			}
			if (data.reply && !data.visibleUsers.some(x => x.id === data.reply!.userId)) {
				data.visibleUsers.push(await this.usersRepository.findOneByOrFail({ id: data.reply.userId }));
			}
		}

		const mentionCount = Math.max(mentionedUsers.length, data.apMentionRawCount ?? 0);
		if (mentionCount > 0 && mentionCount > this.roleService.getUserPolicyFromRoles(await getUserRoles(), 'mentionLimit')) {
			throw new IdentifiableError('9f466dab-c856-48cd-9e65-ff90ff750580', 'Note contains too many mentions');
		}

		const note = await this.insertNote(user, data, tags, emojis, mentionedUsers);
		setImmediate('post created', { signal: this.#shutdownController.signal }).then(
			() => this.postNoteCreated(note, user, data, silent, tags!, mentionedUsers!).catch(err => this.logPostCreatedError(note, 'postNoteCreated', err)),
			() => {},
		);
		return note;
	}

	@bindThis
	public async import(user: AuthorUser, data: Option): Promise<MiNote> {
		return this.create(user, data, true);
	}

	@bindThis
	private async insertNote(user: { id: MiUser['id']; host: MiUser['host'] }, data: Option, tags: string[], emojis: string[], mentionedUsers: MinimumUser[]) {
		const visibility = parseVisibility(data.visibility);
		const insert = new MiNote({
			id: this.idService.gen(data.createdAt?.getTime()),
			...(data.updatedAt != null ? { updatedAt: data.updatedAt } : {}),
			fileIds: data.files ? data.files.map(f => f.id) : [],
			replyId: data.reply?.id ?? null,
			renoteId: data.renote?.id ?? null,
			channelId: data.channel?.id ?? null,
			threadId: data.reply ? (data.reply.threadId || data.reply.id) : null,
			name: data.name,
			text: data.text,
			hasPoll: data.poll != null,
			cw: data.cw ?? null,
			tags: tags.map(normalizeTag),
			emojis,
			userId: user.id,
			localOnly: data.localOnly!,
			reactionAcceptance: data.reactionAcceptance ?? null,
			visibility,
			visibleUserIds: visibility === 'specified' && data.visibleUsers ? data.visibleUsers.map(u => u.id) : [],
			attachedFileTypes: data.files ? data.files.map(f => f.type) : [],
			replyUserId: data.reply?.userId ?? null,
			replyUserHost: data.reply?.userHost ?? null,
			renoteUserId: data.renote?.userId ?? null,
			renoteUserHost: data.renote?.userHost ?? null,
			renoteChannelId: data.renote?.channelId ?? null,
			userHost: user.host,
		});
		if (data.uri != null) insert.uri = data.uri;
		if (data.url != null) insert.url = data.url;

		if (mentionedUsers.length > 0) {
			insert.mentions = mentionedUsers.map(u => u.id);
			const remoteMentioned = mentionedUsers.filter(u => this.userEntityService.isRemoteUser(u));
			if (remoteMentioned.length > 0) {
				const profiles = await this.userProfilesRepository.findBy({ userId: In(remoteMentioned.map(u => u.id)) });
				const profileMap = new Map(profiles.map(p => [p.userId, p]));
				insert.mentionedRemoteUsers = JSON.stringify(remoteMentioned.map(u => ({
					uri: u.uri,
					url: profileMap.get(u.id)?.url ?? undefined,
					username: u.username,
					host: u.host,
				})));
			} else {
				insert.mentionedRemoteUsers = '[]';
			}
		}

		try {
			if (insert.hasPoll || data.scheduledDraft) {
				await this.db.transaction(async em => {
					if (data.scheduledDraft) {
						const draft = await em.findOne(MiNoteDraft, { where: { id: data.scheduledDraft.id, userId: user.id }, lock: { mode: 'pessimistic_write' } });
						if (!draft?.isActuallyScheduled || draft.scheduleRevision !== data.scheduledDraft.revision || draft.scheduledAt == null || draft.scheduledAt.getTime() > Date.now()) {
							throw new ScheduledNoteNotReadyError('The scheduled draft changed or is not due');
						}
					}
					await em.insert(MiNote, insert);
					if (insert.hasPoll) {
						await em.insert(MiPoll, new MiPoll({
							noteId: insert.id, choices: data.poll!.choices, expiresAt: data.poll!.expiresAt,
							multiple: data.poll!.multiple, votes: new Array(data.poll!.choices.length).fill(0),
							noteVisibility: insert.visibility, userId: user.id, userHost: user.host, channelId: insert.channelId,
						}));
					}
					if (data.scheduledDraft) await em.delete(MiNoteDraft, { id: data.scheduledDraft.id });
				});
			} else {
				await this.notesRepository.insert(insert);
			}
			return { ...insert, reply: data.reply ?? null, renote: data.renote ?? null };
		} catch (e) {
			if (e instanceof ScheduledNoteNotReadyError) throw e;
			if (isDuplicateKeyValueError(e)) {
				const err = new Error('Duplicated note');
				err.name = 'duplicated';
				throw err;
			}
			console.error(e);
			throw e;
		}
	}

	@bindThis
	private async postNoteCreated(
		note: MiNote,
		user: { id: MiUser['id']; username: MiUser['username']; host: MiUser['host']; isBot: MiUser['isBot'] },
		data: Option,
		silent: boolean,
		tags: string[],
		mentionedUsers: MinimumUser[],
	) {
		if (!silent && !data.localOnly && this.userEntityService.isLocalUser(user)) {
			trackPromise(this.deliverNote(note, user, data, mentionedUsers).catch(err => this.logPostCreatedError(note, 'deliver', err)));
		}
		if (!silent && !data.localOnly && data.channel != null && this.channelFederationService?.isChannelFederatable(data.channel)) {
			trackPromise(this.channelFederationService.announceNoteToFollowers(data.channel, note, user as MiUser)
				.catch(err => this.logPostCreatedError(note, 'channelAnnounce', err)));
		}

		this.notesChart.update(note, true);
		if (note.visibility !== 'specified' && (this.meta.enableChartsForRemoteUser || user.host == null)) {
			this.perUserNotesChart.update(user, note, true);
		}
		if (this.meta.enableStatsForFederatedInstances && this.userEntityService.isRemoteUser(user)) {
			this.federatedInstanceService.fetchOrRegister(user.host).then(i => {
				this.updateNotesCountQueue.enqueue(i.id, 1);
				if (this.meta.enableChartsForFederatedInstances) this.instanceChart.updateNote(i.host, note, true);
			});
		}
		if (data.visibility === 'public' || data.visibility === 'home') this.hashtagService.updateHashtags(user, tags);

		const isDirectMessage = isDirectMessageNote(note);
		this.incNotesCountOfUser(user);
		this.pushToTl(note, user, data.channel);

		const matchedAntennas = this.antennaService.addNoteToAntennas({ ...note, channel: data.channel ?? null }, user);

		const childTargets = new Map<MiNote['id'], MiNote & { createdAt?: string }>();
		if (data.reply) {
			const streamReply = await this.prepareStreamNote(data.reply);
			await this.incrementReplyCountAndPublish(streamReply).catch(err => this.logPostCreatedError(note, 'repliesCount', err));
			childTargets.set(streamReply.id, streamReply);
		}
		if (this.isRenote(data)) {
			const streamRenote = childTargets.get(data.renote.id) ?? await this.prepareStreamNote(data.renote);
			if (shouldCountRenote(data.renote, user)) {
				await this.incrementRenoteCountAndPublish(streamRenote).catch(err => this.logPostCreatedError(note, 'renoteCount', err));
			}
			if (this.isQuote(data)) childTargets.set(streamRenote.id, streamRenote);
		}
		for (const target of childTargets.values()) {
			this.globalEventService.publishNoteStream(target, 'childrenChanged', { action: 'added', childId: note.id });
		}

		if (data.reply == null && !silent) {
			this.followingsRepository.findBy({ followeeId: user.id, notify: 'normal' }).then(async followings => {
				if (note.visibility === 'specified') return;
				let channelFollowerIds: Set<string> | null = null;
				if (note.channelId != null && note.visibility !== 'public') {
					const followerIds = followings.map(f => f.followerId);
					if (followerIds.length === 0) return;
					const rows = await this.channelFollowingsRepository.find({
						where: { followeeId: note.channelId, followerId: In(followerIds) },
						select: { followerId: true },
					});
					channelFollowerIds = new Set(rows.map(r => r.followerId));
				}
				const isPureRenote = this.isRenote(data) && !this.isQuote(data);
				for (const f of followings) {
					if (channelFollowerIds != null && !channelFollowerIds.has(f.followerId)) continue;
					if (isPureRenote && (await this.cacheService.renoteMutingsCache.fetch(f.followerId)).has(user.id)) continue;
					this.notificationService.createNotification(f.followerId, 'note', { noteId: note.id }, user.id, note);
				}
			});
		}

		if (data.poll?.expiresAt) {
			const delay = data.poll.expiresAt.getTime() - Date.now();
			const week = 3600 * 24 * 7;
			this.queueService.endedPollNotificationQueue.add(note.id, {
				noteId: note.id,
				expiresAt: data.poll.expiresAt.getTime(),
			}, {
				delay, removeOnComplete: { age: week, count: 30 }, removeOnFail: { age: week, count: 100 },
			});
		}

		if (!silent) {
			if (this.userEntityService.isLocalUser(user)) this.activeUsersChart.write(user);
			const noteObj = await this.noteEntityService.pack(note, null, { skipHide: true, withReactionAndUserPairCache: true });
			this.globalEventService.publishNotesStream(noteObj);
			this.roleService.addNoteToRoleTimeline(noteObj);
			matchedAntennas.then(antennas => {
				for (const antenna of antennas) this.globalEventService.publishAntennaStream(antenna.id, 'note', noteObj);
			});
			this.webhookService.enqueueUserWebhook(user.id, 'note', { note: noteObj });

			const nm = new NotificationManager(this.notificationService, user, note);
			await this.createMentionedEvents(mentionedUsers, note, nm, isDirectMessage);

			if (data.reply?.userHost === null) {
				const muted = await this.isMutedByRecipient(data.reply.userId, data.reply.threadId ?? data.reply.id, note)
					.catch(err => (this.logPostCreatedError(note, 'replyNotification', err), true));
				if (!muted) {
					if (isDirectMessage) await this.markDirectRecipientUnread(data.reply.userId, note, nm);
					nm.push(data.reply.userId, 'reply');
					const packed = await this.noteEntityService.pack(note, { id: data.reply.userId }, { detail: true });
					if (!packed.isHidden) {
						this.globalEventService.publishMainStream(data.reply.userId, 'reply', packed);
						this.webhookService.enqueueUserWebhook(data.reply.userId, 'reply', { note: packed });
					}
				}
			}

			if (this.isRenote(data) && data.renote.userHost === null) {
				const type = this.isQuote(data) ? 'quote' : 'renote';
				const muted = await this.isMutedByRecipient(data.renote.userId, data.renote.threadId ?? data.renote.id, note)
					.catch(err => (this.logPostCreatedError(note, 'renoteNotification', err), null));
				if (muted === false) {
					if (isDirectMessage) await this.markDirectRecipientUnread(data.renote.userId, note, nm);
					nm.push(data.renote.userId, type);
				}
				if (muted !== null && user.id !== data.renote.userId) {
					const packed = await this.noteEntityService.pack(note, { id: data.renote.userId }, { detail: true });
					if (!packed.isHidden) {
						this.globalEventService.publishMainStream(data.renote.userId, 'renote', packed);
						this.webhookService.enqueueUserWebhook(data.renote.userId, 'renote', { note: packed });
					}
				}
			}

			nm.notify();
		}

		if (data.channel && (note.visibility === 'public' || note.visibility === 'home')) {
			const channelId = data.channel.id;
			this.channelsRepository.createQueryBuilder().update()
				.set({ notesCount: () => '"notesCount" + 1', lastNotedAt: new Date() })
				.where('id = :id', { id: channelId })
				.execute();
			this.notesRepository.find({ where: { userId: user.id, channelId }, select: { id: true }, take: 2 })
				.then(rows => { if (rows.length === 1) this.channelsRepository.increment({ id: channelId }, 'usersCount', 1); });
		}

		this.index(note);
	}

	@bindThis private isRenote(note: Option): note is Option & { renote: MiNote } { return note.renote != null; }
	@bindThis private isQuote(note: Option & { renote: MiNote }): boolean {
		return note.text != null || note.reply != null || note.cw != null || note.poll != null || (note.files != null && note.files.length > 0);
	}

	@bindThis
	private async incRenoteCount(renote: MiNote): Promise<boolean> {
		const res = await this.notesRepository.createQueryBuilder().update().set({ renoteCount: () => '"renoteCount" + 1' }).where('id = :id', { id: renote.id }).execute();
		if (res.affected !== 1) return false;
		if (Math.random() < 0.3 && (Date.now() - this.idService.parse(renote.id).date.getTime()) < 1000 * 60 * 60 * 24 * 3) {
			if (renote.channelId != null) {
				if ((renote.visibility === 'public' || renote.visibility === 'home') && renote.replyId == null) {
					this.featuredService.updateInChannelNotesRanking(renote.channelId, renote.id, 5);
				}
			} else if (renote.visibility === 'public' && renote.userHost == null && renote.replyId == null) {
				this.featuredService.updateGlobalNotesRanking(renote.id, 5);
				this.featuredService.updatePerUserNotesRanking(renote.userId, renote.id, 5);
			}
		}
		return true;
	}

	private async prepareStreamNote(target: MiNote): Promise<MiNote & { createdAt?: string }> {
		let createdAt = (target as MiNote & { createdAt?: string }).createdAt;
		if (createdAt == null && typeof target.id === 'string' && typeof this.idService?.parse === 'function') {
			try {
				const parsed = this.idService.parse(target.id).date;
				if (!Number.isNaN(parsed.getTime())) {
					createdAt = parsed.toISOString();
				}
			} catch {
			}
		}
		let author = target.user ?? null;
		if (author == null && typeof this.usersRepository?.findOne === 'function') {
			author = await this.usersRepository.findOne({
				where: { id: target.userId },
				select: {
					id: true,
					requireSigninToViewContents: true,
					makeNotesFollowersOnlyBefore: true,
					makeNotesHiddenBefore: true,
				},
			});
		}
		return {
			...target,
			...(createdAt != null ? { createdAt } : {}),
			...(author != null ? { user: author } : {}),
		};
	}

	@bindThis
	private async incrementRenoteCountAndPublish(renote: MiNote & { createdAt?: string }): Promise<void> {
		if (await this.incRenoteCount(renote)) this.globalEventService.publishNoteStream(renote, 'renoteCountChanged', { delta: 1 });
	}

	@bindThis
	private async deliverNote(note: MiNote, user: { id: MiUser['id']; host: null }, data: Option, mentionedUsers: MinimumUser[]): Promise<void> {
		const noteActivity = await this.renderNoteOrRenoteActivity(data, note);
		const dm = this.apDeliverManagerService.createDeliverManager(user, noteActivity);

		for (const u of mentionedUsers) {
			if (this.userEntityService.isRemoteUser(u)) dm.addDirectRecipe(u as MiRemoteUser);
		}
		const directTargets = note.visibility === 'followers' || note.visibility === 'specified'
			? [data.reply]
			: [data.reply, data.renote];
		for (const target of directTargets) {
			if (target && target.userHost !== null) {
				const u = await this.usersRepository.findOneBy({ id: target.userId });
				if (u && this.userEntityService.isRemoteUser(u)) dm.addDirectRecipe(u);
			}
		}
		if (['public', 'home', 'followers'].includes(note.visibility) && (note.channelId == null || note.visibility === 'public')) {
			dm.addFollowersRecipe();
		}
		if (note.visibility === 'public') {
			this.relayService.deliverToRelays(user, noteActivity).catch(err => this.logPostCreatedError(note, 'relay', err));
		}
		await dm.execute();
	}

	@bindThis
	private async isMutedByRecipient(recipientId: MiUser['id'], threadId: MiNote['id'], note: MiNote): Promise<boolean> {
		const [isThreadMuted, mutedIds] = await Promise.all([
			this.noteThreadMutingsRepository.exists({ where: { userId: recipientId, threadId } }),
			this.cacheService.userMutingsCache.fetch(recipientId),
		]);
		return isThreadMuted || isUserRelated(note, mutedIds);
	}

	@bindThis
	private logPostCreatedError(note: MiNote, stage: string, error: unknown): void {
		this.logger.error({ message: `Post-create processing failed at ${stage}`, attributes: { noteId: note.id, stage }, error });
	}

	@bindThis
	private async createMentionedEvents(mentionedUsers: MinimumUser[], note: MiNote, nm: NotificationManager, isDirectMessage = false) {
		for (const u of mentionedUsers.filter(x => this.userEntityService.isLocalUser(x))) {
			try {
				if (isDirectMessage && u.id !== note.userId && !(note.visibleUserIds ?? []).includes(u.id)) continue;
				if (await this.isMutedByRecipient(u.id, note.threadId ?? note.id, note)) continue;

				const detailPacked = await this.noteEntityService.pack(note, u, { detail: true });
				this.globalEventService.publishMainStream(u.id, 'mention', detailPacked);
				this.webhookService.enqueueUserWebhook(u.id, 'mention', { note: detailPacked });

				if (isDirectMessage) await this.markDirectRecipientUnread(u.id, note, nm);
				nm.push(u.id, 'mention');
			} catch (error) {
				this.logPostCreatedError(note, 'mentionNotification', error);
			}
		}
	}

	private async markDirectRecipientUnread(recipientId: MiUser['id'], note: MiNote, nm: NotificationManager): Promise<void> {
		if (recipientId === note.userId || !(note.visibleUserIds ?? []).includes(recipientId) || nm.hasDirectConversationKey(recipientId)) return;
		const key = getDirectMessageConversationKey(note, recipientId);
		if (!key) return;
		await this.chatService?.markDirectMessageUnread(recipientId, key, note.id);
		nm.markDirectConversationKey(recipientId, key);
	}

	@bindThis
	private async saveReply(reply: MiNote): Promise<boolean> {
		return (await this.notesRepository.increment({ id: reply.id }, 'repliesCount', 1)).affected === 1;
	}

	@bindThis
	private async incrementReplyCountAndPublish(reply: MiNote & { createdAt?: string }): Promise<void> {
		if (await this.saveReply(reply)) this.globalEventService.publishNoteStream(reply, 'repliesCountChanged', { delta: 1 });
	}

	@bindThis
	private async renderNoteOrRenoteActivity(data: Option, note: MiNote) {
		if (data.localOnly) return null;
		const content = this.isRenote(data) && !this.isQuote(data)
			? this.apRendererService.renderAnnounce(data.renote.uri ? data.renote.uri : `${this.config.url}/notes/${data.renote.id}`, note)
			: this.apRendererService.renderCreate(await this.apRendererService.renderNote(note, false), note);
		return this.apRendererService.addContext(content);
	}

	@bindThis private index(note: MiNote) { if (note.text != null || note.cw != null) this.searchService.indexNote(note); }

	@bindThis
	private incNotesCountOfUser(user: { id: MiUser['id'] }) {
		this.usersRepository.createQueryBuilder().update().set({ updatedAt: new Date(), notesCount: () => '"notesCount" + 1' }).where('id = :id', { id: user.id }).execute();
	}

	@bindThis
	private async extractMentionedUsers(user: { host: MiUser['host'] }, tokens: mfm.MfmNode[]): Promise<MiUser[]> {
		if (tokens == null) return [];
		const resolved = (await Promise.all(extractMentions(tokens).map(m =>
			this.remoteUserResolveService.resolveUser(m.username, m.host ?? user.host).catch(() => null),
		))).filter(x => x != null);
		return [...new Map(resolved.map(u => [u.id, u])).values()];
	}

	@bindThis
	private async pushToTl(note: MiNote, user: { id: MiUser['id']; host: MiUser['host'] }, channel?: MiChannel | null) {
		if (!this.meta.enableFanoutTimeline) return;
		const r = this.redisForTimelines.pipeline();
		const hasFiles = note.fileIds.length > 0;
		type TlName = Parameters<FanoutTimelineService['push']>[0];
		const pushPair = (base: TlName, withFiles: TlName, max: number) => {
			this.fanoutTimelineService.push(base, note.id, max, r);
			if (hasFiles) this.fanoutTimelineService.push(withFiles, note.id, max / 2, r);
		};
		const userTlMax = note.userHost == null ? this.meta.perLocalUserUserTimelineCacheMax : this.meta.perRemoteUserUserTimelineCacheMax;

		if (note.channelId) {
			this.fanoutTimelineService.push(`channelTimeline:${note.channelId}`, note.id, this.config.perChannelMaxNoteCacheCount, r);
			this.fanoutTimelineService.push(`userTimelineWithChannel:${user.id}`, note.id, userTlMax, r);
			const broadcastPublic = note.visibility === 'public';
			const [channelFollowings, authorFollowings] = await Promise.all([
				this.channelFollowingsRepository.createQueryBuilder('cf')
					.innerJoin('user', 'u', 'u.id = cf."followerId"')
					.select('cf."followerId"', 'followerId')
					.where('cf."followeeId" = :channelId', { channelId: note.channelId })
					.andWhere('u.host IS NULL')
					.getRawMany<{ followerId: string }>(),
				broadcastPublic
					? this.followingsRepository.find({
						where: { followeeId: user.id, followerHost: IsNull(), isFollowerHibernated: false },
						select: { followerId: true, withReplies: true },
					})
					: Promise.resolve([]),
			]);
			const targetHomeIds = new Set<string>(channelFollowings.map(cf => cf.followerId));
			if (broadcastPublic) {
				if (note.userHost == null) targetHomeIds.add(user.id);
				for (const f of authorFollowings) {
					if (isReply(note, f.followerId) && !f.withReplies) continue;
					targetHomeIds.add(f.followerId);
				}
				if (note.userHost == null) {
					if (isReply(note)) {
						this.fanoutTimelineService.push('localTimelineWithReplies', note.id, 300, r);
						if (note.replyUserHost == null) this.fanoutTimelineService.push(`localTimelineWithReplyTo:${note.replyUserId}`, note.id, 300 / 10, r);
					} else {
						pushPair('localTimeline', 'localTimelineWithFiles', 1000);
					}
				}
			}
			for (const uid of targetHomeIds) pushPair(`homeTimeline:${uid}`, `homeTimelineWithFiles:${uid}`, this.meta.perUserHomeTimelineCacheMax);
		} else {
			// eslint-disable-next-line prefer-const
			let [followings, memberships] = await Promise.all([
				this.followingsRepository.find({ where: { followeeId: user.id, followerHost: IsNull(), isFollowerHibernated: false }, select: { followerId: true, withReplies: true } }),
				this.userListMembershipsRepository.find({ where: { userId: user.id }, select: { userListId: true, userListUserId: true, withReplies: true } }),
			]);
			if (note.visibility === 'followers') {
				const followerIds = new Set(followings.map(f => f.followerId));
				memberships = memberships.filter(x => x.userListUserId === user.id || followerIds.has(x.userListUserId));
			}

			for (const f of followings) {
				if (note.visibility === 'specified' && !note.visibleUserIds.includes(f.followerId)) continue;
				if (isReply(note, f.followerId) && !f.withReplies) continue;
				pushPair(`homeTimeline:${f.followerId}`, `homeTimelineWithFiles:${f.followerId}`, this.meta.perUserHomeTimelineCacheMax);
			}
			for (const m of memberships) {
				if (note.visibility === 'specified' && note.userId !== m.userListUserId && !note.visibleUserIds.includes(m.userListUserId)) continue;
				if (isReply(note, m.userListUserId) && !m.withReplies) continue;
				pushPair(`userListTimeline:${m.userListId}`, `userListTimelineWithFiles:${m.userListId}`, this.meta.perUserListTimelineCacheMax);
			}

			if (note.userHost == null && (note.visibility !== 'specified' || !note.visibleUserIds.includes(user.id))) {
				pushPair(`homeTimeline:${user.id}`, `homeTimelineWithFiles:${user.id}`, this.meta.perUserHomeTimelineCacheMax);
			}
			if (isReply(note)) {
				this.fanoutTimelineService.push(`userTimelineWithReplies:${user.id}`, note.id, userTlMax, r);
				if (note.visibility === 'public' && note.userHost == null) {
					this.fanoutTimelineService.push('localTimelineWithReplies', note.id, 300, r);
					if (note.replyUserHost == null) this.fanoutTimelineService.push(`localTimelineWithReplyTo:${note.replyUserId}`, note.id, 300 / 10, r);
				}
			} else {
				pushPair(`userTimeline:${user.id}`, `userTimelineWithFiles:${user.id}`, userTlMax);
				if (note.visibility === 'public' && note.userHost == null) pushPair('localTimeline', 'localTimelineWithFiles', 1000);
			}

			if (Math.random() < 0.1) process.nextTick(() => this.checkHibernation(followings));
		}
		r.exec();
	}

	@bindThis
	public async checkHibernation(followings: MiFollowing[]) {
		if (followings.length === 0) return;
		const samples = [...followings];
		for (let i = samples.length - 1; i > 0; i--) {
			const j = Math.floor(Math.random() * (i + 1));
			[samples[i], samples[j]] = [samples[j], samples[i]];
		}
		const hibernated = await this.usersRepository.find({
			where: { id: In(samples.slice(0, 1000).map(x => x.followerId)), lastActiveDate: LessThan(new Date(Date.now() - 1000 * 60 * 60 * 24 * 50)) },
			select: { id: true },
		});
		if (hibernated.length > 0) {
			const ids = In(hibernated.map(x => x.id));
			this.usersRepository.update({ id: ids }, { isHibernated: true });
			this.followingsRepository.update({ followerId: ids }, { isFollowerHibernated: true });
		}
	}

	public checkProhibitedWordsContain(content: Parameters<UtilityService['concatNoteContentsForKeyWordCheck']>[0], prohibitedWords = this.meta.prohibitedWords) {
		if (prohibitedWords.length === 0) return false;
		return this.utilityService.isKeyWordIncluded(
			this.utilityService.concatNoteContentsForKeyWordCheck({
				...content,
				others: [...(content.others ?? []), ...extractUrlsForKeyWordCheck(content.cw ?? ''), ...extractUrlsForKeyWordCheck(content.text ?? '')],
			}),
			prohibitedWords,
		);
	}

	@bindThis private collapseNotesCount(oldValue: number, newValue: number) { return oldValue + newValue; }
	@bindThis private async performUpdateNotesCount(id: MiNote['id'], incrBy: number) { await this.instancesRepository.increment({ id }, 'notesCount', incrBy); }

	@bindThis
	public async dispose(): Promise<void> {
		this.#shutdownController.abort();
		await this.updateNotesCountQueue.performAllNow();
	}

	@bindThis public async onApplicationShutdown(_signal?: string): Promise<void> { await this.dispose(); }
}
