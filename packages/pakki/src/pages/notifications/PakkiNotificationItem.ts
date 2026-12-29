/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useState } from 'react';
import { getEmojiNameFromReaction, normalizeLocalReaction } from '@@/js/emoji-name.js';
import { notePage } from '@@/js/note.js';
import { userPage } from '@@/js/user.js';
import { pakkiApi } from '../../core/api-client.js';
import { useOptionalPakkiBridge, usePakkiSnapshotField } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { usePakkiAccountDetails } from '../../core/settings-context.js';
import { PakkiMfm } from '../../mfm/PakkiMfm.js';
import { PakkiTime } from '../../mfm/PakkiMfmLeafNodes.js';
import { getPakkiNoteSummary } from '../../note/pakki-note-actions.js';
import { PakkiReactionIcon } from '../../note/PakkiReactionIcon.js';
import { PakkiUserName } from '../../note/PakkiUserName.js';
import { checkPakkiWordMute, usePakkiNoteContext } from '../../note/note-context.js';
import { cx, Fragment, h } from '../../shell/h.js';
import { PakkiAvatar } from '../../ui/PakkiAvatar.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import styles from './pakki-notifications.module.scss';
import type { PakkiAvatarUser } from '../../ui/PakkiAvatar.js';
import type * as Misskey from 'misskey-js';
import type { CSSProperties, MouseEvent as ReactMouseEvent, ReactNode } from 'react';

export type PakkiNotificationItemProps = {
	notification: Misskey.entities.Notification;
	withTime?: boolean;
	full?: boolean;
	contentVisibilityAuto?: boolean;
	className?: string;
	style?: CSSProperties;
	onNavigate?: (path: string) => void;
};

type ExportCompletedNotification = Extract<Misskey.entities.Notification, { type: 'exportCompleted' }>;
type ReactionGroupedNotification = Extract<Misskey.entities.Notification, { type: 'reaction:grouped' }>;

const SELF_AVATAR_TYPES = new Set([
	'roleAssigned',
	'achievementEarned',
	'exportCompleted',
	'login',
	'createToken',
	'scheduledNotePosted',
	'scheduledNotePostFailed',
]);

const USER_HEADER_TYPES = new Set([
	'follow',
	'mention',
	'reply',
	'renote',
	'quote',
	'reaction',
	'receiveFollowRequest',
	'followRequestAccepted',
]);

const SUB_ICON_BY_TYPE: Readonly<Record<string, { cls: string; icon: string }>> = {
	follow: { cls: styles.t_follow, icon: 'ti ti-plus' },
	receiveFollowRequest: { cls: styles.t_receiveFollowRequest, icon: 'ti ti-clock' },
	followRequestAccepted: { cls: styles.t_followRequestAccepted, icon: 'ti ti-check' },
	renote: { cls: styles.t_renote, icon: 'ti ti-repeat' },
	reply: { cls: styles.t_reply, icon: 'ti ti-arrow-back-up' },
	mention: { cls: styles.t_mention, icon: 'ti ti-at' },
	quote: { cls: styles.t_quote, icon: 'ti ti-quote' },
	pollEnded: { cls: styles.t_pollEnded, icon: 'ti ti-chart-arrows' },
	scheduledNotePosted: { cls: styles.t_scheduledNotePosted, icon: 'ti ti-send' },
	scheduledNotePostFailed: { cls: styles.t_scheduledNotePostFailed, icon: 'ti ti-alert-triangle' },
	achievementEarned: { cls: styles.t_achievementEarned, icon: 'ti ti-medal' },
	exportCompleted: { cls: styles.t_exportCompleted, icon: 'ti ti-archive' },
	login: { cls: styles.t_login, icon: 'ti ti-login-2' },
	createToken: { cls: styles.t_createToken, icon: 'ti ti-key' },
	chatRoomInvitationReceived: { cls: styles.t_chatRoomInvitationReceived, icon: 'ti ti-messages' },
};

function getExportEntityLabel(entity: ExportCompletedNotification['exportedEntity']): string {
	switch (entity) {
		case 'antenna': return pakkiI18n.ts.antennas;
		case 'blocking': return pakkiI18n.ts.blockedUsers;
		case 'clip': return pakkiI18n.ts.clips;
		case 'customEmoji': return pakkiI18n.ts.customEmojis;
		case 'favorite': return pakkiI18n.ts.favorites;
		case 'following': return pakkiI18n.ts.following;
		case 'muting': return pakkiI18n.ts.mutedUsers;
		case 'note': return pakkiI18n.ts.notes;
		case 'userList': return pakkiI18n.ts.lists;
		default: return String(entity);
	}
}

function getActualReactedUsersCount(notification: ReactionGroupedNotification): number {
	return new Set(notification.reactions.map((reaction) => reaction.user.id)).size;
}

