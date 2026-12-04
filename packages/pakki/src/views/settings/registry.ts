/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { i18n, tr } from '@/core/i18n.js';

export type SettingsSectionId =
	| 'profile'
	| 'privacy'
	| 'reaction'
	| 'drive'
	| 'notifications'
	| 'email'
	| 'security'
	| 'general'
	| 'theme'
	| 'navbar'
	| 'statusbar'
	| 'sounds'
	| 'plugins'
	| 'import-export'
	| 'instance-mute'
	| 'mute-block'
	| 'word-mute'
	| 'renote-mute'
	| 'api'
	| 'webhook'
	| 'custom-css'
	| 'accounts'
	| 'account-info'
	| 'data-saver'
	| 'update'
	| 'other'
	| 'preferences-backups'
	| 'avatar-decoration'
	| '2fa'
	| 'apps';

export type SettingsCategoryId =
	| 'account'
	| 'appearance'
	| 'moderation'
	| 'integrations'
	| 'system';

export type SettingsNavEntry = {
	id: SettingsSectionId;
	category: SettingsCategoryId;
	icon: string;
	getLabel: () => string;
	keywords: string[];
};

const ALIAS_MAP: Record<string, SettingsSectionId> = {
	preferences: 'general',
	pari: 'general',
	'emoji-palette': 'reaction',
	reactions: 'reaction',
	experimental: 'other',
	'note-mute': 'renote-mute',
	backups: 'preferences-backups',
	profiles: 'preferences-backups',
	connect: 'api',
	'account-data': 'import-export',
	plugin: 'plugins',
};

const SECTION_SET = new Set<string>([
	'profile', 'privacy', 'reaction', 'drive', 'notifications', 'email',
	'security', 'general', 'theme', 'navbar', 'statusbar', 'sounds',
	'plugins', 'import-export', 'instance-mute', 'mute-block', 'word-mute',
	'renote-mute', 'api', 'webhook', 'custom-css', 'accounts', 'account-info',
	'data-saver', 'update', 'other', 'preferences-backups', 'avatar-decoration',
	'2fa', 'apps',
]);

export function resolveSettingsRoute(rawSection?: string): { canonical: SettingsSectionId; subParam?: string } | null {
	if (!rawSection) return null;
	const clean = rawSection.replace(/^\/+|\/+$/g, '');
	if (!clean) return null;

	if (clean === 'theme/install') return { canonical: 'theme', subParam: 'install' };
	if (clean === 'theme/manage') return { canonical: 'theme', subParam: 'manage' };
	if (clean === 'plugin/install' || clean === 'plugins/install') return { canonical: 'plugins', subParam: 'install' };
	if (clean === 'webhook/new') return { canonical: 'webhook', subParam: 'new' };
	if (clean.startsWith('webhook/edit/')) return { canonical: 'webhook', subParam: clean.slice('webhook/edit/'.length) };
	if (clean === 'drive/cleaner') return { canonical: 'drive', subParam: 'cleaner' };

	if (SECTION_SET.has(clean)) {
		return { canonical: clean as SettingsSectionId };
	}
	if (clean in ALIAS_MAP) {
		return { canonical: ALIAS_MAP[clean] };
	}
	return { canonical: 'other' };
}

export function getCategoryLabel(category: SettingsCategoryId): string {
	switch (category) {
		case 'account': return tr(i18n.ts.account, 'Account');
		case 'appearance': return tr(i18n.ts.appearance, 'Appearance');
		case 'moderation': return tr(i18n.ts.muteAndBlock, 'Mute & Block');
		case 'integrations': return tr(i18n.ts._settings.serviceConnection, 'Integrations & Data');
		case 'system': return tr(i18n.ts.other, 'System & Backups');
	}
}

export const SETTINGS_CATEGORIES: readonly SettingsCategoryId[] = [
	'account',
	'appearance',
	'moderation',
	'integrations',
	'system',
];

