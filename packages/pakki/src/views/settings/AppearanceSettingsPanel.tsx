/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { usePakkiCopy, usePakkiPreferences, usePakkiSession } from '../../core/context.js';
import styles from './settings.module.scss';
import type { PakkiEmojiStyle } from '../../core/emojis.js';
import type { PakkiContrastLevel, PakkiFontPreset } from '../../core/palette.js';
import type { PakkiCopyKey } from '../../core/copy.js';
import type { PakkiPreferencesSnapshot } from '../../core/preferences.js';

type BooleanPrefKey = {
	[K in keyof PakkiPreferencesSnapshot]: PakkiPreferencesSnapshot[K] extends boolean ? K : never;
}[keyof PakkiPreferencesSnapshot];

const EXTRA_TOGGLES: ReadonlyArray<{ key: BooleanPrefKey; labelKey: PakkiCopyKey }> = [
	{ key: 'wideOverride', labelKey: 'settingsWideOverride' },
	{ key: 'collapseLongNotes', labelKey: 'settingsCollapseLongNotes' },
	{ key: 'alwaysCollapseRenotes', labelKey: 'settingsAlwaysCollapseRenotes' },
	{ key: 'showNsfw', labelKey: 'settingsShowNsfw' },
	{ key: 'advancedMfm', labelKey: 'settingsAdvancedMfm' },
	{ key: 'animatedMfm', labelKey: 'settingsAnimatedMfm' },
	{ key: 'disableAnimatedImages', labelKey: 'settingsDisableAnimatedImages' },
	{ key: 'disableReactionsViewer', labelKey: 'settingsDisableReactionsViewer' },
	{ key: 'enableTranslateButton', labelKey: 'settingsEnableTranslateButton' },
	{ key: 'sendOnEnter', labelKey: 'settingsSendOnEnter' },
];

export function AppearanceSettingsPanel() {
	const { store: prefs, state } = usePakkiPreferences();
	const { store: session, state: sessionState } = usePakkiSession();
	const { t } = usePakkiCopy();

	const syncRegistryIfSignedIn = (patch: Partial<PakkiPreferencesSnapshot>) => {
		if (!sessionState.account) return;
		const nextSnapshot = { ...state, ...patch };
		void session.getClient().request('i/registry/set', {
			scope: ['client', 'pakki'],
			key: 'preferences',
			value: nextSnapshot,
		}).catch(() => {});
	};

	const applyPatch = (patch: Partial<PakkiPreferencesSnapshot>) => {
		prefs.updatePreferences(patch);
		syncRegistryIfSignedIn(patch);
	};

	const contrasts: ReadonlyArray<{ value: PakkiContrastLevel; labelKey: PakkiCopyKey }> = [
		{ value: 'low', labelKey: 'settingsContrastLow' },
		{ value: 'medium', labelKey: 'settingsContrastMedium' },
		{ value: 'high', labelKey: 'settingsContrastHigh' },
	];

	const fonts: ReadonlyArray<{ value: PakkiFontPreset; labelKey: PakkiCopyKey }> = [
		{ value: 'serif', labelKey: 'settingsFontSerif' },
		{ value: 'sans', labelKey: 'settingsFontSans' },
		{ value: 'system', labelKey: 'settingsFontSystem' },
	];

	const emojiStyles: ReadonlyArray<{ value: PakkiEmojiStyle; label: string }> = [
		{ value: 'twemoji', label: 'Twemoji' },
		{ value: 'fluent', label: 'Fluent' },
		{ value: 'native', label: 'Native' },
	];

	return (
		<div className={styles.panelBody} data-pakki-settings-panel="appearance">
			<div className={styles.groupCard}>
				<label className={styles.settingRow}>
					<span className={styles.settingTitle}>{t('settingsDarkMode')}</span>
					<input
						type="checkbox"
						checked={state.darkMode}
						data-pakki-pref-dark="true"
						onChange={(ev) => applyPatch({ darkMode: ev.target.checked })}
					/>
				</label>

				<div className={styles.settingRow}>
					<span className={styles.settingTitle}>{t('settingsContrastLabel')}</span>
					<div className={styles.pillGroup}>
						{contrasts.map((item) => (
							<button
								key={item.value}
								type="button"
								data-pakki-pref-contrast={item.value}
								className={`${styles.pillOption} ${state.contrast === item.value ? styles.pillOptionActive : ''}`}
								onClick={() => applyPatch({ contrast: item.value })}
							>
								{t(item.labelKey)}
							</button>
						))}
					</div>
				</div>

				<div className={styles.settingRow}>
					<span className={styles.settingTitle}>{t('settingsFontLabel')}</span>
					<div className={styles.pillGroup}>
						{fonts.map((item) => (
							<button
								key={item.value}
								type="button"
								data-pakki-pref-font={item.value}
								className={`${styles.pillOption} ${state.font === item.value ? styles.pillOptionActive : ''}`}
								onClick={() => applyPatch({ font: item.value })}
							>
								{t(item.labelKey)}
							</button>
						))}
					</div>
				</div>

				<div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
					<div className={styles.settingRow}>
						<span className={styles.settingTitle}>{t('settingsFontSizeLabel')}</span>
						<strong>{state.fontSize}</strong>
					</div>
					<input
						type="range"
						min={0}
						max={10}
						step={1}
						value={state.fontSize}
						data-pakki-pref-fontsize="true"
						onChange={(ev) => applyPatch({ fontSize: Number(ev.target.value) })}
					/>
					<div className={styles.previewCard} style={{ fontSize: `${14 + state.fontSize * 0.5}px` }}>
						{t('settingsFontPreview')}
					</div>
				</div>

				<div className={styles.settingRow}>
					<span className={styles.settingTitle}>{t('settingsEmojiStyleLabel')}</span>
					<div className={styles.pillGroup}>
						{emojiStyles.map((item) => (
							<button
								key={item.value}
								type="button"
								className={`${styles.pillOption} ${state.emojiStyle === item.value ? styles.pillOptionActive : ''}`}
								onClick={() => applyPatch({ emojiStyle: item.value })}
							>
								{item.label}
							</button>
						))}
					</div>
				</div>

				<label className={styles.settingRow}>
					<span className={styles.settingTitle}>{t('settingsAnimationLabel')}</span>
					<input
						type="checkbox"
						checked={state.animation}
						onChange={(ev) => applyPatch({ animation: ev.target.checked })}
					/>
				</label>

				<label className={styles.settingRow}>
					<span className={styles.settingTitle}>{t('settingsRealtimeMode')}</span>
					<input
						type="checkbox"
						checked={state.realtimeMode === 'realtime'}
						onChange={(ev) => applyPatch({ realtimeMode: ev.target.checked ? 'realtime' : 'manual' })}
					/>
				</label>
			</div>

			<div className={styles.groupCard}>
				{EXTRA_TOGGLES.map((item) => (
					<label key={item.key} className={styles.settingRow}>
						<span className={styles.settingTitle}>{t(item.labelKey)}</span>
						<input
							type="checkbox"
							checked={state[item.key]}
							data-pakki-pref-toggle={item.key}
							onChange={(ev) => applyPatch({ [item.key]: ev.target.checked } as Partial<PakkiPreferencesSnapshot>)}
						/>
					</label>
				))}
			</div>
		</div>
	);
}
