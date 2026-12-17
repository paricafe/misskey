/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { pakkiI18n } from '../../../core/runtime.js';
import { Fragment, h } from '../../../shell/h.js';
import { stringifyJson5WithFallback } from '../../tools/tools-helpers.js';
import { PakkiCodeDiff } from '../shared/PakkiCodeDiff.js';
import { formatModUserAcct, handleSpaLinkClick } from './moderation-helpers.js';
import styles from './pakki-admin-moderation.module.scss';
import type { PakkiSettingsHostBridge } from '../../../core/settings-context.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';

export type ModerationLogType = Misskey.entities.ModerationLog['type'];
export type ModerationLogOf<K extends ModerationLogType> = Extract<Misskey.entities.ModerationLog, { type: K }>;
export type ModLogColor = 'green' | 'yellow' | 'red' | 'default';

export type ModLogRenderContext = {
	settings: PakkiSettingsHostBridge | null;
	navigate: (path: string) => void;
};

export type ModLogDescriptor<K extends ModerationLogType> = {
	color: ModLogColor;
	icon?: string;
	renderSuffix?: (log: ModerationLogOf<K>) => ReactNode;
	renderDetails?: (log: ModerationLogOf<K>, ctx: ModLogRenderContext) => ReactNode;
};

function renderJsonDiff(before: unknown, after: unknown, settings: PakkiSettingsHostBridge | null): ReactNode {
	return h('div', { className: styles.modlogDiffWrap },
		h(PakkiCodeDiff, {
			context: 5,
			maxHeight: '300px',
			oldString: stringifyJson5WithFallback(settings, before, '\t'),
			newString: stringifyJson5WithFallback(settings, after, '\t'),
		}),
	);
}

function renderTextDiff(before: string | null | undefined, after: string | null | undefined): ReactNode {
	return h('div', { className: styles.modlogDiffWrap },
		h(PakkiCodeDiff, {
			context: 5,
			maxHeight: '300px',
			oldString: typeof before === 'string' ? before : (before == null ? '' : String(before)),
			newString: typeof after === 'string' ? after : (after == null ? '' : String(after)),
		}),
	);
}

function renderUserLinkRow(
	userId: string,
	username: string,
	host: string | null,
	navigate: (path: string) => void,
): ReactNode {
	const to = `/admin/user/${userId}`;
	return h('div', null,
		`${pakkiI18n.ts.user}: `,
		h('a', {
			href: to,
			className: '_link',
			onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => handleSpaLinkClick(ev, to, navigate),
		}, formatModUserAcct(username, host)),
	);
}

function renderRoleDetails(info: { userId: string; roleName: string; roleId: string }): ReactNode {
	return h(Fragment, null,
		h('div', null, `${pakkiI18n.ts.user}: ${info.userId}`),
		h('div', null, `${pakkiI18n.ts.role}: ${info.roleName} [${info.roleId}]`),
	);
}

