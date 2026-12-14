/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { PakkiSettingsSearchIndexItem } from '@/core/settings-context.js';
import { getPakkiCopy } from '@/core/pakki-copy.js';
import { filterSettingsSearchIndexForPakki } from '@/core/pakki-locks.js';
import { i18n } from '@/runtime/i18n.js';

export function buildSettingsSearchIndex(): readonly PakkiSettingsSearchIndexItem[] {
	const raw: PakkiSettingsSearchIndexItem[] = [
		{ id: 'profile', path: '/settings/profile', label: i18n.ts.profile, icon: 'ti ti-user', keywords: ['profile', 'name', 'bio', 'avatar', 'banner', 'birthday', '个人资料'] },
		{ id: 'privacy', path: '/settings/privacy', label: i18n.ts.privacy, icon: 'ti ti-lock-open', keywords: ['privacy', 'follow', 'ai', 'crawler', '隐私'] },
		{ id: 'emoji-palette', path: '/settings/emoji-palette', label: i18n.ts.emojiPalette, icon: 'ti ti-mood-happy', keywords: [i18n.ts.reaction, 'reaction', 'emoji', 'like', '回应', '表情'] },
		{ id: 'drive', path: '/settings/drive', label: i18n.ts.drive, icon: 'ti ti-cloud', keywords: ['drive', 'upload', 'compression', 'watermark', 'frame', '云盘'] },
		{ id: 'notifications', path: '/settings/notifications', label: i18n.ts.notifications, icon: 'ti ti-bell', keywords: ['notifications', 'push', '通知', '推送'] },
		{ id: 'email', path: '/settings/email', label: i18n.ts.email, icon: 'ti ti-mail', keywords: ['email', 'mail', '邮箱'] },
		{ id: 'security', path: '/settings/security', label: i18n.ts.security, icon: 'ti ti-lock', keywords: ['security', 'password', '2fa', 'totp', 'passkey', 'webauthn', '安全'] },
		{ id: 'accounts', path: '/settings/accounts', label: i18n.ts.accounts, icon: 'ti ti-users', keywords: ['accounts', 'switch', '账号'] },
		{ id: 'mute-block', path: '/settings/mute-block', label: `${i18n.ts.muteAndBlock}`, icon: 'ti ti-ban', keywords: ['mute', 'block', 'renote mute', '屏蔽', '静音'] },
		{ id: 'word-mute', parentId: 'mute-block', label: i18n.ts.wordMute, icon: 'ti ti-microphone-off', keywords: ['word mute', 'muted words', '关键词屏蔽'] },
		{ id: 'preferences', path: '/settings/preferences', label: i18n.ts.preferences, icon: 'ti ti-adjustments', keywords: [i18n.ts.general, i18n.ts.clientSettings, 'general', 'preferences', '常规', '流量'] },
		{ id: 'theme', path: '/settings/theme', label: i18n.ts.appearance, icon: 'ti ti-palette', keywords: [i18n.ts.theme, 'appearance', 'theme', 'dark', 'light', '主题', '深色'] },
		{ id: 'pari', parentId: 'theme', label: getPakkiCopy('pakkiFontSetting'), keywords: [i18n.ts.fontSize, i18n.ts.useSystemFont, 'Pari Plus!', 'pari', 'pakki', 'font', 'fontSize', '字体', '字号'] },
		{ id: 'contrast', parentId: 'theme', label: getPakkiCopy('pakkiContrastSetting'), keywords: ['contrast', '对比度'] },
		{ id: 'display', parentId: 'theme', label: i18n.ts.display, keywords: [i18n.ts.disableShowingAnimatedImages, i18n.ts.enableAnimatedMfm, i18n.ts.useBlurEffect, i18n.ts.useBlurEffectForModal, 'animation', 'mfm', 'blur', '动画', '模糊'] },
		{ id: 'emoji-style', parentId: 'theme', label: i18n.ts.emojiStyle, keywords: [i18n.ts.reactionsDisplaySize, i18n.ts.limitWidthOfReaction, 'emojiStyle', 'twemoji', 'fluent', 'blobmoji', 'blobemoji', 'noto emoji', '回应大小'] },
		{ id: 'switch-ui', parentId: 'theme', label: i18n.ts.switchUi, keywords: ['ui', 'switch', '界面切换'] },
		{ id: 'statusbar', path: '/settings/statusbar', label: i18n.ts.statusbar, icon: 'ti ti-layout-navbar', keywords: ['statusbar', 'ticker', 'rss', '状态栏'] },
		{ id: 'sounds', path: '/settings/sounds', label: i18n.ts.sounds, icon: 'ti ti-music', keywords: ['sounds', 'sfx', 'volume', '音效'] },
		{ id: 'plugin', path: '/settings/plugin', label: i18n.ts.plugins, icon: 'ti ti-plug', keywords: ['plugin', 'aiscript', '插件'] },
		{ id: 'account-data', path: '/settings/account-data', label: i18n.ts._settings.accountData, icon: 'ti ti-arrows-exchange', keywords: [i18n.ts.importAndExport, 'import', 'export', 'following', 'mute', '导入', '导出'] },
		{ id: 'connect', path: '/settings/connect', label: i18n.ts._settings.serviceConnection, icon: 'ti ti-key', keywords: ['api', 'token', 'access token', '密钥'] },
		{ id: 'webhook', path: '/settings/webhook', label: 'Webhook', icon: 'ti ti-webhook', keywords: ['webhook', 'hook'] },
		{ id: 'apps', path: '/settings/apps', label: i18n.ts.installedApps, icon: 'ti ti-apps', keywords: ['apps', 'oauth', 'miauth', '应用'] },
		{ id: 'profiles', path: '/settings/profiles', label: i18n.ts.preferencesBackups, icon: 'ti ti-settings-2', keywords: [i18n.ts.preferencesProfile, 'backup', 'profile', '备份'] },
		{ id: 'other', path: '/settings/other', label: i18n.ts.other, icon: 'ti ti-dots', keywords: ['other', 'account', '其他'] },
		{ id: 'custom-css', path: '/settings/custom-css', label: i18n.ts.customCss, icon: 'ti ti-code', keywords: ['custom css', 'css'] },
		{ id: 'language', parentId: 'other', label: i18n.ts.uiLanguage, keywords: ['lang', 'language', '语言'] },
		{ id: 'haptics', parentId: 'other', label: getPakkiCopy('hapticFeedback'), keywords: ['haptic', 'vibration', '震动', '振动', '触感', '触觉', '震動', '振動', '觸覺'] },
		{ id: 'account-info', parentId: 'other', label: i18n.ts.accountInfo, icon: 'ti ti-id', keywords: ['account', 'info', 'id', '账号信息'] },
	];
	return filterSettingsSearchIndexForPakki(raw);
}

