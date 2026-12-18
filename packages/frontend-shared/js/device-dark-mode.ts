/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type StandaloneNavigatorLike = {
	userAgent?: string;
	platform?: string;
	maxTouchPoints?: number;
	standalone?: boolean;
};

export function isIOSWebKit(
	nav: StandaloneNavigatorLike | null | undefined = typeof navigator !== 'undefined' ? (navigator as StandaloneNavigatorLike) : undefined,
): boolean {
	if (!nav) return false;
	const ua = nav.userAgent ?? '';
	if (/iP(?:hone|ad|od)/.test(ua)) return true;
	return nav.platform === 'MacIntel' && (nav.maxTouchPoints ?? 0) > 1;
}

export function isIOSStandalonePWA(
	nav: StandaloneNavigatorLike | null | undefined = typeof navigator !== 'undefined' ? (navigator as StandaloneNavigatorLike) : undefined,
	win: Pick<Window, 'matchMedia'> | null | undefined = typeof window !== 'undefined' ? window : undefined,
): boolean {
	if (!nav) return false;
	if (nav.standalone === true) return true;
	if (!isIOSWebKit(nav)) return false;
	return Boolean(win && typeof win.matchMedia === 'function' && win.matchMedia('(display-mode: standalone)').matches);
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
	isIOSStandalone?: boolean;
}): { darkMode: boolean; holdInitialDarkForPWASettle: boolean } {
	if (opts.prefersDark) {
		return { darkMode: true, holdInitialDarkForPWASettle: false };
	}
	// iOS standalone PWA (Web.app) spawns WebContent with matchMedia('(prefers-color-scheme: dark)').matches === false
	// until the UIWindowScene finishes connecting its UITraitCollection (~300-900ms into launch).
	if ((opts.isIOSStandalone ?? isIOSStandalonePWA()) && opts.storedDarkHint === true) {
		return { darkMode: true, holdInitialDarkForPWASettle: true };
	}
	return { darkMode: false, holdInitialDarkForPWASettle: false };
}

export type DeviceDarkModeObserverOptions = {
	isEnabled: () => boolean;
	getCurrentDarkMode: () => boolean;
	onApply: (darkMode: boolean, meta: { animate: boolean }) => void;
	onCancelPending?: () => void;
	mediaQuery?: MediaQueryList | null;
	isIOSStandalone?: boolean;
	holdInitialDarkForPWASettle?: boolean;
	pwaStabilityMs?: number;
};

export type DeviceDarkModeController = {
	syncNow: (animate?: boolean) => void;
	dispose: () => void;
};

