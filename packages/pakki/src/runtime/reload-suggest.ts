/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useSyncExternalStore } from 'react';
import { BOOT_CHECK_TIMEOUT_MS, fetchWithTimeout } from '@@/js/network.js';

type ReloadReason = 'settings' | 'version';
let reloadSuggested: ReloadReason | null = null;
const listeners = new Set<() => void>();

export function suggestReload(
	reason: ReloadReason = 'settings',
	options?: { evictShell?: boolean },
): void {
	if (reloadSuggested === reason || reloadSuggested === 'version') return;
	if (reason === 'version' && options?.evictShell !== false) {
		try {
			window.navigator?.serviceWorker?.controller?.postMessage({ msg: 'evictAppShell' });
		} catch {
		}
	}
	reloadSuggested = reason;
	for (const fn of [...listeners]) fn();
}

export function dismissReloadSuggestion(): void {
	if (!reloadSuggested) return;
	reloadSuggested = null;
	for (const fn of [...listeners]) fn();
}

export function getReloadSuggested(): ReloadReason | null {
	return reloadSuggested;
}

export function subscribeReloadSuggest(listener: () => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function useReloadSuggested(): ReloadReason | null {
	return useSyncExternalStore(subscribeReloadSuggest, getReloadSuggested, getReloadSuggested);
}

export function watchModuleLoadFailures(version: string): () => void {
	const controller = new AbortController();
	let checking = false;
	const checkVersion = async () => {
		if (checking || reloadSuggested === 'version') return;
		checking = true;
		try {
			const response = await fetchWithTimeout(
				'/api/meta',
				{
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ detail: false }),
					cache: 'no-store',
					credentials: 'omit',
					signal: controller.signal,
				},
				BOOT_CHECK_TIMEOUT_MS,
				(input, init) => window.fetch(input, init),
			);
			if (!response.ok) return;
			const meta = await response.json();
			if (!controller.signal.aborted && typeof meta?.version === 'string' && meta.version.trim() && meta.version !== version) {
				suggestReload('version');
			}
		} catch (error) {
			if (!controller.signal.aborted) console.warn('[pakki] Failed to check client version', error);
		} finally {
			checking = false;
		}
	};
	window.addEventListener('vite:preloadError', checkVersion);
	return () => {
		window.removeEventListener('vite:preloadError', checkVersion);
		controller.abort();
	};
}