export const MODLOG_REGISTRY: { [K in ModerationLogType]: ModLogDescriptor<K> } = {
	updateServerSettings: {
		color: 'default',
		icon: 'ti ti-settings',
		renderDetails: (log, ctx) => renderJsonDiff(log.info.before, log.info.after, ctx.settings),
	},
	suspend: {
		color: 'red',
		icon: 'ti ti-user-x',
		renderSuffix: (log) => `: ${formatModUserAcct(log.info.userUsername, log.info.userHost)}`,
		renderDetails: (log, ctx) => renderUserLinkRow(log.info.userId, log.info.userUsername, log.info.userHost, ctx.navigate),
	},
	approve: {
		color: 'green',
		icon: 'ti ti-user-check',
		renderSuffix: (log) => `: ${formatModUserAcct(log.info.userUsername, log.info.userHost)}`,
		renderDetails: (log, ctx) => renderUserLinkRow(log.info.userId, log.info.userUsername, log.info.userHost, ctx.navigate),
	},
	decline: {
		color: 'red',
		icon: 'ti ti-user-x',
		renderSuffix: (log) => `: ${formatModUserAcct(log.info.userUsername, log.info.userHost)}`,
		renderDetails: (log) => h('div', null, `${pakkiI18n.ts.user}: ${formatModUserAcct(log.info.userUsername, log.info.userHost)}`),
	},
	unsuspend: {
		color: 'default',
		icon: 'ti ti-user-check',
		renderSuffix: (log) => `: ${formatModUserAcct(log.info.userUsername, log.info.userHost)}`,
		renderDetails: (log, ctx) => renderUserLinkRow(log.info.userId, log.info.userUsername, log.info.userHost, ctx.navigate),
	},
	updateUserNote: {
		color: 'default',
		icon: 'ti ti-pencil',
		renderSuffix: (log) => `: ${formatModUserAcct(log.info.userUsername, log.info.userHost)}`,
		renderDetails: (log) => h(Fragment, null,
			h('div', null, `${pakkiI18n.ts.user}: ${log.info.userId}`),
			renderTextDiff(log.info.before, log.info.after),
		),
	},
	addCustomEmoji: {
		color: 'green',
		icon: 'ti ti-plus',
		renderSuffix: (log) => `: ${log.info.emoji.name}`,
	},
	updateCustomEmoji: {
		color: 'default',
		icon: 'ti ti-pencil',
		renderSuffix: (log) => `: ${log.info.before.name}`,
		renderDetails: (log, ctx) => h(Fragment, null,
			h('div', null, `${pakkiI18n.ts.emoji}: ${log.info.emojiId}`),
			renderJsonDiff(log.info.before, log.info.after, ctx.settings),
		),
	},
	deleteCustomEmoji: {
		color: 'red',
		icon: 'ti ti-trash',
		renderSuffix: (log) => `: ${log.info.emoji.name}`,
	},
	assignRole: {
		color: 'default',
		icon: 'ti ti-user-plus',
		renderSuffix: (log) => h(Fragment, null,
			`: ${formatModUserAcct(log.info.userUsername, log.info.userHost)} `,
			h('i', { className: 'ti ti-arrow-right', 'aria-hidden': true }),
			` ${log.info.roleName}`,
		),
		renderDetails: (log) => renderRoleDetails(log.info),
	},
	unassignRole: {
		color: 'default',
		icon: 'ti ti-user-minus',
		renderSuffix: (log) => h(Fragment, null,
			`: ${formatModUserAcct(log.info.userUsername, log.info.userHost)} `,
			h('i', { className: 'ti ti-equal-not', 'aria-hidden': true }),
			` ${log.info.roleName}`,
		),
		renderDetails: (log) => renderRoleDetails(log.info),
	},
	createRole: {
		color: 'green',
		icon: 'ti ti-plus',
		renderSuffix: (log) => `: ${log.info.role.name}`,
	},
	updateRole: {
		color: 'default',
		icon: 'ti ti-pencil',
		renderSuffix: (log) => `: ${log.info.before.name}`,
		renderDetails: (log, ctx) => renderJsonDiff(log.info.before, log.info.after, ctx.settings),
	},
	deleteRole: {
		color: 'red',
		icon: 'ti ti-trash',
		renderSuffix: (log) => `: ${log.info.role.name}`,
	},
	clearQueue: {
		color: 'default',
		icon: 'ti ti-clear-all',
	},
	promoteQueue: {
		color: 'default',
		icon: 'ti ti-arrow-up',
	},
	deleteDriveFile: {
		color: 'red',
		icon: 'ti ti-trash',
		renderSuffix: (log) => (log.info.fileUserUsername
			? `: ${formatModUserAcct(log.info.fileUserUsername, log.info.fileUserHost)}`
			: null),
	},
	deleteNote: {
		color: 'red',
		icon: 'ti ti-trash',
		renderSuffix: (log) => `: ${formatModUserAcct(log.info.noteUserUsername, log.info.noteUserHost)}`,
	},
	createGlobalAnnouncement: {
		color: 'green',
		icon: 'ti ti-plus',
		renderSuffix: (log) => `: ${log.info.announcement.title}`,
	},
	createUserAnnouncement: {
		color: 'green',
		icon: 'ti ti-plus',
		renderSuffix: (log) => `: ${formatModUserAcct(log.info.userUsername, log.info.userHost)}`,
	},
	updateGlobalAnnouncement: {
		color: 'default',
		icon: 'ti ti-pencil',
		renderSuffix: (log) => `: ${log.info.before.title}`,
		renderDetails: (log, ctx) => renderJsonDiff(log.info.before, log.info.after, ctx.settings),
	},
	updateUserAnnouncement: {
		color: 'default',
		icon: 'ti ti-pencil',
		renderSuffix: (log) => `: ${formatModUserAcct(log.info.userUsername, log.info.userHost)}`,
		renderDetails: (log, ctx) => renderJsonDiff(log.info.before, log.info.after, ctx.settings),
	},
	deleteGlobalAnnouncement: {
		color: 'red',
		icon: 'ti ti-trash',
		renderSuffix: (log) => `: ${log.info.announcement.title}`,
	},
	deleteUserAnnouncement: {
		color: 'red',
		icon: 'ti ti-trash',
		renderSuffix: (log) => `: ${formatModUserAcct(log.info.userUsername, log.info.userHost)}`,
	},
	resetPassword: {
		color: 'yellow',
		icon: 'ti ti-key',
		renderSuffix: (log) => `: ${formatModUserAcct(log.info.userUsername, log.info.userHost)}`,
	},
	suspendRemoteInstance: {
		color: 'yellow',
		icon: 'ti ti-x',
		renderSuffix: (log) => `: ${log.info.host}`,
	},
	unsuspendRemoteInstance: {
		color: 'default',
		icon: 'ti ti-check',
		renderSuffix: (log) => `: ${log.info.host}`,
	},
	updateRemoteInstanceNote: {
		color: 'default',
		icon: 'ti ti-pencil',
		renderSuffix: (log) => `: ${log.info.host}`,
		renderDetails: (log) => renderTextDiff(log.info.before, log.info.after),
	},
	markSensitiveDriveFile: {
		color: 'yellow',
		icon: 'ti ti-eye-exclamation',
		renderSuffix: (log) => (log.info.fileUserUsername
			? `: ${formatModUserAcct(log.info.fileUserUsername, log.info.fileUserHost)}`
			: null),
	},
	unmarkSensitiveDriveFile: {
		color: 'default',
		icon: 'ti ti-eye',
		renderSuffix: (log) => (log.info.fileUserUsername
			? `: ${formatModUserAcct(log.info.fileUserUsername, log.info.fileUserHost)}`
			: null),
	},
	resolveAbuseReport: {
		color: 'default',
		icon: 'ti ti-check',
	},
	forwardAbuseReport: {
		color: 'default',
		icon: 'ti ti-corner-up-right',
	},
	updateAbuseReportNote: {
		color: 'default',
		icon: 'ti ti-pencil',
		renderDetails: (log) => renderTextDiff(log.info.before, log.info.after),
	},
	createInvitation: {
		color: 'green',
		icon: 'ti ti-user-plus',
	},
	createAd: {
		color: 'green',
		icon: 'ti ti-plus',
	},
	updateAd: {
		color: 'default',
		icon: 'ti ti-pencil',
		renderDetails: (log, ctx) => renderJsonDiff(log.info.before, log.info.after, ctx.settings),
	},
	deleteAd: {
		color: 'red',
		icon: 'ti ti-trash',
	},
	createAvatarDecoration: {
		color: 'green',
		icon: 'ti ti-plus',
		renderSuffix: (log) => `: ${log.info.avatarDecoration.name}`,
	},
	updateAvatarDecoration: {
		color: 'default',
		icon: 'ti ti-pencil',
		renderSuffix: (log) => `: ${log.info.before.name}`,
		renderDetails: (log, ctx) => renderJsonDiff(log.info.before, log.info.after, ctx.settings),
	},
	deleteAvatarDecoration: {
		color: 'red',
		icon: 'ti ti-trash',
		renderSuffix: (log) => `: ${log.info.avatarDecoration.name}`,
	},
	unsetMfa: {
		color: 'yellow',
		icon: 'ti ti-shield',
		renderSuffix: (log) => `: ${formatModUserAcct(log.info.userUsername, log.info.userHost)}`,
	},
	unsetUserAvatar: {
		color: 'default',
		icon: 'ti ti-user-circle',
		renderSuffix: (log) => `: ${formatModUserAcct(log.info.userUsername, log.info.userHost)}`,
	},
	unsetUserBanner: {
		color: 'default',
		icon: 'ti ti-photo',
		renderSuffix: (log) => `: ${formatModUserAcct(log.info.userUsername, log.info.userHost)}`,
	},
	createSystemWebhook: {
		color: 'green',
		icon: 'ti ti-plus',
		renderSuffix: (log) => `: ${log.info.webhook.name}`,
	},
	updateSystemWebhook: {
		color: 'default',
		icon: 'ti ti-pencil',
		renderSuffix: (log) => `: ${log.info.before.name}`,
		renderDetails: (log, ctx) => renderJsonDiff(log.info.before, log.info.after, ctx.settings),
	},
	deleteSystemWebhook: {
		color: 'red',
		icon: 'ti ti-trash',
		renderSuffix: (log) => `: ${log.info.webhook.name}`,
	},
	createAbuseReportNotificationRecipient: {
		color: 'green',
		icon: 'ti ti-plus',
		renderSuffix: (log) => `: ${log.info.recipient.name}`,
	},
	updateAbuseReportNotificationRecipient: {
		color: 'default',
		icon: 'ti ti-pencil',
		renderSuffix: (log) => `: ${log.info.before.name}`,
		renderDetails: (log, ctx) => renderJsonDiff(log.info.before, log.info.after, ctx.settings),
	},
	deleteAbuseReportNotificationRecipient: {
		color: 'red',
		icon: 'ti ti-trash',
		renderSuffix: (log) => `: ${log.info.recipient.name}`,
	},
	deleteAccount: {
		color: 'red',
		icon: 'ti ti-trash',
		renderSuffix: (log) => `: ${formatModUserAcct(log.info.userUsername, log.info.userHost)}`,
	},
	deletePage: {
		color: 'red',
		icon: 'ti ti-trash',
		renderSuffix: (log) => `: @${log.info.pageUserUsername}`,
	},
	deleteFlash: {
		color: 'red',
		icon: 'ti ti-trash',
		renderSuffix: (log) => `: @${log.info.flashUserUsername}`,
	},
	deleteGalleryPost: {
		color: 'red',
		icon: 'ti ti-trash',
		renderSuffix: (log) => `: @${log.info.postUserUsername}`,
	},
	deleteChatRoom: {
		color: 'red',
		icon: 'ti ti-trash',
		renderSuffix: (log) => `: @${log.info.room.name}`,
	},
	updateProxyAccountDescription: {
		color: 'default',
		icon: 'ti ti-pencil',
		renderDetails: (log) => renderTextDiff(log.info.before, log.info.after),
	},
};

export function getModLogDescriptor<K extends ModerationLogType>(type: K): ModLogDescriptor<K> {
	return MODLOG_REGISTRY[type];
}
