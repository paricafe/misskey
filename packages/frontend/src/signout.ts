/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { apiUrl } from '@@/js/config.js';
import { clearNoteReactionOutboxForAccount } from '@@/js/note-reaction-outbox.js';
import {
	deleteTimelineSnapshotDatabase,
	invalidateTimelineSnapshotSession,
} from '@@/js/timeline-snapshot-cache.js';
import { cloudBackup } from '@/preferences/utility.js';
import { store } from '@/store.js';
import { waiting } from '@/os.js';
import { unisonReload } from '@/utility/unison-reload.js';
import { clear } from '@/utility/idb-proxy.js';
import { $i } from '@/i.js';
import { encodePushSubscriptionKey } from '@/utility/encode-push-subscription-key.js';
import { beginSignout } from '@/signout-state.js';
import { clearClassicBootTimelinePrefetch, clearClassicSwBootDescriptor } from '@/utility/boot-timeline-prefetch.js';

export { isSigningOut } from '@/signout-state.js';

export async function signout(showWaiting = true) {
	if (!$i) return;
	beginSignout();

	if (showWaiting) {
		waiting();
	}

	if (store.s.enablePreferencesAutoCloudBackup) {
		const controller = new AbortController();
		const timeout = window.setTimeout(() => controller.abort(), 5000);
		try {
			await cloudBackup(controller.signal);
		} catch (error) {
			console.error('Failed to back up preferences before signing out', error);
		} finally {
			window.clearTimeout(timeout);
		}
	}

	clearNoteReactionOutboxForAccount($i.id);
	clearClassicBootTimelinePrefetch();
	void clearClassicSwBootDescriptor();
	invalidateTimelineSnapshotSession();
	localStorage.clear();

	const idbAbortController = new AbortController();
	const timeout = window.setTimeout(() => idbAbortController.abort(), 5000);

	const idbPromises = ['MisskeyClient'].map((name, i, arr) => new Promise<void>((res, rej) => {
		const delidb = indexedDB.deleteDatabase(name);
		delidb.onsuccess = () => res();
		delidb.onerror = e => rej(e);
		delidb.onblocked = () => idbAbortController.signal.aborted && rej(new Error('Operation aborted'));
	}));

	try {
		await Promise.race([
			Promise.all([
				...idbPromises,
				clear(),
				deleteTimelineSnapshotDatabase(),
			]),
			new Promise((_, rej) => idbAbortController.signal.addEventListener('abort', () => rej(new Error('Operation timed out')))),
		]);
	} catch {
	} finally {
		window.clearTimeout(timeout);
	}

	try {
		if (navigator.serviceWorker) {
			try {
				if (navigator.serviceWorker.controller) {
					const registration = await navigator.serviceWorker.ready;
					const push = await registration?.pushManager?.getSubscription?.();
					if (push) {
						await window.fetch(`${apiUrl}/sw/unregister`, {
							method: 'POST',
							body: JSON.stringify({
								endpoint: push.endpoint,
								auth: encodePushSubscriptionKey(push.getKey('auth')),
								publickey: encodePushSubscriptionKey(push.getKey('p256dh')),
							}),
							headers: {
								'Content-Type': 'application/json',
							},
						});
					}
				}
			} catch {
			}

			await navigator.serviceWorker.getRegistrations()
				.then(registrations => {
					return Promise.all(registrations.map(registration => registration.unregister()));
				});
		}
	} catch {
	}

	unisonReload('/');
}
