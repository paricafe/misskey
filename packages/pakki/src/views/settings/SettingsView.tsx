/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState } from 'react';
import { usePakkiCopy, usePakkiOverlay, usePakkiRouter, usePakkiSession } from '../../core/context.js';
import { buildUniversalFallbackUrl } from '../../core/route-registry.js';
import viewStyles from '../views.module.scss';
import { AccountsPanel } from './AccountsPanel.js';
import { AppearanceSettingsPanel } from './AppearanceSettingsPanel.js';
import { MuteBlockPanel } from './MuteBlockPanel.js';
import { PrivacyNotificationsPanel } from './PrivacyNotificationsPanel.js';
import { ProfileSettingsPanel } from './ProfileSettingsPanel.js';
import styles from './settings.module.scss';
import type { PakkiCopyKey } from '../../core/copy.js';

type SettingsSection = 'profile' | 'appearance' | 'privacy' | 'mute-block' | 'accounts';

function normalizeSection(raw?: string): SettingsSection {
	switch (raw) {
		case 'profile':
			return 'profile';
		case 'privacy':
		case 'notifications':
		case 'security':
			return 'privacy';
		case 'mute-block':
			return 'mute-block';
		case 'accounts':
			return 'accounts';
		case 'appearance':
		case 'preferences':
		default:
			return 'appearance';
	}
}

const FALLBACK_LINKS: ReadonlyArray<{ path: string; labelKey: PakkiCopyKey }> = [
	{ path: '/admin', labelKey: 'settingsFallbackAdmin' },
	{ path: '/my/apps', labelKey: 'settingsFallbackApps' },
	{ path: '/settings/api', labelKey: 'settingsFallbackApi' },
	{ path: '/play', labelKey: 'settingsFallbackPlay' },
	{ path: '/gallery', labelKey: 'settingsFallbackGallery' },
	{ path: '/settings/plugin', labelKey: 'settingsFallbackPlugins' },
	{ path: '/settings/theme', labelKey: 'settingsFallbackThemes' },
];

export function SettingsView(props: { section?: string }) {
	const { state: sessionState } = usePakkiSession();
	const { store: router } = usePakkiRouter();
	const { store: overlay } = usePakkiOverlay();
	const { t } = usePakkiCopy();

	const [section, setSection] = useState<SettingsSection>(() => normalizeSection(props.section));

	useEffect(() => {
		if (props.section) {
			setSection(normalizeSection(props.section));
		}
	}, [props.section]);

	const tabs: ReadonlyArray<{ id: SettingsSection; labelKey: PakkiCopyKey; requiresAuth?: boolean }> = [
		{ id: 'appearance', labelKey: 'settingsTabAppearance' },
		{ id: 'profile', labelKey: 'settingsTabProfile', requiresAuth: true },
		{ id: 'privacy', labelKey: 'settingsTabPrivacy', requiresAuth: true },
		{ id: 'mute-block', labelKey: 'settingsTabMuteBlock', requiresAuth: true },
		{ id: 'accounts', labelKey: 'settingsTabAccounts' },
	];

	const selectTab = (tab: { id: SettingsSection; requiresAuth?: boolean }) => {
		if (tab.requiresAuth && !sessionState.account) {
			overlay.openSignInDialog();
			return;
		}
		setSection(tab.id);
	};

	return (
		<div className={styles.settingsRoot} data-pakki-view="settings">
			<div className={viewStyles.viewHeaderBar}>
				<strong>{t('navSettings')}</strong>
			</div>

			<div className={viewStyles.viewTabStrip}>
				{tabs.map((tab) => (
					<button
						key={tab.id}
						type="button"
						data-pakki-settings-tab={tab.id}
						className={`${viewStyles.viewTabBtn} ${section === tab.id ? viewStyles.viewTabBtnActive : ''}`}
						onClick={() => selectTab(tab)}
					>
						{t(tab.labelKey)}
					</button>
				))}
			</div>

			{section === 'appearance' ? <AppearanceSettingsPanel /> : null}
			{section === 'profile' ? <ProfileSettingsPanel /> : null}
			{section === 'privacy' ? <PrivacyNotificationsPanel /> : null}
			{section === 'mute-block' ? <MuteBlockPanel /> : null}
			{section === 'accounts' ? <AccountsPanel /> : null}

			<div className={styles.panelBody} style={{ paddingTop: 0 }}>
				<div className={styles.groupCard}>
					<div className={styles.settingMeta}>
						<span className={styles.settingTitle}>{t('settingsFallbackTitle')}</span>
						<span className={styles.settingDesc}>{t('settingsFallbackDesc')}</span>
					</div>
					<div className={styles.fallbackGrid}>
						{FALLBACK_LINKS.map((item) => (
							<a
								key={item.path}
								href={buildUniversalFallbackUrl(item.path)}
								data-pakki-fallback-link={item.path}
								className={styles.fallbackLink}
								onClick={(ev) => {
									ev.preventDefault();
									router.navigate(item.path);
								}}
							>
								<span>{t(item.labelKey)}</span>
								<i className="ti ti-external-link" aria-hidden="true" />
							</a>
						))}
					</div>
				</div>
			</div>
		</div>
	);
}
