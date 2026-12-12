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
import { getPakkiCopy } from '../../../core/pakki-copy.js';
import { PAKKI_DARK_THEME, PAKKI_LIGHT_THEME } from '../../../core/pakki-palette.js';
import { copyPakkiClipboardText, pakkiI18n } from '../../../core/runtime.js';
import {
	useOptionalPakkiSettingsBridge,
	usePakkiPref,
	usePakkiStoreValue,
} from '../../../core/settings-context.js';
import { pakkiStorage } from '../../../core/storage.js';
import {
	pakkiAlert,
	pakkiInputText,
	pakkiSuccess,
	pakkiToast,
} from '../../../overlays/PakkiOverlayHost.js';
import {
	PakkiButton,
	PakkiCodeEditor,
	PakkiFormLink,
	PakkiFormSection,
	PakkiFormSlot,
	PakkiInfo,
	PakkiRange,
	PakkiSwitch,
} from '../../../ui/index.js';
import { PakkiSearchMarker } from '../shell/PakkiSearchMarker.js';
import { PakkiSettingsDisplayOptions, usePreferenceVisibility } from './PakkiSettingsPreferencesPage.js';
import styles from './pakki-settings-general.module.scss';
import type { PakkiContrastLevel, PakkiFontPreset } from '../../../core/types.js';
import type { Theme } from '@@/js/theme.js';

const BUILTIN_LIGHT_THEMES: readonly Theme[] = [
	PAKKI_LIGHT_THEME,
	{
		id: 'l-light',
		name: 'Misskey Light',
		author: 'syuilo',
		base: 'light',
		props: {
			accent: '#86b300',
			bg: '#f5f5f5',
			fg: '#5f5f5f',
			panel: '#ffffff',
			divider: 'rgba(0, 0, 0, 0.08)',
		},
	},
];

const BUILTIN_DARK_THEMES: readonly Theme[] = [
	PAKKI_DARK_THEME,
	{
		id: 'd-dark',
		name: 'Misskey Dark',
		author: 'syuilo',
		base: 'dark',
		props: {
			accent: '#98c900',
			bg: '#1c1d1f',
			fg: '#dadada',
			panel: '#242629',
			divider: 'rgba(255, 255, 255, 0.08)',
		},
	},
	{
		id: 'd-midnight',
		name: 'Midnight',
		author: 'syuilo',
		base: 'dark',
		props: {
			accent: '#42a5f5',
			bg: '#0d1117',
			fg: '#e6edf3',
			panel: '#161b22',
			divider: 'rgba(255, 255, 255, 0.1)',
		},
	},
];

function isValidThemeRecord(candidate: unknown): candidate is Theme {
	if (!candidate || typeof candidate !== 'object') return false;
	const obj = candidate as Record<string, unknown>;
	return (
		typeof obj.id === 'string'
		&& typeof obj.name === 'string'
		&& (obj.base === 'light' || obj.base === 'dark')
		&& Boolean(obj.props && typeof obj.props === 'object')
	);
}

function getThemeProp(theme: Theme, key: string, fallback: string): string {
	const value = theme.props[key];
	return typeof value === 'string' && value.trim().length > 0 ? value : fallback;
}

