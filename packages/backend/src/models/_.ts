/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { FindOneOptions, ObjectLiteral, Repository } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity.js';

import { MiDriveFile } from './DriveFile.js';
import { MiMeta } from './Meta.js';
import { MiNote } from './Note.js';
import { MiNoteDraft } from './NoteDraft.js';
import { MiRole } from './Role.js';
import { MiUser } from './User.js';
import { MiUserProfile } from './UserProfile.js';
import {
	MiAccessToken, MiApp, MiAuthSession, MiAvatarDecoration, MiPasswordResetRequest,
	MiRoleAssignment, MiSignin, MiSwSubscription, MiUsedUsername, MiUserIp,
	MiUserKeypair, MiUserMemo, MiUserNotePining, MiUserPending, MiUserPublickey, MiUserSecurityKey,
} from './user-models.js';
import {
	ANTENNA_KEYWORD_GROUPS_MAX, ANTENNA_KEYWORD_LENGTH_MAX, ANTENNA_KEYWORDS_PER_GROUP_MAX, ANTENNA_USERS_MAX,
	antennaKeywordsSchema, antennaUsersSchema,
	MiAntenna, MiBlocking, MiChannel, MiChannelBlock, MiChannelFavorite, MiChannelFollowing, MiChannelMuting,
	MiFollowRequest, MiFollowing, MiMuting, MiRenoteMuting, MiUserList, MiUserListFavorite, MiUserListMembership,
} from './social-models.js';
import {
	MiClip, MiClipFavorite, MiClipNote, MiDriveFolder, MiFlash, MiFlashLike, MiGalleryLike,
	MiGalleryPost, MiHashtag, MiNoteFavorite, MiNoteReaction, MiNoteThreadMuting, MiPage, MiPageLike, MiPoll, MiPollVote, MiPromoNote, MiPromoRead,
} from './content-models.js';
import {
	MiBubbleGameRecord, MiChatApproval, MiChatMessage, MiChatRoom,
	MiChatRoomInvitation, MiChatRoomMembership, MiPariGameRecord, MiReversiGame,
} from './chat-game-models.js';
import {
	MiAbuseReportNotificationRecipient, MiAbuseUserReport, MiAd, MiAnnouncement,
	MiAnnouncementRead, MiEmoji, MiModerationLog, MiRegistrationTicket,
} from './moderation-models.js';
import {
	MiClientTelemetryCounterHourly, MiClientTelemetryHistogramHourly,
	MiInstance, MiMastodonCompatEntry, MiRegistryItem, MiRelay,
	MiRetentionAggregation, MiSystemAccount, MiSystemWebhook, MiWebhook,
} from './system-models.js';

export interface MiRepository<T extends ObjectLiteral> {
	insertOne(this: Repository<T> & MiRepository<T>, entity: QueryDeepPartialEntity<T>, findOptions?: Pick<FindOneOptions<T>, 'relations'>): Promise<T>;
}

export const miRepository = {
	async insertOne(entity, findOptions?) {
		const x = await this.insert(entity);
		const options = { where: x.identifiers[0], ...findOptions };
		if (this.queryRunner || this.manager.queryRunner) {
			return await this.findOneOrFail(options);
		}

		// A replica may not have received the inserted row yet.
		const runner = this.manager.dataSource.createQueryRunner('master');
		let readFailed = false;
		try {
			return await runner.manager.getRepository(this.target).findOneOrFail(options);
		} catch (error) {
			readFailed = true;
			throw error;
		} finally {
			if (readFailed) {
				try {
					await runner.release();
				} catch {
					// Preserve the original read error.
				}
			} else {
				await runner.release();
			}
		}
	},
} satisfies MiRepository<ObjectLiteral>;

