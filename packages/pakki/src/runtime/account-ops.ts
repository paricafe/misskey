/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { apiUrl, host } from '@@/js/config.js';
import { fetchWithTimeout } from '@@/js/network.js';
import { clearNoteReactionOutboxForAccount } from '@@/js/note-reaction-outbox.js';
import {
	deleteTimelineSnapshotDatabase,
	invalidateTimelineSnapshotSession,
} from '@@/js/timeline-snapshot-cache.js';
import { readStoredAccounts } from '@@/js/stored-accounts.js';
import { SW_BOOT_DESCRIPTOR_IDB_KEY } from '@@/js/sw-boot-descriptor.js';
import { recordTelemetryCounter } from '@@/js/telemetry/index.js';
import type * as Misskey from 'misskey-js';
import type { PakkiPostFormOptions } from '@/runtime/types.js';
import { pakkiPost } from '@/composer/post-form-controller.js';
import { resetPakkiNoteReactionOutbox } from '@/core/note-reactions.js';
import { disposeStream, pakkiApi } from '@/runtime/api.js';
import { idbClearKeyval, idbDel, idbGet, isSigningOut, postReloadSignal } from '@/runtime/idb.js';
import { sanitizeSameOriginPath } from '@/runtime/safe-url.js';
import { hydrateLegacyAccountDeviceStore, reloadPreferencesFromStorage } from '@/runtime/preferences.js';
import { getCurrentFullPath, navigateTo } from '@/runtime/router.js';
import { suggestReload } from '@/runtime/reload-suggest.js';
import { PAKKI_VERSION, beginSignoutState, getAccount, setAccount } from '@/runtime/session.js';
import { clearPakkiBootTimelinePrefetch } from '@/pages/timeline/PakkiTimelinePage.js';

let swOrderBound = false;
let lastNotifiedSkewVersion: string | null = null;

function encodePushKey(buffer: ArrayBuffer | null): string {
	return window.btoa(String.fromCharCode(...(buffer != null ? new Uint8Array(buffer) : [])));
}

export function resetSwOrderListenerForTests(): void {
	swOrderBound = false;
	lastNotifiedSkewVersion = null;
}

export function initSwOrderListener(): void {
	if (typeof window === 'undefined' || swOrderBound || !window.navigator?.serviceWorker) return;
	if (typeof window.navigator.serviceWorker.addEventListener !== 'function') return;
	swOrderBound = true;
	window.navigator.serviceWorker.addEventListener('message', (ev: MessageEvent<any>) => {
		const data = ev.data;
		if (!data || typeof data !== 'object') return;
		if (data.type === 'telemetry' && data.counter === 'sw_shell_skew_evict') {
			recordTelemetryCounter('sw_shell_skew_evict', 'global', typeof data.count === 'number' && data.count > 0 ? data.count : 1);
			return;
		}
		if (data.type !== 'order') return;
		void handleSwOrderMessage(data);
	});
	window.navigator.serviceWorker.startMessages?.();
}

async function handleSwOrderMessage(data: {
	order?: string;
	url?: string;
	version?: unknown;
	loginId?: string;
	options?: { initialText?: string; reply?: { id?: string }; renote?: { id?: string } };
}): Promise<void> {
	if (isSigningOut()) return;
	if (data.order === 'suggestReload') {
		if (typeof data.version !== 'string' || data.version !== PAKKI_VERSION) {
			const target = typeof data.version === 'string' && data.version.length > 0 ? data.version : '__unknown__';
			if (lastNotifiedSkewVersion === target) return;
			lastNotifiedSkewVersion = target;
			suggestReload('version', { evictShell: false });
		}
		return;
	}
	const current = getAccount();
	if (typeof data.loginId === 'string' && data.loginId.length > 0 && data.loginId !== current?.id) {
		const stored = await readStoredAccounts(idbGet, host);
		const matched = stored.find((entry) => entry.id === data.loginId);
		if (!matched?.token || isSigningOut()) return;
		try {
			const res = await fetchWithTimeout(
				`${apiUrl}/i`,
				{
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ i: matched.token }),
				},
				15_000,
				(input, init) => window.fetch(input, init),
			);
			if (!res.ok || isSigningOut()) return;
			const me = (await res.json()) as Misskey.entities.MeDetailed;
			setAccount({ ...me, token: matched.token });
			reloadPreferencesFromStorage();
			await hydrateLegacyAccountDeviceStore(me.id);
			try {
				window.navigator?.serviceWorker?.controller?.postMessage({
					msg: 'clearBootPrefetch',
					deleteDescriptor: true,
				});
			} catch {
			}
			await idbDel(SW_BOOT_DESCRIPTOR_IDB_KEY).catch(() => {});
			postReloadSignal(null);
			window.location.href = sanitizeSameOriginPath(data.url) ?? '/';
		} catch {
		}
		return;
	}

	if (data.order === 'post') {
		const opts = data.options ?? {};
		const props: PakkiPostFormOptions = {
			...(opts.initialText != null ? { initialText: opts.initialText } : {}),
		};
		try {
			if (opts.reply?.id) {
				props.reply = await pakkiApi<Misskey.entities.Note>('notes/show', { noteId: opts.reply.id });
			}
			if (opts.renote?.id) {
				props.renote = await pakkiApi<Misskey.entities.Note>('notes/show', { noteId: opts.renote.id });
			}
		} catch {
			return;
		}
		void pakkiPost({
			...props,
			instant: true,
		});
		return;
	}

	if (data.order === 'push' && typeof data.url === 'string' && data.url.length > 0) {
		if (getCurrentFullPath() === data.url) {
			window.scrollTo({ top: 0, behavior: 'smooth' });
		} else {
			navigateTo(data.url);
		}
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
				const res = await fetchWithTimeout(
					`${apiUrl}/i`,
					{
						method: 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({ i: matched.token }),
					},
					15_000,
					(input, init) => window.fetch(input, init),
				);
				if (res.ok && !isSigningOut()) {
					const me = (await res.json()) as Misskey.entities.MeDetailed;
					setAccount({ ...me, token: matched.token });
					reloadPreferencesFromStorage();
					await hydrateLegacyAccountDeviceStore(me.id);
					try {
						window.navigator?.serviceWorker?.controller?.postMessage({
							msg: 'clearBootPrefetch',
							deleteDescriptor: true,
						});
					} catch {
					}
					await idbDel(SW_BOOT_DESCRIPTOR_IDB_KEY).catch(() => {});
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
	const signingOutAccountId = getAccount()?.id;
	resetPakkiNoteReactionOutbox(signingOutAccountId);
	clearNoteReactionOutboxForAccount(signingOutAccountId);
	clearPakkiBootTimelinePrefetch();
	invalidateTimelineSnapshotSession();
	beginSignoutState();
	disposeStream();
	try {
		window.navigator?.serviceWorker?.controller?.postMessage({
			msg: 'clearBootPrefetch',
			deleteDescriptor: true,
		});
	} catch {
	}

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
		await Promise.all([deletePromise, idbClearKeyval(), deleteTimelineSnapshotDatabase()]);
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
					await fetchWithTimeout(
						`${apiUrl}/sw/unregister`,
						{
							method: 'POST',
							headers: { 'Content-Type': 'application/json' },
							body: JSON.stringify({
								endpoint: push.endpoint,
								auth: encodePushKey(push.getKey('auth')),
								publickey: encodePushKey(push.getKey('p256dh')),
							}),
						},
						5_000,
						(input, init) => window.fetch(input, init),
					);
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