function dedupeThemes(list: readonly Theme[]): Theme[] {
	const seen = new Set<string>();
	const result: Theme[] = [];
	for (const item of list) {
		if (!seen.has(item.id)) {
			seen.add(item.id);
			result.push(item);
		}
	}
	return result;
}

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
	const bridge = useOptionalPakkiSettingsBridge();
	const [storeSyncDeviceDarkMode, setStoreSyncDeviceDarkMode] = usePakkiStoreValue<
		boolean | undefined
	>('syncDeviceDarkMode', undefined);
	const [prefSyncDeviceDarkMode, setPrefSyncDeviceDarkMode] = usePakkiPref<boolean>(
		'syncDeviceDarkMode',
		true,
	);
	const [darkMode, setDarkMode] = usePakkiStoreValue<boolean>('darkMode', false);
	const [lightTheme, setLightTheme] = usePakkiPref<Theme | null>('lightTheme', null);
	const [darkTheme, setDarkTheme] = usePakkiPref<Theme | null>('darkTheme', null);
	const [savedThemes, setSavedThemes] = usePakkiPref<Theme[]>('themes', []);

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

	const customList = useMemo(
		() => (Array.isArray(savedThemes) ? savedThemes.filter(isValidThemeRecord) : []),
		[savedThemes],
	);

	const lightThemes = useMemo(
		() =>
			dedupeThemes([
				...customList.filter((t) => t.base === 'light'),
				...BUILTIN_LIGHT_THEMES,
				...(lightTheme && isValidThemeRecord(lightTheme) && lightTheme.base === 'light'
					? [lightTheme]
					: []),
			]),
		[customList, lightTheme],
	);

	const darkThemes = useMemo(
		() =>
			dedupeThemes([
				...customList.filter((t) => t.base === 'dark'),
				...BUILTIN_DARK_THEMES,
				...(darkTheme && isValidThemeRecord(darkTheme) && darkTheme.base === 'dark'
					? [darkTheme]
					: []),
			]),
		[customList, darkTheme],
	);

	const activeTheme =
		viewMode === 'light'
			? (lightTheme ?? lightThemes[0] ?? PAKKI_LIGHT_THEME)
			: (darkTheme ?? darkThemes[0] ?? PAKKI_DARK_THEME);

	const availableThemes = viewMode === 'light' ? lightThemes : darkThemes;

	const selectTheme = useCallback(
		(theme: Theme) => {
			if (viewMode === 'light' || theme.base === 'light') {
				setLightTheme(theme);
			} else {
				setDarkTheme(theme);
			}
			pakkiToast(theme.name);
		},
		[setDarkTheme, setLightTheme, viewMode],
	);

	const handleImportTheme = useCallback(async () => {
		const res = await pakkiInputText({
			title: pakkiI18n.ts._theme.install,
			text: pakkiI18n.ts._theme.code,
			default: '',
		});
		if (res.canceled || !res.result?.trim()) return;
		try {
			const parsed = JSON.parse(res.result) as Record<string, unknown>;
			const base = parsed.base === 'dark' ? 'dark' : parsed.base === 'light' ? 'light' : null;
			if (
				!base
				|| typeof parsed.name !== 'string'
				|| !parsed.props
				|| typeof parsed.props !== 'object'
			) {
				await pakkiAlert({
					type: 'error',
					text: pakkiI18n.ts._theme.invalid,
				});
				return;
			}
			const imported: Theme = {
				id:
					typeof parsed.id === 'string' && parsed.id.trim().length > 0
						? parsed.id.trim()
						: `custom-${Date.now()}`,
				name: parsed.name.trim(),
				author: typeof parsed.author === 'string' ? parsed.author : 'custom',
				base,
				props: parsed.props as Record<string, string>,
			};
			const nextCustom = [...customList.filter((item) => item.id !== imported.id), imported];
			setSavedThemes(nextCustom);
			if (base === 'light') {
				setLightTheme(imported);
				setViewMode('light');
			} else {
				setDarkTheme(imported);
				setViewMode('dark');
			}
			pakkiSuccess();
		} catch {
			await pakkiAlert({
				type: 'error',
				text: pakkiI18n.ts._theme.invalid,
			});
		}
	}, [customList, setDarkTheme, setLightTheme, setSavedThemes]);

	const handleExportTheme = useCallback(() => {
		copyPakkiClipboardText(JSON.stringify(activeTheme, null, 2));
		pakkiToast(pakkiI18n.ts.copiedToClipboard);
	}, [activeTheme]);

	const previewBg = getThemeProp(
		activeTheme,
		'bg',
		viewMode === 'dark' ? '#1c1d1f' : '#f5f5f5',
	);
	const previewPanel = getThemeProp(
		activeTheme,
		'panel',
		viewMode === 'dark' ? '#242629' : '#ffffff',
	);
	const previewAccent = getThemeProp(activeTheme, 'accent', '#86b300');
	const previewFg = getThemeProp(activeTheme, 'fg', viewMode === 'dark' ? '#dadada' : '#5f5f5f');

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
							background: previewBg,
							color: previewFg,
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
									background: previewAccent,
									color: getThemeProp(activeTheme, 'fgOnAccent', '#ffffff'),
								},
							},
							viewMode === 'light' ? pakkiI18n.ts.light : pakkiI18n.ts.dark,
						),
					),
					h(
						'div',
						{
							style: {
								background: previewPanel,
								padding: '10px 12px',
								borderRadius: 'var(--pakki-radius-xs)',
								cornerShape: 'var(--pakki-corner)',
							},
						},
						h('span', null, activeTheme.author ? `@${activeTheme.author}` : activeTheme.id),
					),
				),
				h(
					'div',
					{ className: styles.themeGrid },
					availableThemes.map((theme) => {
						const isSelected = activeTheme.id === theme.id;
						const swatches = [
							getThemeProp(theme, 'bg', previewBg),
							getThemeProp(theme, 'panel', previewPanel),
							getThemeProp(theme, 'accent', previewAccent),
							getThemeProp(theme, 'fg', previewFg),
						];
						return h(
							'button',
							{
								key: theme.id,
								type: 'button',
								className: cx(styles.themeCard, isSelected && styles.themeCardActive),
								'aria-pressed': isSelected,
								onClick: () => selectTheme(theme),
							},
							h(
								'div',
								{ className: styles.themeHeaderRow },
								h('span', { className: styles.themeName }, theme.name),
								isSelected
									? h('i', { className: 'ti ti-check', 'aria-hidden': 'true' })
									: null,
							),
							h('span', { className: styles.themeAuthor }, theme.author || theme.id),
							h(
								'div',
								{ className: styles.themeSwatches },
								swatches.map((color, idx) =>
									h('span', {
										key: idx,
										className: styles.themeSwatch,
										style: { backgroundColor: color },
									}),
								),
							),
						);
					}),
				),
				h(
					'div',
					{ className: styles.rowActions },
					h(
						PakkiButton,
						{
							onClick: () => {
								void handleImportTheme();
							},
						},
						h('i', { className: 'ti ti-upload', 'aria-hidden': 'true' }),
						' ',
						pakkiI18n.ts._theme.install,
					),
					h(
						PakkiButton,
						{
							onClick: handleExportTheme,
						},
						h('i', { className: 'ti ti-copy', 'aria-hidden': 'true' }),
						' ',
						pakkiI18n.ts._theme.copyThemeCode,
					),
					bridge
						? h(
							PakkiButton,
							{
								onClick: () => {
									bridge.suggestReload();
								},
							},
							h('i', { className: 'ti ti-refresh', 'aria-hidden': 'true' }),
							' ',
							pakkiI18n.ts.reload,
						)
						: null,
				),
			),
		),
	);
}

