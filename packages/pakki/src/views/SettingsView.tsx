/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { signoutPakki } from '@/core/account-ops.js';
import { getI18nVersion, i18n, subscribeI18n, tr } from '@/core/i18n.js';
import { confirmDialog, showToast } from '@/core/overlay.js';
import { setStoreVal, useStoreVal } from '@/core/preferences.js';
import { navigateTo } from '@/core/router.js';
import { clearClientCache, switchUiMode, useSession } from '@/core/session.js';
import { Avatar } from '@/note/Primitives.js';
import { cx } from '@/shell/h.js';
import { Button, Icon, Input } from '@/ui/index.js';
import { PageWithHeader, type PakkiPageHeaderAction } from '@/views/PageWithHeader.js';
import { InfoBanner } from '@/views/settings/helpers.js';
import {
	SETTINGS_CATEGORIES,
	SETTINGS_REGISTRY,
	getCategoryLabel,
	getSettingsEntry,
	resolveSettingsRoute,
	type SettingsSectionId,
} from '@/views/settings/registry.js';
import { SectionRouter } from '@/views/settings/SectionRouter.js';
import styles from '@/views/settings/settings.module.scss';

export const SettingsView = memo(({ section }: { section?: string }) => {
	const { account: me, instance: inst } = useSession();
	useSyncExternalStore(subscribeI18n, getI18nVersion, getI18nVersion);

	const [viewportWidth, setViewportWidth] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 1280));
	const [storagePersisted, setStoragePersisted] = useState(false);
	const [searchQuery, setSearchQuery] = useState('');

	const showStoragePersist = useStoreVal('showStoragePersistenceSuggestion');
	const autoBackup = useStoreVal('enablePreferencesAutoCloudBackup');
	const showAutoBackup = useStoreVal('showPreferencesAutoCloudBackupSuggestion');

	useEffect(() => {
		const onResize = () => setViewportWidth(window.innerWidth);
		window.addEventListener('resize', onResize);
		return () => window.removeEventListener('resize', onResize);
	}, []);

	useEffect(() => {
		if (window.isSecureContext && 'storage' in window.navigator) {
			void window.navigator.storage.persisted().then(setStoragePersisted).catch(() => {});
		}
	}, []);

	const narrow = viewportWidth < 720;
	const resolvedRoute = useMemo(() => resolveSettingsRoute(section), [section]);
	const activeSectionId: SettingsSectionId | null = resolvedRoute?.canonical ?? (narrow ? null : 'profile');
	const activeEntry = activeSectionId ? getSettingsEntry(activeSectionId) : null;

	const query = searchQuery.trim().toLowerCase();
	const filteredEntries = useMemo(() => {
		if (!query) return null;
		return SETTINGS_REGISTRY.filter((entry) => {
			const label = entry.getLabel().toLowerCase();
			return (
				label.includes(query)
				|| entry.id.toLowerCase().includes(query)
				|| entry.keywords.some((kw) => kw.toLowerCase().includes(query))
			);
		});
	}, [query]);

	const emailNotConfigured = Boolean(me && inst.enableEmail && (me.email == null || !me.emailVerified));
	const storagePersistenceSupported = typeof window !== 'undefined' && window.isSecureContext && 'storage' in window.navigator;

	const headerActions = useMemo<PakkiPageHeaderAction[]>(() => [
		{
			icon: 'switch-horizontal',
			text: `${tr(i18n.ts.switchUi, 'UI')}: ${tr(i18n.ts.default, 'Default')}`,
			handler: () => switchUiMode('default'),
		},
		{
			icon: 'layout-grid',
			text: 'Deck',
			handler: () => switchUiMode('deck'),
		},
	], []);

	const handleClearCache = async () => {
		await clearClientCache();
	};

	const handleSignout = async () => {
		const ok = await confirmDialog(
			tr(i18n.ts.logoutWillClearClientData, 'Sign out of this account on this browser?'),
			tr(i18n.ts.logoutConfirm, 'Sign out'),
		);
		if (!ok) return;
		await signoutPakki();
	};

	const handleRequestPersistence = async () => {
		if (!storagePersistenceSupported) return;
		const granted = await window.navigator.storage.persist().catch(() => false);
		setStoragePersisted(granted);
		setStoreVal('showStoragePersistenceSuggestion', false);
		showToast(granted ? 'Persistent storage granted' : 'Browser declined persistent storage', granted ? 'success' : 'info');
	};

	const renderNavButton = (entry: (typeof SETTINGS_REGISTRY)[number]) => {
		const active = activeSectionId === entry.id;
		const path = `/settings/${entry.id}`;
		return (
			<a
				key={entry.id}
				href={path}
				className={cx(styles.navItem, active && styles.navItemActive)}
				onClick={(ev) => {
					if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
						ev.preventDefault();
						navigateTo(path, { mode: narrow ? 'push' : 'replace' });
					}
				}}
			>
				<span className={styles.navIcon}>
					<Icon name={entry.icon} size={18} />
				</span>
				<span className={styles.navText}>{entry.getLabel()}</span>
				{narrow && <Icon name="chevron-right" size={16} className={styles.navChevron} />}
			</a>
		);
	};

	const showRail = !narrow || !activeSectionId;
	const showMain = !(narrow && !activeSectionId) && activeSectionId != null;

	return (
		<PageWithHeader
			title={activeEntry ? activeEntry.getLabel() : tr(i18n.ts.settings, 'Settings')}
			icon={activeEntry ? activeEntry.icon : 'settings'}
			actions={headerActions}
		>
			<div className="_spacer" style={{ '--MI_SPACER-min': '16px', '--MI_SPACER-max': '24px' } as React.CSSProperties}>
				<div className="_content">
					<div className={cx(styles.shell, !narrow && styles.shellWide)}>
						{showRail && (
							<aside className={cx(styles.rail, !narrow && styles.railWide)}>
								{me && (
									<div className={styles.quickCard}>
										<div className={styles.quickProfileRow}>
											<Avatar user={me} className={styles.quickAvatar} />
											<div className={styles.quickMeta}>
												<span className={styles.quickName}>{me.name || me.username}</span>
												<span className={styles.quickHandle}>@{me.username}</span>
											</div>
										</div>
										<div className={styles.quickActions}>
											<Button size="sm" icon="switch-horizontal" onClick={() => switchUiMode('default')}>
												Default UI
											</Button>
											<Button size="sm" icon="layout-grid" onClick={() => switchUiMode('deck')}>
												Deck UI
											</Button>
											<Button size="sm" icon="trash" onClick={() => void handleClearCache()}>
												{tr(i18n.ts.clearCache, 'Clear Cache')}
											</Button>
											<Button size="sm" variant="danger" icon="power" onClick={() => void handleSignout()}>
												{tr(i18n.ts.logout, 'Sign out')}
											</Button>
										</div>
									</div>
								)}

								{emailNotConfigured && (
									<InfoBanner
										tone="warn"
										actions={(
											<Button size="sm" variant="tonal" onClick={() => navigateTo('/settings/email')}>
												{tr(i18n.ts.email, 'Configure Email')}
											</Button>
										)}
									>
										{tr(i18n.ts.emailNotConfigured, 'Email address is missing or unverified.')}
									</InfoBanner>
								)}

								{storagePersistenceSupported && !storagePersisted && showStoragePersist && (
									<InfoBanner
										actions={(
											<>
												<Button size="sm" variant="tonal" onClick={() => void handleRequestPersistence()}>
													Persist Storage
												</Button>
												<Button size="sm" onClick={() => setStoreVal('showStoragePersistenceSuggestion', false)}>
													Dismiss
												</Button>
											</>
										)}
									>
										Enable persistent browser storage to protect local preferences and cache.
									</InfoBanner>
								)}

								{me && !autoBackup && showAutoBackup && (
									<InfoBanner
										actions={(
											<>
												<Button size="sm" variant="tonal" onClick={() => navigateTo('/settings/preferences-backups')}>
													Backups
												</Button>
												<Button size="sm" onClick={() => setStoreVal('showPreferencesAutoCloudBackupSuggestion', false)}>
													Dismiss
												</Button>
											</>
										)}
									>
										Save a cloud backup of your Pakki preferences profile.
									</InfoBanner>
								)}

								<Input
									icon="search"
									clearable
									value={searchQuery}
									onChange={setSearchQuery}
									placeholder={tr(i18n.ts.search, 'Search settings...')}
								/>

								{filteredEntries ? (
									<div className={styles.navGroup}>
										<div className={styles.navGroupLabel}>Matches ({filteredEntries.length})</div>
										{filteredEntries.length === 0 ? (
											<span className={styles.mutedText} style={{ padding: '6px 10px' }}>
												{tr(i18n.ts.noData, 'No matching settings found.')}
											</span>
										) : (
											filteredEntries.map(renderNavButton)
										)}
									</div>
								) : (
									SETTINGS_CATEGORIES.map((category) => {
										const groupEntries = SETTINGS_REGISTRY.filter((entry) => entry.category === category);
										return (
											<div key={category} className={styles.navGroup}>
												<div className={styles.navGroupLabel}>{getCategoryLabel(category)}</div>
												{groupEntries.map(renderNavButton)}
											</div>
										);
									})
								)}
							</aside>
						)}

						{showMain && activeSectionId && activeEntry && (
							<div className={styles.main}>
								<header className={styles.stickySubHeader} data-pakki-settings-header="true">
									{narrow && (
										<Button
											size="sm"
											variant="ghost"
											icon="arrow-left"
											iconOnly
											aria-label={tr(i18n.ts.goBack, 'Back')}
											onClick={() => navigateTo('/settings', { mode: 'replace' })}
										/>
									)}
									<span className={styles.subHeaderIcon}>
										<Icon name={activeEntry.icon} size={20} />
									</span>
									<h1 className={styles.subHeaderTitle}>{activeEntry.getLabel()}</h1>
								</header>
								<SectionRouter sectionId={activeSectionId} subParam={resolvedRoute?.subParam} />
							</div>
						)}
					</div>
				</div>
			</div>
		</PageWithHeader>
	);
});
