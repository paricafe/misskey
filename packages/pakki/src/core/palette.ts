/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import tinycolor from 'tinycolor2';
import type { PakkiCompiledTheme, PakkiContrastLevel, PakkiThemeData } from '@/core/types.js';

export const THEME_PROP_KEYS = [
	'accent',
	'accentedBg',
	'love',
	'focus',
	'bg',
	'fg',
	'fgHighlighted',
	'fgOnAccent',
	'fgOnWhite',
	'divider',
	'indicator',
	'panel',
	'panelHighlight',
	'panelHeaderBg',
	'panelHeaderFg',
	'panelBorder',
	'windowHeader',
	'popup',
	'shadow',
	'header',
	'navBg',
	'navFg',
	'navActive',
	'navIndicator',
	'pageHeaderBg',
	'pageHeaderFg',
	'link',
	'hashtag',
	'mention',
	'mentionMe',
	'renote',
	'modalBg',
	'scrollbarHandle',
	'scrollbarHandleHover',
	'dateLabelFg',
	'infoBg',
	'infoFg',
	'infoWarnBg',
	'infoWarnFg',
	'folderHeaderBg',
	'folderHeaderHoverBg',
	'buttonBg',
	'buttonHoverBg',
	'buttonGradateA',
	'buttonGradateB',
	'switchBg',
	'switchOffBg',
	'switchOffFg',
	'switchOnBg',
	'switchOnFg',
	'inputBorder',
	'inputBorderHover',
	'badge',
	'messageBg',
	'success',
	'error',
	'warn',
	'codeString',
	'codeNumber',
	'codeBoolean',
	'deckBg',
	'htmlThemeColor',
] as const;

export const PAKKI_LIGHT_THEME: PakkiThemeData = {
	id: 'pakki-light',
	name: 'Pakki Light',
	author: 'misskey-project',
	desc: 'Monochrome editorial light theme for Pakki UI',
	kind: 'light',
	base: 'light',
	props: {
		accent: '#111113',
		accentedBg: 'rgba(17, 17, 19, 0.06)',
		love: '#d63342',
		focus: 'rgba(17, 17, 19, 0.24)',
		bg: '#ffffff',
		fg: '#111113',
		fgHighlighted: '#000000',
		fgOnAccent: '#ffffff',
		fgOnWhite: '#111113',
		divider: 'rgba(17, 17, 19, 0.06)',
		indicator: '#111113',
		panel: '#f5f5f7',
		panelHighlight: '#ebebf0',
		panelHeaderBg: '#f5f5f7',
		panelHeaderFg: '#111113',
		panelBorder: '" none',
		windowHeader: 'rgba(255, 255, 255, 0.90)',
		popup: '#ffffff',
		shadow: 'rgba(17, 17, 19, 0.10)',
		header: 'rgba(255, 255, 255, 0.88)',
		navBg: '#ffffff',
		navFg: '#111113',
		navActive: '#111113',
		navIndicator: '#111113',
		pageHeaderBg: '#ffffff',
		pageHeaderFg: '#111113',
		link: '#111113',
		hashtag: '#4a4a55',
		mention: '#111113',
		mentionMe: '#111113',
		renote: '#3d3d46',
		modalBg: 'rgba(17, 17, 19, 0.42)',
		scrollbarHandle: 'rgba(17, 17, 19, 0.20)',
		scrollbarHandleHover: 'rgba(17, 17, 19, 0.36)',
		dateLabelFg: '#62626c',
		infoBg: '#f5f5f7',
		infoFg: '#52525c',
		infoWarnBg: '#f8f4ee',
		infoWarnFg: '#7a4d12',
		folderHeaderBg: '#f5f5f7',
		folderHeaderHoverBg: '#ebebf0',
		buttonBg: '#f2f2f5',
		buttonHoverBg: '#e6e6ec',
		buttonGradateA: '#111113',
		buttonGradateB: '#111113',
		switchBg: '#d4d4dc',
		switchOffBg: '#dcdce2',
		switchOffFg: '#ffffff',
		switchOnBg: '#111113',
		switchOnFg: '#ffffff',
		inputBorder: 'rgba(17, 17, 19, 0.00)',
		inputBorderHover: 'rgba(17, 17, 19, 0.22)',
		badge: '#111113',
		messageBg: '#f5f5f7',
		success: '#2e5a44',
		error: '#b3261e',
		warn: '#8c5a18',
		codeString: '#5c4a38',
		codeNumber: '#384f5c',
		codeBoolean: '#4b3d5c',
		deckBg: '#ffffff',
		htmlThemeColor: '#ffffff',
	},
	codeHighlighter: {
		base: 'catppuccin-latte',
	},
};

