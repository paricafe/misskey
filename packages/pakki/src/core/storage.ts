/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

function getLocalStorage(): Storage | null {
	if (typeof window === 'undefined') return null;
	try {
		return window.localStorage ?? null;
	} catch {
		return null;
	}
}

export const pakkiStorage = {
	getItem(key: string): string | null {
		const storage = getLocalStorage();
		if (!storage) return null;
		try {
			return storage.getItem(key);
		} catch {
			return null;
		}
	},
	setItem(key: string, value: string): void {
		const storage = getLocalStorage();
		if (!storage) return;
		try {
			storage.setItem(key, value);
		} catch {
		}
	},
	removeItem(key: string): void {
		const storage = getLocalStorage();
		if (!storage) return;
		try {
			storage.removeItem(key);
		} catch {
		}
	},
	getJson<T = unknown>(key: string): T | undefined {
		const raw = this.getItem(key);
		if (raw === null) return undefined;
		try {
			return JSON.parse(raw) as T;
		} catch {
			this.removeItem(key);
			return undefined;
		}
	},
	setJson(key: string, value: unknown): void {
		try {
			this.setItem(key, JSON.stringify(value));
		} catch {
		}
	},
};
