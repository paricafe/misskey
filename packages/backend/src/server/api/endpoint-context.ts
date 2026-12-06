/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { AbuseReportNotificationService } from '@/core/AbuseReportNotificationService.js';
import { AbuseReportService } from '@/core/AbuseReportService.js';
import { AccountMoveService } from '@/core/AccountMoveService.js';
import { AccountUpdateService } from '@/core/AccountUpdateService.js';
import { AchievementService } from '@/core/AchievementService.js';
import { ApDbResolverService } from '@/core/activitypub/ApDbResolverService.js';
import { ApResolverService } from '@/core/activitypub/ApResolverService.js';
import { ApNoteService } from '@/core/activitypub/models/ApNoteService.js';
import { ApPersonService } from '@/core/activitypub/models/ApPersonService.js';
import { AnnouncementService } from '@/core/AnnouncementService.js';
import { AvatarDecorationService } from '@/core/AvatarDecorationService.js';
import { CacheService } from '@/core/CacheService.js';
import { CaptchaService } from '@/core/CaptchaService.js';
import { ChannelFollowingService } from '@/core/ChannelFollowingService.js';
import { ChannelMutingService } from '@/core/ChannelMutingService.js';
import ActiveUsersChart from '@/core/chart/charts/active-users.js';
import ApRequestChart from '@/core/chart/charts/ap-request.js';
import DriveChart from '@/core/chart/charts/drive.js';
import FederationChart from '@/core/chart/charts/federation.js';
import InstanceChart from '@/core/chart/charts/instance.js';
import NotesChart from '@/core/chart/charts/notes.js';
import PerUserDriveChart from '@/core/chart/charts/per-user-drive.js';
import PerUserFollowingChart from '@/core/chart/charts/per-user-following.js';
import PerUserNotesChart from '@/core/chart/charts/per-user-notes.js';
import PerUserPvChart from '@/core/chart/charts/per-user-pv.js';
import PerUserReactionsChart from '@/core/chart/charts/per-user-reactions.js';
import UsersChart from '@/core/chart/charts/users.js';
import { ChatService } from '@/core/ChatService.js';
import { ClipService } from '@/core/ClipService.js';
import { CustomEmojiService } from '@/core/CustomEmojiService.js';
import { DeleteAccountService } from '@/core/DeleteAccountService.js';
import { DownloadService } from '@/core/DownloadService.js';
import { DriveService } from '@/core/DriveService.js';
import { EmailService } from '@/core/EmailService.js';
import { AbuseReportNotificationRecipientEntityService } from '@/core/entities/AbuseReportNotificationRecipientEntityService.js';
import { AbuseUserReportEntityService } from '@/core/entities/AbuseUserReportEntityService.js';
import { AnnouncementEntityService } from '@/core/entities/AnnouncementEntityService.js';
import { AntennaEntityService } from '@/core/entities/AntennaEntityService.js';
import { AppEntityService } from '@/core/entities/AppEntityService.js';
import { AuthSessionEntityService } from '@/core/entities/AuthSessionEntityService.js';
import { BlockingEntityService } from '@/core/entities/BlockingEntityService.js';
import { ChannelEntityService } from '@/core/entities/ChannelEntityService.js';
import { ChatEntityService } from '@/core/entities/ChatEntityService.js';
import { ClipEntityService } from '@/core/entities/ClipEntityService.js';
import { DriveFileEntityService } from '@/core/entities/DriveFileEntityService.js';
import { DriveFolderEntityService } from '@/core/entities/DriveFolderEntityService.js';
import { EmojiEntityService } from '@/core/entities/EmojiEntityService.js';
import { FlashEntityService } from '@/core/entities/FlashEntityService.js';
import { FlashLikeEntityService } from '@/core/entities/FlashLikeEntityService.js';
import { FollowingEntityService } from '@/core/entities/FollowingEntityService.js';
import { FollowRequestEntityService } from '@/core/entities/FollowRequestEntityService.js';
import { GalleryLikeEntityService } from '@/core/entities/GalleryLikeEntityService.js';
import { GalleryPostEntityService } from '@/core/entities/GalleryPostEntityService.js';
import { HashtagEntityService } from '@/core/entities/HashtagEntityService.js';
import { InstanceEntityService } from '@/core/entities/InstanceEntityService.js';
import { InviteCodeEntityService } from '@/core/entities/InviteCodeEntityService.js';
import { MetaEntityService } from '@/core/entities/MetaEntityService.js';
import { ModerationLogEntityService } from '@/core/entities/ModerationLogEntityService.js';
import { MutingEntityService } from '@/core/entities/MutingEntityService.js';
import { NoteDraftEntityService } from '@/core/entities/NoteDraftEntityService.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { NoteFavoriteEntityService } from '@/core/entities/NoteFavoriteEntityService.js';
import { NoteReactionEntityService } from '@/core/entities/NoteReactionEntityService.js';
import { NotificationEntityService } from '@/core/entities/NotificationEntityService.js';
import { PageEntityService } from '@/core/entities/PageEntityService.js';
import { PageLikeEntityService } from '@/core/entities/PageLikeEntityService.js';
import { RenoteMutingEntityService } from '@/core/entities/RenoteMutingEntityService.js';
import { ReversiGameEntityService } from '@/core/entities/ReversiGameEntityService.js';
import { RoleEntityService } from '@/core/entities/RoleEntityService.js';
import { SigninEntityService } from '@/core/entities/SigninEntityService.js';
import { SystemWebhookEntityService } from '@/core/entities/SystemWebhookEntityService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { UserListEntityService } from '@/core/entities/UserListEntityService.js';
import { FanoutTimelineEndpointService } from '@/core/FanoutTimelineEndpointService.js';
import { FanoutTimelineService } from '@/core/FanoutTimelineService.js';
import { FeaturedService } from '@/core/FeaturedService.js';
import { FederatedInstanceService } from '@/core/FederatedInstanceService.js';
import { FetchInstanceMetadataService } from '@/core/FetchInstanceMetadataService.js';
import { FlashService } from '@/core/FlashService.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { HashtagService } from '@/core/HashtagService.js';
import { HttpRequestService } from '@/core/HttpRequestService.js';
import { IdService } from '@/core/IdService.js';
import { LoggerService } from '@/core/LoggerService.js';
import { MetaService } from '@/core/MetaService.js';
import { ModerationLogService } from '@/core/ModerationLogService.js';
import { NoteCreateService } from '@/core/NoteCreateService.js';
import { NoteDeleteService } from '@/core/NoteDeleteService.js';
import { NoteDraftService } from '@/core/NoteDraftService.js';
import { NotePiningService } from '@/core/NotePiningService.js';
import { NoteUpdateService } from '@/core/NoteUpdateService.js';
import { NotificationService } from '@/core/NotificationService.js';
import { PageService } from '@/core/PageService.js';
import { PollVoteService } from '@/core/PollVoteService.js';
import { PushNotificationService } from '@/core/PushNotificationService.js';
import { QueryService } from '@/core/QueryService.js';
import { QueueService } from '@/core/QueueService.js';
import { ReactionService } from '@/core/ReactionService.js';
import { RegistryApiService } from '@/core/RegistryApiService.js';
import { RelayService } from '@/core/RelayService.js';
import { RemoteUserResolveService } from '@/core/RemoteUserResolveService.js';
import { ReversiService } from '@/core/ReversiService.js';
import { RoleService } from '@/core/RoleService.js';
import { SearchService } from '@/core/SearchService.js';
import { SignupService } from '@/core/SignupService.js';
import { SystemAccountService } from '@/core/SystemAccountService.js';
import { SystemWebhookService } from '@/core/SystemWebhookService.js';
import { UserAuthService } from '@/core/UserAuthService.js';
import { UserBlockingService } from '@/core/UserBlockingService.js';
import { UserFollowingService } from '@/core/UserFollowingService.js';
import { UserListService } from '@/core/UserListService.js';
import { UserMutingService } from '@/core/UserMutingService.js';
import { UserRenoteMutingService } from '@/core/UserRenoteMutingService.js';
import { UserSearchService } from '@/core/UserSearchService.js';
import { UserSuspendService } from '@/core/UserSuspendService.js';
import { UtilityService } from '@/core/UtilityService.js';
import { WebAuthnService } from '@/core/WebAuthnService.js';
import { WebhookTestService } from '@/core/WebhookTestService.js';
import { DI } from '@/di-symbols.js';
import { ApiLoggerService } from '@/server/api/ApiLoggerService.js';
import { GetterService } from '@/server/api/GetterService.js';
import type { Config } from '@/config.js';
import type { DbQueue, DeliverQueue, InboxQueue, ObjectStorageQueue } from '@/core/QueueModule.js';
import type { AbuseUserReportsRepository, AccessTokensRepository, AdsRepository, AnnouncementReadsRepository, AnnouncementsRepository, AntennasRepository, AppsRepository, AuthSessionsRepository, BlockingsRepository, BubbleGameRecordsRepository, ChannelFavoritesRepository, ChannelFollowingsRepository, ChannelsRepository, ChatMessagesRepository, ClipFavoritesRepository, ClipNotesRepository, ClipsRepository, DriveFilesRepository, DriveFoldersRepository, EmojisRepository, FlashLikesRepository, FlashsRepository, FollowRequestsRepository, FollowingsRepository, GalleryLikesRepository, GalleryPostsRepository, HashtagsRepository, InstancesRepository, MiMeta, ModerationLogsRepository, MutingsRepository, NoteDraftsRepository, NoteFavoritesRepository, NoteReactionsRepository, NoteThreadMutingsRepository, NotesRepository, PageLikesRepository, PagesRepository, PasswordResetRequestsRepository, PollVotesRepository, PollsRepository, PromoNotesRepository, PromoReadsRepository, RegistrationTicketsRepository, RenoteMutingsRepository, RetentionAggregationsRepository, ReversiGamesRepository, RoleAssignmentsRepository, RolesRepository, SigninsRepository, SwSubscriptionsRepository, UsedUsernamesRepository, UserIpsRepository, UserListFavoritesRepository, UserListMembershipsRepository, UserListsRepository, UserMemoRepository, UserProfilesRepository, UserSecurityKeysRepository, UsersRepository, WebhooksRepository } from '@/models/_.js';
import type { OnModuleInit } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type { DataSource } from 'typeorm';

