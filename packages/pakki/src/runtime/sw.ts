/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { lang } from '@@/js/config.js';
import { watchAndPromoteMatchingWaitingSw } from '@@/js/sw-update.js';
import { initSwOrderListener } from '@/runtime/account-ops.js';
import { PAKKI_VERSION } from '@/runtime/session.js';

export function initializeSw(): void {
	if (typeof window === 'undefined' || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
		return;
	}
	initSwOrderListener();
	try {
		void navigator.serviceWorker.register('/sw.js', { scope: '/', type: 'classic' })
			.then((registration) => {
				watchAndPromoteMatchingWaitingSw(registration, PAKKI_VERSION);
			})
			.catch((err) => {
				console.warn('[pakki] Service worker registration failed:', err);
			});
		void navigator.serviceWorker.ready.then((registration) => {
			registration.active?.postMessage({
				msg: 'initialize',
				fullLocale: true,
				lang,
				version: PAKKI_VERSION,
			});
		}).catch((err) => {
			console.warn('[pakki] Service worker ready check failed:', err);
		});
	} catch (err) {
		console.warn('[pakki] Service worker initialization error:', err);
	}
}
