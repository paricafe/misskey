/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, Optional } from '@nestjs/common';
import * as Redis from 'ioredis';
import * as Reversi from 'misskey-reversi';
import { IdService } from '@/core/IdService.js';
import type { EventEmitter } from 'events';
import type Emitter from 'strict-event-emitter-types';
import type { MiChannel, MiAntenna, MiUserList } from '@/models/social-models.js';
import type { MiUser } from '@/models/User.js';
import type { MiAccessToken, MiSignin } from '@/models/user-models.js';
import type { MiUserProfile } from '@/models/UserProfile.js';
import type { MiNote } from '@/models/Note.js';
import type { MiDriveFile } from '@/models/DriveFile.js';
import type { MiDriveFolder, MiClip, MiPage } from '@/models/content-models.js';
import type { MiAbuseUserReport } from '@/models/moderation-models.js';
import type { MiWebhook, MiSystemWebhook } from '@/models/system-models.js';
import type { MiMeta } from '@/models/Meta.js';
import { MiAvatarDecoration, MiChatMessage, MiChatRoom, MiReversiGame, MiRole, MiRoleAssignment } from '@/models/_.js';
import type { Packed } from '@/misc/json-schema.js';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import { bindThis } from '@/decorators.js';
import { Serialized } from '@/types.js';

export interface BroadcastTypes {
	emojiAdded: { emoji: Packed<'EmojiDetailed'> };
	emojiUpdated: { emojis: Packed<'EmojiDetailed'>[] };
	emojiDeleted: { emojis: Packed<'EmojiDetailed'>[] };
	announcementCreated: { announcement: Packed<'Announcement'> };
}

export interface MainEventTypes {
	notification: Packed<'Notification'>;
	mention: Packed<'Note'>;
	reply: Packed<'Note'>;
	renote: Packed<'Note'>;
	follow: Packed<'UserDetailedNotMe'>;
	followed: Packed<'UserLite'>;
	unfollow: Packed<'UserDetailedNotMe'>;
	meUpdated: Packed<'MeDetailed'>;
	pageEvent: { pageId: MiPage['id']; event: string; var: any; userId: MiUser['id']; user: Packed<'UserDetailed'> };
	urlUploadFinished: { marker?: string | null; file: Packed<'DriveFile'> };
	readAllNotifications: undefined;
	notificationFlushed: undefined;
	unreadNotification: Packed<'Notification'>;
	unreadAntenna: MiAntenna;
	newChatMessage: Packed<'ChatMessage'>;
	readAllChatMessages: undefined;
	readAllDirectMessages: undefined;
	chatRoomInvitationReceived: Packed<'ChatRoomInvitation'>;
	readAllAnnouncements: undefined;
	myTokenRegenerated: undefined;
	signin: { id: MiSignin['id']; createdAt: string; ip: string; headers: Record<string, any>; success: boolean };
	registryUpdated: { scope?: string[]; key: string; value: any | null };
	driveFileCreated: Packed<'DriveFile'>;
	readAntenna: MiAntenna;
	receiveFollowRequest: Packed<'UserLite'>;
	announcementCreated: { announcement: Packed<'Announcement'> };
}

export interface DriveEventTypes {
	fileCreated: Packed<'DriveFile'>; fileDeleted: MiDriveFile['id']; fileUpdated: Packed<'DriveFile'>;
	folderCreated: Packed<'DriveFolder'>; folderDeleted: MiDriveFolder['id']; folderUpdated: Packed<'DriveFolder'>;
}

export interface NoteEventTypes {
	pollVoted: { choice: number; userId: MiUser['id'] };
	deleted: { deletedAt: Date };
	updated: {
		cw: string | null;
		text: string;
		updatedAt: string;
		visibility?: MiNote['visibility'];
		tags?: string[];
		emojis?: Record<string, string>;
		fileIds?: string[];
		files?: Packed<'DriveFile'>[];
		poll?: Packed<'Note'>['poll'];
		pollVotesReset?: boolean;
	};
	reacted: { reaction: string; emoji?: { name: string; url: string } | null; userId: MiUser['id'] };
	unreacted: { reaction: string; userId: MiUser['id'] };
	repliesCountChanged: { delta: 1 | -1 };
	renoteCountChanged: { delta: 1 | -1 };
	childrenChanged: { action: 'added' | 'removed'; childId: MiNote['id'] };
}

type NoteStreamEventTypes = {
	[key in keyof NoteEventTypes]: {
		id: MiNote['id'];
		userId: MiNote['userId'];
		userHost?: MiNote['userHost'];
		channelId?: MiNote['channelId'];
		createdAt?: string;
		authorPolicy?: {
			requireSigninToViewContents?: boolean;
			makeNotesFollowersOnlyBefore?: number | null;
			makeNotesHiddenBefore?: number | null;
		};
		previousVisibility?: MiNote['visibility'];
		visibility: MiNote['visibility'];
		visibleUserIds: MiNote['visibleUserIds'];
		mentions: MiNote['mentions'];
		replyUserId: MiNote['replyUserId'];
		body: NoteEventTypes[key];
	};
};

