/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import locales from 'i18n';
import { languages } from 'i18n/const';
import {
	formatPakkiDateTime,
	formatPakkiNumber,
	resolvePakkiFormatLocale,
} from '@/core/locale-format.js';
import { pakkiI18n } from '@/core/runtime.js';
import * as runtimeI18n from '@/runtime/i18n.js';

const BOOT_JS_PATH = path.resolve(import.meta.dirname, '../../frontend/public/loader/boot.js');

function runBootJsProbe(options: {
	storedLang?: string | null;
	navigatorLanguage?: string;
	navigatorLanguages?: readonly string[];
	supportedLangs?: readonly string[];
}): Promise<string | null> {
	const bootSrc = fs.readFileSync(BOOT_JS_PATH, 'utf8');
	const storageMap = new Map<string, string>();
	if (options.storedLang != null) {
		storageMap.set('lang', options.storedLang);
	}

	const localStorageMock = {
		getItem: (key: string) => (storageMap.has(key) ? storageMap.get(key)! : null),
		setItem: (key: string, value: string) => {
			storageMap.set(key, String(value));
		},
		removeItem: (key: string) => {
			storageMap.delete(key);
		},
	};

	const navigatorMock: Record<string, unknown> = {};
	if (options.navigatorLanguage !== undefined) {
		navigatorMock.language = options.navigatorLanguage;
	}
	if (options.navigatorLanguages !== undefined) {
		navigatorMock.languages = [...options.navigatorLanguages];
	}

	const documentMock = {
		readyState: 'loading',
		head: {
			children: [],
			appendChild: () => {},
		},
		createElement: () => ({
			rel: '',
			href: '',
			type: '',
			src: '',
			innerHTML: '',
			appendChild: () => {},
		}),
		documentElement: {
			dataset: {} as Record<string, string>,
			style: {
				setProperty: () => {},
			},
			classList: {
				add: () => {},
			},
		},
	};

	const windowMock = {
		onerror: null,
		onunhandledrejection: null,
		location: {
			search: '',
			href: 'https://example.test/',
		},
		matchMedia: () => ({ matches: false }),
		addEventListener: () => {},
	};

	const context = vm.createContext({
		window: windowMock,
		document: documentMock,
		localStorage: localStorageMock,
		sessionStorage: localStorageMock,
		navigator: navigatorMock,
		LANGS: [...(options.supportedLangs ?? languages)],
		VERSION: 'test',
		CLIENT_ENTRY: null,
		CLIENT_PRELOADS: [],
		CLIENT_CSS: [],
		PAKKI_ENTRY: null,
		PAKKI_PRELOADS: [],
		PAKKI_CSS: [],
		URLSearchParams,
		URL,
		console,
	});

	const bootPromise = vm.runInContext(bootSrc, context) as Promise<void>;
	return Promise.resolve(bootPromise).then(() => localStorageMock.getItem('lang'));
}

