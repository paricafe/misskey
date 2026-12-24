/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { ref } from 'vue';
import { $i } from '@/i.js';
import { miLocalStorage } from '@/local-storage.js';
import { misskeyApi } from '@/utility/misskey-api.js';

export const shouldSuggestRestoreBackup = ref(false);

export async function checkPreferencesBackupSuggestion(signal?: AbortSignal): Promise<void> {
	if ($i == null) return;
	const expectedId = $i.id;
	if (new Date($i.createdAt).getTime() > (Date.now() - 1000 * 60 * 30)) {
		miLocalStorage.setItem('hidePreferencesRestoreSuggestion', 'true');
		return;
	}
	if (miLocalStorage.getItem('hidePreferencesRestoreSuggestion') === 'true') return;
	try {
		const keys = await misskeyApi(
			'i/registry/keys',
			{ scope: ['client', 'preferences', 'backups'] },
			undefined,
			signal,
			{ priority: 'low', silent: true },
		);
		if (!$i || $i.id !== expectedId) return;
		if (keys.length === 0) {
			miLocalStorage.setItem('hidePreferencesRestoreSuggestion', 'true');
		} else {
			shouldSuggestRestoreBackup.value = true;
		}
	} catch {
	}
}

export function hideRestoreBackupSuggestion() {
	miLocalStorage.setItem('hidePreferencesRestoreSuggestion', 'true');
	shouldSuggestRestoreBackup.value = false;
}
