/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import JSON5 from 'json5';
import { url as instanceUrl } from '@@/js/config.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { pakkiAlert, pakkiInputText } from '../../overlays/PakkiOverlayHost.js';
import { registerPakkiJson5 } from '../../runtime/json5-bridge.js';
import { cx, h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiFolder } from '../../ui/PakkiFolder.js';
import { PakkiCodeEditor } from '../../ui/PakkiFormPrimitives.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiTextarea } from '../../ui/PakkiTextarea.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import { PakkiPreviewContent } from './PakkiPreviewContent.js';
import styles from './pakki-creative.module.scss';
import type { PakkiPageHeaderAction } from '../../ui/PakkiPageHeader.js';
import type { PakkiThemeJson } from '../../core/types.js';

registerPakkiJson5(JSON5);

type BgColorPreset = {
	color: string;
	kind: 'light' | 'dark';
	forPreview: string;
};

type FgColorPreset = {
	color: string;
	forLight: string;
	forDark: string;
	forPreview: string | null;
};

const BG_COLORS: readonly BgColorPreset[] = [
	{ color: '#f5f5f5', kind: 'light', forPreview: '#f5f5f5' },
	{ color: '#f0eee9', kind: 'light', forPreview: '#f3e2b9' },
	{ color: '#e9eff0', kind: 'light', forPreview: '#bfe3e8' },
	{ color: '#f0e9ee', kind: 'light', forPreview: '#f1d1e8' },
	{ color: '#dce2e0', kind: 'light', forPreview: '#a4dccc' },
	{ color: '#e2e0dc', kind: 'light', forPreview: '#d8c7a5' },
	{ color: '#d5dbe0', kind: 'light', forPreview: '#b0cae0' },
	{ color: '#dad5d5', kind: 'light', forPreview: '#d6afaf' },
	{ color: '#2b2b2b', kind: 'dark', forPreview: '#444444' },
	{ color: '#362e29', kind: 'dark', forPreview: '#735c4d' },
	{ color: '#303629', kind: 'dark', forPreview: '#506d2f' },
	{ color: '#293436', kind: 'dark', forPreview: '#258192' },
	{ color: '#2e2936', kind: 'dark', forPreview: '#504069' },
	{ color: '#252722', kind: 'dark', forPreview: '#3c462f' },
	{ color: '#212525', kind: 'dark', forPreview: '#303e3e' },
	{ color: '#191919', kind: 'dark', forPreview: '#272727' },
];

const ACCENT_COLORS = ['#e36749', '#f29924', '#98c934', '#34c9a9', '#34a1c9', '#606df7', '#8d34c9', '#e84d83'];

const FG_COLORS: readonly FgColorPreset[] = [
	{ color: 'none', forLight: '#5f5f5f', forDark: '#dadada', forPreview: null },
	{ color: 'red', forLight: '#7f6666', forDark: '#e4d1d1', forPreview: '#ca4343' },
	{ color: 'yellow', forLight: '#736955', forDark: '#e0d5c0', forPreview: '#d49923' },
	{ color: 'green', forLight: '#586d5b', forDark: '#d1e4d4', forPreview: '#4cbd5c' },
	{ color: 'cyan', forLight: '#5d7475', forDark: '#d1e3e4', forPreview: '#2abdc3' },
	{ color: 'blue', forLight: '#676880', forDark: '#d1d2e4', forPreview: '#7275d8' },
	{ color: 'pink', forLight: '#84667d', forDark: '#e4d1e0', forPreview: '#b12390' },
];

function createFallbackTheme(author: string): PakkiThemeJson {
	return {
		id: `theme-${Date.now().toString(36)}`,
		name: 'untitled',
		author,
		base: 'light',
		props: {
			bg: '#f5f5f5',
			fg: '#5f5f5f',
			accent: '#34a1c9',
		},
	};
}

