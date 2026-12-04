/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo } from 'react';
import { AccountInfoSection, AccountsSection } from '@/views/settings/AccountsInfoSections.js';
import { ApiSection, AppsSection } from '@/views/settings/ApiAppsSections.js';
import { AvatarDecorationSection } from '@/views/settings/AvatarDecorationSection.js';
import { OtherSection, PreferencesBackupsSection, UpdateSection } from '@/views/settings/BackupsSystemSections.js';
import { CustomCssSection, DataSaverSection } from '@/views/settings/CustomCssDataSaverSections.js';
import { DriveSection } from '@/views/settings/DriveSection.js';
import { InstanceMuteSection, WordMuteSection } from '@/views/settings/FilterMuteSections.js';
import { GeneralSection } from '@/views/settings/GeneralSection.js';
import { ImportExportSection } from '@/views/settings/ImportExportSection.js';
import { MuteBlockSection, RenoteMuteSection } from '@/views/settings/MuteBlockSection.js';
import { NavbarSection } from '@/views/settings/NavbarSection.js';
import { EmailSection, NotificationsSection } from '@/views/settings/NotificationsEmailSection.js';
import { PluginsSection } from '@/views/settings/PluginsSection.js';
import { PrivacySection } from '@/views/settings/PrivacySection.js';
import { ProfileSection } from '@/views/settings/ProfileSection.js';
import { ReactionSection } from '@/views/settings/ReactionSection.js';
import type { SettingsSectionId } from '@/views/settings/registry.js';
import { SecuritySection } from '@/views/settings/SecuritySection.js';
import { SoundsSection } from '@/views/settings/SoundsSection.js';
import { StatusbarSection } from '@/views/settings/StatusbarSection.js';
import { ThemeSection } from '@/views/settings/ThemeSection.js';
import { TwoFactorSection } from '@/views/settings/TwoFactorSection.js';
import { WebhookSection } from '@/views/settings/WebhookSection.js';

export const SectionRouter = memo(({
	sectionId,
	subParam,
}: {
	sectionId: SettingsSectionId;
	subParam?: string;
}) => {
	switch (sectionId) {
		case 'profile': return <ProfileSection />;
		case 'avatar-decoration': return <AvatarDecorationSection />;
		case 'privacy': return <PrivacySection />;
		case 'notifications': return <NotificationsSection />;
		case 'email': return <EmailSection />;
		case 'security': return <SecuritySection />;
		case '2fa': return <TwoFactorSection />;
		case 'accounts': return <AccountsSection />;
		case 'account-info': return <AccountInfoSection />;
		case 'general': return <GeneralSection />;
		case 'theme': return <ThemeSection subParam={subParam} />;
		case 'reaction': return <ReactionSection />;
		case 'navbar': return <NavbarSection />;
		case 'statusbar': return <StatusbarSection />;
		case 'sounds': return <SoundsSection />;
		case 'custom-css': return <CustomCssSection />;
		case 'data-saver': return <DataSaverSection />;
		case 'mute-block': return <MuteBlockSection />;
		case 'word-mute': return <WordMuteSection />;
		case 'renote-mute': return <RenoteMuteSection />;
		case 'instance-mute': return <InstanceMuteSection />;
		case 'drive': return <DriveSection subParam={subParam} />;
		case 'api': return <ApiSection />;
		case 'apps': return <AppsSection />;
		case 'webhook': return <WebhookSection subParam={subParam} />;
		case 'plugins': return <PluginsSection subParam={subParam} />;
		case 'import-export': return <ImportExportSection />;
		case 'preferences-backups': return <PreferencesBackupsSection />;
		case 'update': return <UpdateSection />;
		case 'other': return <OtherSection />;
	}
});
