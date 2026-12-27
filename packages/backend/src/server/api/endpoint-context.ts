/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable, type OnModuleInit } from '@nestjs/common';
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
import { ChannelFederationService } from '@/core/ChannelFederationService.js';
import { ChannelFollowingService } from '@/core/ChannelFollowingService.js';
import { ChannelMutingService } from '@/core/ChannelMutingService.js';
import { ActiveUsersChart, ApRequestChart, DriveChart, FederationChart, InstanceChart, NotesChart, PerUserDriveChart, PerUserFollowingChart, PerUserNotesChart, PerUserPvChart, PerUserReactionsChart, UsersChart } from '@/core/chart/charts.js';
import { ChatService } from '@/core/ChatService.js';
import { ClientUsageStatsService } from '@/core/ClientUsageStatsService.js';
import { ClientTelemetryService } from '@/core/telemetry/ClientTelemetryService.js';
import { ClipService } from '@/core/ClipService.js';
import { CustomEmojiService } from '@/core/CustomEmojiService.js';
import { DeleteAccountService } from '@/core/DeleteAccountService.js';
import { DownloadService } from '@/core/DownloadService.js';
import { DriveService } from '@/core/DriveService.js';
import { EmailService } from '@/core/email/EmailService.js';
import { AbuseReportNotificationRecipientEntityService, AbuseUserReportEntityService, AnnouncementEntityService, EmojiEntityService, InstanceEntityService, ModerationLogEntityService, RoleEntityService, SystemWebhookEntityService } from '@/core/entities/moderation-entities.js';
import { AntennaEntityService, ChannelEntityService, ClipEntityService, HashtagEntityService, NoteDraftEntityService, NoteFavoriteEntityService, NoteReactionEntityService } from '@/core/entities/social-content-entities.js';
import { AppEntityService, AuthSessionEntityService, BlockingEntityService, FollowingEntityService, FollowRequestEntityService, InviteCodeEntityService, MutingEntityService, RenoteMutingEntityService, SigninEntityService, UserListEntityService } from '@/core/entities/user-relation-entities.js';
import { ChatEntityService } from '@/core/entities/ChatEntityService.js';
import { DriveFileEntityService, DriveFolderEntityService } from '@/core/entities/DriveFileEntityService.js';
import { FlashEntityService, FlashLikeEntityService, GalleryLikeEntityService, GalleryPostEntityService, PageEntityService, PageLikeEntityService, ReversiGameEntityService } from '@/core/entities/creative-content-entities.js';
import { MetaEntityService } from '@/core/entities/MetaEntityService.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { NotificationEntityService } from '@/core/entities/NotificationEntityService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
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
import { PariGamesService } from '@/core/PariGamesService.js';
import { PollVoteService } from '@/core/PollVoteService.js';
import { PushNotificationService } from '@/core/PushNotificationService.js';
import { PwaHandoffService } from '@/core/PwaHandoffService.js';
import { QueryService } from '@/core/QueryService.js';
import { QueueService } from '@/core/QueueService.js';
import { ReactionService } from '@/core/ReactionService.js';
import { RecapService } from '@/core/RecapService.js';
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
import type * as M from '@/models/_.js';
import type { Redis } from 'ioredis';
import type { DataSource } from 'typeorm';

// Phantom-typed wrapper so non-class NestJS DI tokens declare runtime token and resolved type together.
type DiToken<T> = (string | symbol) & { readonly __resolved?: T };
const bind = <T>(token: string | symbol): DiToken<T> => token as DiToken<T>;

