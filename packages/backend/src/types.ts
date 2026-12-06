/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const notificationTypes = [
	'note', 'follow', 'mention', 'reply', 'renote', 'quote', 'reaction', 'pollEnded',
	'scheduledNotePosted', 'scheduledNotePostFailed', 'receiveFollowRequest', 'followRequestAccepted',
	'roleAssigned', 'chatRoomInvitationReceived', 'achievementEarned', 'exportCompleted', 'login', 'createToken', 'app', 'test',
] as const;

export const groupedNotificationTypes = [...notificationTypes, 'reaction:grouped', 'renote:grouped'] as const;
export const obsoleteNotificationTypes = ['pollVote', 'groupInvited'] as const;
export const noteVisibilities = ['public', 'home', 'followers', 'specified'] as const;
export const noteReactionAcceptances = ['likeOnly', 'likeOnlyForRemote', 'nonSensitiveOnly', 'nonSensitiveOnlyForLocalLikeOnlyForRemote', null] as const;
export const mutedNoteReasons = ['word', 'manual', 'spam', 'other'] as const;
export const followingVisibilities = ['public', 'followers', 'private'] as const;
export const followersVisibilities = ['public', 'followers', 'private'] as const;
export const userExportableEntities = ['antenna', 'blocking', 'clip', 'customEmoji', 'favorite', 'following', 'muting', 'note', 'userList'] as const;
export const userImportableEntities = ['antenna', 'blocking', 'customEmoji', 'following', 'muting', 'userList'] as const;

export const moderationLogTypes = [
	'updateServerSettings', 'suspend', 'approve', 'decline', 'unsuspend', 'updateUserNote',
	'addCustomEmoji', 'updateCustomEmoji', 'deleteCustomEmoji',
	'assignRole', 'unassignRole', 'createRole', 'updateRole', 'deleteRole',
	'clearQueue', 'promoteQueue', 'pauseQueue', 'resumeQueue',
	'deleteDriveFile', 'deleteNote',
	'createGlobalAnnouncement', 'createUserAnnouncement', 'updateGlobalAnnouncement', 'updateUserAnnouncement', 'deleteGlobalAnnouncement', 'deleteUserAnnouncement',
	'resetPassword', 'suspendRemoteInstance', 'unsuspendRemoteInstance', 'updateRemoteInstanceNote',
	'markSensitiveDriveFile', 'unmarkSensitiveDriveFile', 'resolveAbuseReport', 'forwardAbuseReport', 'updateAbuseReportNote',
	'createInvitation', 'createAd', 'updateAd', 'deleteAd',
	'createAvatarDecoration', 'updateAvatarDecoration', 'deleteAvatarDecoration',
	'unsetMfa', 'unsetUserAvatar', 'unsetUserBanner',
	'createSystemWebhook', 'updateSystemWebhook', 'deleteSystemWebhook',
	'createAbuseReportNotificationRecipient', 'updateAbuseReportNotificationRecipient', 'deleteAbuseReportNotificationRecipient',
	'deleteAccount', 'deletePage', 'deleteFlash', 'deleteGalleryPost', 'deleteChatRoom', 'updateProxyAccountDescription',
] as const;

type UserLog = { userId: string; userUsername: string; userHost: string | null };
type FileLog = { fileId: string; fileUserId: string | null; fileUserUsername: string | null; fileUserHost: string | null };
type DiffLog<T = any> = { before: T; after: T };
type RoleRef = { roleId: string; roleName: string };

export type ModerationLogPayloads = {
	updateServerSettings: DiffLog<any | null>;
	suspend: UserLog;
	approve: UserLog;
	decline: UserLog;
	unsuspend: UserLog;
	updateUserNote: UserLog & DiffLog<string | null>;
	addCustomEmoji: { emojiId: string; emoji: any };
	updateCustomEmoji: { emojiId: string } & DiffLog;
	deleteCustomEmoji: { emojiId: string; emoji: any };
	assignRole: UserLog & RoleRef & { expiresAt: string | null };
	unassignRole: UserLog & RoleRef;
	createRole: { roleId: string; role: any };
	updateRole: { roleId: string } & DiffLog;
	deleteRole: { roleId: string; role: any };
	clearQueue: Record<string, never>;
	promoteQueue: Record<string, never>;
	pauseQueue: Record<string, never>;
	resumeQueue: Record<string, never>;
	deleteDriveFile: FileLog;
	deleteNote: { noteId: string; noteUserId: string; noteUserUsername: string; noteUserHost: string | null; note: any };
	createGlobalAnnouncement: { announcementId: string; announcement: any };
	createUserAnnouncement: { announcementId: string; announcement: any } & UserLog;
	updateGlobalAnnouncement: { announcementId: string } & DiffLog;
	updateUserAnnouncement: { announcementId: string } & DiffLog & UserLog;
	deleteGlobalAnnouncement: { announcementId: string; announcement: any };
	deleteUserAnnouncement: { announcementId: string; announcement: any } & UserLog;
	resetPassword: UserLog;
	suspendRemoteInstance: { id: string; host: string };
	unsuspendRemoteInstance: { id: string; host: string };
	updateRemoteInstanceNote: { id: string; host: string } & DiffLog<string | null>;
	markSensitiveDriveFile: FileLog;
	unmarkSensitiveDriveFile: FileLog;
	resolveAbuseReport: { reportId: string; report: any; forwarded?: boolean; resolvedAs?: string | null };
	forwardAbuseReport: { reportId: string; report: any };
	updateAbuseReportNote: { reportId: string; report: any } & DiffLog<string>;
	createInvitation: { invitations: any[] };
	createAd: { adId: string; ad: any };
	updateAd: { adId: string } & DiffLog;
	deleteAd: { adId: string; ad: any };
	createAvatarDecoration: { avatarDecorationId: string; avatarDecoration: any };
	updateAvatarDecoration: { avatarDecorationId: string } & DiffLog;
	deleteAvatarDecoration: { avatarDecorationId: string; avatarDecoration: any };
	unsetMfa: UserLog;
	unsetUserAvatar: UserLog & { fileId: string };
	unsetUserBanner: UserLog & { fileId: string };
	createSystemWebhook: { systemWebhookId: string; webhook: any };
	updateSystemWebhook: { systemWebhookId: string } & DiffLog;
	deleteSystemWebhook: { systemWebhookId: string; webhook: any };
	createAbuseReportNotificationRecipient: { recipientId: string; recipient: any };
	updateAbuseReportNotificationRecipient: { recipientId: string } & DiffLog;
	deleteAbuseReportNotificationRecipient: { recipientId: string; recipient: any };
	deleteAccount: UserLog;
	deletePage: { pageId: string; pageUserId: string; pageUserUsername: string; page: any };
	deleteFlash: { flashId: string; flashUserId: string; flashUserUsername: string; flash: any };
	deleteGalleryPost: { postId: string; postUserId: string; postUserUsername: string; post: any };
	deleteChatRoom: { roomId: string; room: any };
	updateProxyAccountDescription: DiffLog<string | null>;
};

export type Serialized<T> = {
	[K in keyof T]:
		T[K] extends Date ? string
		: T[K] extends (Date | null) ? (string | null)
		: T[K] extends Record<string, any> ? Serialized<T[K]>
		: T[K] extends (Record<string, any> | null) ? (Serialized<T[K]> | null)
		: T[K] extends (Record<string, any> | undefined) ? (Serialized<T[K]> | undefined)
		: T[K];
};

export type FilterUnionByProperty<Union, Property extends string | number | symbol, Condition> =
	Union extends Record<Property, Condition> ? Union : never;

export type Awaitable<T> = T | Promise<T>;
