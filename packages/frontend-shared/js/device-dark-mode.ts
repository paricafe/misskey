/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type NavigatorLike = {
	userAgent?: string;
	platform?: string;
	maxTouchPoints?: number;
};

export function isIOSWebKit(
	nav: NavigatorLike | null | undefined = typeof navigator !== 'undefined' ? navigator : undefined,
): boolean {
	if (!nav) return false;
	const ua = nav.userAgent ?? '';
	if (/iP(?:hone|ad|od)/.test(ua)) return true;
	return nav.platform === 'MacIntel' && (nav.maxTouchPoints ?? 0) > 1;
}

export function inferColorIsDark(raw: unknown): boolean | null {
	if (typeof raw !== 'string') return null;
	const s = raw.trim();
	let r = Number.NaN;
	let g = Number.NaN;
	let b = Number.NaN;
	const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(s);
	if (hex) {
		const h = hex[1]!;
		if (h.length === 3) {
			r = Number.parseInt(h[0]! + h[0]!, 16);
			g = Number.parseInt(h[1]! + h[1]!, 16);
			b = Number.parseInt(h[2]! + h[2]!, 16);
		} else {
			r = Number.parseInt(h.slice(0, 2), 16);
			g = Number.parseInt(h.slice(2, 4), 16);
			b = Number.parseInt(h.slice(4, 6), 16);
		}
	} else {
		const rgb = /^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)/i.exec(s);
		if (rgb) {
			r = Number.parseFloat(rgb[1]!);
			g = Number.parseFloat(rgb[2]!);
			b = Number.parseFloat(rgb[3]!);
		}
	}
	if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return null;
	return (0.2126 * r + 0.7152 * g + 0.0722 * b) < 128;
}

export function resolveInitialSyncedDarkMode(opts: {
	prefersDark: boolean;
	storedDarkHint: boolean | null;
	isIOS?: boolean;
}): { darkMode: boolean; holdInitialDarkForIOSSettle: boolean } {
	if (opts.prefersDark) {
		return { darkMode: true, holdInitialDarkForIOSSettle: false };
	}
	// Fresh iOS WebContent processes can report matchMedia('(prefers-color-scheme: dark)').matches === false
	// until UIProcess delivers the initial dark UITraitCollection over IPC.
	if ((opts.isIOS ?? isIOSWebKit()) && opts.storedDarkHint === true) {
		return { darkMode: true, holdInitialDarkForIOSSettle: true };
	}
	return { darkMode: false, holdInitialDarkForIOSSettle: false };
}

export type DeviceDarkModeObserverOptions = {
	isEnabled: () => boolean;
	getCurrentDarkMode: () => boolean;
	onApply: (darkMode: boolean, meta: { animate: boolean }) => void;
	onCancelPending?: () => void;
	mediaQuery?: MediaQueryList | null;
	holdInitialDarkForIOSSettle?: boolean;
	settleDelayMs?: number;
	resumeGuardMs?: number;
};

export type DeviceDarkModeController = {
	syncNow: (animate?: boolean) => void;
	dispose: () => void;
};