// Phantom-typed wrapper so non-class NestJS DI tokens only need to be declared once with both runtime token and resolved type.
type DiToken<T> = (string | symbol) & { readonly __resolved?: T };
const bind = <T>(token: string | symbol): DiToken<T> => token as DiToken<T>;

const TOKEN_BINDINGS = {
	dbQueue: bind<DbQueue>('queue:db'),
	deliverQueue: bind<DeliverQueue>('queue:deliver'),
	inboxQueue: bind<InboxQueue>('queue:inbox'),
	objectStorageQueue: bind<ObjectStorageQueue>('queue:objectStorage'),
	abuseUserReportsRepository: bind<AbuseUserReportsRepository>(DI.abuseUserReportsRepository),
	accessTokensRepository: bind<AccessTokensRepository>(DI.accessTokensRepository),
	adsRepository: bind<AdsRepository>(DI.adsRepository),
	announcementReadsRepository: bind<AnnouncementReadsRepository>(DI.announcementReadsRepository),
	announcementsRepository: bind<AnnouncementsRepository>(DI.announcementsRepository),
	antennasRepository: bind<AntennasRepository>(DI.antennasRepository),
	appsRepository: bind<AppsRepository>(DI.appsRepository),
	authSessionsRepository: bind<AuthSessionsRepository>(DI.authSessionsRepository),
	blockingsRepository: bind<BlockingsRepository>(DI.blockingsRepository),
	bubbleGameRecordsRepository: bind<BubbleGameRecordsRepository>(DI.bubbleGameRecordsRepository),
	channelFavoritesRepository: bind<ChannelFavoritesRepository>(DI.channelFavoritesRepository),
	channelFollowingsRepository: bind<ChannelFollowingsRepository>(DI.channelFollowingsRepository),
	channelsRepository: bind<ChannelsRepository>(DI.channelsRepository),
	chatMessagesRepository: bind<ChatMessagesRepository>(DI.chatMessagesRepository),
	clipFavoritesRepository: bind<ClipFavoritesRepository>(DI.clipFavoritesRepository),
	clipNotesRepository: bind<ClipNotesRepository>(DI.clipNotesRepository),
	clipsRepository: bind<ClipsRepository>(DI.clipsRepository),
	config: bind<Config>(DI.config),
	db: bind<DataSource>(DI.db),
	driveFilesRepository: bind<DriveFilesRepository>(DI.driveFilesRepository),
	driveFoldersRepository: bind<DriveFoldersRepository>(DI.driveFoldersRepository),
	emojisRepository: bind<EmojisRepository>(DI.emojisRepository),
	flashLikesRepository: bind<FlashLikesRepository>(DI.flashLikesRepository),
	flashsRepository: bind<FlashsRepository>(DI.flashsRepository),
	followingsRepository: bind<FollowingsRepository>(DI.followingsRepository),
	followRequestsRepository: bind<FollowRequestsRepository>(DI.followRequestsRepository),
	galleryLikesRepository: bind<GalleryLikesRepository>(DI.galleryLikesRepository),
	galleryPostsRepository: bind<GalleryPostsRepository>(DI.galleryPostsRepository),
	hashtagsRepository: bind<HashtagsRepository>(DI.hashtagsRepository),
	instancesRepository: bind<InstancesRepository>(DI.instancesRepository),
	serverSettings: bind<MiMeta>(DI.meta),
	moderationLogsRepository: bind<ModerationLogsRepository>(DI.moderationLogsRepository),
	mutingsRepository: bind<MutingsRepository>(DI.mutingsRepository),
	noteDraftsRepository: bind<NoteDraftsRepository>(DI.noteDraftsRepository),
	noteFavoritesRepository: bind<NoteFavoritesRepository>(DI.noteFavoritesRepository),
	noteReactionsRepository: bind<NoteReactionsRepository>(DI.noteReactionsRepository),
	notesRepository: bind<NotesRepository>(DI.notesRepository),
	noteThreadMutingsRepository: bind<NoteThreadMutingsRepository>(DI.noteThreadMutingsRepository),
	pageLikesRepository: bind<PageLikesRepository>(DI.pageLikesRepository),
	pagesRepository: bind<PagesRepository>(DI.pagesRepository),
	passwordResetRequestsRepository: bind<PasswordResetRequestsRepository>(DI.passwordResetRequestsRepository),
	pollsRepository: bind<PollsRepository>(DI.pollsRepository),
	pollVotesRepository: bind<PollVotesRepository>(DI.pollVotesRepository),
	promoNotesRepository: bind<PromoNotesRepository>(DI.promoNotesRepository),
	promoReadsRepository: bind<PromoReadsRepository>(DI.promoReadsRepository),
	redisClient: bind<Redis>(DI.redis),
	registrationTicketsRepository: bind<RegistrationTicketsRepository>(DI.registrationTicketsRepository),
	renoteMutingsRepository: bind<RenoteMutingsRepository>(DI.renoteMutingsRepository),
	retentionAggregationsRepository: bind<RetentionAggregationsRepository>(DI.retentionAggregationsRepository),
	reversiGamesRepository: bind<ReversiGamesRepository>(DI.reversiGamesRepository),
	roleAssignmentsRepository: bind<RoleAssignmentsRepository>(DI.roleAssignmentsRepository),
	rolesRepository: bind<RolesRepository>(DI.rolesRepository),
	signinsRepository: bind<SigninsRepository>(DI.signinsRepository),
	swSubscriptionsRepository: bind<SwSubscriptionsRepository>(DI.swSubscriptionsRepository),
	usedUsernamesRepository: bind<UsedUsernamesRepository>(DI.usedUsernamesRepository),
	userIpsRepository: bind<UserIpsRepository>(DI.userIpsRepository),
	userListFavoritesRepository: bind<UserListFavoritesRepository>(DI.userListFavoritesRepository),
	userListMembershipsRepository: bind<UserListMembershipsRepository>(DI.userListMembershipsRepository),
	userListsRepository: bind<UserListsRepository>(DI.userListsRepository),
	userMemosRepository: bind<UserMemoRepository>(DI.userMemosRepository),
	userProfilesRepository: bind<UserProfilesRepository>(DI.userProfilesRepository),
	userSecurityKeysRepository: bind<UserSecurityKeysRepository>(DI.userSecurityKeysRepository),
	usersRepository: bind<UsersRepository>(DI.usersRepository),
	webhooksRepository: bind<WebhooksRepository>(DI.webhooksRepository),
} as const;

