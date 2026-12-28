/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { BadgeNames, PushNotificationDataMap } from '@/types.js';
import { fetchWithTimeout } from '@@/js/network-transport.js';
import { char2fileName } from '@/scripts/twemoji-base.js';
import { cli } from '@/scripts/operations.js';
import { getAccountFromId } from '@/scripts/get-account-from-id.js';
import { swLang } from '@/scripts/lang.js';
import { getUserName } from '@/scripts/get-user-name.js';
import { getDirectMessageChatPath, getDirectMessageNotificationTag, isDirectMessageNote } from '@/scripts/direct-message.js';

const closeNotificationsByTags = async (tags: string[]): Promise<void> => {
	for (const n of (await Promise.all(tags.map(tag => globalThis.registration.getNotifications({ tag })))).flat()) {
		n.close();
	}
};

const iconUrl = (name: BadgeNames): string => `/static-assets/tabler-badges/${name}.png`;

export async function createNotification<K extends keyof PushNotificationDataMap>(data: PushNotificationDataMap[K]): Promise<void> {
	const n = await composeNotification(data);

	if (n) {
		return globalThis.registration.showNotification(...n);
	} else {
		console.error('Could not compose notification', data);
		return createEmptyNotification();
	}
}

async function getSwI18n() {
	try {
		return await (swLang.i18n ?? swLang.fetchLocale());
	} catch {
		return null;
	}
}

