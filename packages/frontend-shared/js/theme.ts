/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import tinycolor from 'tinycolor2';
import lightTheme from '@@/themes/_light.json5';

type AlphaNumericChar =
	| 'a' | 'b' | 'c' | 'd' | 'e' | 'f' | 'g' | 'h' | 'i' | 'j' | 'k' | 'l' | 'm'
	| 'n' | 'o' | 'p' | 'q' | 'r' | 's' | 't' | 'u' | 'v' | 'w' | 'x' | 'y' | 'z'
	| 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | 'I' | 'J' | 'K' | 'L' | 'M'
	| 'N' | 'O' | 'P' | 'Q' | 'R' | 'S' | 'T' | 'U' | 'V' | 'W' | 'X' | 'Y' | 'Z'
	| '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9';

export type CodeHighlighterThemeName = `${AlphaNumericChar}${string}`;

export type Theme = {
	id: string;
	name: string;
	author: string;
	desc?: string;
	base?: 'dark' | 'light';
	kind?: 'dark' | 'light';
	props: Record<string, string>;
	codeHighlighter?: {
		base: CodeHighlighterThemeName;
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		overrides?: Record<string, any>;
	} | {
		base: '_none_';
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		overrides: Record<string, any>;
	};
};

export type CompiledTheme = Record<string, string>;

const MAX_THEME_REFERENCE_DEPTH = 8;
const MAX_COMPILED_THEME_CACHE = 32;

export const themeProps = Object.keys(lightTheme.props).filter(key => !key.startsWith('X'));
const themePropsSet = new Set(themeProps);
const compiledThemeCache = new Map<string, CompiledTheme>();

export const getBuiltinThemes = () => Promise.all(
	[
		'l-light',
		'l-coffee',
		'l-apricot',
		'l-rainy',
		'l-botanical',
		'l-vivid',
		'l-cherry',
		'l-sushi',
		'l-u0',

		'd-dark',
		'd-persimmon',
		'd-astro',
		'd-future',
		'd-botanical',
		'd-green-lime',
		'd-green-orange',
		'd-cherry',
		'd-ice',
		'd-u0',
	].map(name => import(`@@/themes/${name}.json5`).then(({ default: _default }): Theme => _default)),
);

function getThemeReferenceColor(
	theme: Pick<Theme, 'id' | 'props'>,
	key: string,
	stack: string[],
	depth: number,
	resolvedCache: Map<string, tinycolor.Instance>,
): tinycolor.Instance {
	const cached = resolvedCache.get(key);
	if (cached) {
		return cached.clone();
	}

	if (depth >= MAX_THEME_REFERENCE_DEPTH) {
		throw new Error('Theme reference limit exceeded');
	}

	if (stack.includes(key)) {
		throw new Error('Theme contains circular references');
	}

	const nextValue = theme.props[key];
	if (typeof nextValue !== 'string') {
		throw new Error(`Theme references missing property: ${key}`);
	}

	const resolved = getColor(theme, nextValue, [...stack, key], depth + 1, resolvedCache);
	resolvedCache.set(key, resolved);
	return resolved.clone();
}

function getColor(
	theme: Pick<Theme, 'id' | 'props'>,
	val: string,
	stack: string[],
	depth: number,
	resolvedCache: Map<string, tinycolor.Instance>,
): tinycolor.Instance {
	if (val[0] === '@') {
		return getThemeReferenceColor(theme, val.substring(1), stack, depth, resolvedCache);
	} else if (val[0] === '$') {
		return getThemeReferenceColor(theme, val, stack, depth, resolvedCache);
	} else if (val[0] === ':') {
		if (depth >= MAX_THEME_REFERENCE_DEPTH) {
			throw new Error('Theme reference limit exceeded');
		}

		const firstLt = val.indexOf('<');
		const secondLt = firstLt >= 0 ? val.indexOf('<', firstLt + 1) : -1;
		if (firstLt > 1 && secondLt > firstLt + 1) {
			const func = val.substring(1, firstLt);
			const arg = parseFloat(val.substring(firstLt + 1, secondLt));
			const color = getColor(theme, val.substring(secondLt + 1), stack, depth + 1, resolvedCache);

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

function getThemeCacheKey(theme: Pick<Theme, 'id' | 'props'>): string {
	const keys = Object.keys(theme.props);
	keys.sort();
	let key = theme.id;
	for (let i = 0; i < keys.length; i++) {
		const k = keys[i];
		key += `\0${k}=${theme.props[k]}`;
	}
	return key;
}

export function compile(theme: Pick<Theme, 'id' | 'props'>): CompiledTheme {
	const cacheKey = getThemeCacheKey(theme);
	const cached = compiledThemeCache.get(cacheKey);
	if (cached) {
		compiledThemeCache.delete(cacheKey);
		compiledThemeCache.set(cacheKey, cached);
		return { ...cached };
	}

	const resolvedCache = new Map<string, tinycolor.Instance>();
	const props = {} as CompiledTheme;

	for (const k in theme.props) {
		if (!Object.prototype.hasOwnProperty.call(theme.props, k)) continue;
		if (k.startsWith('$') || !themePropsSet.has(k)) continue;

		const v = theme.props[k];
		props[k] = v.startsWith('"') ? v.replace(/^"\s*/, '') : genValue(getColor(theme, v, [], 0, resolvedCache));
	}

	if (compiledThemeCache.size >= MAX_COMPILED_THEME_CACHE) {
		const oldest = compiledThemeCache.keys().next().value;
		if (oldest !== undefined) compiledThemeCache.delete(oldest);
	}
	compiledThemeCache.set(cacheKey, props);
	return { ...props };
}

function genValue(c: tinycolor.Instance): string {
	return c.toRgbString();
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function validateTheme(theme: Record<string, any>): boolean {
	if (theme.id == null || typeof theme.id !== 'string') return false;
	if (theme.name == null || typeof theme.name !== 'string') return false;
	if (theme.base == null || !['light', 'dark'].includes(theme.base)) return false;
	if (theme.props == null || typeof theme.props !== 'object') return false;
	return true;
}
