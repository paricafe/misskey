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
	if (hex && hex[1]) {
		const h = hex[1];
		if (h.length === 3) {
			const c0 = h.charAt(0);
			const c1 = h.charAt(1);
			const c2 = h.charAt(2);
			r = Number.parseInt(c0 + c0, 16);
			g = Number.parseInt(c1 + c1, 16);
			b = Number.parseInt(c2 + c2, 16);
		} else {
			r = Number.parseInt(h.slice(0, 2), 16);
			g = Number.parseInt(h.slice(2, 4), 16);
			b = Number.parseInt(h.slice(4, 6), 16);
		}
	} else {
		const rgb = /^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)/i.exec(s);
		if (rgb && rgb[1] && rgb[2] && rgb[3]) {
			r = Number.parseFloat(rgb[1]);
			g = Number.parseFloat(rgb[2]);
			b = Number.parseFloat(rgb[3]);
		}
	}
	if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return null;
	return (0.2126 * r + 0.7152 * g + 0.0722 * b) < 128;
}

export type DeviceDarkModeObserverOptions = {
	isEnabled: () => boolean;
	getCurrentDarkMode: () => boolean;
	onApply: (darkMode: boolean, meta: { animate: boolean }) => void;
	onCancelPending?: () => void;
	mediaQuery?: MediaQueryList | null;
	isIOSStandalone?: boolean;
	inAppDarkConfirmMs?: number;
	inAppLightConfirmMs?: number;
	resumeDarkConfirmMs?: number;
	resumeLightConfirmMs?: number;
};

export type DeviceDarkModeController = {
	syncNow: (animate?: boolean) => void;
	dispose: () => void;
};

