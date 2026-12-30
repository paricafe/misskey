/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { MAX_IDB_FALLBACK_BYTES, createResilientIdbKvStore } from '@@/js/idb-kv.js';
import type { Keys } from '@/local-storage.js';
import { miLocalStorage } from '@/local-storage.js';

export { MAX_IDB_FALLBACK_BYTES };

const kvStore = createResilientIdbKvStore({
	logErrors: true,
	fallbackStorage: {
		getItem: (key: string) => miLocalStorage.getItem(key as Keys),
		setItem: (key: string, value: string) => miLocalStorage.setItem(key as Keys, value),
		removeItem: (key: string) => miLocalStorage.removeItem(key as Keys),
	},
});

export async function get(key: string): Promise<any> {
	return await kvStore.get(key);
}

export async function set(key: string, val: any): Promise<void> {
	await kvStore.set(key, val);
}

export async function del(key: string): Promise<void> {
	await kvStore.del(key);
}

export async function clear(): Promise<void> {
	await kvStore.clear();
}
