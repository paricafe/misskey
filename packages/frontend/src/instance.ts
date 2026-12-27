/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { reactive } from 'vue';
import * as Misskey from 'misskey-js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { isStorageQuotaError, miLocalStorage } from '@/local-storage.js';
import type { Keys as LocalStorageKey } from '@/local-storage.js';

function tryStoreLocal(key: LocalStorageKey, value: string): boolean {
	if (typeof miLocalStorage.trySetItem === 'function') {
		return miLocalStorage.trySetItem(key, value);
	}
	try {
		miLocalStorage.setItem(key, value);
		return true;
	} catch (err) {
		if (typeof isStorageQuotaError === 'function' && isStorageQuotaError(err)) {
			return false;
		}
		throw err;
	}
}

function parseMetaObject(raw: string | null): Misskey.entities.MetaDetailed | null {
	if (!raw) return null;
	try {
		const parsed = JSON.parse(raw);
		if (parsed != null && typeof parsed === 'object' && !Array.isArray(parsed)) {
			return parsed as Misskey.entities.MetaDetailed;
		}
	} catch {
	}
	return null;
}

function parseTimestamp(raw: string | null | undefined): number {
	if (!raw) return 0;
	const parsed = Number.parseInt(raw, 10);
	return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

const providedMetaEl = window.document.getElementById('misskey_meta');

const rawCachedMeta = miLocalStorage.getItem('instance');
let cachedMeta = parseMetaObject(rawCachedMeta);
if (rawCachedMeta != null && cachedMeta == null) {
	miLocalStorage.removeItem('instance');
	miLocalStorage.removeItem('instanceCachedAt');
	miLocalStorage.removeItem('instanceHtmlGeneratedAt');
	miLocalStorage.removeItem('instanceApiFetchedAt');
}

const cachedHtmlGeneratedAt = parseTimestamp(miLocalStorage.getItem('instanceHtmlGeneratedAt'));
const providedMeta = parseMetaObject(providedMetaEl?.textContent ?? null);
const providedAt = parseTimestamp(providedMetaEl?.dataset.generatedAt);

if (providedMeta != null) {
	const shouldAdoptProvidedMeta =
		cachedMeta == null ||
		(cachedHtmlGeneratedAt === 0 && (providedAt > 0 || providedMeta.version !== cachedMeta.version)) ||
		(providedAt > 0 && providedAt > cachedHtmlGeneratedAt);

	if (shouldAdoptProvidedMeta) {
		if (tryStoreLocal('instance', JSON.stringify(providedMeta))) {
			const effectiveFetchedAt = providedAt > 0 ? Math.min(providedAt, Date.now()) : Date.now();
			if (providedAt > 0) {
				tryStoreLocal('instanceHtmlGeneratedAt', providedAt.toString());
			}
			tryStoreLocal('instanceApiFetchedAt', effectiveFetchedAt.toString());
			miLocalStorage.removeItem('instanceCachedAt');
		}
		cachedMeta = providedMeta;
	}
}

export const instance: Misskey.entities.MetaDetailed = reactive(cachedMeta ?? ({} as Misskey.entities.MetaDetailed));

export function hasCachedInstanceMeta(): boolean {
	return cachedMeta != null && Object.keys(instance).length > 0;
}

export async function fetchInstance(
	forceOrOptions: boolean | { force?: boolean; background?: boolean; signal?: AbortSignal } = false,
): Promise<Misskey.entities.MetaDetailed> {
	const force = typeof forceOrOptions === 'boolean' ? forceOrOptions : Boolean(forceOrOptions.force);
	const background = typeof forceOrOptions === 'object' ? Boolean(forceOrOptions.background) : false;
	const signal = typeof forceOrOptions === 'object' ? forceOrOptions.signal : undefined;
	if (!force) {
		const apiFetchedAt = parseTimestamp(miLocalStorage.getItem('instanceApiFetchedAt'));
		const now = Date.now();

		if (apiFetchedAt > 0 && now >= apiFetchedAt && now - apiFetchedAt < 1000 * 60 * 60) {
			return instance;
		}
	}

	const meta = await misskeyApi(
		'meta',
		{ detail: true },
		undefined,
		signal,
		background ? { priority: 'low', silent: true } : undefined,
	);

	for (const [k, v] of Object.entries(meta)) {
		(instance[k as keyof typeof meta] as any) = v;
	}

	if (tryStoreLocal('instance', JSON.stringify(instance))) {
		tryStoreLocal('instanceApiFetchedAt', Date.now().toString());
		miLocalStorage.removeItem('instanceCachedAt');
	}

	return instance;
}
