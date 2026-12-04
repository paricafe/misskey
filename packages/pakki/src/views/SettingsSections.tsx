/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useState } from 'react';
import { lang as currentUiLang } from '@@/js/config.js';
import { pakkiApi } from '@/core/api.js';
import { i18n } from '@/core/i18n.js';
import { langmap } from '@/core/langmap.js';
import { openDrivePicker, showToast } from '@/core/overlay.js';
import { getPakkiCopy } from '@/core/pakki-copy.js';
import {
	commitPref,
	setStoreVal,
	usePref,
	useStoreVal,
} from '@/core/preferences.js';
import { getAccount, openInDefaultUi, patchAccount, switchUiMode } from '@/core/session.js';
import { pakkiStorage } from '@/core/storage.js';
import { setPakkiContrastLevel, setPakkiFontPreset, togglePakkiDarkMode } from '@/core/theme.js';
import type { PakkiContrastLevel, PakkiFontPreset } from '@/core/types.js';
import { Avatar } from '@/note/Primitives.js';
import { cx } from '@/shell/h.js';
import headerStyles from '@/views/page-header.module.scss';
import styles from '@/views/settings.module.scss';

const ProfileSection = memo(() => {
	const me = getAccount();
	const [name, setName] = useState(me?.name ?? '');
	const [description, setDescription] = useState(me?.description ?? '');
	const [location, setLocation] = useState(me?.location ?? '');
	const [birthday, setBirthday] = useState(me?.birthday ?? '');
	const [profileLang, setProfileLang] = useState(me?.lang ?? currentUiLang ?? '');
	const [isCat, setIsCat] = useState(Boolean(me?.isCat));
	const [isBot, setIsBot] = useState(Boolean(me?.isBot));
	const [saving, setSaving] = useState(false);

	const saveProfile = async (extra: Record<string, unknown> = {}) => {
		if (!me || saving) return;
		setSaving(true);
		try {
			const updated = await pakkiApi<Record<string, unknown>>('i/update', {
				name: name || null,
				description: description || null,
				location: location || null,
				birthday: birthday || null,
				lang: profileLang || null,
				isCat,
				isBot,
				...extra,
			});
			patchAccount(updated);
			showToast(i18n.ts.saved);
		} finally {
			setSaving(false);
		}
	};

	const pickMediaField = async (field: 'avatarId' | 'bannerId') => {
		const picked = await openDrivePicker(false);
		const fileId = picked[0]?.id;
		if (fileId) await saveProfile({ [field]: fileId });
	};

	return (
		<div className="_gaps_m">
			<div className={cx('_panel', styles.profileCard)}>
				<div
					className={styles.profileBanner}
					style={me?.bannerUrl ? { backgroundImage: `url(${me.bannerUrl})` } : undefined}
				>
					<div className={styles.profileBannerEdit}>
						<button type="button" className={cx('_button', headerStyles.pakkiBtn, headerStyles.pakkiBtnPrimary)} onClick={() => void pickMediaField('bannerId')}>
							{i18n.ts._profile.changeBanner}
						</button>
					</div>
				</div>
				<div className={styles.avatarBox}>
					{me && <Avatar user={me} className={styles.avatar} />}
					<div className={styles.avatarBtnRow}>
						<button type="button" className={cx('_button', headerStyles.pakkiBtn, headerStyles.pakkiBtnPrimary)} onClick={() => void pickMediaField('avatarId')}>
							{i18n.ts._profile.changeAvatar}
						</button>
					</div>
				</div>
			</div>

			<div className={styles.fieldBlock}>
				<label className={styles.fieldLabel}>{i18n.ts._profile.name}</label>
				<input className={styles.inputCore} maxLength={30} value={name} onChange={(ev) => setName(ev.target.value)} onBlur={() => void saveProfile()} />
			</div>

			<div className={styles.fieldBlock}>
				<label className={styles.fieldLabel}>{i18n.ts._profile.description}</label>
				<textarea className={styles.textarea} maxLength={500} value={description} onChange={(ev) => setDescription(ev.target.value)} onBlur={() => void saveProfile()} />
				<button type="button" className={cx('_textButton', styles.previewBtn)}>{i18n.ts.preview}</button>
			</div>

			<div className={styles.fieldBlock}>
				<label className={styles.fieldLabel}>{i18n.ts.location}</label>
				<div className={styles.inputWithPrefix}>
					<i className="ti ti-map-pin" />
					<input className={styles.inputCore} value={location} onChange={(ev) => setLocation(ev.target.value)} onBlur={() => void saveProfile()} />
				</div>
			</div>

			<div className={styles.fieldBlock}>
				<label className={styles.fieldLabel}>{i18n.ts.birthday}</label>
				<div className={styles.inputWithPrefix}>
					<i className="ti ti-cake" />
					<input className={styles.inputCore} type="date" value={birthday} onChange={(ev) => setBirthday(ev.target.value)} onBlur={() => void saveProfile()} />
				</div>
			</div>

			<div className={styles.fieldBlock}>
				<label className={styles.fieldLabel}>{i18n.ts.language}</label>
				<select className={styles.inputCore} value={profileLang} onChange={(ev) => { setProfileLang(ev.target.value); void saveProfile({ lang: ev.target.value || null }); }}>
					<option value="">-</option>
					{Object.entries(langmap).map(([code, def]) => (
						<option key={code} value={code}>{def.nativeName}</option>
					))}
				</select>
			</div>

			<div className={styles.sectionCard}>
				<div className={styles.sectionTitle}>{i18n.ts.advancedSettings}</div>
				<label className={styles.switchRow}>
					<span>{i18n.ts.flagAsCat}</span>
					<input type="checkbox" checked={isCat} onChange={(ev) => { setIsCat(ev.target.checked); void saveProfile({ isCat: ev.target.checked }); }} />
				</label>
				<label className={styles.switchRow}>
					<span>{i18n.ts.flagAsBot}</span>
					<input type="checkbox" checked={isBot} onChange={(ev) => { setIsBot(ev.target.checked); void saveProfile({ isBot: ev.target.checked }); }} />
				</label>
				<div>
					<button type="button" className={cx('_button', headerStyles.pakkiBtn, headerStyles.pakkiBtnPrimary)} onClick={() => void saveProfile()}>
						<i className="ti ti-check" /> {i18n.ts.save}
					</button>
				</div>
			</div>
		</div>
	);
});

