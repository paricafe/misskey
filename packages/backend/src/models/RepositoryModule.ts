/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Module } from '@nestjs/common';
import { DI } from '@/di-symbols.js';
import * as M from './_.js';
import type { Provider } from '@nestjs/common';
import type { DataSource, EntityTarget, ObjectLiteral } from 'typeorm';

const REPO_ENTRIES: ReadonlyArray<readonly [symbol, EntityTarget<ObjectLiteral>]> = [
	[DI.usersRepository, M.MiUser],
	[DI.notesRepository, M.MiNote],
	[DI.announcementsRepository, M.MiAnnouncement],
	[DI.announcementReadsRepository, M.MiAnnouncementRead],
	[DI.appsRepository, M.MiApp],
	[DI.avatarDecorationsRepository, M.MiAvatarDecoration],
	[DI.noteFavoritesRepository, M.MiNoteFavorite],
	[DI.noteThreadMutingsRepository, M.MiNoteThreadMuting],
	[DI.noteReactionsRepository, M.MiNoteReaction],
	[DI.noteDraftsRepository, M.MiNoteDraft],
	[DI.pollsRepository, M.MiPoll],
	[DI.pollVotesRepository, M.MiPollVote],
	[DI.userProfilesRepository, M.MiUserProfile],
	[DI.userKeypairsRepository, M.MiUserKeypair],
	[DI.userPendingsRepository, M.MiUserPending],
	[DI.userSecurityKeysRepository, M.MiUserSecurityKey],
	[DI.userPublickeysRepository, M.MiUserPublickey],
	[DI.userListsRepository, M.MiUserList],
	[DI.userListFavoritesRepository, M.MiUserListFavorite],
	[DI.userListMembershipsRepository, M.MiUserListMembership],
	[DI.userNotePiningsRepository, M.MiUserNotePining],
	[DI.userIpsRepository, M.MiUserIp],
	[DI.usedUsernamesRepository, M.MiUsedUsername],
	[DI.followingsRepository, M.MiFollowing],
	[DI.followRequestsRepository, M.MiFollowRequest],
	[DI.instancesRepository, M.MiInstance],
	[DI.emojisRepository, M.MiEmoji],
	[DI.driveFilesRepository, M.MiDriveFile],
	[DI.driveFoldersRepository, M.MiDriveFolder],
	[DI.metasRepository, M.MiMeta],
	[DI.mutingsRepository, M.MiMuting],
	[DI.renoteMutingsRepository, M.MiRenoteMuting],
	[DI.blockingsRepository, M.MiBlocking],
	[DI.swSubscriptionsRepository, M.MiSwSubscription],
	[DI.systemAccountsRepository, M.MiSystemAccount],
	[DI.hashtagsRepository, M.MiHashtag],
	[DI.abuseUserReportsRepository, M.MiAbuseUserReport],
	[DI.abuseReportNotificationRecipientRepository, M.MiAbuseReportNotificationRecipient],
	[DI.registrationTicketsRepository, M.MiRegistrationTicket],
	[DI.authSessionsRepository, M.MiAuthSession],
	[DI.accessTokensRepository, M.MiAccessToken],
	[DI.signinsRepository, M.MiSignin],
	[DI.pagesRepository, M.MiPage],
	[DI.pageLikesRepository, M.MiPageLike],
	[DI.galleryPostsRepository, M.MiGalleryPost],
	[DI.galleryLikesRepository, M.MiGalleryLike],
	[DI.moderationLogsRepository, M.MiModerationLog],
	[DI.clipsRepository, M.MiClip],
	[DI.clipNotesRepository, M.MiClipNote],
	[DI.clipFavoritesRepository, M.MiClipFavorite],
	[DI.antennasRepository, M.MiAntenna],
	[DI.promoNotesRepository, M.MiPromoNote],
	[DI.promoReadsRepository, M.MiPromoRead],
	[DI.relaysRepository, M.MiRelay],
	[DI.channelsRepository, M.MiChannel],
	[DI.channelBlocksRepository, M.MiChannelBlock],
	[DI.channelFollowingsRepository, M.MiChannelFollowing],
	[DI.channelFavoritesRepository, M.MiChannelFavorite],
	[DI.channelMutingRepository, M.MiChannelMuting],
	[DI.registryItemsRepository, M.MiRegistryItem],
	[DI.webhooksRepository, M.MiWebhook],
	[DI.systemWebhooksRepository, M.MiSystemWebhook],
	[DI.adsRepository, M.MiAd],
	[DI.passwordResetRequestsRepository, M.MiPasswordResetRequest],
	[DI.retentionAggregationsRepository, M.MiRetentionAggregation],
	[DI.flashsRepository, M.MiFlash],
	[DI.flashLikesRepository, M.MiFlashLike],
	[DI.rolesRepository, M.MiRole],
	[DI.roleAssignmentsRepository, M.MiRoleAssignment],
	[DI.userMemosRepository, M.MiUserMemo],
	[DI.chatMessagesRepository, M.MiChatMessage],
	[DI.chatRoomsRepository, M.MiChatRoom],
	[DI.chatRoomMembershipsRepository, M.MiChatRoomMembership],
	[DI.chatRoomInvitationsRepository, M.MiChatRoomInvitation],
	[DI.chatApprovalsRepository, M.MiChatApproval],
	[DI.bubbleGameRecordsRepository, M.MiBubbleGameRecord],
	[DI.pariGameRecordsRepository, M.MiPariGameRecord],
	[DI.reversiGamesRepository, M.MiReversiGame],
];

const repoProviders: Provider[] = REPO_ENTRIES.map(([provide, entity]) => ({
	provide,
	useFactory: (db: DataSource) => db.getRepository(entity).extend(M.miRepository as M.MiRepository<ObjectLiteral>),
	inject: [DI.db],
}));

@Module({
	imports: [],
	providers: repoProviders,
	exports: repoProviders,
})
export class RepositoryModule {}