export interface UserListEventTypes {
	userAdded: Packed<'UserLite'>; userRemoved: Packed<'UserLite'>;
	internalMembershipUpdated: { userId: MiUser['id'] }; internalListDeleted: undefined;
}

export interface ClipEventTypes { updated: undefined; deleted: undefined; }
export interface AntennaEventTypes { note: Packed<'Note'>; }
export interface RoleTimelineEventTypes { note: Packed<'Note'>; }
export interface AdminEventTypes { newAbuseUserReport: { id: MiAbuseUserReport['id']; targetUserId: MiUser['id']; reporterId: MiUser['id']; comment: string }; }
export interface ChatEventTypes {
	message: Packed<'ChatMessageLite'>; deleted: Packed<'ChatMessageLite'>['id'];
	react: { reaction: string; user?: Packed<'UserLite'>; messageId: MiChatMessage['id'] };
	unreact: { reaction: string; user?: Packed<'UserLite'>; messageId: MiChatMessage['id'] };
}
export interface ReversiEventTypes { matched: { game: Packed<'ReversiGameDetailed'> }; invited: { user: Packed<'User'> }; }
export interface ReversiGameEventTypes {
	changeReadyStates: { user1: boolean; user2: boolean };
	updateSettings: { userId: MiUser['id']; key: string; value: any };
	log: Reversi.Serializer.Log & { id: string | null };
	started: { game: Packed<'ReversiGameDetailed'> };
	ended: { winnerId: MiUser['id'] | null; game: Packed<'ReversiGameDetailed'> };
	canceled: { userId: MiUser['id'] };
}
export interface PariDashEventTypes {
	state: {
		playerId: string;
		name: string;
		x: number;
		trackPos: number;
		speed: number;
		themeId: number;
		nitro: boolean;
		playing: boolean;
		ts: number;
	};
	hit: {
		fromPlayerId: string;
		fromName: string;
		targetPlayerId: string;
		kind: 'side' | 'nitro' | 'rear';
	};
	pickup: {
		pickupId: number;
		playerId: string;
		name: string;
	};
	ram: {
		carKey: string;
		fromX: number;
		playerId: string;
	};
	leave: {
		playerId: string;
	};
}

type EventUnionFromDictionary<T extends object, U = { [K in keyof T]: { type: K; body: T[K] } }> = U[keyof U];
type UndefinedAsNullAll<T> = { [K in keyof T]: T[K] extends undefined ? null : T[K] };

export interface InternalEventTypes {
	accessTokenRevoked: { id: MiAccessToken['id']; userId: MiUser['id'] };
	chatRoomMemberLeft: { roomId: MiChatRoom['id']; userId: MiUser['id'] };
	userChangeSuspendedState: { id: MiUser['id']; isSuspended: MiUser['isSuspended'] };
	userChangeDeletedState: { id: MiUser['id']; isDeleted: MiUser['isDeleted'] };
	userTokenRegenerated: { id: MiUser['id']; oldToken: string; newToken: string };
	remoteUserUpdated: { id: MiUser['id'] }; localUserUpdated: { id: MiUser['id'] };
	follow: { followerId: MiUser['id']; followeeId: MiUser['id'] }; unfollow: { followerId: MiUser['id']; followeeId: MiUser['id'] };
	blockingCreated: { blockerId: MiUser['id']; blockeeId: MiUser['id'] }; blockingDeleted: { blockerId: MiUser['id']; blockeeId: MiUser['id'] };
	policiesUpdated: MiRole['policies']; roleCreated: MiRole; roleDeleted: MiRole; roleUpdated: MiRole;
	userRoleAssigned: MiRoleAssignment; userRoleUnassigned: MiRoleAssignment;
	webhookCreated: MiWebhook; webhookDeleted: MiWebhook; webhookUpdated: MiWebhook;
	systemWebhookCreated: MiSystemWebhook; systemWebhookDeleted: MiSystemWebhook; systemWebhookUpdated: MiSystemWebhook;
	antennaCreated: MiAntenna; antennaDeleted: MiAntenna; antennaUpdated: MiAntenna;
	avatarDecorationCreated: MiAvatarDecoration; avatarDecorationDeleted: MiAvatarDecoration; avatarDecorationUpdated: MiAvatarDecoration;
	metaUpdated: { before?: MiMeta; after: MiMeta };
	followChannel: { userId: MiUser['id']; channelId: MiChannel['id'] }; unfollowChannel: { userId: MiUser['id']; channelId: MiChannel['id'] };
	muteChannel: { userId: MiUser['id']; channelId: MiChannel['id'] }; unmuteChannel: { userId: MiUser['id']; channelId: MiChannel['id'] };
	updateUserProfile: MiUserProfile;
	mute: { muterId: MiUser['id']; muteeId: MiUser['id'] }; unmute: { muterId: MiUser['id']; muteeId: MiUser['id'] };
	renoteMute: { muterId: MiUser['id']; muteeId: MiUser['id'] }; renoteUnmute: { muterId: MiUser['id']; muteeId: MiUser['id'] };
	localEmojisUpdated: Record<string, never>; adUpdated: Record<string, never>;
	userListMemberAdded: { userListId: MiUserList['id']; memberId: MiUser['id'] }; userListMemberRemoved: { userListId: MiUserList['id']; memberId: MiUser['id'] };
}

