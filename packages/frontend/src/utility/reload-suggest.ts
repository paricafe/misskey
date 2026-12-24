/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { ref } from 'vue';

export type ReloadSuggestionReason = 'settings' | 'version';

export const shouldSuggestReload = ref(false);
export const reloadSuggestionReason = ref<ReloadSuggestionReason | null>(null);
let versionShellEvicted = false;

export function suggestReload(
	reason: ReloadSuggestionReason = 'settings',
	options?: { evictShell?: boolean },
) {
	if (reason === 'version' && options?.evictShell !== false && !versionShellEvicted) {
		versionShellEvicted = true;
		try {
			navigator.serviceWorker?.controller?.postMessage({ msg: 'evictAppShell' });
		} catch {
		}
	}
	if (reloadSuggestionReason.value !== 'version' || !shouldSuggestReload.value) {
		reloadSuggestionReason.value = reason;
	}
	shouldSuggestReload.value = true;
}

export function dismissReloadSuggestion(): void {
	shouldSuggestReload.value = false;
	reloadSuggestionReason.value = null;
}