export const PAKKI_DARK_THEME: PakkiThemeData = {
	id: 'pakki-dark',
	name: 'Pakki Dark',
	author: 'misskey-project',
	desc: 'Monochrome editorial dark theme for Pakki UI',
	kind: 'dark',
	base: 'dark',
	props: {
		accent: '#f4f4f6',
		accentedBg: 'rgba(244, 244, 246, 0.10)',
		love: '#ef5b67',
		focus: 'rgba(244, 244, 246, 0.28)',
		bg: '#000000',
		fg: '#f4f4f6',
		fgHighlighted: '#ffffff',
		fgOnAccent: '#000000',
		fgOnWhite: '#111113',
		divider: 'rgba(245, 245, 247, 0.07)',
		indicator: '#f4f4f6',
		panel: '#141416',
		panelHighlight: '#1d1d21',
		panelHeaderBg: '#141416',
		panelHeaderFg: '#f4f4f6',
		panelBorder: '" none',
		windowHeader: 'rgba(0, 0, 0, 0.88)',
		popup: '#1c1c1f',
		shadow: 'rgba(255, 255, 255, 0.10)',
		header: 'rgba(0, 0, 0, 0.86)',
		navBg: '#000000',
		navFg: '#f4f4f6',
		navActive: '#f4f4f6',
		navIndicator: '#f4f4f6',
		pageHeaderBg: '#000000',
		pageHeaderFg: '#f4f4f6',
		link: '#f4f4f6',
		hashtag: '#b4b4be',
		mention: '#f4f4f6',
		mentionMe: '#f4f4f6',
		renote: '#c6c6d0',
		modalBg: 'rgba(24, 24, 28, 0.64)',
		scrollbarHandle: 'rgba(244, 244, 246, 0.22)',
		scrollbarHandleHover: 'rgba(244, 244, 246, 0.38)',
		dateLabelFg: '#8e8e98',
		infoBg: '#141416',
		infoFg: '#a1a1ac',
		infoWarnBg: '#1c1813',
		infoWarnFg: '#d4b27d',
		folderHeaderBg: '#141416',
		folderHeaderHoverBg: '#1d1d21',
		buttonBg: '#18181c',
		buttonHoverBg: '#24242a',
		buttonGradateA: '#f4f4f6',
		buttonGradateB: '#f4f4f6',
		switchBg: '#2e2e36',
		switchOffBg: '#27272e',
		switchOffFg: '#a1a1ac',
		switchOnBg: '#f4f4f6',
		switchOnFg: '#000000',
		inputBorder: 'rgba(245, 245, 247, 0.00)',
		inputBorderHover: 'rgba(245, 245, 247, 0.24)',
		badge: '#f4f4f6',
		messageBg: '#141416',
		success: '#7da68d',
		error: '#e06c65',
		warn: '#c9a26b',
		codeString: '#d0b89e',
		codeNumber: '#a8c0cf',
		codeBoolean: '#c2b3d1',
		deckBg: '#000000',
		htmlThemeColor: '#000000',
	},
	codeHighlighter: {
		base: 'one-dark-pro',
	},
};

