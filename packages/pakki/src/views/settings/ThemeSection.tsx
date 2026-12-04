/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useState } from 'react';
import JSON5 from 'json5';
import { i18n, tr } from '@/core/i18n.js';
import { showToast } from '@/core/overlay.js';
import { PAKKI_DARK_THEME, PAKKI_LIGHT_THEME } from '@/core/palette.js';
import { commitPref, setStoreVal, usePref, useStoreVal } from '@/core/preferences.js';
import { navigateTo } from '@/core/router.js';
import { isThemePreviewMode, setPakkiContrastLevel, setPreviewTheme, togglePakkiDarkMode } from '@/core/theme.js';
import type { PakkiContrastLevel, PakkiThemeData } from '@/core/types.js';
import { Button, CodeEditor, SectionCard, SegmentedControl, Switch } from '@/ui/index.js';
import { InfoBanner, copyTextWithToast, downloadTextFile, normalizeApiError } from '@/views/settings/helpers.js';
import styles from '@/views/settings/settings.module.scss';
import widgetStyles from '@/views/settings/settings-widgets.module.scss';

function parseThemeJson5(raw: string): PakkiThemeData {
	const parsed = JSON5.parse(raw) as Partial<PakkiThemeData>;
	if (!parsed || typeof parsed !== 'object') {
		throw new Error('Invalid theme object');
	}
	if (typeof parsed.id !== 'string' || !parsed.id.trim()) {
		throw new Error('Theme must define a non-empty string id');
	}
	if (typeof parsed.name !== 'string' || !parsed.name.trim()) {
		throw new Error('Theme must define a non-empty name');
	}
	if (!parsed.props || typeof parsed.props !== 'object') {
		throw new Error('Theme must define props');
	}
	const base = parsed.base === 'light' || parsed.kind === 'light' ? 'light' : 'dark';
	return {
		id: parsed.id.trim(),
		name: parsed.name.trim(),
		author: typeof parsed.author === 'string' && parsed.author.trim() ? parsed.author.trim() : 'Custom',
		desc: typeof parsed.desc === 'string' ? parsed.desc : undefined,
		base,
		kind: base,
		props: { ...(parsed.props as Record<string, string>) },
		codeHighlighter: parsed.codeHighlighter,
	};
}