const CLASS_SERVICES = {
	abuseReportNotificationRecipientEntityService: AbuseReportNotificationRecipientEntityService,
	abuseReportNotificationService: AbuseReportNotificationService,
	abuseReportService: AbuseReportService,
	abuseUserReportEntityService: AbuseUserReportEntityService,
	accountMoveService: AccountMoveService,
	accountUpdateService: AccountUpdateService,
	achievementService: AchievementService,
	activeUsersChart: ActiveUsersChart,
	announcementEntityService: AnnouncementEntityService,
	announcementService: AnnouncementService,
	antennaEntityService: AntennaEntityService,
	apDbResolverService: ApDbResolverService,
	apiLoggerService: ApiLoggerService,
	apNoteService: ApNoteService,
	appEntityService: AppEntityService,
	apPersonService: ApPersonService,
	apRequestChart: ApRequestChart,
	apResolverService: ApResolverService,
	authSessionEntityService: AuthSessionEntityService,
	avatarDecorationService: AvatarDecorationService,
	blockingEntityService: BlockingEntityService,
	cacheService: CacheService,
	captchaService: CaptchaService,
	channelEntityService: ChannelEntityService,
	channelFollowingService: ChannelFollowingService,
	channelMutingService: ChannelMutingService,
	chatEntityService: ChatEntityService,
	chatService: ChatService,
	clipEntityService: ClipEntityService,
	clipService: ClipService,
	customEmojiService: CustomEmojiService,
	deleteAccountService: DeleteAccountService,
	downloadService: DownloadService,
	driveChart: DriveChart,
	driveFileEntityService: DriveFileEntityService,
	driveFolderEntityService: DriveFolderEntityService,
	driveService: DriveService,
	emailService: EmailService,
	emojiEntityService: EmojiEntityService,
	fanoutTimelineEndpointService: FanoutTimelineEndpointService,
	fanoutTimelineService: FanoutTimelineService,
	featuredService: FeaturedService,
	federatedInstanceService: FederatedInstanceService,
	federationChart: FederationChart,
	fetchInstanceMetadataService: FetchInstanceMetadataService,
	flashEntityService: FlashEntityService,
	flashLikeEntityService: FlashLikeEntityService,
	flashService: FlashService,
	followingEntityService: FollowingEntityService,
	followRequestEntityService: FollowRequestEntityService,
	galleryLikeEntityService: GalleryLikeEntityService,
	galleryPostEntityService: GalleryPostEntityService,
	getterService: GetterService,
	globalEventService: GlobalEventService,
	hashtagEntityService: HashtagEntityService,
	hashtagService: HashtagService,
	httpRequestService: HttpRequestService,
	idService: IdService,
	instanceChart: InstanceChart,
	instanceEntityService: InstanceEntityService,
	inviteCodeEntityService: InviteCodeEntityService,
	loggerService: LoggerService,
	metaEntityService: MetaEntityService,
	metaService: MetaService,
	moderationLogEntityService: ModerationLogEntityService,
	moderationLogService: ModerationLogService,
	mutingEntityService: MutingEntityService,
	noteCreateService: NoteCreateService,
	noteDeleteService: NoteDeleteService,
	noteDraftEntityService: NoteDraftEntityService,
	noteDraftService: NoteDraftService,
	noteEntityService: NoteEntityService,
	noteFavoriteEntityService: NoteFavoriteEntityService,
	notePiningService: NotePiningService,
	noteReactionEntityService: NoteReactionEntityService,
	notesChart: NotesChart,
	noteUpdateService: NoteUpdateService,
	notificationEntityService: NotificationEntityService,
	notificationService: NotificationService,
	pageEntityService: PageEntityService,
	pageLikeEntityService: PageLikeEntityService,
	pageService: PageService,
	perUserDriveChart: PerUserDriveChart,
	perUserFollowingChart: PerUserFollowingChart,
	perUserNotesChart: PerUserNotesChart,
	perUserPvChart: PerUserPvChart,
	perUserReactionsChart: PerUserReactionsChart,
	pollVoteService: PollVoteService,
	pushNotificationService: PushNotificationService,
	queryService: QueryService,
	queueService: QueueService,
	reactionService: ReactionService,
	registryApiService: RegistryApiService,
	relayService: RelayService,
	remoteUserResolveService: RemoteUserResolveService,
	renoteMutingEntityService: RenoteMutingEntityService,
	reversiGameEntityService: ReversiGameEntityService,
	reversiService: ReversiService,
	roleEntityService: RoleEntityService,
	roleService: RoleService,
	searchService: SearchService,
	signinEntityService: SigninEntityService,
	signupService: SignupService,
	systemAccountService: SystemAccountService,
	systemWebhookEntityService: SystemWebhookEntityService,
	systemWebhookService: SystemWebhookService,
	userAuthService: UserAuthService,
	userBlockingService: UserBlockingService,
	userEntityService: UserEntityService,
	userFollowingService: UserFollowingService,
	userListEntityService: UserListEntityService,
	userListService: UserListService,
	userMutingService: UserMutingService,
	userRenoteMutingService: UserRenoteMutingService,
	usersChart: UsersChart,
	userSearchService: UserSearchService,
	userSuspendService: UserSuspendService,
	utilityService: UtilityService,
	webAuthnService: WebAuthnService,
	webhookTestService: WebhookTestService,
} as const;

type ResolvedTokens = { -readonly [K in keyof typeof TOKEN_BINDINGS]: (typeof TOKEN_BINDINGS)[K] extends DiToken<infer T> ? T : never };
type ResolvedServices = { -readonly [K in keyof typeof CLASS_SERVICES]: InstanceType<(typeof CLASS_SERVICES)[K]> };

export type BackendContext = ResolvedTokens & ResolvedServices;

@Injectable()
export class BackendContextProvider implements OnModuleInit {
	private initialized = false;
	public readonly ctx = {} as BackendContext;

	constructor(private moduleRef: ModuleRef) {}

	public onModuleInit(): void {
		this.ensureInitialized();
	}

	public ensureInitialized(): BackendContext {
		if (this.initialized) return this.ctx;
		this.initialized = true;
		const dst = this.ctx as unknown as Record<string, unknown>;
		for (const [key, token] of Object.entries(TOKEN_BINDINGS)) {
			dst[key] = this.moduleRef.get(token as never, { strict: false });
		}
		for (const [key, token] of Object.entries(CLASS_SERVICES)) {
			dst[key] = this.moduleRef.get(token as never, { strict: false });
		}
		return this.ctx;
	}
}