export type EventTypesToEventPayload<T> = EventUnionFromDictionary<UndefinedAsNullAll<{ [K in keyof T]: Serialized<T[K]> }>>;

export type GlobalEvents = {
	internal: { name: 'internal'; payload: EventTypesToEventPayload<InternalEventTypes> };
	broadcast: { name: 'broadcast'; payload: EventTypesToEventPayload<BroadcastTypes> };
	main: { name: `mainStream:${MiUser['id']}`; payload: EventTypesToEventPayload<MainEventTypes> };
	drive: { name: `driveStream:${MiUser['id']}`; payload: EventTypesToEventPayload<DriveEventTypes> };
	note: { name: `noteStream:${MiNote['id']}`; payload: EventTypesToEventPayload<NoteStreamEventTypes> };
	userList: { name: `userListStream:${MiUserList['id']}`; payload: EventTypesToEventPayload<UserListEventTypes> };
	clip: { name: `clipStream:${MiClip['id']}`; payload: EventTypesToEventPayload<ClipEventTypes> };
	roleTimeline: { name: `roleTimelineStream:${MiRole['id']}`; payload: EventTypesToEventPayload<RoleTimelineEventTypes> };
	antenna: { name: `antennaStream:${MiAntenna['id']}`; payload: EventTypesToEventPayload<AntennaEventTypes> };
	admin: { name: `adminStream:${MiUser['id']}`; payload: EventTypesToEventPayload<AdminEventTypes> };
	notes: { name: 'notesStream'; payload: Serialized<Packed<'Note'>> };
	chatUser: { name: `chatUserStream:${MiUser['id']}-${MiUser['id']}`; payload: EventTypesToEventPayload<ChatEventTypes> };
	chatRoom: { name: `chatRoomStream:${MiChatRoom['id']}`; payload: EventTypesToEventPayload<ChatEventTypes> };
	chatRoomMembership: { name: `chatRoomMembership:${MiChatRoom['id']}:${MiUser['id']}`; payload: EventTypesToEventPayload<Pick<InternalEventTypes, 'chatRoomMemberLeft'>> };
	blocking: { name: `blocking:${MiUser['id']}`; payload: EventTypesToEventPayload<Pick<InternalEventTypes, 'blockingCreated' | 'blockingDeleted'>> };
	relationship: { name: `relationship:${MiUser['id']}`; payload: EventTypesToEventPayload<Pick<InternalEventTypes, 'unfollow'>> };
	reversi: { name: `reversiStream:${MiUser['id']}`; payload: EventTypesToEventPayload<ReversiEventTypes> };
	reversiGame: { name: `reversiGameStream:${MiReversiGame['id']}`; payload: EventTypesToEventPayload<ReversiGameEventTypes> };
	pariDash: { name: 'pariDashStream'; payload: EventTypesToEventPayload<PariDashEventTypes> };
};

type EventEmitterDictionary = { [x in keyof GlobalEvents]: Emitter.default<EventEmitter, { [y in GlobalEvents[x]['name']]: (e: GlobalEvents[x]['payload']) => void }> };
type UnionToIntersection<U> = (U extends any ? (k: U) => void : never) extends ((k: infer I) => void) ? I : never;
export type StreamEventEmitter = UnionToIntersection<EventEmitterDictionary[keyof GlobalEvents]>;
export type StreamChannels = GlobalEvents[keyof GlobalEvents]['name'];

