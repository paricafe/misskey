/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { cx, Fragment, h } from '../../../shell/h.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../../core/host-context.js';
import { PakkiUiSwitcher } from '../../../shell/PakkiUiSwitcher.js';
import {
	applyPakkiFontSize,
	DEFAULT_PAKKI_FONT_SIZE,
	getPakkiFontSize,
	MAX_PAKKI_FONT_SIZE,
	MIN_PAKKI_FONT_SIZE,
	subscribePakkiFontSize,
} from '../../../core/font-size.js';
import { getPakkiTheme } from '../../../core/pakki-palette.js';
import { copyPakkiClipboardText, pakkiI18n } from '../../../core/runtime.js';
import {
	useOptionalPakkiSettingsBridge,
	usePakkiPref,
	usePakkiStoreValue,
} from '../../../core/settings-context.js';
import { pakkiStorage } from '../../../core/storage.js';
import { DEFAULT_PREFS } from '../../../runtime/pref-defaults.js';
import { pakkiToast } from '../../../overlays/PakkiOverlayHost.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiCodeEditor, PakkiFormLink, PakkiFormSection, PakkiFormSlot } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiInfo } from '../../../ui/PakkiInfo.js';
import { PakkiRange } from '../../../ui/PakkiRange.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { PakkiSearchMarker } from '../shell/PakkiSearchMarker.js';
import { PakkiSettingsDisplayOptions, usePreferenceVisibility } from './PakkiSettingsPreferencesPage.js';
import styles from './pakki-settings-general.module.scss';
import type { PakkiContrastLevel, PakkiFontPreset } from '../../../core/types.js';

export function PakkiSettingsAppearancePage() {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const visible = usePreferenceVisibility();

	return h('div', { className: styles.pageStack, 'data-pakki-page': 'appearance' },
		h(ThemeOptions),
		h(ReadingOptions),
		h(PakkiSettingsDisplayOptions),
		visible('customCss') && h(PakkiFormLink, {
			to: '/settings/custom-css',
			icon: h('i', { className: 'ti ti-code', 'aria-hidden': true }),
		}, pakkiI18n.ts.customCss),
		bridge && snapshot && h(PakkiSearchMarker, { markerId: 'switch-ui' },
			h(PakkiFormSection, { label: pakkiI18n.ts.switchUi },
				h(PakkiUiSwitcher, {
					currentMode: snapshot.uiMode,
					onSelect: bridge.actions.switchUi,
				}),
			),
		),
	);
}

function ThemeOptions() {
	const visible = usePreferenceVisibility();
	const [storeSyncDeviceDarkMode, setStoreSyncDeviceDarkMode] = usePakkiStoreValue<
		boolean | undefined
	>('syncDeviceDarkMode', undefined);
	const [prefSyncDeviceDarkMode, setPrefSyncDeviceDarkMode] = usePakkiPref<boolean>(
		'syncDeviceDarkMode',
		true,
	);
	const [darkMode, setDarkMode] = usePakkiStoreValue<boolean>('darkMode', false);
	const [contrast] = usePakkiPref<PakkiContrastLevel>('pakkiContrast', 'medium');

	const syncDeviceDarkMode =
		storeSyncDeviceDarkMode !== undefined
			? Boolean(storeSyncDeviceDarkMode)
			: Boolean(prefSyncDeviceDarkMode);

	const [viewMode, setViewMode] = useState<'light' | 'dark'>(() =>
		darkMode ? 'dark' : 'light',
	);

	const updateSyncDeviceDarkMode = useCallback(
		async (next: boolean) => {
			await setStoreSyncDeviceDarkMode(next);
			setPrefSyncDeviceDarkMode(next);
		},
		[setPrefSyncDeviceDarkMode, setStoreSyncDeviceDarkMode],
	);

	useEffect(() => {
		setViewMode(darkMode ? 'dark' : 'light');
	}, [darkMode]);

	const activeTheme = getPakkiTheme(viewMode === 'dark', contrast);
	const handleExportTheme = useCallback(() => {
		copyPakkiClipboardText(JSON.stringify(activeTheme, null, 2));
		pakkiToast(pakkiI18n.ts.copiedToClipboard);
	}, [activeTheme]);

	const { bg, panel, accent, fg, fgOnAccent } = activeTheme.props;

	return h(
		Fragment,
		null,
		h(
			PakkiSearchMarker,
			{ markerId: 'theme' },
			h(
				PakkiFormSection,
				{ label: pakkiI18n.ts.theme },
				h(
					'div',
					{ className: styles.sectionContent },
					visible('syncDeviceDarkMode') && h(
						PakkiSwitch,
						{
							checked: syncDeviceDarkMode,
							onChange: (next) => {
								void updateSyncDeviceDarkMode(next);
							},
						},
						pakkiI18n.ts.syncDeviceDarkMode,
					),
					!syncDeviceDarkMode && visible('darkMode')
						? h(
							PakkiSwitch,
							{
								checked: Boolean(darkMode),
								onChange: (next) => {
									void setDarkMode(next).then(() => {
										setViewMode(next ? 'dark' : 'light');
									});
								},
							},
							pakkiI18n.ts.dark,
						)
						: null,
					h(
						'div',
						{ className: styles.dayNightSwitch, role: 'tablist', 'aria-label': pakkiI18n.ts.theme },
						h(
							'button',
							{
								type: 'button',
								role: 'tab',
								'aria-selected': viewMode === 'light',
								className: cx(
									styles.dayNightTab,
									viewMode === 'light' && styles.dayNightTabActive,
								),
								onClick: () => setViewMode('light'),
							},
							h('i', { className: 'ti ti-sun', 'aria-hidden': 'true' }),
							pakkiI18n.ts.light,
						),
						h(
							'button',
							{
								type: 'button',
								role: 'tab',
								'aria-selected': viewMode === 'dark',
								className: cx(
									styles.dayNightTab,
									viewMode === 'dark' && styles.dayNightTabActive,
								),
								onClick: () => setViewMode('dark'),
							},
							h('i', { className: 'ti ti-moon', 'aria-hidden': 'true' }),
							pakkiI18n.ts.dark,
						),
					),
				),
			),
		),
		h(
			PakkiFormSection,
			{ label: viewMode === 'light' ? pakkiI18n.ts.themeForLightMode : pakkiI18n.ts.themeForDarkMode },
			h(
				'div',
				{ className: styles.sectionContent },
				h(
					'div',
					{
						className: styles.themePreviewCard,
						style: {
							background: bg,
							color: fg,
						},
					},
					h(
						'div',
						{ className: styles.themePreviewHeader },
						h('strong', null, activeTheme.name),
						h(
							'span',
							{
								className: styles.themePreviewBadge,
								style: {
									background: accent,
									color: fgOnAccent,
								},
							},
							viewMode === 'light' ? pakkiI18n.ts.light : pakkiI18n.ts.dark,
						),
					),
					h(
						'div',
						{
							style: {
								background: panel,
								padding: '10px 12px',
								borderRadius: 'var(--pakki-radius-xs)',
								cornerShape: 'var(--pakki-corner)',
							},
						},
						h('span', null, activeTheme.author),
					),
				),
				h(PakkiButton, { onClick: handleExportTheme },
					h('i', { className: 'ti ti-copy', 'aria-hidden': 'true' }),
					' ',
					pakkiI18n.ts._theme.copyThemeCode,
				),
			),
		),
	);
}