const BOOT_FAST_DARK_CATCHUP_MS = 3000;
const POST_TRANSITION_NO_ANIMATE_MS = 4000;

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
	const isStandalone = opts.isIOSStandalone ?? isIOSStandalonePWA();
	const pwaStabilityMs = opts.pwaStabilityMs ?? 1600;
	const createdAt = Date.now();

	const isDocumentHidden = () => doc.visibilityState === 'hidden' || Boolean(doc.hidden);
	const isSplashVisible = () => doc.getElementById('splash') != null;

	let userInteractedSinceHideOrBlur = false;
	let lastLifecycleTransitionAt = isDocumentHidden() ? createdAt : 0;
	let initialHoldPending = Boolean(isStandalone && opts.holdInitialDarkForPWASettle && mql && !mql.matches);
	const startedUnheldLightInPWA = Boolean(isStandalone && !opts.holdInitialDarkForPWASettle && !opts.getCurrentDarkMode());
	let stabilityTimer: number | null = null;
	let loadListenerCleanup: (() => void) | null = null;

	const isForegroundActive = () => {
		if (isDocumentHidden()) return false;
		const focused = typeof doc.hasFocus === 'function' ? doc.hasFocus() : true;
		return focused || userInteractedSinceHideOrBlur;
	};

	const clearStabilityWork = () => {
		if (stabilityTimer != null) {
			window.clearTimeout(stabilityTimer);
			stabilityTimer = null;
		}
		if (loadListenerCleanup) {
			loadListenerCleanup();
			loadListenerCleanup = null;
		}
	};

	// In iOS standalone Web.app, entering/leaving the multitasking switcher temporarily flips
	// WKWebView's UITraitUserInterfaceStyle to .light (and keeps matchMedia === false across the
	// ~400-800ms spring resume animation). Require uninterrupted active foreground stability before
	// accepting an OS appearance flip in iOS PWA.
	const schedulePWAStabilityCheck = (waitForLoad = false) => {
		clearStabilityWork();
		if (!isStandalone || !opts.isEnabled() || !mql) return;

		const startTimerIfActive = () => {
			loadListenerCleanup?.();
			loadListenerCleanup = null;
			if (!opts.isEnabled() || !mql || !isForegroundActive()) return;
			if (Boolean(mql.matches) === opts.getCurrentDarkMode()) {
				initialHoldPending = false;
				opts.onCancelPending?.();
				return;
			}
			stabilityTimer = window.setTimeout(() => {
				stabilityTimer = null;
				if (!opts.isEnabled() || !mql || !isForegroundActive()) return;
				const liveDark = Boolean(mql.matches);
				initialHoldPending = false;
				if (opts.getCurrentDarkMode() === liveDark) {
					opts.onCancelPending?.();
					return;
				}
				const nearTransition = isSplashVisible()
					|| (lastLifecycleTransitionAt > 0 && Date.now() - lastLifecycleTransitionAt < POST_TRANSITION_NO_ANIMATE_MS);
				opts.onApply(liveDark, { animate: !nearTransition });
			}, pwaStabilityMs);
		};

		if (waitForLoad && doc.readyState !== 'complete') {
			const onLoad = () => startTimerIfActive();
			window.addEventListener('load', onLoad, { once: true });
			loadListenerCleanup = () => window.removeEventListener('load', onLoad);
			return;
		}
		startTimerIfActive();
	};

	const onMediaChange = (ev: MediaQueryList | MediaQueryListEvent) => {
		if (!opts.isEnabled()) {
			initialHoldPending = false;
			clearStabilityWork();
			opts.onCancelPending?.();
			return;
		}
		if (isDocumentHidden()) {
			clearStabilityWork();
			lastLifecycleTransitionAt = Date.now();
			opts.onCancelPending?.();
			return;
		}

		const nextDark = Boolean(ev.matches);
		if (!isStandalone) {
			clearStabilityWork();
			if (opts.getCurrentDarkMode() === nextDark) {
				opts.onCancelPending?.();
				return;
			}
			opts.onApply(nextDark, { animate: !isSplashVisible() });
			return;
		}

		if (initialHoldPending && nextDark) {
			initialHoldPending = false;
			clearStabilityWork();
			if (opts.getCurrentDarkMode() === true) {
				opts.onCancelPending?.();
				return;
			}
		}

		// First-ever iOS PWA cold launch in dark mode (no prior dark cache): WebKit's uninitialized
		// default is always false (never true), so an early false -> true event is the real OS dark trait.
		if (
			startedUnheldLightInPWA
			&& nextDark
			&& !opts.getCurrentDarkMode()
			&& Date.now() - createdAt < BOOT_FAST_DARK_CATCHUP_MS
		) {
			clearStabilityWork();
			opts.onApply(true, { animate: false });
			return;
		}

		if (opts.getCurrentDarkMode() === nextDark) {
			initialHoldPending = false;
			clearStabilityWork();
			opts.onCancelPending?.();
			return;
		}

		schedulePWAStabilityCheck(initialHoldPending);
	};

	const onVisibilityChange = () => {
		if (isDocumentHidden()) {
			userInteractedSinceHideOrBlur = false;
			lastLifecycleTransitionAt = Date.now();
			clearStabilityWork();
			opts.onCancelPending?.();
			return;
		}
		lastLifecycleTransitionAt = Date.now();
		if (!opts.isEnabled() || !mql) return;
		if (!isStandalone) {
			const liveDark = Boolean(mql.matches);
			if (opts.getCurrentDarkMode() !== liveDark) {
				opts.onApply(liveDark, { animate: false });
			}
			return;
		}
		if (Boolean(mql.matches) !== opts.getCurrentDarkMode() || initialHoldPending) {
			schedulePWAStabilityCheck(initialHoldPending);
		}
	};

	const onPageHide = () => {
		userInteractedSinceHideOrBlur = false;
		lastLifecycleTransitionAt = Date.now();
		clearStabilityWork();
		opts.onCancelPending?.();
	};

	const onPageShow = (ev: PageTransitionEvent) => {
		if (!isStandalone && !ev.persisted) return;
		lastLifecycleTransitionAt = Date.now();
		if (!opts.isEnabled() || !mql || isDocumentHidden()) return;
		if (!isStandalone) {
			const liveDark = Boolean(mql.matches);
			if (opts.getCurrentDarkMode() !== liveDark) {
				opts.onApply(liveDark, { animate: false });
			}
			return;
		}
		if (Boolean(mql.matches) !== opts.getCurrentDarkMode() || initialHoldPending) {
			schedulePWAStabilityCheck(initialHoldPending);
		}
	};

	const onWindowBlur = () => {
		userInteractedSinceHideOrBlur = false;
		lastLifecycleTransitionAt = Date.now();
		if (isStandalone) {
			clearStabilityWork();
			opts.onCancelPending?.();
		}
	};

	const onWindowFocus = () => {
		userInteractedSinceHideOrBlur = true;
		lastLifecycleTransitionAt = Date.now();
		if (isStandalone && opts.isEnabled() && mql && (Boolean(mql.matches) !== opts.getCurrentDarkMode() || initialHoldPending)) {
			schedulePWAStabilityCheck(initialHoldPending);
		}
	};

	const onUserInteraction = () => {
		if (userInteractedSinceHideOrBlur || isDocumentHidden()) return;
		userInteractedSinceHideOrBlur = true;
		if (isStandalone && stabilityTimer == null && opts.isEnabled() && mql && (Boolean(mql.matches) !== opts.getCurrentDarkMode() || initialHoldPending)) {
			schedulePWAStabilityCheck(initialHoldPending);
		}
	};

	mql?.addEventListener('change', onMediaChange);
	doc.addEventListener('visibilitychange', onVisibilityChange);
	window.addEventListener('pagehide', onPageHide);
	window.addEventListener('pageshow', onPageShow);
	window.addEventListener('blur', onWindowBlur);
	window.addEventListener('focus', onWindowFocus);
	if (isStandalone) {
		window.addEventListener('touchstart', onUserInteraction, { passive: true });
		window.addEventListener('pointerdown', onUserInteraction, { passive: true });
	}

	if (initialHoldPending) {
		schedulePWAStabilityCheck(true);
	}

	return {
		syncNow: (animate = true) => {
			initialHoldPending = false;
			clearStabilityWork();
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
			clearStabilityWork();
			mql?.removeEventListener('change', onMediaChange);
			doc.removeEventListener('visibilitychange', onVisibilityChange);
			window.removeEventListener('pagehide', onPageHide);
			window.removeEventListener('pageshow', onPageShow);
			window.removeEventListener('blur', onWindowBlur);
			window.removeEventListener('focus', onWindowFocus);
			if (isStandalone) {
				window.removeEventListener('touchstart', onUserInteraction);
				window.removeEventListener('pointerdown', onUserInteraction);
			}
		},
	};
}
