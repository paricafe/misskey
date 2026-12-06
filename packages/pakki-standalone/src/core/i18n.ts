/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { lang, version } from '@@/js/config.js';
import { I18n } from '@@/js/i18n.js';
import { setPakkiI18n } from '@pakki/core/runtime.js';
import { pakkiStorage } from '@/core/storage.js';
import type { Locale } from 'i18n';

const listeners = new Set<() => void>();
let localeVersion = 0;

function createFallbackLocaleProxy(): Locale {
	const makeProxy = (): unknown => new Proxy({} as Record<string, unknown>, {
		get(_target, prop) {
			if (typeof prop === 'symbol') return undefined;
			if (prop === 'toJSON') return () => ({});
			if (prop.startsWith('_')) return makeProxy();
			return prop;
		},
	});
	return makeProxy() as Locale;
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

export function tr(val: unknown, fallback: string): string {
	return typeof val === 'string' && val.length > 0 ? val : fallback;
}

export function resolveActiveLang(): string {
	return pakkiStorage.getItem('lang') ?? lang ?? 'en-US';
}

export async function initI18n(): Promise<Locale> {
	const targetLang = resolveActiveLang();
	const tryFetch = async (code: string): Promise<Locale | null> => {
		try {
			const res = await window.fetch(`/assets/locales/${code}.${version}.json`, {
				cache: _DEV_ ? 'no-cache' : 'default',
			});
			if (!res.ok) return null;
			return (await res.json()) as Locale;
		} catch {
			return null;
		}
	};

	const loaded = (await tryFetch(targetLang))
		?? (targetLang !== 'en-US' ? await tryFetch('en-US') : null);

	if (loaded != null) {
		i18n.locale = loaded;
		syncPakkiRuntimeI18n();
		const bootErrors = (loaded as unknown as { _bootErrors?: Record<string, string>; reload?: string })._bootErrors;
		if (bootErrors) {
			pakkiStorage.setItemAsJson('bootloaderLocales', {
				...bootErrors,
				reload: (loaded as unknown as { reload?: string }).reload ?? 'Reload',
			});
		}
		localeVersion++;
		for (const listener of listeners) {
			listener();
		}
	}
	return i18n.locale;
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
