/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const PARI_CLIENT_HEADER = 'X-Pari-Client' as const;

export type PariUiEdition = 'pakki' | 'classic';
export type PariDeviceFormFactor = 'pc' | 'mobile';
export type PariWebClientTag =
	| 'pakki-web-pc'
	| 'pakki-web-mobile'
	| 'pakki-pwa-pc'
	| 'pakki-pwa-mobile'
	| 'classic-web-pc'
	| 'classic-web-mobile'
	| 'classic-pwa-pc'
	| 'classic-pwa-mobile';

export type ClientDetectEnv = {
	nav?: {
		standalone?: boolean;
		userAgent?: string;
		maxTouchPoints?: number;
		userAgentData?: { mobile?: boolean };
	} | null;
	win?: Pick<Window, 'matchMedia'> | null;
	doc?: { referrer?: string } | null;
};

// Backwards-compatible type alias for existing callers/tests
export type StandaloneDetectEnv = ClientDetectEnv;

const STANDALONE_MEDIA_QUERY = '(display-mode: standalone), (display-mode: window-controls-overlay), (display-mode: minimal-ui), (display-mode: fullscreen)';
const MOBILE_UA_RE = /Android|iPhone|iPad|iPod|Mobile|Tablet|HarmonyOS|Kindle|Silk/i;

function resolveDetectEnv(env?: ClientDetectEnv) {
	const win = env && 'win' in env ? env.win : (typeof window !== 'undefined' ? window : null);
	const nav = env && 'nav' in env
		? env.nav
		: (typeof window !== 'undefined'
			? (window.navigator as ClientDetectEnv['nav'])
			: (typeof navigator !== 'undefined' ? (navigator as ClientDetectEnv['nav']) : null));
	const doc = env && 'doc' in env
		? env.doc
		: (typeof window !== 'undefined' ? window.document : null);
	return { win, nav, doc };
}

export function isStandalonePwa(env?: ClientDetectEnv): boolean {
	const { win, nav, doc } = resolveDetectEnv(env);

	if (nav?.standalone === true) {
		return true;
	}
	if (typeof doc?.referrer === 'string' && doc.referrer.startsWith('android-app://')) {
		return true;
	}
	if (win && typeof win.matchMedia === 'function') {
		try {
			return win.matchMedia(STANDALONE_MEDIA_QUERY).matches;
		} catch {
			return false;
		}
	}
	return false;
}

export function detectClientDeviceFormFactor(env?: ClientDetectEnv): PariDeviceFormFactor {
	const { win, nav } = resolveDetectEnv(env);
	if (nav?.userAgentData?.mobile === true) {
		return 'mobile';
	}
	const ua = typeof nav?.userAgent === 'string' ? nav.userAgent : '';
	if (MOBILE_UA_RE.test(ua)) {
		return 'mobile';
	}
	// Modern iPadOS (13+) reports a desktop Macintosh UA with multi-touch points > 1
	if (/Macintosh/i.test(ua) && typeof nav?.maxTouchPoints === 'number' && nav.maxTouchPoints > 1) {
		return 'mobile';
	}
	// Pure coarse-pointer tablet fallback while excluding touchscreen laptops (which expose any-pointer: fine)
	if (win && typeof win.matchMedia === 'function') {
		try {
			const primaryCoarse = win.matchMedia('(pointer: coarse)').matches;
			const anyFine = win.matchMedia('(any-pointer: fine)').matches;
			if (primaryCoarse && !anyFine) {
				return 'mobile';
			}
		} catch {
			// Ignore unsupported media query
		}
	}
	return 'pc';
}

export function resolvePariClientHeader(ui: PariUiEdition, env?: ClientDetectEnv): PariWebClientTag {
	const surface = isStandalonePwa(env) ? 'pwa' : 'web';
	const formFactor = detectClientDeviceFormFactor(env);
	return `${ui}-${surface}-${formFactor}`;
}
