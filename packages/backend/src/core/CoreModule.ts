/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Module, type Provider } from '@nestjs/common';
import { FanoutTimelineEndpointService } from '@/core/FanoutTimelineEndpointService.js';
import { AbuseReportService } from '@/core/AbuseReportService.js';
import { AbuseReportNotificationService } from '@/core/AbuseReportNotificationService.js';
import { SystemWebhookService } from '@/core/SystemWebhookService.js';
import { UserSearchService } from '@/core/UserSearchService.js';
import { WebhookTestService } from '@/core/WebhookTestService.js';
import { FlashService } from '@/core/FlashService.js';
import { ChannelMutingService } from '@/core/ChannelMutingService.js';
import { AccountMoveService } from './AccountMoveService.js';
import { AccountUpdateService } from './AccountUpdateService.js';
import { SensitiveMediaDetectionService } from './SensitiveMediaDetectionService.js';
import { AnnouncementService } from './AnnouncementService.js';
import { AntennaService } from './AntennaService.js';
import { AchievementService } from './AchievementService.js';
import { AvatarDecorationService } from './AvatarDecorationService.js';
import { CaptchaService } from './CaptchaService.js';
import { CustomEmojiService } from './CustomEmojiService.js';
import { DeleteAccountService } from './DeleteAccountService.js';
import { DownloadService } from './DownloadService.js';
import { DriveService } from './DriveService.js';
import { EmailService } from './email/EmailService.js';
import { FederatedInstanceService } from './FederatedInstanceService.js';
import { FetchInstanceMetadataService } from './FetchInstanceMetadataService.js';
import { GlobalEventService } from './GlobalEventService.js';
import { HashtagService } from './HashtagService.js';
import { HttpRequestService } from './HttpRequestService.js';
import { IdService } from './IdService.js';
import { ImageProcessingService } from './ImageProcessingService.js';
import { SystemAccountService } from './SystemAccountService.js';
import { InternalStorageService } from './InternalStorageService.js';
import { MetaService } from './MetaService.js';
import { MfmService } from './MfmService.js';
import { ModerationLogService } from './ModerationLogService.js';
import { NoteCreateService } from './NoteCreateService.js';
import { NoteUpdateService } from './NoteUpdateService.js';
import { NoteDeleteService } from './NoteDeleteService.js';
import { NotePiningService } from './NotePiningService.js';
import { NoteDraftService } from './NoteDraftService.js';
import { NotificationService } from './NotificationService.js';
import { PollService } from './PollService.js';
import { PollVoteService } from './PollVoteService.js';
import { PushNotificationService } from './PushNotificationService.js';
import { QueryService } from './QueryService.js';
import { ReactionService } from './ReactionService.js';
import { ReactionsBufferingService } from './ReactionsBufferingService.js';
import { RecapService } from './RecapService.js';
import { RelayService } from './RelayService.js';
import { RoleService } from './RoleService.js';
import { S3Service } from './S3Service.js';
import { SignupService } from './SignupService.js';
import { WebAuthnService } from './WebAuthnService.js';
import { UserBlockingService } from './UserBlockingService.js';
import { CacheService } from './CacheService.js';
import { UserService } from './UserService.js';
import { UserFollowingService } from './UserFollowingService.js';
import { UserKeypairService } from './UserKeypairService.js';
import { UserListService } from './UserListService.js';
import { UserMutingService } from './UserMutingService.js';
import { UserRenoteMutingService } from './UserRenoteMutingService.js';
import { UserSuspendService } from './UserSuspendService.js';
import { UserAuthService } from './UserAuthService.js';
import { VideoProcessingService } from './VideoProcessingService.js';
import { UserWebhookService } from './UserWebhookService.js';
import { UtilityService } from './UtilityService.js';
import { FileInfoService } from './FileInfoService.js';
import { SearchService } from './SearchService.js';
import { ClipService } from './ClipService.js';
import { FeaturedService } from './FeaturedService.js';
import { FanoutTimelineService } from './FanoutTimelineService.js';
import { ChannelFollowingService } from './ChannelFollowingService.js';
import { ChannelFederationService } from './ChannelFederationService.js';
import { ChatService } from './ChatService.js';
import { RegistryApiService } from './RegistryApiService.js';
import { ReversiService } from './ReversiService.js';
import { PageService } from './PageService.js';
import { PariGamesService } from './PariGamesService.js';
import { ClientUsageStatsService } from './ClientUsageStatsService.js';
import { ChartLoggerService } from './chart/ChartLoggerService.js';
import { PRODUCTION_CHART_MAP } from './chart/charts.js';
import { ChartManagementService } from './chart/ChartManagementService.js';
import { ChatEntityService } from './entities/ChatEntityService.js';
import { DriveFileEntityService, DriveFolderEntityService } from './entities/DriveFileEntityService.js';
import { MetaEntityService } from './entities/MetaEntityService.js';
import { NoteEntityService } from './entities/NoteEntityService.js';
import { NotificationEntityService } from './entities/NotificationEntityService.js';
import { UserEntityService } from './entities/UserEntityService.js';
import { CREATIVE_CONTENT_ENTITY_SERVICES } from './entities/creative-content-entities.js';
import { MODERATION_ENTITY_SERVICES } from './entities/moderation-entities.js';
import { SOCIAL_CONTENT_ENTITY_SERVICES } from './entities/social-content-entities.js';
import { USER_RELATION_ENTITY_SERVICES } from './entities/user-relation-entities.js';
import { ApAudienceService } from './activitypub/ApAudienceService.js';
import { ApDbResolverService } from './activitypub/ApDbResolverService.js';
import { ApDeliverManagerService } from './activitypub/ApDeliverManagerService.js';
import { ApInboxService } from './activitypub/ApInboxService.js';
import { ApLoggerService } from './activitypub/ApLoggerService.js';
import { ApMfmService } from './activitypub/ApMfmService.js';
import { ApRendererService } from './activitypub/ApRendererService.js';
import { ApRequestService } from './activitypub/ApRequestService.js';
import { ApResolverService, Resolver } from './activitypub/ApResolverService.js';
import { JsonLdService } from './activitypub/JsonLdService.js';
import { RemoteLoggerService } from './RemoteLoggerService.js';
import { RemoteUserResolveService } from './RemoteUserResolveService.js';
import { WebfingerService } from './WebfingerService.js';
import { ApImageService } from './activitypub/models/ApImageService.js';
import { ApMentionService } from './activitypub/models/ApMentionService.js';
import { ApNoteService } from './activitypub/models/ApNoteService.js';
import { ApPersonService } from './activitypub/models/ApPersonService.js';
import { ApQuestionService } from './activitypub/models/ApQuestionService.js';
import { QueueModule } from './QueueModule.js';
import { QueueService } from './QueueService.js';
import { LoggerService } from './LoggerService.js';
import { TelemetryService } from './telemetry/TelemetryService.js';
import { RuntimeDiagnosticsService } from './telemetry/RuntimeDiagnosticsService.js';
import { ClientTelemetryService } from './telemetry/ClientTelemetryService.js';
import { ServerErrorTelemetryService } from './telemetry/ServerErrorTelemetryService.js';
import { FrontendErrorTelemetryService } from './telemetry/FrontendErrorTelemetryService.js';
import { PwaHandoffService } from './PwaHandoffService.js';

