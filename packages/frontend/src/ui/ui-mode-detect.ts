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