@Injectable()
export class GlobalEventService {
	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.redisForPub) private redisForPub: Redis.Redis,
		@Optional() private idService?: IdService,
	) {}

	@bindThis
	private publish(channel: StreamChannels, type: string | null, value?: any): Promise<number> {
		return this.redisForPub.publish(this.config.host, JSON.stringify({ channel, message: type == null ? value : { type, body: value ?? null } }));
	}

	@bindThis public publishInternalEvent<K extends keyof InternalEventTypes>(type: K, value?: InternalEventTypes[K]): Promise<number> { return this.publish('internal', type, value); }
	@bindThis public publishBroadcastStream<K extends keyof BroadcastTypes>(type: K, value?: BroadcastTypes[K]): void { void this.publish('broadcast', type, value); }
	@bindThis public publishMainStream<K extends keyof MainEventTypes>(userId: MiUser['id'], type: K, value?: MainEventTypes[K]): Promise<number> { return this.publish(`mainStream:${userId}`, type, value); }
	@bindThis public publishDriveStream<K extends keyof DriveEventTypes>(userId: MiUser['id'], type: K, value?: DriveEventTypes[K]): void { void this.publish(`driveStream:${userId}`, type, value); }
	@bindThis
	public publishNoteStream<K extends keyof NoteEventTypes>(
		note: MiNote & { createdAt?: string; previousVisibility?: MiNote['visibility'] },
		type: K,
		value?: NoteEventTypes[K],
	): void {
		let createdAt = note.createdAt;
		if (createdAt == null && typeof note.id === 'string' && typeof this.idService?.parse === 'function') {
			try {
				const parsed = this.idService.parse(note.id).date;
				if (!Number.isNaN(parsed.getTime())) {
					createdAt = parsed.toISOString();
				}
			} catch {
			}
		}
		void this.publish(`noteStream:${note.id}`, type, {
			id: note.id,
			userId: note.userId,
			userHost: note.userHost ?? null,
			channelId: note.channelId ?? null,
			...(createdAt != null ? { createdAt } : {}),
			...(note.previousVisibility != null ? { previousVisibility: note.previousVisibility } : {}),
			...(note.user != null ? {
				authorPolicy: {
					requireSigninToViewContents: note.user.requireSigninToViewContents,
					makeNotesFollowersOnlyBefore: note.user.makeNotesFollowersOnlyBefore,
					makeNotesHiddenBefore: note.user.makeNotesHiddenBefore,
				},
			} : {}),
			visibility: note.visibility,
			visibleUserIds: note.visibleUserIds,
			mentions: note.mentions,
			replyUserId: note.replyUserId,
			body: value,
		});
	}
	@bindThis public publishUserListStream<K extends keyof UserListEventTypes>(listId: MiUserList['id'], type: K, value?: UserListEventTypes[K]): Promise<number> { return this.publish(`userListStream:${listId}`, type, value); }
	@bindThis public publishClipStream<K extends keyof ClipEventTypes>(clipId: MiClip['id'], type: K, value?: ClipEventTypes[K]): void { void this.publish(`clipStream:${clipId}`, type, value); }
	@bindThis public publishAntennaStream<K extends keyof AntennaEventTypes>(antennaId: MiAntenna['id'], type: K, value?: AntennaEventTypes[K]): void { void this.publish(`antennaStream:${antennaId}`, type, value); }
	@bindThis public publishRoleTimelineStream<K extends keyof RoleTimelineEventTypes>(roleId: MiRole['id'], type: K, value?: RoleTimelineEventTypes[K]): void { void this.publish(`roleTimelineStream:${roleId}`, type, value); }
	@bindThis public publishNotesStream(note: Packed<'Note'>): void { void this.publish('notesStream', null, note); }
	@bindThis public publishAdminStream<K extends keyof AdminEventTypes>(userId: MiUser['id'], type: K, value?: AdminEventTypes[K]): void { void this.publish(`adminStream:${userId}`, type, value); }
	@bindThis public publishChatUserStream<K extends keyof ChatEventTypes>(fromUserId: MiUser['id'], toUserId: MiUser['id'], type: K, value?: ChatEventTypes[K]): void { void this.publish(`chatUserStream:${fromUserId}-${toUserId}`, type, value); }
	@bindThis public publishChatRoomStream<K extends keyof ChatEventTypes>(toRoomId: MiChatRoom['id'], type: K, value?: ChatEventTypes[K]): void { void this.publish(`chatRoomStream:${toRoomId}`, type, value); }
	@bindThis public publishReversiStream<K extends keyof ReversiEventTypes>(userId: MiUser['id'], type: K, value?: ReversiEventTypes[K]): void { void this.publish(`reversiStream:${userId}`, type, value); }
	@bindThis public publishReversiGameStream<K extends keyof ReversiGameEventTypes>(gameId: MiReversiGame['id'], type: K, value?: ReversiGameEventTypes[K]): void { void this.publish(`reversiGameStream:${gameId}`, type, value); }
	@bindThis public publishPariDashStream<K extends keyof PariDashEventTypes>(type: K, value?: PariDashEventTypes[K]): void { void this.publish('pariDashStream', type, value); }
}
