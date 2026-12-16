/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export function resolveMainBootUiStyle(options: {
	defaultUi: string | null;
	hasAccount: boolean;
	searchParams: URLSearchParams;
	pathname: string;
	useSimpleUiForNonRootPages: boolean;
}): string | null {
	let uiStyle = options.defaultUi;
	if (!options.hasAccount) uiStyle = 'visitor';
	if (options.searchParams.has('zen')) uiStyle = 'zen';
	if (uiStyle === 'deck' && options.useSimpleUiForNonRootPages && options.pathname !== '/') {
		uiStyle = 'zen';
	}
	if (options.searchParams.has('ui')) {
		uiStyle = options.searchParams.get('ui');
	}
	return uiStyle;
}