export function PakkiThemeEditorPage() {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const themeBridge = bridge?.actions.theme;

	const authorHandle = useMemo(() => {
		let host = 'localhost';
		try {
			host = new URL(instanceUrl).host;
		} catch {
			host = 'localhost';
		}
		return snapshot?.user ? `@${snapshot.user.username}@${host}` : `@guest@${host}`;
	}, [snapshot?.user]);

	const [theme, setTheme] = useState<PakkiThemeJson>(() => (
		themeBridge ? themeBridge.createInitialTheme(authorHandle) : createFallbackTheme(authorHandle)
	));
	const [description, setDescription] = useState('');
	const [themeCode, setThemeCode] = useState(() => (
		themeBridge ? themeBridge.stringifyThemeCode(theme) : JSON.stringify(theme, null, '\t')
	));
	const [showPreview, setShowPreview] = useState(false);

	const applyThemePreview = useCallback((nextTheme: PakkiThemeJson) => {
		setTheme(nextTheme);
		setThemeCode(themeBridge ? themeBridge.stringifyThemeCode(nextTheme) : JSON.stringify(nextTheme, null, '\t'));
		themeBridge?.previewTheme(nextTheme);
	}, [themeBridge]);

	useEffect(() => () => {
		themeBridge?.clearPreview();
	}, [themeBridge]);

	const handleSelectBg = (preset: BgColorPreset) => {
		const baseProps = themeBridge ? themeBridge.getBaseThemeProps(preset.kind) : { ...theme.props };
		const prevFg = theme.props.fg ?? '';
		const matchedFg = FG_COLORS.find((item) => (
			themeBridge
				? (themeBridge.colorsEqual(prevFg, item.forLight) || themeBridge.colorsEqual(prevFg, item.forDark))
				: (prevFg === item.forLight || prevFg === item.forDark)
		));
		const nextProps: Record<string, string> = {
			...baseProps,
			...theme.props,
			bg: preset.color,
		};
		for (const key of Object.keys(baseProps)) {
			if (key !== 'accent' && key !== 'fg' && key !== 'bg') {
				nextProps[key] = baseProps[key];
			}
		}
		if (matchedFg) {
			nextProps.fg = preset.kind === 'light' ? matchedFg.forLight : matchedFg.forDark;
		}
		applyThemePreview({
			...theme,
			base: preset.kind,
			props: nextProps,
		});
	};

	const handleSelectAccent = (color: string) => {
		applyThemePreview({
			...theme,
			props: {
				...theme.props,
				accent: color,
			},
		});
	};

	const handleSelectFg = (preset: FgColorPreset) => {
		const nextFg = (theme.base ?? 'light') === 'light' ? preset.forLight : preset.forDark;
		applyThemePreview({
			...theme,
			props: {
				...theme.props,
				fg: nextFg,
			},
		});
	};

	const handleApplyThemeCode = () => {
		try {
			const parsed = themeBridge
				? themeBridge.parseThemeCodeLoose(themeCode)
				: JSON.parse(themeCode) as PakkiThemeJson;
			if (!parsed || typeof parsed !== 'object' || !parsed.props) {
				throw new Error('Invalid theme');
			}
			applyThemePreview(parsed);
		} catch {
			void pakkiAlert({
				type: 'error',
				text: pakkiI18n.ts._theme.invalid,
			});
		}
	};

	const handleSaveAs = useCallback(async () => {
		if (!themeBridge) return;
		const { canceled, result: name } = await pakkiInputText({
			title: pakkiI18n.ts.name,
			minLength: 1,
		});
		if (canceled || !name) return;
		const nextTheme: PakkiThemeJson = {
			...theme,
			id: `theme-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
			name,
			...(description.trim() !== '' ? { desc: description } : {}),
		};
		const code = themeBridge.stringifyThemeCode(nextTheme);
		setTheme(nextTheme);
		setThemeCode(code);
		const anchor = window.document.createElement('a');
		const url = URL.createObjectURL(new Blob([code], { type: 'application/json5' }));
		anchor.href = url;
		anchor.download = name + '.json5';
		anchor.click();
		window.setTimeout(() => URL.revokeObjectURL(url), 1000);
	}, [description, theme, themeBridge]);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.themeEditor,
		icon: 'ti ti-palette',
	}), []);
	usePakkiPageMetadata(metadata);

	const actions = useMemo<readonly PakkiPageHeaderAction[]>(() => [{
		asFullButton: true,
		icon: 'ti ti-eye',
		text: pakkiI18n.ts.preview,
		handler: () => setShowPreview((prev) => !prev),
	}, {
		asFullButton: true,
		icon: 'ti ti-download',
		text: pakkiI18n.ts.saveAs,
		handler: () => { void handleSaveAs(); },
	}], [handleSaveAs]);

	return h(PakkiPageWithHeader, { metadata, actions },
		h('div', { className: styles.spacer, 'data-pakki-page': 'theme-editor' },
			h('div', { className: styles.stack },
				h('div', { className: styles.panel },
					h('div', { className: styles.colorGroups },
						h('div', null,
							h('div', { className: styles.colorGroupLabel }, pakkiI18n.ts.backgroundColor),
							h('div', { className: styles.colorRow },
								BG_COLORS.filter((c) => c.kind === 'light').map((color) => h('button', {
									key: color.color,
									type: 'button',
									'aria-label': pakkiI18n.tsx._pakki.themeSwatchBackground({ color: color.color }),
									className: cx(
										styles.colorSwatch,
										theme.props.bg === color.color && styles.colorSwatchActive,
									),
									onClick: () => handleSelectBg(color),
								}, h('span', {
									className: styles.colorPreview,
									style: { background: color.forPreview },
								}))),
							),
							h('div', { className: styles.colorRow, style: { marginTop: '8px' } },
								BG_COLORS.filter((c) => c.kind === 'dark').map((color) => h('button', {
									key: color.color,
									type: 'button',
									'aria-label': pakkiI18n.tsx._pakki.themeSwatchBackground({ color: color.color }),
									className: cx(
										styles.colorSwatch,
										theme.props.bg === color.color && styles.colorSwatchActive,
									),
									onClick: () => handleSelectBg(color),
								}, h('span', {
									className: styles.colorPreview,
									style: { background: color.forPreview },
								}))),
							),
						),
						h('div', null,
							h('div', { className: styles.colorGroupLabel }, pakkiI18n.ts.accentColor),
							h('div', { className: styles.colorRow },
								ACCENT_COLORS.map((color) => h('button', {
									key: color,
									type: 'button',
									'aria-label': pakkiI18n.tsx._pakki.themeSwatchAccent({ color }),
									className: cx(
										styles.colorSwatch,
										styles.colorSwatchAccent,
										theme.props.accent === color && styles.colorSwatchActive,
									),
									onClick: () => handleSelectAccent(color),
								}, h('span', {
									className: styles.colorPreview,
									style: { background: color },
								}))),
							),
						),
						h('div', null,
							h('div', { className: styles.colorGroupLabel }, pakkiI18n.ts.textColor),
							h('div', { className: styles.colorRow },
								FG_COLORS.map((color) => {
									const isActive = theme.props.fg === color.forLight || theme.props.fg === color.forDark;
									return h('button', {
										key: color.color,
										type: 'button',
										'aria-label': pakkiI18n.tsx._pakki.themeSwatchText({ color: color.color }),
										className: cx(
											styles.colorSwatch,
											isActive && styles.colorSwatchActive,
										),
										onClick: () => handleSelectFg(color),
									}, h('span', {
										className: styles.colorPreview,
										style: color.forPreview ? { color: color.forPreview } : undefined,
									}, 'A'));
								}),
							),
						),
					),
				),
				showPreview && h(PakkiPreviewContent),
				h(PakkiFolder, { defaultOpen: false, label: pakkiI18n.ts.addDescription },
					h(PakkiTextarea, {
						value: description,
						onChange: setDescription,
						label: pakkiI18n.ts._theme.description,
					}),
				),
				h(PakkiFolder, { defaultOpen: false, label: pakkiI18n.ts.editCode },
					h('div', { className: styles.smallStack },
						h(PakkiCodeEditor, {
							value: themeCode,
							onChange: setThemeCode,
							label: pakkiI18n.ts._theme.code,
						}),
						h('div', { className: styles.buttonsRow },
							h(PakkiButton, {
								primary: true,
								onClick: handleApplyThemeCode,
							}, pakkiI18n.ts.apply),
						),
					),
				),
			),
		),
	);
}
