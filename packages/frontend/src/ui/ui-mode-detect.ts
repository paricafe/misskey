/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type UiMode = 'default' | 'deck' | 'pakki' | 'pakki-standalone';

export const UI_MODES = ['default', 'deck', 'pakki', 'pakki-standalone'] as const;

export function getCurrentUiMode(rawUi: string | null | undefined = null): UiMode {
	if (rawUi === 'deck') return 'deck';
	if (rawUi === 'pakki') return 'pakki';
	if (rawUi === 'pakki-standalone') return 'pakki-standalone';
	return 'default';
}
