/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { lang, version } from '@@/js/config.js';
import { watchAndPromoteMatchingWaitingSw } from '@@/js/sw-update.js';

export async function initializeSw() {
	if (!('serviceWorker' in navigator)) return;

	const regPromise = navigator.serviceWorker.register('/sw.js', { scope: '/', type: 'classic' });
	void regPromise.then((registration) => {
		watchAndPromoteMatchingWaitingSw(registration, version);
	}).catch(() => undefined);
	navigator.serviceWorker.ready.then(registration => {
		registration.active?.postMessage({
			msg: 'initialize',
			lang,
			version,
		});
	});
}
