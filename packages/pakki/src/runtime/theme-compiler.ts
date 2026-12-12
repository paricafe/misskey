/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import tinycolor from 'tinycolor2';
import darkBaseTheme from '@@/themes/_dark.json5';
import lightBaseTheme from '@@/themes/_light.json5';
import type { PakkiCompiledTheme, PakkiThemeData } from '@/runtime/types.js';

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
	const baseTheme = theme.base === 'dark' ? darkBaseTheme : lightBaseTheme;
	const baseProps = (baseTheme as { props?: Record<string, string> }).props ?? {};
	const mergedTheme: PakkiThemeData = {
		...theme,
		props: {
			...baseProps,
			...theme.props,
		},
	};
	const compiled: PakkiCompiledTheme = {};
	for (const key of THEME_PROP_KEYS) {
		const raw = mergedTheme.props[key];
		if (typeof raw !== 'string' || raw.trim() === '') continue;
		compiled[key] = raw.startsWith('"') ? raw.replace(/^"\s*/, '') : getColor(mergedTheme, raw).toRgbString();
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
