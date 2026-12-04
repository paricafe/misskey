/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { signoutPakki } from '@/core/account-ops.js';
import { i18n } from '@/core/i18n.js';
import { confirmDialog } from '@/core/overlay.js';
import { setStoreVal, useStoreVal } from '@/core/preferences.js';
import { goBack, navigateTo } from '@/core/router.js';
import { clearClientCache, getAccount, getInstance } from '@/core/session.js';
import { pakkiStorage } from '@/core/storage.js';
import { cx } from '@/shell/h.js';
import { PageWithHeader } from '@/views/PageWithHeader.js';
import styles from '@/views/settings.module.scss';
import { SettingsSectionBody } from '@/views/SettingsSections.js';

type MenuItemDef = {
	id: string;
	icon: string;
	text: string;
	to?: string;
	danger?: boolean;
	action?: () => void | Promise<void>;
};

export const SettingsView = memo(({ section }: { section?: string }) => {
	const me = getAccount();
	const inst = getInstance();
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
	const activeSection = section || (narrow ? undefined : 'profile');
	const emailNotConfigured = Boolean(me && inst.enableEmail && (me.email == null || !me.emailVerified));
	const storagePersistenceSupported = typeof window !== 'undefined' && window.isSecureContext && 'storage' in window.navigator;

	const groups: MenuItemDef[][] = useMemo(() => [
		[
			{ id: 'profile', icon: 'ti ti-user', text: i18n.ts.profile, to: '/settings/profile' },
			{ id: 'privacy', icon: 'ti ti-lock-open', text: i18n.ts.privacy, to: '/settings/privacy' },
			{ id: 'notifications', icon: 'ti ti-bell', text: i18n.ts.notifications, to: '/settings/notifications' },
			{ id: 'email', icon: 'ti ti-mail', text: i18n.ts.email, to: '/settings/email' },
			{ id: 'security', icon: 'ti ti-lock', text: i18n.ts.security, to: '/settings/security' },
		],
		[
			{ id: 'preferences', icon: 'ti ti-adjustments', text: i18n.ts.preferences, to: '/settings/preferences' },
			{ id: 'theme', icon: 'ti ti-palette', text: i18n.ts.theme, to: '/settings/theme' },
			{ id: 'pari', icon: 'ti ti-plus', text: 'Pari Plus!', to: '/settings/pari' },
			{ id: 'emoji-palette', icon: 'ti ti-mood-happy', text: i18n.ts.emojiPalette, to: '/settings/emoji-palette' },
		],
		[
			{ id: 'drive', icon: 'ti ti-cloud', text: i18n.ts.drive, to: '/settings/drive' },
			{ id: 'mute-block', icon: 'ti ti-ban', text: i18n.ts.muteAndBlock, to: '/settings/mute-block' },
			{ id: 'connect', icon: 'ti ti-link', text: i18n.ts._settings.serviceConnection, to: '/settings/connect' },
			{ id: 'account-data', icon: 'ti ti-package', text: i18n.ts._settings.accountData, to: '/settings/account-data' },
			{ id: 'other', icon: 'ti ti-dots', text: i18n.ts.other, to: '/settings/other' },
		],
		[
			{
				id: 'preferencesProfile',
				icon: 'ti ti-settings-2',
				text: i18n.ts.preferencesProfile,
				action: () => navigateTo('/settings/preferences', { mode: 'replace' }),
			},
			{
				id: 'clearCache',
				icon: 'ti ti-trash',
				text: i18n.ts.clearCache,
				action: async () => { await clearClientCache(); },
			},
			{
				id: 'logout',
				icon: 'ti ti-power',
				text: i18n.ts.logout,
				danger: true,
				action: async () => {
					const ok = await confirmDialog(i18n.ts.logoutWillClearClientData, i18n.ts.logoutConfirm);
					if (!ok) return;
					await signoutPakki();
				},
			},
		],
	], []);

	const activeItem = groups.flat().find((g) => g.id === activeSection);
	const sectionTitle = activeItem?.text ?? i18n.ts.settings;
	const q = searchQuery.trim().toLowerCase();
	const filteredFlat = q ? groups.flat().filter((it) => it.text.toLowerCase().includes(q) || it.id.includes(q)) : null;

	return (
		<PageWithHeader hideTitle title={sectionTitle}>
			<div className="_spacer" style={{ '--MI_SPACER-w': '900px', '--MI_SPACER-min': '20px', '--MI_SPACER-max': '32px' } as CSSProperties}>
				<div className={cx('vvcocwet', !narrow && 'wide')} data-pakki-settings="true">
					<div className="body" style={!narrow ? { display: 'flex', height: '100%' } : undefined}>
						{(!narrow || !activeSection) && (
							<div className="nav" style={!narrow ? { width: '32%', paddingRight: '20px', boxSizing: 'border-box' } : undefined}>
								{narrow && !activeSection && (
									<header className={styles.header} data-pakki-settings-header="true">
										<button type="button" className={cx('_button', styles.backBtn)} data-pakki-settings-root-back="true" onClick={() => goBack()}>
											<i className="ti ti-arrow-left" />
										</button>
										<h1 className={styles.title}>{i18n.ts.settings}</h1>
									</header>
								)}
								<div className="_gaps_s">
									{emailNotConfigured && (
										<div className={cx(styles.infoBanner, styles.infoBannerWarn, 'info')}>
											<i className={cx('ti ti-alert-triangle', styles.infoIcon)} />
											<div>
												{i18n.ts.emailNotConfiguredWarning}{' '}
												<a href="/settings/email" className="_link" onClick={(ev) => { ev.preventDefault(); navigateTo('/settings/email', { mode: 'replace' }); }}>
													{i18n.ts.configure}
												</a>
											</div>
										</div>
									)}

									{storagePersistenceSupported && !storagePersisted && showStoragePersist && (
										<div className={cx(styles.infoBanner, 'info')}>
											<i className={cx('ti ti-info-circle', styles.infoIcon)} />
											<div>
												<div>{i18n.ts._settings.settingsPersistence_description1}</div>
												<div>{i18n.ts._settings.settingsPersistence_description2}</div>
												<div>
													<button type="button" className="_textButton" onClick={async () => {
														const granted = await window.navigator.storage.persist().catch(() => false);
														setStoragePersisted(granted);
													}}>{i18n.ts.enable}</button>
													{' | '}
													<button type="button" className="_textButton" onClick={() => {
														pakkiStorage.setItem('miux:pakki:hideStoragePersist' as never, 'true');
														setStoreVal('showStoragePersistenceSuggestion', false);
													}}>{i18n.ts.skip}</button>
												</div>
											</div>
										</div>
									)}

									{!autoBackup && showAutoBackup && (
										<div className={cx(styles.infoBanner, 'info')}>
											<i className={cx('ti ti-info-circle', styles.infoIcon)} />
											<div>
												<div>{i18n.ts._preferencesBackup.autoPreferencesBackupIsNotEnabledForThisDevice}</div>
												<div>
													<button type="button" className="_textButton" onClick={() => setStoreVal('enablePreferencesAutoCloudBackup', true)}>{i18n.ts.enable}</button>
													{' | '}
													<button type="button" className="_textButton" onClick={() => {
														pakkiStorage.setItem('miux:pakki:hideAutoBackup' as never, 'true');
														setStoreVal('showPreferencesAutoCloudBackupSuggestion', false);
													}}>{i18n.ts.skip}</button>
												</div>
											</div>
										</div>
									)}

									<div className={cx('rrevdjwu', narrow && 'grid')}>
										<div className={styles.searchWrap}>
											<i className={cx('ti ti-search', styles.searchIcon)} />
											<input
												type="search"
												className={styles.searchInput}
												value={searchQuery}
												placeholder={i18n.ts.search}
												onChange={(ev) => setSearchQuery(ev.target.value)}
											/>
										</div>

										{filteredFlat ? (
											<div className="group">
												<div className="items">
													{filteredFlat.map((it) => (
														it.to ? (
															<a
																key={it.id}
																href={it.to}
																className={cx('_button item', activeSection === it.id && 'active')}
																style={{ display: 'flex', alignItems: 'center', width: '100%', boxSizing: 'border-box', padding: '9px 16px 9px 8px', fontSize: '0.9em' }}
																onClick={(ev) => {
																	if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
																		ev.preventDefault();
																		navigateTo(it.to!, { mode: 'replace' });
																	}
																}}
															>
																<span className={cx('icon', styles.menuIcon)}><i className={cx(it.icon, 'ti-fw')} /></span>
																<span className={cx('text', styles.menuText)}>{it.text}</span>
															</a>
														) : (
															<button
																key={it.id}
																type="button"
																className={cx('_button item', activeSection === it.id && 'active')}
																style={{ display: 'flex', alignItems: 'center', width: '100%', padding: '9px 16px 9px 8px', fontSize: '0.9em' }}
																onClick={() => void it.action?.()}
															>
																<span className={cx('icon', styles.menuIcon)}><i className={cx(it.icon, 'ti-fw')} /></span>
																<span className={cx('text', styles.menuText)}>{it.text}</span>
															</button>
														)
													))}
												</div>
											</div>
										) : groups.map((items, idx) => (
											<div key={idx} className="group">
												<div className="items">
													{items.map((it) => (
														it.to ? (
															<a
																key={it.id}
																href={it.to}
																className={cx('_button item', activeSection === it.id && 'active', it.danger && 'danger')}
																style={{ display: 'flex', alignItems: 'center', width: '100%', boxSizing: 'border-box', padding: '9px 16px 9px 8px', fontSize: '0.9em', color: it.danger ? 'var(--MI_THEME-error)' : undefined }}
																onClick={(ev) => {
																	if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
																		ev.preventDefault();
																		navigateTo(it.to!, { mode: 'replace' });
																	}
																}}
															>
																<span className={cx('icon', styles.menuIcon)}><i className={cx(it.icon, 'ti-fw')} /></span>
																<span className={cx('text', styles.menuText)}>{it.text}</span>
															</a>
														) : (
															<button
																key={it.id}
																type="button"
																className={cx('_button item', activeSection === it.id && 'active', it.danger && 'danger')}
																style={{ display: 'flex', alignItems: 'center', width: '100%', padding: '9px 16px 9px 8px', fontSize: '0.9em', color: it.danger ? 'var(--MI_THEME-error)' : undefined }}
																onClick={() => void it.action?.()}
															>
																<span className={cx('icon', styles.menuIcon)}><i className={cx(it.icon, 'ti-fw')} /></span>
																<span className={cx('text', styles.menuText)}>{it.text}</span>
															</button>
														)
													))}
												</div>
											</div>
										))}
									</div>
								</div>
							</div>
						)}

						{!(narrow && !activeSection) && activeSection && (
							<div className="main" style={!narrow ? { flex: 1, minWidth: 0 } : undefined}>
								<header className={styles.header} data-pakki-settings-header="true">
									{narrow && (
										<button type="button" className={cx('_button', styles.backBtn)} onClick={() => navigateTo('/settings', { mode: 'replace' })}>
											<i className="ti ti-arrow-left" />
										</button>
									)}
									<h1 className={styles.title}>{sectionTitle}</h1>
								</header>
								<div style={{ containerType: 'inline-size' }}>
									<SettingsSectionBody section={activeSection} />
								</div>
							</div>
						)}
					</div>
				</div>
			</div>
		</PageWithHeader>
	);
});
