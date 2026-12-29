/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { lang, version } from '@@/js/config.js';
import { I18n } from '@@/js/i18n.js';
import { BOOT_CHECK_TIMEOUT_MS, fetchWithTimeout, retryDynamicImport } from '@@/js/network.js';
import type { Locale } from 'i18n';
import { setPakkiActiveLocaleResolver } from '@/core/locale-format.js';
import { setPakkiI18n } from '@/core/runtime.js';
import { pakkiStorage } from '@/runtime/storage.js';

const listeners = new Set<() => void>();
let localeVersion = 0;

function createFallbackLocaleProxy(seed?: Record<string, unknown>): Locale {
	const makeProxy = (base: Record<string, unknown> = {}): unknown => new Proxy(base, {
		get(target, prop) {
			if (typeof prop === 'symbol') return undefined;
			if (prop === 'toJSON') return () => target;
			if (Object.prototype.hasOwnProperty.call(target, prop)) {
				const val = target[prop];
				if (val && typeof val === 'object' && !Array.isArray(val)) {
					return makeProxy(val as Record<string, unknown>);
				}
				return val;
			}
			if (prop.startsWith('_')) return makeProxy();
			return prop;
		},
	});
	return makeProxy(seed) as Locale;
}

async function loadEmergencyFallbackLocale(): Promise<Locale> {
	try {
		const mod = await retryDynamicImport(() => import('virtual:pakki-fallback-locale'), {
			timeoutMs: BOOT_CHECK_TIMEOUT_MS,
			maxRetries: 0,
		});
		return mod.default;
	} catch {
		return createFallbackLocaleProxy(JSON.parse(_PAKKI_EMERGENCY_LOCALE_) as Record<string, unknown>);
	}
}

export const i18n = new I18n<Locale>(createFallbackLocaleProxy(), _DEV_);

function syncPakkiRuntimeI18n(): void {
	setPakkiI18n({
		get ts() {
			return i18n.ts;
		},
		get tsx() {
			return i18n.tsx;
		},
	});
}

syncPakkiRuntimeI18n();

export function resolveActiveLang(): string {
	return pakkiStorage.getItem('lang') ?? lang ?? 'en-US';
}

setPakkiActiveLocaleResolver(resolveActiveLang);

type PakkiLocalePrefetch = {
	url?: string;
	promise?: Promise<Response | null>;
};

function consumePrefetchedLocale(url: string): Promise<Response | null> | null {
	if (typeof window === 'undefined') return null;
	const win = window as Window & { __PAKKI_LOCALE_PREFETCH__?: PakkiLocalePrefetch };
	const entry = win.__PAKKI_LOCALE_PREFETCH__;
	if (!entry) return null;
	delete win.__PAKKI_LOCALE_PREFETCH__;
	return entry.url === url && entry.promise ? entry.promise : null;
}

export async function initI18n(): Promise<Locale> {
	const targetLang = resolveActiveLang();
	const tryFetch = async (code: string): Promise<Locale | null> => {
		try {
			const url = `/assets/locales/${code}.${version}.json`;
			const prefetched = !_DEV_ ? consumePrefetchedLocale(url) : null;
			const res = (prefetched ? await prefetched : null) ?? await fetchWithTimeout(
				url,
				{
					cache: _DEV_ ? 'no-cache' : 'default',
				},
				BOOT_CHECK_TIMEOUT_MS,
				(input, init) => window.fetch(input, init),
			);
			if (!res.ok) return null;
			const locale = await res.json() as Locale;
			if (typeof locale?._ago?.minutesAgo !== 'string' || typeof locale._pakki?.moveDownItem !== 'string' || typeof locale._pakki.betaNotice !== 'string') return null;
			return locale;
		} catch {
			return null;
		}
	};

	const loaded = (await tryFetch(targetLang))
		?? (targetLang !== 'en-US' ? await tryFetch('en-US') : null)
		?? await loadEmergencyFallbackLocale();

	setI18nLocale(loaded);
	const bootErrors = loaded._bootErrors;
	if (bootErrors) {
		pakkiStorage.setItemAsJson('bootloaderLocales', {
			...bootErrors,
			reload: loaded.reload,
		});
	}
	return loaded;
}

export function setI18nLocale(locale: Locale): void {
	i18n.locale = locale;
	syncPakkiRuntimeI18n();
	localeVersion++;
	for (const listener of listeners) {
		listener();
	}
}

export function subscribeI18n(listener: () => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function getI18nVersion(): number {
	return localeVersion;
}