export const ALL_MODELS = [
	MiAnnouncement, MiAnnouncementRead, MiMeta, MiInstance, MiApp, MiAvatarDecoration,
	MiAuthSession, MiAccessToken, MiMastodonCompatEntry, MiUser, MiUserProfile, MiUserKeypair,
	MiUserPublickey, MiUserList, MiUserListFavorite, MiUserListMembership, MiUserNotePining,
	MiUserSecurityKey, MiUsedUsername, MiFollowing, MiFollowRequest, MiMuting, MiRenoteMuting,
	MiBlocking, MiNote, MiNoteFavorite, MiNoteReaction, MiNoteThreadMuting, MiNoteDraft,
	MiPage, MiPageLike, MiGalleryPost, MiGalleryLike, MiDriveFile, MiDriveFolder, MiPoll,
	MiPollVote, MiEmoji, MiHashtag, MiSwSubscription, MiSystemAccount, MiAbuseUserReport,
	MiAbuseReportNotificationRecipient, MiRegistrationTicket, MiSignin, MiModerationLog,
	MiClip, MiClipNote, MiClipFavorite, MiAntenna, MiPromoNote, MiPromoRead, MiRelay,
	MiChannel, MiChannelBlock, MiChannelFollowing, MiChannelFavorite, MiChannelMuting, MiRegistryItem,
	MiAd, MiPasswordResetRequest, MiUserPending, MiWebhook, MiSystemWebhook, MiUserIp,
	MiRetentionAggregation, MiRole, MiRoleAssignment, MiFlash, MiFlashLike, MiUserMemo,
	MiChatMessage, MiChatRoom, MiChatRoomMembership, MiChatRoomInvitation, MiChatApproval,
	MiBubbleGameRecord, MiPariGameRecord, MiReversiGame,
	MiClientTelemetryHistogramHourly, MiClientTelemetryCounterHourly,
] as const;

export {
	MiDriveFile, MiMeta, MiNote, MiNoteDraft, MiRole, MiUser, MiUserProfile,
	MiAccessToken, MiApp, MiAuthSession, MiAvatarDecoration, MiPasswordResetRequest,
	MiRoleAssignment, MiSignin, MiSwSubscription, MiUsedUsername, MiUserIp,
	MiUserKeypair, MiUserMemo, MiUserNotePining, MiUserPending, MiUserPublickey, MiUserSecurityKey,
	ANTENNA_KEYWORD_GROUPS_MAX, ANTENNA_KEYWORD_LENGTH_MAX, ANTENNA_KEYWORDS_PER_GROUP_MAX, ANTENNA_USERS_MAX,
	antennaKeywordsSchema, antennaUsersSchema,
	MiAntenna, MiBlocking, MiChannel, MiChannelBlock, MiChannelFavorite, MiChannelFollowing, MiChannelMuting,
	MiFollowRequest, MiFollowing, MiMuting, MiRenoteMuting, MiUserList, MiUserListFavorite, MiUserListMembership,
	MiClip, MiClipFavorite, MiClipNote, MiDriveFolder, MiFlash, MiFlashLike, MiGalleryLike,
	MiGalleryPost, MiHashtag, MiNoteFavorite, MiNoteReaction, MiNoteThreadMuting, MiPage, MiPageLike, MiPoll, MiPollVote, MiPromoNote, MiPromoRead,
	MiBubbleGameRecord, MiChatApproval, MiChatMessage, MiChatRoom, MiChatRoomInvitation, MiChatRoomMembership, MiPariGameRecord, MiReversiGame,
	MiAbuseReportNotificationRecipient, MiAbuseUserReport, MiAd, MiAnnouncement, MiAnnouncementRead, MiEmoji, MiModerationLog, MiRegistrationTicket,
	MiClientTelemetryCounterHourly, MiClientTelemetryHistogramHourly,
	MiInstance, MiMastodonCompatEntry, MiRegistryItem, MiRelay, MiRetentionAggregation, MiSystemAccount, MiSystemWebhook, MiWebhook,
};

type MiRepo<T extends ObjectLiteral> = Repository<T> & MiRepository<T>;