const PAKKI_CONTRAST_OVERRIDES: Record<'light' | 'dark', Partial<Record<Exclude<PakkiContrastLevel, 'high'>, Record<string, string>>>> = {
	light: {
		medium: {
			accent: '#2b2b33',
			accentedBg: 'rgba(24, 24, 30, 0.055)',
			focus: 'rgba(24, 24, 30, 0.20)',
			bg: '#f8f8fa',
			fg: '#26262c',
			fgHighlighted: '#141418',
			fgOnAccent: '#f8f8fa',
			fgOnWhite: '#26262c',
			divider: 'rgba(24, 24, 30, 0.055)',
			indicator: '#2b2b33',
			panel: '#efeff3',
			panelHighlight: '#e4e4ea',
			panelHeaderBg: '#efeff3',
			panelHeaderFg: '#26262c',
			windowHeader: 'rgba(248, 248, 250, 0.90)',
			popup: '#fafafc',
			shadow: 'rgba(24, 24, 30, 0.08)',
			header: 'rgba(248, 248, 250, 0.88)',
			navBg: '#f8f8fa',
			navFg: '#26262c',
			navActive: '#2b2b33',
			navIndicator: '#2b2b33',
			pageHeaderBg: '#f8f8fa',
			pageHeaderFg: '#26262c',
			link: '#2b2b33',
			hashtag: '#595964',
			mention: '#2b2b33',
			mentionMe: '#2b2b33',
			renote: '#4e4e58',
			dateLabelFg: '#6d6d78',
			infoBg: '#efeff3',
			infoFg: '#5c5c68',
			folderHeaderBg: '#efeff3',
			folderHeaderHoverBg: '#e4e4ea',
			buttonBg: '#eaeaef',
			buttonHoverBg: '#dedee5',
			buttonGradateA: '#2b2b33',
			buttonGradateB: '#2b2b33',
			switchOnBg: '#2b2b33',
			switchOnFg: '#f8f8fa',
			badge: '#2b2b33',
			messageBg: '#efeff3',
			deckBg: '#f8f8fa',
			htmlThemeColor: '#f8f8fa',
		},
		low: {
			accent: '#454550',
			accentedBg: 'rgba(38, 38, 48, 0.05)',
			love: '#bd4b56',
			focus: 'rgba(38, 38, 48, 0.16)',
			bg: '#f0f0f4',
			fg: '#3b3b44',
			fgHighlighted: '#26262e',
			fgOnAccent: '#f2f2f6',
			fgOnWhite: '#3b3b44',
			divider: 'rgba(38, 38, 48, 0.05)',
			indicator: '#454550',
			panel: '#e5e5eb',
			panelHighlight: '#dadae2',
			panelHeaderBg: '#e5e5eb',
			panelHeaderFg: '#3b3b44',
			windowHeader: 'rgba(240, 240, 244, 0.90)',
			popup: '#f3f3f6',
			shadow: 'rgba(38, 38, 48, 0.07)',
			header: 'rgba(240, 240, 244, 0.88)',
			navBg: '#f0f0f4',
			navFg: '#3b3b44',
			navActive: '#454550',
			navIndicator: '#454550',
			pageHeaderBg: '#f0f0f4',
			pageHeaderFg: '#3b3b44',
			link: '#454550',
			hashtag: '#686874',
			mention: '#454550',
			mentionMe: '#454550',
			renote: '#5e5e6a',
			dateLabelFg: '#777784',
			infoBg: '#e5e5eb',
			infoFg: '#6c6c78',
			folderHeaderBg: '#e5e5eb',
			folderHeaderHoverBg: '#dadae2',
			buttonBg: '#e0e0e7',
			buttonHoverBg: '#d4d4dd',
			buttonGradateA: '#454550',
			buttonGradateB: '#454550',
			switchOnBg: '#454550',
			switchOnFg: '#f2f2f6',
			badge: '#454550',
			messageBg: '#e5e5eb',
			success: '#3e6652',
			error: '#9d3d37',
			warn: '#886330',
			deckBg: '#f0f0f4',
			htmlThemeColor: '#f0f0f4',
		},
	},
	dark: {
		medium: {
			accent: '#d4d4dc',
			accentedBg: 'rgba(220, 220, 230, 0.085)',
			focus: 'rgba(220, 220, 230, 0.24)',
			bg: '#0c0c0e',
			fg: '#dcdce2',
			fgHighlighted: '#ececf0',
			fgOnAccent: '#111114',
			divider: 'rgba(220, 220, 230, 0.06)',
			indicator: '#d4d4dc',
			panel: '#18181c',
			panelHighlight: '#222227',
			panelHeaderBg: '#18181c',
			panelHeaderFg: '#dcdce2',
			windowHeader: 'rgba(12, 12, 14, 0.88)',
			popup: '#1f1f24',
			header: 'rgba(12, 12, 14, 0.86)',
			navBg: '#0c0c0e',
			navFg: '#dcdce2',
			navActive: '#d4d4dc',
			navIndicator: '#d4d4dc',
			pageHeaderBg: '#0c0c0e',
			pageHeaderFg: '#dcdce2',
			link: '#d4d4dc',
			hashtag: '#a0a0ac',
			mention: '#d4d4dc',
			mentionMe: '#d4d4dc',
			renote: '#b4b4c0',
			dateLabelFg: '#868692',
			infoBg: '#18181c',
			infoFg: '#9696a2',
			folderHeaderBg: '#18181c',
			folderHeaderHoverBg: '#222227',
			buttonBg: '#1e1e23',
			buttonHoverBg: '#292930',
			buttonGradateA: '#d4d4dc',
			buttonGradateB: '#d4d4dc',
			switchOnBg: '#d4d4dc',
			switchOnFg: '#111114',
			badge: '#d4d4dc',
			messageBg: '#18181c',
			deckBg: '#0c0c0e',
			htmlThemeColor: '#0c0c0e',
		},
		low: {
			accent: '#b8b8c4',
			accentedBg: 'rgba(200, 200, 212, 0.075)',
			love: '#d16b74',
			focus: 'rgba(200, 200, 212, 0.20)',
			bg: '#16161a',
			fg: '#c2c2cc',
			fgHighlighted: '#d4d4de',
			fgOnAccent: '#18181d',
			divider: 'rgba(200, 200, 212, 0.055)',
			indicator: '#b8b8c4',
			panel: '#202026',
			panelHighlight: '#292930',
			panelHeaderBg: '#202026',
			panelHeaderFg: '#c2c2cc',
			windowHeader: 'rgba(22, 22, 26, 0.88)',
			popup: '#26262d',
			header: 'rgba(22, 22, 26, 0.86)',
			navBg: '#16161a',
			navFg: '#c2c2cc',
			navActive: '#b8b8c4',
			navIndicator: '#b8b8c4',
			pageHeaderBg: '#16161a',
			pageHeaderFg: '#c2c2cc',
			link: '#b8b8c4',
			hashtag: '#8e8e9b',
			mention: '#b8b8c4',
			mentionMe: '#b8b8c4',
			renote: '#a0a0ad',
			dateLabelFg: '#7a7a87',
			infoBg: '#202026',
			infoFg: '#868693',
			folderHeaderBg: '#202026',
			folderHeaderHoverBg: '#292930',
			buttonBg: '#25252c',
			buttonHoverBg: '#2f2f38',
			buttonGradateA: '#b8b8c4',
			buttonGradateB: '#b8b8c4',
			switchOnBg: '#b8b8c4',
			switchOnFg: '#18181d',
			badge: '#b8b8c4',
			messageBg: '#202026',
			success: '#789984',
			error: '#c9746e',
			warn: '#b89668',
			deckBg: '#16161a',
			htmlThemeColor: '#16161a',
		},
	},
};

