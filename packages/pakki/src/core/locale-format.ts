/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { pakkiStorage } from './storage.js';

const MAX_FORMATTER_CACHE = 32;
const DEFAULT_DATE_TIME_OPTIONS: Intl.DateTimeFormatOptions = {
	year: 'numeric',
	month: 'numeric',
	day: 'numeric',
	hour: 'numeric',
	minute: 'numeric',
	second: 'numeric',
};

let activeLocaleResolver: (() => string) | null = null;
const numberFormatterCache = new Map<string, Intl.NumberFormat>();
const dateTimeFormatterCache = new Map<string, Intl.DateTimeFormat>();

export function setPakkiActiveLocaleResolver(resolver: (() => string) | null): void {
	activeLocaleResolver = resolver;
}

function normalizeIntlLocale(raw?: string | null): string {
	const trimmed = typeof raw === 'string' ? raw.trim() : '';
	if (!trimmed) return 'en-US';
	return trimmed === 'ja-KS' ? 'ja-JP' : trimmed;
}

export function resolvePakkiFormatLocale(overrideLang?: string): string {
	if (overrideLang !== undefined) {
		return normalizeIntlLocale(overrideLang);
	}
	if (activeLocaleResolver) {
		return normalizeIntlLocale(activeLocaleResolver());
	}
	return normalizeIntlLocale(pakkiStorage.getItem('lang'));
}

function setBoundedCache<T>(cache: Map<string, T>, key: string, value: T): T {
	if (cache.size >= MAX_FORMATTER_CACHE) {
		const oldestKey = cache.keys().next().value;
		if (oldestKey !== undefined) {
			cache.delete(oldestKey);
		}
	}
	cache.set(key, value);
	return value;
}

function serializeOptionsKey(locale: string, options?: object): string {
	if (!options) return locale;
	const entries = Object.entries(options)
		.filter(([, val]) => val !== undefined)
		.sort(([a], [b]) => a.localeCompare(b));
	return `${locale}|${JSON.stringify(entries)}`;
}

function getNumberFormatter(locale: string, options?: Intl.NumberFormatOptions): Intl.NumberFormat {
	const key = serializeOptionsKey(locale, options);
	const cached = numberFormatterCache.get(key);
	if (cached) return cached;
	let formatter: Intl.NumberFormat;
	try {
		formatter = new Intl.NumberFormat(locale, options);
	} catch {
		formatter = new Intl.NumberFormat('en-US', options);
	}
	return setBoundedCache(numberFormatterCache, key, formatter);
}

function getDateTimeFormatter(locale: string, options?: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
	const resolvedOptions = options ?? DEFAULT_DATE_TIME_OPTIONS;
	const key = serializeOptionsKey(locale, resolvedOptions);
	const cached = dateTimeFormatterCache.get(key);
	if (cached) return cached;
	let formatter: Intl.DateTimeFormat;
	try {
		formatter = new Intl.DateTimeFormat(locale, resolvedOptions);
	} catch {
		formatter = new Intl.DateTimeFormat('en-US', resolvedOptions);
	}
	return setBoundedCache(dateTimeFormatterCache, key, formatter);
}

export function formatPakkiNumber(
	value?: number | null,
	options?: Intl.NumberFormatOptions,
	overrideLang?: string,
): string {
	if (value == null) return 'N/A';
	const locale = resolvePakkiFormatLocale(overrideLang);
	try {
		return getNumberFormatter(locale, options).format(value);
	} catch {
		return String(value);
	}
}

export function formatPakkiDateTime(
	value: Date | number | string,
	options?: Intl.DateTimeFormatOptions,
	overrideLang?: string,
): string {
	const date = value instanceof Date ? value : new Date(value);
	if (Number.isNaN(date.getTime())) return '';
	const locale = resolvePakkiFormatLocale(overrideLang);
	try {
		return getDateTimeFormatter(locale, options).format(date);
	} catch {
		return date.toISOString();
	}
}
