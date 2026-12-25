/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const SPLASH_HANDOFF_MAX_WAIT_MS = 1_200;

export type SplashHandoffOptions = {
	awaitBootSettled: boolean;
	isBootSettled: () => boolean;
	onBootSettled: (listener: () => void) => () => void;
	onDismiss: () => void;
	maxWaitMs?: number;
	requestFrame?: (cb: () => void) => void;
	setTimer?: (cb: () => void, ms: number) => unknown;
	clearTimer?: (handle: unknown) => void;
};

function defaultRequestFrame(cb: () => void): void {
	if (typeof window !== 'undefined' && window.document?.visibilityState === 'hidden') {
		cb();
		return;
	}
	if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
		window.requestAnimationFrame(() => cb());
		return;
	}
	cb();
}

export function scheduleSplashHandoff(opts: SplashHandoffOptions): () => void {
	if (!opts.awaitBootSettled || opts.isBootSettled()) {
		opts.onDismiss();
		return () => {};
	}
	const maxWaitMs = opts.maxWaitMs ?? SPLASH_HANDOFF_MAX_WAIT_MS;
	const requestFrame = opts.requestFrame ?? defaultRequestFrame;
	const setTimer = opts.setTimer ?? ((cb: () => void, ms: number) => globalThis.setTimeout(cb, ms));
	const clearTimer = opts.clearTimer ?? ((handle: unknown) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>));

	let dismissed = false;
	let frameRequested = false;
	let timerHandle: unknown = null;
	let detachSettled: () => void = () => {};

	const finish = () => {
		if (dismissed) return;
		dismissed = true;
		if (timerHandle !== null) {
			clearTimer(timerHandle);
			timerHandle = null;
		}
		detachSettled();
		opts.onDismiss();
	};

	timerHandle = setTimer(finish, maxWaitMs);
	detachSettled = opts.onBootSettled(() => {
		if (dismissed || frameRequested) return;
		frameRequested = true;
		requestFrame(finish);
	});

	return () => {
		if (dismissed) return;
		dismissed = true;
		if (timerHandle !== null) {
			clearTimer(timerHandle);
			timerHandle = null;
		}
		detachSettled();
	};
}

export async function requestSwBootShellWarmup(): Promise<void> {
	if (typeof window === 'undefined' || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
		return;
	}
	if (window.document?.querySelector('meta[name="mk-sw-shell"]')) {
		return;
	}
	let worker = navigator.serviceWorker.controller ?? null;
	if (!worker && navigator.serviceWorker.ready) {
		let timeoutId: ReturnType<typeof setTimeout> | null = null;
		try {
			const registration = await Promise.race([
				navigator.serviceWorker.ready,
				new Promise<null>((resolve) => {
					timeoutId = globalThis.setTimeout(() => resolve(null), 3_000);
				}),
			]);
			worker = registration?.active ?? null;
		} catch {
			worker = null;
		} finally {
			if (timeoutId !== null) {
				globalThis.clearTimeout(timeoutId);
			}
		}
	}
	if (!worker) return;
	try {
		worker.postMessage({ msg: 'warmBootShell' });
	} catch {
	}
}