function normalizeReactionForIcon(reaction: string): string {
	return normalizeLocalReaction(reaction);
}

function resolveReactionEmojiUrl(
	reaction: string,
	note: Misskey.entities.Note | undefined,
): string | undefined {
	const emojis = note?.reactionEmojis;
	if (!emojis) return undefined;
	const name = getEmojiNameFromReaction(reaction);
	return emojis[name] ?? emojis[reaction];
}

export function PakkiNotificationItem({
	notification,
	withTime = false,
	full = false,
	contentVisibilityAuto = true,
	className,
	style,
	onNavigate,
}: PakkiNotificationItemProps) {
	const bridge = useOptionalPakkiBridge();
	const snapshotUser = usePakkiSnapshotField('user');
	const noteCtx = usePakkiNoteContext();
	const accountDetails = usePakkiAccountDetails();

	const [followRequestDone, setFollowRequestDone] = useState(false);

	useEffect(() => {
		setFollowRequestDone(false);
	}, [notification.id]);

	const navigateToPath = useCallback((path: string) => {
		if (onNavigate) {
			onNavigate(path);
		} else if (noteCtx?.onNavigate) {
			noteCtx.onNavigate(path);
		} else {
			bridge?.actions.navigate(path);
		}
	}, [bridge, noteCtx, onNavigate]);

	const handleLinkClick = useCallback((ev: ReactMouseEvent<HTMLAnchorElement>, path: string) => {
		if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
		ev.preventDefault();
		navigateToPath(path);
	}, [navigateToPath]);

	const acceptFollowRequest = useCallback(() => {
		if (!('user' in notification)) return;
		setFollowRequestDone(true);
		void pakkiApi('following/requests/accept', { userId: notification.user.id }).catch(() => {});
	}, [notification]);

	const rejectFollowRequest = useCallback(() => {
		if (!('user' in notification)) return;
		setFollowRequestDone(true);
		void pakkiApi('following/requests/reject', { userId: notification.user.id }).catch(() => {});
	}, [notification]);

	const selfUser: PakkiAvatarUser | null = noteCtx?.currentUser ?? snapshotUser ?? null;
	const mutedWords = noteCtx?.mutedWords ?? accountDetails?.mutedWords;

	const renderAvatar = (user: PakkiAvatarUser, avatarClassName: string) => h(PakkiAvatar, {
		className: avatarClassName,
		user,
		link: true,
		preview: true,
		onNavigate: navigateToPath,
		onPreviewEnter: noteCtx?.onUserPreviewEnter,
		onPreviewLeave: noteCtx?.onUserPreviewLeave,
	});

	const renderHeadIcon = (): ReactNode => {
		if (['pollEnded', 'note'].includes(notification.type) && 'note' in notification) {
			return renderAvatar(notification.note.user, styles.icon);
		}
		if (SELF_AVATAR_TYPES.has(notification.type)) {
			return selfUser != null
				? renderAvatar(selfUser, styles.icon)
				: h('div', { className: styles.icon, 'aria-hidden': true });
		}
		if (notification.type === 'reaction:grouped' && notification.note.reactionAcceptance === 'likeOnly') {
			return h('div', { className: cx(styles.icon, styles.icon_reactionGroupHeart) },
				h('i', { className: 'ti ti-heart', style: { lineHeight: 1 } }),
			);
		}
		if (notification.type === 'reaction:grouped') {
			return h('div', { className: cx(styles.icon, styles.icon_reactionGroup) },
				h('i', { className: 'ti ti-plus', style: { lineHeight: 1 } }),
			);
		}
		if (notification.type === 'renote:grouped') {
			return h('div', { className: cx(styles.icon, styles.icon_renoteGroup) },
				h('i', { className: 'ti ti-repeat', style: { lineHeight: 1 } }),
			);
		}
		if ('user' in notification && notification.user != null) {
			return renderAvatar(notification.user, styles.icon);
		}
		if ('icon' in notification && notification.icon != null) {
			return h('img', {
				className: cx(styles.icon, styles.icon_app),
				src: notification.icon,
				alt: '',
			});
		}
		return null;
	};

	const renderSubIcon = (): ReactNode => {
		if (notification.type === 'roleAssigned') {
			return h('div', {
				className: cx(styles.subIcon, notification.role.iconUrl == null && styles.t_roleAssigned),
			},
			notification.role.iconUrl
				? h('img', {
					style: { height: '1.3em', verticalAlign: '-22%' },
					src: notification.role.iconUrl,
					alt: '',
				})
				: h('i', { className: 'ti ti-badges' }),
			);
		}
		if (notification.type === 'reaction') {
			return h('div', { className: styles.subIcon },
				h(PakkiReactionIcon, {
					withTooltip: true,
					reaction: normalizeReactionForIcon(notification.reaction),
					emojiUrl: resolveReactionEmojiUrl(notification.reaction, notification.note),
					noStyle: true,
					style: { width: '100%', height: '100%', objectFit: 'contain' },
				}),
			);
		}
		const meta = SUB_ICON_BY_TYPE[notification.type];
		return h('div', { className: cx(styles.subIcon, meta?.cls) },
			meta && h('i', { className: meta.icon }),
		);
	};

	const renderHeaderLabel = (): ReactNode => {
		switch (notification.type) {
			case 'pollEnded':
				return h('span', null, pakkiI18n.ts._notification.pollEnded);
			case 'scheduledNotePosted':
				return h('span', null, pakkiI18n.ts._notification.scheduledNotePosted);
			case 'scheduledNotePostFailed':
				return h('span', null, pakkiI18n.ts._notification.scheduledNotePostFailed);
			case 'note':
				return h('span', null, `${pakkiI18n.ts._notification.newNote}: `, h(PakkiUserName, { user: notification.note.user }));
			case 'roleAssigned':
				return h('span', null, pakkiI18n.ts._notification.roleAssigned);
			case 'chatRoomInvitationReceived':
				return h('span', null, pakkiI18n.ts._notification.chatRoomInvitationReceived);
			case 'achievementEarned':
				return h('span', null, pakkiI18n.ts._notification.achievementEarned);
			case 'login':
				return h('span', null, pakkiI18n.ts._notification.login);
			case 'createToken':
				return h('span', null, pakkiI18n.ts._notification.createToken);
			case 'test':
				return h('span', null, pakkiI18n.ts._notification.testNotification);
			case 'exportCompleted':
				return h('span', null, pakkiI18n.tsx._notification.exportOfXCompleted({
					x: getExportEntityLabel(notification.exportedEntity),
				}));
			case 'reaction:grouped':
				return h('span', null, notification.note.reactionAcceptance === 'likeOnly'
					? pakkiI18n.tsx._notification.likedBySomeUsers({ n: getActualReactedUsersCount(notification) })
					: pakkiI18n.tsx._notification.reactedBySomeUsers({ n: getActualReactedUsersCount(notification) }));
			case 'renote:grouped':
				return h('span', null, pakkiI18n.tsx._notification.renotedBySomeUsers({ n: notification.users.length }));
			case 'app':
				return h('span', null, notification.header);
			default: {
				if (USER_HEADER_TYPES.has(notification.type) && 'user' in notification) {
					const targetPath = userPage(notification.user);
					return h('a', {
						href: targetPath,
						'data-pakki-profile-part': 'name',
						className: styles.headerName,
						onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => handleLinkClick(ev, targetPath),
						onMouseEnter: noteCtx?.onUserPreviewEnter
							? (ev: ReactMouseEvent<HTMLAnchorElement>) => noteCtx.onUserPreviewEnter?.(notification.user.id, ev.currentTarget)
							: undefined,
						onMouseLeave: noteCtx?.onUserPreviewLeave
							? () => noteCtx.onUserPreviewLeave?.()
							: undefined,
					}, h(PakkiUserName, { user: notification.user }));
				}
				return null;
			}
		}
	};

	const renderNoteSummaryLink = (
		linkNote: Misskey.entities.Note,
		summaryNote: Misskey.entities.Note | null | undefined,
		quoted: boolean,
	): ReactNode => {
		const targetPath = notePage(linkNote);
		const summaryText = getPakkiNoteSummary(summaryNote, {
			isMuted: mutedWords && mutedWords.length > 0
				? (n) => checkPakkiWordMute(n, selfUser, mutedWords) !== false
				: undefined,
		});
		return h('a', {
			href: targetPath,
			className: styles.text,
			title: summaryText,
			onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => handleLinkClick(ev, targetPath),
		},
		quoted && h('i', { className: cx('ti ti-quote', styles.quote) }),
		h(PakkiMfm, {
			text: summaryText,
			plain: true,
			nowrap: true,
			author: summaryNote?.user,
			emojiUrls: summaryNote?.emojis,
		}),
		quoted && h('i', { className: cx('ti ti-quote', styles.quote) }),
		);
	};

	const renderBody = (): ReactNode => {
		switch (notification.type) {
			case 'reaction':
			case 'reaction:grouped':
			case 'pollEnded':
			case 'scheduledNotePosted':
				return renderNoteSummaryLink(notification.note, notification.note, true);
			case 'renote':
			case 'renote:grouped':
				return renderNoteSummaryLink(notification.note, notification.note.renote, true);
			case 'reply':
			case 'mention':
			case 'quote':
			case 'note':
				return renderNoteSummaryLink(notification.note, notification.note, false);
			case 'roleAssigned':
				return h('div', { className: styles.text }, notification.role.name);
			case 'chatRoomInvitationReceived':
				return h('div', { className: styles.text }, notification.invitation.room.name);
			case 'achievementEarned': {
				const achievementTitle = pakkiI18n.ts._achievements._types[`_${notification.achievement}`]?.title
					?? notification.achievement;
				return h('a', {
					href: '/my/achievements',
					className: styles.text,
					onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => handleLinkClick(ev, '/my/achievements'),
				}, achievementTitle);
			}
			case 'exportCompleted': {
				const filePath = `/my/drive/file/${notification.fileId}`;
				return h('a', {
					href: filePath,
					className: styles.text,
					onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => handleLinkClick(ev, filePath),
				}, pakkiI18n.ts.showFile);
			}
			case 'createToken':
				return h('a', {
					href: '/settings/apps',
					className: styles.text,
					onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => handleLinkClick(ev, '/settings/apps'),
				}, h(PakkiMfm, {
					text: pakkiI18n.tsx._notification.createTokenDescription({ text: pakkiI18n.ts.manageAccessTokens }),
				}));
			case 'follow':
				return h('span', { className: styles.text, style: { opacity: 0.6 } }, pakkiI18n.ts.youGotNewFollower);
			case 'followRequestAccepted':
				return h(Fragment, null,
					h('div', { className: styles.text, style: { opacity: 0.6 } }, pakkiI18n.ts.followRequestAccepted),
					Boolean(notification.message) && h('div', {
						className: styles.text,
						style: { opacity: 0.6, fontStyle: 'oblique' },
					},
					h('i', { className: cx('ti ti-quote', styles.quote) }),
					h(PakkiMfm, {
						text: notification.message!,
						author: notification.user,
						emojiUrls: notification.user.emojis,
						plain: true,
						nowrap: true,
					}),
					h('i', { className: cx('ti ti-quote', styles.quote) }),
					),
				);
			case 'receiveFollowRequest':
				return h(Fragment, null,
					h('span', { className: styles.text, style: { opacity: 0.6 } }, pakkiI18n.ts.receiveFollowRequest),
					full && !followRequestDone && h('div', { className: styles.followRequestCommands },
						h(PakkiButton, {
							className: styles.followRequestCommandButton,
							rounded: true,
							primary: true,
							onClick: acceptFollowRequest,
						}, h('i', { className: 'ti ti-check' }), ' ', pakkiI18n.ts.accept),
						h(PakkiButton, {
							className: styles.followRequestCommandButton,
							rounded: true,
							danger: true,
							onClick: rejectFollowRequest,
						}, h('i', { className: 'ti ti-x' }), ' ', pakkiI18n.ts.reject),
					),
				);
			case 'test':
				return h('span', { className: styles.text }, pakkiI18n.ts._notification.notificationWillBeDisplayedLikeThis);
			case 'app':
				return h('span', { className: styles.text }, h(PakkiMfm, { text: notification.body, nowrap: false }));
			default:
				return null;
		}
	};

	const renderGroupedDetails = (): ReactNode => {
		if (notification.type === 'reaction:grouped') {
			return h('div', null,
				notification.reactions.map((reaction) => h('div', {
					key: `${reaction.user.id}${reaction.reaction}`,
					className: styles.reactionsItem,
				},
				renderAvatar(reaction.user, styles.reactionsItemAvatar),
				h('div', { className: styles.reactionsItemReaction },
					h(PakkiReactionIcon, {
						withTooltip: true,
						reaction: normalizeReactionForIcon(reaction.reaction),
						emojiUrl: resolveReactionEmojiUrl(reaction.reaction, notification.note),
						noStyle: true,
						style: { width: '100%', height: '100%', objectFit: 'contain' },
					}),
				),
				)),
			);
		}
		if (notification.type === 'renote:grouped') {
			return h('div', null,
				notification.users.map((user) => h('div', {
					key: user.id,
					className: styles.reactionsItem,
				},
				renderAvatar(user, styles.reactionsItemAvatar),
				)),
			);
		}
		return null;
	};

	return h('div', {
		className: cx(
			styles.itemRoot,
			contentVisibilityAuto && styles.contentVisibilityAuto,
			className,
		),
		style,
		'data-telemetry-region': 'timeline-item',
		'data-pakki-notification': notification.id,
		'data-pakki-notification-type': notification.type,
	},
	h('div', { className: styles.head },
		renderHeadIcon(),
		renderSubIcon(),
	),
	h('div', { className: styles.tail },
		h('header', { className: styles.header },
			renderHeaderLabel(),
			withTime && h('span', { className: styles.headerTime },
				h(PakkiTime, { time: notification.createdAt }),
			),
		),
		h('div', null,
			renderBody(),
			renderGroupedDetails(),
		),
	),
	);
}
