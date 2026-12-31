/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect } from 'react';
import { pakkiI18n } from '../../core/runtime.js';
import { usePakkiSnapshotField } from '../../core/host-context.js';
import { h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { lazyNamedExport } from '../shared/lazy-route.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import { decodePathSegment } from '../shared/route-url.js';
import { PakkiSettingsShell } from './shell/index.js';
import type { PakkiBridgeActions } from '../../core/types.js';
import type { PreloadableLazyRouteComponent } from '../shared/lazy-route.js';
import type { PakkiSettingsDrivePageProps } from './integrations/PakkiSettingsDrivePage.js';
import type { PakkiSettingsConnectPageProps } from './integrations/PakkiSettingsConnectPage.js';
import type { PakkiSettingsWebhookPageProps } from './integrations/PakkiSettingsWebhookPage.js';
import type { ReactNode } from 'react';

export * from './shell/index.js';

const PakkiSettingsProfilePage = lazyNamedExport(() => import('./account/PakkiSettingsProfilePage.js'), 'PakkiSettingsProfilePage');
const PakkiSettingsAvatarDecorationPage = lazyNamedExport(() => import('./account/PakkiSettingsAvatarDecorationPage.js'), 'PakkiSettingsAvatarDecorationPage');
const PakkiSettingsAccountsPage = lazyNamedExport(() => import('./account/PakkiSettingsAccountsPage.js'), 'PakkiSettingsAccountsPage');
const PakkiSettingsPrivacyPage = lazyNamedExport(() => import('./account/PakkiSettingsPrivacyPage.js'), 'PakkiSettingsPrivacyPage');
const PakkiSettingsNotificationsPage = lazyNamedExport(() => import('./account/PakkiSettingsNotificationsPage.js'), 'PakkiSettingsNotificationsPage');
const PakkiSettingsEmailPage = lazyNamedExport(() => import('./account/PakkiSettingsEmailPage.js'), 'PakkiSettingsEmailPage');
const PakkiSettingsSecurityPage = lazyNamedExport(() => import('./account/PakkiSettingsSecurityPage.js'), 'PakkiSettingsSecurityPage');
const PakkiSettingsMuteBlockPage = lazyNamedExport(() => import('./account/PakkiSettingsMuteBlockPage.js'), 'PakkiSettingsMuteBlockPage');
const PakkiSettingsPreferencesPage = lazyNamedExport(() => import('./general/PakkiSettingsPreferencesPage.js'), 'PakkiSettingsPreferencesPage');
const PakkiSettingsAppearancePage = lazyNamedExport(() => import('./general/PakkiSettingsAppearancePages.js'), 'PakkiSettingsAppearancePage');
const PakkiSettingsCustomCssPage = lazyNamedExport(() => import('./general/PakkiSettingsAppearancePages.js'), 'PakkiSettingsCustomCssPage');
const PakkiSettingsEmojiPalettePage = lazyNamedExport(() => import('./general/PakkiSettingsEmojiPalettePage.js'), 'PakkiSettingsEmojiPalettePage');
const PakkiSettingsOtherPage = lazyNamedExport(() => import('./general/PakkiSettingsOtherPage.js'), 'PakkiSettingsOtherPage');
const PakkiSettingsDrivePage = lazyNamedExport(() => import('./integrations/PakkiSettingsDrivePage.js'), 'PakkiSettingsDrivePage');
const PakkiSettingsDriveCleanerPage = lazyNamedExport(() => import('./integrations/PakkiSettingsDriveCleanerPage.js'), 'PakkiSettingsDriveCleanerPage');
const PakkiSettingsConnectPage = lazyNamedExport(() => import('./integrations/PakkiSettingsConnectPage.js'), 'PakkiSettingsConnectPage');
const PakkiSettingsAppsPage = lazyNamedExport(() => import('./integrations/PakkiSettingsAppsPage.js'), 'PakkiSettingsAppsPage');
const PakkiSettingsWebhookPage = lazyNamedExport(() => import('./integrations/PakkiSettingsWebhookPage.js'), 'PakkiSettingsWebhookPage');
const PakkiSettingsAccountDataPage = lazyNamedExport(() => import('./integrations/PakkiSettingsAccountDataPage.js'), 'PakkiSettingsAccountDataPage');
const PakkiSettingsProfilesPage = lazyNamedExport(() => import('./integrations/PakkiSettingsProfilesPage.js'), 'PakkiSettingsProfilesPage');

const REDIRECT_TO_PREFERENCES = new Set([
	'navbar',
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
	if (normalized === 'pari') return '/settings/theme#pari';
	if (REDIRECT_TO_THEME.has(normalized)) return '/settings/theme';
	return null;
}

export type PakkiSettingsRouteHostProps = {
	subpath: string;
	onNavigate?: PakkiBridgeActions['navigate'];
};

const NOOP_NAVIGATE = () => {};

type SettingsPageComponent<P> = (props: P) => ReactNode;

const SettingsDrivePage = PakkiSettingsDrivePage as SettingsPageComponent<PakkiSettingsDrivePageProps>;
const SettingsConnectPage = PakkiSettingsConnectPage as SettingsPageComponent<PakkiSettingsConnectPageProps>;
const SettingsWebhookPage = PakkiSettingsWebhookPage as SettingsPageComponent<PakkiSettingsWebhookPageProps>;

function resolvePakkiSettingsSubpageLazy(subpath: string): PreloadableLazyRouteComponent<never> | null {
	const normalized = subpath.replace(/^\/+|\/+$/g, '');
	const redirectTarget = resolvePakkiSettingsRedirect(normalized);
	const effectiveSubpath = redirectTarget
		? redirectTarget.slice('/settings/'.length).split('#')[0]
		: normalized;

	switch (effectiveSubpath) {
		case 'profile':
			return PakkiSettingsProfilePage as PreloadableLazyRouteComponent<never>;
		case 'avatar-decoration':
			return PakkiSettingsAvatarDecorationPage as PreloadableLazyRouteComponent<never>;
		case 'accounts':
			return PakkiSettingsAccountsPage as PreloadableLazyRouteComponent<never>;
		case 'privacy':
			return PakkiSettingsPrivacyPage as PreloadableLazyRouteComponent<never>;
		case 'notifications':
			return PakkiSettingsNotificationsPage as PreloadableLazyRouteComponent<never>;
		case 'email':
			return PakkiSettingsEmailPage as PreloadableLazyRouteComponent<never>;
		case 'security':
			return PakkiSettingsSecurityPage as PreloadableLazyRouteComponent<never>;
		case 'mute-block':
			return PakkiSettingsMuteBlockPage as PreloadableLazyRouteComponent<never>;
		case 'preferences':
			return PakkiSettingsPreferencesPage as PreloadableLazyRouteComponent<never>;
		case 'theme':
			return PakkiSettingsAppearancePage as PreloadableLazyRouteComponent<never>;
		case 'custom-css':
			return PakkiSettingsCustomCssPage as PreloadableLazyRouteComponent<never>;
		case 'emoji-palette':
			return PakkiSettingsEmojiPalettePage as PreloadableLazyRouteComponent<never>;
		case 'other':
		case 'migration':
			return PakkiSettingsOtherPage as PreloadableLazyRouteComponent<never>;
		case 'drive':
			return PakkiSettingsDrivePage as PreloadableLazyRouteComponent<never>;
		case 'drive/cleaner':
			return PakkiSettingsDriveCleanerPage as PreloadableLazyRouteComponent<never>;
		case 'connect':
		case 'api':
			return PakkiSettingsConnectPage as PreloadableLazyRouteComponent<never>;
		case 'apps':
			return PakkiSettingsAppsPage as PreloadableLazyRouteComponent<never>;
		case 'webhook':
		case 'webhook/new':
			return PakkiSettingsWebhookPage as PreloadableLazyRouteComponent<never>;
		case 'account-data':
			return PakkiSettingsAccountDataPage as PreloadableLazyRouteComponent<never>;
		case 'profiles':
			return PakkiSettingsProfilesPage as PreloadableLazyRouteComponent<never>;
		default:
			if (/^webhook\/edit\/[^/]+$/.test(effectiveSubpath)) {
				return PakkiSettingsWebhookPage as PreloadableLazyRouteComponent<never>;
			}
			return null;
	}
}

export function preloadPakkiSettingsSubpage(subpath: string): Promise<unknown> {
	const target = resolvePakkiSettingsSubpageLazy(subpath);
	return target ? target.preload() : Promise.resolve();
}

export function isPakkiSettingsSubpageLoaded(subpath: string): boolean {
	const target = resolvePakkiSettingsSubpageLazy(subpath);
	return target ? Boolean(target.isLoaded?.()) : true;
}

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
			return h(PakkiSettingsPreferencesPage);
		case 'theme':
			return h(PakkiSettingsAppearancePage);
		case 'custom-css':
			return h(PakkiSettingsCustomCssPage);
		case 'emoji-palette':
			return h(PakkiSettingsEmojiPalettePage);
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
	const rawFullPath = usePakkiSnapshotField('fullPath');
	const effectiveOnNavigate = onNavigate ?? NOOP_NAVIGATE;
	const normalizedSubpath = subpath.replace(/^\/+|\/+$/g, '');
	const redirectTarget = resolvePakkiSettingsRedirect(normalizedSubpath);
	const effectiveSubpath = redirectTarget
		? redirectTarget.slice('/settings/'.length).split('#')[0]
		: normalizedSubpath;

	useEffect(() => {
		if (redirectTarget) {
			effectiveOnNavigate(redirectTarget, { mode: 'replace' });
		}
	}, [effectiveOnNavigate, normalizedSubpath, redirectTarget]);

	const suffixIdx = rawFullPath ? rawFullPath.search(/[?#]/) : -1;
	const suffix = suffixIdx >= 0 && rawFullPath?.startsWith('/settings')
		? rawFullPath.slice(suffixIdx)
		: '';
	const activePath = redirectTarget ?? `${effectiveSubpath ? `/settings/${effectiveSubpath}` : '/settings'}${suffix}`;

	return h(
		PakkiSettingsShell,
		{
			activePath,
			onNavigate: effectiveOnNavigate,
		},
		renderSettingsSubpage(effectiveSubpath, effectiveOnNavigate),
	);
}
