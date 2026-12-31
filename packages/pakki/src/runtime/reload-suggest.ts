/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useSyncExternalStore } from 'react';
import { BOOT_CHECK_TIMEOUT_MS, fetchJsonWithRetry } from '@@/js/network.js';
import { recordApiResponseParseFailure, recordPreloadRecovery } from '@@/js/telemetry/index.js';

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

export function watchModuleLoadFailures(
	version: string,
	options?: { isMounted?: () => boolean },
): () => void {
	const controller = new AbortController();
	let checking = false;
	const checkVersion = async (event: Event) => {
		const mountedAtError = options?.isMounted ? options.isMounted() : true;
		if (!mountedAtError) {
			event.preventDefault();
		}
		if (checking || (mountedAtError && reloadSuggested === 'version')) return;
		checking = true;
		try {
			const { res: response, parsed } = await fetchJsonWithRetry(
				'/api/meta',
				{
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ detail: false }),
					cache: 'no-store',
					credentials: 'omit',
					signal: controller.signal,
				},
				{
					timeoutMs: BOOT_CHECK_TIMEOUT_MS,
					retryable: false,
					fetchImpl: (input, init) => window.fetch(input, init),
				},
			);
			if (!response.ok) {
				if (parsed.kind === 'invalid-json') {
					recordApiResponseParseFailure('meta', response.status, 'invalid_json');
				}
				return;
			}
			if (parsed.kind !== 'json') {
				recordApiResponseParseFailure('meta', response.status, 'invalid_json');
				throw new SyntaxError('Invalid JSON response from /api/meta');
			}
			const meta = parsed.data as { version?: unknown } | null;
			if (!controller.signal.aborted && typeof meta?.version === 'string' && meta.version.trim() && meta.version !== version) {
				const mountedNow = options?.isMounted ? options.isMounted() : true;
				if (!mountedNow) {
					const key = 'misskey_preload_reload_at';
					const now = Date.now();
					try {
						const last = Number.parseInt(window.sessionStorage.getItem(key) || '0', 10);
						if (!Number.isFinite(last) || last <= 0 || now - last >= 60000) {
							window.sessionStorage.setItem(key, String(now));
							recordPreloadRecovery({ persistForReload: true });
							const swController = window.navigator?.serviceWorker?.controller;
							if (swController) {
								try {
									swController.postMessage({ msg: 'evictAppShell' });
								} catch {
								}
								const target = new URL(window.location.href);
								target.searchParams.set('__mk_sw_bypass', '1');
								window.location.replace(target.toString());
							} else {
								window.location.reload();
							}
						}
					} catch {
					}
				} else {
					recordPreloadRecovery();
					suggestReload('version');
				}
			}
		} catch (error) {
			if (!controller.signal.aborted) console.warn('[pakki] Failed to check client version', error);
		} finally {
			checking = false;
		}
	};
	const listener = (event: Event) => {
		void checkVersion(event);
	};
	window.addEventListener('vite:preloadError', listener);
	return () => {
		window.removeEventListener('vite:preloadError', listener);
		controller.abort();
	};
}
