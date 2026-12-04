/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';
import { apiUrl, host } from '@@/js/config.js';
import { readStoredAccounts } from '@@/js/stored-accounts.js';
import { idbClearKeyval, idbGet } from '@/core/idb.js';
import { reloadPreferencesFromStorage } from '@/core/preferences.js';
import { getAccount, setAccount } from '@/core/session.js';

let reloadChannelBound = false;

function encodePushKey(buffer: ArrayBuffer | null): string {
	return window.btoa(String.fromCharCode(...(buffer != null ? new Uint8Array(buffer) : [])));
}

function postReloadSignal(path: string | null): void {
	if (typeof window === 'undefined' || typeof window.BroadcastChannel !== 'function') return;
	try {
		const ch = new window.BroadcastChannel('reload');
		ch.postMessage(path);
		ch.close();
	} catch {
	}
}

export function bindReloadBroadcastChannel(): void {
	if (typeof window === 'undefined' || reloadChannelBound || typeof window.BroadcastChannel !== 'function') return;
	reloadChannelBound = true;
	try {
		const ch = new window.BroadcastChannel('reload');
		ch.addEventListener('message', (ev: MessageEvent<unknown>) => {
			if (typeof ev.data === 'string' && ev.data.length > 0) {
				window.location.href = ev.data;
			} else {
				window.location.reload();
			}
		});
	} catch {
	}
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
				if (res.ok) {
					const me = (await res.json()) as Misskey.entities.MeDetailed;
					setAccount({ ...me, token: matched.token });
					reloadPreferencesFromStorage();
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
	try {
		window.localStorage.clear();
	} catch {
	}

	const clearDb = async () => {
		const deletePromise = window.indexedDB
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
			window.setTimeout(resolve, 3000);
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

	postReloadSignal('/');
	window.location.href = '/';
}
