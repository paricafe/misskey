/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { MenuItem } from '@/types/menu.js';
import type { UiMode } from './ui-mode-detect.js';
import { getCurrentUiMode, UI_MODES } from './ui-mode-detect.js';
import { hideUiSwitchSplash, showUiSwitchSplash } from '@@/js/ui-switch-splash.js';
import { i18n } from '@/i18n.js';
import { miLocalStorage } from '@/local-storage.js';
import { clearClassicSwBootDescriptor } from '@/utility/boot-timeline-prefetch.js';
import { unisonReload } from '@/utility/unison-reload.js';

export type { UiMode };
export { UI_MODES, getCurrentUiMode };

type HistoryRewindHook = (onReady: () => void, isCancelled?: () => boolean) => void;

let historyRewindHook: HistoryRewindHook | null = null;
let uiSwitchInFlight = false;
let uiSwitchGeneration = 0;

export function registerUiSwitchHistoryRewind(hook: HistoryRewindHook | null): void {
	historyRewindHook = hook;
}

export function runUiSwitchHistoryRewind(onReady: () => void, isCancelled?: () => boolean): void {
	const runReset = historyRewindHook ?? defaultResetHistoryForUiSwitch;
	runReset(onReady, isCancelled);
}

function defaultResetHistoryForUiSwitch(onReady: () => void, isCancelled?: () => boolean): void {
	if (isCancelled?.()) return;
	if (typeof window !== 'undefined') {
		try {
			window.history.replaceState(null, '', '/');
		} catch {
		}
	}
	onReady();
}

function abortUiSwitch(): void {
	uiSwitchGeneration += 1;
	uiSwitchInFlight = false;
	hideUiSwitchSplash();
}

export function switchUiMode(target: UiMode): void {
	if (uiSwitchInFlight) return;
	const generation = ++uiSwitchGeneration;
	uiSwitchInFlight = true;
	const isCancelled = () => generation !== uiSwitchGeneration || !uiSwitchInFlight;
	try {
		miLocalStorage.removeItem('ui_temp');
		miLocalStorage.setItem('ui', target);
		void clearClassicSwBootDescriptor();
		if (target === 'pakki') {
			const docScheme = typeof window !== 'undefined' ? window.document.documentElement.dataset.colorScheme : undefined;
			if (docScheme === 'dark' || docScheme === 'light') {
				miLocalStorage.setItem('colorScheme', docScheme);
			}
		} else {
			miLocalStorage.removeItem('pakkiBootTheme');
		}
		showUiSwitchSplash(target, () => {
			if (generation === uiSwitchGeneration) {
				uiSwitchGeneration += 1;
				uiSwitchInFlight = false;
			}
		});
		const runReset = historyRewindHook ?? defaultResetHistoryForUiSwitch;
		runReset(() => {
			if (isCancelled()) return;
			uiSwitchInFlight = false;
			try {
				unisonReload('/', true);
			} catch (err) {
				hideUiSwitchSplash();
				throw err;
			}
		}, isCancelled);
	} catch (err) {
		abortUiSwitch();
		throw err;
	}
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