export const SETTINGS_REGISTRY: readonly SettingsNavEntry[] = [
	{ id: 'profile', category: 'account', icon: 'user', getLabel: () => tr(i18n.ts.profile, 'Profile'), keywords: ['profile', 'bio', 'name', 'avatar', 'banner', 'cat', 'bot'] },
	{ id: 'avatar-decoration', category: 'account', icon: 'sparkles', getLabel: () => tr(i18n.ts.avatarDecorations, 'Avatar Decorations'), keywords: ['avatar', 'decoration', 'frame'] },
	{ id: 'privacy', category: 'account', icon: 'lock-open', getLabel: () => tr(i18n.ts.privacy, 'Privacy'), keywords: ['privacy', 'lock', 'crawler', 'ai', 'chat', 'visibility'] },
	{ id: 'notifications', category: 'account', icon: 'bell', getLabel: () => tr(i18n.ts.notifications, 'Notifications'), keywords: ['notifications', 'push', 'email', 'flush'] },
	{ id: 'email', category: 'account', icon: 'mail', getLabel: () => tr(i18n.ts.email, 'Email'), keywords: ['email', 'verify', 'announcement'] },
	{ id: 'security', category: 'account', icon: 'lock', getLabel: () => tr(i18n.ts.security, 'Security'), keywords: ['security', 'password', 'signin', 'history', 'token'] },
	{ id: '2fa', category: 'account', icon: 'shield-lock', getLabel: () => tr(i18n.ts['2fa'], '2FA & Passkeys'), keywords: ['2fa', 'totp', 'qr', 'passkey', 'webauthn', 'security key'] },
	{ id: 'accounts', category: 'account', icon: 'users', getLabel: () => tr(i18n.ts.accounts, 'Accounts'), keywords: ['accounts', 'switch', 'multi-account'] },
	{ id: 'account-info', category: 'account', icon: 'id', getLabel: () => tr(i18n.ts.accountInfo, 'Account Info & Migration'), keywords: ['account', 'info', 'migration', 'move', 'delete', 'close'] },

	{ id: 'general', category: 'appearance', icon: 'adjustments', getLabel: () => tr(i18n.ts.preferences, 'General'), keywords: ['general', 'language', 'font', 'contrast', 'animation', 'mfm', 'nsfw', 'emoji'] },
	{ id: 'theme', category: 'appearance', icon: 'palette', getLabel: () => tr(i18n.ts.theme, 'Theme'), keywords: ['theme', 'dark', 'light', 'contrast', 'json5'] },
	{ id: 'reaction', category: 'appearance', icon: 'mood-happy', getLabel: () => tr(i18n.ts.emojiPalette, 'Reactions & Emoji Palette'), keywords: ['reaction', 'emoji', 'palette', 'like'] },
	{ id: 'navbar', category: 'appearance', icon: 'layout-sidebar', getLabel: () => tr(i18n.ts.navbar, 'Navigation Bar'), keywords: ['navbar', 'sidebar', 'drawer', 'menu'] },
	{ id: 'statusbar', category: 'appearance', icon: 'layout-bottombar', getLabel: () => tr(i18n.ts.statusbar, 'Status Bar'), keywords: ['statusbar', 'ticker', 'rss'] },
	{ id: 'sounds', category: 'appearance', icon: 'volume', getLabel: () => tr(i18n.ts.sounds, 'Sounds'), keywords: ['sound', 'audio', 'volume', 'sfx'] },
	{ id: 'custom-css', category: 'appearance', icon: 'code', getLabel: () => tr(i18n.ts.customCss, 'Custom CSS'), keywords: ['css', 'custom', 'style'] },
	{ id: 'data-saver', category: 'appearance', icon: 'antenna-bars-3', getLabel: () => tr(i18n.ts.dataSaver, 'Data Saver'), keywords: ['data saver', 'bandwidth', 'thumbnail', 'media'] },

	{ id: 'mute-block', category: 'moderation', icon: 'ban', getLabel: () => tr(i18n.ts.muteAndBlock, 'Mute & Block'), keywords: ['mute', 'block', 'users'] },
	{ id: 'word-mute', category: 'moderation', icon: 'message-off', getLabel: () => tr(i18n.ts.wordMute, 'Word Mute'), keywords: ['word', 'mute', 'regex', 'filter', 'hard'] },
	{ id: 'renote-mute', category: 'moderation', icon: 'repeat-off', getLabel: () => `${tr(i18n.ts.mutedUsers, 'Muted')} (${tr(i18n.ts.renote, 'Renote')})`, keywords: ['renote', 'note-mute', 'mute'] },
	{ id: 'instance-mute', category: 'moderation', icon: 'planet-off', getLabel: () => tr(i18n.ts.instanceMute, 'Instance Mute'), keywords: ['instance', 'server', 'host', 'mute'] },

	{ id: 'drive', category: 'integrations', icon: 'cloud', getLabel: () => tr(i18n.ts.drive, 'Drive'), keywords: ['drive', 'quota', 'storage', 'upload', 'folder', 'nsfw'] },
	{ id: 'api', category: 'integrations', icon: 'key', getLabel: () => tr(i18n.ts._settings.api, 'API & Tokens'), keywords: ['api', 'token', 'miauth', 'console'] },
	{ id: 'apps', category: 'integrations', icon: 'apps', getLabel: () => tr(i18n.ts.installedApps, 'Authorized Apps'), keywords: ['apps', 'authorized', 'revoke', 'oauth'] },
	{ id: 'webhook', category: 'integrations', icon: 'webhook', getLabel: () => tr(i18n.ts._settings.webhook, 'Webhooks'), keywords: ['webhook', 'events', 'trigger'] },
	{ id: 'plugins', category: 'integrations', icon: 'plug', getLabel: () => tr(i18n.ts.plugins, 'Plugins'), keywords: ['plugin', 'aiscript', 'extension'] },
	{ id: 'import-export', category: 'integrations', icon: 'package', getLabel: () => tr(i18n.ts._settings.accountData, 'Import & Export'), keywords: ['import', 'export', 'archive', 'notes', 'following'] },

	{ id: 'preferences-backups', category: 'system', icon: 'cloud-cog', getLabel: () => tr(i18n.ts.preferencesProfile, 'Preferences Backups'), keywords: ['backup', 'cloud', 'profile', 'restore', 'json'] },
	{ id: 'update', category: 'system', icon: 'refresh', getLabel: () => tr(i18n.ts.version, 'Updates & Cache'), keywords: ['update', 'version', 'cache', 'service worker'] },
	{ id: 'other', category: 'system', icon: 'dots', getLabel: () => tr(i18n.ts.other, 'Other'), keywords: ['other', 'experimental', 'tools', 'debug', 'registry', 'reset'] },
];

export function getSettingsEntry(id: SettingsSectionId): SettingsNavEntry {
	return SETTINGS_REGISTRY.find((entry) => entry.id === id) ?? SETTINGS_REGISTRY[0];
}
