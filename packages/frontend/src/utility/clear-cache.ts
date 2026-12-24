/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { unisonReload } from '@/utility/unison-reload.js';
import { misskeyApiGet } from '@/utility/misskey-api.js';
import * as os from '@/os.js';
import { miLocalStorage } from '@/local-storage.js';
import { del } from '@/utility/idb-proxy.js';
import { fetchCustomEmojis } from '@/custom-emojis.js';
import { fetchInstance } from '@/instance.js';
import { clearAppliedThemeCache } from '@/theme.js';
import { clearAllTimelineSnapshots } from '@@/js/timeline-snapshot-cache.js';
import { clearAllWidgetSwrCaches } from '@/utility/widget-swr-cache.js';

async function clearSwCache(): Promise<void> {
	if (!('serviceWorker' in navigator)) return;
	const registration = await navigator.serviceWorker.getRegistration().catch(() => null);
	const worker = registration?.active;
	if (!worker) return;
	await new Promise<void>(resolve => {
		const channel = new MessageChannel();
		const timer = window.setTimeout(resolve, 1000);
		channel.port1.onmessage = () => {
			window.clearTimeout(timer);
			resolve();
		};
		worker.postMessage('clear', [channel.port2]);
	});
}

export async function clearCache() {
	os.waiting();
	miLocalStorage.removeItem('instance');
	miLocalStorage.removeItem('instanceCachedAt');
	miLocalStorage.removeItem('instanceHtmlGeneratedAt');
	miLocalStorage.removeItem('instanceApiFetchedAt');
	miLocalStorage.removeItem('emojis');
	miLocalStorage.removeItem('lastEmojisFetchedAt');
	clearAppliedThemeCache();
	clearAllWidgetSwrCaches();
	await Promise.all([
		del('emojis').catch(() => {}),
		del('lastEmojisFetchedAt').catch(() => {}),
		del('emojisEtag').catch(() => {}),
		clearAllTimelineSnapshots().catch(() => {}),
		clearSwCache().catch(() => {}),
	]);
	await misskeyApiGet('clear-browser-cache', {}).catch(() => {
	});
	await fetchInstance(true);
	await fetchCustomEmojis(true);
	unisonReload();
}