const RESUME_CONTEXT_WINDOW_MS = 700;
const POST_RESUME_NO_ANIMATE_MS = 1600;
const SUSPENSION_OVERSHOOT_MS = 250;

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
	const inAppDarkConfirmMs = opts.inAppDarkConfirmMs ?? 180;
	const inAppLightConfirmMs = opts.inAppLightConfirmMs ?? 320;
	const resumeDarkConfirmMs = opts.resumeDarkConfirmMs ?? 80;
	const resumeLightConfirmMs = opts.resumeLightConfirmMs ?? 480;

	const isDocumentHidden = () => doc.visibilityState === 'hidden' || Boolean(doc.hidden);
	const isSplashVisible = () => doc.getElementById('splash') != null;

	let lastResumeAt = 0;
	let confirmTimer: number | null = null;
	let confirmRaf: number | null = null;
	let pendingTargetDark: boolean | null = null;
	let pendingPhase: 'in-app' | 'resume' | null = null;

	const clearPendingWork = () => {
		if (confirmTimer != null) {
			window.clearTimeout(confirmTimer);
			confirmTimer = null;
		}
		if (confirmRaf != null) {
			window.cancelAnimationFrame(confirmRaf);
			confirmRaf = null;
		}
		pendingTargetDark = null;
		pendingPhase = null;
	};

	// iOS standalone Web.app captures dual Light/Dark App Switcher snapshots on backgrounding by
	// briefly overriding WKWebView's UITraitCollection just before visibilityState becomes 'hidden',
	// and can lag at .light across the ~350-420ms spring animation until sceneDidBecomeActive.
	const schedulePWAConfirm = (phase: 'in-app' | 'resume') => {
		if (!isStandalone || !opts.isEnabled() || !mql || isDocumentHidden()) {
			clearPendingWork();
			return;
		}
		const targetDark = Boolean(mql.matches);
		if (targetDark === opts.getCurrentDarkMode()) {
			clearPendingWork();
			opts.onCancelPending?.();
			return;
		}
		if ((confirmTimer != null || confirmRaf != null) && pendingTargetDark === targetDark && pendingPhase === phase) {
			return;
		}
		clearPendingWork();
		pendingTargetDark = targetDark;
		pendingPhase = phase;
		const delayMs = phase === 'resume'
			? (targetDark ? resumeDarkConfirmMs : resumeLightConfirmMs)
			: (targetDark ? inAppDarkConfirmMs : inAppLightConfirmMs);
		const scheduledWallAt = Date.now();

		confirmTimer = window.setTimeout(() => {
			confirmTimer = null;
			if (!opts.isEnabled() || isDocumentHidden()) {
				clearPendingWork();
				return;
			}
			// If WebContent was frozen by the iOS kernel mid-timer while entering background,
			// discard the pre-suspension timer and re-verify under the post-resume window.
			if (phase === 'in-app' && Date.now() - scheduledWallAt > delayMs + SUSPENSION_OVERSHOOT_MS) {
				clearPendingWork();
				lastResumeAt = Date.now();
				schedulePWAConfirm('resume');
				return;
			}
			const commit = () => {
				confirmRaf = null;
				pendingTargetDark = null;
				pendingPhase = null;
				if (!opts.isEnabled() || isDocumentHidden()) return;
				const liveDark = Boolean(mql.matches);
				if (opts.getCurrentDarkMode() === liveDark) {
					opts.onCancelPending?.();
					return;
				}
				const suppressAnimate = phase === 'resume'
					|| isSplashVisible()
					|| (lastResumeAt > 0 && Date.now() - lastResumeAt < POST_RESUME_NO_ANIMATE_MS);
				opts.onApply(liveDark, { animate: !suppressAnimate });
			};
			confirmRaf = window.requestAnimationFrame(commit);
		}, delayMs);
	};

	const onMediaChange = (ev: MediaQueryList | MediaQueryListEvent) => {
		if (!opts.isEnabled()) {
			clearPendingWork();
			opts.onCancelPending?.();
			return;
		}
		if (isDocumentHidden()) {
			clearPendingWork();
			opts.onCancelPending?.();
			return;
		}

		const nextDark = Boolean(ev.matches);
		if (!isStandalone) {
			clearPendingWork();
			if (opts.getCurrentDarkMode() === nextDark) {
				opts.onCancelPending?.();
				return;
			}
			opts.onApply(nextDark, { animate: !isSplashVisible() });
			return;
		}

		if (opts.getCurrentDarkMode() === nextDark) {
			clearPendingWork();
			opts.onCancelPending?.();
			return;
		}

		const inResumeContext = lastResumeAt > 0 && Date.now() - lastResumeAt < RESUME_CONTEXT_WINDOW_MS;
		schedulePWAConfirm(inResumeContext ? 'resume' : 'in-app');
	};

	const onVisibilityChange = () => {
		if (isDocumentHidden()) {
			clearPendingWork();
			opts.onCancelPending?.();
			return;
		}
		lastResumeAt = Date.now();
		if (!opts.isEnabled() || !mql) return;
		if (!isStandalone) {
			const liveDark = Boolean(mql.matches);
			if (opts.getCurrentDarkMode() !== liveDark) {
				opts.onApply(liveDark, { animate: false });
			}
			return;
		}
		schedulePWAConfirm('resume');
	};

	const onPageHide = () => {
		clearPendingWork();
		opts.onCancelPending?.();
	};

	const onPageShow = (ev: PageTransitionEvent) => {
		if (!isStandalone && !ev.persisted) return;
		if (ev.persisted) {
			lastResumeAt = Date.now();
		}
		if (!opts.isEnabled() || !mql || isDocumentHidden()) return;
		if (!isStandalone) {
			const liveDark = Boolean(mql.matches);
			if (opts.getCurrentDarkMode() !== liveDark) {
				opts.onApply(liveDark, { animate: false });
			}
			return;
		}
		const inResumeContext = ev.persisted || (lastResumeAt > 0 && Date.now() - lastResumeAt < RESUME_CONTEXT_WINDOW_MS);
		schedulePWAConfirm(inResumeContext ? 'resume' : 'in-app');
	};

	mql?.addEventListener('change', onMediaChange);
	doc.addEventListener('visibilitychange', onVisibilityChange);
	window.addEventListener('pagehide', onPageHide);
	window.addEventListener('pageshow', onPageShow);

	return {
		syncNow: (animate = true) => {
			clearPendingWork();
			if (!opts.isEnabled() || !mql || isDocumentHidden()) return;
			const liveDark = Boolean(mql.matches);
			if (opts.getCurrentDarkMode() === liveDark) {
				opts.onCancelPending?.();
				return;
			}
			opts.onApply(liveDark, { animate: animate && !isSplashVisible() });
		},
		dispose: () => {
			clearPendingWork();
			mql?.removeEventListener('change', onMediaChange);
			doc.removeEventListener('visibilitychange', onVisibilityChange);
			window.removeEventListener('pagehide', onPageHide);
			window.removeEventListener('pageshow', onPageShow);
		},
	};
}
