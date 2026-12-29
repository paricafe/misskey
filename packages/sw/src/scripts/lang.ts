/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { get, set } from 'idb-keyval';
import { I18n } from '@@/js/i18n.js';
import { FETCH_TIMEOUT_MS } from '@/const.js';
import type { SwLocale } from 'i18n';

class SwLang {
	public static readonly cachePrefix = 'mk-cache-';
	public cacheName = `${SwLang.cachePrefix}${_VERSION_}`;

	public lang: Promise<string> = get('lang').then(async prelang => {
		if (!prelang) return 'en-US';
		return prelang;
	});

	private initializingLang: string | null = null;
	private resolvedLocale: { lang: string; i18n: I18n<SwLocale> } | null = null;

	public async readCachedLocale(): Promise<I18n<SwLocale> | null> {
		try {
			const lang = await this.lang;
			if (this.resolvedLocale?.lang === lang) {
				return this.resolvedLocale.i18n;
			}
			if (_DEV_) return null;
			const fullUrl = `/assets/locales/${lang}.${_VERSION_}.json`;
			const compactUrl = `/assets/locales/${lang}.sw.${_VERSION_}.json`;
			const cached = await caches.match(fullUrl) ?? await caches.match(compactUrl);
			if (!cached) return null;
			const locale = await cached.json();
			if (!locale || !locale._notification || !locale._offlineScreen) return null;
			const resolved = new I18n<SwLocale>(locale);
			this.resolvedLocale = { lang, i18n: resolved };
			return resolved;
		} catch {
			return null;
		}
	}

	public setLang(newLang: string, preferFull = false): Promise<I18n<SwLocale>> {
		if (this.initializingLang === newLang && this.i18n) return this.i18n;
		this.initializingLang = newLang;
		this.lang = Promise.resolve(newLang);
		set('lang', newLang).catch(() => {});
		const pending = this.fetchLocale(preferFull);
		return pending.finally(() => {
			if (this.i18n === pending || this.i18n === null) this.initializingLang = null;
		});
	}

	public i18n: Promise<I18n<SwLocale>> | null = null;

	public fetchLocale(preferFull = false): Promise<I18n<SwLocale>> {
		const pending = this._fetch(preferFull).catch(err => {
			if (this.i18n === pending) {
				this.i18n = null;
			}
			throw err;
		});
		this.i18n = pending;
		return pending;
	}

	private async _fetch(preferFull: boolean): Promise<I18n<SwLocale>> {
		const lang = await this.lang;
		const fullUrl = `/assets/locales/${lang}.${_VERSION_}.json`;
		const compactUrl = `/assets/locales/${lang}.sw.${_VERSION_}.json`;
		if (!_DEV_) {
			const cached = await caches.match(fullUrl) ?? await caches.match(compactUrl);
			if (cached) {
				const locale = await cached.json();
				const resolved = new I18n<SwLocale>(locale);
				this.resolvedLocale = { lang, i18n: resolved };
				return resolved;
			}
		}

		const controller = new AbortController();
		const timeout = globalThis.setTimeout(() => controller.abort('locale-fetch-timeout'), FETCH_TIMEOUT_MS);
		try {
			if (!preferFull && !_DEV_) {
				try {
					return await this.loadLocale(lang, compactUrl, controller.signal);
				} catch (err) {
					if (controller.signal.aborted) throw err;
				}
			}
			return await this.loadLocale(lang, fullUrl, controller.signal);
		} finally {
			globalThis.clearTimeout(timeout);
		}
	}

	private async loadLocale(lang: string, url: string, signal: AbortSignal): Promise<I18n<SwLocale>> {
		const response = await fetch(url, { signal });
		if (!response.ok) throw new Error('locale fetching error');
		const copy = response.clone();
		const locale = await response.json();
		if (!locale._notification || !locale._offlineScreen) throw new Error('invalid locale');
		await caches.open(this.cacheName)
			.then(cache => cache.put(url, copy))
			.catch(() => {});
		const resolved = new I18n<SwLocale>(locale);
		this.resolvedLocale = { lang, i18n: resolved };
		return resolved;
	}
}

export const swLang = new SwLang();
