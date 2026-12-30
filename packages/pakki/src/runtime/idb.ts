/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createResilientIdbKvStore } from '@@/js/idb-kv.js';
import { sanitizeSameOriginPath } from '@/runtime/safe-url.js';

const RELOAD_CHANNEL_NAME = 'native:reload';

let signingOutFlag = false;
let reloadChannel: BroadcastChannel | null = null;
let reloadListenerBound = false;
let crossTabReloadInFlight = false;
type CrossTabHistoryRewindHook = (onReady: () => void, isCancelled?: () => boolean) => void;
let crossTabHistoryRewindHook: CrossTabHistoryRewindHook | null = null;

const kvStore = createResilientIdbKvStore({
	logErrors: false,
	swallowFallbackWriteError: true,
	shouldSkipWrite: () => signingOutFlag,
});

export function closeCachedKeyvalDb(): void {
	kvStore.closeDb();
}

export function markSigningOut(): void {
	signingOutFlag = true;
}

export function isSigningOut(): boolean {
	return signingOutFlag;
}

export function resetSigningOutForTests(): void {
	signingOutFlag = false;
	reloadListenerBound = false;
	crossTabReloadInFlight = false;
	kvStore.resetForTests();
	if (reloadChannel) {
		try {
			reloadChannel.close();
		} catch {
		}
		reloadChannel = null;
	}
}

function getReloadChannel(): BroadcastChannel | null {
	if (typeof window === 'undefined' || typeof window.BroadcastChannel !== 'function') return null;
	if (!reloadChannel) {
		try {
			reloadChannel = new window.BroadcastChannel(RELOAD_CHANNEL_NAME);
		} catch {
			return null;
		}
	}
	return reloadChannel;
}

export function postReloadSignal(path: string | null): void {
	const ch = getReloadChannel();
	if (!ch) return;
	try {
		ch.postMessage(path ? sanitizeSameOriginPath(path) : null);
	} catch {
	}
}

export function registerCrossTabHistoryRewind(hook: CrossTabHistoryRewindHook | null): void {
	crossTabHistoryRewindHook = hook;
}

function defaultCrossTabResetHistory(onReady: () => void): void {
	try {
		window.history.replaceState(null, '', '/');
	} catch {
	}
	onReady();
}

function navigateToSafePath(safePath: string): void {
	closeCachedKeyvalDb();
	if (typeof window.location.replace === 'function') {
		window.location.replace(safePath);
	} else {
		window.location.href = safePath;
	}
}

export function bindReloadBroadcastChannel(): void {
	if (reloadListenerBound) return;
	const ch = getReloadChannel();
	if (!ch) return;
	reloadListenerBound = true;
	try {
		ch.addEventListener('message', (ev: MessageEvent<unknown>) => {
			let hasStoredAccount = false;
			try {
				hasStoredAccount = window.localStorage.getItem('account') !== null;
			} catch {
				hasStoredAccount = false;
			}
			if (!hasStoredAccount && (ev.data === '/' || window.location.pathname !== '/')) {
				signingOutFlag = true;
			}
			const safePath = ev.data !== null && typeof ev.data === 'string' && ev.data.length > 0
				? sanitizeSameOriginPath(ev.data)
				: null;
			if (safePath === '/') {
				if (crossTabReloadInFlight) return;
				crossTabReloadInFlight = true;
				const runReset = crossTabHistoryRewindHook ?? defaultCrossTabResetHistory;
				try {
					runReset(() => {
						crossTabReloadInFlight = false;
						navigateToSafePath(safePath);
					});
				} catch {
					crossTabReloadInFlight = false;
					navigateToSafePath(safePath);
				}
			} else if (safePath) {
				navigateToSafePath(safePath);
			} else {
				closeCachedKeyvalDb();
				window.location.reload();
			}
		});
	} catch {
	}
}

export async function idbGet(key: IDBValidKey): Promise<any> {
	return await kvStore.get(key);
}

export async function idbSet(key: IDBValidKey, value: unknown): Promise<void> {
	await kvStore.set(key, value);
}

export async function idbDel(key: IDBValidKey): Promise<void> {
	await kvStore.del(key);
}

export async function idbClearKeyval(): Promise<void> {
	await kvStore.clear();
}