describe('pakki runtime i18n', () => {
	afterEach(() => {
		window.localStorage.removeItem('lang');
		window.localStorage.removeItem('bootloaderLocales');
		runtimeI18n.setI18nLocale(locales['en-US']);
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	it('does not export removed tr() dead helper', () => {
		expect('tr' in runtimeI18n).toBe(false);
	});

	it('fetches target locale in initI18n, persists bootloaderLocales, bumps version, and notifies subscribers', async () => {
		window.localStorage.setItem('lang', 'ja-JP');
		const beforeVersion = runtimeI18n.getI18nVersion();
		const listener = vi.fn();
		const unsubscribe = runtimeI18n.subscribeI18n(listener);

		const fetchSpy = vi.spyOn(window, 'fetch').mockResolvedValueOnce({
			ok: true,
			json: async () => locales['ja-JP'],
		} as Response);

		const result = await runtimeI18n.initI18n();

		expect(fetchSpy).toHaveBeenCalledTimes(1);
		expect(fetchSpy.mock.calls[0]?.[0]).toBe('/assets/locales/ja-JP.test.json');
		expect(result.login).toBe(locales['ja-JP'].login);
		expect(runtimeI18n.i18n.ts.login).toBe(locales['ja-JP'].login);
		expect(pakkiI18n.ts.login).toBe(locales['ja-JP'].login);
		expect(runtimeI18n.getI18nVersion()).toBe(beforeVersion + 1);
		expect(listener).toHaveBeenCalledTimes(1);

		const bootLocales = JSON.parse(window.localStorage.getItem('bootloaderLocales') ?? '{}') as Record<string, string>;
		expect(bootLocales.title).toBe(locales['ja-JP']._bootErrors.title);
		expect(bootLocales.reload).toBe(locales['ja-JP'].reload);

		unsubscribe();
		runtimeI18n.setI18nLocale(locales['en-US']);
		expect(listener).toHaveBeenCalledTimes(1);
	});

	it('falls back to en-US when initI18n fetch fails or returns non-ok', async () => {
		window.localStorage.setItem('lang', 'fr-FR');
		const fetchSpy = vi.spyOn(window, 'fetch')
			.mockResolvedValueOnce({ ok: false, status: 404 } as Response)
			.mockResolvedValueOnce({
				ok: true,
				json: async () => locales['en-US'],
			} as Response);

		await runtimeI18n.initI18n();

		expect(fetchSpy.mock.calls.map((c) => c[0])).toEqual([
			'/assets/locales/fr-FR.test.json',
			'/assets/locales/en-US.test.json',
		]);
		expect(pakkiI18n.ts.login).toBe(locales['en-US'].login);

		fetchSpy.mockReset();
		window.localStorage.setItem('lang', 'de-DE');
		fetchSpy
			.mockRejectedValueOnce(new Error('network error'))
			.mockResolvedValueOnce({
				ok: true,
				json: async () => locales['zh-CN'],
			} as Response);

		await runtimeI18n.initI18n();
		expect(fetchSpy.mock.calls.map((c) => c[0])).toEqual([
			'/assets/locales/de-DE.test.json',
			'/assets/locales/en-US.test.json',
		]);
		expect(pakkiI18n.ts.login).toBe(locales['zh-CN'].login);
	});

	it.each(['zh-CN', 'en-US'])('keeps timeline and poll labels usable offline for %s', async (code) => {
		window.localStorage.setItem('lang', code);
		runtimeI18n.setI18nLocale(locales['ja-JP']);
		const fetchSpy = vi.spyOn(window, 'fetch').mockRejectedValue(new Error('offline'));
		await runtimeI18n.initI18n();
		expect(fetchSpy).toHaveBeenCalledTimes(code === 'en-US' ? 1 : 2);
		expect(pakkiI18n.ts.login).toBe(locales['en-US'].login);
		expect(pakkiI18n.tsx._ago.minutesAgo({ n: 3 })).toContain('3');
		expect(pakkiI18n.tsx._pakki.moveDownItem({ n: 2 })).toContain('2');
		expect(window.localStorage.getItem('lang')).toBe(code);
	});

	it('rejects cached language packs missing the poll translations', async () => {
		window.localStorage.setItem('lang', 'zh-CN');
		vi.spyOn(window, 'fetch').mockResolvedValueOnce(Response.json({ ...locales['zh-CN'], _pakki: {} }))
			.mockResolvedValueOnce(Response.json(locales['en-US']));
		await runtimeI18n.initI18n();
		expect(pakkiI18n.tsx._pakki.moveDownItem({ n: 2 })).toContain('2');
	});

	it('invalidates I18n.tsxCache when switching locales via setI18nLocale and initI18n', async () => {
		runtimeI18n.setI18nLocale(locales['en-US']);
		expect(runtimeI18n.i18n.tsx.nUsers({ n: 5 })).toBe(locales['en-US'].nUsers.replace('{n}', '5'));
		expect(pakkiI18n.tsx.nUsers({ n: 5 })).toBe(locales['en-US'].nUsers.replace('{n}', '5'));

		runtimeI18n.setI18nLocale(locales['ja-JP']);
		expect(runtimeI18n.i18n.tsx.nUsers({ n: 5 })).toBe(locales['ja-JP'].nUsers.replace('{n}', '5'));
		expect(pakkiI18n.tsx.nUsers({ n: 5 })).toBe(locales['ja-JP'].nUsers.replace('{n}', '5'));

		window.localStorage.setItem('lang', 'zh-CN');
		vi.spyOn(window, 'fetch').mockResolvedValueOnce({
			ok: true,
			json: async () => locales['zh-CN'],
		} as Response);
		await runtimeI18n.initI18n();
		expect(runtimeI18n.i18n.tsx.nUsers({ n: 5 })).toBe(locales['zh-CN'].nUsers.replace('{n}', '5'));
		expect(pakkiI18n.tsx.nUsers({ n: 5 })).toBe(locales['zh-CN'].nUsers.replace('{n}', '5'));
	});
});

describe('pakki dynamic locale formatting', () => {
	afterEach(() => {
		window.localStorage.removeItem('lang');
	});

	it('formats numbers and dates dynamically using resolveActiveLang, normalizes ja-KS, and falls back safely', () => {
		expect(formatPakkiNumber(undefined)).toBe('N/A');
		expect(formatPakkiNumber(null)).toBe('N/A');
		expect(formatPakkiDateTime('invalid-date')).toBe('');

		window.localStorage.setItem('lang', 'en-US');
		expect(resolvePakkiFormatLocale()).toBe('en-US');
		const enNum = formatPakkiNumber(1234567.89);
		expect(enNum).toBe(new Intl.NumberFormat('en-US').format(1234567.89));

		window.localStorage.setItem('lang', 'de-DE');
		expect(resolvePakkiFormatLocale()).toBe('de-DE');
		const deNum = formatPakkiNumber(1234567.89);
		expect(deNum).toBe(new Intl.NumberFormat('de-DE').format(1234567.89));
		expect(deNum).not.toBe(enNum);

		const sampleDate = new Date('2026-04-05T14:05:09.000Z');
		window.localStorage.setItem('lang', 'ja-KS');
		expect(resolvePakkiFormatLocale()).toBe('ja-JP');
		expect(formatPakkiDateTime(sampleDate)).toBe(formatPakkiDateTime(sampleDate, undefined, 'ja-JP'));

		window.localStorage.setItem('lang', 'invalid_locale_$$');
		expect(formatPakkiNumber(1234)).toBe(new Intl.NumberFormat('en-US').format(1234));
		expect(formatPakkiDateTime(sampleDate)).toBe(formatPakkiDateTime(sampleDate, undefined, 'en-US'));
	});
});

describe('loader boot.js language detection', () => {
	it('preserves valid stored lang and re-detects invalid stored lang', async () => {
		expect(await runBootJsProbe({
			storedLang: 'ko-KR',
			navigatorLanguages: ['en-US'],
		})).toBe('ko-KR');

		expect(await runBootJsProbe({
			storedLang: 'xx-INVALID',
			navigatorLanguages: ['ja-JP'],
		})).toBe('ja-JP');
	});

	it('handles exact matches, Chinese script/region subtags, primary language fallbacks, and priority order', async () => {
		expect(await runBootJsProbe({ navigatorLanguages: ['ja-KS', 'en-US'] })).toBe('ja-KS');
		expect(await runBootJsProbe({ navigatorLanguages: ['zh-tw'] })).toBe('zh-TW');

		expect(await runBootJsProbe({ navigatorLanguages: ['zh-Hant'] })).toBe('zh-TW');
		expect(await runBootJsProbe({ navigatorLanguages: ['zh-Hant-TW'] })).toBe('zh-TW');
		expect(await runBootJsProbe({ navigatorLanguages: ['zh-HK'] })).toBe('zh-TW');
		expect(await runBootJsProbe({ navigatorLanguages: ['zh-MO'] })).toBe('zh-TW');
		expect(await runBootJsProbe({ navigatorLanguages: ['zh-Hans'] })).toBe('zh-CN');
		expect(await runBootJsProbe({ navigatorLanguages: ['zh-Hans-CN'] })).toBe('zh-CN');
		expect(await runBootJsProbe({ navigatorLanguages: ['zh-SG'] })).toBe('zh-CN');
		expect(await runBootJsProbe({ navigatorLanguages: ['zh'] })).toBe('zh-CN');

		expect(await runBootJsProbe({ navigatorLanguages: ['en-GB'] })).toBe('en-US');
		expect(await runBootJsProbe({ navigatorLanguages: ['pt-BR'] })).toBe('pt-PT');
		expect(await runBootJsProbe({ navigatorLanguages: ['fr-CA'] })).toBe('fr-FR');
		expect(await runBootJsProbe({ navigatorLanguages: ['es-419'] })).toBe('es-ES');
		expect(await runBootJsProbe({ navigatorLanguages: ['ja'] })).toBe('ja-JP');

		expect(await runBootJsProbe({ navigatorLanguages: ['tlh-AQ', 'fr-CA', 'ja-JP'] })).toBe('fr-FR');
		expect(await runBootJsProbe({ navigatorLanguages: [], navigatorLanguage: 'de-AT' })).toBe('de-DE');
		expect(await runBootJsProbe({ navigatorLanguage: 'pt-BR' })).toBe('pt-PT');
		expect(await runBootJsProbe({ navigatorLanguages: ['tlh-AQ', 'eo'] })).toBe('en-US');
	});
});

describe('pakki emergency fallback locale timeout', () => {
	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
		vi.doUnmock('virtual:pakki-fallback-locale');
	});

	it('falls back to inline emergency locale after 8s if virtual fallback locale hangs', async () => {
		vi.useFakeTimers();
		vi.resetModules();
		vi.doMock('virtual:pakki-fallback-locale', () => new Promise(() => {}));
		window.localStorage.setItem('lang', 'en-US');
		vi.spyOn(window, 'fetch').mockRejectedValue(new Error('offline'));
		const freshI18n = await import('@/runtime/i18n.js');

		let settled = false;
		const initPromise = freshI18n.initI18n().then((res) => {
			settled = true;
			return res;
		});

		await vi.advanceTimersByTimeAsync(7_999);
		expect(settled).toBe(false);

		await vi.advanceTimersByTimeAsync(1);
		const fallback = await initPromise;
		expect(settled).toBe(true);
		expect(typeof fallback._ago.minutesAgo).toBe('string');
	});
});
