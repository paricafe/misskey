/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export interface BeforeInstallPromptEvent extends Event {
	readonly platforms: string[];
	readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
	prompt(): Promise<void>;
}

export type PwaInstallMode =
	| 'native'
	| 'ios-safari'
	| 'ios-other'
	| 'android-manual'
	| 'in-app-browser'
	| 'desktop-or-installed';

export type PwaInstallState = {
	showInstallButton: boolean;
	mode: PwaInstallMode;
	isIos: boolean;
	isIpad: boolean;
	isInAppBrowser: boolean;
	hasNativePrompt: boolean;
	isInstalled: boolean;
};

export type PwaInstallEnv = {
	userAgent?: string;
	platform?: string;
	maxTouchPoints?: number;
	userAgentDataMobile?: boolean;
	standalone?: boolean;
	referrer?: string;
	matchMedia?: (query: string) => boolean;
	hasNativePrompt?: boolean;
};

type InstallPromptWindow = Window & {
	__mkDeferredInstallPrompt?: BeforeInstallPromptEvent | null;
};

const IN_APP_BROWSER_RE = /MicroMessenger|QQ\/|Weibo|DingTalk|FBAN|FBAV|Instagram|Line\/|Twitter|TikTok|BytedanceWebview|wv\)/i;
const IOS_NON_SAFARI_RE = /CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo|MicroMessenger|QQ\/|Weibo|DingTalk|FBAN|FBAV|Instagram|Line\//i;
const OTHER_MOBILE_TABLET_RE = /HarmonyOS|OpenHarmony|Mobile|Tablet|Silk|Kindle|PlayBook/i;

let captureInitialized = false;
let deferredPrompt: BeforeInstallPromptEvent | null = null;
let installedInSession = false;
const listeners = new Set<(state: PwaInstallState) => void>();

function readBrowserEnv(): PwaInstallEnv {
	if (typeof window === 'undefined' || typeof navigator === 'undefined') {
		return {};
	}
	const nav = navigator as Navigator & {
		standalone?: boolean;
		userAgentData?: { mobile?: boolean };
	};
	return {
		userAgent: nav.userAgent,
		platform: nav.platform,
		maxTouchPoints: nav.maxTouchPoints,
		userAgentDataMobile: nav.userAgentData?.mobile,
		standalone: nav.standalone === true,
		referrer: window.document.referrer,
		matchMedia: typeof window.matchMedia === 'function'
			? (query: string) => window.matchMedia(query).matches
			: undefined,
		hasNativePrompt: deferredPrompt != null,
	};
}

export function isRunningAsInstalledPwa(env: PwaInstallEnv = readBrowserEnv()): boolean {
	if (installedInSession) return true;
	if (env.standalone === true) return true;
	if ((env.referrer ?? '').startsWith('android-app://')) return true;
	const matches = env.matchMedia;
	if (typeof matches === 'function') {
		if (
			matches('(display-mode: standalone)')
			|| matches('(display-mode: fullscreen)')
			|| matches('(display-mode: minimal-ui)')
			|| matches('(display-mode: window-controls-overlay)')
		) {
			return true;
		}
	}
	return false;
}

export function resolvePwaInstallState(env?: PwaInstallEnv): PwaInstallState {
	const current = env ?? readBrowserEnv();
	const ua = current.userAgent ?? '';
	const platform = current.platform ?? '';
	const maxTouchPoints = current.maxTouchPoints ?? 0;

	const isIpad = /iPad/i.test(ua) || (platform === 'MacIntel' && maxTouchPoints > 1);
	const isIos = isIpad || /iPhone|iPod/i.test(ua);
	const isAndroid = /Android/i.test(ua);
	const isOtherMobileTablet = current.userAgentDataMobile === true || OTHER_MOBILE_TABLET_RE.test(ua);
	const isMobileOrTablet = isIos || isAndroid || isOtherMobileTablet;
	const isInAppBrowser = IN_APP_BROWSER_RE.test(ua);
	const isIosSafari = isIos && /Safari/i.test(ua) && !IOS_NON_SAFARI_RE.test(ua);
	const isInstalled = env ? isRunningAsInstalledPwa(current) : (installedInSession || isRunningAsInstalledPwa(current));
	const hasNativePrompt = current.hasNativePrompt ?? (env ? false : deferredPrompt != null);

	if (isInstalled || !isMobileOrTablet) {
		return {
			showInstallButton: false,
			mode: 'desktop-or-installed',
			isIos,
			isIpad,
			isInAppBrowser,
			hasNativePrompt,
			isInstalled,
		};
	}

	if (hasNativePrompt) {
		return {
			showInstallButton: true,
			mode: 'native',
			isIos,
			isIpad,
			isInAppBrowser,
			hasNativePrompt: true,
			isInstalled: false,
		};
	}

	if (isInAppBrowser) {
		return {
			showInstallButton: true,
			mode: 'in-app-browser',
			isIos,
			isIpad,
			isInAppBrowser: true,
			hasNativePrompt: false,
			isInstalled: false,
		};
	}

	if (isIos) {
		return {
			showInstallButton: true,
			mode: isIosSafari ? 'ios-safari' : 'ios-other',
			isIos: true,
			isIpad,
			isInAppBrowser: false,
			hasNativePrompt: false,
			isInstalled: false,
		};
	}

	return {
		showInstallButton: true,
		mode: 'android-manual',
		isIos: false,
		isIpad: false,
		isInAppBrowser: false,
		hasNativePrompt: false,
		isInstalled: false,
	};
}

function notifyListeners(): void {
	const state = getPwaInstallState();
	for (const listener of listeners) {
		listener(state);
	}
}

export function initPwaInstallCapture(): void {
	if (typeof window === 'undefined' || captureInitialized) return;
	captureInitialized = true;

	const win = window as InstallPromptWindow;
	if (win.__mkDeferredInstallPrompt) {
		deferredPrompt = win.__mkDeferredInstallPrompt;
		win.__mkDeferredInstallPrompt = null;
	}

	window.addEventListener('beforeinstallprompt', (ev) => {
		ev.preventDefault();
		deferredPrompt = ev as BeforeInstallPromptEvent;
		win.__mkDeferredInstallPrompt = null;
		notifyListeners();
	});

	window.addEventListener('appinstalled', () => {
		installedInSession = true;
		deferredPrompt = null;
		win.__mkDeferredInstallPrompt = null;
		notifyListeners();
	});
}

export function getPwaInstallState(): PwaInstallState {
	initPwaInstallCapture();
	return resolvePwaInstallState();
}

export function subscribePwaInstallState(listener: (state: PwaInstallState) => void): () => void {
	initPwaInstallCapture();
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

export async function triggerNativePwaInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
	initPwaInstallCapture();
	const promptEvent = deferredPrompt;
	if (!promptEvent) return 'unavailable';

	deferredPrompt = null;
	notifyListeners();

	try {
		await promptEvent.prompt();
		const choice = await promptEvent.userChoice;
		if (choice.outcome === 'accepted') {
			installedInSession = true;
			notifyListeners();
			return 'accepted';
		}
		return 'dismissed';
	} catch {
		return 'unavailable';
	}
}

export function resetPwaInstallCaptureForTests(): void {
	captureInitialized = false;
	deferredPrompt = null;
	installedInSession = false;
	listeners.clear();
}
