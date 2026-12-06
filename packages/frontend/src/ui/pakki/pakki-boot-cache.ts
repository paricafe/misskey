/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { ui } from '@@/js/config.js';
import { getPakkiBootThemeCache } from '@pakki/core/pakki-palette.js';
import type { PakkiContrastLevel } from '@pakki/core/types.js';
import { miLocalStorage } from '@/local-storage.js';

export function resolveBootUiMode(isSignedIn: boolean, baseUi: string | null = ui): string | null {
	if (typeof window === 'undefined') return baseUi;
	const searchParams = new URLSearchParams(window.location.search);
	if (searchParams.has('ui')) {
		return searchParams.get('ui');
	}
	if (searchParams.has('zen')) {
		return 'zen';
	}
	if (!isSignedIn && baseUi !== 'pakki' && baseUi !== 'pakki-standalone') {
		return 'visitor';
	}
	return baseUi;
}

export function syncPakkiBootCache(darkMode: boolean, contrast: PakkiContrastLevel): void {
	if (typeof window === 'undefined') return;
	const cache = getPakkiBootThemeCache(darkMode, contrast);
	miLocalStorage.setItemAsJson('pakkiBootTheme', cache);
	miLocalStorage.setItem('colorScheme', cache.colorScheme);
}
