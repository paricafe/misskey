/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { signoutPakki } from '@/core/account-ops.js';
import { getI18nVersion, i18n, subscribeI18n } from '@/core/i18n.js';
import { confirmDialog, showToast } from '@/core/overlay.js';
import { getPakkiCopy, pk } from '@/core/pakki-copy.js';
import { setStoreVal, useStoreVal } from '@/core/preferences.js';
import { goBack, navigateTo } from '@/core/router.js';
import { clearClientCache, switchUiMode, useSession } from '@/core/session.js';
import { Avatar } from '@/note/Primitives.js';
import { cx } from '@/shell/h.js';
import { Button, Icon, Input } from '@/ui/index.js';
import { PageWithHeader } from '@/views/PageWithHeader.js';
import { InfoBanner } from '@/views/settings/helpers.js';
import {
	SETTINGS_CATEGORIES,
	SETTINGS_REGISTRY,
	getCategoryLabel,
	getSettingsEntry,
	isRemovedSettingsRoute,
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

	useEffect(() => {
		if (section && isRemovedSettingsRoute(section)) {
			navigateTo('/settings', { mode: 'replace' });
		}
	}, [section]);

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

	const handleClearCache = async () => {
		await clearClientCache();
	};

	const handleSignout = async () => {
		const ok = await confirmDialog(
			i18n.ts.logoutWillClearClientData,
			i18n.ts.logoutConfirm,
		);
		if (!ok) return;
		await signoutPakki();
	};

	const handleRequestPersistence = async () => {
		if (!storagePersistenceSupported) return;
		const granted = await window.navigator.storage.persist().catch(() => false);
		setStoragePersisted(granted);
		setStoreVal('showStoragePersistenceSuggestion', false);
		showToast(
			getPakkiCopy(granted ? 'persistStorageGranted' : 'persistStorageDeclined'),
			granted ? 'success' : 'info',
		);
	};

	const enteredFromRootRef = useRef(false);
	useEffect(() => {
		if (!activeSectionId) {
			enteredFromRootRef.current = false;
		}
	}, [activeSectionId]);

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
						if (narrow) enteredFromRootRef.current = true;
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
			title={narrow && activeEntry ? activeEntry.getLabel() : i18n.ts.settings}
			hideTitle
		>
			<div className="_spacer" style={{ '--MI_SPACER-min': '16px', '--MI_SPACER-max': '24px' } as React.CSSProperties}>
				<div className="_content">
					<div className={cx(styles.shell, !narrow && styles.shellWide)} data-pakki-settings="true">
						{showRail && (
							<aside className={cx(styles.rail, !narrow && styles.railWide)}>
								{narrow && !activeSectionId && (
									<header className={styles.settingsHeader} data-pakki-settings-header="true">
										<button
											type="button"
											className={cx('_button', styles.settingsBackBtn)}
											aria-label={i18n.ts.goBack}
											data-pakki-settings-root-back="true"
											onClick={() => goBack()}
										>
											<Icon name="arrow-left" size={20} />
										</button>
										<h1 className={styles.settingsHeaderTitle}>{i18n.ts.settings}</h1>
									</header>
								)}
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
												{getPakkiCopy('defaultUi')}
											</Button>
											<Button size="sm" icon="layout-grid" onClick={() => switchUiMode('deck')}>
												{getPakkiCopy('deckUi')}
											</Button>
											<Button size="sm" icon="sparkles" onClick={() => switchUiMode('pakki-standalone')}>
												{i18n.ts.pakkiStandalone}
											</Button>
											<Button size="sm" icon="trash" onClick={() => void handleClearCache()}>
												{i18n.ts.clearCache}
											</Button>
											<Button size="sm" variant="danger" icon="power" onClick={() => void handleSignout()}>
												{i18n.ts.logout}
											</Button>
										</div>
									</div>
								)}

								{emailNotConfigured && (
									<InfoBanner
										tone="warn"
										actions={(
											<Button size="sm" variant="tonal" onClick={() => navigateTo('/settings/email')}>
												{i18n.ts.configure}
											</Button>
										)}
									>
										{i18n.ts.emailNotConfiguredWarning}
									</InfoBanner>
								)}

								{storagePersistenceSupported && !storagePersisted && showStoragePersist && (
									<InfoBanner
										actions={(
											<>
												<Button size="sm" variant="tonal" onClick={() => void handleRequestPersistence()}>
													{getPakkiCopy('persistStorageAction')}
												</Button>
												<Button size="sm" onClick={() => setStoreVal('showStoragePersistenceSuggestion', false)}>
													{getPakkiCopy('dismiss')}
												</Button>
											</>
										)}
									>
										{getPakkiCopy('persistStorageHint')}
									</InfoBanner>
								)}

								{me && !autoBackup && showAutoBackup && (
									<InfoBanner
										actions={(
											<>
												<Button size="sm" variant="tonal" onClick={() => navigateTo('/settings/preferences-backups')}>
													{getPakkiCopy('cloudBackupAction')}
												</Button>
												<Button size="sm" onClick={() => setStoreVal('showPreferencesAutoCloudBackupSuggestion', false)}>
													{getPakkiCopy('dismiss')}
												</Button>
											</>
										)}
									>
										{getPakkiCopy('cloudBackupHint')}
									</InfoBanner>
								)}

								<Input
									icon="search"
									clearable
									value={searchQuery}
									onChange={setSearchQuery}
									placeholder={i18n.ts.search}
								/>

								{filteredEntries ? (
									<div className={styles.navGroup}>
										<div className={styles.navGroupLabel}>
											{pk(`匹配项 (${filteredEntries.length})`, `Matches (${filteredEntries.length})`, `一致 (${filteredEntries.length})`)}
										</div>
										{filteredEntries.length === 0 ? (
											<span className={styles.mutedText} style={{ padding: '6px 10px' }}>
												{pk('未找到匹配的设置项。', 'No matching settings found.', '一致する設定項目が見つかりません。')}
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
								<header className={styles.settingsHeader} data-pakki-settings-header="true">
									{narrow && (
										<button
											type="button"
											className={cx('_button', styles.settingsBackBtn)}
											aria-label={i18n.ts.goBack}
											onClick={() => {
												if (enteredFromRootRef.current) {
													enteredFromRootRef.current = false;
													goBack();
												} else {
													navigateTo('/settings', { mode: 'replace' });
												}
											}}
										>
											<Icon name="arrow-left" size={20} />
										</button>
									)}
									<h1 className={styles.settingsHeaderTitle}>{activeEntry.getLabel()}</h1>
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