export type PakkiBootThemeCache = {
	bg: string;
	fg: string;
	accent: string;
	htmlThemeColor: string;
	colorScheme: 'light' | 'dark';
	contrast: PakkiContrastLevel;
};

export function getPakkiTheme(darkMode: boolean, contrast: PakkiContrastLevel = 'medium'): PakkiThemeData {
	const base = darkMode ? PAKKI_DARK_THEME : PAKKI_LIGHT_THEME;
	if (contrast === 'high') {
		return base;
	}
	const scheme = darkMode ? 'dark' : 'light';
	const override = PAKKI_CONTRAST_OVERRIDES[scheme][contrast];
	if (!override) {
		return base;
	}
	return {
		...base,
		id: `${base.id}-${contrast}`,
		props: {
			...base.props,
			...override,
		},
	};
}

export function getPakkiBootThemeCache(
	darkMode: boolean,
	contrast: PakkiContrastLevel = 'medium',
): PakkiBootThemeCache {
	const theme = getPakkiTheme(darkMode, contrast);
	return {
		bg: theme.props.bg,
		fg: theme.props.fg,
		accent: theme.props.accent,
		htmlThemeColor: theme.props.htmlThemeColor,
		colorScheme: darkMode ? 'dark' : 'light',
		contrast,
	};
}

function getColor(theme: PakkiThemeData, val: string, stack: string[] = [], depth = 0): tinycolor.Instance {
	if (depth >= 8) {
		return tinycolor(val);
	}
	if (val.startsWith('@') || val.startsWith('$')) {
		const key = val.startsWith('@') ? val.slice(1) : val;
		if (stack.includes(key)) return tinycolor('#000000');
		const next = theme.props[key];
		if (typeof next !== 'string') return tinycolor('#000000');
		return getColor(theme, next, [...stack, key], depth + 1);
	}
	if (val.startsWith(':')) {
		const parts = val.split('<');
		const funcTxt = parts.shift();
		const argTxt = parts.shift();
		if (funcTxt && argTxt) {
			const func = funcTxt.slice(1);
			const arg = Number.parseFloat(argTxt);
			const color = getColor(theme, parts.join('<'), stack, depth + 1);
			switch (func) {
				case 'darken': return color.darken(arg);
				case 'lighten': return color.lighten(arg);
				case 'alpha': return color.setAlpha(arg);
				case 'hue': return color.spin(arg);
				case 'saturate': return color.saturate(arg);
			}
		}
	}
	return tinycolor(val);
}

export function compileTheme(theme: PakkiThemeData): PakkiCompiledTheme {
	const compiled: PakkiCompiledTheme = {};
	for (const key of THEME_PROP_KEYS) {
		const raw = theme.props[key];
		if (typeof raw !== 'string') continue;
		compiled[key] = raw.startsWith('"') ? raw.replace(/^"\s*/, '') : getColor(theme, raw).toRgbString();
	}
	return compiled;
}

export function toHexColorString(value: string): string {
	const trimmed = value.trim();
	if (/^#[0-9a-f]{3,8}$/i.test(trimmed)) return trimmed;
	const rgbMatch = trimmed.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/i);
	if (!rgbMatch) return value;
	const toHex = (n: string) => Math.max(0, Math.min(255, Number.parseInt(n, 10))).toString(16).padStart(2, '0');
	return `#${toHex(rgbMatch[1])}${toHex(rgbMatch[2])}${toHex(rgbMatch[3])}`;
}
