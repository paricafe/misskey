/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type UiMode = 'default' | 'deck' | 'pakki';

export const UI_MODES = ['default', 'deck', 'pakki'] as const;

export function getCurrentUiMode(rawUi: string | null | undefined = null): UiMode {
	if (rawUi === 'deck') return 'deck';
	if (rawUi === 'pakki' || rawUi === 'pakki-standalone') return 'pakki';
	return 'default';
}

export function isPakkiUiMode(rawUi: string | null | undefined = null): boolean {
	if (getCurrentUiMode(rawUi) === 'pakki') return true;
	if (typeof window !== 'undefined' && typeof window.document !== 'undefined') {
		return window.document.documentElement.dataset.ui === 'pakki'
			|| window.document.body?.dataset.ui === 'pakki';
	}
	return false;
}

export function isPakkiModeActive(): boolean {
	if (typeof window === 'undefined') return false;
	const urlUi = new URLSearchParams(window.location.search).get('ui');
	if (urlUi === 'default' || urlUi === 'deck' || urlUi === 'pakki' || urlUi === 'pakki-standalone') {
		return urlUi === 'pakki' || urlUi === 'pakki-standalone';
	}
	try {
		const storedUi = window.localStorage.getItem('ui');
		if (storedUi != null) {
			return getCurrentUiMode(storedUi) === 'pakki';
		}
	} catch {
	}
	if (typeof window.document !== 'undefined') {
		return window.document.documentElement.dataset.ui === 'pakki'
			|| window.document.body?.dataset.ui === 'pakki';
	}
	return false;
}
