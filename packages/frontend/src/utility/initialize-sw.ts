/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { lang, version } from '@@/js/config.js';
import { tryColdBootSwAutoUpgrade, watchAndPromoteMatchingWaitingSw } from '@@/js/sw-update.js';
import { recordTelemetryCounter } from '@@/js/telemetry/index.js';
import { suggestReload } from '@/utility/reload-suggest.js';

let swVersionOrderBound = false;
let lastNotifiedSkewVersion: string | null = null;

export async function initializeSw() {
	if (!('serviceWorker' in navigator)) return;

	if (!swVersionOrderBound) {
		swVersionOrderBound = true;
		navigator.serviceWorker.addEventListener('message', (ev: MessageEvent) => {
			const data = ev.data;
			if (!data || typeof data !== 'object') return;
			if (data.type === 'telemetry' && data.counter === 'sw_shell_skew_evict') {
				recordTelemetryCounter('sw_shell_skew_evict', 'global', typeof data.count === 'number' && data.count > 0 ? data.count : 1);
				return;
			}
			if (data.type !== 'order' || data.order !== 'suggestReload') return;
			if (typeof data.version !== 'string' || data.version !== version) {
				if (typeof data.version === 'string' && tryColdBootSwAutoUpgrade(data.version)) return;
				const target = typeof data.version === 'string' && data.version.length > 0 ? data.version : '__unknown__';
				if (lastNotifiedSkewVersion === target) return;
				lastNotifiedSkewVersion = target;
				suggestReload('version', { evictShell: false });
			}
		});
		navigator.serviceWorker.startMessages?.();
	}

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
