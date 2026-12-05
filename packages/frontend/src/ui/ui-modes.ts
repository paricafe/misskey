/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { MenuItem } from '@/types/menu.js';
import type { UiMode } from './ui-mode-detect.js';
import { getCurrentUiMode, isPakkiModeActive, isPakkiUiMode, UI_MODES } from './ui-mode-detect.js';
import { i18n } from '@/i18n.js';
import { miLocalStorage } from '@/local-storage.js';
import { unisonReload } from '@/utility/unison-reload.js';

export type { UiMode };
export { UI_MODES, getCurrentUiMode, isPakkiUiMode, isPakkiModeActive };

export function switchUiMode(target: UiMode): void {
	miLocalStorage.setItem('ui', target);
	if (target === 'default' || target === 'deck') {
		miLocalStorage.removeItem('pakkiBootTheme');
	}
	if (typeof window !== 'undefined') {
		try {
			const url = new URL(window.location.href);
			if (url.searchParams.has('ui') || url.searchParams.has('pakki')) {
				url.searchParams.delete('ui');
				url.searchParams.delete('pakki');
				window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
			}
		} catch {
		}
	}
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
	}, {
		text: i18n.ts.pakkiStandalone,
		active: current === 'pakki-standalone',
		action: () => switchUiMode('pakki-standalone'),
	}];
}
