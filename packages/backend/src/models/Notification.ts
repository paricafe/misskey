/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { userExportableEntities } from '@/types.js';
import type { MiAccessToken } from './user-models.js';
import type { MiDriveFile } from './DriveFile.js';
import type { MiNote } from './Note.js';
import type { MiNoteDraft } from './NoteDraft.js';
import type { MiRole } from './Role.js';
import type { MiUser } from './User.js';

type Notif<T extends string, P = never> = T extends string
	? ([P] extends [never] ? { type: T; id: string; createdAt: string } : { type: T; id: string; createdAt: string } & P)
	: never;

export type MiNotification =
	| Notif<'note' | 'mention' | 'reply' | 'quote' | 'pollEnded', { notifierId: MiUser['id']; noteId: MiNote['id'] }>
	| Notif<'renote', { notifierId: MiUser['id']; noteId: MiNote['id']; targetNoteId: MiNote['id'] }>
	| Notif<'reaction', { notifierId: MiUser['id']; noteId: MiNote['id']; reaction: string }>
	| Notif<'follow' | 'receiveFollowRequest', { notifierId: MiUser['id'] }>
	| Notif<'followRequestAccepted', { notifierId: MiUser['id']; message: string | null }>
	| Notif<'scheduledNotePosted', { noteId: MiNote['id'] }>
	| Notif<'scheduledNotePostFailed', { noteDraftId: MiNoteDraft['id'] }>
	| Notif<'roleAssigned', { roleId: MiRole['id'] }>
	| Notif<'chatRoomInvitationReceived', { notifierId: MiUser['id']; invitationId: string }>
	| Notif<'achievementEarned', { achievement: string }>
	| Notif<'exportCompleted', { exportedEntity: typeof userExportableEntities[number]; fileId: MiDriveFile['id'] }>
	| Notif<'login' | 'createToken' | 'test'>
	| Notif<'app', { customBody: string; customHeader: string | null; customIcon: string | null; appAccessTokenId: MiAccessToken['id'] | null }>;

export type MiGroupedNotification =
	| MiNotification
	| Notif<'reaction:grouped', { newestId?: string; noteId: MiNote['id']; reactions: { userId: string; reaction: string }[] }>
	| Notif<'renote:grouped', { newestId?: string; noteId: MiNote['id']; renoteNoteIds?: MiNote['id'][]; userIds: string[] }>;
