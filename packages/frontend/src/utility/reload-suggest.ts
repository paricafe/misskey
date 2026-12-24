/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { ref } from 'vue';

export const shouldSuggestReload = ref(false);
let versionShellEvicted = false;

export function suggestReload(
	reason: 'settings' | 'version' = 'settings',
	options?: { evictShell?: boolean },
) {
	if (reason === 'version' && options?.evictShell !== false && !versionShellEvicted) {
		versionShellEvicted = true;
		try {
			navigator.serviceWorker?.controller?.postMessage({ msg: 'evictAppShell' });
		} catch {
		}
	}
	shouldSuggestReload.value = true;
}
