/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { shallowReactive, shallowRef, watch } from 'vue';
import * as Misskey from 'misskey-js';
import { misskeyApi, misskeyApiGet } from '@/misskey-api.js';

function get(key: string) {
	try {
		const value = localStorage.getItem(key);
		if (value === null) return null;
		return JSON.parse(value);
	} catch {
		return null;
	}
}

function set(key: string, value: unknown) {
	try {
		localStorage.setItem(key, JSON.stringify(value));
	} catch {
	}
}

const storageCache = get('emojis');
export const customEmojis = shallowRef<Misskey.entities.EmojiSimple[]>(Array.isArray(storageCache) ? storageCache : []);

export const customEmojisMap = shallowReactive(new Map<string, Misskey.entities.EmojiSimple>());
watch(customEmojis, emojis => {
	cachedTags = null;
	customEmojisMap.clear();
	for (const emoji of emojis) {
		customEmojisMap.set(emoji.name, emoji);
	}
}, { immediate: true });

let fetchInFlight: Promise<void> | null = null;

export async function fetchCustomEmojis(force = false) {
	if (!force && fetchInFlight) return fetchInFlight;
	const run = (async () => {
		const now = Date.now();
		let res;
		if (force) {
			res = await misskeyApi('emojis', {});
		} else {
			const lastFetchedAt = get('lastEmojisFetchedAt');
			if (typeof lastFetchedAt === 'number' && (now - lastFetchedAt) < 1000 * 60 * 60 && customEmojis.value.length > 0) return;
			res = await misskeyApiGet('emojis', {});
		}

		customEmojis.value = res.emojis;
		set('emojis', res.emojis);
		set('lastEmojisFetchedAt', now);
	})().finally(() => {
		if (fetchInFlight === run) fetchInFlight = null;
	});
	if (!force) fetchInFlight = run;
	return run;
}

let cachedTags: string[] | null = null;
export function getCustomEmojiTags() {
	if (cachedTags) return cachedTags;

	const tags = new Set<string>();
	for (const emoji of customEmojis.value) {
		for (const tag of emoji.aliases) {
			tags.add(tag);
		}
	}
	const res = Array.from(tags);
	cachedTags = res;
	return res;
}