const ALIASED_SERVICES = {
	LoggerService, TelemetryService, RuntimeDiagnosticsService, ClientTelemetryService, ServerErrorTelemetryService, FrontendErrorTelemetryService, AbuseReportService, AbuseReportNotificationService, AccountMoveService, AccountUpdateService,
	SensitiveMediaDetectionService, AnnouncementService, AntennaService, AchievementService, AvatarDecorationService, CaptchaService,
	CustomEmojiService, DeleteAccountService, DownloadService, DriveService, EmailService, FederatedInstanceService, FetchInstanceMetadataService,
	GlobalEventService, HashtagService, HttpRequestService, IdService, ImageProcessingService, InternalStorageService, MetaService, MfmService,
	ModerationLogService, NoteCreateService, NoteUpdateService, NoteDeleteService, NotePiningService, NoteDraftService, NotificationService,
	PollService, PollVoteService, SystemAccountService, PushNotificationService, PwaHandoffService, QueryService, ReactionService, ReactionsBufferingService, RecapService,
	RelayService, RoleService, S3Service, SignupService, WebAuthnService, UserBlockingService, CacheService, UserService, UserFollowingService,
	UserKeypairService, UserListService, UserMutingService, UserRenoteMutingService, UserSearchService, UserSuspendService, UserAuthService,
	VideoProcessingService, UserWebhookService, SystemWebhookService, WebhookTestService, UtilityService, FileInfoService, FlashService,
	SearchService, ClipService, FeaturedService, FanoutTimelineService, FanoutTimelineEndpointService, ChannelFollowingService, ChannelFederationService,
	ChannelMutingService, ChatService, RegistryApiService, ReversiService, PageService, PariGamesService, ClientUsageStatsService, ChartLoggerService, ...PRODUCTION_CHART_MAP,
	ChartManagementService, ChatEntityService, DriveFileEntityService, DriveFolderEntityService, MetaEntityService, NoteEntityService,
	NotificationEntityService, UserEntityService,
	...Object.fromEntries([...USER_RELATION_ENTITY_SERVICES, ...MODERATION_ENTITY_SERVICES, ...SOCIAL_CONTENT_ENTITY_SERVICES, ...CREATIVE_CONTENT_ENTITY_SERVICES].map(c => [c.name, c])),
	ApAudienceService, ApDbResolverService, ApDeliverManagerService, ApInboxService, ApLoggerService, ApMfmService, ApRendererService,
	ApRequestService, ApResolverService, JsonLdService, RemoteLoggerService, RemoteUserResolveService, WebfingerService, ApImageService,
	ApMentionService, ApNoteService, ApPersonService, ApQuestionService,
};

const SERVICE_CLASSES = Object.values(ALIASED_SERVICES);
const CORE_PROVIDERS: Provider[] = [
	...SERVICE_CLASSES, Resolver, QueueService,
	...Object.entries(ALIASED_SERVICES).map(([provide, useExisting]) => ({ provide, useExisting })),
];

@Module({ imports: [QueueModule], providers: CORE_PROVIDERS, exports: [QueueModule, ...CORE_PROVIDERS] })
export class CoreModule {}