export function observeDeviceDarkMode(opts: DeviceDarkModeObserverOptions): DeviceDarkModeController {
	if (typeof window === 'undefined') {
		return {
			syncNow: () => {},
			dispose: () => {},
		};
	}

	const doc = window.document;
	const mql = opts.mediaQuery !== undefined
		? opts.mediaQuery
		: (typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null);
	const settleDelayMs = opts.settleDelayMs ?? 160;
	const resumeGuardMs = opts.resumeGuardMs ?? 400;

	const isDocumentHidden = () => doc.visibilityState === 'hidden' || Boolean(doc.hidden);
	const isSplashVisible = () => doc.getElementById('splash') != null;

	let isBlurred = false;
	let lastBackgroundOrBlurAt = isDocumentHidden() ? Date.now() : 0;
	let initialHoldPending = Boolean(opts.holdInitialDarkForIOSSettle && mql && !mql.matches);
	let settleTimer: number | null = null;
	let loadFallbackTimer: number | null = null;
	let loadListenerCleanup: (() => void) | null = null;
	let settleRaf: number | null = null;

	const clearSettleWork = () => {
		if (settleTimer != null) {
			window.clearTimeout(settleTimer);
			settleTimer = null;
		}
		if (loadFallbackTimer != null) {
			window.clearTimeout(loadFallbackTimer);
			loadFallbackTimer = null;
		}
		if (settleRaf != null && typeof window.cancelAnimationFrame === 'function') {
			window.cancelAnimationFrame(settleRaf);
			settleRaf = null;
		}
		if (loadListenerCleanup) {
			loadListenerCleanup();
			loadListenerCleanup = null;
		}
	};

	const scheduleSettle = (delayMs = settleDelayMs) => {
		clearSettleWork();
		settleTimer = window.setTimeout(() => {
			settleTimer = null;
			if (isDocumentHidden()) return;
			initialHoldPending = false;
			if (!opts.isEnabled() || !mql) return;
			const liveDark = Boolean(mql.matches);
			if (opts.getCurrentDarkMode() === liveDark) {
				opts.onCancelPending?.();
				return;
			}
			opts.onApply(liveDark, { animate: false });
		}, delayMs);
	};

	const scheduleInitialHoldSettle = () => {
		if (!initialHoldPending || isDocumentHidden()) return;
		const queueAfterPaint = () => {
			loadListenerCleanup?.();
			loadListenerCleanup = null;
			if (loadFallbackTimer != null) {
				window.clearTimeout(loadFallbackTimer);
				loadFallbackTimer = null;
			}
			if (!initialHoldPending || isDocumentHidden()) return;
			if (typeof window.requestAnimationFrame === 'function') {
				settleRaf = window.requestAnimationFrame(() => {
					settleRaf = null;
					if (!initialHoldPending || isDocumentHidden()) return;
					scheduleSettle(settleDelayMs);
				});
			} else {
				scheduleSettle(settleDelayMs);
			}
		};

		if (doc.readyState === 'complete') {
			queueAfterPaint();
			return;
		}
		const onLoad = () => queueAfterPaint();
		window.addEventListener('load', onLoad, { once: true });
		loadListenerCleanup = () => window.removeEventListener('load', onLoad);
		loadFallbackTimer = window.setTimeout(queueAfterPaint, 400);
	};

	// iOS UIKit captures both light and dark multitasking snapshots when backgrounding by temporarily
	// overriding WKWebView's UITraitCollection, firing prefers-color-scheme changes across suspend/resume.
	const onMediaChange = (ev: MediaQueryList | MediaQueryListEvent) => {
		if (!opts.isEnabled()) {
			initialHoldPending = false;
			clearSettleWork();
			opts.onCancelPending?.();
			return;
		}
		if (isDocumentHidden()) {
			clearSettleWork();
			lastBackgroundOrBlurAt = Date.now();
			opts.onCancelPending?.();
			return;
		}
		const nextDark = Boolean(ev.matches);
		if (initialHoldPending && nextDark) {
			initialHoldPending = false;
			clearSettleWork();
			if (opts.getCurrentDarkMode() === true) {
				opts.onCancelPending?.();
				return;
			}
		}
		const inTransitionWindow = isBlurred
			|| initialHoldPending
			|| (lastBackgroundOrBlurAt > 0 && Date.now() - lastBackgroundOrBlurAt < resumeGuardMs);
		if (inTransitionWindow) {
			scheduleSettle(settleDelayMs);
			return;
		}
		clearSettleWork();
		if (opts.getCurrentDarkMode() === nextDark) {
			opts.onCancelPending?.();
			return;
		}
		opts.onApply(nextDark, { animate: !isSplashVisible() });
	};

	const onVisibilityChange = () => {
		if (isDocumentHidden()) {
			clearSettleWork();
			lastBackgroundOrBlurAt = Date.now();
			opts.onCancelPending?.();
			return;
		}
		lastBackgroundOrBlurAt = Date.now();
		if (opts.isEnabled()) {
			scheduleSettle(settleDelayMs);
		}
	};

	const onPageHide = () => {
		isBlurred = true;
		lastBackgroundOrBlurAt = Date.now();
		clearSettleWork();
		opts.onCancelPending?.();
	};

	const onPageShow = (ev: PageTransitionEvent) => {
		const shouldSettle = ev.persisted || isBlurred || lastBackgroundOrBlurAt > 0 || initialHoldPending;
		isBlurred = false;
		if (shouldSettle) {
			lastBackgroundOrBlurAt = Date.now();
			if (opts.isEnabled() && !isDocumentHidden()) {
				scheduleSettle(settleDelayMs);
			}
		}
	};

	const onWindowBlur = () => {
		isBlurred = true;
		lastBackgroundOrBlurAt = Date.now();
	};

	const onWindowFocus = () => {
		const wasTransitioning = isBlurred || lastBackgroundOrBlurAt > 0;
		isBlurred = false;
		if (wasTransitioning) {
			lastBackgroundOrBlurAt = Date.now();
			if (opts.isEnabled() && !isDocumentHidden()) {
				scheduleSettle(settleDelayMs);
			}
		}
	};

	mql?.addEventListener('change', onMediaChange);
	doc.addEventListener('visibilitychange', onVisibilityChange);
	window.addEventListener('pagehide', onPageHide);
	window.addEventListener('pageshow', onPageShow);
	window.addEventListener('blur', onWindowBlur);
	window.addEventListener('focus', onWindowFocus);

	if (initialHoldPending) {
		scheduleInitialHoldSettle();
	}

	return {
		syncNow: (animate = true) => {
			initialHoldPending = false;
			clearSettleWork();
			if (!opts.isEnabled() || !mql || isDocumentHidden()) return;
			const liveDark = Boolean(mql.matches);
			if (opts.getCurrentDarkMode() === liveDark) {
				opts.onCancelPending?.();
				return;
			}
			opts.onApply(liveDark, { animate: animate && !isSplashVisible() });
		},
		dispose: () => {
			initialHoldPending = false;
			clearSettleWork();
			mql?.removeEventListener('change', onMediaChange);
			doc.removeEventListener('visibilitychange', onVisibilityChange);
			window.removeEventListener('pagehide', onPageHide);
			window.removeEventListener('pageshow', onPageShow);
			window.removeEventListener('blur', onWindowBlur);
			window.removeEventListener('focus', onWindowFocus);
		},
	};
}
