/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { MenuItem } from '@/types/menu.js';
import { i18n } from '@/i18n.js';
import { miLocalStorage } from '@/local-storage.js';
import { unisonReload } from '@/utility/unison-reload.js';

export type UiMode = 'default' | 'deck' | 'pakki';

export const UI_MODES = ['default', 'deck', 'pakki'] as const;

export function getCurrentUiMode(rawUi: string | null | undefined = null): UiMode {
	if (rawUi === 'deck') return 'deck';
	if (rawUi === 'pakki') return 'pakki';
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

export function switchUiMode(target: UiMode): void {
	miLocalStorage.setItem('ui', target);
	unisonReload();
}

export function createSwitchUiMenuItems(rawUi: string | null | undefined = null): MenuItem[] {
	const current = getCurrentUiMode(rawUi);

	return [{
		text: i18n.ts.default,
		active: current === 'default',
		action: () => switchUiMode('default'),
	}, {
		text: i18n.ts.deck,
		active: current === 'deck',
		action: () => switchUiMode('deck'),
	}, {
		text: i18n.ts.pakki,
		active: current === 'pakki',
		action: () => switchUiMode('pakki'),
	}];
}