export type AbuseUserReportsRepository = MiRepo<MiAbuseUserReport>;
export type AbuseReportNotificationRecipientRepository = MiRepo<MiAbuseReportNotificationRecipient>;
export type AccessTokensRepository = MiRepo<MiAccessToken>;
export type AdsRepository = MiRepo<MiAd>;
export type AnnouncementsRepository = MiRepo<MiAnnouncement>;
export type AnnouncementReadsRepository = MiRepo<MiAnnouncementRead>;
export type AntennasRepository = MiRepo<MiAntenna>;
export type AppsRepository = MiRepo<MiApp>;
export type AvatarDecorationsRepository = MiRepo<MiAvatarDecoration>;
export type AuthSessionsRepository = MiRepo<MiAuthSession>;
export type BlockingsRepository = MiRepo<MiBlocking>;
export type ChannelBlocksRepository = MiRepo<MiChannelBlock>;
export type ChannelFollowingsRepository = MiRepo<MiChannelFollowing>;
export type ChannelFavoritesRepository = MiRepo<MiChannelFavorite>;
export type ChannelMutingRepository = MiRepo<MiChannelMuting>;
export type ClipsRepository = MiRepo<MiClip>;
export type ClipNotesRepository = MiRepo<MiClipNote>;
export type ClipFavoritesRepository = MiRepo<MiClipFavorite>;
export type DriveFilesRepository = MiRepo<MiDriveFile>;
export type DriveFoldersRepository = MiRepo<MiDriveFolder>;
export type EmojisRepository = MiRepo<MiEmoji>;
export type FollowingsRepository = MiRepo<MiFollowing>;
export type FollowRequestsRepository = MiRepo<MiFollowRequest>;
export type GalleryLikesRepository = MiRepo<MiGalleryLike>;
export type GalleryPostsRepository = MiRepo<MiGalleryPost>;
export type HashtagsRepository = MiRepo<MiHashtag>;
export type InstancesRepository = MiRepo<MiInstance>;
export type MastodonCompatEntriesRepository = MiRepo<MiMastodonCompatEntry>;
export type MetasRepository = MiRepo<MiMeta>;
export type ModerationLogsRepository = MiRepo<MiModerationLog>;
export type MutingsRepository = MiRepo<MiMuting>;
export type RenoteMutingsRepository = MiRepo<MiRenoteMuting>;
export type NotesRepository = MiRepo<MiNote>;
export type NoteDraftsRepository = MiRepo<MiNoteDraft>;
export type NoteFavoritesRepository = MiRepo<MiNoteFavorite>;
export type NoteReactionsRepository = MiRepo<MiNoteReaction>;
export type NoteThreadMutingsRepository = MiRepo<MiNoteThreadMuting>;
export type PagesRepository = MiRepo<MiPage>;
export type PageLikesRepository = MiRepo<MiPageLike>;
export type PasswordResetRequestsRepository = MiRepo<MiPasswordResetRequest>;
export type PollsRepository = MiRepo<MiPoll>;
export type PollVotesRepository = MiRepo<MiPollVote>;
export type PromoNotesRepository = MiRepo<MiPromoNote>;
export type PromoReadsRepository = MiRepo<MiPromoRead>;
export type RegistrationTicketsRepository = MiRepo<MiRegistrationTicket>;
export type RegistryItemsRepository = MiRepo<MiRegistryItem>;
export type RelaysRepository = MiRepo<MiRelay>;
export type SigninsRepository = MiRepo<MiSignin>;
export type SwSubscriptionsRepository = MiRepo<MiSwSubscription>;
export type SystemAccountsRepository = MiRepo<MiSystemAccount>;
export type UsedUsernamesRepository = MiRepo<MiUsedUsername>;
export type UsersRepository = MiRepo<MiUser>;
export type UserIpsRepository = MiRepo<MiUserIp>;
export type UserKeypairsRepository = MiRepo<MiUserKeypair>;
export type UserListsRepository = MiRepo<MiUserList>;
export type UserListFavoritesRepository = MiRepo<MiUserListFavorite>;
export type UserListMembershipsRepository = MiRepo<MiUserListMembership>;
export type UserNotePiningsRepository = MiRepo<MiUserNotePining>;
export type UserPendingsRepository = MiRepo<MiUserPending>;
export type UserProfilesRepository = MiRepo<MiUserProfile>;
export type UserPublickeysRepository = MiRepo<MiUserPublickey>;
export type UserSecurityKeysRepository = MiRepo<MiUserSecurityKey>;
export type WebhooksRepository = MiRepo<MiWebhook>;
export type SystemWebhooksRepository = MiRepo<MiSystemWebhook>;
export type ChannelsRepository = MiRepo<MiChannel>;
export type RetentionAggregationsRepository = MiRepo<MiRetentionAggregation>;
export type RolesRepository = MiRepo<MiRole>;
export type RoleAssignmentsRepository = MiRepo<MiRoleAssignment>;
export type FlashsRepository = MiRepo<MiFlash>;
export type FlashLikesRepository = MiRepo<MiFlashLike>;
export type UserMemoRepository = MiRepo<MiUserMemo>;
export type ChatMessagesRepository = MiRepo<MiChatMessage>;
export type ChatRoomsRepository = MiRepo<MiChatRoom>;
export type ChatRoomMembershipsRepository = MiRepo<MiChatRoomMembership>;
export type ChatRoomInvitationsRepository = MiRepo<MiChatRoomInvitation>;
export type ChatApprovalsRepository = MiRepo<MiChatApproval>;
export type BubbleGameRecordsRepository = MiRepo<MiBubbleGameRecord>;
export type PariGameRecordsRepository = MiRepo<MiPariGameRecord>;
export type ReversiGamesRepository = MiRepo<MiReversiGame>;
export type ClientTelemetryHistogramHourlyRepository = MiRepo<MiClientTelemetryHistogramHourly>;
export type ClientTelemetryCounterHourlyRepository = MiRepo<MiClientTelemetryCounterHourly>;
