/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { MenuItem } from '@/types/menu.js';
import * as os from '@/os.js';
import { i18n } from '@/i18n.js';
import { antennasCache, favoritedChannelsCache, userListsCache } from '@/cache.js';
import { miLocalStorage } from '@/local-storage.js';

function resolveConnectedMenuAnchor(anchorEl: HTMLElement | EventTarget | null): HTMLElement | EventTarget | null {
	if (anchorEl instanceof HTMLElement && !anchorEl.isConnected) {
		return null;
	}
	return anchorEl;
}

export async function openListsMenu(anchorEl: HTMLElement | EventTarget | null): Promise<void> {
	const lists = await userListsCache.fetch();
	const items: (MenuItem | undefined)[] = [
		...lists.map(list => ({
			type: 'link' as const,
			text: list.name,
			to: `/timeline/list/${list.id}`,
		})),
		(lists.length === 0 ? undefined : { type: 'divider' }),
		{
			type: 'link' as const,
			icon: 'ti ti-plus',
			text: i18n.ts.createNew,
			to: '/my/lists',
		},
	];
	await os.popupMenu(items.filter((i): i is MenuItem => i != null), resolveConnectedMenuAnchor(anchorEl));
}

export async function openAntennasMenu(anchorEl: HTMLElement | EventTarget | null): Promise<void> {
	const antennas = await antennasCache.fetch();
	const items: (MenuItem | undefined)[] = [
		...antennas.map(antenna => ({
			type: 'link' as const,
			text: antenna.name,
			indicate: antenna.hasUnreadNote,
			to: `/timeline/antenna/${antenna.id}`,
		})),
		(antennas.length === 0 ? undefined : { type: 'divider' }),
		{
			type: 'link' as const,
			icon: 'ti ti-plus',
			text: i18n.ts.createNew,
			to: '/my/antennas',
		},
	];
	await os.popupMenu(items.filter((i): i is MenuItem => i != null), resolveConnectedMenuAnchor(anchorEl));
}

export async function openChannelsMenu(anchorEl: HTMLElement | EventTarget | null): Promise<void> {
	const channels = await favoritedChannelsCache.fetch();
	const items: (MenuItem | undefined)[] = [
		...channels.map(channel => {
			const lastReadedAt = miLocalStorage.getItemAsJson(`channelLastReadedAt:${channel.id}`) ?? null;
			const hasUnreadNote = (lastReadedAt && channel.lastNotedAt)
				? Date.parse(channel.lastNotedAt) > lastReadedAt
				: Boolean(!lastReadedAt && channel.lastNotedAt);

			return {
				type: 'link' as const,
				text: channel.name,
				indicate: hasUnreadNote,
				to: `/channels/${channel.id}`,
			};
		}),
		(channels.length === 0 ? undefined : { type: 'divider' }),
		{
			type: 'link' as const,
			icon: 'ti ti-plus',
			text: i18n.ts.createNew,
			to: '/channels/new',
		},
	];
	await os.popupMenu(items.filter((i): i is MenuItem => i != null), resolveConnectedMenuAnchor(anchorEl));
}