export const SettingsSectionBody = memo(({ section }: { section: string }) => {
	const darkMode = useStoreVal('darkMode');
	const syncDeviceDarkMode = usePref('syncDeviceDarkMode');
	const contrast = usePref('pakkiContrast');
	const pakkiFont = usePref('pakkiFont');
	const animation = usePref('animation');
	const enableTranslateButton = usePref('enableTranslateButton');
	const alwaysCollapseRenotes = usePref('alwaysCollapseRenotes');
	const disableReactionsViewer = usePref('disableReactionsViewer');
	const useGroupedNotifications = usePref('useGroupedNotifications');
	const confirmOnReact = usePref('confirmOnReact');

	if (section === 'profile') return <ProfileSection />;

	if (section === 'theme') {
		return (
			<div className="_gaps_m">
				<div className={styles.sectionCard}>
					<div className={styles.sectionTitle}>{darkMode ? i18n.ts.dark : i18n.ts.light}</div>
					<div className={styles.switchRow}>
						<span>{i18n.ts.theme}</span>
						<button type="button" className={cx('_button', headerStyles.pakkiBtn, headerStyles.pakkiBtnPrimary)} onClick={() => togglePakkiDarkMode()}>
							{darkMode ? i18n.ts.dark : i18n.ts.light}
						</button>
					</div>
					<label className={styles.switchRow}>
						<span>{i18n.ts.syncDeviceDarkMode}</span>
						<input type="checkbox" checked={syncDeviceDarkMode} onChange={(ev) => commitPref('syncDeviceDarkMode', ev.target.checked)} />
					</label>
					<div className={styles.switchRow}>
						<span>{getPakkiCopy('pakkiContrastSetting')}</span>
						<div className={styles.contrastGroup}>
							{(['low', 'medium', 'high'] as PakkiContrastLevel[]).map((lvl) => (
								<button
									key={lvl}
									type="button"
									className={cx('_button', headerStyles.pakkiBtn, contrast === lvl && headerStyles.pakkiBtnPrimary)}
									onClick={() => setPakkiContrastLevel(lvl)}
								>
									{lvl === 'low' ? getPakkiCopy('pakkiContrastLow') : lvl === 'medium' ? getPakkiCopy('pakkiContrastMedium') : getPakkiCopy('pakkiContrastHigh')}
								</button>
							))}
						</div>
					</div>
				</div>
			</div>
		);
	}

	if (section === 'pari') {
		return (
			<div className="_gaps_m">
				<div className={styles.sectionCard}>
					<div className={styles.sectionTitle}>{getPakkiCopy('pakkiFontSetting')}</div>
					<div className={styles.contrastGroup}>
						{(['serif', 'sans', 'system'] as PakkiFontPreset[]).map((f) => (
							<button
								key={f}
								type="button"
								className={cx('_button', headerStyles.pakkiBtn, pakkiFont === f && headerStyles.pakkiBtnPrimary)}
								onClick={() => setPakkiFontPreset(f)}
							>
								{f === 'serif' ? getPakkiCopy('pakkiFontSerif') : f === 'sans' ? getPakkiCopy('pakkiFontSans') : getPakkiCopy('pakkiFontSystem')}
							</button>
						))}
					</div>
				</div>
				<div className={styles.sectionCard}>
					<div className={styles.sectionTitle}>{i18n.ts.pariPlusNoteSettings}</div>
					<label className={styles.switchRow}>
						<span>{i18n.ts.enableTranslateButton}</span>
						<input type="checkbox" checked={enableTranslateButton} onChange={(ev) => commitPref('enableTranslateButton', ev.target.checked)} />
					</label>
					<label className={styles.switchRow}>
						<span>{i18n.ts.alwaysCollapseRenotes}</span>
						<input type="checkbox" checked={alwaysCollapseRenotes} onChange={(ev) => commitPref('alwaysCollapseRenotes', ev.target.checked)} />
					</label>
					<label className={styles.switchRow}>
						<span>{i18n.ts.disableReactionsViewer}</span>
						<input type="checkbox" checked={disableReactionsViewer} onChange={(ev) => commitPref('disableReactionsViewer', ev.target.checked)} />
					</label>
				</div>
			</div>
		);
	}

	if (section === 'preferences' || section === 'notifications' || section === 'privacy' || section === 'other') {
		return (
			<div className="_gaps_m">
				<div className={styles.sectionCard}>
					<label className={styles.switchRow}>
						<span>{i18n.ts.uiLanguage}</span>
						<select
							className={styles.inputCore}
							style={{ width: 'auto' }}
							value={pakkiStorage.getItem('lang') ?? currentUiLang ?? 'zh-CN'}
							onChange={(ev) => { pakkiStorage.setItem('lang', ev.target.value); window.location.reload(); }}
						>
							{_LANGS_.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
						</select>
					</label>
					<label className={styles.switchRow}>
						<span>Animation</span>
						<input type="checkbox" checked={animation} onChange={(ev) => commitPref('animation', ev.target.checked)} />
					</label>
					<label className={styles.switchRow}>
						<span>{i18n.ts.notifications}</span>
						<input type="checkbox" checked={useGroupedNotifications} onChange={(ev) => commitPref('useGroupedNotifications', ev.target.checked)} />
					</label>
					<label className={styles.switchRow}>
						<span>{i18n.ts.confirmOnReact}</span>
						<input type="checkbox" checked={confirmOnReact} onChange={(ev) => commitPref('confirmOnReact', ev.target.checked)} />
					</label>
					<div className={styles.switchRow}>
						<span>{i18n.ts.switchUi}</span>
						<button type="button" className={cx('_button', headerStyles.pakkiBtn)} onClick={() => switchUiMode('default')}>
							{i18n.ts.default}
						</button>
					</div>
				</div>
			</div>
		);
	}

	return (
		<div className={styles.sectionCard}>
			<div className={styles.sectionTitle}>{section}</div>
			<div>
				<button type="button" className={cx('_button', headerStyles.pakkiBtn, headerStyles.pakkiBtnPrimary)} onClick={() => openInDefaultUi(`/settings/${section}`)}>
					{i18n.ts.openInNewTab}
				</button>
			</div>
		</div>
	);
});