const TOKEN_BINDINGS = {
	dbQueue: bind<DbQueue>('queue:db'),
	deliverQueue: bind<DeliverQueue>('queue:deliver'),
	inboxQueue: bind<InboxQueue>('queue:inbox'),
	objectStorageQueue: bind<ObjectStorageQueue>('queue:objectStorage'),
	abuseUserReportsRepository: bind<M.AbuseUserReportsRepository>(DI.abuseUserReportsRepository),
	accessTokensRepository: bind<M.AccessTokensRepository>(DI.accessTokensRepository),
	adsRepository: bind<M.AdsRepository>(DI.adsRepository),
	announcementReadsRepository: bind<M.AnnouncementReadsRepository>(DI.announcementReadsRepository),
	announcementsRepository: bind<M.AnnouncementsRepository>(DI.announcementsRepository),
	antennasRepository: bind<M.AntennasRepository>(DI.antennasRepository),
	appsRepository: bind<M.AppsRepository>(DI.appsRepository),
	authSessionsRepository: bind<M.AuthSessionsRepository>(DI.authSessionsRepository),
	blockingsRepository: bind<M.BlockingsRepository>(DI.blockingsRepository),
	bubbleGameRecordsRepository: bind<M.BubbleGameRecordsRepository>(DI.bubbleGameRecordsRepository),
	channelBlocksRepository: bind<M.ChannelBlocksRepository>(DI.channelBlocksRepository),
	channelFavoritesRepository: bind<M.ChannelFavoritesRepository>(DI.channelFavoritesRepository),
	channelFollowingsRepository: bind<M.ChannelFollowingsRepository>(DI.channelFollowingsRepository),
	channelsRepository: bind<M.ChannelsRepository>(DI.channelsRepository),
	chatMessagesRepository: bind<M.ChatMessagesRepository>(DI.chatMessagesRepository),
	clipFavoritesRepository: bind<M.ClipFavoritesRepository>(DI.clipFavoritesRepository),
	clipNotesRepository: bind<M.ClipNotesRepository>(DI.clipNotesRepository),
	clipsRepository: bind<M.ClipsRepository>(DI.clipsRepository),
	config: bind<Config>(DI.config),
	db: bind<DataSource>(DI.db),
	driveFilesRepository: bind<M.DriveFilesRepository>(DI.driveFilesRepository),
	driveFoldersRepository: bind<M.DriveFoldersRepository>(DI.driveFoldersRepository),
	emojisRepository: bind<M.EmojisRepository>(DI.emojisRepository),
	flashLikesRepository: bind<M.FlashLikesRepository>(DI.flashLikesRepository),
	flashsRepository: bind<M.FlashsRepository>(DI.flashsRepository),
	followingsRepository: bind<M.FollowingsRepository>(DI.followingsRepository),
	followRequestsRepository: bind<M.FollowRequestsRepository>(DI.followRequestsRepository),
	galleryLikesRepository: bind<M.GalleryLikesRepository>(DI.galleryLikesRepository),
	galleryPostsRepository: bind<M.GalleryPostsRepository>(DI.galleryPostsRepository),
	hashtagsRepository: bind<M.HashtagsRepository>(DI.hashtagsRepository),
	instancesRepository: bind<M.InstancesRepository>(DI.instancesRepository),
	serverSettings: bind<M.MiMeta>(DI.meta),
	moderationLogsRepository: bind<M.ModerationLogsRepository>(DI.moderationLogsRepository),
	mutingsRepository: bind<M.MutingsRepository>(DI.mutingsRepository),
	noteDraftsRepository: bind<M.NoteDraftsRepository>(DI.noteDraftsRepository),
	noteFavoritesRepository: bind<M.NoteFavoritesRepository>(DI.noteFavoritesRepository),
	noteReactionsRepository: bind<M.NoteReactionsRepository>(DI.noteReactionsRepository),
	notesRepository: bind<M.NotesRepository>(DI.notesRepository),
	noteThreadMutingsRepository: bind<M.NoteThreadMutingsRepository>(DI.noteThreadMutingsRepository),
	pageLikesRepository: bind<M.PageLikesRepository>(DI.pageLikesRepository),
	pagesRepository: bind<M.PagesRepository>(DI.pagesRepository),
	pariGameRecordsRepository: bind<M.PariGameRecordsRepository>(DI.pariGameRecordsRepository),
	passwordResetRequestsRepository: bind<M.PasswordResetRequestsRepository>(DI.passwordResetRequestsRepository),
	pollsRepository: bind<M.PollsRepository>(DI.pollsRepository),
	pollVotesRepository: bind<M.PollVotesRepository>(DI.pollVotesRepository),
	promoNotesRepository: bind<M.PromoNotesRepository>(DI.promoNotesRepository),
	promoReadsRepository: bind<M.PromoReadsRepository>(DI.promoReadsRepository),
	redisClient: bind<Redis>(DI.redis),
	registrationTicketsRepository: bind<M.RegistrationTicketsRepository>(DI.registrationTicketsRepository),
	renoteMutingsRepository: bind<M.RenoteMutingsRepository>(DI.renoteMutingsRepository),
	retentionAggregationsRepository: bind<M.RetentionAggregationsRepository>(DI.retentionAggregationsRepository),
	reversiGamesRepository: bind<M.ReversiGamesRepository>(DI.reversiGamesRepository),
	roleAssignmentsRepository: bind<M.RoleAssignmentsRepository>(DI.roleAssignmentsRepository),
	rolesRepository: bind<M.RolesRepository>(DI.rolesRepository),
	signinsRepository: bind<M.SigninsRepository>(DI.signinsRepository),
	swSubscriptionsRepository: bind<M.SwSubscriptionsRepository>(DI.swSubscriptionsRepository),
	usedUsernamesRepository: bind<M.UsedUsernamesRepository>(DI.usedUsernamesRepository),
	userIpsRepository: bind<M.UserIpsRepository>(DI.userIpsRepository),
	userListFavoritesRepository: bind<M.UserListFavoritesRepository>(DI.userListFavoritesRepository),
	userListMembershipsRepository: bind<M.UserListMembershipsRepository>(DI.userListMembershipsRepository),
	userListsRepository: bind<M.UserListsRepository>(DI.userListsRepository),
	userMemosRepository: bind<M.UserMemoRepository>(DI.userMemosRepository),
	userProfilesRepository: bind<M.UserProfilesRepository>(DI.userProfilesRepository),
	userSecurityKeysRepository: bind<M.UserSecurityKeysRepository>(DI.userSecurityKeysRepository),
	usersRepository: bind<M.UsersRepository>(DI.usersRepository),
	webhooksRepository: bind<M.WebhooksRepository>(DI.webhooksRepository),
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
	channelFederationService: ChannelFederationService,
	channelFollowingService: ChannelFollowingService,
	channelMutingService: ChannelMutingService,
	chatEntityService: ChatEntityService,
	chatService: ChatService,
	clientUsageStatsService: ClientUsageStatsService,
	clientTelemetryService: ClientTelemetryService,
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
	pariGamesService: PariGamesService,
	perUserDriveChart: PerUserDriveChart,
	perUserFollowingChart: PerUserFollowingChart,
	perUserNotesChart: PerUserNotesChart,
	perUserPvChart: PerUserPvChart,
	perUserReactionsChart: PerUserReactionsChart,
	pollVoteService: PollVoteService,
	pushNotificationService: PushNotificationService,
	pwaHandoffService: PwaHandoffService,
	queryService: QueryService,
	queueService: QueueService,
	reactionService: ReactionService,
	recapService: RecapService,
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
	public onModuleInit(): void { this.ensureInitialized(); }

	public ensureInitialized(): BackendContext {
		if (this.initialized) return this.ctx;
		this.initialized = true;
		const dst = this.ctx as unknown as Record<string, unknown>;
		for (const map of [TOKEN_BINDINGS, CLASS_SERVICES]) {
			for (const [key, token] of Object.entries(map)) {
				dst[key] = this.moduleRef.get(token as never, { strict: false });
			}
		}
		return this.ctx;
	}
}
