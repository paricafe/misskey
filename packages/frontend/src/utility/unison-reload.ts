/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { TypedBroadcastChannel as BroadcastChannel } from '@/utility/typed-broadcast-channel.js';

export const reloadChannel = new BroadcastChannel<string | null>('reload');

export function unisonReload(path?: string, replace = false) {
	if (path !== undefined) {
		reloadChannel.postMessage(path);
		if (replace && typeof window.location.replace === 'function') {
			window.location.replace(path);
		} else {
			window.location.href = path;
		}
	} else {
		reloadChannel.postMessage(null);
		window.location.reload();
	}
}
