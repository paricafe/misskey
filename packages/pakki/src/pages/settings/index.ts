/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect } from 'react';
import { pakkiI18n } from '../../core/runtime.js';
import { useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import { decodePathSegment } from '../shared/route-url.js';
import {
	PakkiSettingsAccountsPage,
	PakkiSettingsAvatarDecorationPage,
	PakkiSettingsEmailPage,
	PakkiSettingsMuteBlockPage,
	PakkiSettingsNotificationsPage,
	PakkiSettingsPrivacyPage,
	PakkiSettingsProfilePage,
	PakkiSettingsSecurityPage,
} from './account/index.js';
import {
	PakkiSettingsCustomCssPage,
	PakkiSettingsEmojiPalettePage,
	PakkiSettingsNavbarPage,
	PakkiSettingsOtherPage,
	PakkiSettingsPariPage,
	PakkiSettingsPreferencesPage,
	PakkiSettingsThemePage,
} from './general/index.js';
import {
	PakkiSettingsAccountDataPage,
	PakkiSettingsAppsPage,
	PakkiSettingsConnectPage,
	PakkiSettingsDriveCleanerPage,
	PakkiSettingsDrivePage,
	PakkiSettingsProfilesPage,
	PakkiSettingsWebhookPage,
} from './integrations/index.js';
import { PakkiSettingsShell } from './shell/index.js';
import type {
	PakkiSettingsConnectPageProps,
	PakkiSettingsDrivePageProps,
	PakkiSettingsWebhookPageProps,
} from './integrations/index.js';

export * from './shell/index.js';
export * from './general/index.js';
export * from './account/index.js';
export * from './integrations/index.js';

const REDIRECT_TO_PREFERENCES = new Set([
	'sounds',
	'statusbar',
	'deck',
	'plugin',
	'plugin/install',
]);

const REDIRECT_TO_THEME = new Set([
	'theme/install',
	'theme/manage',
]);

export function resolvePakkiSettingsRedirect(subpath: string): string | null {
	const normalized = subpath.replace(/^\/+|\/+$/g, '');
	if (REDIRECT_TO_PREFERENCES.has(normalized)) return '/settings/preferences';
	if (REDIRECT_TO_THEME.has(normalized)) return '/settings/theme';
	return null;
}

export type PakkiSettingsRouteHostProps = {
	subpath: string;
	onNavigate?: (path: string) => void;
};

const NOOP_NAVIGATE = () => {};

type SettingsPageComponent<P> = (props: P) => ReturnType<typeof PakkiSettingsProfilePage>;

const SettingsDrivePage = PakkiSettingsDrivePage as SettingsPageComponent<PakkiSettingsDrivePageProps>;
const SettingsConnectPage = PakkiSettingsConnectPage as SettingsPageComponent<PakkiSettingsConnectPageProps>;
const SettingsWebhookPage = PakkiSettingsWebhookPage as SettingsPageComponent<PakkiSettingsWebhookPageProps>;

function renderSettingsSubpage(effectiveSubpath: string, onNavigate: (path: string) => void) {
	if (effectiveSubpath === '') {
		return null;
	}

	switch (effectiveSubpath) {
		case 'profile':
			return h(PakkiSettingsProfilePage, { onNavigate });
		case 'avatar-decoration':
			return h(PakkiSettingsAvatarDecorationPage, { onNavigate });
		case 'accounts':
			return h(PakkiSettingsAccountsPage, { onNavigate });
		case 'privacy':
			return h(PakkiSettingsPrivacyPage, { onNavigate });
		case 'notifications':
			return h(PakkiSettingsNotificationsPage, { onNavigate });
		case 'email':
			return h(PakkiSettingsEmailPage, { onNavigate });
		case 'security':
			return h(PakkiSettingsSecurityPage, { onNavigate });
		case 'mute-block':
			return h(PakkiSettingsMuteBlockPage, { onNavigate });
		case 'preferences':
			return h(PakkiSettingsPreferencesPage, { onNavigate });
		case 'theme':
			return h(PakkiSettingsThemePage);
		case 'pari':
			return h(PakkiSettingsPariPage);
		case 'custom-css':
			return h(PakkiSettingsCustomCssPage);
		case 'emoji-palette':
			return h(PakkiSettingsEmojiPalettePage);
		case 'navbar':
			return h(PakkiSettingsNavbarPage);
		case 'other':
		case 'migration':
			return h(PakkiSettingsOtherPage);
		case 'drive':
			return h(SettingsDrivePage, { onNavigate });
		case 'drive/cleaner':
			return h(PakkiSettingsDriveCleanerPage);
		case 'connect':
		case 'api':
			return h(SettingsConnectPage, { onNavigate });
		case 'apps':
			return h(PakkiSettingsAppsPage);
		case 'webhook':
			return h(SettingsWebhookPage, { mode: 'list', onNavigate });
		case 'webhook/new':
			return h(SettingsWebhookPage, { mode: 'new', onNavigate });
		case 'account-data':
			return h(PakkiSettingsAccountDataPage);
		case 'profiles':
			return h(PakkiSettingsProfilesPage);
		default: {
			const webhookEditMatch = effectiveSubpath.match(/^webhook\/edit\/([^/]+)$/);
			if (webhookEditMatch?.[1]) {
				return h(SettingsWebhookPage, {
					mode: 'edit',
					webhookId: decodePathSegment(webhookEditMatch[1]),
					onNavigate,
				});
			}
			return h(PakkiResult, {
				type: 'notFound',
				text: pakkiI18n.ts.notFound,
			}, h(PakkiButton, {
				primary: true,
				onClick: () => onNavigate('/settings'),
			}, pakkiI18n.ts.settings));
		}
	}
}

export function PakkiSettingsRouteHost({
	subpath,
	onNavigate,
}: PakkiSettingsRouteHostProps) {
	const snapshot = useOptionalPakkiSnapshot();
	const effectiveOnNavigate = onNavigate ?? NOOP_NAVIGATE;
	const normalizedSubpath = subpath.replace(/^\/+|\/+$/g, '');
	const redirectTarget = resolvePakkiSettingsRedirect(normalizedSubpath);
	const effectiveSubpath = redirectTarget === '/settings/preferences'
		? 'preferences'
		: redirectTarget === '/settings/theme'
			? 'theme'
			: normalizedSubpath;

	useEffect(() => {
		if (redirectTarget) {
			effectiveOnNavigate(redirectTarget);
		}
	}, [effectiveOnNavigate, redirectTarget]);

	const rawFullPath = snapshot?.fullPath;
	const suffixIdx = rawFullPath ? rawFullPath.search(/[?#]/) : -1;
	const suffix = !redirectTarget && suffixIdx >= 0 && rawFullPath?.startsWith('/settings')
		? rawFullPath.slice(suffixIdx)
		: '';
	const activePath = `${effectiveSubpath ? `/settings/${effectiveSubpath}` : '/settings'}${suffix}`;

	return h(
		PakkiSettingsShell,
		{
			activePath,
			onNavigate: effectiveOnNavigate,
		},
		renderSettingsSubpage(effectiveSubpath, effectiveOnNavigate),
	);
}