export const ThemeSection = memo(({ subParam }: { subParam?: string }) => {
	const darkMode = useStoreVal('darkMode');
	const syncDevice = usePref('syncDeviceDarkMode');
	const contrast = usePref('pakkiContrast');
	const customThemes = usePref('pakkiThemes');
	const lightThemeId = usePref('pakkiLightThemeId');
	const darkThemeId = usePref('pakkiDarkThemeId');

	const [themeCode, setThemeCode] = useState('');
	const [previewActive, setPreviewActive] = useState(() => isThemePreviewMode());
	const [parseError, setParseError] = useState<string | null>(null);

	const builtInThemes = [PAKKI_LIGHT_THEME, PAKKI_DARK_THEME];
	const allThemes = [...builtInThemes, ...customThemes];

	const applyOrPreviewTheme = (theme: PakkiThemeData, mode: 'apply' | 'preview') => {
		const isLight = (theme.base ?? theme.kind) === 'light';
		if (mode === 'preview') {
			setPreviewTheme(theme);
			setPreviewActive(true);
			showToast(`Previewing "${theme.name}"`, 'info');
			return;
		}
		if (isLight) {
			commitPref('pakkiLightThemeId', theme.id === PAKKI_LIGHT_THEME.id ? null : theme.id);
			commitPref('syncDeviceDarkMode', false);
			setStoreVal('darkMode', false);
		} else {
			commitPref('pakkiDarkThemeId', theme.id === PAKKI_DARK_THEME.id ? null : theme.id);
			commitPref('syncDeviceDarkMode', false);
			setStoreVal('darkMode', true);
		}
		setPreviewTheme(theme.id === PAKKI_LIGHT_THEME.id || theme.id === PAKKI_DARK_THEME.id ? null : theme);
		setPreviewActive(!(theme.id === PAKKI_LIGHT_THEME.id || theme.id === PAKKI_DARK_THEME.id));
		showToast(`Applied "${theme.name}"`, 'success');
	};

	const resetPreview = () => {
		setPreviewTheme(null);
		setPreviewActive(false);
		showToast('Reset to Pakki default theme', 'info');
	};

	const installTheme = () => {
		try {
			const theme = parseThemeJson5(themeCode);
			setParseError(null);
			const next = [
				...customThemes.filter((t) => t.id !== theme.id),
				theme,
			];
			commitPref('pakkiThemes', next);
			setThemeCode('');
			showToast(`Installed "${theme.name}"`, 'success');
		} catch (err) {
			setParseError(normalizeApiError(err));
		}
	};

	const deleteCustomTheme = (id: string) => {
		commitPref('pakkiThemes', customThemes.filter((t) => t.id !== id));
		if (lightThemeId === id) commitPref('pakkiLightThemeId', null);
		if (darkThemeId === id) commitPref('pakkiDarkThemeId', null);
		showToast('Theme removed', 'info');
	};

	return (
		<div className={styles.stack}>
			{previewActive && (
				<InfoBanner
					tone="warn"
					actions={(
						<Button size="sm" variant="tonal" onClick={resetPreview}>
							Clear Preview Override
						</Button>
					)}
				>
					A custom theme override is currently active in this session.
				</InfoBanner>
			)}

			<SectionCard
				title={tr(i18n.ts.theme, 'Color Scheme & Contrast')}
				icon="palette"
				actions={(
					<Button size="sm" variant="tonal" icon="brush" onClick={() => navigateTo('/theme-editor')}>
						{tr(i18n.ts.themeEditor, 'Theme Editor')}
					</Button>
				)}
			>
				<div className={styles.stack}>
					<Switch
						label={tr(i18n.ts.syncDeviceDarkMode, 'Follow system light/dark appearance')}
						checked={syncDevice}
						onChange={(next) => commitPref('syncDeviceDarkMode', next)}
					/>
					<Switch
						label={tr(i18n.ts.darkMode, 'Dark Mode')}
						checked={darkMode}
						onChange={() => togglePakkiDarkMode()}
					/>
					<div className={styles.stackSm}>
						<span className={styles.mutedText}>Pakki Contrast</span>
						<SegmentedControl<PakkiContrastLevel>
							full
							value={contrast}
							onChange={(next) => setPakkiContrastLevel(next)}
							items={[
								{ value: 'low', label: 'Low' },
								{ value: 'medium', label: 'Medium' },
								{ value: 'high', label: 'High' },
							]}
						/>
					</div>
				</div>
			</SectionCard>

			<SectionCard title={subParam === 'manage' ? 'Manage Themes' : 'Installed Themes'} icon="sparkles">
				<div className={widgetStyles.themeGrid}>
					{allThemes.map((theme) => {
						const isBuiltIn = theme.id === PAKKI_LIGHT_THEME.id || theme.id === PAKKI_DARK_THEME.id;
						const active = (!darkMode && lightThemeId === theme.id)
							|| (darkMode && darkThemeId === theme.id)
							|| (isBuiltIn && ((theme.base === 'dark') === darkMode) && !lightThemeId && !darkThemeId && !previewActive);
						const swatches = [theme.props.bg, theme.props.panel, theme.props.accent, theme.props.fg].filter(Boolean);
						return (
							<div key={theme.id} className={`${widgetStyles.themeCard} ${active ? widgetStyles.themeCardActive : ''}`}>
								<div className={widgetStyles.themeSwatchBar}>
									{swatches.map((hex, i) => (
										<span key={i} className={widgetStyles.themeSwatchDot} style={{ background: hex }} />
									))}
								</div>
								<strong>{theme.name}</strong>
								<span className={styles.mutedText}>
									{theme.author} · {theme.base ?? theme.kind ?? 'dark'}
								</span>
								<div className={styles.row}>
									<Button size="sm" variant="primary" onClick={() => applyOrPreviewTheme(theme, 'apply')}>
										{tr(i18n.ts.apply, 'Apply')}
									</Button>
									<Button size="sm" onClick={() => applyOrPreviewTheme(theme, 'preview')}>
										{tr(i18n.ts.preview, 'Preview')}
									</Button>
									<Button
										size="sm"
										icon="copy"
										iconOnly
										title="Copy JSON5"
										onClick={() => copyTextWithToast(JSON5.stringify(theme, null, 2), 'Theme JSON5 copied')}
									/>
									<Button
										size="sm"
										icon="download"
										iconOnly
										title="Export JSON5"
										onClick={() => downloadTextFile(`${theme.id}.json5`, JSON5.stringify(theme, null, 2), 'text/plain')}
									/>
									{!isBuiltIn && (
										<Button size="sm" variant="danger" icon="trash" iconOnly onClick={() => deleteCustomTheme(theme.id)} />
									)}
								</div>
							</div>
						);
					})}
				</div>
			</SectionCard>

			<SectionCard title={tr(i18n.ts._theme.install, 'Install JSON5 Theme')} icon="download">
				<div className={styles.stack}>
					<CodeEditor
						language="json5"
						value={themeCode}
						onChange={setThemeCode}
						placeholder={`{\n  id: 'my-theme',\n  name: 'My Theme',\n  author: 'you',\n  base: 'dark',\n  props: { bg: '#161616', fg: '#ffffff', accent: '#86b300', panel: '#222222' }\n}`}
						statusText={parseError ?? undefined}
						statusValid={!parseError}
						minHeight={180}
					/>
					<div className={styles.row}>
						<Button variant="primary" icon="download" disabled={!themeCode.trim()} onClick={installTheme}>
							{tr(i18n.ts.install, 'Install Theme')}
						</Button>
						{themeCode.trim() && (
							<Button
								icon="eye"
								onClick={() => {
									try {
										const parsed = parseThemeJson5(themeCode);
										setParseError(null);
										applyOrPreviewTheme(parsed, 'preview');
									} catch (err) {
										setParseError(normalizeApiError(err));
									}
								}}
							>
								Preview Code
							</Button>
						)}
					</div>
				</div>
			</SectionCard>
		</div>
	);
});