function ReadingOptions() {
	const visible = usePreferenceVisibility();
	const fontSizeLevel = useSyncExternalStore(subscribePakkiFontSize, getPakkiFontSize);
	const [rawFontPreset, setFontPreset] = usePakkiPref<PakkiFontPreset | undefined>('pakkiFont', undefined);
	const [rawContrastLevel, setContrastLevel] = usePakkiPref<PakkiContrastLevel | undefined>(
		'pakkiContrast',
		'medium',
	);
	const fontPreset = rawFontPreset ?? DEFAULT_PREFS.pakkiFont;
	const contrastLevel = rawContrastLevel ?? 'medium';

	const serif = 'New York + Noto Serif CJK';
	const sans = 'Lexend + Noto Sans CJK';
	const fontOptions: readonly { value: PakkiFontPreset; label: string; families: string[] }[] = [
		{ value: 'rcmd', label: pakkiI18n.ts._pakki.pakkiFontRcmd, families: [serif, sans] },
		{ value: 'serif', label: pakkiI18n.ts._pakki.pakkiFontSerif, families: [serif] },
		{ value: 'sans', label: pakkiI18n.ts._pakki.pakkiFontSans, families: [sans] },
		{ value: 'system', label: pakkiI18n.ts._pakki.pakkiFontSystem, families: [pakkiI18n.ts._pakki.pakkiFontSystemStack] },
	];

	const contrastOptions: readonly { value: PakkiContrastLevel; label: string }[] = [
		{ value: 'high', label: pakkiI18n.ts._pakki.pakkiContrastHigh },
		{ value: 'medium', label: pakkiI18n.ts._pakki.pakkiContrastMedium },
		{ value: 'low', label: pakkiI18n.ts._pakki.pakkiContrastLow },
	];

	const fontLabel = pakkiI18n.ts._pakki.pakkiFontSetting;
	const contrastLabel = pakkiI18n.ts._pakki.pakkiContrastSetting;

	return h(
		Fragment,
		null,
		(visible('fontSize') || visible('pakkiFont')) && h(
			PakkiSearchMarker,
			{ markerId: 'pari' },
			h(
				PakkiFormSection,
				{ label: h('span', { className: styles.readingHeading }, fontLabel, h('small', null, 'Pari Plus!')) },
				h(
					'div',
					{ className: styles.sectionContent },
					visible('fontSize') && h(
						PakkiFormSlot,
						{
							label: pakkiI18n.ts.fontSize,
							keepCaption: true,
							caption: h(
								'div',
								{
									className: styles.pariPreviewCard,
									'data-pakki-font-preview': fontPreset,
									style: { fontSize: `${14 + fontSizeLevel}px` },
								},
								h('div', { className: styles.pariPreviewByline },
									h('strong', { className: styles.pariPreviewTitle }, pakkiI18n.ts.preview),
									h('span', { className: styles.pariPreviewMeta }, '@pakki · 18:24'),
								),
								h('p', { className: styles.pariPreviewText }, pakkiI18n.ts._pakki.pakkiFontSample),
							),
						},
						h(
							'div',
							{ className: styles.pariRangeRow },
							h(
								'div',
								{ className: styles.pariRangeTrack },
								h(PakkiRange, {
									value: fontSizeLevel,
									min: MIN_PAKKI_FONT_SIZE,
									max: MAX_PAKKI_FONT_SIZE,
									step: 1,
									showTicks: true,
									onChange: applyPakkiFontSize,
								}),
							),
							h(
								'span',
								{ className: styles.pariRangeValue },
								`${14 + fontSizeLevel}px`,
							),
							h(
								PakkiButton,
								{
									onClick: () => applyPakkiFontSize(DEFAULT_PAKKI_FONT_SIZE),
								},
								pakkiI18n.ts.reset,
							),
						),
					),
					visible('pakkiFont') && h('div', { className: styles.pariFontGrid, role: 'group', 'aria-label': fontLabel },
						fontOptions.map(option => {
							const active = fontPreset === option.value;
							return h('button', {
								key: option.value,
								type: 'button',
								className: cx(styles.pariOptionCard, styles.pariFontOption, active && styles.pariOptionCardActive),
								'data-pakki-font-option': option.value,
								'aria-pressed': active,
								onClick: () => setFontPreset(option.value),
							},
							h('span', { className: styles.pariOptionTitle }, option.label),
							h('span', { className: styles.pariFontFamilies },
								option.families.map((family, index) => h('span', { key: family },
									option.value === 'rcmd' && h('span', { className: styles.pariFontRole },
										index === 0 ? pakkiI18n.ts._pakki.pakkiFontReading : pakkiI18n.ts._pakki.pakkiFontInterface,
									),
									family,
								)),
							),
							h('i', { className: cx('ti ti-check', styles.pariFontCheck), 'aria-hidden': true }),
							);
						}),
					),
					visible('pakkiFont') && h('p', { className: styles.pariFontFallback }, pakkiI18n.ts._pakki.pakkiFontFallback),
				),
			),
		),
		visible('pakkiContrast') && h(PakkiSearchMarker, { markerId: 'contrast' },
			h(PakkiFormSection, { label: contrastLabel },
				h('div', { className: styles.pariOptionGrid, role: 'group', 'aria-label': contrastLabel },
					contrastOptions.map(option => h('button', {
						key: option.value,
						type: 'button',
						className: cx(styles.pariOptionCard, contrastLevel === option.value && styles.pariOptionCardActive),
						'aria-pressed': contrastLevel === option.value,
						onClick: () => setContrastLevel(option.value),
					}, h('span', { className: styles.pariOptionTitle }, option.label))),
				),
			),
		),
	);
}

