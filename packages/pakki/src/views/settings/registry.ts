/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { i18n } from '@/core/i18n.js';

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
	| 'pari'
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
	'emoji-palette': 'reaction',
	reactions: 'reaction',
	experimental: 'other',
	'note-mute': 'renote-mute',
	backups: 'preferences-backups',
	profiles: 'preferences-backups',
	connect: 'api',
	'account-data': 'import-export',
};

const SECTION_SET = new Set<string>([
	'profile', 'privacy', 'reaction', 'drive', 'notifications', 'email',
	'security', 'general', 'theme', 'pari', 'import-export', 'instance-mute',
	'mute-block', 'word-mute', 'renote-mute', 'api', 'webhook', 'custom-css',
	'accounts', 'account-info', 'data-saver', 'update', 'other',
	'preferences-backups', '2fa', 'apps',
]);

const REMOVED_SETTINGS_EXACT = new Set([
	'deck',
	'sounds',
	'statusbar',
	'plugins',
	'plugin',
	'avatar-decoration',
	'navbar',
	'theme/install',
	'theme/manage',
]);

const REMOVED_SETTINGS_PREFIXES = [
	'deck/',
	'sounds/',
	'statusbar/',
	'plugins/',
	'plugin/',
	'avatar-decoration/',
	'navbar/',
];

export function isRemovedSettingsRoute(rawSection?: string): boolean {
	if (!rawSection) return false;
	const clean = rawSection.replace(/^\/+|\/+$/g, '');
	if (!clean) return false;
	if (REMOVED_SETTINGS_EXACT.has(clean)) return true;
	return REMOVED_SETTINGS_PREFIXES.some((prefix) => clean.startsWith(prefix));
}

export function resolveSettingsRoute(rawSection?: string): { canonical: SettingsSectionId; subParam?: string } | null {
	if (!rawSection) return null;
	const clean = rawSection.replace(/^\/+|\/+$/g, '');
	if (!clean || isRemovedSettingsRoute(clean)) return null;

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
		case 'account': return i18n.ts.account;
		case 'appearance': return i18n.ts.appearance;
		case 'moderation': return i18n.ts.muteAndBlock;
		case 'integrations': return i18n.ts._settings.serviceConnection;
		case 'system': return i18n.ts.other;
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
	{ id: 'profile', category: 'account', icon: 'user', getLabel: () => i18n.ts.profile, keywords: ['profile', 'bio', 'name', 'avatar', 'banner', 'cat', 'bot'] },
	{ id: 'privacy', category: 'account', icon: 'lock-open', getLabel: () => i18n.ts.privacy, keywords: ['privacy', 'lock', 'crawler', 'ai', 'chat', 'visibility'] },
	{ id: 'notifications', category: 'account', icon: 'bell', getLabel: () => i18n.ts.notifications, keywords: ['notifications', 'push', 'email', 'flush'] },
	{ id: 'email', category: 'account', icon: 'mail', getLabel: () => i18n.ts.email, keywords: ['email', 'verify', 'announcement'] },
	{ id: 'security', category: 'account', icon: 'lock', getLabel: () => i18n.ts.security, keywords: ['security', 'password', 'signin', 'history', 'token'] },
	{ id: '2fa', category: 'account', icon: 'shield-lock', getLabel: () => i18n.ts['2fa'], keywords: ['2fa', 'totp', 'qr', 'passkey', 'webauthn', 'security key'] },
	{ id: 'accounts', category: 'account', icon: 'users', getLabel: () => i18n.ts.accounts, keywords: ['accounts', 'switch', 'multi-account'] },
	{ id: 'account-info', category: 'account', icon: 'id', getLabel: () => i18n.ts.accountInfo, keywords: ['account', 'info', 'migration', 'move', 'delete', 'close'] },

	{ id: 'general', category: 'appearance', icon: 'adjustments', getLabel: () => i18n.ts.preferences, keywords: ['general', 'language', 'mfm', 'nsfw', 'emoji', 'post', 'cw', 'swipe', 'chat', 'blur'] },
	{ id: 'theme', category: 'appearance', icon: 'palette', getLabel: () => i18n.ts.theme, keywords: ['theme', 'dark', 'light'] },
	{ id: 'pari', category: 'appearance', icon: 'plus', getLabel: () => 'Pari Plus!', keywords: ['pari', 'plus', 'font', 'size', 'contrast', 'translate', 'renote', 'reaction'] },
	{ id: 'reaction', category: 'appearance', icon: 'mood-happy', getLabel: () => i18n.ts.emojiPalette, keywords: ['reaction', 'emoji', 'palette'] },
	{ id: 'custom-css', category: 'appearance', icon: 'code', getLabel: () => i18n.ts.customCss, keywords: ['css', 'custom', 'style'] },
	{ id: 'data-saver', category: 'appearance', icon: 'antenna-bars-3', getLabel: () => i18n.ts.dataSaver, keywords: ['data saver', 'bandwidth', 'thumbnail', 'media'] },

	{ id: 'mute-block', category: 'moderation', icon: 'ban', getLabel: () => i18n.ts.muteAndBlock, keywords: ['mute', 'block', 'users'] },
	{ id: 'word-mute', category: 'moderation', icon: 'message-off', getLabel: () => i18n.ts.wordMute, keywords: ['word', 'mute', 'regex', 'filter', 'hard'] },
	{ id: 'renote-mute', category: 'moderation', icon: 'repeat-off', getLabel: () => i18n.ts.renoteMute, keywords: ['renote', 'note-mute', 'mute'] },
	{ id: 'instance-mute', category: 'moderation', icon: 'planet-off', getLabel: () => i18n.ts.instanceMute, keywords: ['instance', 'server', 'host', 'mute'] },

	{ id: 'drive', category: 'integrations', icon: 'cloud', getLabel: () => i18n.ts.drive, keywords: ['drive', 'quota', 'storage', 'upload', 'folder', 'nsfw'] },
	{ id: 'api', category: 'integrations', icon: 'key', getLabel: () => i18n.ts._settings.api, keywords: ['api', 'token', 'miauth', 'console'] },
	{ id: 'apps', category: 'integrations', icon: 'apps', getLabel: () => i18n.ts.installedApps, keywords: ['apps', 'authorized', 'revoke', 'oauth'] },
	{ id: 'webhook', category: 'integrations', icon: 'webhook', getLabel: () => i18n.ts._settings.webhook, keywords: ['webhook', 'events', 'trigger'] },
	{ id: 'import-export', category: 'integrations', icon: 'package', getLabel: () => i18n.ts._settings.accountData, keywords: ['import', 'export', 'archive', 'notes', 'following'] },

	{ id: 'preferences-backups', category: 'system', icon: 'cloud-cog', getLabel: () => i18n.ts.preferencesProfile, keywords: ['backup', 'cloud', 'profile', 'restore', 'json'] },
	{ id: 'update', category: 'system', icon: 'refresh', getLabel: () => i18n.ts.version, keywords: ['update', 'version', 'cache', 'service worker'] },
	{ id: 'other', category: 'system', icon: 'dots', getLabel: () => i18n.ts.other, keywords: ['other', 'experimental', 'reset'] },
];

export function getSettingsEntry(id: SettingsSectionId): SettingsNavEntry {
	return SETTINGS_REGISTRY.find((entry) => entry.id === id) ?? SETTINGS_REGISTRY[0];
}
