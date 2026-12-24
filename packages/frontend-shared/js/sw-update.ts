/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

type SwAutoUpgradeWindow = Window & {
	__MISSKEY_SW_AUTO_UPGRADING__?: boolean;
	__MISSKEY_ON_SW_AUTO_UPGRADE__?: (cb: () => void) => void;
	__MISSKEY_TRY_COLD_BOOT_SW_UPGRADE__?: (detectedVersion: unknown) => boolean;
};

export function tryColdBootSwAutoUpgrade(detectedVersion: unknown): boolean {
	if (typeof window === 'undefined') return false;
	const win = window as SwAutoUpgradeWindow;
	if (win.__MISSKEY_SW_AUTO_UPGRADING__ === true) return true;
	if (typeof win.__MISSKEY_TRY_COLD_BOOT_SW_UPGRADE__ === 'function') {
		return Boolean(win.__MISSKEY_TRY_COLD_BOOT_SW_UPGRADE__(detectedVersion));
	}
	return false;
}

export function registerColdBootSwAutoUpgradeCleanup(cb: () => void): void {
	if (typeof window === 'undefined') return;
	const win = window as SwAutoUpgradeWindow;
	win.__MISSKEY_ON_SW_AUTO_UPGRADE__?.(cb);
}

export function watchAndPromoteMatchingWaitingSw(
	registration: ServiceWorkerRegistration | null | undefined,
	currentVersion: string,
): void {
	if (!registration || !currentVersion) return;
	const promote = (worker: ServiceWorker | null | undefined) => {
		if (!worker) return;
		try {
			worker.postMessage({ msg: 'skipWaitingIfSafe', version: currentVersion });
		} catch {
		}
	};
	if (registration.waiting) {
		promote(registration.waiting);
	}
	const watchWorker = (worker: ServiceWorker | null | undefined) => {
		if (!worker || typeof worker.addEventListener !== 'function') return;
		worker.addEventListener('statechange', () => {
			if (worker.state === 'installed') {
				promote(registration.waiting ?? worker);
			}
		});
	};
	if (registration.installing) {
		watchWorker(registration.installing);
	}
	if (typeof registration.addEventListener === 'function') {
		registration.addEventListener('updatefound', () => {
			watchWorker(registration.installing);
		});
	}
}

export function activateWaitingSwBeforeReload(
	runReload: () => void,
	timeoutMs = 300,
): void {
	if (
		typeof window === 'undefined'
		|| typeof navigator === 'undefined'
		|| !('serviceWorker' in navigator)
		|| !navigator.serviceWorker
		|| typeof navigator.serviceWorker.getRegistration !== 'function'
	) {
		runReload();
		return;
	}
	void navigator.serviceWorker.getRegistration().then((reg) => {
		const waiting = reg?.waiting;
		if (!waiting) {
			runReload();
			return;
		}
		let settled = false;
		let timerId: number | null = null;
		const finish = () => {
			if (settled) return;
			settled = true;
			if (timerId !== null) {
				window.clearTimeout(timerId);
				timerId = null;
			}
			if (typeof navigator.serviceWorker.removeEventListener === 'function') {
				navigator.serviceWorker.removeEventListener('controllerchange', finish);
			}
			runReload();
		};
		if (typeof navigator.serviceWorker.addEventListener === 'function') {
			navigator.serviceWorker.addEventListener('controllerchange', finish, { once: true });
		}
		timerId = window.setTimeout(finish, timeoutMs);
		try {
			waiting.postMessage({ msg: 'skipWaiting' });
		} catch {
			finish();
		}
	}).catch(() => {
		runReload();
	});
}
