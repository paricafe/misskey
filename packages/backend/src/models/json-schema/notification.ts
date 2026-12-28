/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { s } from '@/misc/schema-dsl.js';
import { notificationTypes, userExportableEntities } from '@/types.js';

const baseSchema = s.bareObj({
	id: s.id(),
	createdAt: s.date(),
	type: s.en([...notificationTypes, 'reaction:grouped', 'renote:grouped']),
});

const userProps = { user: s.ref('UserLite'), userId: s.id() } as const;
const noteProps = { ...userProps, note: s.ref('Note') } as const;

function notif<const T extends string>(type: T): {
	readonly type: 'object';
	readonly properties: typeof baseSchema.properties & { readonly type: { readonly type: 'string'; readonly optional: false; readonly nullable: false; readonly enum: readonly [T] } };
};
function notif<const T extends string, const P extends Record<string, Record<string, unknown>>>(type: T, props: P): {
	readonly type: 'object';
	readonly properties: typeof baseSchema.properties & { readonly type: { readonly type: 'string'; readonly optional: false; readonly nullable: false; readonly enum: readonly [T] } } & P;
};

function notif(type: string, props?: Record<string, Record<string, unknown>>) {
	return { type: 'object' as const, properties: { ...baseSchema.properties, type: s.en([type]), ...props } };
}

export const packedNotificationSchema = {
	type: 'object',
	oneOf: [
		notif('note', noteProps),
		notif('mention', noteProps),
		notif('reply', noteProps),
		notif('renote', noteProps),
		notif('quote', noteProps),
		notif('reaction', { ...noteProps, reaction: s.str() }),
		notif('pollEnded', noteProps),
		notif('scheduledNotePosted', { note: s.ref('Note') }),
		notif('scheduledNotePostFailed', { noteDraft: s.ref('NoteDraft') }),
		notif('follow', userProps),
		notif('receiveFollowRequest', userProps),
		notif('followRequestAccepted', { ...userProps, message: s.strN() }),
		notif('roleAssigned', { role: s.ref('Role') }),
		notif('chatRoomInvitationReceived', { invitation: s.ref('ChatRoomInvitation') }),
		notif('achievementEarned', { achievement: { ref: 'AchievementName' } }),
		notif('exportCompleted', { exportedEntity: s.en(userExportableEntities), fileId: s.id() }),
		notif('login'),
		notif('createToken'),
		notif('app', { body: s.str(), header: s.strN(), icon: s.strN() }),
		notif('reaction:grouped', {
			newestId: s.idO(),
			note: s.ref('Note'),
			reactions: s.arr(s.bareObj({ user: s.ref('UserLite'), reaction: s.str() }, { required: ['user', 'reaction'] })),
		}),
		notif('renote:grouped', { newestId: s.idO(), note: s.ref('Note'), users: s.arr(s.ref('UserLite')) }),
		notif('test'),
	],
} as const;
