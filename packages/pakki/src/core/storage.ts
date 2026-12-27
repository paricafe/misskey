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

export function isPakkiStorageQuotaError(err: unknown): boolean {
	if (!err || typeof err !== 'object') return false;
	const rec = err as { name?: unknown; code?: unknown; message?: unknown };
	if (rec.name === 'QuotaExceededError' || rec.name === 'NS_ERROR_DOM_QUOTA_REACHED') return true;
	if (rec.code === 22 || rec.code === 1014) return true;
	return typeof rec.message === 'string' && /quota/i.test(rec.message);
}

function isExpendableLocalStorageKey(k: string): boolean {
	return k === 'emojis'
		|| k === 'bootloaderLocales'
		|| k.startsWith('mk_widget_')
		|| k === 'idbfallback::emojis'
		|| k.startsWith('idbfallback::pizzax::base::cache::');
}

export function evictExpendablePakkiLocalStorageCaches(preserveKey?: string): boolean {
	const storage = getLocalStorage();
	if (!storage) return false;
	let evicted = false;
	try {
		const expendableKeys = new Set<string>();
		for (const fixedKey of ['emojis', 'bootloaderLocales', 'idbfallback::emojis']) {
			if (fixedKey !== preserveKey && storage.getItem(fixedKey) !== null) {
				expendableKeys.add(fixedKey);
			}
		}
		if (typeof storage.length === 'number' && typeof storage.key === 'function') {
			for (let i = 0; i < storage.length; i++) {
				const k = storage.key(i);
				if (k && k !== preserveKey && isExpendableLocalStorageKey(k)) {
					expendableKeys.add(k);
				}
			}
		}
		for (const k of Object.keys(storage)) {
			if (k !== preserveKey && isExpendableLocalStorageKey(k)) {
				expendableKeys.add(k);
			}
		}
		for (const k of expendableKeys) {
			storage.removeItem(k);
			evicted = true;
		}
	} catch {
	}
	return evicted;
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
		this.trySetItemWithEviction(key, value);
	},
	trySetItemWithEviction(key: string, value: string): { ok: boolean; quotaExceeded: boolean } {
		const storage = getLocalStorage();
		if (!storage) return { ok: false, quotaExceeded: false };
		try {
			storage.setItem(key, value);
			return { ok: true, quotaExceeded: false };
		} catch (err) {
			if (isPakkiStorageQuotaError(err)) {
				if (evictExpendablePakkiLocalStorageCaches(key)) {
					try {
						storage.setItem(key, value);
						return { ok: true, quotaExceeded: false };
					} catch (retryErr) {
						return { ok: false, quotaExceeded: isPakkiStorageQuotaError(retryErr) };
					}
				}
				return { ok: false, quotaExceeded: true };
			}
			return { ok: false, quotaExceeded: false };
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
		this.trySetJsonWithEviction(key, value);
	},
	trySetJsonWithEviction(key: string, value: unknown): { ok: boolean; quotaExceeded: boolean } {
		try {
			return this.trySetItemWithEviction(key, JSON.stringify(value));
		} catch {
			return { ok: false, quotaExceeded: false };
		}
	},
};