export function PakkiSettingsCustomCssPage() {
	const bridge = useOptionalPakkiSettingsBridge();
	const [storeCss, setStoreCss] = usePakkiStoreValue<string>('customCss', '');
	const [, setPrefCss] = usePakkiPref<string>('customCss', '');
	const initialCss = useMemo(
		() => pakkiStorage.getItem('customCss') ?? storeCss,
		[storeCss],
	);
	const [draft, setDraft] = useState<string>(initialCss);

	useEffect(() => {
		setDraft(initialCss);
	}, [initialCss]);

	const handleSave = useCallback(
		async (next: string) => {
			pakkiStorage.setItem('customCss', next);
			await setStoreCss(next);
			setPrefCss(next);
			if (bridge) {
				bridge.suggestReload();
			} else {
				pakkiToast(pakkiI18n.ts.saved);
			}
		},
		[bridge, setPrefCss, setStoreCss],
	);

	return h(
		'div',
		{ className: styles.pageStack, 'data-pakki-page': 'custom-css' },
		h(
			PakkiSearchMarker,
			{ keywords: ['customCss', 'css', 'style'] },
			h(
				PakkiFormSection,
				{ label: pakkiI18n.ts.customCss },
				h(
					'div',
					{ className: styles.sectionContent },
					h(PakkiInfo, { warn: true }, pakkiI18n.ts.customCssWarn),
					bridge?.isSafeMode
						? h(PakkiInfo, { warn: true }, pakkiI18n.ts.customCssIsDisabledBecauseSafeMode)
						: null,
					h(PakkiCodeEditor, {
						value: draft,
						lang: 'css',
						manualSave: true,
						label: pakkiI18n.ts.customCss,
						onChange: (next) => setDraft(next),
						onSave: (next) => {
							void handleSave(next);
						},
					}),
				),
			),
		),
	);
}
