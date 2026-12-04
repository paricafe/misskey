/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';
import { apiUrl, host } from '@@/js/config.js';
import { readStoredAccounts } from '@@/js/stored-accounts.js';
import { disposeStream } from '@/core/api.js';
import { idbClearKeyval, idbGet, isSigningOut, postReloadSignal } from '@/core/idb.js';
import { hydrateLegacyAccountDeviceStore, reloadPreferencesFromStorage } from '@/core/preferences.js';
import { beginSignoutState, getAccount, setAccount } from '@/core/session.js';

function encodePushKey(buffer: ArrayBuffer | null): string {
	return window.btoa(String.fromCharCode(...(buffer != null ? new Uint8Array(buffer) : [])));
}

export async function resolveBootLoginIdIfPresent(): Promise<boolean> {
	if (typeof window === 'undefined') return false;
	const url = new URL(window.location.href);
	const loginId = url.searchParams.get('loginId');
	if (!loginId) return false;

	url.searchParams.delete('loginId');
	const target = `${url.pathname}${url.search}${url.hash}`;
	const current = getAccount();

	if (!current || current.id !== loginId) {
		const stored = await readStoredAccounts(idbGet, host);
		const matched = stored.find((entry) => entry.id === loginId);
		if (matched?.token) {
			try {
				const res = await window.fetch(`${apiUrl}/i`, {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ i: matched.token }),
				});
				if (res.ok && !isSigningOut()) {
					const me = (await res.json()) as Misskey.entities.MeDetailed;
					setAccount({ ...me, token: matched.token });
					reloadPreferencesFromStorage();
					await hydrateLegacyAccountDeviceStore(me.id);
					postReloadSignal(null);
					window.location.replace(target);
					return true;
				}
			} catch {
			}
		}
	}

	window.history.replaceState({ misskey: 'loginId' }, '', target);
	return false;
}

export async function signoutPakki(): Promise<void> {
	if (typeof window === 'undefined') return;
	beginSignoutState();
	disposeStream();

	try {
		window.localStorage.clear();
	} catch {
	}

	const clearDb = async () => {
		const deletePromise = window.indexedDB && typeof window.indexedDB.deleteDatabase === 'function'
			? new Promise<void>((resolve) => {
				try {
					const req = window.indexedDB.deleteDatabase('MisskeyClient');
					req.onsuccess = () => resolve();
					req.onerror = () => resolve();
					req.onblocked = () => resolve();
				} catch {
					resolve();
				}
			})
			: Promise.resolve();
		await Promise.all([deletePromise, idbClearKeyval()]);
	};

	await Promise.race([
		clearDb(),
		new Promise<void>((resolve) => {
			window.setTimeout(resolve, 5000);
		}),
	]);

	try {
		if (window.navigator?.serviceWorker) {
			if (window.navigator.serviceWorker.controller) {
				const registration = await window.navigator.serviceWorker.ready;
				const push = await registration.pushManager.getSubscription();
				if (push) {
					await window.fetch(`${apiUrl}/sw/unregister`, {
						method: 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({
							endpoint: push.endpoint,
							auth: encodePushKey(push.getKey('auth')),
							publickey: encodePushKey(push.getKey('p256dh')),
						}),
					});
				}
			}
			const registrations = await window.navigator.serviceWorker.getRegistrations();
			await Promise.all(registrations.map((reg) => reg.unregister()));
		}
	} catch {
	}

	try {
		window.localStorage.clear();
	} catch {
	}

	postReloadSignal('/');
	window.location.href = '/';
}