export function buildAdminSearchIndex(): readonly PakkiSettingsSearchIndexItem[] {
	return [
		{ id: 'overview', path: '/admin/overview', label: i18n.ts.dashboard, icon: 'ti ti-dashboard', keywords: ['overview', 'dashboard', 'stats', '概览'] },
		{ id: 'users', path: '/admin/users', label: i18n.ts.users, icon: 'ti ti-users', keywords: ['users', 'moderation', 'suspend', 'silence', '用户'] },
		{ id: 'files', path: '/admin/files', label: i18n.ts.files, icon: 'ti ti-cloud', keywords: ['files', 'drive', 'storage', '文件'] },
		{ id: 'emojis', path: '/admin/emojis', label: i18n.ts.customEmojis, icon: 'ti ti-icons', keywords: ['emojis', 'custom emoji', '表情'] },
		{ id: 'roles', path: '/admin/roles', label: i18n.ts.roles, icon: 'ti ti-badges', keywords: ['roles', 'badges', 'policies', '角色'] },
		{ id: 'moderation-logs', path: '/admin/modlog', label: i18n.ts.moderationLogs, icon: 'ti ti-clipboard-list', keywords: ['logs', 'audit', 'moderation', '审核日志'] },
		{ id: 'reports', path: '/admin/abuses', label: i18n.ts.abuseReports, icon: 'ti ti-exclamation-circle', keywords: ['reports', 'abuse', '举报'] },
		{ id: 'federation', path: '/admin/federation', label: i18n.ts.federation, icon: 'ti ti-planet', keywords: ['federation', 'relays', 'instances', '联合'] },
		{ id: 'settings', path: '/admin/settings', label: i18n.ts.settings, icon: 'ti ti-settings', keywords: ['server settings', 'instance settings', '服务器设置'] },
		{ id: 'email-settings', path: '/admin/email-settings', label: i18n.ts.email, icon: 'ti ti-mail', keywords: ['email', 'smtp', '邮件'] },
		{ id: 'object-storage', path: '/admin/object-storage', label: i18n.ts.objectStorage, icon: 'ti ti-database', keywords: ['s3', 'object storage', '对象存储'] },
		{ id: 'security', path: '/admin/security', label: i18n.ts.security, icon: 'ti ti-shield-lock', keywords: ['captcha', 'turnstile', 'hcaptcha', '安全'] },
		{ id: 'announcements', path: '/admin/announcements', label: i18n.ts.announcements, icon: 'ti ti-speakerphone', keywords: ['announcements', 'notice', '公告'] },
		{ id: 'ads', path: '/admin/ads', label: i18n.ts.ads, icon: 'ti ti-ad', keywords: ['ads', 'advertisement', '广告'] },
		{ id: 'queue', path: '/admin/job-queue', label: i18n.ts.jobQueue, icon: 'ti ti-server', keywords: ['queue', 'bull', 'jobs', '队列'] },
	];
}