function ReadingOptions() {
	const visible = usePreferenceVisibility();
	const fontSizeLevel = useSyncExternalStore(subscribePakkiFontSize, getPakkiFontSize);
	const [rawFontPreset, setFontPreset] = usePakkiPref<PakkiFontPreset | undefined>('pakkiFont', 'serif');
	const [rawContrastLevel, setContrastLevel] = usePakkiPref<PakkiContrastLevel | undefined>(
		'pakkiContrast',
		'medium',
	);
	const fontPreset = rawFontPreset ?? 'serif';
	const contrastLevel = rawContrastLevel ?? 'medium';

	const serif = 'New York + Noto Serif CJK';
	const sans = 'Lexend + Noto Sans CJK';
	const fontOptions: readonly { value: PakkiFontPreset; label: string; families: string[] }[] = [
		{ value: 'rcmd', label: getPakkiCopy('pakkiFontRcmd'), families: [serif, sans] },
		{ value: 'serif', label: getPakkiCopy('pakkiFontSerif'), families: [serif] },
		{ value: 'sans', label: getPakkiCopy('pakkiFontSans'), families: [sans] },
		{ value: 'system', label: getPakkiCopy('pakkiFontSystem'), families: [getPakkiCopy('pakkiFontSystemStack')] },
	];

	const contrastOptions: readonly { value: PakkiContrastLevel; label: string }[] = [
		{ value: 'high', label: getPakkiCopy('pakkiContrastHigh') },
		{ value: 'medium', label: getPakkiCopy('pakkiContrastMedium') },
		{ value: 'low', label: getPakkiCopy('pakkiContrastLow') },
	];

	const fontLabel = getPakkiCopy('pakkiFontSetting');
	const contrastLabel = getPakkiCopy('pakkiContrastSetting');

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
								h('p', { className: styles.pariPreviewText }, getPakkiCopy('pakkiFontSample')),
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
										getPakkiCopy(index === 0 ? 'pakkiFontReading' : 'pakkiFontInterface'),
									),
									family,
								)),
							),
							h('i', { className: cx('ti ti-check', styles.pariFontCheck), 'aria-hidden': true }),
							);
						}),
					),
					visible('pakkiFont') && h('p', { className: styles.pariFontFallback }, getPakkiCopy('pakkiFontFallback')),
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
	const [prefCss, setPrefCss] = usePakkiPref<string>('customCss', '');
	const initialCss = useMemo(
		() => pakkiStorage.getItem('customCss') ?? (storeCss || prefCss || ''),
		[prefCss, storeCss],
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
