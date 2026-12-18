/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const PARI_CLIENT_HEADER = 'X-Pari-Client' as const;

export type PariUiEdition = 'pakki' | 'classic';
export type PariWebClientTag = 'pakki-web' | 'pakki-pwa' | 'classic-web' | 'classic-pwa';

export type StandaloneDetectEnv = {
	nav?: { standalone?: boolean } | null;
	win?: Pick<Window, 'matchMedia'> | null;
	doc?: { referrer?: string } | null;
};

const STANDALONE_MEDIA_QUERY = '(display-mode: standalone), (display-mode: window-controls-overlay), (display-mode: minimal-ui), (display-mode: fullscreen)';

export function isStandalonePwa(env?: StandaloneDetectEnv): boolean {
	const win = env && 'win' in env ? env.win : (typeof window !== 'undefined' ? window : null);
	const nav = env && 'nav' in env
		? env.nav
		: (typeof window !== 'undefined' ? (window.navigator as { standalone?: boolean } | undefined) : null);
	const doc = env && 'doc' in env
		? env.doc
		: (typeof window !== 'undefined' ? window.document : null);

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

export function resolvePariClientHeader(ui: PariUiEdition, env?: StandaloneDetectEnv): PariWebClientTag {
	return isStandalonePwa(env) ? `${ui}-pwa` : `${ui}-web`;
}