async function composeNotification(data: PushNotificationDataMap[keyof PushNotificationDataMap]): Promise<[string, NotificationOptions] | null> {
	const i18n = await getSwI18n();
	if (i18n == null) return null;
	switch (data.type) {
		case 'notification': {
			const isDirectNote = 'note' in data.body && isDirectMessageNote(data.body.note);
			const dmChatPath = isDirectNote && 'note' in data.body ? getDirectMessageChatPath(data.body.note, data.userId) : null;
			const dmTag = getDirectMessageNotificationTag(data.userId, dmChatPath);
			const composeDirectMessageNotification = (user: { name?: string | null; username: string; avatarUrl?: string | null }): [string, NotificationOptions] => [
				getUserName(user),
				{
					body: i18n.ts.directMessage,
					icon: user.avatarUrl ?? undefined,
					badge: iconUrl('messages'),
					...(dmTag ? { tag: dmTag, renotify: true } : {}),
					data,
				},
			];
			switch (data.body.type) {
				case 'follow': {
					const account = await getAccountFromId(data.userId);
					if (!account) return null;
					const userDetail = await cli.request('users/show', { userId: data.body.userId }, account.token);
					return [i18n.ts._notification.youWereFollowed, {
						body: getUserName(data.body.user),
						icon: data.body.user.avatarUrl ?? undefined,
						badge: iconUrl('user-plus'),
						data,
						actions: userDetail.isFollowing ? [] : [
							{
								action: 'follow',
								title: i18n.ts._notification._actions.followBack,
							},
						],
					}];
				}

				case 'mention':
					if (isDirectNote) return composeDirectMessageNotification(data.body.user);
					return [i18n.tsx._notification.youGotMention({ name: getUserName(data.body.user) }), {
						body: data.body.note.text ?? '',
						icon: data.body.user.avatarUrl ?? undefined,
						badge: iconUrl('at'),
						data,
						actions: [
							{
								action: 'reply',
								title: i18n.ts._notification._actions.reply,
							},
						],
					}];

				case 'reply':
					if (isDirectNote) return composeDirectMessageNotification(data.body.user);
					return [i18n.tsx._notification.youGotReply({ name: getUserName(data.body.user) }), {
						body: data.body.note.text ?? '',
						icon: data.body.user.avatarUrl ?? undefined,
						badge: iconUrl('arrow-back-up'),
						data,
						actions: [
							{
								action: 'reply',
								title: i18n.ts._notification._actions.reply,
							},
						],
					}];

				case 'renote':
					return [i18n.tsx._notification.youRenoted({ name: getUserName(data.body.user) }), {
						body: isDirectNote ? i18n.ts.directMessage : (data.body.note.text ?? ''),
						icon: data.body.user.avatarUrl ?? undefined,
						badge: iconUrl('repeat'),
						data,
						actions: [
							{
								action: 'showUser',
								title: getUserName(data.body.user),
							},
						],
					}];

				case 'quote':
					if (isDirectNote) return composeDirectMessageNotification(data.body.user);
					return [i18n.tsx._notification.youGotQuote({ name: getUserName(data.body.user) }), {
						body: data.body.note.text ?? '',
						icon: data.body.user.avatarUrl ?? undefined,
						badge: iconUrl('quote'),
						data,
						actions: [
							{
								action: 'reply',
								title: i18n.ts._notification._actions.reply,
							},
							...((data.body.note.visibility === 'public' || data.body.note.visibility === 'home') ? [
								{
									action: 'renote',
									title: i18n.ts._notification._actions.renote,
								},
							] : []),
						],
					}];

				case 'note':
					return [i18n.ts._notification.newNote + ': ' + getUserName(data.body.user), {
						body: data.body.note.text ?? '',
						icon: data.body.user.avatarUrl ?? undefined,
						data,
					}];

				case 'reaction': {
					let reaction = data.body.reaction;
					let badge: string | undefined;

					if (reaction.startsWith(':')) {
						const name = reaction.substring(1, reaction.length - 1);
						const badgeUrl = new URL(`/emoji/${name}.webp`, origin);
						badgeUrl.searchParams.set('badge', '1');
						badge = badgeUrl.href;
						reaction = name.split('@')[0];
					} else {
						badge = `/twemoji-badge/${char2fileName(reaction)}.png`;
					}

					if (await fetchWithTimeout(badge, undefined, 5_000).then(res => res.status !== 200).catch(() => true)) {
						badge = iconUrl('plus');
					}

					const tag = `reaction:${data.body.note.id}`;
					return [`${reaction} ${getUserName(data.body.user)}`, {
						body: isDirectNote ? i18n.ts.directMessage : (data.body.note.text ?? ''),
						icon: data.body.user.avatarUrl ?? undefined,
						tag,
						badge,
						data,
						actions: [
							{
								action: 'showUser',
								title: getUserName(data.body.user),
							},
						],
					}];
				}

				case 'receiveFollowRequest':
					return [i18n.ts._notification.youReceivedFollowRequest, {
						body: getUserName(data.body.user),
						icon: data.body.user.avatarUrl ?? undefined,
						badge: iconUrl('user-plus'),
						data,
						actions: [
							{
								action: 'accept',
								title: i18n.ts.accept,
							},
							{
								action: 'reject',
								title: i18n.ts.reject,
							},
						],
					}];

				case 'followRequestAccepted':
					return [i18n.ts._notification.yourFollowRequestAccepted, {
						body: getUserName(data.body.user),
						icon: data.body.user.avatarUrl ?? undefined,
						badge: iconUrl('circle-check'),
						data,
					}];

				case 'achievementEarned':
					return [i18n.ts._notification.achievementEarned, {
						body: i18n.ts._achievements._types[`_${data.body.achievement}`].title,
						badge: iconUrl('medal'),
						data,
						tag: `achievement:${data.body.achievement}`,
					}];

				case 'login':
					return [i18n.ts._notification.login, {
						badge: iconUrl('login-2'),
						data,
					}];

				case 'exportCompleted': {
					const entityName = {
						antenna: i18n.ts.antennas,
						blocking: i18n.ts.blockedUsers,
						clip: i18n.ts.clips,
						customEmoji: i18n.ts.customEmojis,
						favorite: i18n.ts.favorites,
						following: i18n.ts.following,
						muting: i18n.ts.mutedUsers,
						note: i18n.ts.notes,
						userList: i18n.ts.lists,
					} as const satisfies Record<typeof data.body.exportedEntity, string>;

					return [i18n.tsx._notification.exportOfXCompleted({ x: entityName[data.body.exportedEntity] }), {
						badge: iconUrl('circle-check'),
						data,
					}];
				}

				case 'pollEnded':
					return [i18n.ts._notification.pollEnded, {
						body: data.body.note.text ?? '',
						badge: iconUrl('chart-arrows'),
						data,
					}];

				case 'app':
					return [data.body.header ?? data.body.body, {
						body: data.body.header ? data.body.body : '',
						icon: data.body.icon ?? undefined,
						data,
					}];

				case 'test':
					return [i18n.ts._notification.testNotification, {
						body: i18n.ts._notification.notificationWillBeDisplayedLikeThis,
						badge: iconUrl('bell'),
						data,
					}];

				default:
					return null;
			}
		}
		case 'unreadAntennaNote':
			return [i18n.tsx._notification.unreadAntennaNote({ name: data.body.antenna.name }), {
				body: `${getUserName(data.body.note.user)}: ${data.body.note.text ?? ''}`,
				icon: data.body.note.user.avatarUrl ?? undefined,
				badge: iconUrl('antenna'),
				tag: `antenna:${data.body.antenna.id}`,
				data,
				renotify: true,
			}];
		case 'newChatMessage':
			if (data.body.toRoom != null) {
				return [`${data.body.toRoom.name}: ${getUserName(data.body.fromUser)}: ${data.body.text}`, {
					icon: data.body.fromUser.avatarUrl ?? undefined,
					badge: iconUrl('messages'),
					tag: `chat:room:${data.body.toRoomId}`,
					data,
					renotify: true,
				}];
			} else {
				return [`${getUserName(data.body.fromUser)}: ${data.body.text}`, {
					icon: data.body.fromUser.avatarUrl ?? undefined,
					badge: iconUrl('messages'),
					tag: `chat:user:${data.body.fromUserId}`,
					data,
					renotify: true,
				}];
			}
		default:
			return null;
	}
}

export async function createEmptyNotification(): Promise<void> {
	const i18n = await getSwI18n();
	await globalThis.registration.showNotification(
		(new URL(origin)).host,
		{
			body: `Misskey v${_VERSION_}`,
			silent: true,
			badge: iconUrl('null'),
			tag: 'read_notification',
			actions: [
				{
					action: 'markAllAsRead',
					title: i18n?.ts?.markAllAsRead ?? 'Mark all as read',
				},
				{
					action: 'settings',
					title: i18n?.ts?.notificationSettings ?? 'Notification settings',
				},
			],
			data: {},
		},
	);
	return new Promise<void>(res => {
		setTimeout(async () => {
			try {
				await closeNotificationsByTags(['user_visible_auto_notification']);
			} finally {
				res();
			}
		}, 1000);
	});
}
