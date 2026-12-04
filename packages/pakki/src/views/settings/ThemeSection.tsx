/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useState } from 'react';
import JSON5 from 'json5';
import { i18n, tr } from '@/core/i18n.js';
import { showToast } from '@/core/overlay.js';
import { getPakkiCopy, pk } from '@/core/pakki-copy.js';
import { PAKKI_DARK_THEME, PAKKI_LIGHT_THEME } from '@/core/palette.js';
import { commitPref, setStoreVal, usePref, useStoreVal } from '@/core/preferences.js';
import { navigateTo } from '@/core/router.js';
import { isThemePreviewMode, setPakkiContrastLevel, setPreviewTheme, togglePakkiDarkMode } from '@/core/theme.js';
import type { PakkiContrastLevel, PakkiThemeData } from '@/core/types.js';
import { Button, CodeEditor, SectionCard, SegmentedControl, Switch } from '@/ui/index.js';
import { InfoBanner, copyTextWithToast, downloadTextFile, normalizeApiError } from '@/views/settings/helpers.js';
import styles from '@/views/settings/settings.module.scss';
import widgetStyles from '@/views/settings/settings-widgets.module.scss';

export function parseThemeJson5(raw: string): PakkiThemeData {
	const parsed = JSON5.parse(raw) as Partial<PakkiThemeData>;
	if (!parsed || typeof parsed !== 'object') {
		throw new Error(pk('无效的主题对象', 'Invalid theme object', '無効なテーマオブジェクトです'));
	}
	if (typeof parsed.id !== 'string' || !parsed.id.trim()) {
		throw new Error(pk('主题必须包含非空的字符串 id', 'Theme must define a non-empty string id', 'テーマには空でない文字列の id が必要です'));
	}
	if (typeof parsed.name !== 'string' || !parsed.name.trim()) {
		throw new Error(pk('主题必须包含非空的名称', 'Theme must define a non-empty name', 'テーマには空でない名前が必要です'));
	}
	if (!parsed.props || typeof parsed.props !== 'object') {
		throw new Error(pk('主题必须包含 props 字段', 'Theme must define props', 'テーマには props の定義が必要です'));
	}
	const base = parsed.base === 'light' || parsed.kind === 'light' ? 'light' : 'dark';
	return {
		id: parsed.id.trim(),
		name: parsed.name.trim(),
		author: typeof parsed.author === 'string' && parsed.author.trim() ? parsed.author.trim() : pk('自定义', 'Custom', 'カスタム'),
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
			showToast(pk(`正在预览“${theme.name}”`, `Previewing "${theme.name}"`, `「${theme.name}」をプレビュー中`), 'info');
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
		setPreviewTheme(null);
		setPreviewActive(false);
		showToast(pk(`已应用“${theme.name}”`, `Applied "${theme.name}"`, `「${theme.name}」を適用しました`), 'success');
	};

	const resetPreview = () => {
		setPreviewTheme(null);
		setPreviewActive(false);
		showToast(pk('已恢复 Pakki 默认主题', 'Reset to Pakki default theme', 'Pakki のデフォルトテーマに戻しました'), 'info');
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
			showToast(i18n.tsx._theme.installed({ name: theme.name }), 'success');
		} catch (err) {
			setParseError(normalizeApiError(err));
		}
	};

	const deleteCustomTheme = (id: string) => {
		commitPref('pakkiThemes', customThemes.filter((t) => t.id !== id));
		if (lightThemeId === id) commitPref('pakkiLightThemeId', null);
		if (darkThemeId === id) commitPref('pakkiDarkThemeId', null);
		showToast(pk('已移除主题', 'Theme removed', 'テーマを削除しました'), 'info');
	};

	return (
		<div className={styles.stack}>
			{previewActive && (
				<InfoBanner
					tone="warn"
					actions={(
						<Button size="sm" variant="tonal" onClick={resetPreview}>
							{pk('清除预览覆盖', 'Clear Preview Override', 'プレビューを解除')}
						</Button>
					)}
				>
					{pk('当前会话正在应用临时主题预览。', 'A custom theme override is currently active in this session.', '現在このセッションでは一時的なテーマプレビューが適用されています。')}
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
						label={pk('深色模式', 'Dark Mode', 'ダークモード')}
						checked={darkMode}
						onChange={() => togglePakkiDarkMode()}
					/>
					<div className={styles.stackSm}>
						<span className={styles.mutedText}>{getPakkiCopy('pakkiContrastSetting')}</span>
						<SegmentedControl<PakkiContrastLevel>
							full
							value={contrast}
							onChange={(next) => setPakkiContrastLevel(next)}
							items={[
								{ value: 'low', label: getPakkiCopy('pakkiContrastLow') },
								{ value: 'medium', label: getPakkiCopy('pakkiContrastMedium') },
								{ value: 'high', label: getPakkiCopy('pakkiContrastHigh') },
							]}
						/>
					</div>
				</div>
			</SectionCard>

			<SectionCard title={subParam === 'manage' ? i18n.ts._theme.manage : pk('已安装主题', 'Installed Themes', 'インストール済みのテーマ')} icon="sparkles">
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
									{theme.author} · {(theme.base ?? theme.kind ?? 'dark') === 'light' ? pk('浅色', 'Light', 'ライト') : pk('深色', 'Dark', 'ダーク')}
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
										title={i18n.ts._theme.copyThemeCode}
										onClick={() => copyTextWithToast(JSON5.stringify(theme, null, 2), i18n.ts.copiedToClipboard)}
									/>
									<Button
										size="sm"
										icon="download"
										iconOnly
										title={pk('导出 JSON5', 'Export JSON5', 'JSON5 をエクスポート')}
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
								{pk('预览代码', 'Preview Code', 'コードをプレビュー')}
							</Button>
						)}
					</div>
				</div>
			</SectionCard>
		</div>
	);
});
